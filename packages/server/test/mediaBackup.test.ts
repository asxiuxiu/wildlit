import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createRepos, openSqlite } from '@inkframe/db';
import { bootstrap } from '../src/main';
import { startTurn } from '../src/services/topics';
import { createBackup, createBackupSync, listBackups, restoreBackup } from '../src/workspace/backup';
import { openWorkspaceArchive, packWorkspace, readZip, writeZip } from '../src/workspace/zip';

const cleanups:Array<() => void> = [];
afterEach(() => { for (const fn of cleanups.splice(0).reverse()) fn(); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(),'wildlit-backup-'));
  cleanups.push(() => rmSync(root,{ recursive:true,force:true }));
  const boot = bootstrap(join(root,'workspace'));
  cleanups.push(boot.close);
  return { root,ctx:boot.ctx };
}

it('大媒体数据库手动和升级备份均逐块写入，恢复保留媒体内容，清除本机模型配置', async () => {
  const { root,ctx } = fixture();
  const { repos } = ctx;
  const topic = startTurn(repos,{ id:randomUUID(),turnId:randomUUID(),revision:0,message:'鲸鸣车站',
    chat:false,mode:'follow',purpose:'plan',branch:'',only:false,organize:false,sources:[],exclude:[] });
  const payload = Buffer.alloc(5 * 1024 * 1024 + 221,0x63);
  const item = repos.media.add({
    id:randomUUID(),topicId:topic.id,kind:'video',name:'模拟影像',model:'sample',tool:'',mime:'video/mp4',
    bytes:payload.length,createdAt:new Date().toISOString(),profileId:randomUUID(),revision:1,prompt:'天快亮了',
  },payload);
  repos.settings.putMany({ mediaProfiles:JSON.stringify([{ endpoint:'https://private.invalid',secret:randomUUID() }]) });
  const backups = [await createBackup(repos.db,ctx),createBackupSync(repos.db,ctx,'pre-migrate-v17')];
  expect(listBackups(ctx)).toHaveLength(2);
  for (const [i,backup] of backups.entries()) {
    expect(backup.size).toBeGreaterThan(payload.length);
    const targetDir = join(root,'restored-' + i);
    const report = await restoreBackup(ctx,{ backup:backup.name,targetDir });
    expect(report.ok).toBe(true);
    const db = openSqlite(join(targetDir,'inkframe.db'));
    try {
      const copy = createRepos(db);
      expect(copy.settings.getAll().mediaProfiles).toBeUndefined();
      const restored = copy.media.get(topic.id,item.id)!;
      expect(restored.asset).toEqual(item);
      expect(restored.payload.equals(payload)).toBe(true);
    } finally { db.close(); }
    expect(readFileSync(backup.path).includes('private.invalid')).toBe(false);
  }
  expect(readdirSync(ctx.backupDir)).toHaveLength(2);

  // 不变更目录和 manifest，仅损坏视频。列表读取清单仍成功，真正恢复必须校验整个数据库。
  const damaged = backups[0]!;
  const fd = openSync(damaged.path,'r+');
  try { writeSync(fd,Buffer.alloc(8192,0x45),0,8192,Math.floor(damaged.size/2)); }
  finally { closeSync(fd); }
  expect(listBackups(ctx).find(row => row.name === damaged.name)?.counts?.media_asset).toBe(1);
  const bad = await restoreBackup(ctx,{ backup:damaged.path,targetDir:join(root,'damaged') });
  expect(bad.ok).toBe(false);
  expect(bad.checks[0]?.ok).toBe(false);
  expect(existsSync(join(bad.targetDir,'inkframe.db'))).toBe(false);
  expect(existsSync(join(bad.targetDir,'inkframe.db.partial'))).toBe(false);
});

it('ZIP64 扩展长度、尾部目录和按流还原可在小文件夹具上验证', async () => {
  const { root } = fixture();
  const input = join(root,'input.db');
  const file = join(root,'archive.zip');
  const output = join(root,'output.db');
  const data = Buffer.alloc(2 * 1024 * 1024 + 9,0x08);
  writeFileSync(input,data);
  const meta = Buffer.from('{"version":1}');
  const settings = Buffer.from('{}');
  expect([...packWorkspace(file,input,meta,settings,true)]).toHaveLength(3);
  const archive = openWorkspaceArchive(file);
  try {
    expect(archive.metadata('manifest.json')).toEqual(meta);
    expect(archive.metadata('settings.json')).toEqual(settings);
    await archive.extract(output);
    expect(readFileSync(output).equals(data)).toBe(true);
  } finally { archive.close(); }
  const bytes = readFileSync(file);
  expect(bytes.readUInt32LE(bytes.length-42)).toBe(0x07064b50);
  expect(readZip(bytes).get('workspace.db')?.equals(data)).toBe(true);
});

it.each(['index','settings'])('恢复末步 %s 写入失败时不可误标已恢复', async type => {
  const { root,ctx } = fixture();
  ctx.repos.settings.putMany({ ui:JSON.stringify({theme:'dark'}) });
  const backup = await createBackup(ctx.repos.db,ctx);
  const files = readZip(readFileSync(backup.path));
  const path = join(root,'copy.db');
  writeFileSync(path,files.get('workspace.db')!);
  const db = openSqlite(path);
  try {
    db.exec(type === 'index' ? 'DROP TABLE block_fts' : 'DROP TABLE settings');
  } finally { db.close(); }
  files.set('workspace.db',readFileSync(path));
  const file = join(root,'damaged.zip');
  writeFileSync(file,writeZip([...files].map(([name,data]) => ({ name,data }))));
  const report = await restoreBackup(ctx,{ backup:file });
  expect(report.ok).toBe(false);
  expect(report.checks.find(check => !check.ok)?.label).toContain('重建索引');
  expect(JSON.parse(readFileSync(join(report.targetDir,'restore.json'),'utf8')).status).toBe('failed');
});
