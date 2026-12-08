import type { Charset } from '../domain/book';

export interface DecodedText {
  text: string;
  charset: Charset;
  /** U+FFFD 的个数：无法解码的字节数近似值 */
  replacementCount: number;
  hadBom: boolean;
  decodedBy: 'bom' | 'strict-utf8' | 'fallback';
}

const UTF8_BOM = [0xef, 0xbb, 0xbf];

function startsWith(bytes: Uint8Array, prefix: number[], offset = 0): boolean {
  if (bytes.length < offset + prefix.length) return false;
  return prefix.every((byte, i) => bytes[offset + i] === byte);
}

/** BOM 优先；无 BOM 先严格试 UTF-8，失败回退 GB18030。 */
export function detectCharset(bytes: Uint8Array): { charset: Charset; hadBom: boolean } {
  if (startsWith(bytes, UTF8_BOM)) return { charset: 'utf-8', hadBom: true };
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { charset: 'utf-16le', hadBom: true };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { charset: 'utf-16be', hadBom: true };
  }

  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { charset: 'utf-8', hadBom: false };
  } catch {
    return { charset: 'gb18030', hadBom: false };
  }
}

function bomLength(bytes: Uint8Array, charset: Charset, hadBom: boolean): number {
  if (!hadBom) return 0;
  if (charset === 'utf-8') return 3;
  return 2;
}

export function countReplacement(text: string): number {
  let count = 0;
  let index = text.indexOf('\uFFFD');
  while (index !== -1) {
    count += 1;
    index = text.indexOf('\uFFFD', index + 1);
  }
  return count;
}

/**
 * 解码整本正文。`charset` 传 'auto' 或省略时走检测。
 * 无论 UTF-16 还是 GB18030，BOM 都不进入正文。
 */
export function decodeText(bytes: Uint8Array, charset: Charset | 'auto' = 'auto'): DecodedText {
  const detected = detectCharset(bytes);
  const chosen: Charset = charset === 'auto' ? detected.charset : charset;
  const hadBom =
    detected.hadBom &&
    (chosen === detected.charset ||
      (chosen === 'utf-8' && detected.charset === 'utf-8'));

  const body = bytes.subarray(bomLength(bytes, chosen, hadBom));

  let text: string;
  try {
    text = new TextDecoder(chosen).decode(body);
  } catch {
    // 驱动不认识该标签时（理论上不会发生），回退 GB18030
    text = new TextDecoder('gb18030').decode(body);
    return {
      text,
      charset: 'gb18030',
      replacementCount: countReplacement(text),
      hadBom: false,
      decodedBy: 'fallback',
    };
  }

  return {
    text,
    charset: chosen,
    replacementCount: countReplacement(text),
    hadBom,
    decodedBy: detected.hadBom ? 'bom' : charset === 'auto' ? 'strict-utf8' : 'fallback',
  };
}

/** CRLF / CR 归一为 LF；保留 U+3000 缩进。 */
export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}
