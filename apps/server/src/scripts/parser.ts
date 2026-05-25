export type ParsedEpisode = {
  episodeNumber: number;
  title: string;
  rawText: string;
};

type EpisodeMarker = {
  index: number;
  episodeNumber: number;
  title: string;
};

const markerPattern =
  /^\s*(?:第\s*([0-9０-９]+|[零〇一二两三四五六七八九十百]+)\s*集|EP\s*([0-9０-９]+)|Episode\s*([0-9０-９]+))(?::|：|\s|-|、)*(.*)$/gim;

const SMART_EPISODE_TARGET_LENGTH = 5000;
const SMART_EPISODE_MAX_LENGTH = 8000;

export function parseEpisodes(rawText: string): ParsedEpisode[] {
  const text = rawText.replace(/\r\n/g, '\n').trim();

  if (!text) {
    return [];
  }

  const markers = findMarkers(text);

  if (markers.length === 0) {
    return smartSplitEpisodes(text);
  }

  return markers.map((marker, index) => {
    const nextMarker = markers[index + 1];
    const endIndex = nextMarker?.index ?? text.length;
    const rawTextForEpisode = text.slice(marker.index, endIndex).trim();

    return {
      episodeNumber: marker.episodeNumber,
      title: marker.title,
      rawText: rawTextForEpisode,
    };
  });
}

function findMarkers(text: string): EpisodeMarker[] {
  const markers: EpisodeMarker[] = [];
  markerPattern.lastIndex = 0;

  for (const match of text.matchAll(markerPattern)) {
    const numericValue = match[1] ?? match[2] ?? match[3] ?? '1';
    const episodeNumber = parseEpisodeNumber(numericValue);
    const suffix = match[4]?.trim();
    const title = suffix ? `第 ${episodeNumber} 集 ${suffix}` : `第 ${episodeNumber} 集`;

    markers.push({
      index: match.index ?? 0,
      episodeNumber,
      title,
    });
  }

  return markers;
}

function smartSplitEpisodes(text: string): ParsedEpisode[] {
  const paragraphs = splitIntoParagraphs(text);
  const episodes: ParsedEpisode[] = [];
  let buffer: string[] = [];
  let bufferLength = 0;

  for (const paragraph of paragraphs) {
    const nextLength = bufferLength + paragraph.length;

    if (buffer.length > 0 && nextLength > SMART_EPISODE_MAX_LENGTH) {
      episodes.push(createSmartEpisode(episodes.length + 1, buffer));
      buffer = [];
      bufferLength = 0;
    }

    buffer.push(paragraph);
    bufferLength += paragraph.length;

    if (bufferLength >= SMART_EPISODE_TARGET_LENGTH && isNaturalBreak(paragraph)) {
      episodes.push(createSmartEpisode(episodes.length + 1, buffer));
      buffer = [];
      bufferLength = 0;
    }
  }

  if (buffer.length > 0) {
    episodes.push(createSmartEpisode(episodes.length + 1, buffer));
  }

  return episodes;
}

function splitIntoParagraphs(text: string) {
  const paragraphs = text
    .split(/\n\s*\n/g)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);

  if (paragraphs.length > 1) {
    return paragraphs;
  }

  return text
    .split(/(?<=[。！？!?])\s*/g)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

function createSmartEpisode(episodeNumber: number, parts: string[]): ParsedEpisode {
  return {
    episodeNumber,
    title: `第 ${episodeNumber} 集 智能分集`,
    rawText: [`第 ${episodeNumber} 集 智能分集`, ...parts].join('\n\n'),
  };
}

function isNaturalBreak(paragraph: string) {
  return /[。！？!?」”]$/.test(paragraph);
}

function parseEpisodeNumber(value: string): number {
  const normalized = normalizeDigits(value.replace(/\s/g, ''));
  const numeric = Number(normalized);

  if (Number.isFinite(numeric) && numeric > 0) {
    return numeric;
  }

  return parseChineseNumber(normalized);
}

function normalizeDigits(value: string): string {
  return value.replace(/[０-９]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) - 0xfee0));
}

function parseChineseNumber(value: string): number {
  const digits: Record<string, number> = {
    零: 0,
    〇: 0,
    一: 1,
    二: 2,
    两: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
  };

  if (value === '十') {
    return 10;
  }

  if (value.includes('百')) {
    const [hundreds = '', rest = ''] = value.split('百');
    return (digits[hundreds] ?? 1) * 100 + (rest ? parseChineseNumber(rest) : 0);
  }

  if (value.includes('十')) {
    const [tens = '', ones = ''] = value.split('十');
    return (digits[tens] ?? 1) * 10 + (digits[ones] ?? 0);
  }

  return digits[value] ?? 1;
}
