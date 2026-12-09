/** AI 在讨论里引用原文的标记：[[逐字原文]]。回复结束后逐个定位，失败的降级为「未定位」。 */
export const QUOTE_OPEN = '[[';
export const QUOTE_CLOSE = ']]';

export interface ExtractedQuote {
  quote: string;
  /** 在原文本中的起止（含标记） */
  start: number;
  end: number;
}

export function extractQuotes(text: string): ExtractedQuote[] {
  const found: ExtractedQuote[] = [];
  let from = 0;
  for (;;) {
    const start = text.indexOf(QUOTE_OPEN, from);
    if (start === -1) break;
    const end = text.indexOf(QUOTE_CLOSE, start + QUOTE_OPEN.length);
    if (end === -1) break;
    const quote = text.slice(start + QUOTE_OPEN.length, end).trim();
    if (quote.length > 0 && !quote.includes('\n\n')) found.push({ quote, start, end: end + QUOTE_CLOSE.length });
    from = end + QUOTE_CLOSE.length;
  }
  return found;
}
