import { randomUUID } from 'node:crypto';
import { scrubTopic } from '@inkframe/core';
import { startTurn, sourceNow, changeTopic } from '../src/services/topics';
import { localMemory, recallCount, saveLocalMemory } from '../src/services/topicRecall';
import { buildExport, importExport, renderMarkdown, writeExport } from '../src/workspace/exporter';
import { createBackup, restoreBackup } from '../src/workspace/backup';
import { createRepos, openSqlite } from '@inkframe/db';
import { seedHistory } from './legacyWorkspace';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { SyncBook, SyncDevice, SyncLogEntry, SyncSelectRepoResponse, SyncStatus } from '@inkframe/shared';
import { bootstrap, workspaceDirs } from '../src/main';
import { commitInspection, inspectFile } from '../src/services/library';
import { locateInBook } from '../src/services/nodeEdit';
import { createTransport } from '../src/sync/transport';
import { SECRET_DEK, type SyncSecrets } from '../src/sync/service';
import { FakeGitHub } from './fakeGitHub';

const FIXTURE = resolve(__dirname, '../../../fixtures/synthetic/utf8-5ch.txt');
const FAST_SCRYPT = { N: 2 ** 10, r: 8, p: 1 };
const TOKEN = 'ghp_test_token_0000000000000000000000';
const REPO = 'alice/inkframe-sync';
const PASS = 'correct horse battery';
const NODE_TITLE = '被数到的会是谁';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

function memorySecrets(): SyncSecrets & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, get: async (id) => map.get(id) ?? null, set: async (id, value) => { map.set(id, value); }, delete: async (id) => { map.delete(id); } };
}

async function world() {
  const gh = new FakeGitHub();
  await gh.start();
  gh.addUser(TOKEN, 'alice');
  const root = mkdtempSync(join(tmpdir(), 'inkframe-sync-'));
  cleanups.push(async () => { await gh.stop(); rmSync(root, { recursive: true, force: true }); });
  return { gh, root };
}

async function device(env: { gh: FakeGitHub; root: string }, name: string) {
  const secrets = memorySecrets();
  const dataDir = join(env.root, name);
  const boot = bootstrap(dataDir, { sync: { secrets, github: { apiBase: env.gh.base, webBase: env.gh.base, clientId: 'Iv1.test', appSlug: 'inkframe-test' }, transport: createTransport(() => ({ mode: 'none' })), scrypt: FAST_SCRYPT, schedule: false } });
  await new Promise<void>((done) => boot.server.listen(0, '127.0.0.1', () => done()));
  const base = `http://127.0.0.1:${(boot.server.address() as AddressInfo).port}`;
  const call = async <T>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-Inkframe-Token': boot.ctx.token }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await response.text();
    return { status: response.status, data: (text ? JSON.parse(text) : null) as T };
  };
  let closed = false;
  const stop = (): void => { if (closed) return; closed = true; boot.server.closeAllConnections(); boot.close(); };
  cleanups.push(stop);
  const db = boot.ctx.repos.db;
  const sync = async (): Promise<SyncLogEntry> => {
    const result = await call<SyncLogEntry>('POST', '/v1/sync/now');
    expect(result.status, JSON.stringify(result.data)).toBe(200);
    expect(result.data.ok, result.data.message ?? '').toBe(true);
    return result.data;
  };
  const status = async (): Promise<SyncStatus> => (await call<SyncStatus>('GET', '/v1/sync')).data;
  return { name, boot, ctx: boot.ctx, db, call, sync, status, secrets, dataDir, stop };
}
type Device = Awaited<ReturnType<typeof device>>;

function importBook(d: Device): string {
  const inspected = inspectFile(d.ctx, { path: FIXTURE, charset: 'auto' });
  return commitInspection(d.ctx, inspected.token, inspected.chapters).bookId;
}

/** 一本书 + 一次拆书运行 + 带证据的节点 + 讨论 + 结论 */
function seedAnalysis(d: Device, bookId: string): { nodeId: string } {
  const repos = d.ctx.repos;
  const lens = { key: 'golden3', version: 1, name: '黄金三章', description: '', questions: [], scope: 'chapter-range', minChapters: 1, maxChapters: 5, nodeTypes: ['expectation'], relationTypes: ['follows'], evidencePolicy: 'required', outputContract: { minNodes: 1, requireEachNodeType: false }, exerciseHooks: { artifactKinds: ['opening'], feedbackFocus: ['期待链'] } };
  if (!repos.lens.getByKey('golden3', 1)) repos.lens.insert({ key: lens.key, version: 1, name: lens.name, spec: JSON.stringify(lens), builtin: true });
  const run = repos.runs.insert({ bookId, lensId: repos.lens.getByKey('golden3', 1)!.id, lensVersion: 1, scope: JSON.stringify({ bookId, chapterFrom: 1, chapterTo: 2 }), modelRef: JSON.stringify({ sourceId: 'source', modelId: 'fake-model' }) });
  repos.runs.update(run.id, { status: 'done' });
  const node = repos.nodes.insert({ runId: run.id, bookId, type: 'expectation', title: NODE_TITLE, summary: '计数形成期待。', attrs: '{}' });
  const { located } = locateInBook(repos, bookId, '像有人在数着什么。　　第2章 的第6段。', {});
  repos.evidence.insert({ nodeId: node.id, ...located!, status: 'resolved' });
  const thread = repos.threads.ensure({ bookId, targetKind: 'node', targetId: node.id });
  repos.messages.insert({ threadId: thread.id, role: 'user', content: '为什么计数能形成期待？' });
  repos.conclusions.insert({ bookId, threadId: thread.id, targetKind: 'node', targetId: node.id, bodyMd: '不停的计数是一个承诺', review: 'confirmed', primary: true });
  return { nodeId: node.id };
}

