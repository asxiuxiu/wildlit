import type { SceneFlow } from '@inkframe/shared';
import { describe, expect, it } from 'vitest';
import { fallbackPositions, LAYER_GAP, NODE_WIDTH } from '../src/graph/layout';

describe('fallback graph layout', () => {
  it('places every node even when the layout worker is unavailable', () => {
    const flow = {
      nodes: [
        { id: 'opening', order: 1, chapterOrdinal: 1 },
        { id: 'desire', order: 2, chapterOrdinal: 1 },
        { id: 'hook', order: 3, chapterOrdinal: 2 },
      ],
      edges: [],
    } as SceneFlow;
    const positions = fallbackPositions(flow, { opening: '开场', desire: '人物想要什么', hook: '钩子' });

    expect(Object.keys(positions).sort()).toEqual(['desire', 'hook', 'opening']);
    expect(positions.opening?.[0]).toBe(0);
    expect(positions.desire?.[0]).toBe(0);
    expect(positions.hook?.[0]).toBe(NODE_WIDTH + LAYER_GAP);
  });
});
