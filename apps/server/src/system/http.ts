import type { IncomingMessage, ServerResponse } from 'node:http';

export function sendJson(response: ServerResponse, statusCode: number, body: unknown) {
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
    'access-control-allow-headers': 'content-type',
  });
  response.end(JSON.stringify(body, null, 2));
}

export async function readJsonBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];

  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  if (chunks.length === 0) {
    return {};
  }

  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
}

export type UploadedFile = {
  fieldName: string;
  fileName: string;
  contentType: string;
  data: Buffer;
};

export type MultipartForm = {
  fields: Record<string, string>;
  files: UploadedFile[];
};

export async function readMultipartForm(request: IncomingMessage): Promise<MultipartForm> {
  const contentType = request.headers['content-type'] ?? '';
  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);

  if (!boundaryMatch) {
    throw new Error('Missing multipart boundary');
  }

  const boundary = `--${boundaryMatch[1] ?? boundaryMatch[2]}`;
  const chunks: Buffer[] = [];

  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  const body = Buffer.concat(chunks);
  const parts = body.toString('binary').split(boundary).slice(1, -1);
  const fields: Record<string, string> = {};
  const files: UploadedFile[] = [];

  for (const rawPart of parts) {
    const part = rawPart.replace(/^\r\n/, '').replace(/\r\n$/, '');
    const headerEnd = part.indexOf('\r\n\r\n');

    if (headerEnd === -1) {
      continue;
    }

    const rawHeaders = part.slice(0, headerEnd);
    const rawContent = part.slice(headerEnd + 4);
    const disposition = rawHeaders.match(/content-disposition:\s*form-data;\s*name="([^"]+)"(?:;\s*filename="([^"]*)")?/i);

    if (!disposition) {
      continue;
    }

    const fieldName = disposition[1] ?? '';
    const fileName = disposition[2];
    const contentTypeMatch = rawHeaders.match(/content-type:\s*([^\r\n]+)/i);

    if (fileName) {
      files.push({
        fieldName,
        fileName,
        contentType: contentTypeMatch?.[1]?.trim() ?? 'application/octet-stream',
        data: Buffer.from(rawContent, 'binary'),
      });
    } else {
      fields[fieldName] = Buffer.from(rawContent, 'binary').toString('utf8');
    }
  }

  return { fields, files };
}
