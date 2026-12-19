import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openStore, type Repos } from '@inkframe/db';
import { scrubTopic } from '@inkframe/core';
import { TopicDirectoryQuerySchema, type Topic } from '@inkframe/shared';
import { seed } from './conversationReplay';

let repos:Repos;
beforeEach(() => { repos = openStore(':memory:'); });
afterEach(() => { repos.db.close(); vi.restoreAllMocks(); });

it('目录只返回本页元数据，同一毫秒保存多条仍能完整翻页，插入新话题不挤掉旧页', () => {
  const ids = Array.from({length:85}, (_,i) => seed(repos,'笔记 '+i,'目录不能返回的正文').id).sort().reverse();
  const timestamp = '2026-01-01T00:00:00.000Z';
  repos.db.prepare('UPDATE topic SET updated_at=?,content=json_set(content,\'$.updatedAt\',?)').run(timestamp,timestamp);
  const readAll = vi.spyOn(repos.topics,'list').mockImplementation(() => { throw new Error('不允许列表读取'); });
  const read = vi.spyOn(repos.topics,'get');
  const first = repos.topics.directory({});
  expect(first.items).toHaveLength(40);
  expect(first.next).toEqual({id:ids[39],updatedAt:timestamp});
  expect(JSON.stringify(first)).not.toContain('目录不能返回的正文');
  expect(first.items[0]).not.toHaveProperty('turns');
  expect(read).not.toHaveBeenCalled();
  const added = seed(repos,'插队的对话');
  const second = repos.topics.directory({cursor:first.next});
  const third = repos.topics.directory({cursor:second.next});
  expect(third.next).toBeUndefined();
  expect([...first.items,...second.items,...third.items].map(t => t.id)).toEqual(ids);
  expect(repos.topics.directory({limit:1}).items[0]?.id).toBe(added.id);
  expect(readAll).not.toHaveBeenCalled();
  for (const bad of [{limit:0},{limit:101},{cursor:{id:added.id}},{scope:'recall',recall:[added.id]}]) {
    expect(TopicDirectoryQuerySchema.safeParse(bad).success).toBe(false);
  }
});

it('目录按用途、归档、手稿、授权和标题筛选，停用项仍可撤回，目录随版本与删除更新', () => {
  const a = seed(repos,'早市');
  const b = seed(repos,'旧车站');
  const c = seed(repos,'纸鸢');
  const planId = randomUUID();
  const d = seed(repos,'北岸');
  const e = seed(repos,'早茶');
  repos.topics.save({...b, archived:true});
  repos.topics.save({...c, purpose:'plan', planId});
  repos.topics.save({...d, paused:true});
  const all = [a.id,b.id,c.id,d.id,e.id];
  expect(repos.topics.directory({scope:'archived'}).items.map(t=>t.id)).toEqual([b.id]);
  expect(repos.topics.directory({scope:'recall'},[b.id]).items.map(t=>t.id).sort()).toEqual([a.id,b.id,d.id,e.id].sort());
  expect(repos.topics.directory({purpose:'plan',planId}).items.map(t=>t.id)).toEqual([c.id]);
  expect(repos.topics.directory({query:' 早 '}).items).toHaveLength(2);
  expect(repos.topics.recallCount([...all,e.id],a.id)).toBe(1);
  expect(repos.topics.erase(e.id,e.revision,false,()=>false)).toBe(true);
  expect(repos.topics.recallCount(all,a.id)).toBe(0);
  expect(repos.topics.directory({query:'早'}).items.map(t=>t.id)).toEqual([a.id]);
});

