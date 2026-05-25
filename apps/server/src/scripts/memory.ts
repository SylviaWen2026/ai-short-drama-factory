import type { LocalStore } from '../storage/json-store.js';

type EpisodeLike = {
  id: string;
  projectId: string;
  episodeNumber: number;
  title: string;
  rawText: string;
};

export function rebuildProjectMemory(store: LocalStore, projectId: string, updatedAt: string) {
  const episodes = store.episodes
    .filter((episode) => episode.projectId === projectId)
    .sort((a, b) => a.episodeNumber - b.episodeNumber);

  store.episodeSummaries = store.episodeSummaries.filter((summary) => summary.projectId !== projectId);
  store.episodeSummaries.push(
    ...episodes.map((episode) => ({
      episodeId: episode.id,
      projectId,
      episodeNumber: episode.episodeNumber,
      title: episode.title,
      summary: buildEpisodeSummary(episode),
      endingHook: buildEndingHook(episode.rawText),
      updatedAt,
    })),
  );

  const memory = {
    projectId,
    worldSetting: inferWorldSetting(episodes),
    characterSummary: inferCharacterSummary(episodes),
    plotSummary: episodes
      .map((episode) => `第 ${episode.episodeNumber} 集：${buildEpisodeSummary(episode)}`)
      .join('\n')
      .slice(0, 8000),
    updatedAt,
  };
  const existingIndex = store.projectMemories.findIndex((item) => item.projectId === projectId);

  if (existingIndex === -1) {
    store.projectMemories.push(memory);
  } else {
    store.projectMemories[existingIndex] = memory;
  }
}

function buildEpisodeSummary(episode: EpisodeLike) {
  return compactText(episode.rawText.replace(/^第\s*\d+\s*集.*$/m, '')).slice(0, 500);
}

function buildEndingHook(rawText: string) {
  const sentences = compactText(rawText).split(/(?<=[。！？!?])\s*/).filter(Boolean);
  return sentences.slice(-2).join('').slice(0, 280);
}

function inferWorldSetting(episodes: EpisodeLike[]) {
  const text = compactText(episodes.map((episode) => episode.rawText).join('\n')).slice(0, 1200);
  return text ? `根据已导入文案推断的世界观和背景：${text}` : '';
}

function inferCharacterSummary(episodes: EpisodeLike[]) {
  const text = episodes.map((episode) => episode.rawText).join('\n');
  const names = Array.from(new Set(text.match(/[\u4e00-\u9fa5]{2,4}/g) ?? []))
    .filter((name) => !['这个', '他们', '她们', '自己', '没有', '开始', '突然'].includes(name))
    .slice(0, 20);

  return names.length > 0 ? `可能出现的角色或关键名词：${names.join('、')}` : '';
}

function compactText(value: string) {
  return value.replace(/\s+/g, ' ').trim();
}
