import { createServer } from 'node:http';
import { storeUploadedAsset, streamWorkspaceAsset, streamWorkspaceFile } from './assets/store.js';
import {
  createEpisodeAssemblyTask,
  createEpisodeGenerationTasks,
  deleteCharacter,
  deleteStoryboardTaskPair,
  detectCharacterCandidates,
  getVoiceSettings,
  listApiCredentials,
  listAudioAssets,
  listCharacters,
  listTasks,
  listVoices,
  processQueuedGenerationTasks,
  refreshGenerationTasks,
  saveApiCredential,
  saveAudioAsset,
  saveCharacter,
  saveVoiceSettings,
  saveVoice,
  updateTaskStatus,
} from './production/repository.js';
import type { AppSettings } from './settings/store.js';
import { loadSettings, saveSettings } from './settings/store.js';
import { parseEpisodes } from './scripts/parser.js';
import {
  appendScriptEpisodes,
  importScriptEpisodes,
  listEpisodes,
  listProjects,
} from './scripts/repository.js';
import { initializeDatabase } from './storage/database.js';
import type { PromptModelName } from './storyboards/generator.js';
import {
  deleteStoryboard,
  generateStoryboards,
  listStoryboards,
  rewriteStoryboard,
  updateStoryboard,
} from './storyboards/repository.js';
import { readJsonBody, readMultipartForm, sendJson } from './system/http.js';
import { ensureWorkspace, getRuntimePaths } from './system/paths.js';

const DEFAULT_PORT = 48180;
const SCRIPT_IMPORT_CHAR_LIMIT = 150000;
const STORYBOARD_GENERATION_CHAR_LIMIT = 15000;

