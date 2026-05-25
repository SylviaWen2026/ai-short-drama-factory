import type { LocalStore } from '../storage/json-store.js';
import type { PromptModelName, StoryboardDraft, StoryboardGenerationOptions } from './generator.js';

type ApiCredential = LocalStore['apiCredentials'][number];

type ProviderInput = {
  episodeTitle: string;
  rawText: string;
  projectContext: string;
  promptModel: Exclude<PromptModelName, 'mock'>;
  credential: ApiCredential;
  options?: StoryboardGenerationOptions;
};

type ProviderStoryboard = Partial<StoryboardDraft>;

export async function generateStoryboardDraftsWithProvider(
  input: ProviderInput,
): Promise<StoryboardDraft[]> {
  ensureCredentialReady(input.credential);

  const prompt = buildStoryboardPrompt(
    input.episodeTitle,
    input.rawText,
    input.promptModel,
    input.projectContext,
    input.options,
  );
  const payload =
    input.credential.protocol === 'gemini-native'
      ? await callGeminiCompatibleJson(input.credential, prompt)
      : await callOpenAiCompatibleJson(input.credential, prompt);
  const items = parseStoryboardPayload(payload);

  return items.map((item, index) => normalizeProviderStoryboard(item, index, input.promptModel));
}

export async function rewriteStoryboardWithProvider(input: {
  storyboard: StoryboardDraft;
  rewriteInstruction: string;
  promptModel: Exclude<PromptModelName, 'mock'>;
  credential: ApiCredential;
}): Promise<StoryboardDraft> {
  ensureCredentialReady(input.credential);

  const prompt = buildRewritePrompt(input.storyboard, input.rewriteInstruction);
  const payload =
    input.credential.protocol === 'gemini-native'
      ? await callGeminiCompatibleJson(input.credential, prompt)
      : await callOpenAiCompatibleJson(input.credential, prompt);
  const jsonText = extractJsonText(payload);
  const parsed = parseJsonWithFallback(jsonText);
  const item =
    parsed && typeof parsed === 'object' && 'storyboard' in parsed
      ? ((parsed as { storyboard: ProviderStoryboard }).storyboard ?? parsed)
      : parsed;

  return {
    ...normalizeProviderStoryboard(
      item as ProviderStoryboard,
      input.storyboard.sequence - 1,
      input.promptModel,
    ),
    sequence: input.storyboard.sequence,
    promptModel: input.promptModel,
    status: 'draft',
  };
}

function ensureCredentialReady(credential: ApiCredential) {
  if (!credential.enabled) {
    throw new Error(`${credential.displayName} 尚未启用，请先到设置页启用该接口。`);
  }

  if (!credential.apiKey.trim()) {
    throw new Error(`${credential.displayName} 还没有填写 API Key。`);
  }

  if (!credential.modelName.trim()) {
    throw new Error(`${credential.displayName} 还没有填写默认模型名。`);
  }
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
            '你是专业短剧分镜策划。只输出合法 JSON，不要输出 Markdown，不要解释，不要在 JSON 之外输出任何文字。',
        },
        {
          role: 'user',
          content: prompt,
        },
      ],
      temperature: 0.2,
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
      contents: [
        {
          role: 'user',
          parts: [{ text: prompt }],
        },
      ],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
      },
    }),
  });
  const body = (await response.json()) as Record<string, unknown>;

  if (!response.ok) {
    throw new Error(readProviderError(body, response.status));
  }

  return readGeminiText(body);
}

function buildStoryboardPrompt(
  episodeTitle: string,
  rawText: string,
  promptModel: Exclude<PromptModelName, 'mock'>,
  projectContext: string,
  options?: StoryboardGenerationOptions,
) {
  const targetCount = options?.targetCount ? `${options.targetCount} 条` : '6-16 条';
  const duration = options?.defaultDurationSeconds
    ? `${options.defaultDurationSeconds} 秒`
    : '4-8 秒';
  return [
    '请把下面这一集短剧文案拆成适合生成视频的分镜。',
    `集数标题：${episodeTitle}`,
    `使用模型标记：${promptModel}`,
    projectContext ? `项目连续性上下文：\n${projectContext}` : '',
    options
      ? `用户分镜设置：目标数量=${targetCount}；单条时长=${duration}；风格=${options.stylePreset || '未指定'}；保留原文台词=${options.preserveDialogue === false ? '否' : '是'}；视频比例=${options.aspectRatio || '未指定'}。`
      : '',
    '',
    '只返回一个合法 JSON 对象，格式必须是：',
    '{"storyboards":[{"title":"","sourceSegment":"","visualDescription":"","characters":"","scene":"","cameraLanguage":"","mood":"","dialogue":"","subtitle":"","voiceoverText":"","videoPrompt":"","durationSeconds":6,"style":"","referenceImage":"","needsRegeneration":false}]}',
    '',
    '要求：',
    `1. 输出 ${targetCount} 关键分镜，不要为了覆盖全文而输出过长 JSON。`,
    `2. 每条分镜要能独立生成约 ${duration} 视频。`,
    '3. videoPrompt 用英文，适合视频生成模型使用。',
    '4. subtitle 和 voiceoverText 用中文，便于后续字幕和配音。',
    '5. characters、scene、cameraLanguage、mood 要具体，不要空泛。',
    '6. 必须使用双引号包裹 JSON 字符串，字符串内部如有引号必须转义。',
    '7. 不要输出 Markdown，不要输出解释文字，不要输出尾随逗号。',
    '8. referenceImage 只能填写用户上传后的图片路径；如果原文只是画面描述或风格描述，必须保持为空字符串。',
    '',
    `原文：\n${rawText}`,
  ].join('\n');
}

