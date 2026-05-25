import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import type { LocalStore } from '../storage/json-store.js';

type ApiCredential = LocalStore['apiCredentials'][number];

type CloneVoiceInput = {
  credential: ApiCredential;
  workspaceDir: string;
  samplePath: string;
  name: string;
};

type SynthesizeSpeechInput = {
  credential: ApiCredential | null;
  workspaceDir: string;
  episodeId: string;
  storyboardId: string;
  text: string;
  voiceId: string;
};

export async function cloneVoiceWithProvider(input: CloneVoiceInput): Promise<string> {
  ensureVoiceCredentialReady(input.credential);

  const absoluteSamplePath = resolve(input.workspaceDir, input.samplePath);
  ensureInsideWorkspace(input.workspaceDir, absoluteSamplePath);

  if (input.credential.protocol === 'minimax-voice-clone') {
    return cloneMiniMaxVoice(input, absoluteSamplePath);
  }

  return cloneGenericVoice(input, absoluteSamplePath);
}

export async function synthesizeSpeechWithProvider(input: SynthesizeSpeechInput): Promise<string> {
  const outputPath = join(
    input.workspaceDir,
    'media',
    'voice',
    `${input.episodeId}-${input.storyboardId}.mp3`,
  );

  await mkdir(dirname(outputPath), { recursive: true });

  if (!input.credential) {
    await writeFile(
      outputPath,
      `Mock voice audio for ${input.storyboardId}\n${input.text}\n`,
      'utf8',
    );
    return outputPath;
  }

  ensureVoiceCredentialReady(input.credential);

  if (input.credential.protocol === 'minimax-voice-clone') {
    const audio = await synthesizeMiniMaxSpeech(input);
    await writeFile(outputPath, audio);
    return outputPath;
  }

  const audio = await synthesizeGenericSpeech(input);
  await writeFile(outputPath, audio);
  return outputPath;
}

async function cloneMiniMaxVoice(input: CloneVoiceInput, absoluteSamplePath: string) {
  const uploadPath = input.credential.statusPath || '/minimax/v1/files';
  const fileId = await uploadMiniMaxVoiceFile(input.credential, uploadPath, absoluteSamplePath);
  const voiceId = buildMiniMaxVoiceId(input.name);
  const cloneUrl = `${trimTrailingSlash(input.credential.baseUrl)}${normalizePath(
    input.credential.createPath || '/minimax/v1/voice_clone',
  )}`;
  const response = await fetch(cloneUrl, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${input.credential.apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      file_id: fileId,
      voice_id: voiceId,
      text: '这是用于确认音色克隆效果的预览文本。',
      model: input.credential.modelName,
      need_noise_reduction: false,
      need_volume_normalization: false,
    }),
  });
  const body = (await response.json()) as Record<string, unknown>;

  if (!response.ok || isMiniMaxFailure(body)) {
    throw new Error(readProviderError(body, response.status));
  }

  return voiceId;
}

async function uploadMiniMaxVoiceFile(
  credential: ApiCredential,
  uploadPath: string,
  absoluteSamplePath: string,
) {
  const audioBuffer = await readFile(absoluteSamplePath);
  const formData = new FormData();
  formData.append('purpose', 'prompt_audio');
  formData.append('file', new Blob([audioBuffer]), basename(absoluteSamplePath));

  const response = await fetch(
    `${trimTrailingSlash(credential.baseUrl)}${normalizePath(uploadPath)}`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${credential.apiKey}`,
      },
      body: formData,
    },
  );
  const body = (await response.json()) as Record<string, unknown>;

  if (!response.ok || isMiniMaxFailure(body)) {
    throw new Error(readProviderError(body, response.status));
  }

  return readFirstString(body, [
    ['file', 'file_id'],
    ['file_id'],
    ['data', 'file_id'],
    ['data', 'file', 'file_id'],
  ]);
}

async function synthesizeMiniMaxSpeech(input: SynthesizeSpeechInput) {
  if (!input.credential) throw new Error('Missing MiniMax credential');

  const response = await fetch(`${trimTrailingSlash(input.credential.baseUrl)}/minimax/v1/t2a_v2`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${input.credential.apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: input.credential.modelName || 'speech-2.8-turbo',
      text: input.text,
      stream: false,
      voice_setting: {
        voice_id: input.voiceId,
        speed: 1,
        vol: 1,
        pitch: 0,
      },
      audio_setting: {
        sample_rate: 32000,
        bitrate: 128000,
        format: 'mp3',
        channel: 1,
      },
    }),
  });
  const body = (await response.json()) as Record<string, unknown>;

  if (!response.ok || isMiniMaxFailure(body)) {
    throw new Error(readProviderError(body, response.status));
  }

  return readAudioBuffer(body);
}

async function synthesizeGenericSpeech(input: SynthesizeSpeechInput) {
  if (!input.credential) throw new Error('Missing voice credential');

  const response = await fetch(
    `${trimTrailingSlash(input.credential.baseUrl)}${normalizePath(input.credential.createPath)}`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${input.credential.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: input.credential.modelName,
        input: input.text,
        text: input.text,
        voice: input.voiceId,
        voice_id: input.voiceId,
        response_format: 'mp3',
      }),
    },
  );
  const contentType = response.headers.get('content-type') ?? '';

  if (response.ok && !contentType.includes('application/json')) {
    return Buffer.from(await response.arrayBuffer());
  }

  const body = (await response.json()) as Record<string, unknown>;

  if (!response.ok) {
    throw new Error(readProviderError(body, response.status));
  }

  return readAudioBuffer(body);
}

async function cloneGenericVoice(input: CloneVoiceInput, absoluteSamplePath: string) {
  const audioBuffer = await readFile(absoluteSamplePath);
  const formData = new FormData();
  formData.append('model', input.credential.modelName);
  formData.append('name', input.name);
  formData.append('voice_name', input.name);
  formData.append('file', new Blob([audioBuffer]), basename(absoluteSamplePath));
  formData.append('audio', new Blob([audioBuffer]), basename(absoluteSamplePath));

  const response = await fetch(
    `${trimTrailingSlash(input.credential.baseUrl)}${normalizePath(input.credential.createPath)}`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${input.credential.apiKey}`,
      },
      body: formData,
    },
  );
  const body = (await response.json()) as Record<string, unknown>;

  if (!response.ok) {
    throw new Error(readProviderError(body, response.status));
  }

  return readFirstString(body, [
    ['voice_id'],
    ['voiceId'],
    ['reference_id'],
    ['referenceId'],
    ['id'],
    ['data', 'voice_id'],
    ['data', 'voiceId'],
    ['data', 'reference_id'],
    ['data', 'id'],
    ['result', 'voice_id'],
    ['result', 'id'],
  ]);
}

