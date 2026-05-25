import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { nowIso, readStore, updateStore } from '../storage/json-store.js';
import { cloneVoiceWithProvider, synthesizeSpeechWithProvider } from './audio-provider.js';
import {
  assembleEpisodeWithFfmpeg,
  downloadRemoteVideo,
  resolveFfmpegPath,
  type MixAudioTrack,
} from './ffmpeg.js';
import { detectCharactersWithProvider, type DetectedCharacterCandidate } from './role-detector.js';
import {
  VideoProviderError,
  createVideoGenerationTask,
  pollVideoGenerationTask,
} from './video-provider.js';

const VIDEO_CREATE_RETRY_DELAYS_MS = [5_000, 15_000, 30_000];
const VIDEO_CREATE_SPACING_MS = 1_500;
const MAX_RETRY_AFTER_MS = 60_000;
let queueProcessorRunning = false;

export type CharacterRecord = {
  id: string;
  projectId: string;
  name: string;
  description: string;
  fullFrontImage: string;
  fullLeftImage: string;
  fullRightImage: string;
  fullBackImage: string;
  faceFrontImage: string;
  faceLeftImage: string;
  faceRightImage: string;
  voiceId: string;
  roleType: 'lead' | 'supporting' | 'narrator' | 'extra';
  aliases: string;
  createdAt: string;
  updatedAt: string;
};

export type VoiceSettingsRecord = {
  projectId: string;
  narratorVoiceId: string;
  defaultVoiceId: string;
  unboundPolicy: 'default' | 'skip' | 'fail';
  updatedAt: string;
};

export type VoiceRecord = {
  id: string;
  projectId: string;
  name: string;
  samplePath: string;
  provider: string;
  externalVoiceId: string;
  status: string;
  createdAt: string;
  updatedAt: string;
};

export type AudioAssetRecord = {
  id: string;
  projectId: string;
  name: string;
  kind: 'bgm' | 'sfx' | 'ambience';
  path: string;
  volume: number;
  createdAt: string;
  updatedAt: string;
};

export type ApiCredentialRecord = {
  provider: string;
  displayName: string;
  protocol: string;
  baseUrl: string;
  createPath: string;
  statusPath: string;
  modelName: string;
  apiKey: string;
  enabled: boolean;
  updatedAt: string;
};

export type GenerationTaskRecord = {
  id: string;
  projectId: string | null;
  episodeId: string | null;
  storyboardId: string | null;
  type: string;
  status: 'waiting' | 'running' | 'paused' | 'completed' | 'failed' | 'retrying';
  provider: string;
  inputJson: string;
  outputPath: string;
  errorMessage: string;
  progress: number;
  createdAt: string;
  updatedAt: string;
};

