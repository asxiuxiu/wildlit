import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, scrypt as scryptCb } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';

/**
 * 同步加密（SYNC.md 第四节）：数据密钥（DEK）加密所有文件；口令用 scrypt、恢复码用 HKDF 派生包装密钥。
 * 文件格式：IFS1 + 12 字节 nonce + 密文 + 16 字节 tag；AAD = 文件路径|密钥指纹。
 */

const MAGIC = Buffer.from('IFS1', 'ascii');
const NONCE = 12;
const TAG = 16;

export interface ScryptParams { N: number; r: number; p: number }
export const SCRYPT_DEFAULT: ScryptParams = { N: 2 ** 17, r: 8, p: 1 };

export class SyncCryptoError extends Error {}

export function randomKey(): Buffer {
  return randomBytes(32);
}

/** 密钥指纹：设备拿它判断云端是否换了密钥 */
export function keyId(dek: Buffer): string {
  return createHmac('sha256', dek).update('inkframe-key-id').digest('hex').slice(0, 16);
}

export function derivePassphraseKey(passphrase: string, salt: Buffer, params: ScryptParams): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // scrypt 需要约 128·N·r 字节内存，默认上限 32MB 不够
    scryptCb(passphrase.normalize('NFKC'), salt, 32, { ...params, maxmem: 256 * 1024 * 1024 + 128 * params.N * params.r }, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

export function deriveRecoveryKey(code: Buffer, salt: Buffer): Buffer {
  return Buffer.from(hkdfSync('sha256', code, salt, 'inkframe-recovery', 32));
}

function seal(key: Buffer, plain: Buffer, aad: string): Buffer {
  const nonce = randomBytes(NONCE);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([nonce, body, cipher.getAuthTag()]);
}

function open(key: Buffer, sealed: Buffer, aad: string): Buffer {
  if (sealed.length < NONCE + TAG) throw new SyncCryptoError('密文太短');
  const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, NONCE));
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(sealed.subarray(sealed.length - TAG));
  try {
    return Buffer.concat([decipher.update(sealed.subarray(NONCE, sealed.length - TAG)), decipher.final()]);
  } catch {
    throw new SyncCryptoError('解密失败：密钥不对或文件被改动');
  }
}

export function wrapKey(wrapping: Buffer, dek: Buffer, id: string): string {
  return seal(wrapping, dek, `inkframe-dek|${id}`).toString('base64');
}

export function unwrapKey(wrapping: Buffer, wrapped: string, id: string): Buffer {
  const dek = open(wrapping, Buffer.from(wrapped, 'base64'), `inkframe-dek|${id}`);
  if (dek.length !== 32 || keyId(dek) !== id) throw new SyncCryptoError('密钥指纹不一致');
  return dek;
}

export function encryptFile(dek: Buffer, path: string, plain: Buffer): Buffer {
  return Buffer.concat([MAGIC, seal(dek, gzipSync(plain), `${path}|${keyId(dek)}`)]);
}

export function decryptFile(dek: Buffer, path: string, data: Buffer): Buffer {
  if (data.length < MAGIC.length || !data.subarray(0, MAGIC.length).equals(MAGIC)) throw new SyncCryptoError('无法识别象外同步文件，请检查文件和应用版本');
  const zipped = open(dek, data.subarray(MAGIC.length), `${path}|${keyId(dek)}`);
  try {
    return gunzipSync(zipped);
  } catch {
    throw new SyncCryptoError('解压失败');
  }
}

/* ---------- 恢复码：20 字节，Crockford Base32，8 组 × 4 位 ---------- */

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function newRecoveryCode(): { code: string; bytes: Buffer } {
  const bytes = randomBytes(20);
  return { code: formatRecoveryCode(bytes), bytes };
}

export function formatRecoveryCode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out.match(/.{1,4}/g)!.join('-');
}

/** 容错：大小写、空格与连字符、I/L→1、O→0 都接受；长度不对返回 null */
export function parseRecoveryCode(input: string): Buffer | null {
  const clean = input.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  if (clean.length !== 32) return null;
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) return null;
    value = ((value << 5) | index) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return out.length === 20 ? Buffer.from(out) : null;
}

/* ---------- inkframe-sync.json：明文的密钥包装信息 ---------- */

export interface KeyFile {
  format: number;
  keyId: string;
  passphrase: { kdf: 'scrypt'; salt: string; N: number; r: number; p: number; wrapped: string };
  recovery: { kdf: 'hkdf-sha256'; salt: string; wrapped: string };
  /** 写入者的数据库版本 */
  schema: number;
  updatedAt: string;
}

export async function buildKeyFile(dek: Buffer, passphrase: string, recovery: Buffer, schema: number, params: ScryptParams = SCRYPT_DEFAULT): Promise<KeyFile> {
  const id = keyId(dek);
  const salt = randomBytes(16);
  const rsalt = randomBytes(16);
  const wrapping = await derivePassphraseKey(passphrase, salt, params);
  return {
    format: 1,
    keyId: id,
    passphrase: { kdf: 'scrypt', salt: salt.toString('base64'), ...params, wrapped: wrapKey(wrapping, dek, id) },
    recovery: { kdf: 'hkdf-sha256', salt: rsalt.toString('base64'), wrapped: wrapKey(deriveRecoveryKey(recovery, rsalt), dek, id) },
    schema,
    updatedAt: new Date().toISOString(),
  };
}

/** 只换口令那一层包装，恢复码那一层不动 */
export async function rewrapPassphrase(file: KeyFile, dek: Buffer, passphrase: string, params: ScryptParams = SCRYPT_DEFAULT): Promise<KeyFile> {
  const salt = randomBytes(16);
  const wrapping = await derivePassphraseKey(passphrase, salt, params);
  return { ...file, passphrase: { kdf: 'scrypt', salt: salt.toString('base64'), ...params, wrapped: wrapKey(wrapping, dek, file.keyId) }, updatedAt: new Date().toISOString() };
}

export function rewrapRecovery(file: KeyFile, dek: Buffer, recovery: Buffer): KeyFile {
  const rsalt = randomBytes(16);
  return { ...file, recovery: { kdf: 'hkdf-sha256', salt: rsalt.toString('base64'), wrapped: wrapKey(deriveRecoveryKey(recovery, rsalt), dek, file.keyId) }, updatedAt: new Date().toISOString() };
}

export async function unlockWithPassphrase(file: KeyFile, passphrase: string): Promise<Buffer> {
  const { salt, N, r, p, wrapped } = file.passphrase;
  const wrapping = await derivePassphraseKey(passphrase, Buffer.from(salt, 'base64'), { N, r, p });
  return unwrapKey(wrapping, wrapped, file.keyId);
}

export function unlockWithRecovery(file: KeyFile, code: string): Buffer {
  const bytes = parseRecoveryCode(code);
  if (!bytes) throw new SyncCryptoError('恢复码格式不对');
  return unwrapKey(deriveRecoveryKey(bytes, Buffer.from(file.recovery.salt, 'base64')), file.recovery.wrapped, file.keyId);
}
