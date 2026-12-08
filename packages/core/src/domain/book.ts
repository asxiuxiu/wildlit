export type Charset = 'utf-8' | 'utf-16le' | 'utf-16be' | 'gb18030' | 'gbk';

export const CHARSET_LABELS: Record<Charset, string> = {
  'utf-8': 'UTF-8',
  'utf-16le': 'UTF-16LE',
  'utf-16be': 'UTF-16BE',
  gb18030: 'GB18030',
  gbk: 'GBK',
};

export interface Book {
  id: string;
  title: string;
  sourcePath: string | null;
  sourceSha256: string;
  charset: Charset;
  charCount: number;
  importedAt: string;
}
