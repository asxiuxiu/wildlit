#!/usr/bin/env node
import { join } from 'node:path';
import { homedir } from 'node:os';
import { existsSync } from 'node:fs';
import {
  assertContiguous,
  assertCoverage,
  blockTextOf,
  chapterIdFor,
  locateQuote,
  splitChapter,
  type BlockText,
  type Chapter,
} from '@inkframe/core';
import { openStore, type Repos } from '@inkframe/db';

interface Options {
  bookId?: string;
  sample: number;
  dbPath?: string;
}

function defaultDataDir(): string {
  if (process.env.INKFRAME_DATA_DIR) return process.env.INKFRAME_DATA_DIR;
  if (process.platform === 'win32' && process.env.APPDATA) {
    return join(process.env.APPDATA, 'inkframe');
  }
  return join(homedir(), '.local', 'share', 'inkframe');
}

function parseArgs(argv: string[]): { command: string; options: Options } {
  const [command = 'help'] = argv;
  const options: Options = { sample: 200 };
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--book') {
      options.bookId = argv[++i];
    } else if (arg === '--sample') {
      options.sample = Number(argv[++i] ?? 200);
    } else if (arg === '--db') {
      options.dbPath = argv[++i];
    }
  }
  return { command, options };
}

function makeRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function loadBlockTexts(repos: Repos, bookId: string): BlockText[] {
  const text = repos.contents.getText(bookId);
  if (text === undefined) throw new Error('正文缺失');
  return repos.blocks.offsets(bookId).map((block) => ({
    id: block.id,
    kind: block.kind,
    text: blockTextOf(text, block),
  }));
}

function loadChapters(repos: Repos, bookId: string): Chapter[] {
  return repos.chapters.list(bookId).map((row) => ({
    id: chapterIdFor(bookId, row.ordinal),
    bookId,
    ordinal: row.ordinal,
    title: row.title,
    startBlock: row.startBlock,
    endBlock: row.endBlock,
    source: row.source,
    confidence: row.confidence,
    ...(row.volume ? { volume: row.volume } : {}),
  }));
}

function pickQuote(blocks: BlockText[], index: number, length: number): string | null {
  const block = blocks[index]!;
  if (block.text.length < length + 4) return null;
  const max = block.text.length - length;
  for (const start of [4, 20, 40, 80, 120, 200]) {
    if (start > max) continue;
    const quote = block.text.slice(start, start + length);
    if (quote.includes('\n') || quote.trim().length !== length) continue;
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

function verifyAnchors(repos: Repos, bookId: string, sampleSize: number): number {
  const blocks = loadBlockTexts(repos, bookId);
  if (!blocks.some((block) => block.kind === 'paragraph' && block.text.length >= 20)) {
    console.error('这本书没有可用的段落样本');
    return 1;
  }

  const random = makeRandom(20261208);
  const picked: Array<{ blockId: number; quote: string }> = [];
  for (let attempt = 0; attempt < sampleSize * 10 && picked.length < sampleSize; attempt += 1) {
    const index = Math.floor(random() * blocks.length);
    const block = blocks[index]!;
    if (block.kind !== 'paragraph') continue;
    const quote = pickQuote(blocks, index, 16);
    if (quote) picked.push({ blockId: block.id, quote });
  }

  let failures = 0;
  for (const item of picked) {
    const located = locateQuote(blocks, item.quote, item.blockId);
    if (located.status !== 'resolved' || located.blockStart !== item.blockId || located.quote !== item.quote) {
      failures += 1;
      if (failures <= 5) {
        console.error(
          `定位失败：block=${item.blockId} quote="${item.quote}" status=${located.status} by=${located.locatedBy}`,
        );
      }
    }
  }
  console.log(
    `锚点定位：${picked.length - failures}/${picked.length} 命中（${(((picked.length - failures) / picked.length) * 100).toFixed(1)}%）`,
  );

  // 随机重切后复验：重切只改章节区间，锚点按构造不受影响
  let chapters = loadChapters(repos, bookId);
  const blockIds = blocks.map((block) => block.id);
  let resliceFailures = 0;
  for (let round = 0; round < 3; round += 1) {
    const target = chapters[Math.floor(random() * chapters.length)]!;
    const span = target.endBlock - target.startBlock;
    if (span < 2) continue;
    const at = target.startBlock + 1 + Math.floor(random() * (span - 1));
    try {
      chapters = splitChapter(chapters, target.ordinal, at);
      assertContiguous(chapters);
      assertCoverage(chapters, blockIds);
    } catch (error) {
      resliceFailures += 1;
      console.error('重切校验失败：', (error as Error).message);
    }
  }

  let resliceAnchorFailures = 0;
  for (const item of picked.slice(0, 50)) {
    const located = locateQuote(blocks, item.quote, item.blockId);
    if (located.status !== 'resolved') resliceAnchorFailures += 1;
  }
  console.log(
    `重切后复验：区间校验 ${resliceFailures === 0 ? '通过' : '失败'}，锚点 ${50 - resliceAnchorFailures}/50 命中`,
  );

  return failures + resliceFailures + resliceAnchorFailures;
}

function printHelp(): void {
  console.log(`墨构 · 命令行工具

用法：
  inkframe anchors verify --book <bookId> [--sample 200] [--db <path>]

环境变量：
  INKFRAME_DATA_DIR  数据目录（默认：Windows 下 %APPDATA%\\inkframe）
`);
}

function main(): void {
  const { command, options } = parseArgs(process.argv.slice(2));
  if (command !== 'anchors') {
    printHelp();
    process.exitCode = command === 'help' ? 0 : 1;
    return;
  }

  const dbPath = options.dbPath ?? join(defaultDataDir(), 'inkframe.db');
  if (!existsSync(dbPath)) {
    console.error(`找不到数据库：${dbPath}`);
    console.error('先用桌面应用导入一本书，或通过 --db 指定数据库路径。');
    process.exitCode = 1;
    return;
  }

  const repos = openStore(dbPath);
  try {
    const books = repos.books.list();
    if (books.length === 0) {
      console.error('书库为空');
      process.exitCode = 1;
      return;
    }

    if (!options.bookId) {
      console.log('可用书籍：');
      for (const book of books) {
        console.log(`  ${book.id}  ${book.title}  ${book.chapterCount} 章`);
      }
      process.exitCode = 1;
      return;
    }

    const book = repos.books.get(options.bookId);
    if (!book) {
      console.error(`找不到书籍：${options.bookId}`);
      process.exitCode = 1;
      return;
    }

    console.log(`校验《${book.title}》· ${book.chapterCount} 章 · ${book.blockCount} 段`);
    const failures = verifyAnchors(repos, book.id, Math.max(1, options.sample));
    process.exitCode = failures === 0 ? 0 : 1;
  } finally {
    repos.db.close();
  }
}

main();
