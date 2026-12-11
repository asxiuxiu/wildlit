import { request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { connect as tlsConnect, type TLSSocket } from 'node:tls';
import type { SyncProxy } from '@inkframe/shared';

/**
 * HTTPS 请求，支持 HTTP 代理（CONNECT 隧道）。
 * Node 22 的 fetch 不读 HTTPS_PROXY，所以自己发 CONNECT 再用 TLS 包一层。
 */

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

export interface HttpRequest {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: Buffer | string;
  timeoutMs?: number;
}

export type Transport = (request: HttpRequest) => Promise<HttpResponse>;

/** 网络层失败（断网、超时、代理连不上）：上层归为 offline */
export class NetworkError extends Error {
  constructor(message: string, override readonly cause?: unknown) {
    super(message);
  }
}

function proxyFromEnv(target: URL): string | null {
  const env = process.env;
  const noProxy = (env.NO_PROXY ?? env.no_proxy ?? '').split(',').map((item) => item.trim()).filter(Boolean);
  if (noProxy.some((rule) => rule === '*' || target.hostname === rule || target.hostname.endsWith(rule.startsWith('.') ? rule : `.${rule}`))) return null;
  const raw = target.protocol === 'https:' ? env.HTTPS_PROXY ?? env.https_proxy ?? env.ALL_PROXY ?? env.all_proxy : env.HTTP_PROXY ?? env.http_proxy;
  return raw && /^https?:\/\//.test(raw) ? raw : null;
}

export function resolveProxy(setting: SyncProxy, target: URL): string | null {
  if (target.hostname === '127.0.0.1' || target.hostname === 'localhost') return null;
  if (setting.mode === 'none') return null;
  if (setting.mode === 'custom') return setting.url;
  return proxyFromEnv(target);
}

function tunnel(proxy: URL, target: URL, timeoutMs: number): Promise<TLSSocket> {
  return new Promise((resolve, reject) => {
    const port = target.port || '443';
    const headers: OutgoingHttpHeaders = { Host: `${target.hostname}:${port}` };
    if (proxy.username) headers['Proxy-Authorization'] = `Basic ${Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString('base64')}`;
    const connectRequest = httpRequest({ host: proxy.hostname, port: proxy.port || 80, method: 'CONNECT', path: `${target.hostname}:${port}`, headers, timeout: timeoutMs });
    connectRequest.once('connect', (response, socket) => {
      if (response.statusCode !== 200) {
        socket.destroy();
        reject(new NetworkError(`代理拒绝连接（${response.statusCode ?? '?'}）`));
        return;
      }
      const secure = tlsConnect({ socket, servername: target.hostname });
      secure.once('secureConnect', () => resolve(secure));
      secure.once('error', (error) => reject(new NetworkError(`TLS 握手失败：${error.message}`, error)));
    });
    connectRequest.once('timeout', () => connectRequest.destroy(new Error('代理连接超时')));
    connectRequest.once('error', (error) => reject(new NetworkError(`连不上代理：${error.message}`, error)));
    connectRequest.end();
  });
}

function collect(response: IncomingMessage): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    response.on('data', (chunk: Buffer) => chunks.push(chunk));
    response.once('error', (error) => reject(new NetworkError(error.message, error)));
    response.once('end', () => {
      const headers: Record<string, string> = {};
      for (const [key, value] of Object.entries(response.headers)) if (value !== undefined) headers[key.toLowerCase()] = Array.isArray(value) ? value.join(', ') : value;
      resolve({ status: response.statusCode ?? 0, headers, body: Buffer.concat(chunks) });
    });
  });
}

export function createTransport(proxySetting: () => SyncProxy): Transport {
  return async (input) => {
    const target = new URL(input.url);
    const timeoutMs = input.timeoutMs ?? 60_000;
    const proxy = resolveProxy(proxySetting(), target);
    const body = input.body === undefined ? undefined : Buffer.isBuffer(input.body) ? input.body : Buffer.from(input.body, 'utf8');
    const headers: Record<string, string> = { 'User-Agent': 'inkframe-sync', ...(input.headers ?? {}) };
    if (body) headers['Content-Length'] = String(body.length);
    const secure = target.protocol === 'https:';
    let socket: TLSSocket | undefined;
    if (proxy && secure) socket = await tunnel(new URL(proxy), target, timeoutMs);
    return new Promise<HttpResponse>((resolve, reject) => {
      const options = {
        method: input.method,
        host: target.hostname,
        port: target.port || (secure ? 443 : 80),
        path: `${target.pathname}${target.search}`,
        headers,
        timeout: timeoutMs,
        ...(socket ? { createConnection: () => socket, agent: false as const } : {}),
      };
      const request = (secure ? httpsRequest : httpRequest)(options, (response) => { collect(response).then(resolve, reject); });
      request.once('timeout', () => request.destroy(new Error('请求超时')));
      request.once('error', (error) => reject(error instanceof NetworkError ? error : new NetworkError(error.message, error)));
      if (body) request.write(body);
      request.end();
    });
  };
}
