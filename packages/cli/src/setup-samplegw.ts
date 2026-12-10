#!/usr/bin/env node
import { join } from 'node:path';
import { homedir } from 'node:os';
import { openStore } from '@inkframe/db';
import { inspectFile, commitInspection } from '@inkframe/server/services/library';
import { InspectStore } from '@inkframe/server/inspectStore';
import { randomUUID } from 'node:crypto';

function defaultDataDir() {
  if (process.env.INKFRAME_DATA_DIR) return process.env.INKFRAME_DATA_DIR;
  if (process.platform === 'win32' && process.env.APPDATA) {
    return join(process.env.APPDATA, 'inkframe');
  }
  return join(homedir(), '.local', 'share', 'inkframe');
}

const dbPath = join(defaultDataDir(), 'inkframe.db');
const repos = openStore(dbPath);
const inspect = new InspectStore();
const ctx = { repos, inspect, chapterChars: new Map(), dataDir: defaultDataDir(), backupDir: '', exportDir: '', restoreDir: '', token: '', version: '' };

// 1. 导入书籍
const corpusPath = join(process.cwd(), 'corpus', '《极道天魔》作者：滚开.txt');
console.log('导入书籍:', corpusPath);

const inspectResult = inspectFile(ctx, {
  path: corpusPath,
  charset: 'auto',
  mergeSoftWraps: true,
});

console.log('识别到', inspectResult.chapters.length, '章');

const result = commitInspection(ctx, inspectResult.token, inspectResult.chapters.map((c, i) => ({
  ordinal: i + 1,
  title: c.title,
  startBlock: c.startBlock,
  endBlock: c.endBlock,
})));

console.log('书籍已导入:', result.bookId);

// 2. 创建 samplegw source
const sourceId = randomUUID();
repos.sources.insert({
  id: sourceId,
  name: 'SampleGW',
  protocol: 'openai-chat',
  baseUrl: 'https://gateway.example.com/v1',
  models: [{ id: 'deepseek-v4.1-flash', displayName: 'DeepSeek v4.1 Flash', contextWindow: 128000 }],
});

console.log('模型来源已创建:', sourceId);

// 3. 初始化内置镜头
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { LensSpecSchema } from '@inkframe/core';

const BUILTINS_DIR = resolve(process.cwd(), 'packages/core/src/lens/builtins');
const golden3Path = join(BUILTINS_DIR, 'golden3.json');
const golden3Raw = readFileSync(golden3Path, 'utf8');
const golden3Spec = LensSpecSchema.parse(JSON.parse(golden3Raw));

const existingLens = repos.lens.getByKey(golden3Spec.key, golden3Spec.version);
if (!existingLens) {
  repos.lens.insert({
    key: golden3Spec.key,
    version: golden3Spec.version,
    name: golden3Spec.name,
    spec: JSON.stringify(golden3Spec),
    builtin: true,
  });
  console.log('内置镜头已初始化:', golden3Spec.name);
} else {
  console.log('镜头已存在:', existingLens.name);
}

console.log('\n请设置环境变量 INKFRAME_API_KEY 为 samplegw 的 API key');
console.log('然后运行:');
console.log(`  node packages/cli/dist/main.js run --book ${result.bookId} --lens golden3 --lens-version 1 --from 1 --to 3 --source ${sourceId} --model deepseek-v4.1-flash`);

repos.db.close();
