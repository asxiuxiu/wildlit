import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  blockTextOf,
  locateQuote,
  type BlockText,
} from '../packages/core/src/index';
import { openStore } from '../packages/db/src/index';
import { InspectStore } from '../packages/server/src/inspectStore';
import {
  commitInspection,
  inspectFile,
  listChapters,
  readBlocks,
  searchBook,
} from '../packages/server/src/services/library';
import type { AppContext } from '../packages/server/src/context';
import type { CommitChapter } from '../packages/shared/src/index';

const REAL_BOOK = resolve(__dirname, '../corpus/《极道天魔》作者：滚开.txt');
const FIXTURE = resolve(__dirname, '../fixtures/synthetic/utf8-5ch.txt');
const target = existsSync(REAL_BOOK) ? REAL_BOOK : FIXTURE;

const dir = mkdtempSync(join(tmpdir(), 'inkframe-bench-'));
const repos = openStore(join(dir, 'inkframe.db'));
const ctx: AppContext = {
  repos,
  inspect: new InspectStore(),
  chapterChars: new Map(),
  dataDir: dir,
  token: 'bench',
  version: '0.1.0',
};

function ms(value: number): string {
  return `${value.toFixed(1)} ms`;
}

try {
  console.log(`墨构 阅读与导入基准 · ${target === REAL_BOOK ? '真实书《极道天魔》' : '合成夹具'}`);

  const inspectStart = performance.now();
  const parsed = inspectFile(ctx, { path: target });
  const inspectMs = performance.now() - inspectStart;

  const chapters: CommitChapter[] = parsed.chapters.map(
    ({ ordinal, title, startBlock, endBlock }) => ({ ordinal, title, startBlock, endBlock }),
  );
  const commitStart = performance.now();
  const committed = commitInspection(ctx, parsed.token, chapters);
  const commitMs = performance.now() - commitStart;

  const openStart = performance.now();
  const chapterList = listChapters(ctx, committed.bookId);
  const firstChapter = chapterList[0]!;
  readBlocks(ctx, committed.bookId, firstChapter.startBlock, firstChapter.endBlock);
  const openMs = performance.now() - openStart;

  const midChapter = chapterList[Math.min(199, chapterList.length - 1)]!;
  const switchStart = performance.now();
  readBlocks(ctx, committed.bookId, midChapter.startBlock, midChapter.endBlock);
  const switchMs = performance.now() - switchStart;

  searchBook(ctx, committed.bookId, '金手指', 20);
  const ftsStart = performance.now();
  const ftsHits = searchBook(ctx, committed.bookId, '金手指', 20);
  const ftsMs = performance.now() - ftsStart;

  const likeStart = performance.now();
  const likeHits = searchBook(ctx, committed.bookId, '血', 20);
  const likeMs = performance.now() - likeStart;

  const text = repos.contents.getText(committed.bookId)!;
  const blockTexts: BlockText[] = repos.blocks.offsets(committed.bookId).map((block) => ({
    id: block.id,
    kind: block.kind,
    text: blockTextOf(text, block),
  }));
  const anchorStart = performance.now();
  let resolved = 0;
  let sampled = 0;
  for (let i = 0; i < blockTexts.length && sampled < 200; i += 1) {
    const block = blockTexts[i]!;
    if (block.kind !== 'paragraph') continue;
    const quote = pickUniqueQuote(blockTexts, i, 16);
    if (!quote) continue;
    sampled += 1;
    const located = locateQuote(blockTexts, quote, block.id);
    if (located.status === 'resolved' && located.quote === quote) resolved += 1;
  }
  const anchorMs = performance.now() - anchorStart;

  console.log('');
  console.log('场景                          实测        预算');
  console.log(`解析（解码+分段+识别章节）    ${ms(inspectMs).padEnd(10)}  -`);
  console.log(`落库（含 FTS 索引）           ${ms(commitMs).padEnd(10)}  ≤ 8000 ms`);
  console.log(`打开书→首章数据               ${ms(openMs).padEnd(10)}  ≤ 300 ms`);
  console.log(`章间切换（数据）              ${ms(switchMs).padEnd(10)}  ≤ 80 ms`);
  console.log(`搜索 金手指（trigram）        ${ms(ftsMs).padEnd(10)}  ≤ 150 ms`);
  console.log(`搜索 血（LIKE 降级）          ${ms(likeMs).padEnd(10)}  ≤ 150 ms`);
  console.log(`锚点定位 ${resolved}/${sampled}             ${ms(anchorMs).padEnd(10)}  -`);
  console.log(`命中数：FTS ${ftsHits.length} 条，LIKE ${likeHits.length} 条`);
  console.log(`数据库体积：${(fileSize(join(dir, 'inkframe.db')) / 1024 / 1024).toFixed(1)} MB`);
} finally {
  ctx.inspect.dispose();
  repos.db.close();
  rmSync(dir, { recursive: true, force: true });
}

function fileSize(path: string): number {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('node:fs').statSync(path).size as number;
  } catch {
    return 0;
  }
}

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
