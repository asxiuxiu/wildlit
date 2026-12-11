import { describe, expect, it } from 'vitest';
import {
  buildKeyFile, decryptFile, encryptFile, formatRecoveryCode, keyId, newRecoveryCode, parseRecoveryCode, randomKey, rewrapPassphrase,
  SyncCryptoError, unlockWithPassphrase, unlockWithRecovery,
} from '../src/sync/crypto';
import { mergeRows, rowHash, type ForeignKey, type Row } from '../src/sync/merge';

const FAST = { N: 2 ** 10, r: 8, p: 1 };

describe('同步加密', () => {
  it('文件加解密往返；换路径（AAD）、篡改、换密钥都解不开', () => {
    const dek = randomKey();
    const plain = Buffer.from(JSON.stringify({ text: '他醒来时嘴里全是铁锈味。'.repeat(200) }));
    const sealed = encryptFile(dek, 'books/abc/data.enc', plain);
    expect(sealed.subarray(0, 4).toString('ascii')).toBe('IFS1');
    expect(sealed.length).toBeLessThan(plain.length);
    expect(decryptFile(dek, 'books/abc/data.enc', sealed).equals(plain)).toBe(true);
    expect(() => decryptFile(dek, 'books/xyz/data.enc', sealed)).toThrow(SyncCryptoError);
    const tampered = Buffer.from(sealed);
    tampered[20] = (tampered[20] ?? 0) ^ 1;
    expect(() => decryptFile(dek, 'books/abc/data.enc', tampered)).toThrow(SyncCryptoError);
    expect(() => decryptFile(randomKey(), 'books/abc/data.enc', sealed)).toThrow(SyncCryptoError);
    expect(() => decryptFile(dek, 'books/abc/data.enc', Buffer.from('nope'))).toThrow(SyncCryptoError);
  });

  it('默认 scrypt 参数（N=2^17）能派生，不会超出内存上限', async () => {
    const dek = randomKey();
    const recovery = newRecoveryCode();
    const file = await buildKeyFile(dek, 'correct horse', recovery.bytes, 13);
    expect(file.passphrase.N).toBe(2 ** 17);
    expect((await unlockWithPassphrase(file, 'correct horse')).equals(dek)).toBe(true);
  });

  it('口令与恢复码都能解开数据密钥；错误口令、错误恢复码被拒；改口令后旧口令失效、恢复码仍有效', async () => {
    const dek = randomKey();
    const recovery = newRecoveryCode();
    const file = await buildKeyFile(dek, 'correct horse', recovery.bytes, 13, FAST);
    expect(file.keyId).toBe(keyId(dek));
    expect(JSON.stringify(file)).not.toContain(dek.toString('base64'));
    expect((await unlockWithPassphrase(file, 'correct horse')).equals(dek)).toBe(true);
    await expect(unlockWithPassphrase(file, 'wrong horse')).rejects.toThrow(SyncCryptoError);
    expect(unlockWithRecovery(file, recovery.code).equals(dek)).toBe(true);
    expect(() => unlockWithRecovery(file, newRecoveryCode().code)).toThrow(SyncCryptoError);
    expect(() => unlockWithRecovery(file, 'ABCD')).toThrow(SyncCryptoError);
    const changed = await rewrapPassphrase(file, dek, 'battery staple', FAST);
    await expect(unlockWithPassphrase(changed, 'correct horse')).rejects.toThrow(SyncCryptoError);
    expect((await unlockWithPassphrase(changed, 'battery staple')).equals(dek)).toBe(true);
    expect(unlockWithRecovery(changed, recovery.code).equals(dek)).toBe(true);
  });

  it('恢复码：8 组 4 位 Crockford Base32，解析容忍大小写、空格、I/L/O', () => {
    const { code, bytes } = newRecoveryCode();
    expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(parseRecoveryCode(code)?.equals(bytes)).toBe(true);
    expect(parseRecoveryCode(` ${code.toLowerCase().replace(/-/g, ' ')} `)?.equals(bytes)).toBe(true);
    const zeros = formatRecoveryCode(Buffer.alloc(20));
    expect(parseRecoveryCode(zeros.replace(/0/g, 'O'))?.equals(Buffer.alloc(20))).toBe(true);
    expect(parseRecoveryCode('1111')).toBeNull();
    expect(parseRecoveryCode(code.replace(/^./, 'U'))).toBeNull();
  });
});

const row = (id: string, value: string, updated = '2026-01-01T00:00:00Z'): Row => ({ id, value, updated_at: updated });
const base = (rows: Record<string, Row>): Record<string, string> => Object.fromEntries(Object.entries(rows).map(([key, value]) => [key, rowHash(value)]));