function buildRewritePrompt(storyboard: StoryboardDraft, rewriteInstruction: string) {
  return [
    '请根据用户的重写要求，改写下面这一条短剧分镜。',
    '只返回合法 JSON，不要 Markdown，不要解释。',
    '返回格式必须是：',
    '{"storyboard":{"title":"","sourceSegment":"","visualDescription":"","characters":"","scene":"","cameraLanguage":"","mood":"","dialogue":"","subtitle":"","voiceoverText":"","videoPrompt":"","durationSeconds":6,"style":"","referenceImage":"","needsRegeneration":true}}',
    '',
    '用户不满意和重写要求：',
    rewriteInstruction,
    '',
    '原分镜 JSON：',
    JSON.stringify(storyboard, null, 2),
    '',
    '要求：',
    '1. 保留原剧情连续性，只改用户明确不满意的部分。',
    '2. videoPrompt 用英文，适合视频生成模型。',
    '3. subtitle、voiceoverText 用中文。',
    '4. 如果用户要求只优化提示词，其他字段尽量保持不变。',
  ].join('\n');
}

function parseStoryboardPayload(payload: string): ProviderStoryboard[] {
  const jsonText = extractJsonText(payload);
  const parsed = parseJsonWithFallback(jsonText);

  if (Array.isArray(parsed)) {
    return parsed as ProviderStoryboard[];
  }

  if (
    parsed &&
    typeof parsed === 'object' &&
    Array.isArray((parsed as { storyboards?: unknown }).storyboards)
  ) {
    return (parsed as { storyboards: ProviderStoryboard[] }).storyboards;
  }

  throw new Error('模型返回格式不正确：没有找到 storyboards 数组。');
}

function parseJsonWithFallback(jsonText: string) {
  const attempts = Array.from(new Set([jsonText, repairJsonText(jsonText)]));
  let lastError: unknown;

  for (const attempt of attempts) {
    try {
      return JSON.parse(attempt) as unknown;
    } catch (error) {
      lastError = error;
    }
  }

  const rescuedItems = rescueStoryboardItems(jsonText);
  if (rescuedItems.length > 0) {
    return { storyboards: rescuedItems };
  }

  const message = lastError instanceof Error ? lastError.message : '未知 JSON 解析错误';
  throw new Error(
    `模型返回的 JSON 格式不完整，无法自动修复。请减少单次分镜文本长度，或换一个分镜模型重试。原始错误：${message}`,
  );
}

function repairJsonText(value: string) {
  const balanced = appendMissingClosers(value.trim().replace(/^\uFEFF/, ''));

  return balanced
    .replace(/,\s*([}\]])/g, '$1')
    .replace(/}\s*{/g, '},{')
    .replace(/]\s*{/g, '],{');
}

function appendMissingClosers(value: string) {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;

  for (const char of value) {
    if (escaped) {
      escaped = false;
      continue;
    }

    if (char === '\\') {
      escaped = inString;
      continue;
    }

    if (char === '"') {
      inString = !inString;
      continue;
    }

    if (inString) continue;

    if (char === '{') stack.push('}');
    if (char === '[') stack.push(']');
    if ((char === '}' || char === ']') && stack[stack.length - 1] === char) {
      stack.pop();
    }
  }

  return `${value}${stack.reverse().join('')}`;
}

function rescueStoryboardItems(jsonText: string): ProviderStoryboard[] {
  const arrayBody = extractStoryboardsArrayBody(jsonText);
  if (!arrayBody) return [];

  const items: ProviderStoryboard[] = [];
  let objectStart = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = 0; index < arrayBody.length; index += 1) {
    const char = arrayBody[index];

    if (escaped) {
      escaped = false;
      continue;
    }

    if (char === '\\') {
      escaped = inString;
      continue;
    }

    if (char === '"') {
      inString = !inString;
      continue;
    }

    if (inString) continue;

    if (char === '{') {
      if (depth === 0) objectStart = index;
      depth += 1;
      continue;
    }

    if (char === '}') {
      depth -= 1;
      if (depth === 0 && objectStart !== -1) {
        const objectText = arrayBody.slice(objectStart, index + 1);
        try {
          items.push(JSON.parse(repairJsonText(objectText)) as ProviderStoryboard);
        } catch {
          // Keep scanning so one malformed item does not discard later valid items.
        }
        objectStart = -1;
      }
    }
  }

  return items;
}

