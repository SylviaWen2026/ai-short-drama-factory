export type HealthResponse = {
  ok: boolean;
  service: string;
  projectRoot: string;
  workspaceDir: string;
  cacheDir: string;
  databasePath: string;
  databaseInitialized: boolean;
};

export type AppSettings = {
  workspaceDir: string;
  databasePath: string;
  cacheDir: string;
  ffmpegPath: string | null;
};

export type ProjectRecord = {
  id: string;
  name: string;
  workspaceDir: string;
  createdAt: string;
  updatedAt: string;
};

export type EpisodeRecord = {
  id: string;
  projectId: string;
  episodeNumber: number;
  title: string;
  rawText: string;
  createdAt: string;
  updatedAt: string;
};

export type ParsedEpisode = {
  id: string;
  projectId: string;
  episodeNumber: number;
  title: string;
  rawText: string;
  createdAt: string;
  updatedAt: string;
};

export type PromptModelName = 'mock' | 'gpt' | 'gemini' | 'doubao';

export type StoryboardRecord = {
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
  promptModel: PromptModelName;
  status: 'draft' | 'pending' | 'selected' | 'rejected' | 'confirmed';
  createdAt: string;
  updatedAt: string;
};

export type CharacterRecord = {
  id?: string;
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
  voiceId?: string;
  roleType?: 'lead' | 'supporting' | 'narrator' | 'extra';
  aliases?: string;
  createdAt?: string;
  updatedAt?: string;
};

export type VoiceSettingsRecord = {
  projectId: string;
  narratorVoiceId: string;
  defaultVoiceId: string;
  unboundPolicy: 'default' | 'skip' | 'fail';
  updatedAt?: string;
};

export type CharacterCandidateRecord = {
  name: string;
  count: number;
  sources: string[];
  description: string;
};

export type VoiceRecord = {
  id?: string;
  projectId: string;
  name: string;
  samplePath: string;
  provider: string;
  externalVoiceId: string;
  status: string;
  createdAt?: string;
  updatedAt?: string;
};

export type AudioAssetRecord = {
  id?: string;
  projectId: string;
  name: string;
  kind: 'bgm' | 'sfx' | 'ambience';
  path: string;
  volume: number;
  createdAt?: string;
  updatedAt?: string;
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

const API_BASE_URL = 'http://127.0.0.1:48180';

export async function getHealth(): Promise<HealthResponse> {
  return requestJson<HealthResponse>('/health');
}

export async function getSettings(): Promise<AppSettings> {
  return requestJson<AppSettings>('/settings');
}

export async function saveSettings(settings: AppSettings): Promise<AppSettings> {
  return requestJson<AppSettings>('/settings', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
    },
    body: JSON.stringify(settings),
  });
}

export async function listProjects(): Promise<ProjectRecord[]> {
  const response = await requestJson<{ projects: ProjectRecord[] }>('/projects');
  return response.projects;
}

export async function listEpisodes(projectId: string): Promise<EpisodeRecord[]> {
  const response = await requestJson<{ episodes: EpisodeRecord[] }>(
    `/episodes?projectId=${encodeURIComponent(projectId)}`,
  );
  return response.episodes;
}

export async function parseScript(rawText: string): Promise<ParsedEpisode[]> {
  const response = await requestJson<{
    episodes: Array<{ episodeNumber: number; title: string; rawText: string }>;
  }>('/scripts/parse', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
    },
    body: JSON.stringify({ rawText }),
  });

  return response.episodes.map((episode) => ({
    id: `parsed-${episode.episodeNumber}`,
    projectId: 'preview',
    episodeNumber: episode.episodeNumber,
    title: episode.title,
    rawText: episode.rawText,
    createdAt: '',
    updatedAt: '',
  }));
}

export async function importScript(input: {
  projectName: string;
  rawText: string;
}): Promise<{ project: ProjectRecord; episodes: EpisodeRecord[] }> {
  return requestJson<{ project: ProjectRecord; episodes: EpisodeRecord[] }>('/scripts/import', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
    },
    body: JSON.stringify(input),
  });
}

export async function appendScript(input: {
  projectId: string;
  rawText: string;
}): Promise<{ project: ProjectRecord; episodes: EpisodeRecord[] }> {
  return requestJson<{ project: ProjectRecord; episodes: EpisodeRecord[] }>('/scripts/append', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
    },
    body: JSON.stringify(input),
  });
}

