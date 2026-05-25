import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export type LocalStore = {
  projects: Array<{
    id: string;
    name: string;
    workspaceDir: string;
    createdAt: string;
    updatedAt: string;
  }>;
  scriptImports: Array<{
    id: string;
    projectId: string;
    rawText: string;
    episodeCount: number;
    createdAt: string;
  }>;
  episodes: Array<{
    id: string;
    projectId: string;
    importId: string;
    episodeNumber: number;
    title: string;
    rawText: string;
    createdAt: string;
    updatedAt: string;
  }>;
  projectMemories: Array<{
    projectId: string;
    worldSetting: string;
    characterSummary: string;
    plotSummary: string;
    updatedAt: string;
  }>;
  episodeSummaries: Array<{
    episodeId: string;
    projectId: string;
    episodeNumber: number;
    title: string;
    summary: string;
    endingHook: string;
    updatedAt: string;
  }>;
  storyboards: Array<{
    id: string;
    episodeId: string;
    sequence: number;
    title: string;
    sourceSegment: string;
    visualDescription: string;
    characters: string;
    scene: string;
    cameraLanguage: string;
    mood: string;
    dialogue: string;
    subtitle: string;
    voiceoverText: string;
    videoPrompt: string;
    durationSeconds: number;
    style: string;
    referenceImage: string;
    needsRegeneration: boolean;
    videoPromptLocked: boolean;
    promptStatus: 'draft' | 'edited' | 'locked';
    promptModel: 'mock' | 'gpt' | 'gemini' | 'doubao';
    status: 'draft' | 'pending' | 'selected' | 'rejected' | 'confirmed';
    createdAt: string;
    updatedAt: string;
  }>;
  characters: Array<{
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
  }>;
  voiceSettings: Array<{
    projectId: string;
    narratorVoiceId: string;
    defaultVoiceId: string;
    unboundPolicy: 'default' | 'skip' | 'fail';
    updatedAt: string;
  }>;
  voices: Array<{
    id: string;
    projectId: string;
    name: string;
    samplePath: string;
    provider: string;
    externalVoiceId: string;
    status: string;
    createdAt: string;
    updatedAt: string;
  }>;
  audioAssets: Array<{
    id: string;
    projectId: string;
    name: string;
    kind: 'bgm' | 'sfx' | 'ambience';
    path: string;
    volume: number;
    createdAt: string;
    updatedAt: string;
  }>;
  apiCredentials: Array<{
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
  }>;
  generationTasks: Array<{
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
  }>;
};

export async function readStore(databasePath: string): Promise<LocalStore> {
  await mkdir(dirname(databasePath), { recursive: true });

  try {
    const content = await readFile(databasePath, 'utf8');
    return normalizeStore(JSON.parse(content) as Partial<LocalStore>);
  } catch {
    const store = normalizeStore({});
    await writeStore(databasePath, store);
    return store;
  }
}

export async function writeStore(databasePath: string, store: LocalStore) {
  await mkdir(dirname(databasePath), { recursive: true });
  await writeFile(databasePath, `${JSON.stringify(normalizeStore(store), null, 2)}\n`, 'utf8');
}

export async function updateStore<T>(
  databasePath: string,
  updater: (store: LocalStore) => T,
): Promise<T> {
  const store = await readStore(databasePath);
  const result = updater(store);
  await writeStore(databasePath, store);
  return result;
}

export function nowIso() {
  return new Date().toISOString();
}

function normalizeStore(input: Partial<LocalStore>): LocalStore {
  const store: LocalStore = {
    projects: input.projects ?? [],
    scriptImports: input.scriptImports ?? [],
    episodes: input.episodes ?? [],
    projectMemories: input.projectMemories ?? [],
    episodeSummaries: input.episodeSummaries ?? [],
    storyboards: input.storyboards ?? [],
    characters: input.characters ?? [],
    voices: input.voices ?? [],
    audioAssets: input.audioAssets ?? [],
    voiceSettings: input.voiceSettings ?? [],
    apiCredentials: input.apiCredentials ?? [],
    generationTasks: input.generationTasks ?? [],
  };

  store.characters = store.characters.map((character) => ({
    ...character,
    voiceId: character.voiceId ?? '',
    roleType: character.roleType ?? 'supporting',
    aliases: character.aliases ?? '',
  }));
  store.storyboards = store.storyboards.map((storyboard) => ({
    ...storyboard,
    videoPromptLocked: storyboard.videoPromptLocked ?? false,
    promptStatus: storyboard.promptStatus ?? (storyboard.videoPromptLocked ? 'locked' : 'draft'),
  }));
  seedCredentials(store);
  return store;
}

