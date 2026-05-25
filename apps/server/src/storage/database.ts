import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { readStore } from './json-store.js';

export type DatabaseInitResult = {
  initialized: boolean;
  path: string;
};

export async function initializeDatabase(databasePath: string): Promise<DatabaseInitResult> {
  mkdirSync(dirname(databasePath), { recursive: true });
  await readStore(databasePath);

  return {
    initialized: true,
    path: databasePath,
  };
}
