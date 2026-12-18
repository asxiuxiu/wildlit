import { useRef, useState, type ReactNode } from 'react';
import type { Topic } from '@inkframe/shared';
import { AutoTextarea } from '../components/AutoTextarea';
import { isChatSubmit } from '../components/DiscussionControls';
import { relativeTime } from '../lib/format';
import { useUi } from '../store';
import { Icon } from '../workbench/Icon';
import { readLocal, reminder, saveMemory, storeLocal, useMemory, useTopics } from './topics';

const purposes = ['collect', 'plan'] as const;

function QuickStart({ prefix }: { prefix: string }) {
  const setView = useUi(s => s.setView);
  const [purpose, choose] = useState<Topic['purpose']>('collect');
  const [drafts, update] = useState(() => ({
    collect: readLocal(prefix + 'collect:new:draft:'),
    plan: readLocal(prefix + 'plan:new:draft:'),
  }));
  const [revealed, reveal] = useState(false);
  const [failed, fail] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const plan = purpose === 'plan';
  const draft = drafts[purpose];
  const concealed = !revealed && !!draft;

  function write(value: string) {
    update({ ...drafts, [purpose]: value });
    fail(!storeLocal(prefix + purpose + ':new:draft:', value));
  }
  function enter() {
    // Studio 决定是否发送。暂存失败时不离开当前输入框，以免丢掉刚写的内容。
    if (failed && !storeLocal(prefix + purpose + ':new:draft:', draft)) return;
    setView({ kind: 'studio', purpose, back: { kind: 'home' } });
  }
  return <div className="desk-intro">
    <h1>今天想写点什么？</h1>
    <div className="desk-composer">
      <AutoTextarea ref={editor} aria-label="随手写下想法" rows={2} maxLength={6000}
        value={concealed ? '' : draft} onChange={e => write(e.target.value)}
        placeholder={concealed ? '有一段本机草稿，点这里接着写…' : plan ? '从一个人物、一场冲突或一句对白开始…' : '写下一段见闻，或一个还没想清楚的问题…'}
        onFocus={() => {
          if (!concealed) { reveal(true); return; }
          reveal(true);
          requestAnimationFrame(() => editor.current?.setSelectionRange(draft.length, draft.length));
        }}
        onKeyDown={e => { if (isChatSubmit(e) && draft.trim()) enter(); }}
      />
      <div className="desk-controls">
        <div role="group" aria-label="选择去处">
          {purposes.map(kind => <button type="button" key={kind} aria-pressed={purpose === kind}
            disabled={failed && purpose !== kind}
            onClick={() => {
              if (kind !== purpose) { choose(kind); reveal(false); }
              requestAnimationFrame(() => editor.current?.focus());
            }}>
            <Icon name={kind === 'plan' ? 'plan' : 'method'} />
            {kind === 'plan' ? '故事构思' : '随手积累'}
            {drafts[kind] && kind !== purpose && <span className="desk-dot" aria-label="有草稿" />}
          </button>)}
        </div>
        <button type="button" className="desk-enter" onClick={enter}
          title="Enter 进入对话，Shift + Enter 换行。在对话中确认后才会发送。" aria-keyshortcuts="Enter">
          {plan ? '进入构思' : '进入话题'}
          <span><Icon name="send" /></span>
        </button>
      </div>
    </div>
    {failed ? <p role="alert" className="field-error">草稿暂存失败，请先复制文字，再重试。</p> :
      revealed && draft && <p className="meta desk-draft">本机草稿 · {draft.length} 字　进入对话后再决定是否发送</p>}
  </div>;
}

export function StudioHome({ workspace, children }: { workspace:string; children: ReactNode }) {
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
  return <section className="studio-home" aria-label="交流与构思">
    <QuickStart prefix={prefix} />
    {children}
    {current && <div className="studio-home-entries">{purposes.map(purpose => {
      const item = last(purpose);
      if (!item) return null;
      const path = prefix + purpose + ':';
      const branch = readLocal(path + item.id + ':branch');
      const pending = readLocal(path + item.id + ':draft:' + branch);
      return <button type="button" key={purpose} className="desk-row" onClick={() => setView({ kind:'studio',purpose,id:item.id,back:{ kind:'home' } })}>
        <Icon name={purpose === 'plan' ? 'plan' : 'records'} />
        <span>{purpose === 'plan' ? '回到讨论画布' : '接着上次聊'}</span>
        <span className="meta">{[branch && '恢复上次分支',item.question && '留有问题',pending && '有草稿',relativeTime(item.updatedAt)].filter(Boolean).join(' · ')}</span>
        <Icon name="right" />
      </button>;
    })}</div>}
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
