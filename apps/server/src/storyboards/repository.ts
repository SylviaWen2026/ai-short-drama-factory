import { randomUUID } from 'node:crypto';
import { nowIso, readStore, updateStore } from '../storage/json-store.js';
import type { PromptModelName } from './generator.js';
import type { StoryboardGenerationOptions } from './generator.js';
import { generateStoryboardDrafts } from './generator.js';
import { generateStoryboardDraftsWithProvider, rewriteStoryboardWithProvider } from './provider.js';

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

export async function listStoryboards(
  databasePath: string,
  episodeId: string,
): Promise<StoryboardRecord[]> {
  const store = await readStore(databasePath);
  return store.storyboards
    .filter((storyboard) => storyboard.episodeId === episodeId)
    .sort((a, b) => a.sequence - b.sequence);
}

export async function generateStoryboards(input: {
  databasePath: string;
  episodeId: string;
  promptModel: PromptModelName;
  replaceExisting: boolean;
  maxRawTextChars: number;
  options?: StoryboardGenerationOptions;
}): Promise<StoryboardRecord[]> {
  const store = await readStore(input.databasePath);
  const episode = store.episodes.find((item) => item.id === input.episodeId);

  if (!episode) {
    throw new Error('Episode not found');
  }

  if (episode.rawText.length > input.maxRawTextChars) {
    throw new Error(
      `当前单集文案 ${episode.rawText.length} 字，超过 ${input.maxRawTextChars} 字的 AI 分镜上限，请拆成上下集或分段生成。`,
    );
  }

  const projectMemory = store.projectMemories.find((item) => item.projectId === episode.projectId);
  const episodeSummaries = store.episodeSummaries
    .filter(
      (summary) =>
        summary.projectId === episode.projectId &&
        summary.episodeNumber < episode.episodeNumber &&
        summary.episodeNumber >= episode.episodeNumber - 3,
    )
    .sort((a, b) => a.episodeNumber - b.episodeNumber);

  const existing = store.storyboards
    .filter((storyboard) => storyboard.episodeId === input.episodeId)
    .sort((a, b) => a.sequence - b.sequence);

  if (existing.length > 0 && !input.replaceExisting) {
    return existing;
  }

  const credential = store.apiCredentials.find((item) => item.provider === input.promptModel);
  const drafts =
    input.promptModel === 'mock'
      ? generateStoryboardDrafts({
          episodeTitle: episode.title,
          rawText: episode.rawText,
          promptModel: input.promptModel,
          projectContext: buildProjectContext(projectMemory, episodeSummaries),
          options: input.options,
        })
      : await generateStoryboardDraftsWithProvider({
          episodeTitle: episode.title,
          rawText: episode.rawText,
          promptModel: input.promptModel,
          projectContext: buildProjectContext(projectMemory, episodeSummaries),
          options: input.options,
          credential: credential ?? {
            provider: input.promptModel,
            displayName: input.promptModel,
            protocol: 'openai-compatible',
            baseUrl: '',
            createPath: '/chat/completions',
            statusPath: '',
            modelName: '',
            apiKey: '',
            enabled: false,
            updatedAt: nowIso(),
          },
        });

  return updateStore(input.databasePath, (store) => {
    const timestamp = nowIso();
    const storyboards = drafts.map((draft) => ({
      id: randomUUID(),
      episodeId: input.episodeId,
      ...draft,
      createdAt: timestamp,
      updatedAt: timestamp,
    }));

    store.storyboards = store.storyboards.filter(
      (storyboard) => storyboard.episodeId !== input.episodeId,
    );
    store.storyboards.push(...storyboards);

    return storyboards;
  });
}

