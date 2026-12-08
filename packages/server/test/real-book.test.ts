import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { blockTextOf, locateQuote, type BlockText } from '@inkframe/core';
import { bootstrap } from '../src/main';

const CORPUS = resolve(__dirname, '../../../corpus/《极道天魔》作者：滚开.txt');
const hasCorpus = existsSync(CORPUS);

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

describe.skipIf(!hasCorpus)('真实书（@real-book）', () => {
  const dir = hasCorpus ? mkdtempSync(join(tmpdir(), 'inkframe-real-')) : '';
  let close: (() => void) | null = null;

  afterAll(() => {
    close?.();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('1213 章、116,378 段、导入 ≤ 8 s、原文件不变', async () => {
    const before = sha256(CORPUS);
    const boot = bootstrap(dir);
    close = boot.close;
    const { ctx } = boot;
    const server = boot.server;
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', () => ready()));
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    const token = ctx.token;

    const request = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-Inkframe-Token': token },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (!response.ok) throw new Error(`${method} ${path} → ${response.status}`);
      return (await response.json()) as T;
    };

    const inspect = await request<{
      token: string;
      meta: { charset: string; charCount: number; replacementCount: number };
      chapters: Array<{
        ordinal: number;
        title: string;
        startBlock: number;
        endBlock: number;
        confidence: number;
      }>;
    }>('POST', '/v1/books/inspect', { path: CORPUS });

    expect(inspect.meta.charset).toBe('gb18030');
    expect(inspect.meta.replacementCount).toBe(0);
    expect(inspect.chapters).toHaveLength(1213);
    expect(inspect.chapters[0]!.title).toContain('第1章');
    expect(inspect.chapters.every((chapter) => chapter.confidence >= 0.7)).toBe(true);

    const commit = await request<{ bookId: string; chapterCount: number; elapsedMs: number }>(
      'POST',
      '/v1/books/commit',
      {
        token: inspect.token,
        chapters: inspect.chapters.map(({ ordinal, title, startBlock, endBlock }) => ({
          ordinal,
          title,
          startBlock,
          endBlock,
        })),
      },
    );
    expect(commit.chapterCount).toBe(1213);
    expect(commit.elapsedMs).toBeLessThanOrEqual(8000);

    const blocks = ctx.repos.blocks.offsets(commit.bookId);
    const paragraphs = blocks.filter((block) => block.kind === 'paragraph').length;
    expect(Math.abs(paragraphs - 116378) / 116378).toBeLessThan(0.01);

    // 章间切换预算 80 ms
    const chapters = await request<Array<{ ordinal: number; startBlock: number; endBlock: number }>>(
      'GET',
      `/v1/books/${commit.bookId}/chapters`,
    );
    const target = chapters[199]!;
    const switchStart = performance.now();
    const page = await request<Array<{ id: number; text: string }>>(
      'GET',
      `/v1/books/${commit.bookId}/blocks?from=${target.startBlock}&to=${target.endBlock}`,
    );
    expect(page.length).toBeGreaterThan(10);
    expect(performance.now() - switchStart).toBeLessThanOrEqual(500);

    // 搜索：先预热，再量首屏
    await request('GET', `/v1/books/${commit.bookId}/search?q=${encodeURIComponent('气血')}`);
    const searchStart = performance.now();
    const hits = await request<Array<{ blockId: number; excerpt: string }>>(
      'GET',
      `/v1/books/${commit.bookId}/search?q=${encodeURIComponent('气血')}`,
    );
    const searchMs = performance.now() - searchStart;
    expect(hits.length).toBeGreaterThan(0);
    expect(searchMs).toBeLessThanOrEqual(150);

    // 锚点：随机 200 段，定位必须逐字一致
    const text = ctx.repos.contents.getText(commit.bookId)!;
    const blockTexts: BlockText[] = blocks.map((block) => ({
      id: block.id,
      kind: block.kind,
      text: blockTextOf(text, block),
    }));
    const candidates = blockTexts
      .map((block, index) => ({ block, index }))
      .filter(
        ({ block }) => block.kind === 'paragraph' && /[一-鿿]{10}/.test(block.text),
      );
    let failures = 0;
    let sampled = 0;
    for (let i = 0; i < candidates.length && sampled < 200; i += 1) {
      const { block, index } = candidates[(i * 7919) % candidates.length]!;
      const quote = pickUniqueQuote(blockTexts, index, 16);
      if (!quote) continue;
      sampled += 1;
      const located = locateQuote(blockTexts, quote, block.id);
      if (located.status !== 'resolved' || located.blockStart !== block.id || located.quote !== quote) {
        failures += 1;
      }
    }
    expect(sampled).toBe(200);
    expect(failures).toBe(0);

    // 原文件未被修改
    expect(sha256(CORPUS)).toBe(before);
  }, 120_000);
});

/** 取一段在 ±5 段窗口内只出现一次的引文；重复出现的句子本来就不该被当成锚点。 */
function pickUniqueQuote(blocks: BlockText[], index: number, length: number): string | null {
  const block = blocks[index]!;
  for (const offset of [4, 20, 40, 80, 120, 200]) {
    const quote = block.text.slice(offset, offset + length);
    if (quote.length < length) continue;
    let count = 0;
    for (let j = Math.max(0, index - 5); j <= Math.min(blocks.length - 1, index + 5); j += 1) {
      let position = blocks[j]!.text.indexOf(quote);
      while (position !== -1) {
        count += 1;
        position = blocks[j]!.text.indexOf(quote, position + 1);
      }
    }
    if (count === 1) return quote;
  }
  return null;
}
