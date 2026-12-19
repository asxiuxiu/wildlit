import { matchReason, type Topic, type TopicDirectory, type TopicDirectoryQuery, type TopicExcerptQuery,
  type TopicExcerpts, type TopicMemory, type TopicReminder, type TopicSource, type TopicTurn } from '@inkframe/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import type { View } from '../store';

export type StudioView = Extract<View, { kind: 'studio' }>;
export function useTopicExcerpts(query:Omit<TopicExcerptQuery,'cursor'>, enabled = true) {
  const state = useInfiniteQuery({
    queryKey:['topics','excerpts',enabled ? query : null], enabled, staleTime:0, gcTime:0, retry:false,
    initialPageParam:undefined as TopicExcerptQuery['cursor'],
    getNextPageParam:(page:TopicExcerpts) => page.next,
    queryFn:({pageParam,signal}) => api.topicExcerpts({...query,cursor:pageParam},signal),
  });
  return { ...state, items:state.data?.pages.flatMap(page => page.items) ?? [] };
}
export const topicKey = (id:string) => ['topics','detail',id] as const;
export const useTopic = (id?:string, enabled = true) => useQuery({
  queryKey:topicKey(id ?? ''), enabled:!!id && enabled, staleTime:0, gcTime:0, retry:false,
  queryFn:({signal}) => api.topic(id!,signal).catch((error:unknown) => {
    if (error instanceof ApiError && error.code === 'NOT_FOUND') return null;
    throw error;
  }),
});
export function useTopicDirectory(query:Omit<TopicDirectoryQuery,'cursor'> = {}, enabled = true) {
  const state = useInfiniteQuery({
    queryKey:['topics','directory',enabled ? query : null], enabled, staleTime:0, gcTime:0, retry:false,
    initialPageParam:undefined as TopicDirectoryQuery['cursor'],
    getNextPageParam:(page:TopicDirectory) => page.next,
    queryFn:({pageParam,signal}) => api.topicDirectory({...query, cursor:pageParam},signal),
  });
  return { ...state, items:state.data?.pages.flatMap(page => page.items) ?? [] };
}
export const useMemory = () => useQuery({ queryKey: ['topic-memory'], queryFn: api.topicMemory, staleTime: 0 });
export async function saveMemory(next: TopicMemory) {
  const saved = await api.saveTopicMemory(next);
  await queryClient.cancelQueries({ queryKey:['topic-memory'] });
  queryClient.setQueryData(['topic-memory'],saved);
  for (const key of ['count','reminders','directory']) void queryClient.invalidateQueries({queryKey:['topics',key]});
  void queryClient.invalidateQueries({queryKey:['topic-preview']});
}
export function install(topic: Topic) {
  // 详情和目录分开缓存，较早发出的请求不能覆盖刚写入的版本。
  const key = topicKey(topic.id);
  void queryClient.cancelQueries({queryKey:key});
  queryClient.setQueryData(key,topic);
  for (const name of ['directory','excerpts','count','reminders']) {
    void queryClient.cancelQueries({queryKey:['topics',name]});
    void queryClient.invalidateQueries({queryKey:['topics',name]});
  }
  void queryClient.invalidateQueries({queryKey:['topic-preview']});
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
export function citation(topic: TopicReminder['topic'], item: TopicReminder['idea'] | TopicTurn | TopicExcerpts['items'][number]): TopicSource {
  return { kind: 'topic', id: topic.id, item: item.id, title: topic.title, stamp: String(topic.revision),
    excerpt: ('body' in item ? item.body : item.message).slice(0,1200),
    attribution: (topic.purpose === 'collect' ? '积累' : '构思') + ' · ' + (typeof item.origin === 'string' ? originName[item.origin] : '我的原话') };
}
export const originName = { author: '我', ai: 'AI 最先提出', source: '引用' };
export const sourceKey = (source: TopicSource) => source.id + (source.kind === 'topic' ? source.item : source.kind);

export function useReminder(memory:TopicMemory | undefined, query:string, current?:Topic) {
  const enabled = !!(memory?.enabled && memory.allowed.length && (current || (memory.home && query.trim())) && !current?.paused);
  const cards = useQuery({ queryKey:['topics','reminders'], queryFn:api.topicReminders, enabled, staleTime:0, gcTime:0 });
  if (!enabled || !memory) return;
  for (const {topic,idea} of cards.data ?? []) {
    if (topic.id === current?.id || !memory.allowed.includes(topic.id) || memory.hidden.includes(idea.id)) continue;
    const linked = current?.turns.some(t => t.sources.some(s => s.kind === 'topic' && s.id === topic.id && s.item === idea.id));
    const reason = linked ? '这里曾引用这条材料' : matchReason(query,idea.body,true);
    if (reason) return { topic, idea, reason };
  }
}