async function connectFirst(d: Device): Promise<string> {
  expect((await d.call('POST', '/v1/sync/auth/token', { token: TOKEN })).status).toBe(200);
  const created = await d.call<SyncSelectRepoResponse>('POST', '/v1/sync/repos', { name: 'inkframe-sync' });
  expect(created.status, JSON.stringify(created.data)).toBe(200);
  expect(created.data.hasData).toBe(false);
  const setup = await d.call<{ recoveryCode: string }>('POST', '/v1/sync/setup', { passphrase: PASS });
  expect(setup.status, JSON.stringify(setup.data)).toBe(200);
  await d.sync();
  return setup.data.recoveryCode;
}

async function joinDevice(d: Device, unlock: { passphrase: string } | { recoveryCode: string } = { passphrase: PASS }): Promise<void> {
  expect((await d.call('POST', '/v1/sync/auth/token', { token: TOKEN })).status).toBe(200);
  const selected = await d.call<SyncSelectRepoResponse>('POST', '/v1/sync/repo', { fullName: REPO });
  expect(selected.data.hasData).toBe(true);
  const unlocked = await d.call<SyncStatus>('POST', '/v1/sync/unlock', unlock);
  expect(unlocked.status, JSON.stringify(unlocked.data)).toBe(200);
  await d.sync();
}

const count = (d: Device, sql: string, ...args: unknown[]): number => (d.db.prepare(sql).get(...args) as { n: number }).n;
const onlyBookId = (d: Device): string => (d.db.prepare('SELECT id FROM book').get() as { id: string }).id;
const nodeTitle = (d: Device): string => (d.db.prepare('SELECT title FROM node').get() as { title: string }).title;

/** 证据在本机原文里实际指向的文字 */
function evidenceText(d: Device): string {
  const row = d.db.prepare(`SELECT c.text, b."offset" AS o, e.char_start AS s, e.char_end AS t FROM evidence e JOIN block b ON b.id = e.block_id JOIN content c ON c.book_id = b.book_id`).get() as { text: string; o: number; s: number; t: number };
  return row.text.slice(row.o + row.s, row.o + row.t);
}

