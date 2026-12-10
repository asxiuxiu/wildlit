import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * 诊断日志（S8 §4）：只允许事件名、错误码、耗时、计数、版本号（SET-007）。
 * 结构上就没有放正文、密钥、请求头、路径的字段：DiagEvent 只有这几项，code 只接受「点分小写英文 + 大写错误码」。
 * 环形缓冲 5000 条，落 JSON Lines；不自动上传，用户手动导出才生成文件。
 */
export interface DiagEvent { t: string; code: string; ms?: number; count?: number; v?: string }

export const DIAG_LIMIT = 5000;
/** 允许的事件码形如 import.inspect、run.end:budget、feedback.failed:SECRET_UNAVAILABLE */
const CODE = /^[a-z][a-z0-9_.]{0,47}(?::[A-Za-z0-9_]{1,40})?$/;
export const DIAG_FIELDS = ['t（时间）', 'code（事件或错误码）', 'ms（耗时）', 'count（计数）', 'v（版本号）'] as const;

let file: string | null = null;
let enabled = true;
let buffer: DiagEvent[] = [];
let sinceTrim = 0;

export function configureDiagnostics(options: { file: string | null; enabled: boolean }): void {
  file = options.file;
  enabled = options.enabled;
  buffer = [];
  if (!file || !existsSync(file)) return;
  try {
    buffer = readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-DIAG_LIMIT).flatMap((line) => {
      try { return [JSON.parse(line) as DiagEvent]; } catch { return []; }
    });
  } catch {
    buffer = [];
  }
}

export function setDiagnosticsEnabled(next: boolean): void {
  enabled = next;
}

export function diagnosticsEnabled(): boolean {
  return enabled;
}

const finite = (value: number | undefined): number | undefined => (value === undefined || !Number.isFinite(value) ? undefined : Math.round(value));

/** 记一条事件；code 不合规（可能混进了正文或路径）就丢弃，不尝试清洗 */
export function diag(code: string, extra: { ms?: number; count?: number; v?: string } = {}): void {
  if (!enabled || !CODE.test(code)) return;
  const event: DiagEvent = { t: new Date().toISOString(), code };
  const ms = finite(extra.ms);
  const count = finite(extra.count);
  if (ms !== undefined) event.ms = ms;
  if (count !== undefined) event.count = count;
  if (extra.v && /^[0-9A-Za-z.\-+]{1,32}$/.test(extra.v)) event.v = extra.v;
  buffer.push(event);
  if (buffer.length > DIAG_LIMIT) buffer = buffer.slice(-DIAG_LIMIT);
  if (!file) return;
  try {
    mkdirSync(dirname(file), { recursive: true });
    sinceTrim += 1;
    // 追加写；每 500 条按环形上限整体重写一次，文件不会无限长
    if (sinceTrim >= 500) {
      sinceTrim = 0;
      writeFileSync(file, `${buffer.map((item) => JSON.stringify(item)).join('\n')}\n`);
    } else {
      appendFileSync(file, `${JSON.stringify(event)}\n`);
    }
  } catch {
    // 诊断日志写不进去不影响任何功能
  }
}

/** 计时：结束时记一条带耗时的事件 */
export function timed<T>(code: string, task: () => T, count?: (result: T) => number): T {
  const started = performance.now();
  try {
    const result = task();
    diag(code, { ms: performance.now() - started, ...(count ? { count: count(result) } : {}) });
    return result;
  } catch (error) {
    const errorCode = (error as { code?: unknown }).code;
    diag(`${code}:${typeof errorCode === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(errorCode) ? errorCode : 'ERROR'}`, { ms: performance.now() - started });
    throw error;
  }
}

export function diagEvents(): DiagEvent[] {
  return [...buffer];
}

export function clearDiagnostics(): void {
  buffer = [];
  if (file) {
    try { writeFileSync(file, ''); } catch { /* 忽略 */ }
  }
}