function buildProjectContext(
  projectMemory:
    | { worldSetting: string; characterSummary: string; plotSummary: string }
    | undefined,
  episodeSummaries: Array<{ episodeNumber: number; summary: string; endingHook: string }>,
) {
  return [
    projectMemory?.worldSetting ? `世界观：${projectMemory.worldSetting}` : '',
    projectMemory?.characterSummary ? `角色记忆：${projectMemory.characterSummary}` : '',
    episodeSummaries.length > 0
      ? `前情摘要：\n${episodeSummaries
          .map(
            (summary) =>
              `第 ${summary.episodeNumber} 集：${summary.summary}\n结尾：${summary.endingHook}`,
          )
          .join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export async function updateStoryboard(input: {
  databasePath: string;
  storyboard: StoryboardRecord;
}): Promise<StoryboardRecord> {
  return updateStore(input.databasePath, (store) => {
    const index = store.storyboards.findIndex(
      (storyboard) => storyboard.id === input.storyboard.id,
    );

    if (index === -1) {
      throw new Error('Storyboard not found');
    }

    const saved = {
      ...input.storyboard,
      updatedAt: nowIso(),
    };
    store.storyboards[index] = saved;
    return saved;
  });
}

export async function rewriteStoryboard(input: {
  databasePath: string;
  storyboardId: string;
  promptModel: PromptModelName;
  rewriteInstruction: string;
}): Promise<StoryboardRecord> {
  const store = await readStore(input.databasePath);
  const storyboard = store.storyboards.find((item) => item.id === input.storyboardId);

  if (!storyboard) {
    throw new Error('Storyboard not found');
  }

  if (!input.rewriteInstruction.trim()) {
    throw new Error('Rewrite instruction is required');
  }

  const credential = store.apiCredentials.find((item) => item.provider === input.promptModel);
  const draft =
    input.promptModel === 'mock'
      ? {
          ...storyboard,
          videoPrompt: `${storyboard.videoPrompt}\nRewrite note: ${input.rewriteInstruction}`,
          needsRegeneration: true,
          promptModel: input.promptModel,
          status: 'draft' as const,
        }
      : await rewriteStoryboardWithProvider({
          storyboard,
          promptModel: input.promptModel,
          rewriteInstruction: input.rewriteInstruction,
          credential: credential ?? {
            provider: input.promptModel,
            displayName: input.promptModel,
            protocol: 'openai-compatible',
            baseUrl: '',
            createPath: '/chat/completions',
            statusPath: '',
            modelName: '',
            apiKey: '',
            enabled: false,
            updatedAt: nowIso(),
          },
        });

  return updateStore(input.databasePath, (store) => {
    const index = store.storyboards.findIndex((item) => item.id === input.storyboardId);

    if (index === -1) {
      throw new Error('Storyboard not found');
    }

    const saved: StoryboardRecord = {
      ...store.storyboards[index],
      ...draft,
      videoPrompt: storyboard.videoPromptLocked ? storyboard.videoPrompt : draft.videoPrompt,
      videoPromptLocked: storyboard.videoPromptLocked,
      promptStatus: storyboard.videoPromptLocked ? 'locked' : draft.promptStatus,
      id: input.storyboardId,
      episodeId: storyboard.episodeId,
      sequence: storyboard.sequence,
      createdAt: storyboard.createdAt,
      updatedAt: nowIso(),
    };

    store.storyboards[index] = saved;
    return saved;
  });
}

export async function deleteStoryboard(input: {
  databasePath: string;
  storyboardId: string;
}): Promise<StoryboardRecord[]> {
  return updateStore(input.databasePath, (store) => {
    const target = store.storyboards.find((storyboard) => storyboard.id === input.storyboardId);

    if (!target) {
      throw new Error('Storyboard not found');
    }

    store.storyboards = store.storyboards
      .filter((storyboard) => storyboard.id !== input.storyboardId)
      .map((storyboard) =>
        storyboard.episodeId === target.episodeId
          ? {
              ...storyboard,
              sequence:
                storyboard.sequence > target.sequence
                  ? storyboard.sequence - 1
                  : storyboard.sequence,
              updatedAt: nowIso(),
            }
          : storyboard,
      );

    return store.storyboards
      .filter((storyboard) => storyboard.episodeId === target.episodeId)
      .sort((a, b) => a.sequence - b.sequence);
  });
}
