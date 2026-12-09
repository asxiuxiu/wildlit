import { describe, expect, it } from 'vitest';
import { childrenHash, computeStaleness, computeValidity, contentHash, type ValidityInput } from '../src';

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

describe('失效只向上传播一层（S4 §5.3）', () => {
  const record = (node: { id: string; content: ReturnType<typeof content>; storedChildrenHash: string }, edges: Array<{ from: string; to: string; type: string }>, nodes: Array<{ id: string; content: ReturnType<typeof content>; storedChildrenHash: string }>) => {
    const result = computeStaleness(nodes.map((item) => ({ ...item, childrenSeen: {} })), edges).get(node.id)!;
    return { storedChildrenHash: result.currentHash, childrenSeen: result.currentSeen };
  };

  it('孙节点变化只标子节点；确认子节点后父节点才出现提示，并能指出是哪个下层', () => {
    const edges = [{ from: 'p', to: 'c', type: 'contains' }, { from: 'c', to: 'g', type: 'contains' }];
    const g = { id: 'g', content: content('g'), storedChildrenHash: '' };
    let c = { id: 'c', content: content('c'), storedChildrenHash: '' };
    c = { ...c, ...record(c, edges, [c, g]) };
    let p = { id: 'p', content: content('p'), storedChildrenHash: '' };
    p = { ...p, ...record(p, edges, [p, c, g]) };
    const all = (gNode: typeof g, cNode: typeof c) => computeStaleness([{ ...p, childrenSeen: (p as unknown as { childrenSeen: Record<string, string> }).childrenSeen }, { ...cNode, childrenSeen: (cNode as unknown as { childrenSeen?: Record<string, string> }).childrenSeen ?? {} }, { ...gNode, childrenSeen: {} }], edges);

    expect(all(g, c).get('p')?.validity).toBe('fresh');
    const changedG = { ...g, content: content('g 改') };
    const afterChange = all(changedG, c);
    expect(afterChange.get('c')).toMatchObject({ validity: 'potentially_stale', changedChildren: ['g'] });
    expect(afterChange.get('p')?.validity).toBe('fresh');

    const acked = { ...c, ...record(c, edges, [c, changedG]) };
    const afterAck = all(changedG, acked);
    expect(afterAck.get('c')?.validity).toBe('fresh');
    expect(afterAck.get('p')).toMatchObject({ validity: 'potentially_stale', changedChildren: ['c'] });
  });

  it('旧数据没有下层快照时仍判过期，但不臆测是哪个下层', () => {
    const child = { id: 'c', storedChildrenHash: '', content: content('c') };
    const parent = { id: 'p', storedChildrenHash: 'legacy', content: content('p'), childrenSeen: {} };
    const result = computeStaleness([parent, { ...child, childrenSeen: {} }], [{ from: 'p', to: 'c', type: 'contains' }]).get('p');
    expect(result).toMatchObject({ validity: 'potentially_stale', changedChildren: null });
  });

  it('包含关系成环视为数据异常', () => {
    const nodes = ['a', 'b'].map((id) => ({ id, storedChildrenHash: '', content: content(id), childrenSeen: {} }));
    expect(() => computeStaleness(nodes, [{ from: 'a', to: 'b', type: 'contains' }, { from: 'b', to: 'a', type: 'contains' }])).toThrow('GRAPH_TOO_DEEP');
  });
});