/** 两台设备：A 有书和分析并开启同步，B 加入 */
async function pair() {
  const env = await world();
  const a = await device(env, 'a');
  const bookId = importBook(a);
  const { nodeId } = seedAnalysis(a, bookId);
  const recoveryCode = await connectFirst(a);
  const b = await device(env, 'b');
  await joinDevice(b);
  return { ...env, a, b, nodeId, recoveryCode };
}
describe('多设备同步（假 GitHub）', () => {
  it('旧版单书和全局数据同步后保留草稿、定稿、反馈与失去来源的摘录', async () => {
    const { a, b, nodeId } = await pair();
    const inBook = seedHistory(a.ctx.repos, onlyBookId(a), nodeId);
    const global = seedHistory(a.ctx.repos, null, 'removed-node');
    await a.sync();
    await b.sync();
    const repo = b.ctx.repos.practice;
    for (const exerciseId of [inBook, global]) {
      const [first, draft] = repo.listAttempts(exerciseId);
      expect(first?.review).toBe('留一点空白');
      expect(draft?.autosave).toContain('没写完的第二稿');
      expect(repo.listVersions({ exerciseId }).filter(v => v.frozen)).toHaveLength(1);
      expect(repo.latestFeedback(first!.id)?.report).toContain('开头保留了悬念');
      expect(repo.getExercise(exerciseId)?.sourceSnapshot).toContain('有人还在数数。');
    }
  });

  it('话题跨设备同步不附许可，离线修订不复活已清理摘录',async () => {
    const { a,b,nodeId } = await pair();
    const repos = a.ctx.repos;
    const turn = { purpose:'collect' as const,revision:0,chat:false,mode:'follow' as const,only:false,exclude:[],organize:false,branch:'' };
    const secret = startTurn(repos,{ ...turn,id:randomUUID(),turnId:randomUUID(),message:'独特标记·晚霞896',sources:[repos.reflections.material('node',nodeId)!] });
    const source = sourceNow(repos,{ kind:'topic',id:secret.id,item:secret.turns[0]!.id,stamp:'',title:'',attribution:'',excerpt:'' })!;
    const story = startTurn(repos,{ ...turn,purpose:'plan',id:randomUUID(),turnId:randomUUID(),message:'独立作者备注',sources:[source] });
    repos.settings.putMany({ topicMemory:JSON.stringify({ enabled:true,home:true,allowed:[secret.id],hidden:[] }) });
    await a.sync(); await b.sync();
    const other = b.ctx.repos;
    const remote = other.topics.get(secret.id)!;
    expect(other.settings.getAll().topicMemory).toBeUndefined();
    expect(remote.turns[0]?.sources[0]).toMatchObject({ bookId:onlyBookId(b) });
    expect(other.topics.get(story.id)?.ideas[0]?.body).toContain('晚霞896');
    changeTopic(other,remote.id,remote.revision,{ op:'settings',question:'在离线设备修改' });
    changeTopic(other,story.id,story.revision,{ op:'settings',question:'这句保留' });
    expect(repos.topics.erase(secret.id,secret.revision,true,t => scrubTopic(t,secret.id))).toBe(true);
    await a.sync(); await b.sync(); await a.sync();
    for (const local of [repos,other]) {
      expect(local.topics.get(secret.id)).toBeUndefined();
      expect(JSON.stringify(local.topics.list())).not.toContain('晚霞896');
      expect(local.topics.get(story.id)?.turns[0]?.message).toBe('独立作者备注');
    }
  });

  it('离线续聊保留双方原话和排除，推送重试后只留一份只读版本，删除不复活', async () => {
    const { a, b, gh } = await pair();
    const input = { id:randomUUID(), purpose:'collect' as const, chat:false, mode:'follow' as const,
      only:false, exclude:[], organize:false, branch:'', sources:[] };
    const first = startTurn(a.ctx.repos, { ...input, turnId:randomUUID(), revision:0, message:'周末想去走走。' });
    const turnId = first.turns[0]!.id;
    await a.sync();
    await b.sync();
    const recipient = { sourceId:'synthetic', modelId:'synthetic', protocol:'openai-chat', baseUrl:'https://example.invalid' };
    const otherId = randomUUID();
    const permission = { enabled:true, home:true, allowed:[first.id, otherId], hidden:[], recall:[first.id], recipient,
      dismissed:[{ inTopic:otherId, topicId:first.id, turnId }, { inTopic:first.id, topicId:otherId, turnId }] };
    for (const d of [a,b]) {
      d.ctx.repos.settings.putMany({ topicMemory:JSON.stringify(permission) });
      expect(localMemory(d.ctx.repos).recall).toEqual([first.id]);
    }
    const blocked = changeTopic(a.ctx.repos, first.id, first.revision, { op:'exclude', id:turnId, value:true });
    startTurn(a.ctx.repos, { ...input, turnId:randomUUID(), revision:blocked.revision, message:'打算去海边看潮水。' });
    startTurn(b.ctx.repos, { ...input, turnId:randomUUID(), revision:first.revision, message:'想从旧码头沿河走。' });
    await a.sync();
    // 第一次推送冲突后，引擎会拿着未更新的基线再次合并已写回本机的结果。
    gh.beforeNextPatch = async () => {
      a.ctx.repos.messages.insert({ threadId: (a.db.prepare('SELECT id FROM thread').get() as { id:string }).id,
        role:'user', content:'这次只改书内讨论。' });
      await a.sync();
    };
    await b.sync();
    await a.sync();
    for (const d of [a, b]) {
      const topic = d.ctx.repos.topics.get(first.id)!;
      expect(topic.syncConflicts).toHaveLength(1);
      const versions = [topic, ...topic.syncConflicts!];
      expect(versions.map(t => t.turns[1]?.message).sort()).toEqual(['打算去海边看潮水。', '想从旧码头沿河走。'].sort());
      expect(topic.turns[0]?.excluded).toBe(true);
      expect(topic.revision).toBeGreaterThan(blocked.revision + 1);
      expect(d.ctx.repos.topics.list()).toHaveLength(1);
      expect(localMemory(d.ctx.repos)).toEqual({ enabled:true, home:true, allowed:[otherId], hidden:[], recall:[],
        dismissed:permission.dismissed, revision:1 });
      expect(await d.sync()).toMatchObject({ pushed:0, pulled:0, conflicts:0 });
    }
    const merged = a.ctx.repos.topics.get(first.id)!;
    expect(b.ctx.repos.topics.get(first.id)).toEqual(merged);
    b.ctx.repos.settings.putMany({ topicMemory:JSON.stringify({ ...permission, revision:2 }) });
    changeTopic(b.ctx.repos, first.id, merged.revision, { op:'settings', question:'离线时仍在改动。' });
    expect(a.ctx.repos.topics.erase(first.id, merged.revision, false, () => false)).toBe(true);
    await a.sync();
    await b.sync();
    await a.sync();
    for (const d of [a, b]) expect(d.ctx.repos.topics.list()).toEqual([]);
    expect(localMemory(b.ctx.repos)).toEqual({ enabled:true, home:true, allowed:[otherId], hidden:[], recall:[],
      dismissed:[], revision:3 });
  });

  it('开启全部后仅自动纳入本机新话题，同步新增、改动、冲突都等本机重新确认', async () => {
    const {a,b} = await pair();
    const input = {purpose:'collect' as const,chat:false,mode:'follow' as const,only:false,
      exclude:[],organize:false,branch:'',sources:[],revision:0};
    const add = (device:Device,message:string) => startTurn(device.ctx.repos,
      {...input,id:randomUUID(),turnId:randomUUID(),message});
    const first = add(a,'江口的潮位每天都不一样。');
    await a.sync();
    await b.sync();
    const repos = b.ctx.repos;
    const recipient = {sourceId:'local',modelId:'local',protocol:'openai-chat' as const,baseUrl:'https://example.invalid'};
    repos.sources.insert({id:'local',name:'local',protocol:recipient.protocol,baseUrl:recipient.baseUrl,
      models:[{id:'local',displayName:'local',contextWindow:null}]});
    const initial = saveLocalMemory(repos,{...localMemory(repos),recallAll:true,recipient});
    const current = randomUUID();
    expect(recallCount(repos,current)).toBe(1);
    const own = add(b,'我在今晚的渡轮上看见了灯塔。');
    const incoming = add(a,'码头有新开的点心铺。');
    const updated = changeTopic(a.ctx.repos,first.id,first.revision,{op:'settings',question:'哪一天水面最高？'});
    await a.sync();
    await b.sync();
    expect(localMemory(a.ctx.repos).recallAll).toBeUndefined();
    expect([...(localMemory(repos).recallExcluded ?? [])].sort()).toEqual([incoming.id,first.id].sort());
    expect(recallCount(repos,current)).toBe(1);
    expect(recallCount(repos,own.id)).toBe(0);
    expect(()=>saveLocalMemory(repos,initial)).toThrow(/授权已经变化/);
    const approved = saveLocalMemory(repos,{...localMemory(repos),recallExcluded:[]});
    expect(recallCount(repos,current)).toBe(3);
    await a.sync();
    await b.sync();
    expect(localMemory(repos)).toEqual(approved);
    changeTopic(a.ctx.repos,first.id,updated.revision,{op:'settings',question:'远端的另一个问题。'});
    changeTopic(repos,first.id,updated.revision,{op:'settings',question:'本机的另一个问题。'});
    expect(a.ctx.repos.topics.erase(incoming.id,incoming.revision,false,()=>false)).toBe(true);
    await a.sync();
    await b.sync();
    expect(repos.topics.get(first.id)?.syncConflicts).toHaveLength(1);
    expect(repos.topics.get(incoming.id)).toBeUndefined();
    expect(localMemory(repos)).toMatchObject({recallAll:true,recallExcluded:[first.id],recipient});
    expect(recallCount(repos,current)).toBe(1);
  });

  it('新旧话题从工作区 JSON、备份回到新库，冲突副本不进入当前版 Markdown 或单书导出', async () => {
    const env = await world();
    const a = await device(env, 'from');
    const b = await device(env, 'to');
    const bookId = importBook(a);
    const input = { purpose:'collect' as const, chat:false, mode:'follow' as const,
      only:false, exclude:[], organize:false, branch:'', sources:[], revision:0 };
    const old = startTurn(a.ctx.repos, { ...input, id:randomUUID(), turnId:randomUUID(), message:'旧版没有冲突字段。' });
    const active = startTurn(a.ctx.repos, { ...input, id:randomUUID(), turnId:randomUUID(), message:'当前版的堤岸。' });
    const snapshot = structuredClone(active);
    snapshot.turns[0]!.message = '副本里的桅杆。';
    const saved = a.ctx.repos.topics.save({ ...active, syncConflicts:[snapshot] })!;
    a.ctx.repos.settings.putMany({ topicMemory:JSON.stringify({ enabled:true,home:true,allowed:[saved.id],hidden:[],recall:[saved.id] }) });
    const appVersion = a.ctx.version;
    expect(buildExport(a.db, { appVersion, bookId }).tables.topic).toEqual([]);
    const md = renderMarkdown(buildExport(a.db, { appVersion }));
    expect(md).toContain('当前版的堤岸');
    expect(md).not.toContain('副本里的桅杆');
    const doc = writeExport(a.db, { appVersion, format:'json', exportDir:env.root });
    importExport(b.db, doc.path, () => {});
    const backup = await createBackup(a.db, a.ctx);
    const targetDir = join(env.root, 'restored');
    expect((await restoreBackup(a.ctx, { backup:backup.name, targetDir })).ok).toBe(true);
    const copied = openSqlite(join(targetDir, 'inkframe.db'));
    try {
      for (const repos of [b.ctx.repos, createRepos(copied)]) {
        expect(repos.topics.get(old.id)).toEqual(old);
        expect(repos.topics.get(saved.id)).toEqual(saved);
        expect(repos.settings.getAll().topicMemory).toBeUndefined();
        const edited = changeTopic(repos, saved.id, saved.revision, { op:'settings', title:'下次来看' });
        expect(edited.syncConflicts).toEqual([snapshot]);
      }
    } finally { copied.close(); }
  });

  it('导入时合并本机和文件内的清理记录，隔离话题标识错配的副本，拒绝改写本机已有内容', async () => {
    const env = await world();
    const a = await device(env, 'a');
    const b = await device(env, 'b');
    const oldRoot = randomUUID();
    const fileRoot = randomUUID();
    const blocked = randomUUID();
    const topic = startTurn(a.ctx.repos, { id:randomUUID(), turnId:randomUUID(), purpose:'collect', chat:true,
      mode:'follow', only:false, exclude:[], organize:false, branch:'', sources:[], revision:0, message:'独立作者原话。' });
    topic.turns[0]!.recalled = [{ topicId:oldRoot, turnId:randomUUID() }];
    topic.turns[0]!.answer = '本机指向旧来源的答复。';
    const copy = structuredClone(topic);
    delete copy.turns[0]!.recalled;
    copy.turns[0]!.recallDependencies = [{ topicId:fileRoot, turnId:randomUUID(), stamp:'f'.repeat(64) }];
    copy.turns[0]!.answer = '副本中间接依赖文件来源的答复。';
    a.ctx.repos.topics.save({ ...topic, syncConflicts:[copy] });
    const doc = buildExport(a.db, { appVersion:a.ctx.version });
    const path = join(env.root, 'history.json');
    const run = (target: Device) => importExport(target.db, path, () => {});
    b.db.prepare('INSERT INTO topic_erasure VALUES (?,1)').run(oldRoot);
    const invalid = structuredClone(doc);
    invalid.tables.topic![0]!.content = JSON.stringify({ ...topic, revision:2, syncConflicts:[{ ...copy, id:blocked }] });
    writeFileSync(path, JSON.stringify(invalid));
    expect(() => run(b)).toThrow(/话题版本不一致/);
    expect(b.ctx.repos.topics.list()).toEqual([]);
    doc.tables.topic_erasure = [{ id:fileRoot, purge:1 }, { id:oldRoot, purge:0 }];
    writeFileSync(path, JSON.stringify(doc));
    run(b);
    const incoming = b.ctx.repos.topics.get(topic.id)!;
    expect(incoming.turns[0]).toMatchObject({ message:'独立作者原话。', cleared:true, excluded:true });
    expect(incoming.syncConflicts![0]!.turns[0]).toMatchObject({ cleared:true, excluded:true });
    expect(JSON.stringify(incoming)).not.toContain('答复');
    expect(count(b, 'SELECT COUNT(*) AS n FROM topic_erasure WHERE purge=1')).toBe(2);
    doc.tables.topic = [];
    writeFileSync(path, JSON.stringify(doc));
    expect(() => run(a)).toThrow(/与本机话题或关联内容冲突/);
    expect(a.ctx.repos.topics.get(topic.id)?.syncConflicts?.[0]?.turns[0]?.answer).toBe(copy.turns[0]!.answer);
    doc.tables.topic_erasure = [{ id:topic.id, purge:0 }];
    writeFileSync(path, JSON.stringify(doc));
    expect(() => run(a)).toThrow(/与本机话题或关联内容冲突/);
    expect(count(a, 'SELECT COUNT(*) AS n FROM topic_erasure')).toBe(0);
  });

  it('个人积累的观点版本与跨书引用同步，第二台电脑能回到自己的书', async () => {
    const { a, b, nodeId } = await pair();
    const material = a.ctx.repos.reflections.material('node', nodeId)!;
    const input = { kind: 'insight' as const, origin: 'reading' as const, title: '第一次的观点', body: '只属于我的观察', exception: '', application: '', change: '', tags: [], stance: 'open' as const, connections: [{ ...material, relation: 'related' as const }] };
    const item = a.ctx.repos.reflections.save(input)!;
    a.ctx.repos.reflections.save({ ...input, title: '第二次的观点' }, item.id, 1);
    await a.sync();
    await b.sync();
    const result = b.ctx.repos.reflections.get(item.id)!;
    expect(result.title).toBe('第二次的观点');
    expect(result.connections[0]?.bookId).toBe(onlyBookId(b));
    expect(b.ctx.repos.reflections.history(item.id).map(r => r.revision)).toEqual([2, 1]);
    expect(b.ctx.repos.reflections.material('node', nodeId)?.title).toBe(material.title);
  });

  it('首次上传：一个提交写入加密文件；仓库里看不到书名、原文与分析；密钥不在仓库和数据库里', async () => {
    const env = await world();
    const a = await device(env, 'a');
    seedAnalysis(a, importBook(a));
    const recovery = await connectFirst(a);
    expect(recovery).toMatch(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);
    const files = env.gh.files(REPO);
    const paths = [...files.keys()].sort();
    expect(paths).toContain('inkframe-sync.json');
    expect(paths).toContain('manifest.enc');
    expect(paths).toContain('global.enc');
    expect(paths.filter((path) => /^books\/[0-9a-f]{16}\/(data|source)\.enc$/.test(path))).toHaveLength(2);
    expect(paths.filter((path) => /^devices\/[0-9a-f]{16}\.enc$/.test(path))).toHaveLength(1);
    const dek = a.secrets.map.get(SECRET_DEK)!;
    const title = (a.db.prepare('SELECT title FROM book').get() as { title: string }).title;
    for (const [path, content] of files) {
      if (path.endsWith('.enc')) expect(content.subarray(0, 4).toString('ascii')).toBe('IFS1');
      for (const needle of [title, NODE_TITLE, '像有人在数着什么', dek]) expect(content.includes(Buffer.from(needle)), `${path} 含有 ${needle}`).toBe(false);
    }
    expect(env.gh.head(REPO)!.message).toMatch(/^sync: [0-9a-f]{6} /);
    // 本机库里只有同步状态，没有令牌与密钥
    const kv = JSON.stringify(a.db.prepare('SELECT * FROM sync_kv').all());
    expect(kv).not.toContain(TOKEN);
    expect(kv).not.toContain(dek);
    const status = await a.status();
    expect(status).toMatchObject({ phase: 'ready', state: 'idle', account: { login: 'alice' }, repo: { fullName: REPO, private: true } });
    // 再同步一次没有改动：不产生新提交
    const head = env.gh.repos.get(REPO)!.ref;
    expect((await a.sync()).pushed).toBe(0);
    expect(env.gh.repos.get(REPO)!.ref).toBe(head);
  });

  it('第二台设备：错误口令被拒；恢复码可解锁；书、分析、证据位置都过来（block id 按本机换算）', async () => {
    const env = await world();
    const a = await device(env, 'a');
    const bookA = importBook(a);
    seedAnalysis(a, bookA);
    a.db.prepare("INSERT INTO read_position (book_id, chapter_ordinal, block_id, offset_in_block, updated_at) VALUES (?, 1, (SELECT MIN(id) + 3 FROM block WHERE book_id = ?), 0, '2026-01-01T00:00:00Z')").run(bookA, bookA);
    const recoveryCode = await connectFirst(a);
    const b = await device(env, 'b');
    // 先导入另一本书占掉一些 block id，验证跨设备换算
    const other = inspectFile(b.ctx, { path: resolve(__dirname, '../../../fixtures/synthetic/gb18030-5ch.txt'), charset: 'auto' });
    commitInspection(b.ctx, other.token, other.chapters);
    expect((await b.call('POST', '/v1/sync/auth/token', { token: TOKEN })).status).toBe(200);
    expect((await b.call<SyncSelectRepoResponse>('POST', '/v1/sync/repo', { fullName: REPO })).data.hasData).toBe(true);
    const wrong = await b.call<{ error: { code: string } }>('POST', '/v1/sync/unlock', { passphrase: 'not the passphrase' });
    expect(wrong.status).toBe(400);
    expect(wrong.data.error.code).toBe('SYNC_BAD_PASSPHRASE');
    expect((await b.call('POST', '/v1/sync/unlock', { recoveryCode: recoveryCode.toLowerCase() })).status).toBe(200);
    await b.sync();
    expect(count(b, 'SELECT COUNT(*) AS n FROM book')).toBe(2);
    const synced = (b.db.prepare('SELECT book_id AS id FROM node').get() as { id: string }).id;
    expect(nodeTitle(b)).toBe(NODE_TITLE);
    expect(count(b, 'SELECT COUNT(*) AS n FROM message')).toBe(1);
    expect(count(b, 'SELECT COUNT(*) AS n FROM conclusion')).toBe(1);
    expect(count(b, 'SELECT COUNT(*) AS n FROM chapter WHERE book_id = ?', synced)).toBe(count(a, 'SELECT COUNT(*) AS n FROM chapter'));
    expect(count(b, 'SELECT MIN(id) AS n FROM block WHERE book_id = ?', synced)).not.toBe(count(a, 'SELECT MIN(id) AS n FROM block'));
    expect(count(b, 'SELECT start_block AS n FROM chapter WHERE book_id = ? AND ordinal = 1', synced)).toBe(count(b, 'SELECT MIN(id) AS n FROM block WHERE book_id = ?', synced));
    expect(count(b, 'SELECT block_id AS n FROM read_position WHERE book_id = ?', synced) - count(b, 'SELECT MIN(id) AS n FROM block WHERE book_id = ?', synced)).toBe(3);
    expect(evidenceText(b)).toBe(evidenceText(a));
    expect(count(b, 'SELECT COUNT(*) AS n FROM block_fts WHERE block_fts MATCH ?', '"数着什么"')).toBeGreaterThan(0);
    const devices = (await b.call<SyncDevice[]>('GET', '/v1/sync/devices')).data;
    expect(devices).toHaveLength(2);
    expect(devices.filter((item) => item.current)).toHaveLength(1);
  });

  it('两台设备各自导入了同一个 TXT：按 SHA-256 自动合并，不重复', async () => {
    const env = await world();
    const a = await device(env, 'a');
    seedAnalysis(a, importBook(a));
    await connectFirst(a);
    const b = await device(env, 'b');
    const own = importBook(b);
    b.ctx.repos.threads.ensure({ bookId: own, targetKind: 'node', targetId: 'b-only' });
    await joinDevice(b);
    expect(count(b, 'SELECT COUNT(*) AS n FROM book')).toBe(1);
    expect(onlyBookId(b)).toBe(own);
    expect(nodeTitle(b)).toBe(NODE_TITLE);
    expect(count(b, 'SELECT COUNT(*) AS n FROM thread')).toBe(2);
    await a.sync();
    expect(count(a, 'SELECT COUNT(*) AS n FROM book')).toBe(1);
    expect(count(a, 'SELECT COUNT(*) AS n FROM thread')).toBe(2);
    // 第一次同步前自动备份了 B 的本机数据
    expect(readdirSync(workspaceDirs(b.dataDir).backupDir).some((name) => name.includes('pre-sync'))).toBe(true);
  });

  it('两边同时修改：不同的行都保留；同一行较新的胜出并计一处冲突', async () => {
    const { a, b } = await pair();
    const thread = (a.db.prepare('SELECT id FROM thread').get() as { id: string }).id;
    a.db.prepare("UPDATE node SET title = 'A 改的标题', updated_at = '2026-01-01T00:00:00.000Z'").run();
    b.ctx.repos.messages.insert({ threadId: thread, role: 'user', content: 'B 的追问' });
    b.db.prepare("UPDATE node SET title = 'B 改的标题', updated_at = '2026-06-01T00:00:00.000Z'").run();
    await a.sync();
    const merged = await b.sync();
    expect(merged.conflicts).toBe(1);
    await a.sync();
    for (const d of [a, b]) {
      expect(nodeTitle(d)).toBe('B 改的标题');
      expect(count(d, 'SELECT COUNT(*) AS n FROM message')).toBe(2);
    }
  });

  it('推送竞态：别的设备先推了，重新拉取合并后再推，不丢任何一边', async () => {
    const { gh, a, b } = await pair();
    const thread = (a.db.prepare('SELECT id FROM thread').get() as { id: string }).id;
    a.ctx.repos.messages.insert({ threadId: thread, role: 'user', content: 'A 的追问' });
    b.ctx.repos.messages.insert({ threadId: thread, role: 'user', content: 'B 的追问' });
    gh.beforeNextPatch = async () => { await b.sync(); };
    await a.sync();
    await b.sync();
    for (const d of [a, b]) expect((d.db.prepare('SELECT content FROM message ORDER BY content').all() as Array<{ content: string }>).map((row) => row.content)).toEqual(['A 的追问', 'B 的追问', '为什么计数能形成期待？']);
  });

  it('删除：只从这台电脑删除不影响其他设备，可重新下载；从所有设备删除会传播，删除前自动备份', async () => {
    const { a, b } = await pair();
    const bookB = onlyBookId(b);
    expect((await b.call('DELETE', `/v1/books/${bookB}`)).status).toBe(200);
    await b.sync();
    await a.sync();
    expect(count(a, 'SELECT COUNT(*) AS n FROM book')).toBe(1);
    const cloud = (await b.call<SyncBook[]>('GET', '/v1/sync/books')).data;
    expect(cloud).toHaveLength(1);
    expect(cloud[0]).toMatchObject({ state: 'excluded', localBookId: null });
    await b.sync();
    expect(count(b, 'SELECT COUNT(*) AS n FROM book')).toBe(0);
    expect((await b.call('POST', `/v1/sync/books/${cloud[0]!.key}/download`)).status).toBe(200);
    expect(nodeTitle(b)).toBe(NODE_TITLE);

    const bookA = onlyBookId(a);
    expect((await a.call('DELETE', `/v1/books/${bookA}?everywhere=1`)).status).toBe(200);
    await a.sync();
    await b.sync();
    expect(count(b, 'SELECT COUNT(*) AS n FROM book')).toBe(0);
    expect(readdirSync(workspaceDirs(b.dataDir).backupDir).some((name) => name.includes('pre-sync'))).toBe(true);
  });

  it('从所有设备删除之后另一台还改过这本书：那台保留并重新上传', async () => {
    const { a, b } = await pair();
    expect((await a.call('DELETE', `/v1/books/${onlyBookId(a)}?everywhere=1`)).status).toBe(200);
    await a.sync();
    b.db.prepare("UPDATE node SET title = 'B 删除后还在改', updated_at = '2026-06-01T00:00:00.000Z'").run();
    await b.sync();
    expect(nodeTitle(b)).toBe('B 删除后还在改');
    await a.sync();
    expect(nodeTitle(a)).toBe('B 删除后还在改');
  });

  it('改口令：只重新包装，其他设备继续同步；换数据密钥：其他设备需要输入新口令', async () => {
    const { a, b } = await pair();
    const changed = await a.call<{ recoveryCode: string | null }>('POST', '/v1/sync/passphrase', { passphrase: 'new passphrase 1', rotate: false });
    expect(changed.status).toBe(200);
    expect(changed.data.recoveryCode).toBeNull();
    await b.sync();

    const rotated = await a.call<{ recoveryCode: string | null }>('POST', '/v1/sync/passphrase', { passphrase: 'new passphrase 2', rotate: true });
    expect(rotated.status).toBe(200);
    expect(rotated.data.recoveryCode).toMatch(/^([0-9A-Z]{4}-){7}/);
    await a.sync();
    const failed = (await b.call<SyncLogEntry>('POST', '/v1/sync/now')).data;
    expect(failed).toMatchObject({ ok: false, code: 'SYNC_KEY_CHANGED' });
    expect(await b.status()).toMatchObject({ phase: 'ready', state: 'needs_passphrase' });
    expect((await b.call('POST', '/v1/sync/unlock', { passphrase: 'new passphrase 1' })).status).toBe(400);
    expect((await b.call('POST', '/v1/sync/unlock', { recoveryCode: rotated.data.recoveryCode })).status).toBe(200);
    a.db.prepare("UPDATE node SET title = '换密钥之后', updated_at = '2026-07-01T00:00:00.000Z'").run();
    await a.sync();
    await b.sync();
    expect(nodeTitle(b)).toBe('换密钥之后');
  });

  it('云端版本更高：同步暂停并提示升级，本机数据不动', async () => {
    const { gh, b } = await pair();
    const keyFile = JSON.parse(gh.files(REPO).get('inkframe-sync.json')!.toString('utf8')) as { schema: number };
    gh.writeFile(REPO, 'inkframe-sync.json', Buffer.from(JSON.stringify({ ...keyFile, schema: 9999 })));
    const before = nodeTitle(b);
    const result = (await b.call<SyncLogEntry>('POST', '/v1/sync/now')).data;
    expect(result).toMatchObject({ ok: false, code: 'SYNC_UPGRADE' });
    expect(await b.status()).toMatchObject({ state: 'upgrade_required' });
    expect(nodeTitle(b)).toBe(before);
  });

  it('仓库变成公开：停止同步；授权失效：需要重新连接', async () => {
    const { gh, a } = await pair();
    gh.repos.get(REPO)!.private = false;
    expect((await a.call<SyncLogEntry>('POST', '/v1/sync/now')).data).toMatchObject({ ok: false, code: 'SYNC_REPO_PUBLIC' });
    gh.repos.get(REPO)!.private = true;
    gh.tokens.delete(TOKEN);
    expect((await a.call<SyncLogEntry>('POST', '/v1/sync/now')).data).toMatchObject({ ok: false, code: 'SYNC_AUTH' });
    expect(await a.status()).toMatchObject({ state: 'needs_auth' });
    gh.addUser(TOKEN, 'alice');
    expect((await a.call('POST', '/v1/sync/auth/token', { token: TOKEN })).status).toBe(200);
    await a.sync();
  });

  it('历史压缩：提交太多时用当前树建无父提交，数据不变', async () => {
    const { gh, a, b } = await pair();
    a.ctx.sync!.store.set('pushesSinceCompactCheck', 24);
    gh.commitCountOverride = 500;
    a.db.prepare("UPDATE node SET title = '压缩前', updated_at = '2026-08-01T00:00:00.000Z'").run();
    await a.sync();
    expect(gh.head(REPO)!.parents).toEqual([]);
    gh.commitCountOverride = null;
    await b.sync();
    expect(nodeTitle(b)).toBe('压缩前');
  });

  it('设备授权：显示验证码，用户确认后自动进入选仓库', async () => {
    const env = await world();
    const a = await device(env, 'a');
    const started = await a.call<SyncStatus>('POST', '/v1/sync/auth/device');
    expect(started.data).toMatchObject({ phase: 'authorizing', auth: { userCode: 'ABCD-1234' } });
    let status = await a.status();
    for (let i = 0; i < 40 && status.phase === 'authorizing'; i += 1) {
      await new Promise((done) => setTimeout(done, 200));
      status = await a.status();
    }
    expect(status).toMatchObject({ phase: 'choose_repo', account: { login: 'device-user' }, installUrl: `${env.gh.base}/apps/inkframe-test/installations/new` });
  });

  it('断开同步：本机数据保留，令牌与密钥删除', async () => {
    const { a } = await pair();
    expect((await a.call('POST', '/v1/sync/disconnect')).status).toBe(200);
    expect(a.secrets.map.size).toBe(0);
    expect(await a.status()).toMatchObject({ phase: 'off' });
    expect(nodeTitle(a)).toBe(NODE_TITLE);
  });
});