async function bootstrap() {
  const paths = getRuntimePaths();
  let settings = await loadSettings(paths);

  await ensureWorkspace(settings.workspaceDir);
  const database = await initializeDatabase(settings.databasePath);

  const server = createServer(async (request, response) => {
    try {
      const method = request.method ?? 'GET';
      const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);

      if (method === 'OPTIONS') {
        sendJson(response, 204, {});
        return;
      }

      if (method === 'GET' && url.pathname === '/health') {
        sendJson(response, 200, {
          ok: true,
          service: 'ai-short-drama-factory-server',
          projectRoot: paths.projectRoot,
          workspaceDir: settings.workspaceDir,
          cacheDir: paths.cacheDir,
          databasePath: settings.databasePath,
          databaseInitialized: database.initialized,
        });
        return;
      }

      if (method === 'GET' && url.pathname === '/settings') {
        sendJson(response, 200, settings);
        return;
      }

      if (method === 'GET' && url.pathname === '/assets/file') {
        const assetPath = requiredQuery(url, response, 'path');
        if (!assetPath) return;

        await streamWorkspaceAsset({
          workspaceDir: settings.workspaceDir,
          relativePath: assetPath,
          response,
        });
        return;
      }

      if (method === 'POST' && url.pathname === '/assets/upload') {
        const form = await readMultipartForm(request);
        const file = form.files[0];

        if (!file) {
          sendJson(response, 400, { error: 'missing_file', message: 'file is required' });
          return;
        }

        const asset = await storeUploadedAsset({
          workspaceDir: settings.workspaceDir,
          projectId: form.fields.projectId ?? 'unassigned',
          assetType: form.fields.assetType ?? 'asset',
          slot: form.fields.slot ?? file.fieldName,
          file,
        });

        sendJson(response, 201, { asset });
        return;
      }

      if (method === 'POST' && url.pathname === '/settings') {
        const body = await readJsonBody(request);
        const nextSettings = await saveSettings(paths, mergeSettings(settings, body));

        await ensureWorkspace(nextSettings.workspaceDir);
        await initializeDatabase(nextSettings.databasePath);
        settings = nextSettings;

        sendJson(response, 200, nextSettings);
        return;
      }

      if (method === 'GET' && url.pathname === '/projects') {
        sendJson(response, 200, { projects: await listProjects(settings.databasePath) });
        return;
      }

      if (method === 'GET' && url.pathname === '/episodes') {
        const projectId = requiredQuery(url, response, 'projectId');
        if (!projectId) return;

        sendJson(response, 200, { episodes: await listEpisodes(settings.databasePath, projectId) });
        return;
      }

      if (method === 'POST' && url.pathname === '/scripts/parse') {
        const body = await readJsonBody(request);
        const rawText = typeof body.rawText === 'string' ? body.rawText : '';

        if (rawText.length > SCRIPT_IMPORT_CHAR_LIMIT) {
          sendJson(response, 413, {
            error: 'script_too_long',
            message: '文案超过 150000 字，建议分段导入。',
          });
          return;
        }

        const episodes = parseEpisodes(rawText);

        sendJson(response, 200, { episodeCount: episodes.length, episodes });
        return;
      }

      if (method === 'POST' && url.pathname === '/scripts/import') {
        const body = await readJsonBody(request);
        const rawText = typeof body.rawText === 'string' ? body.rawText : '';

        if (rawText.length > SCRIPT_IMPORT_CHAR_LIMIT) {
          sendJson(response, 413, {
            error: 'script_too_long',
            message: '文案超过 150000 字，建议分段导入。',
          });
          return;
        }

        const projectName =
          typeof body.projectName === 'string' && body.projectName.trim()
            ? body.projectName.trim()
            : 'Untitled Short Drama Project';
        const episodes = parseEpisodes(rawText);

        if (episodes.length === 0) {
          sendJson(response, 400, {
            error: 'empty_script',
            message: 'rawText does not contain any episode content',
          });
          return;
        }

        const result = await importScriptEpisodes({
          databasePath: settings.databasePath,
          workspaceDir: settings.workspaceDir,
          projectName,
          rawText,
          episodes,
        });

        sendJson(response, 201, result);
        return;
      }

      if (method === 'POST' && url.pathname === '/scripts/append') {
        const body = await readJsonBody(request);
        const rawText = typeof body.rawText === 'string' ? body.rawText : '';
        const projectId = typeof body.projectId === 'string' ? body.projectId : '';

        if (!projectId) {
          sendJson(response, 400, {
            error: 'missing_project_id',
            message: 'projectId is required',
          });
          return;
        }

        if (rawText.length > SCRIPT_IMPORT_CHAR_LIMIT) {
          sendJson(response, 413, {
            error: 'script_too_long',
            message: '文案超过 150000 字，建议分段导入。',
          });
          return;
        }

        const episodes = parseEpisodes(rawText);

        if (episodes.length === 0) {
          sendJson(response, 400, {
            error: 'empty_script',
            message: 'rawText does not contain any episode content',
          });
          return;
        }

        const result = await appendScriptEpisodes({
          databasePath: settings.databasePath,
          projectId,
          rawText,
          episodes,
        });

        sendJson(response, 201, result);
        return;
      }

      if (method === 'GET' && url.pathname === '/storyboards') {
        const episodeId = requiredQuery(url, response, 'episodeId');
        if (!episodeId) return;

        sendJson(response, 200, {
          storyboards: await listStoryboards(settings.databasePath, episodeId),
        });
        return;
      }

      if (method === 'POST' && url.pathname === '/storyboards/generate') {
        const body = await readJsonBody(request);
        const episodeId = typeof body.episodeId === 'string' ? body.episodeId : '';

        if (!episodeId) {
          sendJson(response, 400, {
            error: 'missing_episode_id',
            message: 'episodeId is required',
          });
          return;
        }

        const storyboards = await generateStoryboards({
          databasePath: settings.databasePath,
          episodeId,
          promptModel: parsePromptModel(body.promptModel),
          replaceExisting: body.replaceExisting === true,
          maxRawTextChars: STORYBOARD_GENERATION_CHAR_LIMIT,
          options: {
            targetCount: parseOptionalNumber(body.targetCount),
            defaultDurationSeconds: parseOptionalNumber(body.defaultDurationSeconds),
            stylePreset: typeof body.stylePreset === 'string' ? body.stylePreset : '',
            preserveDialogue: body.preserveDialogue !== false,
            aspectRatio: typeof body.aspectRatio === 'string' ? body.aspectRatio : '',
          },
        });

        sendJson(response, 201, { storyboards });
        return;
      }

      if (method === 'POST' && url.pathname === '/storyboards/update') {
        const body = await readJsonBody(request);
        const storyboard = await updateStoryboard({
          databasePath: settings.databasePath,
          storyboard: body.storyboard as Parameters<typeof updateStoryboard>[0]['storyboard'],
        });

        sendJson(response, 200, { storyboard });
        return;
      }

      if (method === 'POST' && url.pathname === '/storyboards/rewrite') {
        const body = await readJsonBody(request);
        const storyboardId = typeof body.storyboardId === 'string' ? body.storyboardId : '';
        const rewriteInstruction =
          typeof body.rewriteInstruction === 'string' ? body.rewriteInstruction : '';

        if (!storyboardId) {
          sendJson(response, 400, {
            error: 'missing_storyboard_id',
            message: 'storyboardId is required',
          });
          return;
        }

        const storyboard = await rewriteStoryboard({
          databasePath: settings.databasePath,
          storyboardId,
          rewriteInstruction,
          promptModel: parsePromptModel(body.promptModel),
        });

        sendJson(response, 200, { storyboard });
        return;
      }

      if (method === 'POST' && url.pathname === '/storyboards/delete') {
        const body = await readJsonBody(request);
        const storyboardId = typeof body.storyboardId === 'string' ? body.storyboardId : '';

        if (!storyboardId) {
          sendJson(response, 400, {
            error: 'missing_storyboard_id',
            message: 'storyboardId is required',
          });
          return;
        }

        sendJson(response, 200, {
          storyboards: await deleteStoryboard({
            databasePath: settings.databasePath,
            storyboardId,
          }),
        });
        return;
      }

      if (method === 'GET' && url.pathname === '/characters') {
        const projectId = requiredQuery(url, response, 'projectId');
        if (!projectId) return;

        sendJson(response, 200, {
          characters: await listCharacters(settings.databasePath, projectId),
        });
        return;
      }

      if (method === 'POST' && url.pathname === '/characters/detect') {
        const body = await readJsonBody(request);
        const projectId = typeof body.projectId === 'string' ? body.projectId : '';

        if (!projectId) {
          sendJson(response, 400, {
            error: 'missing_project_id',
            message: 'projectId is required',
          });
          return;
        }

        sendJson(response, 200, {
          candidates: await detectCharacterCandidates({
            databasePath: settings.databasePath,
            projectId,
          }),
        });
        return;
      }

      if (method === 'POST' && url.pathname === '/characters/save') {
        const body = await readJsonBody(request);
        const character = await saveCharacter({
          databasePath: settings.databasePath,
          character: body.character as Parameters<typeof saveCharacter>[0]['character'],
        });
        sendJson(response, 200, { character });
        return;
      }

      if (method === 'POST' && url.pathname === '/characters/delete') {
        const body = await readJsonBody(request);
        const characterId = typeof body.characterId === 'string' ? body.characterId : '';
        const projectId = typeof body.projectId === 'string' ? body.projectId : '';

        if (!characterId || !projectId) {
          sendJson(response, 400, {
            error: 'missing_character',
            message: 'characterId and projectId are required',
          });
          return;
        }

        sendJson(response, 200, {
          characters: await deleteCharacter({
            databasePath: settings.databasePath,
            characterId,
            projectId,
          }),
        });
        return;
      }

      if (method === 'GET' && url.pathname === '/voice-settings') {
        const projectId = requiredQuery(url, response, 'projectId');
        if (!projectId) return;

        sendJson(response, 200, {
          settings: await getVoiceSettings(settings.databasePath, projectId),
        });
        return;
      }

      if (method === 'POST' && url.pathname === '/voice-settings/save') {
        const body = await readJsonBody(request);
        sendJson(response, 200, {
          settings: await saveVoiceSettings({
            databasePath: settings.databasePath,
            settings: body.settings as Parameters<typeof saveVoiceSettings>[0]['settings'],
          }),
        });
        return;
      }

      if (method === 'GET' && url.pathname === '/voices') {
        const projectId = requiredQuery(url, response, 'projectId');
        if (!projectId) return;

        sendJson(response, 200, { voices: await listVoices(settings.databasePath, projectId) });
        return;
      }

      if (method === 'GET' && url.pathname === '/audio-assets') {
        const projectId = requiredQuery(url, response, 'projectId');
        if (!projectId) return;

        sendJson(response, 200, {
          audioAssets: await listAudioAssets(settings.databasePath, projectId),
        });
        return;
      }

      if (method === 'POST' && url.pathname === '/audio-assets/save') {
        const body = await readJsonBody(request);
        const audioAsset = await saveAudioAsset({
          databasePath: settings.databasePath,
          asset: body.audioAsset as Parameters<typeof saveAudioAsset>[0]['asset'],
        });
        sendJson(response, 200, { audioAsset });
        return;
      }

      if (method === 'POST' && url.pathname === '/audio-assets/generate') {
        const body = await readJsonBody(request);
        const projectId = typeof body.projectId === 'string' ? body.projectId : '';
        const kind =
          body.kind === 'sfx' || body.kind === 'ambience' || body.kind === 'bgm'
            ? body.kind
            : 'bgm';
        const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : '音频素材';
        const volume = parseOptionalNumber(body.volume) ?? 0.35;

        if (!projectId) {
          sendJson(response, 400, { error: 'missing_project_id', message: 'projectId is required' });
          return;
        }

        const generated = await storeUploadedAsset({
          workspaceDir: settings.workspaceDir,
          projectId,
          assetType: 'mix-audio',
          slot: kind,
          file: {
            fieldName: 'file',
            fileName: `${kind}-${Date.now()}.wav`,
            contentType: 'audio/wav',
            data: createGeneratedWav(kind),
          },
        });
        const audioAsset = await saveAudioAsset({
          databasePath: settings.databasePath,
          asset: {
            projectId,
            name,
            kind,
            path: generated.relativePath,
            volume,
          },
        });
        sendJson(response, 201, { audioAsset });
        return;
      }

      if (method === 'POST' && url.pathname === '/voices/save') {
        const body = await readJsonBody(request);
        const voice = await saveVoice({
          databasePath: settings.databasePath,
          workspaceDir: settings.workspaceDir,
          voice: body.voice as Parameters<typeof saveVoice>[0]['voice'],
        });
        sendJson(response, 200, { voice });
        return;
      }

      if (method === 'GET' && url.pathname === '/api-credentials') {
        sendJson(response, 200, {
          credentials: await listApiCredentials(settings.databasePath),
        });
        return;
      }

      if (method === 'POST' && url.pathname === '/api-credentials/save') {
        const body = await readJsonBody(request);
        const credential = await saveApiCredential({
          databasePath: settings.databasePath,
          credential: body.credential as Parameters<typeof saveApiCredential>[0]['credential'],
        });
        sendJson(response, 200, { credential });
        return;
      }

      if (method === 'GET' && url.pathname === '/tasks') {
        sendJson(response, 200, { tasks: await listTasks(settings.databasePath) });
        return;
      }

      if (method === 'GET' && url.pathname === '/tasks/output') {
        const taskId = url.searchParams.get('taskId') ?? '';
        const task = (await listTasks(settings.databasePath)).find((item) => item.id === taskId);

        if (!task?.outputPath) {
          sendJson(response, 404, {
            error: 'task_output_not_found',
            message: 'task output was not found',
          });
          return;
        }

        await streamWorkspaceFile({
          workspaceDir: settings.workspaceDir,
          absolutePath: task.outputPath,
          response,
        });
        return;
      }

      if (method === 'POST' && url.pathname === '/tasks/generate-episode') {
        const body = await readJsonBody(request);
        const episodeId = typeof body.episodeId === 'string' ? body.episodeId : '';

        if (!episodeId) {
          sendJson(response, 400, {
            error: 'missing_episode_id',
            message: 'episodeId is required',
          });
          return;
        }

        const tasks = await createEpisodeGenerationTasks({
          databasePath: settings.databasePath,
          workspaceDir: settings.workspaceDir,
          ffmpegPath: settings.ffmpegPath,
          episodeId,
          provider: typeof body.provider === 'string' ? body.provider : 'mock-video',
          aspectRatio: typeof body.aspectRatio === 'string' ? body.aspectRatio : '9:16',
          resolution: typeof body.resolution === 'string' ? body.resolution : '1080p',
          durationSeconds: typeof body.durationSeconds === 'number' ? body.durationSeconds : 5,
          audioAssetIds: Array.isArray(body.audioAssetIds)
            ? body.audioAssetIds.filter((item: unknown) => typeof item === 'string')
            : [],
          maxAutoRetries: parseOptionalNumber(body.maxAutoRetries),
        });
        sendJson(response, 201, { tasks });
        void processQueuedGenerationTasks({
          databasePath: settings.databasePath,
          workspaceDir: settings.workspaceDir,
          ffmpegPath: settings.ffmpegPath,
        });
        return;
      }

      if (method === 'POST' && url.pathname === '/tasks/compose-episode') {
        const body = await readJsonBody(request);
        const episodeId = typeof body.episodeId === 'string' ? body.episodeId : '';

        if (!episodeId) {
          sendJson(response, 400, {
            error: 'missing_episode_id',
            message: 'episodeId is required',
          });
          return;
        }

        const tasks = await createEpisodeAssemblyTask({
          databasePath: settings.databasePath,
          episodeId,
          audioAssetIds: Array.isArray(body.audioAssetIds)
            ? body.audioAssetIds.filter((item: unknown) => typeof item === 'string')
            : [],
        });
        sendJson(response, 201, { tasks });
        void processQueuedGenerationTasks({
          databasePath: settings.databasePath,
          workspaceDir: settings.workspaceDir,
          ffmpegPath: settings.ffmpegPath,
        });
        return;
      }

      if (method === 'POST' && url.pathname === '/tasks/delete-storyboard-pair') {
        const body = await readJsonBody(request);
        const storyboardId = typeof body.storyboardId === 'string' ? body.storyboardId : '';

        if (!storyboardId) {
          sendJson(response, 400, {
            error: 'missing_storyboard_id',
            message: 'storyboardId is required',
          });
          return;
        }

        const tasks = await deleteStoryboardTaskPair({
          databasePath: settings.databasePath,
          workspaceDir: settings.workspaceDir,
          episodeId: typeof body.episodeId === 'string' ? body.episodeId : undefined,
          storyboardId,
        });
        sendJson(response, 200, { tasks });
        return;
      }

      if (method === 'POST' && url.pathname === '/tasks/status') {
        const body = await readJsonBody(request);
        const taskId = typeof body.taskId === 'string' ? body.taskId : '';

        if (!taskId) {
          sendJson(response, 400, { error: 'missing_task_id', message: 'taskId is required' });
          return;
        }

        const tasks = await updateTaskStatus({
          databasePath: settings.databasePath,
          taskId,
          status: parseTaskStatus(body.status),
        });
        sendJson(response, 200, { tasks });
        void processQueuedGenerationTasks({
          databasePath: settings.databasePath,
          workspaceDir: settings.workspaceDir,
          ffmpegPath: settings.ffmpegPath,
        });
        return;
      }

      if (method === 'POST' && url.pathname === '/tasks/refresh') {
        const tasks = await refreshGenerationTasks({
          databasePath: settings.databasePath,
          workspaceDir: settings.workspaceDir,
          ffmpegPath: settings.ffmpegPath,
        });
        sendJson(response, 200, {
          tasks,
        });
        void processQueuedGenerationTasks({
          databasePath: settings.databasePath,
          workspaceDir: settings.workspaceDir,
          ffmpegPath: settings.ffmpegPath,
        });
        return;
      }

      sendJson(response, 404, {
        error: 'not_found',
        message: `No route for ${method} ${url.pathname}`,
      });
    } catch (error) {
      sendJson(response, 500, {
        error: 'internal_error',
        message: error instanceof Error ? error.message : 'Unknown server error',
      });
    }
  });

  const port = Number(process.env.PORT ?? DEFAULT_PORT);

  server.listen(port, '127.0.0.1', () => {
    console.log(`AI Short Drama Factory server listening at http://127.0.0.1:${port}`);
  });
}

