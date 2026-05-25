import { createReadStream } from 'node:fs';
import { access, mkdir, writeFile } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { basename, extname, join, resolve } from 'node:path';
import type { UploadedFile } from '../system/http.js';

export type StoredAsset = {
  relativePath: string;
  absolutePath: string;
  fileName: string;
  contentType: string;
};

export async function storeUploadedAsset(input: {
  workspaceDir: string;
  projectId: string;
  assetType: string;
  slot: string;
  file: UploadedFile;
}): Promise<StoredAsset> {
  const safeType = sanitizeSegment(input.assetType || 'asset');
  const safeSlot = sanitizeSegment(input.slot || 'file');
  const extension = extname(input.file.fileName) || guessExtension(input.file.contentType);
  const fileName = `${safeSlot}-${Date.now()}${extension}`;
  const relativePath = join('projects', input.projectId, 'assets', safeType, fileName);
  const absolutePath = resolve(input.workspaceDir, relativePath);

  ensureInsideWorkspace(input.workspaceDir, absolutePath);
  await mkdir(resolve(input.workspaceDir, 'projects', input.projectId, 'assets', safeType), {
    recursive: true,
  });
  await writeFile(absolutePath, input.file.data);

  return {
    relativePath,
    absolutePath,
    fileName: basename(fileName),
    contentType: input.file.contentType,
  };
}

export async function streamWorkspaceAsset(input: {
  workspaceDir: string;
  relativePath: string;
  response: ServerResponse;
}) {
  const absolutePath = resolve(input.workspaceDir, input.relativePath);
  ensureInsideWorkspace(input.workspaceDir, absolutePath);

  try {
    await access(absolutePath);
  } catch {
    input.response.writeHead(404, {
      'access-control-allow-origin': '*',
      'content-type': 'application/json; charset=utf-8',
    });
    input.response.end(JSON.stringify({ error: 'asset_not_found', message: '资源文件不存在' }));
    return;
  }

  input.response.writeHead(200, {
    'access-control-allow-origin': '*',
    'content-type': inferContentType(absolutePath),
  });
  const stream = createReadStream(absolutePath);
  stream.on('error', () => {
    if (!input.response.headersSent) {
      input.response.writeHead(500, {
        'access-control-allow-origin': '*',
        'content-type': 'application/json; charset=utf-8',
      });
    }
    input.response.end();
  });
  stream.pipe(input.response);
}

export async function streamWorkspaceFile(input: {
  workspaceDir: string;
  absolutePath: string;
  response: ServerResponse;
}) {
  const absolutePath = resolve(input.absolutePath);
  ensureInsideWorkspace(input.workspaceDir, absolutePath);

  try {
    await access(absolutePath);
  } catch {
    input.response.writeHead(404, {
      'access-control-allow-origin': '*',
      'content-type': 'application/json; charset=utf-8',
    });
    input.response.end(JSON.stringify({ error: 'file_not_found', message: '文件不存在' }));
    return;
  }

  input.response.writeHead(200, {
    'access-control-allow-origin': '*',
    'content-type': inferContentType(absolutePath),
  });
  const stream = createReadStream(absolutePath);
  stream.on('error', () => {
    if (!input.response.headersSent) {
      input.response.writeHead(500, {
        'access-control-allow-origin': '*',
        'content-type': 'application/json; charset=utf-8',
      });
    }
    input.response.end();
  });
  stream.pipe(input.response);
}

function ensureInsideWorkspace(workspaceDir: string, targetPath: string) {
  const workspaceRoot = resolve(workspaceDir);

  if (!targetPath.startsWith(workspaceRoot)) {
    throw new Error('Asset path is outside workspace');
  }
}

function sanitizeSegment(value: string) {
  return value.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80);
}

function guessExtension(contentType: string) {
  if (contentType.includes('png')) return '.png';
  if (contentType.includes('jpeg') || contentType.includes('jpg')) return '.jpg';
  if (contentType.includes('webp')) return '.webp';
  if (contentType.includes('mpeg')) return '.mp3';
  if (contentType.includes('wav')) return '.wav';
  return '.bin';
}

function inferContentType(filePath: string) {
  const extension = extname(filePath).toLowerCase();

  if (extension === '.png') return 'image/png';
  if (extension === '.jpg' || extension === '.jpeg') return 'image/jpeg';
  if (extension === '.webp') return 'image/webp';
  if (extension === '.gif') return 'image/gif';
  if (extension === '.mp3') return 'audio/mpeg';
  if (extension === '.wav') return 'audio/wav';
  if (extension === '.m4a') return 'audio/mp4';
  if (extension === '.mp4') return 'video/mp4';
  if (extension === '.webm') return 'video/webm';
  return 'application/octet-stream';
}
