import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { BlockText, BookSummary, ChapterRow } from '@inkframe/shared';
import { bootstrap } from '../src/main';
import type { AppContext } from '../src/context';

const FIXTURE = resolve(__dirname, '../../../fixtures/synthetic/utf8-5ch.txt');
const FIXTURE_GB = resolve(__dirname, '../../../fixtures/synthetic/gb18030-5ch.txt');

interface Harness {
  base: string;
  ctx: AppContext;
  close: () => void;
  dir: string;
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function startHarness(): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), 'inkframe-api-'));
  const { server, ctx, close } = bootstrap(dir);
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', () => resolveListen()));
  const port = (server.address() as AddressInfo).port;
  const cleanup = () => {
    server.closeAllConnections();
    close();
    rmSync(dir, { recursive: true, force: true });
  };
  cleanups.push(cleanup);
  return { base: `http://127.0.0.1:${port}`, ctx, close, dir };
}

async function call<T>(
  harness: Harness,
  method: string,
  path: string,
  body?: unknown,
  token?: string,
): Promise<{ status: number; data: T }> {
  const response = await fetch(`${harness.base}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Inkframe-Token': token ?? harness.ctx.token,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const data = text ? (JSON.parse(text) as T) : (null as T);
  return { status: response.status, data };
}

async function inspectAndCommit(harness: Harness, file = FIXTURE) {
  const inspect = await call<{
    token: string;
    chapters: Array<{ ordinal: number; title: string; startBlock: number; endBlock: number }>;
    blocks: Array<{ id: number }>;
  }>(harness, 'POST', '/v1/books/inspect', { path: file });
  expect(inspect.status).toBe(200);
  const chapters = inspect.data.chapters.map(({ ordinal, title, startBlock, endBlock }) => ({
    ordinal,
    title,
    startBlock,
    endBlock,
  }));
  const commit = await call<{ bookId: string; chapterCount: number }>(
    harness,
    'POST',
    '/v1/books/commit',
    { token: inspect.data.token, chapters },
  );
  expect(commit.status).toBe(200);
  return { inspect: inspect.data, commit: commit.data };
}

describe('本地服务', () => {
  it('未带 token 返回 401，health 不需要 token', async () => {
    const harness = await startHarness();
    const health = await fetch(`${harness.base}/v1/health`);
    expect(health.status).toBe(200);
    expect((await health.json()) as { ok: boolean }).toMatchObject({ ok: true });

    const noToken = await fetch(`${harness.base}/v1/books`);
    expect(noToken.status).toBe(401);
    const badToken = await call(harness, 'GET', '/v1/books', undefined, 'nope');
    expect(badToken.status).toBe(401);
  });

  it('inspect 解析两种编码的书，不落库', async () => {
    const harness = await startHarness();
    const utf8 = await call<{ meta: { charset: string }; chapters: unknown[] }>(
      harness,
      'POST',
      '/v1/books/inspect',
      { path: FIXTURE },
    );
    expect(utf8.status).toBe(200);
    expect(utf8.data.meta.charset).toBe('utf-8');
    expect(utf8.data.chapters).toHaveLength(6);

    const gb = await call<{ meta: { charset: string }; chapters: unknown[] }>(
      harness,
      'POST',
      '/v1/books/inspect',
      { path: FIXTURE_GB },
    );
    expect(gb.status).toBe(200);
    expect(gb.data.meta.charset).toBe('gb18030');
    expect(gb.data.chapters).toHaveLength(6);

    const books = await call<BookSummary[]>(harness, 'GET', '/v1/books');
    expect(books.data).toHaveLength(0);
  });

  it('inspect 预览段落带正文', async () => {
    const harness = await startHarness();
    const inspect = await call<{ token: string; blocks: Array<{ id: number }> }>(
      harness,
      'POST',
      '/v1/books/inspect',
      { path: FIXTURE },
    );
    const from = inspect.data.blocks[0]!.id;
    const to = inspect.data.blocks[5]!.id;
    const preview = await call<{ blocks: BlockText[] }>(
      harness,
      'GET',
      `/v1/inspect/${inspect.data.token}/blocks?from=${from}&to=${to}`,
    );
    expect(preview.status).toBe(200);
    expect(preview.data.blocks).toHaveLength(6);
    expect(preview.data.blocks[0]!.text).toContain('墨色测试');
  });

  it('commit → 书库 / 章节 / 正文 / 位置 / 搜索 / 重切', async () => {
    const harness = await startHarness();
    const { inspect, commit } = await inspectAndCommit(harness);

    const books = await call<BookSummary[]>(harness, 'GET', '/v1/books');
    expect(books.data).toHaveLength(1);
    expect(books.data[0]!.chapterCount).toBe(6);
    expect(books.data[0]!.sourceMissing).toBe(false);

    const chapters = await call<ChapterRow[]>(
      harness,
      'GET',
      `/v1/books/${commit.bookId}/chapters`,
    );
    expect(chapters.data).toHaveLength(6);
    expect(chapters.data[0]!.title).toBe('第1章 夜行');
    expect(chapters.data[0]!.chars).toBeGreaterThan(500);

    const block = await call<BlockText[]>(
      harness,
      'GET',
      `/v1/books/${commit.bookId}/blocks?from=${chapters.data[0]!.startBlock}&to=${chapters.data[0]!.endBlock}`,
    );
    expect(block.data.length).toBeGreaterThan(10);
    expect(block.data.some((item) => item.text.includes('夜色'))).toBe(true);

    const position = await call<{ ok: boolean }>(
      harness,
      'PUT',
      `/v1/books/${commit.bookId}/read-position`,
      { chapterOrdinal: 2, blockId: chapters.data[1]!.startBlock, offsetInBlock: 0 },
    );
    expect(position.status).toBe(200);
    const saved = await call<{ chapterOrdinal: number } | null>(
      harness,
      'GET',
      `/v1/books/${commit.bookId}/read-position`,
    );
    expect(saved.data?.chapterOrdinal).toBe(2);

    const invalidPosition = await call(
      harness,
      'PUT',
      `/v1/books/${commit.bookId}/read-position`,
      { chapterOrdinal: 99, blockId: 1, offsetInBlock: 0 },
    );
    expect(invalidPosition.status).toBe(400);

    const search = await call<Array<{ blockId: number; excerpt: string }>>(
      harness,
      'GET',
      `/v1/books/${commit.bookId}/search?q=${encodeURIComponent('夜色')}`,
    );
    expect(search.data.length).toBeGreaterThan(0);
    expect(search.data[0]!.excerpt).toContain('〔夜色〕');

    const textBefore = harness.ctx.repos.contents.getText(commit.bookId);

    // 拆分第 1 章
    const splitAt = chapters.data[0]!.startBlock + 10;
    const splitChapters = chapters.data.map(({ ordinal, title, startBlock, endBlock }) => ({
      ordinal,
      title,
      startBlock,
      endBlock,
    }));
    splitChapters[0] = { ...splitChapters[0]!, endBlock: splitAt - 1 };
    splitChapters.splice(1, 0, {
      ordinal: 0,
      title: `${chapters.data[0]!.title}（续）`,
      startBlock: splitAt,
      endBlock: chapters.data[0]!.endBlock,
    });
    const reslice = await call<{ ok: boolean; chapterCount: number }>(
      harness,
      'POST',
      `/v1/books/${commit.bookId}/reslice`,
      { chapters: splitChapters.map((item, index) => ({ ...item, ordinal: index + 1 })), reason: 'split' },
    );
    expect(reslice.status).toBe(200);
    expect(reslice.data.chapterCount).toBe(7);

    const after = await call<ChapterRow[]>(harness, 'GET', `/v1/books/${commit.bookId}/chapters`);
    expect(after.data).toHaveLength(7);
    expect(after.data[1]!.title).toContain('（续）');

    // 再合并回去
    const merged = after.data.map(({ ordinal, title, startBlock, endBlock }) => ({
      ordinal,
      title,
      startBlock,
      endBlock,
    }));
    merged[0] = { ...merged[0]!, endBlock: merged[1]!.endBlock };
    merged.splice(1, 1);
    const mergeResult = await call<{ chapterCount: number }>(
      harness,
      'POST',
      `/v1/books/${commit.bookId}/reslice`,
      { chapters: merged.map((item, index) => ({ ...item, ordinal: index + 1 })), reason: 'merge' },
    );
    expect(mergeResult.data.chapterCount).toBe(6);
    expect(harness.ctx.repos.contents.getText(commit.bookId)).toBe(textBefore);

    const notice = inspect.token;
    expect(notice).toBeTruthy();
  });

  it('区间不连续时拒绝写入（409），库中不留数据', async () => {
    const harness = await startHarness();
    const inspect = await call<{
      token: string;
      chapters: Array<{ ordinal: number; title: string; startBlock: number; endBlock: number }>;
    }>(harness, 'POST', '/v1/books/inspect', { path: FIXTURE });
    const chapters = inspect.data.chapters.map(({ ordinal, title, startBlock, endBlock }) => ({
      ordinal,
      title,
      startBlock,
      endBlock,
    }));
    chapters[0] = { ...chapters[0]!, endBlock: chapters[0]!.endBlock - 5 };
    const commit = await call(harness, 'POST', '/v1/books/commit', {
      token: inspect.data.token,
      chapters,
    });
    expect(commit.status).toBe(409);
    const books = await call<BookSummary[]>(harness, 'GET', '/v1/books');
    expect(books.data).toHaveLength(0);
  });

  it('commit 中途抛错时整体回滚', async () => {
    const harness = await startHarness();
    const inspect = await call<{
      token: string;
      chapters: Array<{ ordinal: number; title: string; startBlock: number; endBlock: number }>;
    }>(harness, 'POST', '/v1/books/inspect', { path: FIXTURE });

    const original = harness.ctx.repos.chapters.insertMany.bind(harness.ctx.repos.chapters);
    harness.ctx.repos.chapters.insertMany = () => {
      throw new Error('磁盘已满');
    };
    const commit = await call(harness, 'POST', '/v1/books/commit', {
      token: inspect.data.token,
      chapters: inspect.data.chapters.map(({ ordinal, title, startBlock, endBlock }) => ({
        ordinal,
        title,
        startBlock,
        endBlock,
      })),
    });
    harness.ctx.repos.chapters.insertMany = original;

    expect(commit.status).toBe(500);
    const books = await call<BookSummary[]>(harness, 'GET', '/v1/books');
    expect(books.data).toHaveLength(0);
    const count = harness.ctx.repos.db
      .prepare('SELECT COUNT(*) AS n FROM block')
      .get() as { n: number };
    expect(count.n).toBe(0);
  });

  it('设置读写与主题持久化', async () => {
    const harness = await startHarness();
    const defaults = await call<{ theme: string; typography: { fontSize: number } }>(
      harness,
      'GET',
      '/v1/settings',
    );
    expect(defaults.data.theme).toBe('dark');
    expect(defaults.data.typography.fontSize).toBe(18);

    const updated = await call<{ theme: string; typography: { fontSize: number } }>(
      harness,
      'PUT',
      '/v1/settings',
      { theme: 'light', typography: { fontSize: 20 } },
    );
    expect(updated.data.theme).toBe('light');
    expect(updated.data.typography.fontSize).toBe(20);

    const reread = await call<{ theme: string; typography: { fontSize: number } }>(
      harness,
      'GET',
      '/v1/settings',
    );
    expect(reread.data.theme).toBe('light');
    expect(reread.data.typography.fontSize).toBe(20);
  });

  it('删除书后书库为空', async () => {
    const harness = await startHarness();
    const { commit } = await inspectAndCommit(harness);
    const removed = await call(harness, 'DELETE', `/v1/books/${commit.bookId}`);
    expect(removed.status).toBe(200);
    expect((await call<BookSummary[]>(harness, 'GET', '/v1/books')).data).toHaveLength(0);
    const missing = await call(harness, 'GET', `/v1/books/${commit.bookId}/chapters`);
    expect(missing.status).toBe(404);
  });
});