it('跨页正文搜索定位到最近匹配的轮次与分支，脉络检索能查出处并尊重排除，清除不复现', () => {
  let original = seed(repos,'旧楼梯','第一句');
  original = seed(repos,'第二句','绕过垂下来的风铃',original,'另一种走法');
  const turn = original.turns[1]!;
  turn.origin = {kind:'video',title:'北岸试映'};
  const saved = repos.topics.save(original)!;
  for (let i=0; i<45; i++) seed(repos,'来信 '+i);
  expect(repos.topics.directory({search:'conversation',query:'风铃'}).items).toEqual([
    expect.objectContaining({id:original.id,branchCount:1,hit:{id:turn.id,branch:turn.branch,excerpt:turn.answer}}),
  ]);
  const query = {search:'trail',query:'视频 北岸 另一种'} as const;
  expect(repos.topics.directory(query).items[0]?.id).toBe(original.id);
  saved.turns[1]!.excluded = true;
  const excluded = repos.topics.save(saved)!;
  expect(repos.topics.directory(query).items).toEqual([]);
  excluded.turns[1]!.cleared = true;
  repos.topics.save(excluded);
  expect(repos.topics.directory({search:'conversation',query:'风铃'}).items).toHaveLength(0);
});

it('卡片摘要只返回获准且可用的卡片，构思目录按有效状态计数，删除检查包含间接依赖', () => {
  const a = seed(repos,'纸杯','不可放进提示');
  const b = seed(repos,'石桥');
  const visible:Topic['ideas'][number] = {
    id:randomUUID(),kind:'video',body:'俯拍',origin:'author',state:'kept',turns:[a.turns[0]!.id],
    branch:'',time:'',check:false,touched:true,batch:a.turns[0]!.id,
  };
  a.ideas.push(visible, {...visible,id:randomUUID(),state:'parked'}, {...visible,id:randomUUID(),blocked:true});
  repos.topics.save({...a,purpose:'plan'});
  const memory = {enabled:true,home:true,allowed:[a.id],hidden:[]};
  const cards = repos.topics.reminders(memory);
  expect(cards).toHaveLength(1);
  expect(cards[0]!.idea).toEqual({id:visible.id,body:visible.body,origin:'author'});
  expect(JSON.stringify(cards)).not.toContain('不可放进提示');
  expect(repos.topics.reminders({...memory,hidden:[visible.id]})).toEqual([]);
  expect(repos.topics.reminders({...memory,allowed:[]})).toEqual([]);
  expect(repos.topics.directory({purpose:'plan',countIdeas:true}).items[0]?.ideaCounts).toEqual({video:2});
  const updated = repos.topics.get(a.id)!;
  updated.turns[0]!.recalled = [{topicId:b.id,turnId:b.turns[0]!.id}];
  repos.topics.save(updated);
  expect(repos.topics.reminders(memory)).toEqual([]);
  b.turns[0]!.recallDependencies = [{topicId:a.id,turnId:a.turns[0]!.id,stamp:'a'.repeat(64)}];
  repos.topics.save({...b,archived:true});
  expect(repos.topics.directory({scope:'all',linkedTo:a.id}).items.map(t=>t.id)).toEqual([b.id]);
});

it('从同一长话题继续取材，不漏首尾，不带回答和旁支历史快照，自己的取材不含停用轮次', () => {
  let source = seed(repos,'想在这里独处一会','只在详情可见');
  for (let i=1;i<43;i++) source = seed(repos,'记录 '+i,'也只在详情可见',source);
  source.turns[3]!.excluded = true;
  source.turns[4]!.cleared = true;
  source.ideas.push({
    id:randomUUID(),kind:'premise',body:'保留的一条建议',origin:'ai',state:'kept',turns:[source.turns[0]!.id],
    branch:'',time:'',check:false,touched:true,batch:source.turns[0]!.id,
  });
  repos.topics.save(source);
  const skip = seed(repos,'这是当前话题');
  const query = {kind:'citation',query:'',current:skip.id} as const;
  const first = repos.topics.excerpts(query);
  const second = repos.topics.excerpts({...query,cursor:first.next});
  const third = repos.topics.excerpts({...query,cursor:second.next});
  expect(first.items).toHaveLength(20);
  expect(second.items).toHaveLength(20);
  expect(third.items).toHaveLength(3);
  expect(third.next).toBeUndefined();
  const rows = [...first.items,...second.items,...third.items];
  expect(rows.map(t=>t.id)).toEqual([...source.turns.filter(t=>!t.cleared),...source.ideas].map(t=>t.id));
  expect(JSON.stringify(rows)).not.toContain('详情可见');
  expect(rows.at(-1)).toMatchObject({body:'保留的一条建议',origin:'ai',name:'AI 最先提出'});
  expect(repos.topics.excerpts({kind:'inspiration',query:'安静'}).items.map(t=>t.body)).toEqual(['想在这里独处一会']);
  expect(repos.topics.excerpts({kind:'inspiration',query:'记录 3'}).items.map(t=>t.body)).not.toContain('记录 3');
  expect(repos.topics.excerpts({kind:'inspiration',query:'建议'}).items).toEqual([]);
});

