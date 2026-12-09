import type { BlockText } from '../domain/block';
import type { LocatedAnchor } from '../domain/anchor';
import { normalizeForMatch, trimQuote } from './normalize';

interface Candidate {
  blockIndex: number;
  charStart: number;
  charEnd: number;
}

interface Range {
  from: number;
  to: number;
  locatedBy: LocatedAnchor['locatedBy'];
}

function findAll(haystack: string, needle: string): number[] {
  const hits: number[] = [];
  if (needle.length === 0) return hits;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    hits.push(index);
    index = haystack.indexOf(needle, index + 1);
  }
  return hits;
}

function searchRaw(
  blocks: BlockText[],
  from: number,
  to: number,
  needle: string,
): Candidate[] {
  const found: Candidate[] = [];
  for (let i = from; i <= to; i += 1) {
    const block = blocks[i]!;
    for (const hit of findAll(block.text, needle)) {
      found.push({ blockIndex: i, charStart: hit, charEnd: hit + needle.length });
    }
  }
  return found;
}

function searchNormalized(
  blocks: BlockText[],
  from: number,
  to: number,
  needle: string,
): Candidate[] {
  const found: Candidate[] = [];
  for (let i = from; i <= to; i += 1) {
    const block = blocks[i]!;
    if (block.text.length < needle.length) continue;
    const normalized = normalizeForMatch(block.text);
    for (const hit of findAll(normalized.text, needle)) {
      const start = normalized.map[hit];
      const end = normalized.map[hit + needle.length];
      if (start === undefined || end === undefined) continue;
      found.push({ blockIndex: i, charStart: start, charEnd: end });
    }
  }
  return found;
}

function searchJoined(blocks: BlockText[], needle: string): Candidate[] {
  const text = blocks.map((block) => block.text).join('');
  const offsets: number[] = [];
  let offset = 0;
  for (const block of blocks) {
    offsets.push(offset);
    offset += block.text.length;
  }
  return findAll(text, needle).map((hit) => {
    let blockIndex = 0;
    while (blockIndex + 1 < blocks.length && offsets[blockIndex + 1]! <= hit) blockIndex += 1;
    return { blockIndex, charStart: hit - offsets[blockIndex]!, charEnd: hit + needle.length - offsets[blockIndex]! };
  });
}

function unresolved(nearBlockId: number | undefined, candidates: number): LocatedAnchor {
  return {
    blockStart: nearBlockId ?? 0,
    blockEnd: nearBlockId ?? 0,
    charStart: 0,
    charEnd: 0,
    quote: '',
    status: 'unresolved',
    locatedBy: 'none',
    candidates,
  };
}

/**
 * 引文定位（harness 权威）：模型只给引文，偏移由这里算。
 * 顺序：nearBlock±2 精确 → ±5 精确 → 全书；精确找不到时用归一化文本再试。
 * 任何一步出现多个并列候选都判 unresolved——宁可在界面显示「待定位」，也不猜。
 */
export function locateQuote(
  blocks: BlockText[],
  rawQuote: string,
  nearBlock?: number,
): LocatedAnchor {
  const quote = trimQuote(rawQuote);
  if (quote.length === 0 || blocks.length === 0) return unresolved(nearBlock, 0);

  const normalizedNeedle = normalizeForMatch(trimQuote(rawQuote)).text;
  const nearIndex =
    nearBlock === undefined ? -1 : blocks.findIndex((block) => block.id === nearBlock);

  const ranges: Range[] = [];
  if (nearIndex !== -1) {
    ranges.push(
      { from: Math.max(0, nearIndex - 2), to: Math.min(blocks.length - 1, nearIndex + 2), locatedBy: 'exact' },
      { from: Math.max(0, nearIndex - 5), to: Math.min(blocks.length - 1, nearIndex + 5), locatedBy: 'near' },
    );
  }
  ranges.push({ from: 0, to: blocks.length - 1, locatedBy: 'scan' });

  for (const range of ranges) {
    let candidates = searchRaw(blocks, range.from, range.to, quote);
    if (candidates.length === 0) candidates = searchJoined(blocks.slice(range.from, range.to + 1), quote).map((candidate) => ({ ...candidate, blockIndex: candidate.blockIndex + range.from }));
    if (candidates.length === 0) {
      candidates = searchNormalized(blocks, range.from, range.to, normalizedNeedle);
    }
    if (candidates.length === 1) {
      const hit = candidates[0]!;
      const block = blocks[hit.blockIndex]!;
      return {
        blockStart: block.id,
        blockEnd: block.id,
        charStart: hit.charStart,
        charEnd: hit.charEnd,
        quote: block.text.slice(hit.charStart, hit.charEnd),
        status: 'resolved',
        locatedBy: range.locatedBy,
        candidates: 1,
      };
    }
    if (candidates.length > 1) {
      return unresolved(nearBlock, candidates.length);
    }
  }

  return unresolved(nearBlock, 0);
}
