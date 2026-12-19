import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { recallableTurnIds, scrubTopic, topicContext } from '@inkframe/core';
import { TopicSchema, type Topic, type TopicTurn } from '@inkframe/shared';
import { mergeRows, type Row } from '../src/sync/merge';

const at = '2026-12-19T07:00:00.000Z';
const turn = (message:string):TopicTurn => ({
  id:randomUUID(), at, message, mode:'follow', branch:'', chat:false, organize:false,
  done:true, exclude:[], excluded:false, sources:[], correction:false, only:false,
});
function makeTopic():Topic {
  return { id:randomUUID(), revision:3, updatedAt:at, title:'岔路', purpose:'collect',
    turns:[turn('趁涨潮前从老码头过去。')], ideas:[], ties:[], versions:[],
    question:'', branches:[], paused:false, archived:false };
}
function row(topic:Topic):Row {
  return { id:topic.id, revision:topic.revision, content:JSON.stringify(TopicSchema.parse(topic)), updated_at:topic.updatedAt };
}
function combine(a:Topic, b:Topic, purge?:string) {
  const { merged } = mergeRows({ base:{}, local:{ topic:{ [a.id]:row(a) } },
    remote:{ topic:{ [b.id]:row(b) }, topic_erasure:purge ? { [purge]:{ id:purge, purge:1 } } : {} } });
  return TopicSchema.parse(JSON.parse(String(merged.topic![a.id]!.content)));
}

it('同一时刻的分歧按稳定顺序核对，交换设备、重试和第三版汇合都不嵌套副本', () => {
  const a = makeTopic();
  const b = structuredClone(a);
  const c = structuredClone(a);
  a.turns.push(turn('看人群怎么绕开积水。'));
  b.turns.push(turn('去看看新铺的石板。'));
  c.turns.push(turn('我更想看看水面漂过来的东西。'));
  const merged = combine(a, b);
  expect(merged).toEqual(combine(b, a));
  expect(combine(merged, a)).toEqual(merged);
  expect(combine(merged, b)).toEqual(merged);
  const third = combine(merged, c);
  expect(third.syncConflicts).toHaveLength(2);
  expect([third, ...third.syncConflicts!].map(t => t.turns[1]?.id).sort()).toEqual([a, b, c].map(t => t.turns[1]?.id).sort());
  const next = turn('接着聊聊。');
  third.turns.push(next);
  const active = topicContext(third, next);
  const memory = { enabled:true, home:true, allowed:[], hidden:[], recall:[third.id] };
  const allowed = recallableTurnIds(third, memory);
  for (const copy of third.syncConflicts!) {
    expect(JSON.stringify(active)).not.toContain(copy.turns[1]!.message);
    expect(allowed.has(copy.turns[1]!.id)).toBe(false);
  }
});

it('构思稿不降回积累，暂停、归档、排除和单卡禁止优先于较新的编辑', () => {
  const a = makeTopic();
  const shared = a.turns[0]!;
  a.ideas.push({ id:randomUUID(), kind:'quote', body:shared.message, origin:'author', state:'kept',
    turns:[shared.id], branch:'', time:'', check:false, touched:true, batch:shared.id });
  a.versions.push({ ideas:structuredClone(a.ideas), ties:[], revision:1, at, reason:'修改前' });
  const b = structuredClone(a);
  a.archived = true;
  a.paused = true;
  a.turns[0]!.excluded = true;
  a.ideas[0]!.blocked = true;
  b.updatedAt = '2026-12-19T08:00:00.000Z';
  b.purpose = 'plan';
  b.turns.push(turn('这段要留作开头。'));
  const merged = combine(a,b);
  expect(merged).toMatchObject({ purpose:'plan', archived:true, paused:true });
  expect(merged.turns[0]?.excluded).toBe(true);
  expect(merged.ideas[0]?.blocked).toBe(true);
  expect(merged.versions[0]?.ideas[0]?.blocked).toBe(true);
  expect(merged).toEqual(combine(merged, a));
  expect(merged).toEqual(combine(merged, b));
  a.purpose = 'plan';
  b.purpose = 'collect';
  expect(combine(a,b).purpose).toBe('plan');
});

it('关联清理覆盖只读副本中的间接依赖，离线旧版重试不复活答复或复制版本', () => {
  const newer = makeTopic();
  const older = structuredClone(newer);
  const root = randomUUID();
  const linked = { ...turn('当时只想留个印象。'), chat:true, answer:'标记·被收回的答复',
    recallDependencies:[{ topicId:root, turnId:randomUUID(), stamp:'a'.repeat(64) }] };
  older.turns.push(linked);
  newer.updatedAt = '2026-12-19T08:00:00.000Z';
  newer.turns.push(turn('在新岸边看见了换乘站。'));
  const merged = combine(newer, older);
  expect(merged.syncConflicts![0]!.turns[1]?.answer).toContain('被收回');
  expect(scrubTopic(merged, root)).toBe(true);
  expect(scrubTopic(merged, root)).toBe(false);
  const clean = combine(newer, older, root);
  expect(JSON.stringify(clean)).not.toContain('被收回');
  expect(clean.syncConflicts![0]!.turns[1]).toMatchObject({ excluded:true, cleared:true, message:linked.message });
  expect(clean).toEqual(combine(clean, older, root));
  expect(clean).toEqual(combine(clean, newer, root));
});
