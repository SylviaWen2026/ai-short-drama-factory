import type { LocalStore } from '../storage/json-store.js';

type ApiCredential = LocalStore['apiCredentials'][number];

type VideoProviderInput = {
  credential: ApiCredential;
  prompt: string;
  aspectRatio: string;
  resolution: string;
  durationSeconds: number;
  referenceImage: string;
  storyboardId: string;
};

type VideoProviderResult = {
  status: 'running' | 'completed' | 'failed';
  outputPath: string;
  errorMessage: string;
  input: Record<string, unknown>;
};

export class VideoProviderError extends Error {
  status: number;
  retryAfterSeconds: number | null;

  constructor(message: string, status: number, retryAfterSeconds: number | null) {
    super(message);
    this.name = 'VideoProviderError';
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export type VideoPollResult = {
  status: 'running' | 'completed' | 'failed';
  outputUrl: string;
  errorMessage: string;
};

export async function createVideoGenerationTask(
  input: VideoProviderInput,
): Promise<VideoProviderResult> {
  ensureVideoCredentialReady(input.credential);

  const protocol = input.credential.protocol || 'generic-video-async';
  const requestBody =
    protocol === 'yunwu-seedance-video' || protocol === 'yunwu-jimeng-video'
      ? buildYunwuSeedanceRequestBody(input)
      : protocol === 'yunwu-grok-video' || input.credential.provider === 'grok-imagine'
        ? buildYunwuGrokRequestBody(input)
      : buildVideoRequestBody(input);
  const responseBody = await postVideoRequest(input.credential, requestBody);

  if (protocol === 'generic-video-sync') {
    return {
      status: 'completed',
      outputPath: readFirstString(responseBody, [
        ['url'],
        ['video_url'],
        ['output_url'],
        ['video', 'url'],
        ['result', 'url'],
        ['result', 'video_url'],
        ['data', 0, 'url'],
        ['data', 0, 'video_url'],
      ]),
      errorMessage: '',
      input: requestBody,
    };
  }

  const taskId = readFirstString(responseBody, [
    ['id'],
    ['task_id'],
    ['taskId'],
    ['data'],
    ['data', 'id'],
    ['data', 'task_id'],
    ['result', 'id'],
    ['result', 'task_id'],
  ]);
  const outputPath = readFirstString(
    responseBody,
    [['url'], ['video_url'], ['output_url'], ['content', 'video_url'], ['data', 0, 'url']],
    '',
  );

  return {
    status: outputPath ? 'completed' : 'running',
    outputPath,
    errorMessage: '',
    input: {
      ...requestBody,
      providerTaskId: taskId,
      statusUrl: buildStatusUrl(input.credential, taskId),
    },
  };
}

export async function pollVideoGenerationTask(input: {
  credential: ApiCredential;
  statusUrl: string;
}): Promise<VideoPollResult> {
  const response = await fetch(input.statusUrl, {
    method: 'GET',
    headers: {
      authorization: `Bearer ${input.credential.apiKey}`,
    },
  });
  const body = await readJsonResponse(response);

  if (!response.ok) {
    throw new VideoProviderError(
      readProviderErrorMessage(body, response.status),
      response.status,
      parseRetryAfter(response.headers.get('retry-after')),
    );
  }

  const outputUrl = readFirstString(
    body,
    [
      ['url'],
      ['video_url'],
      ['output_url'],
      ['video', 'url'],
      ['result', 'url'],
      ['result', 'video_url'],
      ['content', 'video_url'],
      ['download_url'],
      ['data', 0, 'url'],
      ['data', 0, 'video_url'],
      ['data', 'url'],
      ['data', 'video_url'],
      ['data', 'download_url'],
      ['data', 'data', 'video'],
      ['data', 'data', 'data', 'video'],
      ['data', 'data', 'data', 'data', 'video'],
      ['data', 'file', 'download_url'],
      ['data', 'data', 'file', 'download_url'],
      ['data', 'data', 'file', 'backup_download_url'],
    ],
    '',
  );
  const status = readFirstString(
    body,
    [
      ['status'],
      ['state'],
      ['data', 'status'],
      ['data', 'state'],
      ['data', 'task_status'],
      ['data', 'data', 'status'],
      ['data', 'data', 'data', 'status'],
      ['result', 'status'],
    ],
    outputUrl ? 'completed' : 'running',
  ).toLowerCase();

  if (outputUrl || ['completed', 'succeeded', 'success', 'done'].includes(status)) {
    return { status: 'completed', outputUrl, errorMessage: '' };
  }

  if (['failed', 'error', 'cancelled', 'canceled'].includes(status)) {
    return {
      status: 'failed',
      outputUrl: '',
      errorMessage: readFirstString(body, [['message'], ['error', 'message']], '视频生成失败'),
    };
  }

  return { status: 'running', outputUrl: '', errorMessage: '' };
}

function ensureVideoCredentialReady(credential: ApiCredential) {
  if (!credential.enabled) {
    throw new Error(`${credential.displayName} 尚未启用，请先到设置页启用该接口`);
  }

  if (!credential.apiKey.trim()) {
    throw new Error(`${credential.displayName} 还没有填写 API Key`);
  }

  if (!credential.baseUrl.trim()) {
    throw new Error(`${credential.displayName} 还没有填写 Base URL`);
  }

  if (!credential.modelName.trim()) {
    throw new Error(`${credential.displayName} 还没有填写默认模型名`);
  }

  if (!credential.createPath.trim()) {
    throw new Error(`${credential.displayName} 还没有填写生成接口路径`);
  }
}

async function postVideoRequest(credential: ApiCredential, body: Record<string, unknown>) {
  const url = `${trimTrailingSlash(credential.baseUrl)}${normalizePath(credential.createPath)}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${credential.apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const responseBody = await readJsonResponse(response);

  if (!response.ok) {
    const model = typeof body.model === 'string' ? body.model : credential.modelName;
    const detail = readProviderErrorMessage(responseBody, response.status);
    throw new VideoProviderError(
      `${detail} (provider=${credential.provider}, model=${model}, path=${normalizePath(credential.createPath)})`,
      response.status,
      parseRetryAfter(response.headers.get('retry-after')),
    );
  }

  return responseBody;
}

function buildVideoRequestBody(input: VideoProviderInput) {
  const orientation =
    input.aspectRatio === '16:9'
      ? 'landscape'
      : input.aspectRatio === '1:1'
        ? 'square'
        : 'portrait';
  const size = input.resolution === '1080p' ? 'large' : 'small';

  return {
    model: input.credential.modelName,
    prompt: input.prompt,
    images: [],
    orientation,
    size,
    watermark: false,
    private: true,
    ratio: input.aspectRatio,
    aspect_ratio: input.aspectRatio,
    aspectRatio: input.aspectRatio,
    resolution: input.resolution,
    duration: input.durationSeconds,
    durationSeconds: input.durationSeconds,
    storyboard_id: input.storyboardId,
    reference_images: parseReferenceImages(input.referenceImage),
  };
}

function buildYunwuSeedanceRequestBody(input: VideoProviderInput) {
  const content: Array<Record<string, unknown>> = [
    {
      type: 'text',
      text: input.prompt,
    },
  ];

  for (const imageUrl of readReferenceImageUrls(input.referenceImage)) {
    content.push({
      type: 'image_url',
      image_url: {
        url: imageUrl,
      },
      role: 'reference_image',
    });
  }

  return {
    model: input.credential.modelName,
    content,
    ratio: normalizeSeedanceRatio(input.aspectRatio),
    duration: input.durationSeconds,
    watermark: false,
  };
}

function buildYunwuGrokRequestBody(input: VideoProviderInput) {
  return {
    model: normalizeGrokModelName(input.credential.modelName),
    prompt: input.prompt,
    aspect_ratio: normalizeGrokAspectRatio(input.aspectRatio),
    size: normalizeGrokSize(input.resolution),
    images: readReferenceImageUrls(input.referenceImage),
  };
}

function normalizeGrokModelName(modelName: string) {
  const trimmed = modelName.trim();

  if (!trimmed || trimmed === 'grok-video-3-10s' || trimmed === 'grok-videos') {
    return 'grok-video-3';
  }

  return trimmed;
}

function normalizeGrokAspectRatio(aspectRatio: string) {
  const allowed = new Set(['9:16', '16:9', '1:1', '2:3', '3:2']);
  return allowed.has(aspectRatio) ? aspectRatio : '9:16';
}

function normalizeGrokSize(resolution: string) {
  return resolution.toLowerCase() === '1080p' ? '1080P' : '720P';
}

function normalizeSeedanceRatio(aspectRatio: string) {
  const allowed = new Set(['adaptive', '16:9', '4:3', '1:1', '3:4', '9:16', '21:9']);
  return allowed.has(aspectRatio) ? aspectRatio : 'adaptive';
}

function readReferenceImageUrls(value: string) {
  return parseReferenceImages(value)
    .map((image) => {
      if (typeof image === 'string') return image;
      if (
        image &&
        typeof image === 'object' &&
        'path' in image &&
        typeof image.path === 'string'
      ) {
        return image.path;
      }
      return '';
    })
    .filter((image) => /^https?:\/\//i.test(image));
}

function parseReferenceImages(value: string) {
  if (!value.trim()) {
    return [];
  }

  try {
    const parsed = JSON.parse(value) as unknown;

    if (Array.isArray(parsed)) {
      return parsed.filter((item) => {
        if (typeof item === 'string') return isUsableReferencePath(item);
        return (
          item &&
          typeof item === 'object' &&
          'path' in item &&
          typeof item.path === 'string' &&
          isUsableReferencePath(item.path)
        );
      });
    }
  } catch {
    return isUsableReferencePath(value) ? [{ path: value, mode: 'style' }] : [];
  }

  return isUsableReferencePath(value) ? [{ path: value, mode: 'style' }] : [];
}

function isUsableReferencePath(value: string) {
  const trimmed = value.trim();
  return (
    trimmed.startsWith('projects/') ||
    trimmed.startsWith('projects\\') ||
    /^https?:\/\//i.test(trimmed)
  );
}

function readFirstString(
  body: Record<string, unknown>,
  paths: Array<Array<string | number>>,
  fallback?: string,
) {
  for (const path of paths) {
    const value = readPath(body, path);

    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }

    if (typeof value === 'number') {
      return String(value);
    }
  }

  if (fallback !== undefined) {
    return fallback;
  }

  throw new Error('视频接口返回格式不正确：没有找到视频 URL 或任务 ID');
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

function _readProviderError(body: Record<string, unknown>, status: number) {
  const error = body.error;

  if (
    error &&
    typeof error === 'object' &&
    'message' in error &&
    typeof error.message === 'string'
  ) {
    return `视频接口请求失败 ${status}：${error.message}`;
  }

  if (typeof body.message === 'string') {
    return `视频接口请求失败 ${status}：${body.message}`;
  }

  return `视频接口请求失败 ${status}`;
}

function readProviderErrorMessage(body: Record<string, unknown>, status: number) {
  const detail = readFirstString(
    body,
    [
      ['message'],
      ['error_description'],
      ['error', 'message'],
      ['error', 'code'],
      ['detail'],
      ['data', 'message'],
    ],
    '',
  );

  return detail
    ? `Video API request failed ${status}: ${detail}`
    : `Video API request failed ${status}`;
}

async function readJsonResponse(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();

  if (!text.trim()) {
    return {};
  }

  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return { message: text.slice(0, 500) };
  }
}

function parseRetryAfter(value: string | null) {
  if (!value) {
    return null;
  }

  const seconds = Number(value);

  if (Number.isFinite(seconds) && seconds >= 0) {
    return seconds;
  }

  const timestamp = Date.parse(value);

  if (Number.isNaN(timestamp)) {
    return null;
  }

  return Math.max(0, Math.ceil((timestamp - Date.now()) / 1000));
}

function trimTrailingSlash(value: string) {
  return value.replace(/\/+$/, '');
}

function normalizePath(value: string) {
  return value.startsWith('/') ? value : `/${value}`;
}

function buildStatusUrl(credential: ApiCredential, taskId: string) {
  const path = credential.statusPath
    .replace('{taskId}', taskId)
    .replace('{task_id}', taskId)
    .replace('{id}', taskId);

  if (path.startsWith('http://') || path.startsWith('https://')) {
    return path;
  }

  return `${trimTrailingSlash(credential.baseUrl)}${normalizePath(path)}`;
}
