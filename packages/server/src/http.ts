import type { IncomingMessage } from 'node:http';
import type { ErrorCode } from '@inkframe/shared';

export class HttpError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly detail?: unknown;

  constructor(status: number, code: ErrorCode, message?: string, detail?: unknown) {
    super(message ?? code);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

export function badRequest(message?: string, detail?: unknown): HttpError {
  return new HttpError(400, 'BAD_REQUEST', message, detail);
}

export function notFound(message?: string): HttpError {
  return new HttpError(404, 'NOT_FOUND', message);
}

export async function readJsonBody(req: IncomingMessage, limit = 4 * 1024 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > limit) throw new HttpError(413, 'BAD_REQUEST', '请求体过大');
    chunks.push(buffer);
  }
  if (chunks.length === 0) return undefined;
  const text = Buffer.concat(chunks).toString('utf8');
  if (text.trim() === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(400, 'BAD_REQUEST', '请求体不是合法 JSON');
  }
}