export async function listStoryboards(episodeId: string): Promise<StoryboardRecord[]> {
  const response = await requestJson<{ storyboards: StoryboardRecord[] }>(
    `/storyboards?episodeId=${encodeURIComponent(episodeId)}`,
  );
  return response.storyboards;
}

export async function generateStoryboards(input: {
  episodeId: string;
  promptModel: PromptModelName;
  replaceExisting: boolean;
  targetCount?: number;
  defaultDurationSeconds?: number;
  stylePreset?: string;
  preserveDialogue?: boolean;
  aspectRatio?: string;
}): Promise<StoryboardRecord[]> {
  const response = await requestJson<{ storyboards: StoryboardRecord[] }>('/storyboards/generate', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
    },
    body: JSON.stringify(input),
  });

  return response.storyboards;
}

export async function updateStoryboard(storyboard: StoryboardRecord): Promise<StoryboardRecord> {
  const response = await requestJson<{ storyboard: StoryboardRecord }>('/storyboards/update', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
    },
    body: JSON.stringify({ storyboard }),
  });

  return response.storyboard;
}

export async function rewriteStoryboard(input: {
  storyboardId: string;
  promptModel: PromptModelName;
  rewriteInstruction: string;
}): Promise<StoryboardRecord> {
  const response = await requestJson<{ storyboard: StoryboardRecord }>('/storyboards/rewrite', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
    },
    body: JSON.stringify(input),
  });

  return response.storyboard;
}

export async function deleteStoryboard(storyboardId: string): Promise<StoryboardRecord[]> {
  const response = await requestJson<{ storyboards: StoryboardRecord[] }>('/storyboards/delete', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
    },
    body: JSON.stringify({ storyboardId }),
  });

  return response.storyboards;
}

export async function listCharacters(projectId: string): Promise<CharacterRecord[]> {
  const response = await requestJson<{ characters: CharacterRecord[] }>(
    `/characters?projectId=${encodeURIComponent(projectId)}`,
  );
  return response.characters;
}

export async function saveCharacter(character: CharacterRecord): Promise<CharacterRecord> {
  const response = await requestJson<{ character: CharacterRecord }>('/characters/save', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ character }),
  });
  return response.character;
}

export async function deleteCharacter(input: {
  projectId: string;
  characterId: string;
}): Promise<CharacterRecord[]> {
  const response = await requestJson<{ characters: CharacterRecord[] }>('/characters/delete', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  return response.characters;
}

export async function getVoiceSettings(projectId: string): Promise<VoiceSettingsRecord> {
  const response = await requestJson<{ settings: VoiceSettingsRecord }>(
    `/voice-settings?projectId=${encodeURIComponent(projectId)}`,
  );
  return response.settings;
}

export async function saveVoiceSettings(
  settings: VoiceSettingsRecord,
): Promise<VoiceSettingsRecord> {
  const response = await requestJson<{ settings: VoiceSettingsRecord }>('/voice-settings/save', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ settings }),
  });
  return response.settings;
}

export async function detectCharacterCandidates(
  projectId: string,
): Promise<CharacterCandidateRecord[]> {
  const response = await requestJson<{ candidates: CharacterCandidateRecord[] }>(
    '/characters/detect',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ projectId }),
    },
  );
  return response.candidates;
}

export async function listVoices(projectId: string): Promise<VoiceRecord[]> {
  const response = await requestJson<{ voices: VoiceRecord[] }>(
    `/voices?projectId=${encodeURIComponent(projectId)}`,
  );
  return response.voices;
}

export async function saveVoice(voice: VoiceRecord): Promise<VoiceRecord> {
  const response = await requestJson<{ voice: VoiceRecord }>('/voices/save', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ voice }),
  });
  return response.voice;
}

export async function listAudioAssets(projectId: string): Promise<AudioAssetRecord[]> {
  const response = await requestJson<{ audioAssets: AudioAssetRecord[] }>(
    `/audio-assets?projectId=${encodeURIComponent(projectId)}`,
  );
  return response.audioAssets;
}