describe('三方合并', () => {
  const a = row('a', 'base');
  const start = { t: base({ a }) };

  it('没变 / 没变：不动', () => {
    const result = mergeRows({ base: start, local: { t: { a } }, remote: { t: { a } } });
    expect(result.merged.t).toEqual({ a });
    expect(result).toMatchObject({ pulled: 0, pushed: 0, conflicts: 0, risky: false });
  });

  it('改了 / 没变：用本机；没变 / 改了：用云端', () => {
    const local = row('a', 'local');
    expect(mergeRows({ base: start, local: { t: { a: local } }, remote: { t: { a } } })).toMatchObject({ merged: { t: { a: local } }, pushed: 1, pulled: 0 });
    const remote = row('a', 'remote');
    expect(mergeRows({ base: start, local: { t: { a } }, remote: { t: { a: remote } } })).toMatchObject({ merged: { t: { a: remote } }, pushed: 0, pulled: 1, risky: false });
  });

  it('两边改成一样：用这个值，不算冲突', () => {
    const same = row('a', 'same');
    expect(mergeRows({ base: start, local: { t: { a: same } }, remote: { t: { a: { ...same } } } })).toMatchObject({ merged: { t: { a: same } }, conflicts: 0, pushed: 0, pulled: 0 });
  });

  it('两边改得不同：较新的胜出；时间相同或没有时间用本机；计一处冲突', () => {
    const older = row('a', 'local', '2026-02-01T00:00:00Z');
    const newer = row('a', 'remote', '2026-03-01T00:00:00Z');
    expect(mergeRows({ base: start, local: { t: { a: older } }, remote: { t: { a: newer } } })).toMatchObject({ merged: { t: { a: newer } }, conflicts: 1 });
    expect(mergeRows({ base: start, local: { t: { a: newer } }, remote: { t: { a: older } } })).toMatchObject({ merged: { t: { a: newer } }, conflicts: 1 });
    const untimedBase = { t: base({ a: { id: 'a', v: 0 } }) };
    expect(mergeRows({ base: untimedBase, local: { t: { a: { id: 'a', v: 1 } } }, remote: { t: { a: { id: 'a', v: 2 } } } }).merged.t?.a).toEqual({ id: 'a', v: 1 });
  });

  it('删了 / 没变：删除；没变 / 删了：删除', () => {
    expect(mergeRows({ base: start, local: { t: {} }, remote: { t: { a } } })).toMatchObject({ merged: { t: {} }, pushed: 1 });
    expect(mergeRows({ base: start, local: { t: { a } }, remote: { t: {} } })).toMatchObject({ merged: { t: {} }, pulled: 1, risky: true });
  });

  it('删了 / 改了：保留云端；改了 / 删了：保留本机', () => {
    const remote = row('a', 'remote');
    expect(mergeRows({ base: start, local: { t: {} }, remote: { t: { a: remote } } }).merged.t).toEqual({ a: remote });
    const local = row('a', 'local');
    expect(mergeRows({ base: start, local: { t: { a: local } }, remote: { t: {} } }).merged.t).toEqual({ a: local });
  });

  it('没有基线：两边各自新增的都保留；同键不同值按时间', () => {
    const result = mergeRows({ base: {}, local: { t: { x: row('x', '1') } }, remote: { t: { y: row('y', '2') } } });
    expect(Object.keys(result.merged.t ?? {}).sort()).toEqual(['x', 'y']);
  });

  it('云端过期（rev 比基线旧）：以本机为准，不让旧数据覆盖新数据', () => {
    const local = row('a', 'local');
    const result = mergeRows({ base: start, local: { t: { a: local } }, remote: { t: { a: row('a', 'old') } }, remoteStale: true });
    expect(result.merged.t).toEqual({ a: local });
  });

  it('只在云端保留的行（基线带 !）：本机没有不算删除', () => {
    const held = { t: { a: `!${rowHash(a)}` } };
    expect(mergeRows({ base: held, local: { t: {} }, remote: { t: { a } } })).toMatchObject({ merged: { t: { a } }, pushed: 0, pulled: 0 });
  });

  it('外键修复：父行被另一边删了就恢复；两边都没有父行，子行删除或置空', () => {
    const fks: ForeignKey[] = [{ table: 'child', column: 'parent_id', parent: 'parent' }, { table: 'note', column: 'parent_id', parent: 'parent', onMissing: 'null' }];
    const parent = { id: 'p', name: 'p' };
    const child = { id: 'c', parent_id: 'p', v: 1 };
    const changedChild = { ...child, v: 2 };
    const baseRows = { parent: base({ p: parent }), child: base({ c: child }) };
    // 本机删了父行（级联删了子行），云端改了子行：子行保留，父行恢复
    const restored = mergeRows({ base: baseRows, local: { parent: {}, child: {} }, remote: { parent: { p: parent }, child: { c: changedChild } }, foreignKeys: fks });
    expect(restored.merged).toMatchObject({ parent: { p: parent }, child: { c: changedChild } });
    // 父行两边都没有：子行跟着删除；可置空的列置空
    const orphan = mergeRows({ base: {}, local: { child: { c: child }, note: { n: { id: 'n', parent_id: 'p' } } }, remote: {}, foreignKeys: fks });
    expect(orphan.merged.child).toEqual({});
    expect(orphan.merged.note).toEqual({ n: { id: 'n', parent_id: null } });
  });
});