function extractStoryboardsArrayBody(jsonText: string) {
  const storyboardsKey = jsonText.indexOf('"storyboards"');
  const arrayStart = jsonText.indexOf('[', storyboardsKey === -1 ? 0 : storyboardsKey);
  if (arrayStart === -1) return '';

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = arrayStart; index < jsonText.length; index += 1) {
    const char = jsonText[index];

    if (escaped) {
      escaped = false;
      continue;
    }

    if (char === '\\') {
      escaped = inString;
      continue;
    }

    if (char === '"') {
      inString = !inString;
      continue;
    }

    if (inString) continue;

    if (char === '[') depth += 1;
    if (char === ']') {
      depth -= 1;
      if (depth === 0) return jsonText.slice(arrayStart + 1, index);
    }
  }

  return jsonText.slice(arrayStart + 1);
}

function extractJsonText(payload: string) {
  const trimmed = payload.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);

  if (fenced?.[1]) {
    return fenced[1].trim();
  }

  const objectStart = trimmed.indexOf('{');
  const objectEnd = trimmed.lastIndexOf('}');

  if (objectStart !== -1 && objectEnd > objectStart) {
    return trimmed.slice(objectStart, objectEnd + 1);
  }

  const arrayStart = trimmed.indexOf('[');
  const arrayEnd = trimmed.lastIndexOf(']');

  if (arrayStart !== -1 && arrayEnd > arrayStart) {
    return trimmed.slice(arrayStart, arrayEnd + 1);
  }

  return trimmed;
}

function normalizeProviderStoryboard(
  item: ProviderStoryboard,
  index: number,
  promptModel: Exclude<PromptModelName, 'mock'>,
): StoryboardDraft {
  const sequence = index + 1;

  return {
    sequence,
    title: normalizeText(item.title, `分镜 ${sequence}`),
    sourceSegment: normalizeText(item.sourceSegment, ''),
    visualDescription: normalizeText(item.visualDescription, ''),
    characters: normalizeText(item.characters, ''),
    scene: normalizeText(item.scene, ''),
    cameraLanguage: normalizeText(item.cameraLanguage, ''),
    mood: normalizeText(item.mood, ''),
    dialogue: normalizeText(item.dialogue, ''),
    subtitle: normalizeText(item.subtitle, ''),
    voiceoverText: normalizeText(item.voiceoverText, ''),
    videoPrompt: normalizeText(item.videoPrompt, ''),
    durationSeconds: normalizeDuration(item.durationSeconds),
    style: normalizeText(item.style, ''),
    referenceImage: normalizeReferenceImage(item.referenceImage),
    needsRegeneration: item.needsRegeneration === true,
    videoPromptLocked: false,
    promptStatus: 'draft',
    promptModel,
    status: 'draft',
  };
}

function normalizeDuration(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }

  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.round(parsed);
    }
  }

  return 6;
}

function normalizeReferenceImage(value: unknown) {
  if (typeof value !== 'string') return '';

  const trimmed = value.trim();
  if (!trimmed) return '';

  if (
    trimmed.startsWith('projects/') ||
    trimmed.startsWith('projects\\') ||
    /^https?:\/\//i.test(trimmed)
  ) {
    return trimmed;
  }

  return '';
}

function normalizeText(value: unknown, fallback: string) {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function readOpenAiMessageContent(body: Record<string, unknown>) {
  const choices = body.choices;
  const firstChoice = Array.isArray(choices) ? choices[0] : null;
  const message = firstChoice && typeof firstChoice === 'object' ? firstChoice.message : null;
  const content = message && typeof message === 'object' ? message.content : null;

  if (typeof content !== 'string') {
    throw new Error('模型返回格式不正确：没有 message.content。');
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
    throw new Error('Gemini 返回格式不正确：没有 candidates[0].content.parts。');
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
    return `模型接口请求失败 ${status}：${error.message}`;
  }

  if (typeof body.message === 'string' && body.message.trim()) {
    return `模型接口请求失败 ${status}：${body.message}`;
  }

  return `模型接口请求失败 ${status}`;
}

function trimTrailingSlash(value: string) {
  return value.replace(/\/+$/, '');
}

function normalizePath(value: string) {
  return value.startsWith('/') ? value : `/${value}`;
}
