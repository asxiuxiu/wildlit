import { useRef, useState } from 'react';
import type { Topic } from '@inkframe/shared';
import { errorText } from '../graph/edit';
import { relativeTime } from '../lib/format';
import { useWorkspaceStatus } from '../settings/WorkspacePages';
import { type View, type Direction, useUi } from '../store';
import { Icon } from '../workbench/Icon';
import { InspirationPicker } from './InspirationPicker';
import { createWorld } from './createWorld';
import { directions, medium, tabs } from './brief';
import { readLocal, storeLocal, useTopics } from './topics';
import '../styles/worlds.css';

type WorldsView = Extract<View,{kind:'worlds'}>;
function open(topic:Topic, workspace:string, direction?:Direction) {
  const base = 'inkframe:studio:' + workspace + ':plan:' + topic.id;
  const stored = readLocal(base+':branch');
  const branch = topic.branches.includes(stored) ? stored : '';
  useUi.getState().setView({kind:'world', id:topic.id, branch, direction});
}

export function Worlds({ view }: {view:WorldsView}) {
  const workspace = useWorkspaceStatus();
  if (workspace.isError) return <button className="btn" onClick={() => void workspace.refetch()}>无法打开工作区，重试</button>;
  if (!workspace.data) return <div className="skeleton" aria-label="正在载入构思稿" />;
  return <Atlas key={workspace.data.dataDir} view={view} workspace={workspace.data.dataDir} />;
}

function Atlas({ view,workspace }: {view:WorldsView;workspace:string}) {
  const topics = useTopics();
  const setView = useUi(s => s.setView);
  const formKey = 'inkframe:studio:' + workspace + ':world-draft:';
  const [title, name] = useState(() => readLocal(formKey+'title'));
  const [premise, write] = useState(() => readLocal(formKey+'premise'));
  const [unsaved, warn] = useState(false);
  const [query, search] = useState('');
  const [archived, archive] = useState(false);
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const [picker,pick] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const list = (topics.data ?? []).filter(t => t.purpose === 'plan');
  const matches = list.filter(t => t.archived === archived && t.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  function revise(nextTitle:string, nextPremise:string) {
    name(nextTitle);
    write(nextPremise);
    warn(!storeLocal(formKey+'title',nextTitle) || !storeLocal(formKey+'premise',nextPremise));
  }
  async function start() {
    if (busy || !(title.trim() || premise.trim())) return;
    wait(true);
    try {
      const topic = await createWorld(title.trim() || premise.trim().split('\n')[0]!.slice(0,36),premise);
      revise('','');
      if (useUi.getState().view === view) open(topic,workspace,'world');
    } catch (e) { fail(errorText(e)); wait(false); }
  }
  return <div className="page atlas" data-testid="worlds">
    <div className="atlas-shell">
      <header>
        <h1>构思稿</h1>
        <button className="btn btn-ghost" onClick={() => setView({kind:'home'})}><Icon name="chat"/>回到对话</button>
      </header>
      <details open={!!(title || premise)}>
        <summary>手动添加</summary>
        <form onSubmit={e => { e.preventDefault(); void start(); }} className="atlas-new">

          <header><h2>构思稿</h2>
            <button type="button" className="btn-text" disabled={busy || !topics.data} onClick={() => pick(true)}><Icon name="spark" />从积累取材</button>
          </header>
          <label className="form-field">名称<input ref={field} disabled={busy} value={title} maxLength={100}
            onChange={e => revise(e.target.value,premise)} className="input" placeholder="给它一个暂定名，也可以只写想法" /></label>
          <label className="form-field">最初的想法<textarea rows={4} className="textarea" disabled={busy} value={premise} maxLength={6000}
            onChange={e => revise(title,e.target.value)} placeholder="最想记住的细节…" /></label>
          {error && <span className="field-error" role="alert">未能创建，请重试。{error}</span>}
          {unsaved && <span className="field-error" role="alert">草稿暂存失败，离开前请先复制。</span>}
          <button className="btn btn-primary" disabled={busy || !(title.trim() || premise.trim())}>
            {busy ? '正在创建…' : '保存构思'}<Icon name="right"/>
          </button>
        </form>
      </details>
      <section className="atlas-shelf">
          <div className="atlas-search">
            <input type="search" className="input" placeholder="按名称搜索" aria-label="搜索构思稿" value={query} onChange={e => search(e.target.value)}/>
            <label><input type="checkbox" checked={archived} onChange={e => archive(e.target.checked)}/> 已归档</label>
          </div>
          {topics.isPending ? <div className="skeleton" aria-label="正在载入构思稿"/> : topics.isError ?
            <button className="btn" onClick={() => void topics.refetch()}>读取失败，重试</button> :
            !matches.length ? <div className="atlas-empty"><Icon name="world" />
              <p>{query ? '没找到这个名字，试试更短的词。' : archived ? '还没有归档的构思稿。' : '在对话里保留的构思会出现在这里。'}</p></div> :
            matches.map(topic => <article key={topic.id} className="atlas-entry">
              <button className="atlas-title" onClick={() => open(topic,workspace)}>
                <strong>{topic.title}</strong><span>{relativeTime(topic.updatedAt)}</span><Icon name="right" /></button>
              <div className="atlas-tabs">{tabs.map(tab => {
                const count = topic.ideas.filter(i => medium(i.kind) === tab && !['wrong','parked'].includes(i.state)).length;
                return !count ? null : <button key={tab} onClick={() => open(topic,workspace,tab)}
                  aria-label={topic.title + ' · ' + directions[tab].title}>
                  {tab === 'world' ? '设定' : directions[tab].title} {count}
                </button>;
              })}</div>
            </article>)}
      </section>
    </div>
    {picker && <InspirationPicker topics={topics.data ?? []} room={6000-premise.length-(premise ? 2 : 0)}
      close={() => pick(false)} copy={value => {
        revise(title,[premise,value].filter(Boolean).join('\n\n'));
        pick(false);
        requestAnimationFrame(() => field.current?.form?.querySelector('textarea')?.focus());
      }} />}
  </div>;
}
