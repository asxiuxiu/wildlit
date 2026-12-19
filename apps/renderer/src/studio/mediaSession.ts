import { create } from 'zustand';
import { MediaFrameSchema, type GenerateMedia, type MediaAsset, type MediaFrame, type MediaKind, type MediaProfile } from '@inkframe/shared';
import { api } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import { readLocal } from './topics';

export type Draft = {
  fromIdeas?:string[]; prompt:string; profileId:string; first?:MediaFrame; last?:MediaFrame; size:string; seconds:string;
};
export const emptyDraft = ():Draft => ({ prompt:'', profileId:'', size:'', seconds:'' });

export function readDraft(key:string):Draft {
  const draft = emptyDraft();
  try {
    const saved = JSON.parse(readLocal(key) || '{}');
    for (const field of ['prompt','profileId','size','seconds'] as const) {
      if (typeof saved?.[field] === 'string') draft[field] = saved[field];
    }
    if (Array.isArray(saved?.fromIdeas) && saved.fromIdeas.length <= 24 &&
        saved.fromIdeas.every((id:unknown) => typeof id === 'string' && /^[a-f0-9-]{36}$/i.test(id))) draft.fromIdeas = saved.fromIdeas;
    draft.first = MediaFrameSchema.safeParse(saved?.first).data;
    draft.last = MediaFrameSchema.safeParse(saved?.last).data;
  } catch { /* 本地草稿损坏时仍可打开服务和作品。 */ }
  return draft;
}
export function capabilities(kind:MediaKind, profile?:MediaProfile) {
  const video = kind === 'video';
  const mcp = profile?.protocol === 'mcp';
  return {
    first:!mcp || !!profile.firstKey,
    last:video && (mcp ? !!profile.lastKey : profile?.protocol !== 'openai'),
    size:profile && (!mcp || !!profile.sizeKey),
    seconds:profile && video && (!mcp || !!profile.secondsKey),
  };
}

export function makeRequest(profile:MediaProfile, draft:Draft, branch?:string):GenerateMedia {
  const { first,last,size,seconds } = capabilities(profile.kind,profile);
  return {
    branch, fromIdeas:draft.fromIdeas?.length ? draft.fromIdeas : undefined,
    profileId:profile.id, revision:profile.revision, prompt:draft.prompt.trim(),
    first:first ? draft.first : undefined, last:last ? draft.last : undefined,
    size:size && draft.size ? draft.size : undefined,
    seconds:seconds && draft.seconds ? Number(draft.seconds) : undefined,
  };
}

export const mediaKey = (id:string) => ['media-assets',id];
type MediaJob = { controller:AbortController; kind:MediaKind; profileId:string };
type MediaState = { pending?:MediaJob; error?:string };
// 一个世界同一时间只提交一次。离开页面可以继续，返回仍可停止，不缓存密钥或发送内容。
export const useMediaJobs = create<Record<string,MediaState>>(() => ({}));
export async function generate(id:string, profile:MediaProfile, input:GenerateMedia) {
  if (useMediaJobs.getState()[id]?.pending) return;
  const controller = new AbortController();
  useMediaJobs.setState({ [id]:{ pending:{ controller,kind:profile.kind,profileId:profile.id } } });
  try {
    const asset = await api.generateMedia(id,input,controller.signal);
    await queryClient.cancelQueries({queryKey:mediaKey(id)});
    queryClient.setQueryData<MediaAsset[]>(mediaKey(id),old => old && [asset,...old.filter(row => row.id !== asset.id)]);
    useMediaJobs.setState({ [id]:{} });
    return asset;
  } catch (e) {
    const error = controller.signal.aborted ? '已停止等待。服务可能仍在生成或计费，重试前请先核对。' :
      e instanceof Error ? e.message : '生成失败，请检查服务后重试。';
    useMediaJobs.setState({ [id]:{error} });
  } finally {
    void queryClient.invalidateQueries({ queryKey:mediaKey(id) });
  }
}