export async function saveAudioAsset(audioAsset: AudioAssetRecord): Promise<AudioAssetRecord> {
  const response = await requestJson<{ audioAsset: AudioAssetRecord }>('/audio-assets/save', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ audioAsset }),
  });
  return response.audioAsset;
}

export async function generateAudioAsset(input: {
  projectId: string;
  name: string;
  kind: AudioAssetRecord['kind'];
  volume: number;
}): Promise<AudioAssetRecord> {
  const response = await requestJson<{ audioAsset: AudioAssetRecord }>('/audio-assets/generate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  return response.audioAsset;
}

export async function listApiCredentials(): Promise<ApiCredentialRecord[]> {
  const response = await requestJson<{ credentials: ApiCredentialRecord[] }>('/api-credentials');
  return response.credentials;
}

export async function saveApiCredential(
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
  >,
): Promise<ApiCredentialRecord> {
  const response = await requestJson<{ credential: ApiCredentialRecord }>('/api-credentials/save', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ credential }),
  });
  return response.credential;
}

export async function listTasks(): Promise<GenerationTaskRecord[]> {
  const response = await requestJson<{ tasks: GenerationTaskRecord[] }>('/tasks');
  return response.tasks;
}

export async function generateEpisodeTasks(input: {
  episodeId: string;
  provider: string;
  aspectRatio: string;
  resolution: string;
  durationSeconds: number;
  audioAssetIds?: string[];
  maxAutoRetries?: number;
}): Promise<GenerationTaskRecord[]> {
  const response = await requestJson<{ tasks: GenerationTaskRecord[] }>('/tasks/generate-episode', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  return response.tasks;
}

export async function composeEpisodeTasks(input: {
  episodeId: string;
  audioAssetIds?: string[];
}): Promise<GenerationTaskRecord[]> {
  const response = await requestJson<{ tasks: GenerationTaskRecord[] }>('/tasks/compose-episode', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  return response.tasks;
}

export async function deleteStoryboardTaskPair(input: {
  episodeId?: string;
  storyboardId: string;
}): Promise<GenerationTaskRecord[]> {
  const response = await requestJson<{ tasks: GenerationTaskRecord[] }>(
    '/tasks/delete-storyboard-pair',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    },
  );
  return response.tasks;
}

export async function updateTaskStatus(input: {
  taskId: string;
  status: GenerationTaskRecord['status'];
}): Promise<GenerationTaskRecord[]> {
  const response = await requestJson<{ tasks: GenerationTaskRecord[] }>('/tasks/status', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  return response.tasks;
}

export async function refreshTasks(): Promise<GenerationTaskRecord[]> {
  const response = await requestJson<{ tasks: GenerationTaskRecord[] }>('/tasks/refresh', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
  });
  return response.tasks;
}

export type UploadedAsset = {
  relativePath: string;
  absolutePath: string;
  fileName: string;
  contentType: string;
};

export async function uploadAsset(input: {
  projectId: string;
  assetType: string;
  slot: string;
  file: File;
}): Promise<UploadedAsset> {
  const formData = new FormData();
  formData.append('projectId', input.projectId);
  formData.append('assetType', input.assetType);
  formData.append('slot', input.slot);
  formData.append('file', input.file);

  const response = await fetch(`${API_BASE_URL}/assets/upload`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    throw new Error(`Request failed: ${response.status}`);
  }

  const payload = (await response.json()) as { asset: UploadedAsset };
  return payload.asset;
}

export function assetPreviewUrl(relativePath: string) {
  return `${API_BASE_URL}/assets/file?path=${encodeURIComponent(relativePath)}`;
}

export function taskOutputUrl(taskId: string) {
  return `${API_BASE_URL}/tasks/output?taskId=${encodeURIComponent(taskId)}`;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, init);

  if (!response.ok) {
    let message = `Request failed: ${response.status}`;

    try {
      const payload = (await response.json()) as { message?: unknown; error?: unknown };

      if (typeof payload.message === 'string' && payload.message.trim()) {
        message = payload.message;
      } else if (typeof payload.error === 'string' && payload.error.trim()) {
        message = `${message}: ${payload.error}`;
      }
    } catch {
      // Keep the HTTP status fallback when the server did not return JSON.
    }

    throw new Error(message);
  }

  return (await response.json()) as T;
}
