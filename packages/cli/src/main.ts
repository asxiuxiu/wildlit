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
import { runHarness } from '@inkframe/server/agent/harness/run';
import { readDevKeys } from '@inkframe/server/presets';
import { LensSpecSchema } from '@inkframe/core';
import type { RunEvent, ModelRef } from '@inkframe/shared';
import { RUN_BUDGETS } from '@inkframe/shared';

interface Options {
  bookId?: string;
  sample: number;
  dbPath?: string;
  lensKey?: string;
  lensVersion?: number;
  chapterFrom?: number;
  chapterTo?: number;
  sourceId?: string;
  modelId?: string;
  apiKey?: string;
  depth?: string;
}

function defaultDataDir(): string {
  if (process.env.INKFRAME_DATA_DIR) return process.env.INKFRAME_DATA_DIR;
  if (process.platform === 'win32' && process.env.APPDATA) {
    return join(process.env.APPDATA, 'inkframe');
  }
  return join(homedir(), '.local', 'share', 'inkframe');
}

function parseArgs(argv: string[]): { command: string; subcommand?: string; options: Options } {
  const [command = 'help', subcommand] = argv;
  const options: Options = { sample: 200 };
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--book') {
      options.bookId = argv[++i];
    } else if (arg === '--sample') {
      options.sample = Number(argv[++i] ?? 200);
    } else if (arg === '--db') {
      options.dbPath = argv[++i];
    } else if (arg === '--lens') {
      options.lensKey = argv[++i];
    } else if (arg === '--lens-version') {
      options.lensVersion = Number(argv[++i]);
    } else if (arg === '--from') {
      options.chapterFrom = Number(argv[++i]);
    } else if (arg === '--to') {
      options.chapterTo = Number(argv[++i]);
    } else if (arg === '--source') {
      options.sourceId = argv[++i];
    } else if (arg === '--model') {
      options.modelId = argv[++i];
    } else if (arg === '--api-key') {
      options.apiKey = argv[++i];
    } else if (arg === '--depth') {
      options.depth = argv[++i];
    }
  }
  return { command, subcommand, options };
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

function formatEvent(event: RunEvent): string {
  const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  switch (event.t) {
    case 'run.start':
      return `[${time}] 运行开始 · 范围 第${event.scope.chapterFrom}–${event.scope.chapterTo} 章 · ${event.depth === 'deep' ? '深入' : '快速'} · 模型 ${event.model.modelId}`;
    case 'step.start':
      return `[${time}] 步骤 ${event.step}`;
    case 'assistant':
      return `[${time}] 说明: ${event.delta.slice(0, 80)}${event.delta.length > 80 ? '…' : ''}`;
    case 'tool.start':
      return `[${time}] 调用 ${event.tool}`;
    case 'tool.end': {
      const status = event.ok ? '✓' : '✗';
      const summary = event.summary.slice(0, 60);
      return `[${time}] ${status} ${summary} (${event.durationMs}ms)`;
    }
    case 'scope.request':
      return `[${time}] 请求扩大范围: 第${event.chapters.join('、')} 章 · ${event.reason}`;
    case 'budget':
      return `[${time}] 预算: 步数 ${event.used.steps} · 字符 ${event.used.chars} · token ${event.used.tokensIn}+${event.used.tokensOut}`;
    case 'run.end': {
      const status = event.status === 'done' ? '完成' : event.status === 'cancelled' ? '已取消' : '失败';
      const reason = event.stopReason ? ` · ${event.stopReason}` : '';
      const error = event.error ? ` · ${event.error.code}: ${event.error.message}` : '';
      return `[${time}] 运行${status}${reason}${error} · token ${event.usage.tokensIn}+${event.usage.tokensOut}`;
    }
    default:
      return `[${time}] ${JSON.stringify(event)}`;
  }
}

