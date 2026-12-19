import { createServer, type Server } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { DomainError } from '@inkframe/core';
import { ERROR_MESSAGES, type ErrorCode } from '@inkframe/shared';
import { ZodError } from 'zod';
import type { AppContext } from './context';
import { HttpError } from './http';
import { Router } from './router';
import { registerBlockRoutes } from './routes/blocks';
import { registerBookRoutes } from './routes/books';
import { registerChapterRoutes } from './routes/chapters';
import { registerInspectRoutes } from './routes/inspect';
import { registerSearchRoutes } from './routes/search';
import { registerSettingsRoutes } from './routes/settings';
import { registerSourceRoutes } from './routes/sources';
import { registerRunRoutes } from './routes/runs';
import { registerLensRoutes } from './routes/lens';
import { registerGraphRoutes } from './routes/graph';
import { registerNodeEditRoutes } from './routes/nodeEdit';
import { registerThreadRoutes } from './routes/threads';
import { registerConclusionRoutes } from './routes/conclusions';
import { registerRecheckRoutes } from './routes/recheck';
import { registerMethodRoutes } from './routes/methods';
import { registerWorkspaceRoutes } from './routes/workspace';
import { registerOutlineRoutes } from './routes/outline';
import { registerMediaRoutes } from './routes/media';
import { registerTopicRoutes } from './routes/topics';
import { registerReflectionRoutes } from './routes/reflections';
import { registerPlanRoutes } from './routes/plans';
import { registerSyncRoutes } from './routes/sync';
import { diag } from './diagnostics';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Inkframe-Token, If-Unmodified-Since',
  'Access-Control-Max-Age': '86400',
};

const DOMAIN_STATUS: Record<string, number> = {
  CHAPTER_COVERAGE: 409,
  INVALID_CHAPTERS: 400,
  INVALID_BLOCK_RANGE: 400,
  EMPTY_CONTENT: 400,
  UNSUPPORTED_CHARSET: 400,
};

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function send(res: import('node:http').ServerResponse, status: number, body?: unknown): void {
  if (body === undefined) {
    res.writeHead(status, { ...CORS_HEADERS });
    res.end();
    return;
  }
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    ...CORS_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function sendError(
  res: import('node:http').ServerResponse,
  status: number,
  code: ErrorCode,
  message: string,
  detail?: unknown,
): void {
  send(res, status, {
    error: {
      code,
      message,
      ...(detail === undefined ? {} : { detail }),
    },
  });
}

export function createApp(ctx: AppContext): Server {
  // 本机写操作成功后约 20 秒自动同步。只读搜索、预览和刷新不触发同步。
  return serve(ctx, buildRouter(ctx), undefined, (path) => { if (!path.startsWith('/v1/sync')) ctx.sync?.touch(); });
}

export function buildRouter(ctx: AppContext): Router {
  const router = new Router();
  registerInspectRoutes(router, ctx);
  registerBookRoutes(router, ctx);
  registerChapterRoutes(router, ctx);
  registerBlockRoutes(router, ctx);
  registerSearchRoutes(router, ctx);
  registerSettingsRoutes(router, ctx);
  registerSourceRoutes(router, ctx);
  registerRunRoutes(router, ctx);
  registerLensRoutes(router, ctx);
  registerGraphRoutes(router, ctx);
  registerNodeEditRoutes(router, ctx);
  registerThreadRoutes(router, ctx);
  registerConclusionRoutes(router, ctx);
  registerRecheckRoutes(router, ctx);
  registerMethodRoutes(router, ctx);
  registerWorkspaceRoutes(router, ctx);
  registerOutlineRoutes(router, ctx);
  registerPlanRoutes(router, ctx);
  registerReflectionRoutes(router, ctx);
  registerTopicRoutes(router, ctx);
  registerMediaRoutes(router, ctx);
  registerSyncRoutes(router, ctx);
  return router;
}

/** HTTP 外壳：鉴权、路由、错误；正常模式与数据库损坏的维护模式共用 */
export function serve(ctx: Pick<AppContext, 'token' | 'version'>, router: Router, health: () => unknown = () => ({ ok: true, version: ctx.version }), onWrite?: (path: string) => void): Server {
  return createServer(async (req, res) => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://127.0.0.1');
    } catch {
      sendError(res, 400, 'BAD_REQUEST', '请求地址不合法');
      return;
    }

    if (req.method === 'OPTIONS') {
      send(res, 204);
      return;
    }

    if (url.pathname === '/v1/health') {
      send(res, 200, health());
      return;
    }

    if (/^\/+v1\//.test(url.pathname)) {
      const header = req.headers['x-inkframe-token'];
      const token = Array.isArray(header) ? header[0] : header;
      if (!token || !safeEqual(token, ctx.token)) {
        sendError(res, 401, 'UNAUTHORIZED', ERROR_MESSAGES.UNAUTHORIZED);
        return;
      }
    }

    const matched = router.match(req.method ?? 'GET', url.pathname);
    if (!matched) {
      if (/^\/v1\/(exercises|attempts|versions|practice)(?:\/|$)/.test(url.pathname)) {
        sendError(res, 410, 'NOT_FOUND', '此功能已移除，原有内容可在数据与设置中导出。');
        return;
      }
      sendError(res, 404, 'NOT_FOUND', '没有这个接口');
      return;
    }

    try {
      const body = req.method === 'GET' ? undefined : await readBody(req);
      const result = await matched.handler({
        req,
        res,
        url,
        params: matched.params,
        body,
      });
      if (!matched.readOnly) onWrite?.(url.pathname);
      // 流式接口（SSE）自行写响应
      if (res.headersSent) return;
      if (result === undefined || result === null) {
        send(res, 200, result ?? null);
        return;
      }
      send(res, 200, result);
    } catch (error) {
      if (res.headersSent) {
        res.end();
        return;
      }
      handleError(res, error);
    }
  });
}

async function readBody(req: import('node:http').IncomingMessage): Promise<unknown> {
  const { readJsonBody } = await import('./http');
  return readJsonBody(req);
}

function handleError(res: import('node:http').ServerResponse, error: unknown): void {
  if (error instanceof HttpError) {
    sendError(res, error.status, error.code, error.message, error.detail);
    return;
  }
  if (error instanceof DomainError) {
    const status = DOMAIN_STATUS[error.code] ?? 400;
    const code = (error.code in ERROR_MESSAGES ? error.code : 'BAD_REQUEST') as ErrorCode;
    sendError(res, status, code, error.message, error.detail);
    return;
  }
  if (error instanceof ZodError) {
    sendError(res, 400, 'BAD_REQUEST', '请求参数不合法', error.issues);
    return;
  }
  console.error('[inkframe] unhandled error', error);
  diag('http.error:INTERNAL');
  sendError(res, 500, 'INTERNAL', ERROR_MESSAGES.INTERNAL);
}
