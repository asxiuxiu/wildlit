import { describe, expect, it } from 'vitest';
import type { GraphNode, SemanticGraph } from '@inkframe/shared';
import { availableViews, resolveView } from '../src/graph/ViewTabs';

function graph(chapters: (number | null)[]): SemanticGraph {
  const nodes = chapters.map((chapterOrdinal, index) => ({
    id: String(index), type: 'scene', attrs: {}, chapterOrdinal,
  } as GraphNode));
  return { nodes, edges: [], evidence: {} };
}

describe('根据结果提供分析视图', () => {
  it('单章独立结果只用列表，多章出现结构树，未归章不单独算一章', () => {
    expect(availableViews(graph([]), false)).toEqual([]);
    expect(availableViews(graph([1, 1, null]), false)).toEqual(['3']);
    const views = availableViews(graph([1, 2, null]), false);
    expect(views).toEqual(['1', '3']);
    expect(resolveView('4', views)).toBe('1');
    expect(resolveView('3', views)).toBe('3');
  });

  it('结构分析可实时看图，完成后没有关系就收起图谱', () => {
    const data = graph([1, 1]);
    expect(availableViews(data, true)).toEqual(['2', '3']);
    expect(availableViews(data, false)).toEqual(['3']);
    data.edges.push({ id: 'e', runId: 'r', from: '0', to: '1', type: 'follows', typeLabel: '承接', note: '', origin: 'ai', review: 'draft', createdAt: '' });
    expect(availableViews(data, false)).toEqual(['2', '3']);
  });

  it('只有可读的词条才开启语料，不能用上次的图谱偏好打开空画布', () => {
    const data = graph([1]);
    const item = data.nodes[0]!;
    item.type = 'language_example';
    expect(availableViews(data, false)).toEqual(['3']);
    item.attrs = { term: '骨笼', category: '器物', context: '人物听见声响', usage: '用声音引出物件' };
    const views = availableViews(data, false);
    expect(views).toEqual(['3', '4']);
    expect(resolveView('2', views)).toBe('4');
  });
});
