import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildBlocks, detectChapters, chapterIdFor, type Chapter } from '@inkframe/core';
import { openStore, type Repos } from '../src';

const dirs: string[] = [];
const stores: Repos[] = [];

function store(): Repos {
  const dir = mkdtempSync(join(tmpdir(), 'inkframe-db-'));
  dirs.push(dir);
  const repos = openStore(join(dir, 'inkframe.db'));
  stores.push(repos);
  return repos;
}

afterEach(() => {
  for (const repos of stores.splice(0)) repos.db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function importBook(repos: Repos, id: string, title: string, raw: string) {
  const built = buildBlocks(raw);
  const detected = detectChapters(built.blocks, built.text);
  repos.books.insert({
    id,
    title,
    sourcePath: null,
    sourceSha256: 'sha',
    charset: 'utf-8',
    charCount: built.text.length,
    importedAt: new Date().toISOString(),
  });
  repos.contents.insert(id, built.text);
  const baseId = repos.blocks.insertMany(id, built.blocks, built.text);
  const chapters: Chapter[] = detected.chapters.map((chapter) => ({
    id: chapterIdFor(id, chapter.ordinal),
    bookId: id,
    ordinal: chapter.ordinal,
    title: chapter.title,
    startBlock: baseId + chapter.startBlock - 1,
    endBlock: baseId + chapter.endBlock - 1,
    source: 'detected',
    confidence: chapter.confidence,
  }));
  repos.chapters.insertMany(chapters);
  return { built, chapters, baseId };
}

const sample = ['第1章 一', '', '　　血河流过骨笼。', '', '第2章 二', '', '　　金手指在夜里发亮。'].join(
  '\n',
);

describe('store', () => {
  it('导入后章节区间铺满 block，block id 整库连续', () => {
    const repos = store();
    const first = importBook(repos, 'b1', '第一本', sample);
    const second = importBook(repos, 'b2', '第二本', sample);
    expect(second.baseId).toBeGreaterThan(first.baseId + first.built.blocks.length - 1);
    const blockIds = repos.blocks.ids('b1');
    expect(blockIds.length).toBe(first.built.blocks.length);
    expect(repos.chapters.list('b1')).toHaveLength(2);
    expect(repos.books.list()).toHaveLength(2);
  });

  it('content 不可 UPDATE', () => {
    const repos = store();
    importBook(repos, 'b1', '测试', sample);
    expect(() =>
      repos.db.prepare('UPDATE content SET text = ? WHERE book_id = ?').run('改过', 'b1'),
    ).toThrow(/content is immutable/);
  });

  it('删除书级联清掉正文、block、章节与阅读位置', () => {
    const repos = store();
    importBook(repos, 'b1', '测试', sample);
    repos.positions.put('b1', { chapterOrdinal: 1, blockId: 1, offsetInBlock: 0 }, 'now');
    repos.books.remove('b1');
    expect(repos.contents.getText('b1')).toBeUndefined();
    expect(repos.blocks.count('b1')).toBe(0);
    expect(repos.chapters.count('b1')).toBe(0);
    expect(repos.positions.get('b1')).toBeUndefined();
  });

  it('搜索：3 字走 FTS，2 字走 LIKE，结果带高亮标记', () => {
    const repos = store();
    importBook(repos, 'b1', '测试', sample);
    const fts = repos.search.search('b1', '血河流过', 10);
    expect(fts.length).toBeGreaterThan(0);
    expect(fts[0]!.excerpt).toContain('〔血河流过〕');
    expect(fts[0]!.chapterOrdinal).toBe(1);

    const like = repos.search.search('b1', '血河', 10);
    expect(like.length).toBeGreaterThan(0);
    expect(like[0]!.excerpt).toContain('〔血河〕');

    expect(repos.search.search('b1', '不存在的词', 10)).toHaveLength(0);
  });

  it('阅读位置 upsert', () => {
    const repos = store();
    importBook(repos, 'b1', '测试', sample);
    repos.positions.put('b1', { chapterOrdinal: 1, blockId: 1, offsetInBlock: 0 }, 't1');
    repos.positions.put('b1', { chapterOrdinal: 2, blockId: 5, offsetInBlock: 2 }, 't2');
    expect(repos.positions.get('b1')).toMatchObject({
      chapterOrdinal: 2,
      blockId: 5,
      updatedAt: 't2',
    });
  });

  it('设置读写', () => {
    const repos = store();
    repos.settings.putMany({ ui: '{"theme":"light"}' });
    expect(repos.settings.getAll().ui).toBe('{"theme":"light"}');
  });
});
