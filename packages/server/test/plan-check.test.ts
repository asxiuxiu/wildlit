import { expect, test } from 'vitest';
import { planSentences, PlanCheckRequest } from '@inkframe/shared';
import { parseCheck } from '../src/routes/plans';

test('构思只允许选取作者写过的句子和固定问题，拦截正文、越界和额外字段', () => {
  const sentences = planSentences(' 第一句。第二句？\n第三句！\n  ');
  expect(sentences).toEqual(['第一句。', '第二句？', '第三句！']);
  expect(parseCheck('{"sentence":1,"prompt":3}', 3)).toEqual({ sentence: 1, prompt: 3 });
  for (const text of ['示范对白', '{"sentence":1,"prompt":1,"reply":"示范对白"}', '{"sentence":0,"prompt":3}', '{"sentence":4,"prompt":1}', '{"sentence":2,"prompt":4}']) {
    expect(() => parseCheck(text, 3)).toThrow(/已拦截/);
  }
  const input = { cardId: crypto.randomUUID(), revision: 1, sourceId: 'test', modelId: 'example', focus: 'serial' };
  expect(PlanCheckRequest.safeParse(input).success).toBe(true);
  expect(PlanCheckRequest.safeParse({ ...input, question: '请续写' }).success).toBe(false);
});
