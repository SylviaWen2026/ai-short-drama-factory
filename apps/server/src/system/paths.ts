import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join, parse, resolve } from 'node:path';

export type RuntimePaths = {
  projectRoot: string;
  cacheDir: string;
  defaultWorkspaceDir: string;
  settingsPath: string;
};

export function getRuntimePaths(): RuntimePaths {
  const projectRoot = findProjectRoot(process.cwd());

  return {
    projectRoot,
    cacheDir: join(projectRoot, 'cache'),
    defaultWorkspaceDir: join(projectRoot, 'workspace'),
    settingsPath: join(projectRoot, '.local', 'settings.json'),
  };
}

export async function ensureWorkspace(workspaceDir: string) {
  const resolvedWorkspace = resolve(workspaceDir);

  await mkdir(resolvedWorkspace, { recursive: true });
  await mkdir(join(resolvedWorkspace, '.app'), { recursive: true });
  await mkdir(join(resolvedWorkspace, 'projects'), { recursive: true });
  await mkdir(join(resolvedWorkspace, 'exports'), { recursive: true });
  await mkdir(join(resolvedWorkspace, 'media'), { recursive: true });
}

function findProjectRoot(startDir: string): string {
  let current = resolve(startDir);
  const root = parse(current).root;

  while (current !== root) {
    if (existsSync(join(current, 'AGENTS.md')) && existsSync(join(current, 'package.json'))) {
      return current;
    }

    current = dirname(current);
  }

  return resolve(startDir);
}

