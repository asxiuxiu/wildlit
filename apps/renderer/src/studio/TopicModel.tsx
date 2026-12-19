import { useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RecallRecipientSchema, type ModelRef } from '@inkframe/shared';
import { api } from '../lib/api';
import { Icon } from '../workbench/Icon';
import { readLocal, storeLocal } from './topics';

const keyOf = (ref: ModelRef) => JSON.stringify([ref.sourceId,ref.modelId]);

export function useTopicModel(base: string) {
  const sources = useQuery({ queryKey:['sources'], queryFn:api.listSources, staleTime:0 });
  const defaults = useQuery({ queryKey:['default-model'], queryFn:api.getDefaultModel, staleTime:0 });
  const [selected, select] = useState(() => readLocal(base + ':model'));
  const [unsaved, warn] = useState(false);
  const fallback = defaults.data;
  const choices = (sources.data ?? []).flatMap(source => {
    if (!source.hasKey || (source.keyUnreadable && !source.hasDevKey)) return [];
    const models = !source.models.length && source.id === fallback?.sourceId
      ? [{ id:fallback.modelId, displayName:fallback.modelId }] : source.models;
    return models.map(item => {
      const ref = { sourceId:source.id,modelId:item.id };
      const recipient = RecallRecipientSchema.safeParse({ ...ref,protocol:source.protocol,baseUrl:source.baseUrl }).data;
      return { ref, key:keyOf(ref), provider:source.name, origin:new URL(source.baseUrl).origin, name:item.displayName,recipient };
    });
  });
  const currentKey = selected || (fallback && keyOf(fallback));
  const current = choices.find(c => c.key === currentKey);
  function choose(key: string) {
    select(key);
    warn(!storeLocal(base + ':model',key));
  }
  function saved(nextBase: string) {
    if (base === nextBase || !selected) return;
    const ok = storeLocal(nextBase + ':model',selected);
    warn(!ok);
    if (ok) storeLocal(base + ':model','');
  }
  return { choices, current, selected, choose, saved, unsaved, fallback,
    loading:sources.isPending || defaults.isPending, error:sources.isError || defaults.isError,
    retry:() => { void sources.refetch(); void defaults.refetch(); } };
}

export type TopicModelState = ReturnType<typeof useTopicModel>;

export function TopicModel({ state, busy, focus }: { state:TopicModelState; busy:boolean; focus:() => void }) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const [query, filter] = useState('');
  const { current, choices, selected, fallback, loading } = state;
  const visible = choices.filter(c => [c.provider,c.name,c.ref.modelId].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  function pick(key: string) {
    state.choose(key);
    panel.current?.hidePopover();
    focus();
  }
  return <>
    <button className="studio-model" aria-label="切换对话模型" popoverTarget={id} disabled={busy || loading}
      title={current ? current.provider + ' · ' + current.ref.modelId + '（仅当前话题）' : '选择对话模型'}>
      <span>{loading ? '读取模型…' : current?.ref.modelId ?? (selected ? '模型不可用' : '选择模型')}</span>
      <Icon name="chevronDown" />
    </button>
    <div ref={panel} id={id} className="studio-model-panel" popover="auto" role="group" aria-label="选择对话模型"
      onToggle={e => {
        if (!e.currentTarget.matches(':popover-open')) { filter(''); return; }
        const entry = e.currentTarget.querySelector('input') ?? e.currentTarget.querySelector<HTMLButtonElement>('button[aria-pressed=true]') ?? e.currentTarget.querySelector('button');
        entry?.focus();
      }}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
        const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'));
        if (!items.length) return;
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
          e.preventDefault();
          if (!e.repeat) items[0]?.click();
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const current = items.findIndex(item => item === e.target);
          const index = e.key === 'ArrowDown' ? current + 1 : current <= 0 ? items.length - 1 : current - 1;
          items[index % items.length]?.focus();
        }
      }}>
      <p>仅切换当前话题的模型</p>
      {choices.length > 6 && <input type="search" aria-label="搜索对话模型" className="input" placeholder="搜索模型或来源" value={query} onChange={e => filter(e.target.value)} />}
      {fallback && !query && choices.some(c => c.key === keyOf(fallback)) &&
        <button disabled={busy} aria-pressed={!selected} onClick={() => pick('')}>跟随默认模型<span>{fallback.modelId}</span></button>}
      {visible.map(c => <button key={c.key} aria-pressed={selected === c.key} disabled={busy} onClick={() => pick(c.key)}>
        {c.ref.modelId}<span>{c.provider}{c.name !== c.ref.modelId && ' · ' + c.name}</span>
      </button>)}
      {!visible.length && <p>{query ? '没有匹配的模型' : '请先在设置中添加可用的模型。'}</p>}
    </div>
  </>;
}
