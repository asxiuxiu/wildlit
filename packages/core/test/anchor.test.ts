import { describe, expect, it } from 'vitest';
import {
  assertContiguous,
  buildBlocks,
  blockTextOf,
  chapterIdFor,
  locateQuote,
  normalizeForMatch,
  splitChapter,
  type BlockText,
  type Chapter,
} from '../src';

function blockTexts(text: string, blocks: ReturnType<typeof buildBlocks>['blocks']): BlockText[] {
  return blocks.map((block) => ({
    id: block.id,
    text: blockTextOf(text, block),
    kind: block.kind,
  }));
}

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe('normalizeForMatch', () => {
  it('全角标点归一且映射可回填', () => {
    const input = '他说：“血河。”';
    const normalized = normalizeForMatch(input);
    expect(normalized.text).toBe('他说:"血河."');
    const hit = normalized.text.indexOf('血河');
    const originalStart = normalized.map[hit]!;
    expect(input.slice(originalStart, originalStart + 2)).toBe('血河');
  });

  it('去掉零宽字符并保持偏移正确', () => {
    const input = '血\u200b河';
    const normalized = normalizeForMatch(input);
    expect(normalized.text).toBe('血河');
    expect(normalized.map[1]).toBe(2);
  });
});

describe('locateQuote', () => {
  const built = buildBlocks(
    ['第1章 一', '', '　　夜色像一层浸了油的布。', '　　他醒来时，嘴里全是铁锈味。', '', '第2章 二', '', '　　骨笼在响。'].join(
      '\n',
    ),
  );
  const blocks = blockTexts(built.text, built.blocks);

  it('精确命中并返回段内偏移', () => {
    const located = locateQuote(blocks, '嘴里全是铁锈味', 4);
    expect(located.status).toBe('resolved');
    expect(located.blockStart).toBe(4);
    expect(located.quote).toBe('嘴里全是铁锈味');
  });

  it('邻近范围找不到时全书扫描', () => {
    const located = locateQuote(blocks, '骨笼在响');
    expect(located.status).toBe('resolved');
    expect(located.locatedBy).toBe('scan');
  });

  it('引文不存在时 unresolved', () => {
    const located = locateQuote(blocks, '这句话书里没有');
    expect(located.status).toBe('unresolved');
    expect(located.locatedBy).toBe('none');
  });

  it('多候选并列时 unresolved，不猜', () => {
    const duplicated = buildBlocks(
      ['　　血河。', '　　血河。'].join('\n'),
    );
    const located = locateQuote(blockTexts(duplicated.text, duplicated.blocks), '血河');
    expect(located.status).toBe('unresolved');
    expect(located.candidates).toBe(2);
  });

  it('全角半角差异可命中并回填原文', () => {
    const located = locateQuote(blocks, '他说："血河。"', 4);
    expect(located.status).toBe('unresolved'); // 原文没有这句，不能误命中
    const line = blockTexts(
      buildBlocks('　　他说：“血河。”').text,
      buildBlocks('　　他说：“血河。”').blocks,
    );
    const hit = locateQuote(line, '他说:"血河."');
    expect(hit.status).toBe('resolved');
    expect(hit.quote).toBe('他说：“血河。”');
  });
});

describe('锚点属性测试', () => {
  it('随机重切 1000 次后锚点仍能定位，区间始终连续', () => {
    const lines: string[] = [];
    for (let chapter = 1; chapter <= 20; chapter += 1) {
      lines.push(`第${chapter}章 标题${chapter}`, '');
      for (let p = 0; p < 8; p += 1) {
        lines.push(`　　第${chapter}章第${p}段：血河流过骨笼，他在夜里醒来。`, '');
      }
    }
    const built = buildBlocks(lines.join('\n'));
    const blocks = blockTexts(built.text, built.blocks);

    const quotes = blocks
      .filter((block) => block.kind === 'paragraph')
      .slice(0, 60)
      .map((block) => ({
        blockId: block.id,
        quote: block.text.slice(2, 14),
      }));

    let chapters: Chapter[] = [];
    // 粗略切分：每 3 个 block 一章
    for (let i = 0; i < built.blocks.length; ) {
      const end = Math.min(built.blocks.length - 1, i + 2);
      chapters.push({
        id: chapterIdFor('b', chapters.length + 1),
        bookId: 'b',
        ordinal: chapters.length + 1,
        title: `第${chapters.length + 1}章`,
        startBlock: built.blocks[i]!.id,
        endBlock: built.blocks[end]!.id,
        source: 'detected',
        confidence: 1,
      });
      i = end + 1;
    }

    const random = lcg(20261208);
    for (let round = 0; round < 1000; round += 1) {
      const target = chapters[Math.floor(random() * chapters.length)]!;
      const span = target.endBlock - target.startBlock;
      if (span >= 1) {
        const at = target.startBlock + 1 + Math.floor(random() * span);
        chapters = splitChapter(chapters, target.ordinal, at);
      }
      assertContiguous(chapters);

      if (round % 50 === 0) {
        for (const sample of quotes) {
          const located = locateQuote(blocks, sample.quote, sample.blockId);
          expect(located.status).toBe('resolved');
          expect(located.blockStart).toBe(sample.blockId);
        }
      }
    }

    for (const sample of quotes) {
      const located = locateQuote(blocks, sample.quote, sample.blockId);
      expect(located.status).toBe('resolved');
      expect(located.quote).toBe(sample.quote);
    }
  });
});
