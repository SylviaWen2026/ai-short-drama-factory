import type { LocalStore } from '../storage/json-store.js';

type ApiCredential = LocalStore['apiCredentials'][number];
type Storyboard = LocalStore['storyboards'][number];

export type DetectedCharacterCandidate = {
  name: string;
  count: number;
  sources: string[];
  description: string;
};

type ProviderCandidate = Partial<DetectedCharacterCandidate>;

export async function detectCharactersWithProvider(input: {
  credential: ApiCredential;
  storyboards: Storyboard[];
  existingNames: string[];
}): Promise<DetectedCharacterCandidate[]> {
  ensureCredentialReady(input.credential);

  const prompt = buildCharacterDetectionPrompt(input.storyboards, input.existingNames);
  const payload =
    input.credential.protocol === 'gemini-native'
      ? await callGeminiCompatibleJson(input.credential, prompt)
      : await callOpenAiCompatibleJson(input.credential, prompt);

  return parseCharacterPayload(payload);
}

function buildCharacterDetectionPrompt(storyboards: Storyboard[], existingNames: string[]) {
  const compactStoryboards = storyboards.slice(0, 120).map((storyboard) => ({
    sequence: storyboard.sequence,
    title: storyboard.title,
    characters: storyboard.characters,
    visualDescription: storyboard.visualDescription,
    dialogue: storyboard.dialogue,
    subtitle: storyboard.subtitle,
    voiceoverText: storyboard.voiceoverText,
  }));

  return [
    'Extract only real character/person names from these short-drama storyboards.',
    'Return strict JSON only. Do not include markdown or explanations.',
    'Schema: {"characters":[{"name":"","count":1,"sources":["storyboard"],"description":""}]}',
    '',
    'Rules:',
    '1. Include named fictional characters and recurring unnamed human roles only when useful, such as Doctor or Reporter.',
    '2. Exclude dialogue fragments, original prose, events, objects, locations, companies, model names, system words, subtitles, and abstract phrases.',
    '3. Keep Chinese character names exactly as names, normally 2-4 Chinese characters.',
    '4. Merge aliases that clearly refer to the same character.',
    '5. description must be short Chinese text describing identity/role, not plot prose.',
    '6. Return at most 20 characters, sorted by story importance.',
    '',
    `Existing character names: ${existingNames.join(', ') || '(none)'}`,
    '',
    `Storyboards JSON:\n${JSON.stringify(compactStoryboards).slice(0, 24_000)}`,
  ].join('\n');
}

async function callOpenAiCompatibleJson(credential: ApiCredential, prompt: string) {
  const baseUrl = trimTrailingSlash(credential.baseUrl || 'https://api.openai.com/v1');
  const createPath = credential.createPath || '/chat/completions';
  const response = await fetch(`${baseUrl}${normalizePath(createPath)}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${credential.apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: credential.modelName,
      messages: [
        {
          role: 'system',
          content:
            'You extract character names for a drama production workflow. Output valid JSON only.',
        },
        { role: 'user', content: prompt },
      ],
      temperature: 0,
      response_format: { type: 'json_object' },
    }),
  });
  const body = (await response.json()) as Record<string, unknown>;

  if (!response.ok) {
    throw new Error(readProviderError(body, response.status));
  }

  return readOpenAiMessageContent(body);
}

async function callGeminiCompatibleJson(credential: ApiCredential, prompt: string) {
  const baseUrl = trimTrailingSlash(
    credential.baseUrl || 'https://generativelanguage.googleapis.com/v1beta',
  );
  const modelPath = credential.modelName.startsWith('models/')
    ? credential.modelName
    : `models/${credential.modelName}`;
  const response = await fetch(`${baseUrl}/${modelPath}:generateContent`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-goog-api-key': credential.apiKey,
    },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json' },
    }),
  });
  const body = (await response.json()) as Record<string, unknown>;

  if (!response.ok) {
    throw new Error(readProviderError(body, response.status));
  }

  return readGeminiText(body);
}

function parseCharacterPayload(payload: string) {
  const parsed = JSON.parse(extractJsonText(payload)) as unknown;
  const items = Array.isArray(parsed)
    ? parsed
    : parsed &&
        typeof parsed === 'object' &&
        Array.isArray((parsed as { characters?: unknown }).characters)
      ? (parsed as { characters: unknown[] }).characters
      : [];

  return items
    .map((item): DetectedCharacterCandidate | null => {
      if (!item || typeof item !== 'object') return null;
      const candidate = item as ProviderCandidate;
      const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
      if (!name || isRejectedName(name)) return null;

      return {
        name,
        count:
          typeof candidate.count === 'number' && Number.isFinite(candidate.count)
            ? Math.max(1, Math.round(candidate.count))
            : 1,
        sources: Array.isArray(candidate.sources)
          ? candidate.sources.filter((source): source is string => typeof source === 'string')
          : ['AI'],
        description:
          typeof candidate.description === 'string' && candidate.description.trim()
            ? candidate.description.trim()
            : 'AI detected character',
      };
    })
    .filter((candidate): candidate is DetectedCharacterCandidate => candidate !== null)
    .slice(0, 20);
}

function ensureCredentialReady(credential: ApiCredential) {
  if (!credential.enabled) {
    throw new Error(`${credential.displayName} is not enabled`);
  }

  if (!credential.apiKey.trim()) {
    throw new Error(`${credential.displayName} API Key is empty`);
  }
}

function extractJsonText(payload: string) {
  const trimmed = payload.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced?.[1]) return fenced[1].trim();

  const objectStart = trimmed.indexOf('{');
  const objectEnd = trimmed.lastIndexOf('}');
  return objectStart !== -1 && objectEnd > objectStart
    ? trimmed.slice(objectStart, objectEnd + 1)
    : trimmed;
}

function isRejectedName(name: string) {
  return name.length > 12 || /台词|字幕|原文|事件|接口|模型|公司|系统|屏幕|手机/.test(name);
}

function readOpenAiMessageContent(body: Record<string, unknown>) {
  const choices = body.choices;
  const firstChoice = Array.isArray(choices) ? choices[0] : null;
  const message = firstChoice && typeof firstChoice === 'object' ? firstChoice.message : null;
  const content = message && typeof message === 'object' ? message.content : null;

  if (typeof content !== 'string') {
    throw new Error('Model response did not include message.content');
  }

  return content;
}

function readGeminiText(body: Record<string, unknown>) {
  const candidates = body.candidates;
  const firstCandidate = Array.isArray(candidates) ? candidates[0] : null;
  const content =
    firstCandidate && typeof firstCandidate === 'object' ? firstCandidate.content : null;
  const parts = content && typeof content === 'object' ? content.parts : null;

  if (!Array.isArray(parts)) {
    throw new Error('Gemini response did not include candidates[0].content.parts');
  }

  return parts
    .map((part) =>
      part && typeof part === 'object' && typeof part.text === 'string' ? part.text : '',
    )
    .join('')
    .trim();
}

function readProviderError(body: Record<string, unknown>, status: number) {
  const error = body.error;

  if (
    error &&
    typeof error === 'object' &&
    'message' in error &&
    typeof error.message === 'string'
  ) {
    return `Model API request failed ${status}: ${error.message}`;
  }

  if (typeof body.message === 'string' && body.message.trim()) {
    return `Model API request failed ${status}: ${body.message}`;
  }

  return `Model API request failed ${status}`;
}

function trimTrailingSlash(value: string) {
  return value.replace(/\/+$/, '');
}

function normalizePath(value: string) {
  return value.startsWith('/') ? value : `/${value}`;
}
