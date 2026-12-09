import { describe, expect, it } from 'vitest';
import { childrenHash, computeValidity, contentHash, type ValidityInput } from '../src';

const content = (title: string) => ({ type: 'expectation', title, summary: '摘要内容足够长', attrs: { b: 1, a: [2] }, quotes: ['甲', '乙'] });

describe('有效性计算', () => {
  it('内容哈希与属性键顺序、引文顺序无关', () => {
    expect(contentHash(content('t'))).toBe(contentHash({ ...content('t'), attrs: { a: [2], b: 1 }, quotes: ['乙', '甲'] }));
    expect(contentHash(content('t'))).not.toBe(contentHash(content('t2')));
  });

  it('没有子节点时 children_hash 为空串，记录值一致即有效', () => {
    expect(childrenHash([])).toBe('');
    const result = computeValidity([{ id: 'a', storedChildrenHash: '', content: content('a') }], []);
    expect(result.get('a')).toBe('fresh');
  });

  it('子节点内容变化后上层标「可能过期」，只影响沿 contains 的上层', () => {
    const child = { id: 'c', storedChildrenHash: '', content: content('c') };
    const stored = childrenHash([{ edgeType: 'contains', contentHash: contentHash(child.content), childrenHash: '' }]);
    const parent: ValidityInput = { id: 'p', storedChildrenHash: stored, content: content('p') };
    const edges = [{ from: 'p', to: 'c', type: 'contains' }, { from: 'c', to: 'p', type: 'follows' }];
    expect(computeValidity([parent, child], edges).get('p')).toBe('fresh');
    const changed = computeValidity([parent, { ...child, content: content('c 改') }], edges);
    expect(changed.get('p')).toBe('potentially_stale');
    expect(changed.get('c')).toBe('fresh');
  });

  it('包含链超过 8 层视为数据异常', () => {
    const nodes = Array.from({ length: 12 }, (_, index) => ({ id: `n${index}`, storedChildrenHash: '', content: content(`n${index}`) }));
    const edges = nodes.slice(1).map((node, index) => ({ from: `n${index}`, to: node.id, type: 'contains' }));
    expect(() => computeValidity(nodes, edges)).toThrow('GRAPH_TOO_DEEP');
  });
});
