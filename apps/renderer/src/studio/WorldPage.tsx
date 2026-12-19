import { useEffect, useState } from 'react';
import type { Topic } from '@inkframe/shared';
import { useWorkspaceStatus } from '../settings/WorkspacePages';
import { useUi, type View } from '../store';
import { References } from './References';
import { readLocal, storeLocal, useTopics } from './topics';
import { useTopicModel } from './TopicModel';
import { World } from './World';

type WorldView = Extract<View, { kind:'world' }>;
export function WorldPage({ view }: { view:WorldView }) {
  const topics = useTopics();
  const workspace = useWorkspaceStatus();
  if (topics.isError || workspace.isError) return <div className="empty" role="alert">暂时无法读取构思稿。
    <button className="btn" onClick={() => { void topics.refetch(); void workspace.refetch(); }}>重试</button></div>;
  if (!topics.data || !workspace.data) return <div className="skeleton" aria-label="正在打开构思稿" />;
  const topic = topics.data.find(t => t.id === view.id && t.purpose === 'plan');
  if (!topic) return <div className="empty">找不到这份构思稿。
    <button className="btn" onClick={() => useUi.getState().setView({kind:'worlds'})}>其他构思稿</button></div>;
  const prefix = 'inkframe:studio:' + workspace.data.dataDir + ':plan:';
  return <Workspace key={topic.id} topic={topic} prefix={prefix} view={view} />;
}

function Workspace({ topic, prefix, view }: { topic:Topic; prefix:string; view:WorldView }) {
  const setView = useUi(s => s.setView);
  const [references, show] = useState(false);
  const base = prefix + topic.id;
  const model = useTopicModel(base);
  const preferred = view.branch ?? readLocal(base+':branch');
  const branch = topic.branches.includes(preferred) ? preferred : '';
  const draftKey = base+':draft:'+branch;
  const draft = readLocal(draftKey);
  useEffect(() => {
    storeLocal(prefix+'last',topic.id);
    storeLocal(base+':branch',branch);
  }, [base,branch,prefix,topic.id]);
  // 手选摘录只跟随同一分支的这次往返，不进入本机草稿、制作单、导航历史或影像描述。
  const sources = view.pendingSources?.branch === branch ? view.pendingSources.items : undefined;
  const discussion = { kind:'studio', purpose:'plan', id:topic.id, branch, sources,
    guide:view.direction === 'world' ? undefined : view.direction,
    back:{kind:'world', id:topic.id, direction:view.direction, branch} } as const;
  function onDraft(value:string) {
    if (!storeLocal(draftKey,value)) {
      useUi.getState().showToast({message:'本机暂存失败，请先复制草稿，再清理存储空间。'});
      return;
    }
    storeLocal(base+':replyTo:'+branch,'');
    setView(discussion);
    requestAnimationFrame(() => document.getElementById('studio-input')?.focus({preventScroll:true}));
  }
  return <>
    <World {...{topic,branch,base,draft,onDraft}} key={branch} direction={view.direction} preview={view.preview}
      close={turnId => setView(turnId ? {...discussion,target:turnId} : discussion)}
      onBranch={name => useUi.setState({ view:{...view,branch:name} })}
      onReferences={() => show(true)}
      onMedia={(type,initial,fromIdeas) => setView({ kind:'media',id:topic.id,branch,direction:view.direction,type,initial,fromIdeas })}
      locate={target => {
        storeLocal(base+':view','list');
        storeLocal(base+':selection',target);
        storeLocal(base+':collapsed','');
        setView({...discussion,target});
      }} />
    {references && <References topicId={topic.id} model={model.current} draft={draft} onDraft={onDraft} onClose={() => show(false)} />}
  </>;
}