bootstrap().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

function requiredQuery(url: URL, response: Parameters<typeof sendJson>[0], key: string) {
  const value = url.searchParams.get(key);

  if (!value) {
    sendJson(response, 400, {
      error: `missing_${key}`,
      message: `${key} is required`,
    });
    return null;
  }

  return value;
}

function parsePromptModel(value: unknown): PromptModelName {
  if (value === 'gpt' || value === 'gemini' || value === 'doubao') {
    return value;
  }

  return 'mock';
}

function parseTaskStatus(value: unknown) {
  if (
    value === 'waiting' ||
    value === 'running' ||
    value === 'paused' ||
    value === 'completed' ||
    value === 'failed' ||
    value === 'retrying'
  ) {
    return value;
  }

  return 'waiting';
}

function parseOptionalNumber(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function createGeneratedWav(kind: 'bgm' | 'sfx' | 'ambience') {
  const sampleRate = 22050;
  const durationSeconds = kind === 'sfx' ? 3 : 30;
  const sampleCount = sampleRate * durationSeconds;
  const dataSize = sampleCount * 2;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  for (let index = 0; index < sampleCount; index += 1) {
    const t = index / sampleRate;
    let sample = 0;

    if (kind === 'bgm') {
      sample =
        Math.sin(2 * Math.PI * 220 * t) * 0.2 +
        Math.sin(2 * Math.PI * 277.18 * t) * 0.12 +
        Math.sin(2 * Math.PI * 329.63 * t) * 0.08;
    } else if (kind === 'ambience') {
      sample =
        (Math.sin(2 * Math.PI * 82 * t) + Math.sin(2 * Math.PI * 137 * t)) * 0.08 +
        (Math.random() * 2 - 1) * 0.04;
    } else {
      const envelope = Math.max(0, 1 - t / durationSeconds);
      sample = Math.sin(2 * Math.PI * 880 * t) * 0.45 * envelope;
    }

    buffer.writeInt16LE(Math.max(-1, Math.min(1, sample)) * 32767, 44 + index * 2);
  }

  return buffer;
}

function mergeSettings(
  currentSettings: AppSettings,
  body: Record<string, unknown>,
): Partial<AppSettings> {
  return {
    ...currentSettings,
    workspaceDir:
      typeof body.workspaceDir === 'string' ? body.workspaceDir : currentSettings.workspaceDir,
    databasePath:
      typeof body.databasePath === 'string' ? body.databasePath : currentSettings.databasePath,
    cacheDir: typeof body.cacheDir === 'string' ? body.cacheDir : currentSettings.cacheDir,
    ffmpegPath:
      typeof body.ffmpegPath === 'string' || body.ffmpegPath === null
        ? body.ffmpegPath
        : currentSettings.ffmpegPath,
  };
}
