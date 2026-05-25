import { randomUUID } from 'node:crypto';
import { nowIso, readStore, updateStore } from '../storage/json-store.js';
import { rebuildProjectMemory } from './memory.js';
import type { ParsedEpisode } from './parser.js';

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

export async function listProjects(databasePath: string): Promise<ProjectRecord[]> {
  const store = await readStore(databasePath);
  return [...store.projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getProject(
  databasePath: string,
  projectId: string,
): Promise<ProjectRecord | null> {
  const store = await readStore(databasePath);
  return store.projects.find((project) => project.id === projectId) ?? null;
}

export async function listEpisodes(
  databasePath: string,
  projectId: string,
): Promise<EpisodeRecord[]> {
  const store = await readStore(databasePath);
  return store.episodes
    .filter((episode) => episode.projectId === projectId)
    .sort((a, b) => a.episodeNumber - b.episodeNumber);
}

export async function importScriptEpisodes(input: {
  databasePath: string;
  workspaceDir: string;
  projectName: string;
  rawText: string;
  episodes: ParsedEpisode[];
}): Promise<{ project: ProjectRecord; episodes: EpisodeRecord[] }> {
  const projectId = randomUUID();
  const importId = randomUUID();
  const timestamp = nowIso();

  return updateStore(input.databasePath, (store) => {
    const project: ProjectRecord = {
      id: projectId,
      name: input.projectName,
      workspaceDir: input.workspaceDir,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const episodes = input.episodes.map((episode) => ({
      id: randomUUID(),
      projectId,
      importId,
      episodeNumber: episode.episodeNumber,
      title: episode.title,
      rawText: episode.rawText,
      createdAt: timestamp,
      updatedAt: timestamp,
    }));

    store.projects.unshift(project);
    store.scriptImports.unshift({
      id: importId,
      projectId,
      rawText: input.rawText,
      episodeCount: input.episodes.length,
      createdAt: timestamp,
    });
    store.episodes.push(...episodes);
    rebuildProjectMemory(store, projectId, timestamp);

    return { project, episodes };
  });
}

export async function appendScriptEpisodes(input: {
  databasePath: string;
  projectId: string;
  rawText: string;
  episodes: ParsedEpisode[];
}): Promise<{ project: ProjectRecord; episodes: EpisodeRecord[] }> {
  const importId = randomUUID();
  const timestamp = nowIso();

  return updateStore(input.databasePath, (store) => {
    const project = store.projects.find((item) => item.id === input.projectId);

    if (!project) {
      throw new Error('Project not found');
    }

    const existingEpisodes = store.episodes.filter((episode) => episode.projectId === input.projectId);
    const lastEpisodeNumber = Math.max(0, ...existingEpisodes.map((episode) => episode.episodeNumber));
    const shouldContinueNumbering =
      input.episodes.length > 0 && input.episodes[0]?.title.includes('智能分集');
    const episodes = input.episodes.map((episode, index) => {
      const episodeNumber = shouldContinueNumbering
        ? lastEpisodeNumber + index + 1
        : episode.episodeNumber;
      const title = shouldContinueNumbering
        ? `第 ${episodeNumber} 集 智能分集`
        : episode.title.replace(/第\s*\d+\s*集/, `第 ${episodeNumber} 集`);

      return {
        id: randomUUID(),
        projectId: input.projectId,
        importId,
        episodeNumber,
        title,
        rawText: episode.rawText.replace(/第\s*\d+\s*集\s*智能分集/, title),
        createdAt: timestamp,
        updatedAt: timestamp,
      };
    });

    project.updatedAt = timestamp;
    store.scriptImports.unshift({
      id: importId,
      projectId: input.projectId,
      rawText: input.rawText,
      episodeCount: input.episodes.length,
      createdAt: timestamp,
    });
    store.episodes.push(...episodes);
    rebuildProjectMemory(store, input.projectId, timestamp);

    return { project, episodes };
  });
}
