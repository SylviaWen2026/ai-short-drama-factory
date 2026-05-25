export type PromptModelName = 'mock' | 'gpt' | 'gemini' | 'doubao';

export type StoryboardDraft = {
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
};

export type StoryboardGenerationOptions = {
  targetCount?: number;
  defaultDurationSeconds?: number;
  stylePreset?: string;
  preserveDialogue?: boolean;
  aspectRatio?: string;
};

export function generateStoryboardDrafts(input: {
  episodeTitle: string;
  rawText: string;
  promptModel: PromptModelName;
  projectContext?: string;
  options?: StoryboardGenerationOptions;
}): StoryboardDraft[] {
  const segments = splitIntoSegments(input.rawText).slice(
    0,
    normalizeTargetCount(input.options?.targetCount) ?? undefined,
  );
  const durationSeconds = normalizeDuration(input.options?.defaultDurationSeconds);
  const stylePreset = input.options?.stylePreset?.trim() || 'realistic modern short drama';

  return segments.map((segment, index) => {
    const sequence = index + 1;
    const cleanSegment = segment.trim();

    return {
      sequence,
      title: `Shot ${sequence.toString().padStart(2, '0')}`,
      sourceSegment: cleanSegment,
      visualDescription: buildVisualDescription(cleanSegment),
      characters: inferCharacters(cleanSegment),
      scene: inferScene(cleanSegment),
      cameraLanguage: sequence % 2 === 0 ? 'medium shot, slow push-in' : 'wide establishing shot',
      mood: inferMood(cleanSegment),
      dialogue: inferDialogue(cleanSegment),
      subtitle:
        input.options?.preserveDialogue === false
          ? cleanSegment.slice(0, 80)
          : inferDialogue(cleanSegment) || cleanSegment.slice(0, 80),
      voiceoverText:
        input.options?.preserveDialogue === false
          ? cleanSegment
          : inferDialogue(cleanSegment) || cleanSegment,
      videoPrompt: buildVideoPrompt(
        input.episodeTitle,
        cleanSegment,
        stylePreset,
        input.options?.aspectRatio,
      ),
      durationSeconds,
      style: stylePreset,
      referenceImage: '',
      needsRegeneration: false,
      videoPromptLocked: false,
      promptStatus: 'draft',
      promptModel: input.promptModel,
      status: 'draft',
    };
  });
}

function splitIntoSegments(rawText: string): string[] {
  const body = rawText
    .replace(
      /^(?:\s*)(第\s*(?:[0-9０-９]+|[一二三四五六七八九十百零〇两]+)\s*集|(?:EP|Episode)\s*[0-9０-９]+).*$/im,
      '',
    )
    .trim();

  const paragraphSegments = body
    .split(/\n\s*\n/g)
    .map((segment) => segment.trim())
    .filter(Boolean);

  if (paragraphSegments.length > 0) {
    return paragraphSegments;
  }

  const sentenceSegments = body
    .split(/(?<=[。！？.!?])\s*/g)
    .map((segment) => segment.trim())
    .filter(Boolean);

  return sentenceSegments.length > 0 ? sentenceSegments : [rawText.trim()];
}

function buildVisualDescription(segment: string): string {
  return `Visualize this beat as a clear cinematic short-drama shot: ${segment}`;
}

function buildVideoPrompt(
  episodeTitle: string,
  segment: string,
  stylePreset: string,
  aspectRatio?: string,
): string {
  return [
    `Episode: ${episodeTitle}.`,
    `Create a short cinematic video shot for this story beat: ${segment}`,
    `Style: ${stylePreset}.`,
    aspectRatio ? `Aspect ratio: ${aspectRatio}.` : '',
    'Keep character identity consistent, use natural lighting, coherent action, stable composition.',
  ]
    .filter(Boolean)
    .join(' ');
}

function normalizeDuration(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, 3), 12) : 6;
}

function normalizeTargetCount(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.min(Math.max(Math.round(value), 1), 80)
    : null;
}

function inferCharacters(segment: string): string {
  const matches = segment.match(/[\u4e00-\u9fa5]{2,4}(?=说|问|喊|看|走|站|坐|发现|开始)/g);
  return matches ? Array.from(new Set(matches)).join(', ') : '待识别';
}

function inferScene(segment: string): string {
  if (segment.includes('夜') || segment.includes('雨')) {
    return 'night exterior';
  }

  if (segment.includes('店')) {
    return 'shop interior or storefront';
  }

  if (segment.includes('家') || segment.includes('房间')) {
    return 'home interior';
  }

  return 'story location from source text';
}

function inferMood(segment: string): string {
  if (segment.includes('发现') || segment.includes('未来')) {
    return 'suspenseful';
  }

  if (segment.includes('争吵') || segment.includes('喊')) {
    return 'tense';
  }

  return 'dramatic';
}

function inferDialogue(segment: string): string {
  const quoted = segment.match(/[“"](.*?)[”"]/);
  return quoted?.[1] ?? '';
}
