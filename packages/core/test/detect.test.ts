import { describe, expect, it } from 'vitest';
import { buildBlocks, detectChapters } from '../src';

const body = (n: number): string => '　　' + '血'.repeat(n - 1) + '。';

function buildBook(chapters: Array<{ title: string; paragraphs: number; chars?: number; extra?: string }>): {
  text: string;
  blocks: ReturnType<typeof buildBlocks>['blocks'];
} {
  const lines: string[] = ['极道天魔', '作者：滚开', ''];
  for (const chapter of chapters) {
    lines.push(chapter.title, '');
    for (let i = 0; i < chapter.paragraphs; i += 1) {
      lines.push(body(chapter.chars ?? 120), '');
    }
    if (chapter.extra) lines.push(chapter.extra, '');
  }
  const built = buildBlocks(lines.join('\n'));
  return { text: built.text, blocks: built.blocks };
}

describe('detectChapters', () => {
  it('正常多章：区间连续覆盖全书', () => {
    const { text, blocks } = buildBook([
      { title: '第1章 血河', paragraphs: 12 },
      { title: '第2章 邪祟', paragraphs: 12 },
      { title: '第3章 骨笼', paragraphs: 12 },
    ]);
    const result = detectChapters(blocks, text);
    expect(result.chapters).toHaveLength(3);
    expect(result.chapters[0]!.startBlock).toBe(blocks[0]!.id);
    expect(result.chapters[2]!.endBlock).toBe(blocks[blocks.length - 1]!.id);
    for (let i = 1; i < result.chapters.length; i += 1) {
      expect(result.chapters[i]!.startBlock).toBe(result.chapters[i - 1]!.endBlock + 1);
    }
    expect(result.chapters.every((c) => c.confidence >= 0.7)).toBe(true);
  });

  it('没有章节标记时整本作为一章并给出警告', () => {
    const { text, blocks } = buildBook([]);
    const result = detectChapters(blocks, text);
    expect(result.chapters).toHaveLength(1);
    expect(result.chapters[0]!.title).toBe('全文');
    expect(result.chapters[0]!.confidence).toBeLessThan(0.7);
    expect(result.warnings[0]!.code).toBe('NO_CHAPTERS');
  });

  it('超过 20000 字的长章降低置信度并给出原因', () => {
    const { text, blocks } = buildBook([
      { title: '第1章 长', paragraphs: 60, chars: 400 },
      { title: '第2章 短', paragraphs: 10 },
    ]);
    const result = detectChapters(blocks, text);
    expect(result.chapters[0]!.chars).toBeGreaterThan(20000);
    expect(result.chapters[0]!.confidence).toBeLessThan(1);
    expect(result.chapters[0]!.reasons.join()).toContain('20000');
  });

  it('与上一章同名时给出原因', () => {
    const { text, blocks } = buildBook([
      { title: '第1章 同名', paragraphs: 8 },
      { title: '第1章 同名', paragraphs: 8 },
    ]);
    const result = detectChapters(blocks, text);
    expect(result.chapters[1]!.reasons).toContain('与上一章同名');
    expect(result.warnings.some((w) => w.code === 'DUPLICATE_TITLE')).toBe(true);
  });

  it('卷标题单独识别，归属后续章节而不单独成章', () => {
    const built = buildBlocks(
      [
        '第一卷 血河',
        '',
        '第1章 开篇',
        '',
        body(600),
        '',
        '第二卷 骨笼',
        '',
        '第2章 续篇',
        '',
        body(600),
      ].join('\n'),
    );
    const result = detectChapters(built.blocks, built.text);
    expect(result.chapters).toHaveLength(2);
    expect(result.chapters[0]!.volume).toBe('第一卷 血河');
    expect(result.chapters[0]!.endBlock < result.chapters[1]!.startBlock).toBe(true);
    expect(result.chapters[1]!.volume).toBe('第二卷 骨笼');
  });

  it('字数不足 500 的章给出原因', () => {
    const { text, blocks } = buildBook([
      { title: '第1章 短', paragraphs: 2, chars: 20 },
      { title: '第2章 正常', paragraphs: 10 },
    ]);
    const result = detectChapters(blocks, text);
    expect(result.chapters[0]!.reasons.join()).toContain('500');
  });
});