function buildMiniMaxVoiceId(name: string) {
  const safeName = name
    .normalize('NFKD')
    .replace(/[^\dA-Za-z_-]/g, '_')
    .replace(/[_-]+$/g, '')
    .slice(0, 32);
  const suffix = randomUUID().replace(/-/g, '').slice(0, 12);
  const voiceId = `voice_${safeName || 'role'}_${suffix}`;

  return voiceId.slice(0, 256);
}

function ensureVoiceCredentialReady(credential: ApiCredential) {
  if (!credential.enabled) {
    throw new Error(`${credential.displayName} 尚未启用，请先到设置页启用该接口`);
  }

  if (!credential.apiKey.trim()) {
    throw new Error(`${credential.displayName} 还没有填写 API Key`);
  }

  if (!credential.baseUrl.trim()) {
    throw new Error(`${credential.displayName} 还没有填写 Base URL`);
  }

  if (!credential.createPath.trim()) {
    throw new Error(`${credential.displayName} 还没有填写声音克隆接口路径`);
  }
}

function ensureInsideWorkspace(workspaceDir: string, targetPath: string) {
  const workspaceRoot = resolve(workspaceDir);

  if (!targetPath.startsWith(workspaceRoot)) {
    throw new Error('音频样本路径不在当前工作目录内');
  }
}

function isMiniMaxFailure(body: Record<string, unknown>) {
  const statusCode = readPath(body, ['base_resp', 'status_code']);
  const nestedStatusCode = readPath(body, ['data', 'base_resp', 'status_code']);

  return (
    (typeof statusCode === 'number' && statusCode !== 0) ||
    (typeof nestedStatusCode === 'number' && nestedStatusCode !== 0)
  );
}

function readFirstString(body: Record<string, unknown>, paths: Array<Array<string | number>>) {
  for (const path of paths) {
    const value = readPath(body, path);

    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }

    if (typeof value === 'number') {
      return String(value);
    }
  }

  throw new Error('声音克隆接口返回格式不正确：没有找到 voice_id、reference_id、id 或 file_id');
}

function readAudioBuffer(body: Record<string, unknown>) {
  const audioValue = readFirstString(body, [
    ['data', 'audio'],
    ['audio'],
    ['audio_data'],
    ['data', 'audio_data'],
    ['url'],
    ['data', 'url'],
    ['output_url'],
  ]);

  if (/^https?:\/\//i.test(audioValue)) {
    throw new Error('配音接口返回的是远程音频 URL，当前版本请使用返回音频数据的接口配置。');
  }

  if (/^[\da-f]+$/i.test(audioValue) && audioValue.length % 2 === 0) {
    return Buffer.from(audioValue, 'hex');
  }

  return Buffer.from(audioValue, 'base64');
}

function readPath(body: unknown, path: Array<string | number>): unknown {
  let current = body;

  for (const key of path) {
    if (Array.isArray(current) && typeof key === 'number') {
      current = current[key];
      continue;
    }

    if (current && typeof current === 'object' && typeof key === 'string' && key in current) {
      current = (current as Record<string, unknown>)[key];
      continue;
    }

    return undefined;
  }

  return current;
}

function readProviderError(body: Record<string, unknown>, status: number) {
  const error = body.error;

  if (
    error &&
    typeof error === 'object' &&
    'message' in error &&
    typeof error.message === 'string'
  ) {
    return `声音克隆接口请求失败 ${status}：${error.message}`;
  }

  const statusMessage = readPath(body, ['base_resp', 'status_msg']);
  const nestedStatusMessage = readPath(body, ['data', 'base_resp', 'status_msg']);

  if (typeof statusMessage === 'string' && statusMessage) {
    return `声音克隆接口请求失败 ${status}：${statusMessage}`;
  }

  if (typeof nestedStatusMessage === 'string' && nestedStatusMessage) {
    return `声音克隆接口请求失败 ${status}：${nestedStatusMessage}`;
  }

  if (typeof body.message === 'string') {
    return `声音克隆接口请求失败 ${status}：${body.message}`;
  }

  return `声音克隆接口请求失败 ${status}`;
}

function trimTrailingSlash(value: string) {
  return value.replace(/\/+$/, '');
}

function normalizePath(value: string) {
  return value.startsWith('/') ? value : `/${value}`;
}
