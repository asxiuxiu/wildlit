import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { IDEA_KINDS, IDEA_RELATIONS, IDEA_STATES, type Idea, type IdeaTie, type Topic, type TopicAction, type TopicSource } from '@inkframe/shared';
import { Icon } from '../workbench/Icon';
import { Modal } from '../components/Modal';
import { openMaterial } from '../collection/Materials';
import { errorText } from '../graph/edit';
import { api } from '../lib/api';
import { useUi } from '../store';
import { boardViews, IdeaViews, type BoardView } from './IdeaViews';
import { citation, originName, readLocal, storeLocal, useTopicDirectory } from './topics';
import { DirectoryMore } from './DirectoryMore';

interface BoardProps {
  topic:Topic; branch:string; target:string | undefined; base:string; busy:string;
  edit:(action:TopicAction) => Promise<boolean>; inspect:(id:string) => void; choose:(name:string) => void; discuss:(idea:Idea) => void;
}
export function IdeaBoard(props: BoardProps) {
  const { topic,edit,inspect,branch,busy,base,discuss } = props;
  const plan = topic.purpose === 'plan';
  const [mode, view] = useState<BoardView>(() => (readLocal(base + ':view') as BoardView) || (plan ? 'graph' : 'list'));
  const [selected, mark] = useState(() => props.target ?? readLocal(base + ':selection'));
  const [status, filter] = useState('');
  const [dialog, show] = useState('');
  const destinations = useTopicDirectory({scope:'all', purpose:plan ? 'collect' : 'plan'},dialog === '带入');
  const [body, write] = useState('');
  const [scope, setScope] = useState('');
  const [time, date] = useState('');
  const [kind, label] = useState<Idea['kind']>('possibility');
  const [other, pick] = useState('');
  const [relation, connect] = useState<IdeaTie['type']>('depends');
  const [tie, selectTie] = useState<IdeaTie>();
  const [version, look] = useState<number>();
  const [failed, fail] = useState('');
  const [near, local] = useState(false);
  const [expanded, enlarge] = useState(false);
  const detail = useRef<HTMLDivElement>(null);
  const historical = topic.versions.find(v => v.revision === version);
  const board = historical ? { ...topic, ideas:historical.ideas, ties:historical.ties } : topic;
  const candidates = board.ideas.filter(i => (!branch || !i.branch || i.branch === branch || mode === 'compare') &&
    (status === 'check' ? i.check : status ? i.state === status : i.state !== 'parked' && i.state !== 'wrong'));
  const idea = candidates.find(i => i.id === selected) ?? candidates.at(-1);
  const related = board.ties.filter(t => t.from === idea?.id || t.to === idea?.id);
  const items = !near || !idea ? candidates : candidates.filter(i => i === idea || related.some(t => t.from === i.id || t.to === i.id));
  const peer = (t:IdeaTie) => board.ideas.find(i => i.id === (t.from === idea?.id ? t.to : t.from));
  const live = useQuery({ queryKey:['topic-sources',topic.id,idea?.id,topic.revision], enabled:!!idea?.source,
    queryFn:async () => (await api.resolveTopicSources([idea!.source!]))[0], staleTime:0, gcTime:0 });
  const conflicts = related.filter(t => t.type === 'conflict' && peer(t)?.state === 'decided' && peer(t)?.time === time && (!peer(t)?.branch || !scope || scope === peer(t)?.branch));
  function select(id:string) {
    mark(id); storeLocal(base + ':selection',id);
    if (mode === 'list' || mode === 'wall') requestAnimationFrame(() => detail.current?.scrollIntoView({ block:'nearest' }));
  }
  useEffect(() => { if (props.target) mark(props.target); },[props.target]);
  function open(value:string, link?:IdeaTie) {
    show(value); fail(''); pick(''); selectTie(link);
    write(link?.note ?? (value === '修订想法' ? idea?.body ?? '' : ''));
    setScope(idea?.branch ?? branch); date(idea?.time ?? ''); label(idea?.kind ?? 'possibility');
  }
  const close = () => show('');
  const apply = async (action:TopicAction) => {
    if (await edit(action)) { close(); look(undefined); }
    else fail('暂时未能保存。请关闭窗口查看原因，核对当前版本后再试。');
  };
  const go = (source:TopicSource) => {
    const ui = useUi.getState();
    if (source.kind === 'topic') {
      const view = ui.view;
      void api.topic(source.id).then(owner => {
        const item = owner.ideas.find(i => i.id === source.item) ?? owner.turns.find(t => t.id === source.item);
        if (!item) return fail('来源已移除，仍可查看当时的摘录。');
        if (useUi.getState().view === view) ui.setView({ kind:'studio',purpose:owner.purpose,id:source.id,branch:item.branch,
          target:source.item,back:{ kind:'studio',purpose:topic.purpose,id:topic.id,branch } });
      }).catch(e => fail(errorText(e)));
    } else void openMaterial(source,{ kind:'studio',purpose:topic.purpose,id:topic.id,branch,target:idea?.id }).catch(e => fail(errorText(e)));
  };
  const title = (item:Idea) => [IDEA_KINDS[item.kind],originName[item.origin],IDEA_STATES[item.state],item.branch,item.time,item.check && '需要复核'].filter(Boolean).join(' · ');
  const otherOptions = <>{board.ideas.filter(i => i.id !== idea?.id && i.state !== 'wrong').map(i => <option key={i.id} value={i.id}>{i.body.slice(0,50)}</option>)}</>;
  const deps = related.filter(t => t.accepted && ((t.type === 'causes' && t.from === idea?.id) || (t.type === 'depends' && t.to === idea?.id)));
  return <aside className={'studio-board ink-flow' + (expanded ? ' enlarged' : '')} aria-label={plan ? '构思画布' : '本次发现'} data-testid="studio-board">
    <div className="ink-search">
      <h2>{plan ? '讨论画布' : '本次发现'}</h2>
      <button className="btn-text" onClick={() => enlarge(!expanded)}>{expanded ? '还原' : '展开查看'}</button>
      <select className="select" aria-label="画布视图" value={mode} onChange={e => { view(e.target.value as BoardView); storeLocal(base+':view',e.target.value); }}>
        {Object.entries(boardViews).filter(([v]) => plan || ['graph','wall','list','time','feeling'].includes(v)).map(([v,name]) => <option key={v} value={v}>{name}</option>)}
      </select>
    </div>
    <div className="ink-actions">
      <select className="select" aria-label="查看状态" value={status} onChange={e => filter(e.target.value)}>
        <option value="">当前想法</option>{Object.entries(IDEA_STATES).map(([v,name]) => <option key={v} value={v}>{name}</option>)}<option value="check">需要复核</option>
      </select>
      {plan && <button className="btn-text" disabled={!!historical} onClick={() => open('另开分支')}>＋ 分支</button>}
      {!!topic.versions.length && <select className="select" aria-label="讨论版本" value={version ?? ''} onChange={e => look(e.target.value ? Number(e.target.value) : undefined)}>
        <option value="">当前版</option>{[...topic.versions].reverse().map(v => <option key={v.revision} value={v.revision}>版本 {v.revision} · {v.reason}</option>)}
      </select>}
    </div>
    {historical && <div className="source-piece">历史预览 · {historical.ideas.length} 条想法，当前有 {topic.ideas.length} 条
      <details><summary>查看差异</summary>{[...new Set([...topic.ideas,...historical.ideas].map(i => i.id))].map(key => {
        const old = historical.ideas.find(i => i.id === key);
        const now = topic.ideas.find(i => i.id === key);
        return JSON.stringify(old) !== JSON.stringify(now) && <p key={key}>{old ? title(old) + ' ' + old.body : '无'} → {now ? title(now) + ' ' + now.body : '已移除'}</p>;
      })}</details>
      <button className="btn" onClick={() => void apply({ op:'restore',version:historical.revision })}>恢复为新版本</button></div>}
    {items.length ? <IdeaViews topic={board} items={items} mode={mode} selected={idea?.id ?? ''} select={select} /> : <p className="meta">{status ? '没有符合条件的想法。' : '暂时没有发现。可以继续聊，也可以选一句原话留下。'}</p>}
    {failed && !dialog && <p role="alert">{failed}</p>}
    {idea && <div className="studio-detail ink-flow" ref={detail}>
      <div className="ink-search"><b>{title(idea)}</b><button className="btn-text" aria-pressed={near} onClick={() => local(!near)}>{near ? '显示全部' : '只看附近'}</button></div>
      <p>{idea.body}</p>
      <div className="ink-actions">{idea.turns.map(id => <button className="btn-text" key={id} onClick={() => inspect(id)}>回到第 {topic.turns.findIndex(t => t.id === id)+1} 轮原话</button>)}
        {idea.source && <span className="meta">{idea.source.attribution} · {idea.source.title}</span>}
        {idea.source && live.data && <button className="btn-text" onClick={() => go(idea.source!)}>查看来源</button>}
      </div>
      {idea.source && live.data === null && <p>来源已移除，保留当时摘录。</p>}
      {idea.source && live.data && live.data.stamp !== idea.source.stamp && <details><summary>来源已更新 · 对照新版</summary>
        <p>{live.data.excerpt}</p>{!historical && <button className="btn" onClick={() => void apply({ op:'refresh',id:idea.id,source:live.data! })}>换到新版</button>}</details>}
      {!historical && <div className="ink-actions">
        {idea.state === 'proposed' && <button className="btn btn-primary" disabled={!!busy} onClick={() => void apply({ op:'change',id:idea.id,state:'kept' })}>{plan ? '保留可能' : '留下'}</button>}
        {idea.state === 'kept' && !plan && <button className="btn-text" onClick={() => void apply({ op:'change',id:idea.id,state:'proposed' })}>撤销收藏</button>}
        {plan && !idea.source && idea.kind !== 'reading' && idea.state !== 'wrong' && <button className="btn" onClick={() => open(idea.state === 'decided' ? '撤回决定' : '定下来')}>{idea.state === 'decided' ? '撤回决定' : '定下来'}</button>}
        {idea.check && <button className="btn" onClick={() => void apply({ op:'change',id:idea.id,check:false })}>复核后保留</button>}
        <button className="btn-text" onClick={() => discuss(idea)}>围绕它聊</button>
        <button className="btn-text" onClick={() => open('带入')}>{plan ? '另存到积累' : '带入构思'}</button>
        <details className="studio-idea-more" key={idea.id}>
          <summary><Icon name="more" />更多操作</summary>
          <div>
            {!idea.source && <button className="btn-text" onClick={() => open('修订想法')}>修订</button>}
            <button className="btn-text" onClick={() => open('我的看法')}>{idea.source || idea.kind === 'reading' ? '作为一种可能' : '写下我的看法'}</button>
            {idea.state !== 'decided' && <button className="btn-text" onClick={() => void apply({ op:'change',id:idea.id,state:idea.state === 'parked' || idea.state === 'wrong' ? 'kept' : 'parked' })}>{idea.state === 'parked' || idea.state === 'wrong' ? '恢复为待定' : '先搁置'}</button>}
            {idea.origin === 'ai' && idea.state !== 'decided' && <button className="btn-text" onClick={() => void apply({ op:'change',id:idea.id,state:'wrong' })}>理解错了</button>}
            <button className="btn-text" onClick={() => void apply({ op:'change',id:idea.id,blocked:!idea.blocked })}>{idea.blocked ? '允许本地联想' : '不要在别处提起'}</button>
            {items.length > 1 && <button className="btn-text" onClick={() => open('添加关系')}>添加关系</button>}
          </div>
        </details>
      </div>}
      {related.map(t => <div key={t.id} className="source-piece">
        <small>{t.accepted ? '已确认' : 'AI 建议'} · {t.from === idea.id ? '本项 → ' : '本项 ← '}{IDEA_RELATIONS[t.type]} · {peer(t)?.body.slice(0,64)}</small>
        <p>{t.note}</p>
        {!historical && <div className="ink-actions"><button className="btn-text" onClick={() => open('核对关系',t)}>核对关系</button>
          <button className="btn-text" onClick={() => void apply({ op:'tie',id:t.id,remove:true })}>解除关系</button></div>}
      </div>)}
    </div>}
    {dialog && <Modal title={dialog} onClose={close}>
      <div className="modal-body ink-flow">
        {dialog === '另开分支' ? <><input className="input" placeholder="这一支在讨论哪种可能？" aria-label="分支名称" maxLength={80} value={body} onChange={e => write(e.target.value)} />
          <button className="btn btn-primary" disabled={!body.trim()} onClick={() => void apply({ op:'branch',name:body })}>进入分支</button></> :
          idea && <>
            <p>{title(idea)}</p><blockquote>{idea.body}</blockquote>
            {dialog === '带入' ? <>
              <select className="select" value={other} aria-label="带到哪里" onChange={e => pick(e.target.value)}>
                <option value="">{plan ? '新话题' : '新构思'}</option>
                {destinations.items.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}
              </select>
              <DirectoryMore directory={destinations}/>
              <button className="btn btn-primary" onClick={() => useUi.getState().setView({ kind:'studio',purpose:plan ? 'collect' : 'plan',
                ...(other ? { id:other } : {}), sources:[citation(topic,idea)],back:{ kind:'studio',purpose:topic.purpose,id:topic.id,branch,target:idea.id } })}>带上这条摘录</button>
            </> : dialog === '我的看法' ? <>
              <select aria-label="合并来源" className="select" value={other} onChange={e => pick(e.target.value)}><option value="">只用当前来源</option>{otherOptions}</select>
              {other && <p>{topic.ideas.find(i => i.id === other)?.body}</p>}
              <textarea className="textarea" rows={4} placeholder="写下自己的理解。空行分隔可拆成多条。" value={body} onChange={e => write(e.target.value)} />
              <p>保留原卡，另存 {body.split(/\n\s*\n/).filter(s => s.trim()).length} 条，关联所选原轮。</p>
              <button className="btn" disabled={!body.trim()} onClick={() => void apply({ op:'compose',ids:[idea.id,...other ? [other] : []],bodies:body.split(/\n\s*\n/).filter(s => s.trim()) })}>保存我的看法</button>
            </> : dialog === '添加关系' || dialog === '核对关系' ? <>
              {!tie && <><select aria-label="关系方向" className="select" value={relation} onChange={e => connect(e.target.value as IdeaTie['type'])}>
                {Object.entries(IDEA_RELATIONS).map(([key,value]) => <option key={key} value={key}>{value} →</option>)}</select>
                <select className="select" aria-label="关系终点" value={other} onChange={e => pick(e.target.value)}><option value="">选择终点</option>{otherOptions}</select></>}
              <textarea rows={3} className="textarea" aria-label="关系说明" maxLength={600} value={body} onChange={e => write(e.target.value)} />
              <button className="btn" disabled={!body.trim() || (!tie && !other)} onClick={() => void apply(tie ? { op:'tie',id:tie.id,note:body,remove:false } : { op:'connect',from:idea.id,to:other,type:relation,note:body })}>确认关系</button>
            </> : <>
              {dialog === '修订想法' && <><textarea className="textarea" rows={4} maxLength={6000} aria-label="新表述" value={body} onChange={e => write(e.target.value)} />
                <select className="select" aria-label="想法类型" value={kind} onChange={e => label(e.target.value as Idea['kind'])}>
                  {Object.entries(IDEA_KINDS).filter(([k]) => k !== 'reference').map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select></>}
              {plan && dialog !== '撤回决定' && <div className="ink-selects"><label>范围<select className="select" value={scope} onChange={e => setScope(e.target.value)}>
                <option value="">全局共享</option>{topic.branches.map(b => <option key={b}>{b}</option>)}</select></label>
                <label>适用时间<input className="input" value={time} maxLength={80} onChange={e => date(e.target.value)} /></label></div>}
              {dialog !== '撤回决定' && conflicts.map(t => <p key={t.id} role="alert">请核对相反的决定「{peer(t)?.body}」。可换时间、分支或取消。</p>)}
              {deps.map(t => <p key={t.id}>将提示复核「{peer(t)?.body}」 · {t.note}</p>)}
              <button className="btn btn-primary" disabled={(dialog === '定下来' && !!conflicts.length) || (dialog === '修订想法' && !body.trim())}
                onClick={() => void apply({ op:'change',id:idea.id,branch:scope,time,...(dialog === '修订想法' ? { body,kind } : { state:dialog === '定下来' ? 'decided' : 'kept' }) })}>确认{dialog}</button>
            </>}
          </>}
        {failed && <p role="alert">{failed}</p>}
        <button className="btn-text" onClick={close}>取消</button>
      </div>
    </Modal>}
  </aside>;
}
