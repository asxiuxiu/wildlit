import { describe, expect, it } from 'vitest';
import { decodeText, detectCharset, normalizeNewlines } from '../src';

function gb18030Bytes(text: string): Uint8Array {
  // 测试里不引第三方编码库：覆盖用到的几个字足够
  const table: Record<string, number[]> = {
    中: [0xd6, 0xd0],
    文: [0xce, 0xc4],
    极: [0xbc, 0xab],
    道: [0xb5, 0xc0],
  };
  const bytes: number[] = [];
  for (const char of text) {
    if (char === '\n') bytes.push(0x0a);
    else if (table[char]) bytes.push(...table[char]!);
    else bytes.push(0x3f);
  }
  return new Uint8Array(bytes);
}

describe('charset', () => {
  it('无 BOM 的 UTF-8 严格解码成功', () => {
    const bytes = new TextEncoder().encode('第一章 血河\n　　夜色像一层浸了油的布。');
    expect(detectCharset(bytes)).toEqual({ charset: 'utf-8', hadBom: false });
    const decoded = decodeText(bytes);
    expect(decoded.charset).toBe('utf-8');
    expect(decoded.replacementCount).toBe(0);
    expect(decoded.text.startsWith('第一章')).toBe(true);
  });

  it('UTF-8 BOM 被剥离', () => {
    const body = new TextEncoder().encode('极道天魔');
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...body]);
    const decoded = decodeText(bytes);
    expect(decoded.charset).toBe('utf-8');
    expect(decoded.hadBom).toBe(true);
    expect(decoded.text).toBe('极道天魔');
  });

  it('UTF-16LE BOM 被识别并剥离', () => {
    const text = '极道天魔';
    const bytes = new Uint8Array(2 + text.length * 2);
    bytes[0] = 0xff;
    bytes[1] = 0xfe;
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      bytes[2 + i * 2] = code & 0xff;
      bytes[3 + i * 2] = code >> 8;
    }
    const decoded = decodeText(bytes);
    expect(decoded.charset).toBe('utf-16le');
    expect(decoded.text).toBe(text);
    expect(decoded.replacementCount).toBe(0);
  });

  it('非法 UTF-8 回退 GB18030', () => {
    const bytes = gb18030Bytes('中文极道');
    expect(detectCharset(bytes).charset).toBe('gb18030');
    const decoded = decodeText(bytes);
    expect(decoded.charset).toBe('gb18030');
    expect(decoded.text).toBe('中文极道');
  });

  it('手动指定编码时按指定编码解码', () => {
    const bytes = gb18030Bytes('中文');
    const decoded = decodeText(bytes, 'gb18030');
    expect(decoded.text).toBe('中文');
  });

  it('无法解码的字节计入替换字符', () => {
    const bytes = new Uint8Array([0xd6, 0xd0, 0x80, 0x0a]);
    const decoded = decodeText(bytes, 'utf-8');
    expect(decoded.replacementCount).toBeGreaterThan(0);
  });

  it('换行归一保留 U+3000', () => {
    expect(normalizeNewlines('a\r\nb\rc\n\u3000d')).toBe('a\nb\nc\n\u3000d');
  });
});