it('构思中同一轮同文的作者卡不重复显示，仍保留摘句和不同署名', () => {
  const topic = seed(repos,'雾里传来汽笛声。');
  const turn = topic.turns[0]!;
  const card = {kind:'quote',origin:'author',state:'kept',turns:[turn.id],body:turn.message,
    branch:'',time:'',check:false,touched:true,batch:turn.id} as const;
  topic.ideas.push({...card,id:randomUUID(),turns:[turn.id]},
    {...card,id:randomUUID(),turns:[turn.id],body:'汽笛声'},
    {...card,id:randomUUID(),turns:[turn.id],origin:'ai'});
  repos.topics.save(topic);
  const rows = repos.topics.excerpts({kind:'citation',query:'汽笛'}).items;
  expect(rows.map(r=>[r.name,r.body])).toEqual([['我的原话',turn.message],['我','汽笛声'],['AI 最先提出',turn.message]]);
});

it('稀疏搜索可以在两批之间暂停，恢复从未扫描的第一条开始', () => {
  const original = seed(repos,'等一封很远的信');
  for (let i=0; i<5; i++) seed(repos,'另一件事');
  repos.db.prepare("UPDATE topic SET updated_at='2001' WHERE id=?").run(original.id);
  const scan = {query:'很远',search:'conversation'} as const;
  const excerpt = {kind:'inspiration',query:'很远'} as const;
  const first = repos.topics.directory(scan,[],5);
  const next = repos.topics.excerpts(excerpt,5);
  expect(first.items).toEqual([]);
  expect(next.items).toEqual([]);
  expect(repos.topics.directory({...scan,cursor:first.next},[],5).items[0]?.id).toBe(original.id);
  expect(repos.topics.excerpts({...excerpt,cursor:next.next},5).items[0]?.id).toBe(original.turns[0]!.id);
});

it('撤销前核对来源、删除清理只解码引用候选，兼容转义 ID 和同步保留版本', () => {
  const original = seed(repos,'藏在桥下的一封信');
  const other = seed(repos,'另一件事');
  const linked = seed(repos,'再想想这封信');
  const source = {kind:'topic' as const,id:original.id,item:original.turns[0]!.id,title:original.title,
    excerpt:original.turns[0]!.message,attribution:'原话',stamp:'1'};
  const previous = structuredClone(linked);
  previous.turns[0]!.sources.push(source);
  linked.syncConflicts = [previous];
  const saved = repos.topics.save(linked)!;
  const escaped = '\\u'+original.id.charCodeAt(0).toString(16).padStart(4,'0')+original.id.slice(1);
  repos.db.prepare('UPDATE topic SET content=? WHERE id=?').run(JSON.stringify(saved).replaceAll(original.id,escaped),saved.id);
  vi.spyOn(repos.topics,'list').mockImplementation(() => { throw new Error('不应读取全量列表'); });
  const get = vi.spyOn(repos.topics,'get');
  expect(repos.topics.referencedItems(original.id)).toEqual(new Set([source.item]));
  expect(repos.topics.directory({linkedTo:original.id,scope:'all'}).items[0]?.id).toBe(saved.id);
  expect(repos.topics.erase(original.id,original.revision,true,t => scrubTopic(t,original.id))).toBe(true);
  expect(get).not.toHaveBeenCalledWith(other.id);
  expect(repos.topics.get(saved.id)?.syncConflicts?.[0]?.turns[0]?.cleared).toBe(true);
});
