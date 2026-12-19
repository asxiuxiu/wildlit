import { startTurn } from '../src/services/topics';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { knownSchemaVersion, openSqlite } from '@inkframe/db';
import { BACKUP_COUNTED, type CreateBackupResponse, type DiagnosticsSummary, type ExportResult, type ImportResult, type RecordsResponse, type RestoreReport, type SearchHit, type WorkspaceStatus } from '@inkframe/shared';
import { bootstrap, bootstrapMaintenance, workspaceDirs, WorkspaceCorruptError } from '../src/main';
import { commitInspection, inspectFile } from '../src/services/library';
import { locateInBook } from '../src/services/nodeEdit';
import { diagEvents } from '../src/diagnostics';
import { readZip } from '../src/workspace/zip';
import { createInMemoryBackend, setSecretsBackend } from '../src/secrets';
import { seedHistory } from './legacyWorkspace';
import { countRows } from '../src/workspace/backup';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); setSecretsBackend(null); });

const FIXTURE = resolve(__dirname, '../../../fixtures/synthetic/utf8-5ch.txt');

async function serve(dataDir: string) {
  const boot = bootstrap(dataDir);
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
  return { boot, call, stop };
}

/** 一个有书、分析、证据、讨论、结论、两轮练习与版本、方法、视图状态与设置的工作区 */
async function seeded() {
  setSecretsBackend(createInMemoryBackend());
  const root = mkdtempSync(join(tmpdir(), 'inkframe-s8-'));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const dataDir = join(root, 'workspace');
  const server = await serve(dataDir);
  const { ctx } = server.boot;
  const repos = ctx.repos;
  const inspected = inspectFile(ctx, { path: FIXTURE, charset: 'auto' });
  const { bookId } = commitInspection(ctx, inspected.token, inspected.chapters);
  const lens = { key: 'golden3', version: 1, name: '黄金三章', description: '', questions: [], scope: 'chapter-range', minChapters: 1, maxChapters: 5, nodeTypes: ['expectation'], relationTypes: ['follows'], evidencePolicy: 'required', outputContract: { minNodes: 1, requireEachNodeType: false }, exerciseHooks: { artifactKinds: ['opening'], feedbackFocus: ['期待链'] } };
  repos.lens.insert({ key: lens.key, version: 1, name: lens.name, spec: JSON.stringify(lens), builtin: true });
  repos.sources.insert({ id: 'source', name: 'fake', protocol: 'openai-chat', baseUrl: 'http://127.0.0.1:9/v1', models: [] });
  const run = repos.runs.insert({ bookId, lensId: repos.lens.getByKey('golden3', 1)!.id, lensVersion: 1, scope: JSON.stringify({ bookId, chapterFrom: 1, chapterTo: 2 }), modelRef: JSON.stringify({ sourceId: 'source', modelId: 'fake-model' }) });
  repos.runs.update(run.id, { status: 'done' });
  const node = repos.nodes.insert({ runId: run.id, bookId, type: 'expectation', title: '被数到的会是谁', summary: '计数形成期待，读者想知道最后会怎样。', attrs: '{}' });
  const { located } = locateInBook(repos, bookId, '像有人在数着什么。　　第2章 的第6段。', {});
  repos.evidence.insert({ nodeId: node.id, ...located!, status: 'resolved' });
  const thread = repos.threads.ensure({ bookId, targetKind: 'node', targetId: node.id });
  repos.messages.insert({ threadId: thread.id, role: 'user', content: '为什么计数能形成期待？' });
  repos.conclusions.insert({ bookId, threadId: thread.id, targetKind: 'node', targetId: node.id, bodyMd: '不停的计数是一个承诺', review: 'confirmed', primary: true });
  const exerciseId = seedHistory(repos, bookId, node.id);
  await server.call('POST', '/v1/methods', { name: '计数期待', claim: '持续的声响承担期待', appliesWhen: '', notWhen: '声响和主线无关', explanation: '读者等它停下', source: { kind: 'manual' } });
  repos.viewStates.put({ key: 'scene-flow:x', positions: '{}', viewport: '{"x":0,"y":0,"zoom":1}', collapsed: '[]', filters: '{}' });
  repos.settings.putMany({ ui: JSON.stringify({ theme: 'light', typography: { fontSize: 19, lineHeight: 1.8, widthChars: 40 } }), defaultModelRef: JSON.stringify({ sourceId: 'source', modelId: 'fake-model' }), secretish: 'should-not-be-backed-up' });
  return { root, dataDir, server, bookId, nodeId: node.id, exerciseId };
}