function seedCredentials(store: LocalStore) {
  const providers: LocalStore['apiCredentials'] = [
    {
      provider: 'gpt',
      displayName: 'ChatGPT（云雾）',
      protocol: 'openai-compatible',
      baseUrl: 'https://yunwu.ai/v1',
      createPath: '/chat/completions',
      statusPath: '',
      modelName: 'gpt-4o-mini',
      apiKey: '',
      enabled: false,
      updatedAt: nowIso(),
    },
    {
      provider: 'gemini',
      displayName: 'Gemini（云雾）',
      protocol: 'openai-compatible',
      baseUrl: 'https://yunwu.ai/v1',
      createPath: '/chat/completions',
      statusPath: '',
      modelName: 'gemini-2.5-flash',
      apiKey: '',
      enabled: false,
      updatedAt: nowIso(),
    },
    {
      provider: 'doubao',
      displayName: '豆包（云雾）',
      protocol: 'openai-compatible',
      baseUrl: 'https://yunwu.ai/v1',
      createPath: '/chat/completions',
      statusPath: '',
      modelName: 'doubao-seed-2-0-mini-260215',
      apiKey: '',
      enabled: false,
      updatedAt: nowIso(),
    },
    {
      provider: 'jimeng-2',
      displayName: '即梦 / Seedance（云雾）',
      protocol: 'yunwu-seedance-video',
      baseUrl: 'https://yunwu.ai',
      createPath: '/volc/v1/contents/generations/tasks',
      statusPath: '/volc/v1/contents/generations/tasks/{taskId}',
      modelName: 'doubao-seedance-1-5-pro-251215',
      apiKey: '',
      enabled: false,
      updatedAt: nowIso(),
    },
    {
      provider: 'grok-imagine',
      displayName: 'Grok Imagine（云雾）',
      protocol: 'yunwu-grok-video',
      baseUrl: 'https://yunwu.ai',
      createPath: '/v1/video/create',
      statusPath: '/v1/video/query?id={taskId}',
      modelName: 'grok-video-3',
      apiKey: '',
      enabled: false,
      updatedAt: nowIso(),
    },
    {
      provider: 'voice-clone',
      displayName: 'MiniMax 声音克隆（云雾）',
      protocol: 'minimax-voice-clone',
      baseUrl: 'https://yunwu.ai',
      createPath: '/minimax/v1/voice_clone',
      statusPath: '/minimax/v1/files',
      modelName: 'speech-2.8-turbo',
      apiKey: '',
      enabled: false,
      updatedAt: nowIso(),
    },
  ];

  for (const provider of providers) {
    const existing = store.apiCredentials.find((item) => item.provider === provider.provider);

    if (!existing) {
      store.apiCredentials.push(provider);
    } else {
      const shouldRefreshDefaults =
        !existing.apiKey.trim() || isOldBundledDefault(existing.provider, existing.baseUrl);
      const shouldRefreshEndpoint = shouldRefreshDefaults || isOldBundledEndpoint(existing);

      existing.displayName =
        shouldRefreshDefaults || isCorruptedDisplayName(existing.displayName)
          ? provider.displayName
          : existing.displayName;
      existing.protocol = shouldRefreshEndpoint ? provider.protocol : existing.protocol;
      existing.baseUrl = shouldRefreshEndpoint ? provider.baseUrl : existing.baseUrl;
      existing.createPath = shouldRefreshEndpoint ? provider.createPath : existing.createPath;
      existing.statusPath = shouldRefreshEndpoint ? provider.statusPath : existing.statusPath;
      existing.modelName =
        shouldRefreshEndpoint || isOldBundledModel(existing.provider, existing.modelName)
          ? provider.modelName
          : existing.modelName;
    }
  }
}

function isOldBundledDefault(provider: string, baseUrl: string) {
  return (
    (provider === 'gpt' && baseUrl === 'https://api.openai.com/v1') ||
    (provider === 'gemini' && baseUrl === 'https://generativelanguage.googleapis.com/v1beta') ||
    (provider === 'doubao' && baseUrl === 'https://ark.cn-beijing.volces.com/api/v3') ||
    (provider === 'jimeng-2' && (baseUrl === '' || baseUrl === 'https://yunwu.ai')) ||
    (provider === 'grok-imagine' && baseUrl === 'https://api.x.ai/v1') ||
    (provider === 'voice-clone' && baseUrl === '')
  );
}

function isOldBundledModel(provider: string, modelName: string) {
  return (
    (provider === 'doubao' &&
      ['doubao-1.5-pro-32k', 'doubao-1.5-pro-32k-250115'].includes(modelName)) ||
    (provider === 'jimeng-2' && ['jimeng-seedance', 'jimeng-2'].includes(modelName)) ||
    (provider === 'grok-imagine' && ['grok-video-3-10s', 'grok-videos'].includes(modelName))
  );
}

function isOldBundledEndpoint(credential: LocalStore['apiCredentials'][number]) {
  return (
    (credential.provider === 'jimeng-2' &&
      credential.baseUrl === 'https://yunwu.ai' &&
      (credential.createPath === '/jimeng/submit/videos' ||
        credential.statusPath === '/jimeng/fetch/{taskId}' ||
        credential.protocol === 'yunwu-jimeng-video')) ||
    (credential.provider === 'grok-imagine' &&
      credential.baseUrl === 'https://yunwu.ai' &&
      credential.createPath === '/v1/video/create' &&
      (credential.protocol === 'generic-video-async' ||
        ['grok-video-3-10s', 'grok-videos'].includes(credential.modelName)))
  );
}

function isCorruptedDisplayName(displayName: string) {
  return /锛|璞|闆|澹|鍏|鍗/.test(displayName);
}
