import { useState } from 'react';
import type { Topic } from '@inkframe/shared';
import { relativeTime } from '../lib/format';
import { useUi } from '../store';
import { readLocal, reminder, saveMemory, useMemory, useTopics } from './topics';

export function StudioHome({ workspace }: { workspace:string }) {
  const all = useTopics();
  const memory = useMemory().data;
  const list = all.data?.filter(t => !t.archived) ?? [];
  const [hidden, hide] = useState('');
  const [error, fail] = useState(false);
  const setView = useUi(s => s.setView);
  const prefix = 'inkframe:studio:' + workspace + ':';
  function last(purpose:Topic['purpose']) {
    const key = readLocal(prefix + purpose + ':last');
    return list.find(t => t.id === key) ?? list.find(t => t.purpose === purpose);
  }
  const current = [last('plan'),last('collect')].filter((item):item is Topic => !!item).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const prior = current && reminder(list,memory,current.question || current.turns.at(-1)?.message || '',current,true);
  const update = (next:NonNullable<typeof memory>) => void saveMemory(next).catch(() => fail(true));
  return <section className="panel studio-home" aria-label="交流与构思">
    <div className="panel-head">从一句话开始<span className="meta">只记下也可以</span></div>
    <div className="studio-home-entries">{(['collect','plan'] as const).map(purpose => {
      const item = last(purpose);
      const path = prefix + purpose + ':';
      const draft = readLocal(path + 'new:draft:');
      const branch = item && readLocal(path + item.id + ':branch');
      const pending = item && readLocal(path + item.id + ':draft:' + (branch ?? ''));
      return <div key={purpose}>
        <button type="button" className="desk-row" onClick={() => setView({ kind:'studio',purpose,back:{ kind:'home' } })}>
          <strong>{purpose === 'plan' ? '聊一个故事念头' : '今天有什么细节让你停了一下？'}</strong>
          <span className="meta">{draft ? '有一段本机草稿 · 继续输入' : purpose === 'plan' ? '打开新构思' : '随手记 · 开始新话题'}</span>
        </button>
        {item && <button className="desk-row" onClick={() => setView({ kind:'studio',purpose,id:item.id,back:{ kind:'home' } })}>
          <b>{purpose === 'plan' ? '回到讨论画布' : '接着上次聊'}</b>
          <span className="meta">{[relativeTime(item.updatedAt),branch && '恢复上次分支',item.question && '留有问题',pending && '有草稿'].filter(Boolean).join(' · ')}</span>
        </button>}
      </div>;
    })}</div>
    {memory?.home && memory.enabled && <div className="desk-block ink-flow">
      {prior && hidden !== prior.idea.id && <>
        <strong>你曾留下 · {prior.reason}</strong><p>{prior.idea.body}</p>
        <div className="ink-actions">
          <button className="btn-text" onClick={() => setView({ kind:'studio',purpose:prior.topic.purpose,id:prior.topic.id,target:prior.idea.id,back:{ kind:'home' } })}>查看原话</button>
          <button className="btn-text" onClick={() => hide(prior.idea.id)}>这次略过</button>
          <button className="btn-text" onClick={() => update({ ...memory,hidden:[...memory.hidden,prior.idea.id] })}>不相关，不再提示</button>
        </div>
      </>}
      <button className="btn-text" onClick={() => update({ ...memory,home:false })}>关闭首页旧事提示</button>
      {error && <span role="alert">未能保存设置，请重试。</span>}
    </div>}
    {all.isError && <button type="button" className="desk-row" onClick={() => void all.refetch()}>话题读取失败，重试</button>}
  </section>;
}