async function runAnalysis(repos: Repos, options: Options): Promise<number> {
  if (!options.bookId || !options.lensKey || !options.lensVersion || !options.chapterFrom || !options.chapterTo) {
    console.error('缺少必需参数：--book, --lens, --lens-version, --from, --to');
    return 1;
  }
  if (!options.sourceId || !options.modelId) {
    options.sourceId = options.sourceId ?? process.env.INKFRAME_SOURCE_ID;
    options.modelId = options.modelId ?? process.env.INKFRAME_MODEL_ID;
  }
  if (!options.sourceId || !options.modelId) {
    console.error('缺少必需参数：--source, --model');
    console.error('请指定模型来源和模型 ID，或通过环境变量 INKFRAME_SOURCE_ID / INKFRAME_MODEL_ID 设置');
    return 1;
  }

  const source = repos.sources.get(options.sourceId);
  if (!source) {
    console.error(`找不到模型来源：${options.sourceId}`);
    return 1;
  }

  const apiKey = options.apiKey ?? process.env.INKFRAME_API_KEY ?? readDevKeys(defaultDataDir())[source.name.toLowerCase()];
  if (!apiKey) {
    console.error('缺少 API 密钥：请通过 --api-key 参数、环境变量 INKFRAME_API_KEY 或 dev-keys.json 提供');
    return 1;
  }

  const book = repos.books.get(options.bookId);
  if (!book) {
    console.error(`找不到书籍：${options.bookId}`);
    return 1;
  }

  const lens = repos.lens.getByKey(options.lensKey, options.lensVersion);
  if (!lens) {
    console.error(`找不到镜头：${options.lensKey} v${options.lensVersion}`);
    return 1;
  }

  const depth = options.depth ?? 'quick';
  if (depth !== 'quick' && depth !== 'deep') {
    console.error('--depth 只能是 quick 或 deep');
    return 1;
  }

  const model: ModelRef = { sourceId: options.sourceId, modelId: options.modelId };
  const scope = { bookId: options.bookId, chapterFrom: options.chapterFrom, chapterTo: options.chapterTo };

  console.log(`开始分析《${book.title}》第 ${options.chapterFrom}–${options.chapterTo} 章`);
  console.log(`镜头：${lens.name} v${lens.version}`);
  console.log(`模型：${source.name} · ${options.modelId}`);
  console.log('---');

  const run = repos.runs.insert({
    bookId: options.bookId,
    lensId: lens.id,
    lensVersion: lens.version,
    scope: JSON.stringify(scope),
    modelRef: JSON.stringify(model),
    depth,
  });
  const runId = run.id;

  let concluded = false;
  let failed = false;

  try {
    await runHarness({
      repos,
      runId,
      bookId: options.bookId,
      bookTitle: book.title,
      lens: LensSpecSchema.parse(JSON.parse(lens.spec)),
      scope,
      model,
      depth,
      budget: RUN_BUDGETS[depth],
      provider: {
        baseUrl: source.baseUrl,
        apiKey,
        protocol: source.protocol,
      },
      onEvent: (event) => {
        console.log(formatEvent(event));
        if (event.t === 'run.end') {
          concluded = event.status === 'done';
          failed = event.status === 'failed';
        }
      },
      onScopeExpandRequest: async (chapters, reason) => {
        console.log(`\n[需要确认] Agent 请求读取第 ${chapters.join('、')} 章`);
        console.log(`原因：${reason}`);
        console.log('CLI 模式自动拒绝扩大范围（如需交互确认请使用桌面应用）\n');
        return false;
      },
    });
  } catch (error) {
    console.error('运行异常：', error);
    return 1;
  }

  console.log('---');
  const nodes = repos.nodes.listByRun(runId);
  const edges = repos.edges.listByRun(runId);
  console.log(`结果：${nodes.length} 个节点 · ${edges.length} 条关系`);

  if (failed) return 1;
  if (!concluded) {
    console.log('运行未正常结束');
    return 1;
  }
  return 0;
}

function printHelp(): void {
  console.log(`墨构 · 命令行工具

用法：
  inkframe anchors verify --book <bookId> [--sample 200] [--db <path>]
  inkframe run --book <bookId> --lens <key> --lens-version <n> --from <n> --to <n> \\
    --source <sourceId> --model <modelId> [--depth quick|deep] [--api-key <key>] [--db <path>]

环境变量：
  INKFRAME_DATA_DIR   数据目录（默认：Windows 下 %APPDATA%\\inkframe）
  INKFRAME_API_KEY    模型 API 密钥（也可通过 --api-key 传入）
  INKFRAME_SOURCE_ID  默认模型来源 ID
  INKFRAME_MODEL_ID   默认模型 ID

示例：
  inkframe run --book bk_xxx --lens golden3 --lens-version 1 --from 1 --to 3 \\
    --source src_xxx --model gpt-4o --api-key sk-xxx
`);
}

async function main(): Promise<void> {
  const { command, subcommand, options } = parseArgs(process.argv.slice(2));

  if (command === 'help') {
    printHelp();
    process.exitCode = 0;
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
    if (command === 'anchors' && subcommand === 'verify') {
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
      return;
    }

    if (command === 'run') {
      const exitCode = await runAnalysis(repos, options);
      process.exitCode = exitCode;
      return;
    }

    printHelp();
    process.exitCode = 1;
  } finally {
    repos.db.close();
  }
}

main().catch((error) => {
  console.error('执行失败：', error);
  process.exitCode = 1;
});
