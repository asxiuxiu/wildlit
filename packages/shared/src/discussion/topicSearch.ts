import { IDEA_KINDS, TOPIC_ORIGINS, type Topic, type TopicDirectoryEntry } from '../schemas/topic';

export const guideName = {novel:'小说', image:'图像', video:'视频', game:'游戏'};

// 旧版本中某些想法只有通过关联轮次才能判断已经被清理或排除。
export function visibleIdeas(topic:Topic) {
  const available = new Set(topic.turns.filter(t => !t.cleared && !t.excluded && !t.sources.length).map(t => t.id));
  return topic.ideas.filter(i => !i.blocked && !i.source && i.turns.every(id => available.has(id)));
}

export function matchesTrail(topic:Topic, query:string) {
  const terms = query.toLocaleLowerCase().trim().split(/\s+/);
  if (!terms[0]) return true;
  const fields = [topic.title, topic.question, ...topic.branches,
    ...topic.turns.filter(t => !t.cleared && !t.excluded).flatMap(t => [
      t.message, t.answer, t.guide && guideName[t.guide], ...t.sources.map(s => s.title),
      t.origin?.title, t.origin?.link, t.origin && TOPIC_ORIGINS[t.origin.kind],
      ...(t.news?.items ?? []).map(n => n.title),
    ]),
    ...visibleIdeas(topic).flatMap(i => [i.body, i.kind === 'game'
      ? '游戏' + (/^【(玩法|素材|对白)】(?:\n|$)/.exec(i.body)?.[1] ?? '设计') : IDEA_KINDS[i.kind]]),
  ].join('\n').toLocaleLowerCase();
  return terms.every(term => fields.includes(term));
}

// 搜索对话优先回到最近一次匹配的发言，再查找卡片。标题命中由目录单独处理。
export function conversationHit(topic:Topic, query:string):TopicDirectoryEntry['hit'] {
  const term = query.toLocaleLowerCase();
  const has = (body:string) => body.toLocaleLowerCase().includes(term);
  const turn = [...topic.turns].reverse().find(t => !t.cleared && (has(t.message) || has(t.answer ?? '')));
  const item = turn ?? topic.ideas.find(i => has(i.body));
  if (!item) return;
  const body = 'body' in item ? item.body : has(item.message) ? item.message : item.answer!;
  const start = Math.max(0,body.toLocaleLowerCase().indexOf(term)-22);
  return {id:item.id, branch:item.branch, excerpt:body.slice(start,start+110)};
}

const synonyms = [['支配','掌握','做主','自主','决定权','拒绝命令'],['安静','清静','宁静','独处','安宁'],['沉默','不说话','一言不发','没有回答'],['等候','等待','守候'],['谎言','撒谎','说谎','假话'],['期待','盼望','期盼'],['称呼','改口','尊称'],['害怕','恐惧','畏惧']];
export function matchReason(query: string, body: string, broad = false) {
  const text = body.toLocaleLowerCase();
  const q = query.trim().toLocaleLowerCase();
  if (!q) return '';
  if (q.split(/\s+/).every(word => text.includes(word))) return '包含「' + q.slice(0,30) + '」';
  for (const group of synonyms) {
    const word = group.find(v => q.includes(v));
    const hit = group.find(v => text.includes(v));
    if (word && hit) return '「' + word + '」与「' + hit + '」意思相近';
  }
  if (broad) for (const part of q.match(/[\p{Letter}\p{Number}]{2,}/gu) ?? []) {
    for (let i=0; i<=part.length-2; i++) {
      const word = part.slice(i,i+2);
      if (text.includes(word) && !/我们|他们|一个|什么|怎么|可以|如果|因为|就是|没有|觉得|这个|那个|自己|可能/.test(word)) return '同样提到了「' + word + '」';
    }
  }
  return '';
}