export async function listCharacters(
  databasePath: string,
  projectId: string,
): Promise<CharacterRecord[]> {
  const store = await readStore(databasePath);
  return store.characters
    .filter((character) => character.projectId === projectId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function saveCharacter(input: {
  databasePath: string;
  character: Partial<CharacterRecord> & { projectId: string; name: string };
}): Promise<CharacterRecord> {
  return updateStore(input.databasePath, (store) => {
    const timestamp = nowIso();
    const id = input.character.id ?? randomUUID();
    const existing = store.characters.find((character) => character.id === id);
    const character: CharacterRecord = {
      id,
      projectId: input.character.projectId,
      name: input.character.name,
      description: input.character.description ?? '',
      fullFrontImage: input.character.fullFrontImage ?? '',
      fullLeftImage: input.character.fullLeftImage ?? '',
      fullRightImage: input.character.fullRightImage ?? '',
      fullBackImage: input.character.fullBackImage ?? '',
      faceFrontImage: input.character.faceFrontImage ?? '',
      faceLeftImage: input.character.faceLeftImage ?? '',
      faceRightImage: input.character.faceRightImage ?? '',
      voiceId: input.character.voiceId ?? '',
      roleType: input.character.roleType ?? existing?.roleType ?? 'supporting',
      aliases: input.character.aliases ?? existing?.aliases ?? '',
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
    };

    store.characters = [character, ...store.characters.filter((item) => item.id !== id)];
    return character;
  });
}

export async function deleteCharacter(input: {
  databasePath: string;
  characterId: string;
  projectId: string;
}): Promise<CharacterRecord[]> {
  return updateStore(input.databasePath, (store) => {
    store.characters = store.characters.filter((character) => character.id !== input.characterId);
    return store.characters
      .filter((character) => character.projectId === input.projectId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  });
}

export async function getVoiceSettings(
  databasePath: string,
  projectId: string,
): Promise<VoiceSettingsRecord> {
  const store = await readStore(databasePath);
  return (
    store.voiceSettings.find((settings) => settings.projectId === projectId) ?? {
      projectId,
      narratorVoiceId: '',
      defaultVoiceId: '',
      unboundPolicy: 'default',
      updatedAt: nowIso(),
    }
  );
}

export async function saveVoiceSettings(input: {
  databasePath: string;
  settings: VoiceSettingsRecord;
}): Promise<VoiceSettingsRecord> {
  return updateStore(input.databasePath, (store) => {
    const saved: VoiceSettingsRecord = {
      projectId: input.settings.projectId,
      narratorVoiceId: input.settings.narratorVoiceId ?? '',
      defaultVoiceId: input.settings.defaultVoiceId ?? '',
      unboundPolicy: input.settings.unboundPolicy ?? 'default',
      updatedAt: nowIso(),
    };
    store.voiceSettings = [
      saved,
      ...store.voiceSettings.filter((item) => item.projectId !== saved.projectId),
    ];
    return saved;
  });
}

export async function detectCharacterCandidates(input: {
  databasePath: string;
  projectId: string;
}): Promise<DetectedCharacterCandidate[]> {
  const store = await readStore(input.databasePath);
  const episodeIds = new Set(
    store.episodes
      .filter((episode) => episode.projectId === input.projectId)
      .map((episode) => episode.id),
  );
  const storyboards = store.storyboards
    .filter((storyboard) => episodeIds.has(storyboard.episodeId))
    .sort((a, b) => a.sequence - b.sequence);

  if (storyboards.length === 0) {
    return [];
  }

  const credential = store.apiCredentials.find(
    (item) => ['doubao', 'gpt', 'gemini'].includes(item.provider) && item.enabled,
  );

  if (!credential) {
    throw new Error('No enabled prompt model found. Enable Doubao, GPT, or Gemini in settings.');
  }

  return detectCharactersWithProvider({
    credential,
    storyboards,
    existingNames: store.characters
      .filter((character) => character.projectId === input.projectId)
      .map((character) => character.name),
  });
}

export async function listVoices(databasePath: string, projectId: string): Promise<VoiceRecord[]> {
  const store = await readStore(databasePath);
  return store.voices
    .filter((voice) => voice.projectId === projectId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function listAudioAssets(
  databasePath: string,
  projectId: string,
): Promise<AudioAssetRecord[]> {
  const store = await readStore(databasePath);
  return store.audioAssets
    .filter((asset) => asset.projectId === projectId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function saveAudioAsset(input: {
  databasePath: string;
  asset: Partial<AudioAssetRecord> & {
    projectId: string;
    name: string;
    kind: AudioAssetRecord['kind'];
    path: string;
  };
}): Promise<AudioAssetRecord> {
  return updateStore(input.databasePath, (store) => {
    const timestamp = nowIso();
    const id = input.asset.id ?? randomUUID();
    const existing = store.audioAssets.find((asset) => asset.id === id);
    const asset: AudioAssetRecord = {
      id,
      projectId: input.asset.projectId,
      name: input.asset.name,
      kind: input.asset.kind,
      path: input.asset.path,
      volume: normalizeMixVolume(input.asset.volume ?? 0.35),
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
    };

    store.audioAssets = [asset, ...store.audioAssets.filter((item) => item.id !== id)];
    return asset;
  });
}

export async function saveVoice(input: {
  databasePath: string;
  workspaceDir: string;
  voice: Partial<VoiceRecord> & { projectId: string; name: string };
}): Promise<VoiceRecord> {
  const store = await readStore(input.databasePath);
  const selectedProvider = input.voice.provider ?? 'mock';
  const credential = store.apiCredentials.find((item) => item.provider === selectedProvider);
  let externalVoiceId = input.voice.externalVoiceId ?? '';
  let status = input.voice.status ?? 'ready';

  if (selectedProvider !== 'mock') {
    if (!input.voice.samplePath) {
      throw new Error('请先上传音频样本，再进行声音克隆');
    }

    if (!credential) {
      throw new Error(`未找到声音克隆模型配置：${selectedProvider}`);
    }

    externalVoiceId = await cloneVoiceWithProvider({
      credential,
      workspaceDir: input.workspaceDir,
      samplePath: input.voice.samplePath,
      name: input.voice.name,
    });
    status = 'cloned';
  }

  return updateStore(input.databasePath, (store) => {
    const timestamp = nowIso();
    const id = input.voice.id ?? randomUUID();
    const existing = store.voices.find((voice) => voice.id === id);
    const voice: VoiceRecord = {
      id,
      projectId: input.voice.projectId,
      name: input.voice.name,
      samplePath: input.voice.samplePath ?? '',
      provider: selectedProvider,
      externalVoiceId,
      status,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
    };

    store.voices = [voice, ...store.voices.filter((item) => item.id !== id)];
    return voice;
  });
}

export async function listApiCredentials(databasePath: string): Promise<ApiCredentialRecord[]> {
  const store = await readStore(databasePath);
  return [...store.apiCredentials].sort((a, b) => a.provider.localeCompare(b.provider));
}

export async function saveApiCredential(input: {
  databasePath: string;
  credential: Pick<
    ApiCredentialRecord,
    | 'provider'
    | 'displayName'
    | 'protocol'
    | 'baseUrl'
    | 'createPath'
    | 'statusPath'
    | 'modelName'
    | 'apiKey'
    | 'enabled'
  >;
}): Promise<ApiCredentialRecord> {
  return updateStore(input.databasePath, (store) => {
    const credential: ApiCredentialRecord = {
      ...input.credential,
      updatedAt: nowIso(),
    };

    store.apiCredentials = [
      credential,
      ...store.apiCredentials
        .filter((item) => item.provider !== credential.provider)
        .map((item) =>
          credential.enabled && isSameProviderGroup(item.provider, credential.provider)
            ? { ...item, enabled: false, updatedAt: nowIso() }
            : item,
        ),
    ];
    return credential;
  });
}

function isSameProviderGroup(leftProvider: string, rightProvider: string) {
  return (
    providerGroup(leftProvider) !== '' &&
    providerGroup(leftProvider) === providerGroup(rightProvider)
  );
}

function providerGroup(provider: string) {
  if (['gpt', 'gemini', 'doubao'].includes(provider)) {
    return 'prompt';
  }

  if (['jimeng-2', 'grok-imagine'].includes(provider)) {
    return 'video';
  }

  if (provider === 'voice-clone') {
    return 'voice';
  }

  return '';
}

function normalizeVideoSpec(
  provider: string,
  spec: { aspectRatio: string; resolution: string; durationSeconds: number },
) {
  const allowed =
    provider === 'grok-imagine'
      ? {
          aspectRatios: ['9:16', '16:9', '1:1', '2:3', '3:2'],
          resolutions: ['720p', '1080p'],
          durations: [10],
        }
      : {
          aspectRatios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'],
          resolutions: ['720p', '1080p'],
          durations: [5, 10],
        };

  return {
    aspectRatio: allowed.aspectRatios.includes(spec.aspectRatio)
      ? spec.aspectRatio
      : (allowed.aspectRatios[0] ?? '9:16'),
    resolution: allowed.resolutions.includes(spec.resolution)
      ? spec.resolution
      : (allowed.resolutions[0] ?? '720p'),
    durationSeconds: allowed.durations.includes(spec.durationSeconds)
      ? spec.durationSeconds
      : (allowed.durations[0] ?? 5),
  };
}

export async function listTasks(databasePath: string): Promise<GenerationTaskRecord[]> {
  const store = await readStore(databasePath);
  return [...store.generationTasks].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function createEpisodeGenerationTasks(input: {
  databasePath: string;
  workspaceDir: string;
  ffmpegPath: string | null;
  episodeId: string;
  provider: string;
  aspectRatio: string;
  resolution: string;
  durationSeconds: number;
  audioAssetIds?: string[];
  maxAutoRetries?: number;
}): Promise<GenerationTaskRecord[]> {
  const store = await readStore(input.databasePath);
  const episode = store.episodes.find((item) => item.id === input.episodeId);
  const storyboards = store.storyboards
    .filter(
      (storyboard) =>
        storyboard.episodeId === input.episodeId && isStoryboardIncluded(storyboard.status),
    )
    .sort((a, b) => a.sequence - b.sequence);

  if (!episode || storyboards.length === 0) {
    throw new Error('No selected storyboards found for episode');
  }

  const timestamp = nowIso();
  const tasks: GenerationTaskRecord[] = [];
  const credential = store.apiCredentials.find((item) => item.provider === input.provider);
  const spec = normalizeVideoSpec(input.provider, {
    aspectRatio: input.aspectRatio,
    resolution: input.resolution,
    durationSeconds: input.durationSeconds,
  });
  const plannedTasks = storyboards.flatMap((storyboard): GenerationTaskRecord[] => [
    {
      id: randomUUID(),
      projectId: episode.projectId,
      episodeId: input.episodeId,
      storyboardId: storyboard.id,
      type: 'video',
      status: input.provider === 'mock-video' ? 'completed' : 'waiting',
      provider: input.provider,
      inputJson: JSON.stringify({
        prompt: storyboard.videoPrompt,
        aspectRatio: spec.aspectRatio,
        resolution: spec.resolution,
        durationSeconds: spec.durationSeconds,
        referenceImage: storyboard.referenceImage,
        retryCount: 0,
        maxAutoRetries: normalizeRetryLimit(input.maxAutoRetries),
      }),
      outputPath:
        input.provider === 'mock-video'
          ? join(input.workspaceDir, 'media', `${storyboard.id}-${input.provider}-mock.mp4`)
          : '',
      errorMessage: '',
      progress: input.provider === 'mock-video' ? 100 : 0,
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    createVoiceQueueTask({
      store,
      episode,
      storyboard,
      timestamp,
    }),
  ]);

  await updateStore(input.databasePath, (nextStore) => {
    nextStore.generationTasks.push(...plannedTasks);
  });

  if (input.provider === 'mock-video') {
    await writeMockOutputs(input.workspaceDir, input.episodeId, storyboards.length);
  }

  return listTasks(input.databasePath);

  /*
  for (const storyboard of storyboards) {
    if (input.provider === 'mock-video') {
      tasks.push({
        id: randomUUID(),
        projectId: episode.projectId,
        episodeId: input.episodeId,
        storyboardId: storyboard.id,
        type: 'video',
        status: 'completed',
        provider: input.provider,
        inputJson: JSON.stringify({
          prompt: storyboard.videoPrompt,
          aspectRatio: spec.aspectRatio,
          resolution: spec.resolution,
        }),
        outputPath: join(
          input.workspaceDir,
          'media',
          `${storyboard.id}-${input.provider}-mock.mp4`,
        ),
        errorMessage: '',
        progress: 100,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      continue;
    }

    if (!credential) {
      throw new Error(`未找到视频模型配置：${input.provider}`);
    }

    const taskId = randomUUID();

    try {
      const providerResult = await createVideoGenerationTaskWithRetry({
        credential,
        storyboard,
        spec,
        taskId,
        databasePath: input.databasePath,
      });
      let outputPath = providerResult.outputPath;

      if (providerResult.status === 'completed' && isRemoteUrl(outputPath)) {
        outputPath = await downloadRemoteVideo({
          url: outputPath,
          workspaceDir: input.workspaceDir,
          episodeId: input.episodeId,
          storyboardId: storyboard.id,
          provider: input.provider,
        });
      }

      tasks.push({
        id: taskId,
        projectId: episode.projectId,
        episodeId: input.episodeId,
        storyboardId: storyboard.id,
        type: 'video',
        status: providerResult.status,
        provider: input.provider,
        inputJson: JSON.stringify(providerResult.input),
        outputPath,
        errorMessage: providerResult.errorMessage,
        progress: providerResult.status === 'completed' ? 100 : 25,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
    } catch (error) {
      tasks.push({
        id: taskId,
        projectId: episode.projectId,
        episodeId: input.episodeId,
        storyboardId: storyboard.id,
        type: 'video',
        status: 'failed',
        provider: input.provider,
        inputJson: JSON.stringify({
          prompt: storyboard.videoPrompt,
          aspectRatio: spec.aspectRatio,
          resolution: spec.resolution,
          durationSeconds: spec.durationSeconds,
          referenceImage: storyboard.referenceImage,
        }),
        outputPath: '',
        errorMessage: describeError(error),
        progress: 100,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
    }

    await sleep(VIDEO_CREATE_SPACING_MS);
  }

  for (const storyboard of storyboards) {
    tasks.push(
      await createVoiceGenerationTask({
        databasePath: input.databasePath,
        workspaceDir: input.workspaceDir,
        episode,
        storyboard,
        timestamp,
      }),
    );
  }

  const videoTasks = tasks.filter((task) => task.type === 'video');

  tasks.push({
    id: randomUUID(),
    projectId: episode.projectId,
    episodeId: input.episodeId,
    storyboardId: null,
    type: 'assembly',
    status:
      input.provider === 'mock-video' || videoTasks.every((task) => task.status === 'completed')
        ? 'completed'
        : videoTasks.some((task) => task.status === 'failed')
          ? 'failed'
          : 'waiting',
    provider: 'ffmpeg-mock',
    inputJson: JSON.stringify({
      ...spec,
      audioAssets: selectedAudioAssets.map((asset) => ({
        id: asset.id,
        volume: normalizeMixVolume(asset.volume),
      })),
    }),
    outputPath:
      input.provider === 'mock-video'
        ? join(input.workspaceDir, 'exports', `${input.episodeId}-mock-episode.mp4`)
        : '',
    errorMessage: videoTasks.some((task) => task.status === 'failed')
      ? 'Some video shots failed; fix or retry failed shots before assembly.'
      : '',
    progress: 100,
    createdAt: timestamp,
    updatedAt: timestamp,
  });

  await updateStore(input.databasePath, (nextStore) => {
    nextStore.generationTasks.unshift(...tasks);
  });
  if (input.provider === 'mock-video') {
    await writeMockOutputs(input.workspaceDir, input.episodeId, storyboards.length);
  } else if (videoTasks.every((task) => task.status === 'completed')) {
    await assembleCompletedEpisode({
      databasePath: input.databasePath,
      workspaceDir: input.workspaceDir,
      ffmpegPath: input.ffmpegPath,
      episodeId: input.episodeId,
      audioAssetTracks: selectedAudioAssets.map((asset) => ({
        path: resolve(input.workspaceDir, asset.path),
        volume: normalizeMixVolume(asset.volume),
        loop: asset.kind !== 'sfx',
      })),
    });
  }
  return listTasks(input.databasePath);
  */
}

export async function createEpisodeAssemblyTask(input: {
  databasePath: string;
  episodeId: string;
  audioAssetIds?: string[];
}): Promise<GenerationTaskRecord[]> {
  await updateStore(input.databasePath, (store) => {
    const episode = store.episodes.find((item) => item.id === input.episodeId);
    if (!episode) {
      throw new Error('Episode was not found');
    }

    const storyboards = store.storyboards
      .filter(
        (storyboard) =>
          storyboard.episodeId === input.episodeId && isStoryboardIncluded(storyboard.status),
      )
      .sort((a, b) => a.sequence - b.sequence);

    if (storyboards.length === 0) {
      throw new Error('No selected storyboards found for episode');
    }

    const missingOutputs = storyboards.filter((storyboard) => {
      const video = store.generationTasks.find(
        (task) =>
          task.episodeId === input.episodeId &&
          task.storyboardId === storyboard.id &&
          task.type === 'video' &&
          task.status === 'completed' &&
          task.outputPath,
      );
      const voice = store.generationTasks.find(
        (task) =>
          task.episodeId === input.episodeId &&
          task.storyboardId === storyboard.id &&
          task.type === 'voice' &&
          task.status === 'completed' &&
          task.outputPath,
      );
      return !video || !voice;
    });

    if (missingOutputs.length > 0) {
      throw new Error('Please finish every kept storyboard video and voiceover before composing');
    }

    const timestamp = nowIso();
    const selectedAudioAssets = store.audioAssets.filter(
      (asset) => asset.projectId === episode.projectId && input.audioAssetIds?.includes(asset.id),
    );

    const assemblyTask: GenerationTaskRecord = {
      id: randomUUID(),
      projectId: episode.projectId,
      episodeId: input.episodeId,
      storyboardId: null,
      type: 'assembly',
      status: 'waiting',
      provider: 'ffmpeg',
      inputJson: JSON.stringify({
        audioAssets: selectedAudioAssets.map((asset) => ({
          id: asset.id,
          volume: normalizeMixVolume(asset.volume),
        })),
        materialPlan: storyboards.map((storyboard) => ({
          storyboardId: storyboard.id,
          sequence: storyboard.sequence,
          title: storyboard.title,
        })),
      }),
      outputPath: '',
      errorMessage: '',
      progress: 0,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    store.generationTasks = store.generationTasks.filter(
      (task) =>
        !(
          task.episodeId === input.episodeId &&
          task.type === 'assembly' &&
          task.status !== 'running'
        ),
    );
    store.generationTasks.push(assemblyTask);
  });

  return listTasks(input.databasePath);
}

function createVoiceQueueTask(input: {
  store: Awaited<ReturnType<typeof readStore>>;
  episode: { id: string; projectId: string };
  storyboard: {
    id: string;
    characters: string;
    voiceoverText: string;
    dialogue: string;
    subtitle: string;
    title: string;
  };
  timestamp: string;
}): GenerationTaskRecord {
  const credential = input.store.apiCredentials.find(
    (item) => item.provider === 'voice-clone' && item.enabled,
  );
  const voiceMatch = resolveStoryboardVoice({
    storyboard: input.storyboard,
    characters: input.store.characters.filter(
      (character) => character.projectId === input.episode.projectId,
    ),
    voices: input.store.voices.filter((voice) => voice.projectId === input.episode.projectId),
    voiceSettings: input.store.voiceSettings.find(
      (settings) => settings.projectId === input.episode.projectId,
    ),
  });
  const text =
    input.storyboard.voiceoverText.trim() ||
    input.storyboard.dialogue.trim() ||
    input.storyboard.subtitle.trim();

  return {
    id: randomUUID(),
    projectId: input.episode.projectId,
    episodeId: input.episode.id,
    storyboardId: input.storyboard.id,
    type: 'voice',
    status: text ? 'waiting' : 'failed',
    provider: credential ? 'voice-clone' : 'mock-voice',
    inputJson: JSON.stringify({
      text,
      voiceId: voiceMatch.voiceId,
      characterName: voiceMatch.characterName,
      source: voiceMatch.source,
    }),
    outputPath: '',
    errorMessage: text ? '' : 'No voiceover text found for storyboard.',
    progress: text ? 0 : 100,
    createdAt: input.timestamp,
    updatedAt: input.timestamp,
  };
}

async function createVoiceGenerationTask(input: {
  databasePath: string;
  workspaceDir: string;
  episode: { id: string; projectId: string };
  storyboard: {
    id: string;
    characters: string;
    voiceoverText: string;
    dialogue: string;
    subtitle: string;
    title: string;
  };
  timestamp: string;
}): Promise<GenerationTaskRecord> {
  const store = await readStore(input.databasePath);
  const credential = store.apiCredentials.find(
    (item) => item.provider === 'voice-clone' && item.enabled,
  );
  const voiceMatch = resolveStoryboardVoice({
    storyboard: input.storyboard,
    characters: store.characters.filter(
      (character) => character.projectId === input.episode.projectId,
    ),
    voices: store.voices.filter((voice) => voice.projectId === input.episode.projectId),
  });
  const text =
    input.storyboard.voiceoverText.trim() ||
    input.storyboard.dialogue.trim() ||
    input.storyboard.subtitle.trim();
  const taskBase = {
    id: randomUUID(),
    projectId: input.episode.projectId,
    episodeId: input.episode.id,
    storyboardId: input.storyboard.id,
    type: 'voice',
    provider: credential ? 'voice-clone' : 'mock-voice',
    inputJson: JSON.stringify({
      text,
      voiceId: voiceMatch.voiceId,
      characterName: voiceMatch.characterName,
      source: voiceMatch.source,
    }),
    createdAt: input.timestamp,
    updatedAt: input.timestamp,
  };

  if (!text) {
    return {
      ...taskBase,
      status: 'failed',
      outputPath: '',
      errorMessage: 'No voiceover text found for storyboard.',
      progress: 100,
    };
  }

  try {
    const outputPath = await synthesizeSpeechWithProvider({
      credential: credential ?? null,
      workspaceDir: input.workspaceDir,
      episodeId: input.episode.id,
      storyboardId: input.storyboard.id,
      text,
      voiceId: voiceMatch.voiceId,
    });

    return {
      ...taskBase,
      status: 'completed',
      outputPath,
      errorMessage: '',
      progress: 100,
    };
  } catch (error) {
    return {
      ...taskBase,
      status: 'failed',
      outputPath: '',
      errorMessage: error instanceof Error ? error.message : 'Voice generation failed',
      progress: 100,
    };
  }
}

async function createVideoGenerationTaskWithRetry(input: {
  credential: ApiCredentialRecord;
  storyboard: { id: string; videoPrompt: string; referenceImage: string };
  spec: { aspectRatio: string; resolution: string; durationSeconds: number };
  taskId: string;
  databasePath: string;
}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await createVideoGenerationTask({
        credential: input.credential,
        prompt: input.storyboard.videoPrompt,
        aspectRatio: input.spec.aspectRatio,
        resolution: input.spec.resolution,
        durationSeconds: input.spec.durationSeconds,
        referenceImage: input.storyboard.referenceImage,
        storyboardId: input.storyboard.id,
      });
    } catch (error) {
      if (!shouldRetryVideoCreate(error) || attempt >= VIDEO_CREATE_RETRY_DELAYS_MS.length) {
        throw error;
      }

      const delayMs = getVideoCreateRetryDelayMs(error, attempt);

      await updateTaskRecord(input.databasePath, input.taskId, {
        status: 'retrying',
        errorMessage: `${describeError(error)}; retrying in ${Math.ceil(delayMs / 1000)}s`,
        progress: 10,
      });
      await sleep(delayMs);

      await updateTaskRecord(input.databasePath, input.taskId, {
        status: 'running',
        progress: 10,
      });
    }
  }
}

function shouldRetryVideoCreate(error: unknown) {
  return (
    error instanceof VideoProviderError &&
    [408, 409, 425, 429, 500, 502, 503, 504].includes(error.status)
  );
}

function getVideoCreateRetryDelayMs(error: unknown, attempt: number) {
  if (error instanceof VideoProviderError && error.retryAfterSeconds !== null) {
    return Math.min(error.retryAfterSeconds * 1000, MAX_RETRY_AFTER_MS);
  }

  return VIDEO_CREATE_RETRY_DELAYS_MS[attempt] ?? VIDEO_CREATE_RETRY_DELAYS_MS.at(-1)!;
}

function describeError(error: unknown) {
  return error instanceof Error ? error.message : 'Video generation failed';
}

function sleep(ms: number) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function processQueuedGenerationTasks(input: {
  databasePath: string;
  workspaceDir: string;
  ffmpegPath: string | null;
}) {
  if (queueProcessorRunning) return;

  queueProcessorRunning = true;
  try {
    for (;;) {
      const store = await readStore(input.databasePath);
      const runningVideo = store.generationTasks.some(
        (task) => task.type === 'video' && task.status === 'running',
      );
      const nextVideo = runningVideo
        ? null
        : [...store.generationTasks]
            .reverse()
            .find((task) => task.type === 'video' && task.status === 'waiting');

      if (nextVideo) {
        await runQueuedVideoTask({
          ...input,
          task: nextVideo,
        });
        await sleep(VIDEO_CREATE_SPACING_MS);
        continue;
      }

      const nextVoice = [...store.generationTasks]
        .reverse()
        .find((task) => task.type === 'voice' && task.status === 'waiting');

      if (nextVoice) {
        await runQueuedVoiceTask({
          ...input,
          task: nextVoice,
        });
        continue;
      }

      const nextAssembly = [...store.generationTasks]
        .reverse()
        .find((task) => task.type === 'assembly' && task.status === 'waiting' && task.episodeId);

      if (nextAssembly) {
        const assembled = await tryAssembleQueuedEpisode({
          ...input,
          episodeId: nextAssembly.episodeId!,
        });

        if (assembled) continue;
      }

      break;
    }
  } finally {
    queueProcessorRunning = false;
  }
}

async function runQueuedVideoTask(input: {
  databasePath: string;
  workspaceDir: string;
  task: GenerationTaskRecord;
}) {
  const store = await readStore(input.databasePath);
  const credential = store.apiCredentials.find((item) => item.provider === input.task.provider);

  if (!credential) {
    await updateTaskRecord(input.databasePath, input.task.id, {
      status: 'failed',
      errorMessage: `未找到视频模型配置：${input.task.provider}`,
      progress: 100,
    });
    return;
  }

  const taskInput = parseTaskInput(input.task.inputJson);
  const spec = normalizeVideoSpec(input.task.provider, {
    aspectRatio: String(taskInput.aspectRatio ?? '9:16'),
    resolution: String(taskInput.resolution ?? '720p'),
    durationSeconds: typeof taskInput.durationSeconds === 'number' ? taskInput.durationSeconds : 5,
  });

  await updateTaskRecord(input.databasePath, input.task.id, {
    status: 'running',
    progress: 10,
    errorMessage: '',
  });

  try {
    const providerResult = await createVideoGenerationTaskWithRetry({
      credential,
      storyboard: {
        id: input.task.storyboardId ?? input.task.id,
        videoPrompt: String(taskInput.prompt ?? ''),
        referenceImage: String(taskInput.referenceImage ?? ''),
      },
      spec,
      taskId: input.task.id,
      databasePath: input.databasePath,
    });
    let outputPath = providerResult.outputPath;

    if (providerResult.status === 'completed' && isRemoteUrl(outputPath)) {
      outputPath = await downloadRemoteVideo({
        url: outputPath,
        workspaceDir: input.workspaceDir,
        episodeId: input.task.episodeId ?? 'unknown-episode',
        storyboardId: input.task.storyboardId ?? input.task.id,
        provider: input.task.provider,
      });
    }

    await updateTaskRecord(input.databasePath, input.task.id, {
      status: providerResult.status,
      inputJson: JSON.stringify(providerResult.input),
      outputPath,
      errorMessage: providerResult.errorMessage,
      progress: providerResult.status === 'completed' ? 100 : 25,
    });
  } catch (error) {
    await failOrRetryTask(input.databasePath, input.task, describeError(error));
  }
}

async function runQueuedVoiceTask(input: {
  databasePath: string;
  workspaceDir: string;
  task: GenerationTaskRecord;
}) {
  const store = await readStore(input.databasePath);
  const credential = store.apiCredentials.find(
    (item) => item.provider === 'voice-clone' && item.enabled,
  );
  const taskInput = parseTaskInput(input.task.inputJson);
  const text = String(taskInput.text ?? '').trim();
  const voiceId = String(taskInput.voiceId ?? 'male-qn-qingse');

  if (!text) {
    await updateTaskRecord(input.databasePath, input.task.id, {
      status: 'failed',
      errorMessage: 'No voiceover text found for storyboard.',
      progress: 100,
    });
    return;
  }

  await updateTaskRecord(input.databasePath, input.task.id, {
    status: 'running',
    progress: 20,
    errorMessage: '',
  });

  try {
    const outputPath = await synthesizeSpeechWithProvider({
      credential: credential ?? null,
      workspaceDir: input.workspaceDir,
      episodeId: input.task.episodeId ?? 'unknown-episode',
      storyboardId: input.task.storyboardId ?? input.task.id,
      text,
      voiceId,
    });

    await updateTaskRecord(input.databasePath, input.task.id, {
      status: 'completed',
      outputPath,
      progress: 100,
    });
  } catch (error) {
    await failOrRetryTask(
      input.databasePath,
      input.task,
      error instanceof Error ? error.message : 'Voice generation failed',
    );
  }
}

async function tryAssembleQueuedEpisode(input: {
  databasePath: string;
  workspaceDir: string;
  ffmpegPath: string | null;
  episodeId: string;
}) {
  const store = await readStore(input.databasePath);
  const episodeTasks = store.generationTasks.filter((task) => task.episodeId === input.episodeId);
  const videoTasks = episodeTasks.filter((task) => task.type === 'video');
  const voiceTasks = episodeTasks.filter((task) => task.type === 'voice');
  const blockingStatuses = new Set(['waiting', 'running', 'retrying']);

  if (
    videoTasks.length === 0 ||
    videoTasks.some((task) => task.status !== 'completed') ||
    voiceTasks.some((task) => blockingStatuses.has(task.status))
  ) {
    return false;
  }

  await assembleCompletedEpisode(input);
  return true;
}

function parseTaskInput(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function refreshGenerationTasks(input: {
  databasePath: string;
  workspaceDir: string;
  ffmpegPath: string | null;
}): Promise<GenerationTaskRecord[]> {
  const store = await readStore(input.databasePath);
  const runningVideos = store.generationTasks.filter(
    (task) => task.type === 'video' && task.status === 'running',
  );

  for (const task of runningVideos) {
    const credential = store.apiCredentials.find((item) => item.provider === task.provider);

    if (!credential) continue;

    try {
      const taskInput = JSON.parse(task.inputJson) as { statusUrl?: string };
      const statusUrl = taskInput.statusUrl;

      if (!statusUrl) continue;

      const result = await pollVideoGenerationTask({ credential, statusUrl });

      if (result.status === 'running') continue;

      if (result.status === 'failed') {
        await updateTaskRecord(input.databasePath, task.id, {
          status: 'failed',
          errorMessage: result.errorMessage,
          progress: 100,
        });
        continue;
      }

      const outputPath = result.outputUrl
        ? await downloadRemoteVideo({
            url: result.outputUrl,
            workspaceDir: input.workspaceDir,
            episodeId: task.episodeId ?? 'unknown-episode',
            storyboardId: task.storyboardId ?? task.id,
            provider: task.provider,
          })
        : task.outputPath;

      await updateTaskRecord(input.databasePath, task.id, {
        status: 'completed',
        outputPath,
        progress: 100,
      });
    } catch (error) {
      await updateTaskRecord(input.databasePath, task.id, {
        status: 'failed',
        errorMessage: error instanceof Error ? error.message : '任务刷新失败',
        progress: 100,
      });
    }
  }

  const nextStore = await readStore(input.databasePath);
  const waitingAssemblies = nextStore.generationTasks.filter(
    (task) => task.type === 'assembly' && task.status === 'waiting' && task.episodeId,
  );

  for (const assembly of waitingAssemblies) {
    await assembleCompletedEpisode({
      databasePath: input.databasePath,
      workspaceDir: input.workspaceDir,
      ffmpegPath: input.ffmpegPath,
      episodeId: assembly.episodeId!,
    });
  }

  return listTasks(input.databasePath);
}

export async function updateTaskStatus(input: {
  databasePath: string;
  taskId: string;
  status: GenerationTaskRecord['status'];
}): Promise<GenerationTaskRecord[]> {
  await updateStore(input.databasePath, (store) => {
    const task = store.generationTasks.find((item) => item.id === input.taskId);

    if (task) {
      task.status = input.status;
      if (input.status === 'waiting') {
        task.progress = 0;
        task.errorMessage = '';
        task.outputPath = '';
      }
      task.updatedAt = nowIso();
    }
  });

  return listTasks(input.databasePath);
}

export async function deleteStoryboardTaskPair(input: {
  databasePath: string;
  workspaceDir: string;
  episodeId?: string;
  storyboardId: string;
}): Promise<GenerationTaskRecord[]> {
  const store = await readStore(input.databasePath);
  const targets = store.generationTasks.filter(
    (task) =>
      task.storyboardId === input.storyboardId &&
      (task.type === 'video' || task.type === 'voice') &&
      (!input.episodeId || task.episodeId === input.episodeId),
  );

  await Promise.all(
    targets.map((task) => deleteTaskOutputFile(input.workspaceDir, task.outputPath)),
  );

  await updateStore(input.databasePath, (nextStore) => {
    const targetIds = new Set(targets.map((task) => task.id));
    nextStore.generationTasks = nextStore.generationTasks.filter(
      (task) => !targetIds.has(task.id),
    );
    const storyboard = nextStore.storyboards.find((item) => item.id === input.storyboardId);
    if (storyboard) {
      storyboard.status = 'rejected';
      storyboard.updatedAt = nowIso();
    }
    for (const assembly of nextStore.generationTasks.filter(
      (task) =>
        task.type === 'assembly' &&
        task.episodeId === (input.episodeId ?? targets[0]?.episodeId) &&
        task.status !== 'running',
    )) {
      assembly.status = 'paused';
      assembly.progress = 0;
      assembly.errorMessage =
        'Storyboard media was deleted. Confirm the remaining materials and compose again.';
      assembly.outputPath = '';
      assembly.updatedAt = nowIso();
    }
  });

  return listTasks(input.databasePath);
}

async function deleteTaskOutputFile(workspaceDir: string, outputPath: string) {
  if (!outputPath) return;

  const workspaceRoot = resolve(workspaceDir);
  const absolutePath = resolve(outputPath);
  const isInsideWorkspace =
    absolutePath === workspaceRoot || absolutePath.startsWith(`${workspaceRoot}\\`);

  if (!isInsideWorkspace) return;

  try {
    await unlink(absolutePath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') {
      throw error;
    }
  }
}

async function writeMockOutputs(workspaceDir: string, episodeId: string, shotCount: number) {
  const exportsDir = join(workspaceDir, 'exports');
  const mediaDir = join(workspaceDir, 'media');

  await mkdir(exportsDir, { recursive: true });
  await mkdir(mediaDir, { recursive: true });
  await writeFile(
    join(exportsDir, `${episodeId}-mock-episode.mp4`),
    `Mock MP4 placeholder for ${episodeId}. Shot count: ${shotCount}.\n`,
    'utf8',
  );
  await writeFile(
    join(exportsDir, `${episodeId}-storyboards.csv`),
    'sequence,title,status\n',
    'utf8',
  );
  await writeFile(
    join(exportsDir, `${episodeId}.srt`),
    '1\n00:00:00,000 --> 00:00:06,000\nMock subtitle placeholder\n',
    'utf8',
  );
}

async function assembleCompletedEpisode(input: {
  databasePath: string;
  workspaceDir: string;
  ffmpegPath: string | null;
  episodeId: string;
  audioAssetTracks?: MixAudioTrack[];
}) {
  const store = await readStore(input.databasePath);
  const videoTasks = store.generationTasks.filter(
    (task) => task.episodeId === input.episodeId && task.type === 'video',
  );
  const voiceTasks = store.generationTasks.filter(
    (task) =>
      task.episodeId === input.episodeId &&
      task.type === 'voice' &&
      task.status === 'completed' &&
      task.outputPath,
  );
  const storyboards = store.storyboards
    .filter((storyboard) => storyboard.episodeId === input.episodeId)
    .sort((a, b) => a.sequence - b.sequence);

  if (videoTasks.length === 0 || !videoTasks.every((task) => task.status === 'completed')) {
    return;
  }

  const storyboardOrder = new Map(storyboards.map((storyboard, index) => [storyboard.id, index]));
  const orderedVideoTasks = [...videoTasks].sort(
    (a, b) =>
      (storyboardOrder.get(a.storyboardId ?? '') ?? Number.MAX_SAFE_INTEGER) -
      (storyboardOrder.get(b.storyboardId ?? '') ?? Number.MAX_SAFE_INTEGER),
  );
  const orderedVoiceTasks = [...voiceTasks].sort(
    (a, b) =>
      (storyboardOrder.get(a.storyboardId ?? '') ?? Number.MAX_SAFE_INTEGER) -
      (storyboardOrder.get(b.storyboardId ?? '') ?? Number.MAX_SAFE_INTEGER),
  );

  const outputPath = await assembleEpisodeWithFfmpeg({
    ffmpegPath: resolveFfmpegPath(input.ffmpegPath),
    workspaceDir: input.workspaceDir,
    episodeId: input.episodeId,
    videoPaths: orderedVideoTasks.map((task) => task.outputPath),
    audioPaths: orderedVoiceTasks.map((task) => task.outputPath),
    additionalAudioTracks: input.audioAssetTracks ?? readAssemblyAudioAssetTracks(store, input),
  });

  const assembly = store.generationTasks.find(
    (task) => task.episodeId === input.episodeId && task.type === 'assembly',
  );

  if (!assembly) return;

  await updateTaskRecord(input.databasePath, assembly.id, {
    status: 'completed',
    outputPath,
    progress: 100,
  });
}

function isStoryboardIncluded(status: string) {
  return status === 'selected' || status === 'confirmed';
}

function readAssemblyAudioAssetTracks(
  store: Awaited<ReturnType<typeof readStore>>,
  input: { workspaceDir: string; episodeId: string },
) {
  const assembly = store.generationTasks.find(
    (task) => task.episodeId === input.episodeId && task.type === 'assembly',
  );

  if (!assembly) return [];

  try {
    const payload = JSON.parse(assembly.inputJson) as {
      audioAssetIds?: string[];
      audioAssets?: Array<{ id: string; volume?: number }>;
    };
    const selected: Array<{ id: string; volume?: number }> =
      payload.audioAssets ?? payload.audioAssetIds?.map((id) => ({ id })) ?? [];

    return store.audioAssets
      .filter((asset) => selected.some((item) => item.id === asset.id))
      .map((asset) => {
        const selectedAsset = selected.find((item) => item.id === asset.id);
        return {
          path: resolve(input.workspaceDir, asset.path),
          volume: normalizeMixVolume(selectedAsset?.volume ?? asset.volume),
          loop: asset.kind !== 'sfx',
        };
      });
  } catch {
    return [];
  }
}

function normalizeMixVolume(volume: number) {
  return Number.isFinite(volume) ? Math.min(Math.max(volume, 0), 2) : 0.35;
}

function normalizeRetryLimit(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(Math.max(Math.round(value), 0), 5)
    : 0;
}

async function failOrRetryTask(
  databasePath: string,
  task: GenerationTaskRecord,
  errorMessage: string,
) {
  const taskInput = parseTaskInput(task.inputJson);
  const retryCount = normalizeRetryLimit(taskInput.retryCount);
  const maxAutoRetries = normalizeRetryLimit(taskInput.maxAutoRetries);

  if (retryCount < maxAutoRetries) {
    await updateTaskRecord(databasePath, task.id, {
      status: 'waiting',
      inputJson: JSON.stringify({ ...taskInput, retryCount: retryCount + 1 }),
      errorMessage: `自动重试 ${retryCount + 1}/${maxAutoRetries}：${errorMessage}`,
      progress: 0,
    });
    return;
  }

  await updateTaskRecord(databasePath, task.id, {
    status: 'failed',
    errorMessage,
    progress: 100,
  });
}

function resolveStoryboardVoice(input: {
  storyboard: { characters: string; voiceoverText: string; dialogue: string; title: string };
  characters: CharacterRecord[];
  voices: VoiceRecord[];
  voiceSettings?: VoiceSettingsRecord;
}) {
  const storyboardText = [
    input.storyboard.characters,
    input.storyboard.voiceoverText,
    input.storyboard.dialogue,
    input.storyboard.title,
  ].join('\n');
  const isNarration = !input.storyboard.dialogue.trim() && input.storyboard.voiceoverText.trim();
  const character = isNarration
    ? input.characters.find((item) => item.roleType === 'narrator')
    : (input.characters.find(
        (item) =>
          item.name &&
          (storyboardText.includes(item.name) ||
            item.aliases
              .split(/[,，、\s]+/)
              .filter(Boolean)
              .some((alias) => storyboardText.includes(alias))),
      ) ?? input.characters.find((item) => item.voiceId));
  const configuredVoiceId =
    (isNarration ? input.voiceSettings?.narratorVoiceId : '') ||
    character?.voiceId ||
    input.voiceSettings?.defaultVoiceId ||
    '';
  const voice = configuredVoiceId
    ? input.voices.find(
        (item) =>
          item.id === configuredVoiceId ||
          item.externalVoiceId === configuredVoiceId ||
          item.name === configuredVoiceId,
      )
    : null;
  const voiceId = voice?.externalVoiceId || configuredVoiceId || 'male-qn-qingse';

  return {
    voiceId,
    characterName: character?.name ?? '',
    source: voice ? 'bound-character-voice' : configuredVoiceId ? 'character-voice-id' : 'fallback',
  };
}

async function updateTaskRecord(
  databasePath: string,
  taskId: string,
  patch: Partial<GenerationTaskRecord>,
) {
  await updateStore(databasePath, (store) => {
    const task = store.generationTasks.find((item) => item.id === taskId);

    if (!task) return;

    Object.assign(task, patch, { updatedAt: nowIso() });
  });
}

function isRemoteUrl(value: string) {
  return value.startsWith('http://') || value.startsWith('https://');
}
