import { useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { viewOf } from '../records/RecordsPage';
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

const recentLimit = 4;

function RecentActivity({ prefix }: { prefix: string }) {
  const records = useQuery({ queryKey: ['records'], queryFn: api.records, staleTime: 0 });
  const topics = useTopics();
  const memory = useMemory().data;
  const list = topics.data?.filter(t => !t.archived) ?? [];
  const [hidden, hide] = useState('');
  const [error, fail] = useState(false);
  const setView = useUi(s => s.setView);

  // 为两类对话各保留一个入口，首页不展示话题名称或正文。
  const conversations = purposes.flatMap(purpose => {
    const key = readLocal(prefix + purpose + ':last');
    const item = list.find(t => t.purpose === purpose && t.id === key) ?? list.find(t => t.purpose === purpose);
    return item ? [item] : [];
  }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const current = conversations[0];
  const prior = current && reminder(list, memory, current.question || current.turns.at(-1)?.message || '', current, true);
  const update = (next: NonNullable<typeof memory>) => {
    fail(false);
    void saveMemory(next).catch(() => fail(true));
  };
  const recovery = records.data?.recovery ?? [];
  const recent = (records.data?.recent ?? []).filter(item =>
    !['topic', 'story', 'plan'].includes(item.kind) && !recovery.some(point => point.runId && point.runId === item.runId));
  const others = [...recovery, ...recent]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, recentLimit - conversations.length);
  if (!current && !others.length && !records.isError && !topics.isError) return null;

  return <section className="desk-recent" aria-label="最近使用">
    <div className="desk-recent-head">
      <h2>最近</h2>
      <button onClick={() => setView({ kind: 'records' })}>全部记录<Icon name="right" /></button>
    </div>
    {conversations.map(item => {
      const purpose = item.purpose;
      const path = prefix + purpose + ':' + item.id;
      const branch = readLocal(path + ':branch');
      const pending = readLocal(path + ':draft:' + branch);
      const detail = [branch && '恢复上次分支', item.question && '留有问题', pending && '有草稿', relativeTime(item.updatedAt)].filter(Boolean).join(' · ');
      return <button key={purpose} className="desk-row" onClick={() => setView({ kind: 'studio', purpose, id: item.id, back: { kind: 'home' } })}>
        <Icon name={purpose === 'plan' ? 'plan' : 'chat'} />
        <span>{purpose === 'plan' ? '回到讨论画布' : '接着上次聊'}</span>
        <span className="meta" title={detail}>{detail}</span>
      </button>;
    })}
    {others.map(item => {
      const detail = item.detail + ' · ' + relativeTime(item.at);
      return <button className="desk-row" key={item.kind + item.id} onClick={() => setView(viewOf(item))}>
        <Icon name={item.kind === 'reading' ? 'library' : item.kind === 'reflection' ? 'bookmark' : item.kind === 'method' ? 'method' : 'records'} />
        <span title={item.title}>{item.title}</span><span className="meta" title={detail}>{detail}</span>
      </button>;
    })}
    {topics.isError && <button className="desk-row" onClick={() => void topics.refetch()}>话题读取失败，重试</button>}
    {records.isError && <button className="desk-row" onClick={() => void records.refetch()}>记录加载失败，重试</button>}
    {memory && prior && hidden !== prior.idea.id && <details className="desk-reminder">
      <summary>你曾留下 · {prior.reason}</summary>
      <p>{prior.idea.body}</p>
      <div className="row-actions">
        <button className="btn-text" onClick={() => setView({ kind: 'studio', purpose: prior.topic.purpose, id: prior.topic.id, target: prior.idea.id, back: { kind: 'home' } })}>查看原话</button>
        <button className="btn-text" onClick={() => hide(prior.idea.id)}>这次略过</button>
        <button className="btn-text" onClick={() => update({ ...memory, hidden: [...memory.hidden, prior.idea.id] })}>不相关，不再提示</button>
        <button className="btn-text" onClick={() => update({ ...memory, home: false })}>关闭首页旧事提示</button>
      </div>
      {error && <span role="alert">未能保存设置，请重试。</span>}
    </details>}
  </section>;
}

export function StudioHome({ workspace, children }: { workspace: string; children: ReactNode }) {
  const prefix = 'inkframe:studio:' + workspace + ':';
  return <>
    <QuickStart prefix={prefix} />
    {children}
    <RecentActivity prefix={prefix} />
  </>;
}
