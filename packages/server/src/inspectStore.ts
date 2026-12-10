import type { BlockDraft, ChapterDraft } from '@inkframe/core';

export interface InspectSession {
  token: string;
  path: string;
  title: string;
  charset: string;
  sha256: string;
  byteSize: number;
  replacementCount: number;
  text: string;
  blocks: BlockDraft[];
  chapters: ChapterDraft[];
  createdAt: number;
  lastUsedAt: number;
}

const TTL_MS = 30 * 60 * 1000;

/**
 * 解析结果只在内存里，30 分钟过期；不写库（DEC-001 预览与提交分离）。
 */
export class InspectStore {
  private readonly sessions = new Map<string, InspectSession>();
  private readonly timer: NodeJS.Timeout;

  constructor(private readonly ttlMs = TTL_MS) {
    this.timer = setInterval(() => this.sweep(), 60 * 1000);
    this.timer.unref();
  }

  create(session: Omit<InspectSession, 'createdAt' | 'lastUsedAt'>): InspectSession {
    const now = Date.now();
    const full: InspectSession = { ...session, createdAt: now, lastUsedAt: now };
    this.sessions.set(full.token, full);
    return full;
  }

  get(token: string): InspectSession | undefined {
    const session = this.sessions.get(token);
    if (!session) return undefined;
    if (Date.now() - session.lastUsedAt > this.ttlMs) {
      this.sessions.delete(token);
      return undefined;
    }
    session.lastUsedAt = Date.now();
    return session;
  }

  delete(token: string): void {
    this.sessions.delete(token);
  }

  sweep(): void {
    const now = Date.now();
    for (const [token, session] of this.sessions) {
      if (now - session.lastUsedAt > this.ttlMs) this.sessions.delete(token);
    }
  }

  size(): number {
    return this.sessions.size;
  }

  /** 缓存清理：丢掉所有未确认的解析结果，过期计时照常 */
  clear(): void {
    this.sessions.clear();
  }

  dispose(): void {
    clearInterval(this.timer);
    this.sessions.clear();
  }
}