it('搜索、手工取材和发送预览不启动自动同步，实际保存才通知同步服务', async () => {
  const {server} = await seeded();
  const write = vi.spyOn(server.boot.ctx.sync!,'touch').mockImplementation(() => {});
  const note = {id:randomUUID(),turnId:randomUUID(),revision:0,purpose:'collect',message:'渡口的船灯',
    chat:false,mode:'follow',branch:'',only:false,organize:false,exclude:[],sources:[]};
  expect((await server.call('POST','/v1/topic-directory',{query:'渡口',search:'conversation'})).status).toBe(200);
  expect((await server.call('POST','/v1/topic-excerpts',{query:'船灯',kind:'citation'})).status).toBe(200);
  expect((await server.call('POST','/v1/topics/resolve',[])).status).toBe(200);
  expect((await server.call('POST','/v1/topics/preview',note)).status).toBe(200);
  expect(write).not.toHaveBeenCalled();
  expect((await server.call('POST','/v1/topics',note)).status).toBe(200);
  expect(write).toHaveBeenCalledTimes(1);
  write.mockRestore();
});

describe('备份与恢复', () => {
  it('验收 1：备份是单文件，manifest 计数与实际一致；不含源文件路径、视图状态、设置表、搜索索引', async () => {
    const context = await seeded();
    const backup = await context.server.call<CreateBackupResponse>('POST', '/v1/backup');
    expect(backup.status).toBe(200);
    expect(backup.data.name).toMatch(/^inkframe-backup-\d{8}-\d{4}\.zip$/);
    expect(backup.data.path.startsWith(join(context.dataDir, '/'))).toBe(false);
    const files = readZip(readFileSync(backup.data.path));
    expect([...files.keys()]).toEqual(['manifest.json', 'workspace.db', 'settings.json']);
    const manifest = JSON.parse(files.get('manifest.json')!.toString('utf8')) as { counts: Record<string, number>; version: number; appVersion: string };
    expect(manifest.counts).toEqual(countRows(context.server.boot.ctx.repos.db));
    expect(manifest.counts.artifact_version).toBe(2);
    expect(Object.keys(manifest.counts).sort()).toEqual([...BACKUP_COUNTED].sort());
    const copy = join(context.root, 'inspect.db');
    writeFileSync(copy, files.get('workspace.db')!);
    const db = openSqlite(copy);
    expect(db.prepare('SELECT COUNT(*) FROM book WHERE source_path IS NOT NULL').pluck().get()).toBe(0);
    expect(db.prepare('SELECT COUNT(*) FROM view_state').pluck().get()).toBe(0);
    expect(db.prepare('SELECT COUNT(*) FROM settings').pluck().get()).toBe(0);
    expect(db.prepare("SELECT COUNT(*) FROM block_fts WHERE block_fts MATCH '数着'").pluck().get()).toBe(0);
    db.close();
    const settings = JSON.parse(files.get('settings.json')!.toString('utf8')) as Record<string, unknown>;
    expect(Object.keys(settings).sort()).toEqual(['appearance', 'defaultModelRef', 'reading']);
    expect(JSON.stringify(settings)).not.toContain('should-not-be-backed-up');
    const list = (await context.server.call<Array<{ name: string }>>('GET', '/v1/backups')).data;
    expect(list.map((item) => item.name)).toEqual([backup.data.name]);
  });

  it('验收 2、5：恢复到隔离目录——三项校验通过、当前工作区不变；删掉工作区后从备份恢复，全部数据回来', async () => {
    const context = await seeded();
    const repos = context.server.boot.ctx.repos;
    const story = startTurn(repos,{ id:crypto.randomUUID(),turnId:crypto.randomUUID(),revision:0,message:'无名故事的第一句话',
      chat:false,mode:'follow',purpose:'plan',branch:'可能甲',only:false,organize:false,sources:[],exclude:[] });
    const reference = repos.studioReferences.save(story.id,{ id:crypto.randomUUID(),revision:0,link:'https://example.org/view',keep:'天空的颜色',avoid:'' });
    repos.settings.putMany({ topicMemory: JSON.stringify({ enabled:true,home:true,allowed:[story.id],hidden:[] }) });
    const backup = (await context.server.call<CreateBackupResponse>('POST', '/v1/backup')).data;
    // 不得覆盖当前工作区，也不接受非空目录
    for (const targetDir of [context.dataDir, join(context.dataDir, 'nested')]) {
      const rejected = await context.server.call<{ error: { code: string } }>('POST', '/v1/restore', { backup: backup.name, targetDir });
      expect(rejected.status).toBe(400);
      expect(rejected.data.error.code).toBe('RESTORE_TARGET');
    }
    const occupied = join(context.root, 'occupied');
    mkdirSync(occupied);
    writeFileSync(join(occupied, 'x.txt'), 'x');
    expect((await context.server.call<{ error: { code: string } }>('POST', '/v1/restore', { backup: backup.name, targetDir: occupied })).data.error.code).toBe('RESTORE_TARGET');

    const before = readFileSync(join(context.dataDir, 'inkframe.db'));
    const target = join(context.root, 'restored-1');
    const report = (await context.server.call<RestoreReport>('POST', '/v1/restore', { backup: backup.name, targetDir: target })).data;
    expect(report.ok).toBe(true);
    expect(report.checks.map((check) => [check.id, check.ok])).toEqual([['unzip', true], ['integrity', true], ['coverage', true], ['counts', true]]);
    expect(JSON.parse(readFileSync(join(target, 'restore.json'), 'utf8')).status).toBe('restored');
    expect(readFileSync(join(context.dataDir, 'inkframe.db')).equals(before)).toBe(true);
    const counts = countRows(context.server.boot.ctx.repos.db);

    // 删掉整个工作区，只剩备份目录里的文件
    context.server.stop();
    rmSync(context.dataDir, { recursive: true, force: true });
    expect(existsSync(backup.path)).toBe(true);
    const restored = await serve(target);
    expect(countRows(restored.boot.ctx.repos.db)).toEqual(counts);
    expect(restored.boot.ctx.repos.topics.get(story.id)).toEqual(story);
    expect(restored.boot.ctx.repos.studioReferences.list(story.id)).toEqual([reference]);
    expect(restored.boot.ctx.repos.settings.getAll().topicMemory).toBeUndefined();
    // 搜索索引在恢复时重建；白名单设置写回
    expect((await restored.call<SearchHit[]>('GET', `/v1/books/${context.bookId}/search?q=${encodeURIComponent('数着什么')}`)).data.length).toBeGreaterThan(0);
    expect(((await restored.call<{ theme: string; typography: { fontSize: number } }>('GET', '/v1/settings')).data)).toMatchObject({ theme: 'light', typography: { fontSize: 19 } });
    expect(restored.boot.ctx.repos.settings.getAll()['secretish']).toBeUndefined();
  });

  it('备份被破坏：恢复不标记为已恢复，解压出的内容留着供排查', async () => {
    const context = await seeded();
    const backup = (await context.server.call<CreateBackupResponse>('POST', '/v1/backup')).data;
    const bytes = readFileSync(backup.path);
    bytes[Math.floor(bytes.length / 2)] ^= 0xff;
    const broken = join(context.root, 'broken.zip');
    writeFileSync(broken, bytes);
    const target = join(context.root, 'restored-broken');
    const report = (await context.server.call<RestoreReport>('POST', '/v1/restore', { backup: broken, targetDir: target })).data;
    expect(report.ok).toBe(false);
    expect(report.checks.some((check) => !check.ok)).toBe(true);
    expect(JSON.parse(readFileSync(join(target, 'restore.json'), 'utf8')).status).toBe('failed');
  });

  it('验收 7：数据库损坏时启动进入维护模式，原文件不动，只能看备份与恢复', async () => {
    const context = await seeded();
    await context.server.call('POST', '/v1/backup');
    context.server.stop();
    const file = join(context.dataDir, 'inkframe.db');
    for (const suffix of ['-wal', '-shm']) rmSync(`${file}${suffix}`, { force: true });
    const garbage = Buffer.alloc(8192, 0x5a);
    writeFileSync(file, garbage);
    expect(() => bootstrap(context.dataDir)).toThrow(WorkspaceCorruptError);
    const maintenance = bootstrapMaintenance(context.dataDir, 'file is not a database');
    await new Promise<void>((done) => maintenance.server.listen(0, '127.0.0.1', () => done()));
    cleanups.push(() => { maintenance.server.closeAllConnections(); maintenance.server.close(); });
    const base = `http://127.0.0.1:${(maintenance.server.address() as AddressInfo).port}`;
    const get = async <T>(path: string): Promise<T> => (await (await fetch(`${base}${path}`, { headers: { 'X-Inkframe-Token': maintenance.token } })).json()) as T;
    expect(await get<{ ok: boolean; state: string }>('/v1/health')).toMatchObject({ ok: false, state: 'corrupt' });
    expect(await get<WorkspaceStatus>('/v1/workspace')).toMatchObject({ state: 'corrupt', problem: { code: 'WORKSPACE_CORRUPT' } });
    expect((await get<unknown[]>('/v1/backups')).length).toBe(1);
    expect((await fetch(`${base}/v1/books`, { headers: { 'X-Inkframe-Token': maintenance.token } })).status).toBe(404);
    expect(readFileSync(file).equals(garbage)).toBe(true);
  });

  it('升级保护：数据版本比应用新时不打开、不修改，进入维护模式并提示升级', async () => {
    const context = await seeded();
    context.server.stop();
    const file = join(context.dataDir, 'inkframe.db');
    const db = openSqlite(file);
    db.prepare('INSERT INTO schema_migration (version, applied_at) VALUES (?, ?)').run(knownSchemaVersion() + 1, new Date().toISOString());
    db.close();
    const before = readFileSync(file);
    let caught: unknown;
    try { bootstrap(context.dataDir); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(WorkspaceCorruptError);
    expect((caught as WorkspaceCorruptError).code).toBe('WORKSPACE_TOO_NEW');
    expect(readFileSync(file).equals(before)).toBe(true);
    const maintenance = bootstrapMaintenance(context.dataDir, (caught as Error).message, 'WORKSPACE_TOO_NEW');
    await new Promise<void>((done) => maintenance.server.listen(0, '127.0.0.1', () => done()));
    cleanups.push(() => { maintenance.server.closeAllConnections(); maintenance.server.close(); });
    const base = `http://127.0.0.1:${(maintenance.server.address() as AddressInfo).port}`;
    const status = (await (await fetch(`${base}/v1/workspace`, { headers: { 'X-Inkframe-Token': maintenance.token } })).json()) as WorkspaceStatus;
    expect(status).toMatchObject({ state: 'corrupt', problem: { code: 'WORKSPACE_TOO_NEW' } });
  });

  it.each([14,15,16,17,18])('升级保护：从 v%i 先自动备份，再迁移；新库不备份', async (old) => {
    const context = await seeded();
    context.server.stop();
    const { backupDir } = workspaceDirs(context.dataDir);
    expect(existsSync(backupDir) ? readdirSync(backupDir).filter((name) => name.includes('pre-migrate')) : []).toEqual([]);
    const db = openSqlite(join(context.dataDir, 'inkframe.db'));
    db.prepare('DELETE FROM schema_migration WHERE version > ?').run(old);
    db.close();
    // 在临时测试库中还原旧版本的表结构，验证旧工作区升级。
    const raw = openSqlite(join(context.dataDir, 'inkframe.db'));
    raw.exec('DROP INDEX topic_directory; DROP INDEX topic_recall_active;');
    if (old < 18) raw.exec('DROP TABLE media_asset;');
    if (old < 17) raw.exec('DROP TABLE studio_reference;');
    if (old < 16) raw.exec('DROP TABLE topic; DROP TABLE topic_erasure;');
    if (old === 14) raw.exec('DROP INDEX idx_passage_offset; DROP TABLE reflection_dialogue; DROP TABLE reflection_revision; DROP TABLE reflection;');
    raw.close();
    const again = await serve(context.dataDir);
    const auto = readdirSync(backupDir).filter((name) => name.includes(`pre-migrate-v${old}`));
    expect(auto).toHaveLength(1);
    const listed = (await again.call<Array<{ name: string }>>('GET', '/v1/backups')).data;
    expect(listed.map((item) => item.name)).toContain(auto[0]);
    const files = readZip(readFileSync(join(backupDir, auto[0]!)));
    expect(files.has('workspace.db')).toBe(true);
  });
});

describe('导出、导入与诊断', () => {
  it('验收 3、4：导出 JSON 再导入到新工作区，结构、证据、练习版本全部回来；导出包里没有 Key、本机路径、日志、索引', async () => {
    const context = await seeded();
    const exported = (await context.server.call<ExportResult>('POST', '/v1/export', { format: 'json' })).data;
    const text = readFileSync(exported.path, 'utf8');
    for (const needle of [context.dataDir, context.root, FIXTURE, 'test-key', 'should-not-be-backed-up', 'block_fts', 'tool_call', 'source_path', '"sourceId":"source"', 'view_state']) expect(text).not.toContain(needle);
    expect(exported.counts).toMatchObject({ book: 1, node: 1, evidence: 1, artifact_version: 2, method: 1, attempt: 2 });

    const fresh = await serve(join(context.root, 'other'));
    // 先占掉一些 block id，验证导入时整体平移
    const inspected = inspectFile(fresh.boot.ctx, { path: resolve(__dirname, '../../../fixtures/synthetic/gb18030-5ch.txt'), charset: 'auto' });
    commitInspection(fresh.boot.ctx, inspected.token, inspected.chapters);
    const imported = await fresh.call<ImportResult>('POST', '/v1/import', { path: exported.path });
    expect(imported.status).toBe(200);
    expect(imported.data.bookIds).toEqual([context.bookId]);
    const source = context.server.boot.ctx.repos;
    const target = fresh.boot.ctx.repos;
    expect(target.chapters.list(context.bookId).map((chapter) => chapter.title)).toEqual(source.chapters.list(context.bookId).map((chapter) => chapter.title));
    const quote = (repos: typeof source) => repos.db.prepare('SELECT e.quote, e.char_start, e.char_end, b."offset" AS o FROM evidence e JOIN block b ON b.id = e.block_id WHERE e.node_id = ?').get(context.nodeId);
    expect(quote(target)).toEqual(quote(source));
    expect(target.db.prepare('SELECT COUNT(*) FROM artifact_version').pluck().get()).toBe(2);
    expect(target.db.prepare('SELECT COUNT(*) FROM artifact_version WHERE frozen = 1').pluck().get()).toBe(1);
    expect((await fresh.call<SearchHit[]>('GET', `/v1/books/${context.bookId}/search?q=${encodeURIComponent('数着什么')}`)).data.length).toBeGreaterThan(0);
    // 再导入一次：重复，拒绝
    const again = await fresh.call<{ error: { code: string } }>('POST', '/v1/import', { path: exported.path });
    expect(again.status).toBe(409);
    expect(again.data.error.code).toBe('IMPORT_CONFLICT');

    const md = (await context.server.call<ExportResult>('POST', '/v1/export', { format: 'md', bookId: context.bookId })).data;
    const markdown = readFileSync(md.path, 'utf8');
    expect(markdown).toContain('#### 被数到的会是谁');
    expect(markdown).toContain('> 像有人在数着什么。');
    expect(markdown).toContain('**我的结论**：不停的计数是一个承诺');
    expect(markdown).not.toContain(context.dataDir);
    for (const fragment of ['他醒来时嘴里全是铁锈味。', '没写完的第二稿', '定稿', '开头保留了悬念', '留一点空白', '有人还在数数。']) {
      expect(markdown).toContain(fragment);
    }
    expect(target.practice.listRecoverable()).toHaveLength(1);
  });

  it('验收 6：诊断只有事件、码、耗时、计数、版本号，没有正文与路径；导出前能看到将包含什么；可以关掉', async () => {
    const context = await seeded();
    await context.server.call('POST', '/v1/backup');
    const summary = (await context.server.call<DiagnosticsSummary>('GET', '/v1/diagnostics')).data;
    expect(summary.enabled).toBe(true);
    expect(summary.codes.map((item) => item.code)).toEqual(expect.arrayContaining(['import.read', 'import.decode', 'import.blocks', 'import.detect', 'import.commit', 'backup.create']));
    const exported = (await context.server.call<{ path: string; count: number }>('POST', '/v1/diagnostics/export')).data;
    const lines = readFileSync(exported.path, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines.length).toBe(exported.count);
    for (const line of lines) {
      expect(Object.keys(line).every((key) => ['t', 'code', 'ms', 'count', 'v'].includes(key))).toBe(true);
      expect(String(line.code)).toMatch(/^[a-z][a-z0-9_.]*(?::[A-Za-z0-9_]+)?$/);
    }
    const raw = readFileSync(exported.path, 'utf8');
    expect(raw).not.toMatch(/[\u4e00-\u9fff]/);
    expect(raw).not.toContain(context.root.replace(/\\/g, '\\\\'));
    await context.server.call('PUT', '/v1/diagnostics', { enabled: false });
    const count = diagEvents().length;
    await context.server.call('POST', '/v1/backup');
    expect(diagEvents().length).toBe(count);
    await context.server.call('PUT', '/v1/diagnostics', { enabled: true });
  });

  it('旧作答可导出，不进入最近工作、恢复点和复测，旧接口无法读写', async () => {
    const context = await seeded();
    const records = (await context.server.call<RecordsResponse>('GET', '/v1/records')).data;
    expect(records.recent.map((item) => item.kind)).toEqual(expect.arrayContaining(['run', 'method']));
    expect(records.recent.map(item => item.kind)).not.toContain('attempt');
    expect(records).not.toHaveProperty('retestable');
    for (const [verb, path] of [['GET', 'practice/recovery'], ['GET', 'exercises'], ['POST', 'exercises'], ['POST', 'attempts/id/submit'], ['POST', 'exercises/id/rewrite'], ['POST', 'attempts/id/feedback/retry'], ['PUT', 'attempts/id/review']] as const) {
      expect((await context.server.call(verb, '/v1/' + path)).status).toBe(410);
    }
    expect(context.server.boot.ctx.repos.practice.listRecoverable()).toHaveLength(1);
    expect(records.recovery).toEqual([]);
  });
});
