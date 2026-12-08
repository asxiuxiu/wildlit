import { describe, expect, it } from 'vitest';
import {
  blockTextOf,
  buildBlocks,
  classifyLines,
  countBlocks,
  matchHeading,
  mergeSoftWraps,
} from '../src';

describe('heading', () => {
  it('识别阿拉伯数字章节标题', () => {
    expect(matchHeading('第1章 血河')).toMatchObject({ kind: 'chapter', unit: '章' });
    expect(matchHeading('第 1213 章 终局')).toMatchObject({ kind: 'chapter' });
  });

  it('识别中文数字与回/节', () => {
    expect(matchHeading('第十二回 夜行')).toMatchObject({ kind: 'chapter' });
    expect(matchHeading('第三节 骨笼')).toMatchObject({ kind: 'chapter' });
  });

  it('识别卷与特殊标题', () => {
    expect(matchHeading('第一卷 血河')).toMatchObject({ kind: 'volume' });
    expect(matchHeading('楔子')).toMatchObject({ kind: 'special' });
  });

  it('缩进正文与长句不当作标题', () => {
    expect(matchHeading('\u3000\u3000第1章 血河')).toBeNull();
    expect(matchHeading('他说第三章的时候我就明白了')).toBeNull();
    expect(matchHeading('第1章 ' + '很'.repeat(80))).toBeNull();
  });
});

describe('blocks', () => {
  it('按行建 block，offset 连续且铺满全文', () => {
    const raw = '第一段\n\n第二段';
    const built = buildBlocks(raw);
    expect(built.text).toBe(raw);
    expect(built.blocks).toHaveLength(3);
    expect(built.blocks.map((b) => b.kind)).toEqual(['paragraph', 'blank', 'paragraph']);
    expect(built.blocks[0]).toMatchObject({ offset: 0, length: 4 });
    expect(built.blocks[1]).toMatchObject({ offset: 4, length: 1 });
    expect(built.blocks[2]).toMatchObject({ offset: 5, length: 3 });
    expect(blockTextOf(built.text, built.blocks[2]!)).toBe('第二段');
  });

  it('CRLF 归一，U+3000 缩进保留', () => {
    const built = buildBlocks('第一章 血河\r\n\u3000\u3000夜色。\r\n\u3000\u3000铁锈味。');
    expect(built.text).not.toContain('\r');
    expect(built.text).toContain('\u3000\u3000夜色。');
    const paragraphs = built.blocks.filter((b) => b.kind === 'paragraph');
    expect(paragraphs).toHaveLength(2);
  });

  it('软折行并入上一段', () => {
    const raw = ['\u3000\u3000他醒来时，', '嘴里全是铁锈味。', '\u3000\u3000下一段。'].join('\n');
    const built = buildBlocks(raw);
    expect(built.text).toBe('\u3000\u3000他醒来时，嘴里全是铁锈味。\n\u3000\u3000下一段。');
    expect(countBlocks(built.blocks, 'paragraph')).toBe(2);
  });

  it('上一行已句末结束时不合并', () => {
    const raw = ['\u3000\u3000他醒了。', '这句话另起一段。'].join('\n');
    const built = buildBlocks(raw);
    expect(countBlocks(built.blocks, 'paragraph')).toBe(2);
  });

  it('可关闭软折行合并', () => {
    const raw = ['\u3000\u3000他醒来时，', '嘴里全是铁锈味。'].join('\n');
    const built = buildBlocks(raw, { mergeSoftWraps: false });
    expect(countBlocks(built.blocks, 'paragraph')).toBe(2);
  });

  it('标题行不参与折行合并', () => {
    const lines = classifyLines(['\u3000\u3000上一段没有句号', '第2章 邪祟'].join('\n'));
    const merged = mergeSoftWraps(lines);
    expect(merged).toHaveLength(2);
    expect(merged[1]!.kind).toBe('heading');
  });

  it('空文本产生一个空 block 且不抛错', () => {
    const built = buildBlocks('');
    expect(built.blocks).toHaveLength(1);
    expect(built.blocks[0]).toMatchObject({ offset: 0, length: 0, kind: 'blank' });
  });
});
