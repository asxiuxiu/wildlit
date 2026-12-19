import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { openStore } from '@inkframe/db';
import type { SaveMediaProfile } from '@inkframe/shared';
import { bootstrap } from '../src/main';
import { createInMemoryBackend, deleteApiKey, setSecretsBackend } from '../src/secrets';
import { deleteMediaProfile, mediaProfiles, retryMediaKeyCleanup, saveMediaProfile } from '../src/services/media';

const cleanups:Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  setSecretsBackend(null);
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function fixture() {
  const dir = mkdtempSync(join(tmpdir(),'wildlit-keys-'));
  const repos = openStore(join(dir,'inkframe.db'));
  cleanups.push(() => rmSync(dir,{ recursive:true,force:true }),() => { if (repos.db.open) repos.db.close(); });
  const backend = createInMemoryBackend();
  setSecretsBackend(backend);
  const encrypt = backend.encryptApiKey;
  const writes = vi.spyOn(backend,'encryptApiKey');
  const deletes = vi.spyOn(backend,'deleteApiKey');
  const profile:SaveMediaProfile = { id:randomUUID(),revision:0,protocol:'openai',kind:'image',
    model:'paint',name:'绘图',endpoint:'https://example.invalid/v1',tool:'',promptKey:'prompt' };
  const save = (revision:number,apiKey?:string|null) => saveMediaProfile(repos,{ ...profile,revision,apiKey });
  const key = (i:number) => writes.mock.calls[i]![0];
  return { dir,repos,backend,encrypt,writes,deletes,profile,save,key };
}

it('桌面写入后丢失回执也清理新密文，旧服务仍可用，原始异常不外传', async () => {
  const { repos,backend,encrypt,writes,save,key } = fixture();
  await save(0,'first-synthetic-key');
  writes.mockImplementationOnce(async (id,value) => {
    await encrypt(id,value);
    throw new Error(value);
  });
  await expect(save(1,'lost-synthetic-key')).rejects.toThrow(/^无法使用本机安全存储/);
  expect(await backend.decryptApiKey(key(0))).toBe('first-synthetic-key');
  expect(await backend.hasApiKey(key(1))).toEqual({ maskedKey:null });
  expect(mediaProfiles(repos)[0]).toMatchObject({ revision:1,hasKey:true });
  expect(JSON.stringify(repos.settings.getAll())).not.toContain('synthetic-key');
  expect(repos.settings.getAll().mediaKeyCleanup).toBe('[]');
});

it('事务中途失败时回滚配置和旧凭证引用，清理未提交的新密文', async () => {
  const { repos,backend,save,key } = fixture();
  await save(0,'previous');
  const put = repos.settings.putMany.bind(repos.settings);
  vi.spyOn(repos.settings,'putMany').mockImplementation(values => {
    put(values);
    if (values.mediaProfiles) throw new Error('模拟写入失败');
  });
  await expect(save(1,'replacement')).rejects.toThrow('模拟写入失败');
  expect(mediaProfiles(repos)[0]).toMatchObject({ revision:1,hasKey:true });
  expect(await backend.decryptApiKey(key(0))).toBe('previous');
  expect(await backend.hasApiKey(key(1))).toEqual({ maskedKey:null });
  expect(repos.settings.getAll().mediaKeyCleanup).toBe('[]');
});

it('并发写入期间不误清正在写入的密钥，冲突后只保留胜出的版本', async () => {
  const { repos,backend,encrypt,writes,save,key } = fixture();
  let finish!:() => void;
  const wait = new Promise<void>(resolve => { finish = resolve; });
  writes.mockImplementationOnce(async (id,value) => {
    const result = await encrypt(id,value);
    await wait;
    return result;
  });
  const first = save(0,'delayed');
  await save(0,'current');
  expect(await backend.decryptApiKey(key(0))).toBe('delayed');
  finish();
  await expect(first).rejects.toMatchObject({ status:409 });
  expect(await backend.hasApiKey(key(0))).toEqual({ maskedKey:null });
  expect(await backend.decryptApiKey(key(1))).toBe('current');
  expect(repos.settings.getAll().mediaKeyCleanup).toBe('[]');
});

it('旧密文删除失败时保留可重试的记录，下一次保存和重启都会清理', async () => {
  const { dir,repos,backend,deletes,profile,save,key } = fixture();
  await save(0,'previous');
  deletes.mockRejectedValueOnce(new Error('暂时被锁定'));
  await expect(save(1,'current')).resolves.toMatchObject({ revision:2,hasKey:true });
  expect(await backend.decryptApiKey(key(0))).toBe('previous');
  expect(JSON.parse(repos.settings.getAll().mediaKeyCleanup!)).toHaveLength(1);
  await save(2);
  expect(await backend.hasApiKey(key(0))).toEqual({ maskedKey:null });
  expect(await backend.decryptApiKey(key(1))).toBe('current');
  setSecretsBackend(null);
  await expect(deleteApiKey('chat-source')).resolves.toBeUndefined();
  await deleteMediaProfile(repos,profile.id,3);
  expect(mediaProfiles(repos)).toEqual([]);
  expect(JSON.parse(repos.settings.getAll().mediaKeyCleanup!)).toHaveLength(1);
  repos.db.close();
  setSecretsBackend(backend);
  const boot = bootstrap(dir);
  cleanups.push(boot.close);
  await vi.waitFor(() => expect(boot.ctx.repos.settings.getAll().mediaKeyCleanup).toBe('[]'));
  expect(await backend.hasApiKey(key(1))).toEqual({ maskedKey:null });
});

it('同一安全存储中的工作区副本清理凭证时，原工作区密钥和聊天密钥保持有效', async () => {
  const { dir,repos,backend,profile,save,key } = fixture();
  await save(0,'original');
  await backend.encryptApiKey('chat-source','chat');
  const settings = repos.settings.getAll();
  const id = JSON.parse(settings.mediaProfiles!)[0].secret;
  repos.settings.putMany({ mediaKeyCleanup:JSON.stringify([id]) });
  await retryMediaKeyCleanup(repos);
  const copy = openStore(join(dir,'copy.db'));
  cleanups.push(() => copy.db.close());
  copy.settings.putMany(settings);
  await deleteMediaProfile(copy,profile.id,1);
  expect(await backend.decryptApiKey(key(0))).toBe('original');
  expect(await backend.decryptApiKey('chat-source')).toBe('chat');
  await save(1,null);
  expect(await backend.hasApiKey(key(0))).toEqual({ maskedKey:null });
  expect(await backend.decryptApiKey('chat-source')).toBe('chat');
});
