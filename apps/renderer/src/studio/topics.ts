import type { Idea, Topic, TopicMemory, TopicSource, TopicTurn } from '@inkframe/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import type { View } from '../store';

export type StudioView = Extract<View, { kind: 'studio' }>;
export const useTopics = () => useQuery({ queryKey: ['topics'], queryFn: api.topics, staleTime: 0 });
export const useMemory = () => useQuery({ queryKey: ['topic-memory'], queryFn: api.topicMemory, staleTime: 0 });
export async function saveMemory(next: TopicMemory) {
  const saved = await api.saveTopicMemory(next);
  await queryClient.cancelQueries({ queryKey:['topic-memory'] });
  queryClient.setQueryData(['topic-memory'],saved);
}
export function install(topic: Topic) {
  // 切回话题时可能有更早发出的列表请求，避免它在回复写入后覆盖新版本。
  void queryClient.cancelQueries({ queryKey: ['topics'], exact: true });
  queryClient.setQueryData<Topic[]>(['topics'],old => [topic,...(old ?? []).filter(t => t.id !== topic.id)]);
  void queryClient.invalidateQueries({ queryKey: ['topic-sources'] });
  void queryClient.invalidateQueries({ queryKey: ['book-index'] });
  void queryClient.invalidateQueries({ queryKey: ['records'] });
}
export function readLocal(key: string) {
  try { return window.localStorage.getItem(key) ?? ''; } catch { return ''; }
}
export function storeLocal(key: string, value: string) {
  try {
    if (value) window.localStorage.setItem(key,value);
    else window.localStorage.removeItem(key);
    return true;
  } catch { return false; }
}
export function citation(topic: Topic, item: Idea | TopicTurn): TopicSource {
  return { kind: 'topic', id: topic.id, item: item.id, title: topic.title, stamp: String(topic.revision),
    excerpt: ('body' in item ? item.body : item.message).slice(0,1200),
    attribution: (topic.purpose === 'collect' ? '积累' : '构思') + ' · ' + ('body' in item ? originName[item.origin] : '我的原话') };
}
export const originName = { author: '我', ai: 'AI 最先提出', source: '引用' };
export const sourceKey = (source: TopicSource) => source.id + (source.kind === 'topic' ? source.item : source.kind);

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
export function reminder(topics: Topic[], memory: TopicMemory | undefined, query: string, current?: Topic, home = false) {
  if (!memory?.enabled || (home && !memory.home)) return;
  for (const topic of topics) {
    if (topic.archived || topic.id === current?.id || !memory.allowed.includes(topic.id)) continue;
    for (const idea of topic.ideas) {
      if (idea.state !== 'kept' || idea.check || idea.blocked || memory.hidden.includes(idea.id) ||
        idea.turns.some(id => topic.turns.some(turn => turn.id === id && (turn.cleared || turn.excluded || turn.sources.length)))) continue;
      const linked = current?.turns.some(t => t.sources.some(s => s.kind === 'topic' && s.id === topic.id && s.item === idea.id));
      const reason = linked ? '这里曾引用这条材料' : matchReason(query,idea.body,true);
      if (reason) return { topic, idea, reason };
    }
  }
}
