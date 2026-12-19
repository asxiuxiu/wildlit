import { get } from 'node:https';
import { isIP } from 'node:net';
import { publicLookup } from '../../publicLookup';
import type { MediaAsset, MediaKind } from '@inkframe/shared';
import { badRequest } from '../../http';

const MiB = 1024 * 1024;
export const limits = { image:16 * MiB, video:64 * MiB };
export const jsonLimit = (kind: MediaKind) => Math.ceil(limits[kind] * 4 / 3) + MiB;
export const invalidOutput = () => badRequest('没有得到可预览的图片或视频。请检查服务返回格式，确认是否已计费再试。');
const tooLarge = () => badRequest('结果太大。请选择较小的尺寸或缩短时长，图片上限 16 MB，视频上限 64 MB。');
export const object = (data: unknown): Record<string,unknown> =>
  data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string,unknown> : {};

export async function send(url: string, init: RequestInit, signal: AbortSignal) {
  const response = await fetch(url, { ...init, signal, redirect:'error' });
  if (!response.ok) {
    await response.body?.cancel();
    if ([401,403].includes(response.status)) throw badRequest('服务拒绝了请求，请检查密钥和模型权限。');
    if (response.status === 429) throw badRequest('服务暂时限流，请检查额度或稍后重试。');
    throw badRequest('服务请求失败（HTTP ' + response.status + '）。请检查地址、模型和输入参数，确认计费后再试。');
  }
  return response;
}

export async function* parts(response: Response, max: number) {
  const reader = response.body?.getReader();
  if (!reader) throw invalidOutput();
  let total = 0;
  try {
    if (Number(response.headers.get('content-length')) > max) throw tooLarge();
    while (true) {
      const { done,value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > max) throw tooLarge();
      yield value;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function binary(response: Response, max: number) {
  const buffers: Uint8Array[] = [];
  for await (const part of parts(response,max)) buffers.push(part);
  return Buffer.concat(buffers);
}

export async function json(response: Response, max = MiB) {
  const bytes = await binary(response,max);
  try { return object(JSON.parse(bytes.toString('utf8'))); }
  catch { throw invalidOutput(); }
}

/** 服务返回的下载地址不可信。只取公开 HTTPS，固定已检查的解析地址，不跟随重定向或发送凭证。 */
async function download(value: string, max: number, signal: AbortSignal) {
  if (value.length > 16384 || !value.startsWith('https://')) throw invalidOutput();
  const url = new URL(value);
  if (url.username || url.password || url.port || url.hash) throw invalidOutput();
  // 对 IP 字面量，Node 会直接连接并跳过 lookup，故只接受域名。
  if (isIP(url.hostname) || url.hostname.includes(':')) throw invalidOutput();
  signal.throwIfAborted();
  return new Promise<Buffer>((resolve,reject) => {
    const req = get(url,{
      signal, agent:false, lookup:publicLookup,
    }, res => {
      if (res.statusCode !== 200 || Number(res.headers['content-length']) > max) {
        res.destroy();
        reject(res.statusCode === 200 ? tooLarge() : invalidOutput());
        return;
      }
      const buffers: Buffer[] = [];
      let length = 0;
      res.on('data', (chunk:Buffer) => {
        length += chunk.length;
        if (length > max) { res.destroy(); reject(tooLarge()); }
        else buffers.push(chunk);
      });
      res.on('error',reject);
      res.on('end',() => resolve(Buffer.concat(buffers)));
    });
    req.on('error',reject);
  });
}

export async function externalFile(data: unknown, kind: MediaKind, signal: AbortSignal) {
  if (typeof data !== 'string' || !data) throw invalidOutput();
  if (data.startsWith('https://')) return download(data,limits[kind],signal);
  const encoded = data.replace(/^data:(?:image|video)\/[\w.+-]+;base64,/, '');
  if (encoded.length > Math.ceil(limits[kind] / 3) * 4) throw tooLarge();
  if (/[^a-zA-Z0-9+/=]/.test(encoded)) throw invalidOutput();
  return Buffer.from(encoded,'base64');
}

/** 不信任返回的 MIME、扩展名或 HTML 错误文本。仅按文件签名分配本地预览类型。 */
export function mediaMime(bytes: Buffer, kind: MediaKind): MediaAsset['mime'] {
  if (bytes.length > limits[kind]) throw tooLarge();
  if (bytes.length < 12) throw invalidOutput();
  if (kind === 'image') {
    if (bytes.toString('hex',0,8) === '89504e470d0a1a0a' && bytes.toString('latin1',12,16) === 'IHDR') return 'image/png';
    if (bytes.toString('hex',0,3) === 'ffd8ff') return 'image/jpeg';
    if (bytes.toString('latin1',0,4) === 'RIFF' && bytes.toString('latin1',8,15) === 'WEBPVP8') return 'image/webp';
  } else {
    if (bytes.toString('latin1',4,8) === 'ftyp' && !['avif','avis','heic','mif1'].includes(bytes.toString('latin1',8,12))) return 'video/mp4';
    if (bytes.readUInt32BE() === 0x1a45dfa3 && bytes.subarray(0,128).includes('webm')) return 'video/webm';
  }
  throw invalidOutput();
}
