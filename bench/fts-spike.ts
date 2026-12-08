import { readFileSync, rmSync, statSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildBlocks, decodeText, blockTextOf } from '../packages/core/src/index';
import { openSqlite } from '../packages/db/src/index';

const REAL_BOOK = resolve(__dirname, '../corpus/《极道天魔》作者：滚开.txt');
const decoded = decodeText(readFileSync(REAL_BOOK));
const built = buildBlocks(decoded.text);
const texts = built.blocks.map((block) => blockTextOf(built.text, block));

const QUERIES = ['血', '气血', '金手指', '爽点'];

interface Result {
  tokenizer: string;
  buildMs: number;
  bytes: number;
  recall: Array<{ query: string; hits: number; ms: number }>;
}

function measureTokenizer(tokenizer: string): Result {
  const dir = mkdtempSync(join(tmpdir(), 'inkframe-fts-'));
  const file = join(dir, 'fts.db');
  const db = openSqlite(file);
  db.exec(`CREATE VIRTUAL TABLE f USING fts5(text, content = '', tokenize = '${tokenizer}')`);

  const insert = db.prepare('INSERT INTO f(rowid, text) VALUES (?, ?)');
  const buildStart = performance.now();
  db.transaction(() => {
    for (let i = 0; i < texts.length; i += 1) insert.run(i + 1, texts[i]!);
  })();
  const buildMs = performance.now() - buildStart;

  db.pragma('wal_checkpoint(TRUNCATE)');
  const bytes = statSync(file).size;

  const recall = QUERIES.map((query) => {
    const phrase = `"${query}"`;
    let hits = 0;
    let ms = 0;
    try {
      // 预热一次
      db.prepare('SELECT rowid FROM f WHERE f MATCH ? LIMIT 20').all(phrase);
      const start = performance.now();
      const rows = db.prepare('SELECT rowid FROM f WHERE f MATCH ? LIMIT 20').all(phrase);
      ms = performance.now() - start;
      hits = rows.length;
    } catch {
      hits = -1;
    }
    return { query, hits, ms };
  });

  db.close();
  rmSync(dir, { recursive: true, force: true });
  return { tokenizer, buildMs, bytes, recall };
}

const trigram = measureTokenizer('trigram');
const unicode = measureTokenizer('unicode61');

console.log('FTS5 分词方案对比（真实书全文）');
console.log(
  `正文块：${texts.length} 段，${(built.text.length / 10000).toFixed(1)} 万字\n`,
);
for (const result of [trigram, unicode]) {
  console.log(
    `${result.tokenizer.padEnd(10)} 建索引 ${result.buildMs.toFixed(0)} ms` +
      `  体积 ${(result.bytes / 1024 / 1024).toFixed(1)} MB`,
  );
  for (const item of result.recall) {
    console.log(
      `  ${item.query.padEnd(4)} 命中 ${String(item.hits).padStart(3)} 条  ${item.ms.toFixed(1)} ms`,
    );
  }
  console.log('');
}

console.log('结论：unicode61 把连续汉字当单 token，2–3 字子串查询召回为 0；trigram 原生支持子串。');
console.log('2 字查询 trigram 也要求 ≥3 字，因此仓储层对 <3 字降级为 LIKE 扫描。');
