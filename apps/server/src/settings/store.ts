import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { RuntimePaths } from '../system/paths.js';

export type AppSettings = {
  workspaceDir: string;
  databasePath: string;
  cacheDir: string;
  ffmpegPath: string | null;
};

export async function loadSettings(paths: RuntimePaths): Promise<AppSettings> {
  await mkdir(dirname(paths.settingsPath), { recursive: true });

  try {
    const content = await readFile(paths.settingsPath, 'utf8');
    return normalizeSettings(paths, JSON.parse(content) as Partial<AppSettings>);
  } catch {
    const settings = normalizeSettings(paths, {});
    await writeSettings(paths.settingsPath, settings);
    return settings;
  }
}

export async function saveSettings(
  paths: RuntimePaths,
  input: Partial<AppSettings>,
): Promise<AppSettings> {
  const settings = normalizeSettings(paths, input);
  await writeSettings(paths.settingsPath, settings);
  return settings;
}

function normalizeSettings(paths: RuntimePaths, input: Partial<AppSettings>): AppSettings {
  const workspaceDir = resolve(input.workspaceDir ?? paths.defaultWorkspaceDir);

  return {
    workspaceDir,
    databasePath: resolve(input.databasePath ?? join(workspaceDir, '.app', 'factory.sqlite')),
    cacheDir: resolve(input.cacheDir ?? paths.cacheDir),
    ffmpegPath: input.ffmpegPath ?? null,
  };
}

async function writeSettings(settingsPath: string, settings: AppSettings) {
  await mkdir(dirname(settingsPath), { recursive: true });
  await writeFile(settingsPath, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
}

