import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Modal } from '../components/Modal';
import { api } from '../lib/api';
import { relativeTime } from '../lib/format';
import { matchReason } from '@inkframe/shared';
import { useTopicExcerpts } from './topics';

export function InspirationPicker({ close, copy, room }: {
  close:()=>void; copy:(value:string)=>void; room:number;
}) {
  const [query, search] = useState('');
  const [limit, more] = useState(20);
  const notes = useQuery({ queryKey:['reflections'],queryFn:() => api.listReflections(),staleTime:0 });
  const topics = useTopicExcerpts({kind:'inspiration',query});
  const items = [...topics.items,...(notes.data ?? []).map(n => ({id:n.id,body:n.body || n.title,at:n.updatedAt,name:n.title}))]
    .filter(i => !query.trim() || matchReason(query,i.name+' '+i.body))
    .sort((a,b) => b.at.localeCompare(a.at));
  return <Modal title="从积累取材" onClose={close} initialFocus="input" width={600}>
    <div className="modal-body atlas-picker">
      <p>选一句自己的话，追加到「最初的想法」里再改写。副本独立保留，书中原文、附件和 AI 回复留在原处。</p>
      <input type="search" className="input" aria-label="搜索我的原话" placeholder="搜一个人、一句话或一种感觉"
        value={query} maxLength={6000} onChange={e => { search(e.target.value); more(20); }}/>
      {notes.isError && <button className="btn" onClick={() => void notes.refetch()}>手记读取失败，重试</button>}
      {topics.isError && <button className="btn" onClick={() => void (topics.isFetchNextPageError ? topics.fetchNextPage() : topics.refetch())}>对话读取失败，重试</button>}
      {!items.length && !topics.isError && <span className="meta">{notes.isPending || topics.isPending ? '正在读取…' : query ? '换一个词试试。' : '还没有合适的内容，可以先在首页记一句。'}</span>}
      {items.slice(0,limit).map(item => <button key={item.id} onClick={() => copy(item.body)} disabled={item.body.length>room}>
        <small>{item.name} · {relativeTime(item.at)}{item.body.length>room && ' · 剩余字数不足'}</small>
        <span>{item.body}</span>
      </button>)}
      {(items.length>limit || (topics.hasNextPage && !topics.isError)) && <button className="btn-text" disabled={topics.isFetching}
        onClick={() => {
          if (topics.hasNextPage && !topics.isError) void topics.fetchNextPage();
          more(n => n+20);
        }}>{topics.isFetchingNextPage ? '正在读取…' : '查看更多'}</button>}
    </div>
    <div className="modal-actions"><button className="btn" onClick={close}>取消</button></div>
  </Modal>;
}
