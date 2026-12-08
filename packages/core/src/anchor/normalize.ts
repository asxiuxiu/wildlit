export interface NormalizedText {
  text: string;
  /** map[i] = 归一化文本第 i 个字符在原文里的下标；map[len] = 原文长度 */
  map: number[];
}

const PUNCT_MAP: Record<string, string> = {
  '\u3002': '.',
  '\u3001': ',',
  '\u300a': '<',
  '\u300b': '>',
  '\u300c': '"',
  '\u300d': '"',
  '\u300e': '"',
  '\u300f': '"',
  '\u3010': '[',
  '\u3011': ']',
  '\u3014': '(',
  '\u3015': ')',
  '\u2018': "'",
  '\u2019': "'",
  '\u201c': '"',
  '\u201d': '"',
  '\u2014': '-',
  '\u00a0': ' ',
  '\u3000': ' ',
};

function isZeroWidth(code: number): boolean {
  return (
    code === 0xfeff ||
    (code >= 0x200b && code <= 0x200f) ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2060 && code <= 0x2064)
  );
}

/**
 * 引文归一化：全角标点转半角、NBSP/U+3000 转空格、去零宽字符。
 * 逐字符 1:1，因此归一化命中可以精确回填原文偏移。
 */
export function normalizeForMatch(input: string): NormalizedText {
  const chars: string[] = [];
  const map: number[] = [];

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i]!;
    const code = char.charCodeAt(0);
    if (isZeroWidth(code)) continue;

    let out = char;
    if (char in PUNCT_MAP) {
      out = PUNCT_MAP[char]!;
    } else if (code >= 0xff01 && code <= 0xff5e) {
      out = String.fromCharCode(code - 0xfee0);
    }

    chars.push(out);
    map.push(i);
  }

  map.push(input.length);
  return { text: chars.join(''), map };
}

/** 去掉引文首尾的空白（含 U+3000），用于匹配。 */
export function trimQuote(quote: string): string {
  return quote.replace(/^[\s\u3000]+|[\s\u3000]+$/g, '');
}
