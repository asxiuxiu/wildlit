import { useState } from 'react';
import { requestedGuide, type Topic, type TopicTurn } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { errorText } from '../graph/edit';
import { saveAsPlan } from './develop';
import { useWorkspaceStatus } from '../settings/WorkspacePages';
import { type Direction, useUi } from '../store';
import { directions, tabs, workKind } from './brief';
import { formatNote, sheets, splitShots } from './worldFields';
import { NoteFields } from './WorldEditor';
import '../styles/world.css';

interface Props {
  topic:Topic;
  turn:TopicTurn;
  speaker:'author'|'ai';
  body:string;
  onClose:()=>void;
}

export function KeepReply({ topic,turn,speaker,body,onClose }:Props) {
  const workspace = useWorkspaceStatus();
  const [shots, changeShots] = useState(() => splitShots(body).map(values => ({values,include:true})));
  const [direction,setDirection] = useState<Direction>(requestedGuide(turn) ?? (shots.length ? 'video' : 'world'));
  const [text,write] = useState(body);
  const [template,choose] = useState(0);
  const [split,toggle] = useState(!!shots.length);
  const [busy,wait] = useState(false);
  const [error,fail] = useState('');
  const sheet = sheets[direction][template]!;
  const canSplit = !!shots.length && direction === 'video' && !template;
  const multiple = canSplit && split;
  const chosen = shots.filter(shot => shot.include);
  const bodies = multiple ? chosen.map(shot => formatNote(sheet,shot.values)) :
    [formatNote(sheet,{[sheet.fields[0]![0]]:text.trim()})];
  const tooLong = bodies.some(value => value.length>6000);
  const empty = multiple ? !chosen.length || chosen.some(shot => !Object.values(shot.values).some(v => v.trim())) : !text.trim();
  const original = (speaker === 'ai' ? turn.answer : turn.message) ?? '';
  const blocked = turn.cleared || turn.excluded || turn.sources.length || turn.studioNote ||
    topic.ideas.some(i => i.blocked && i.turns.includes(turn.id)) || !original.includes(body);
  const ready = !busy && !empty && !tooLong && !blocked;

  async function keep(open:boolean) {
    if (!ready) return;
    wait(true);
    fail('');
    const current = useUi.getState().view;
    try {
      if (!workspace.data) throw new Error('工作区暂时不可用，请稍后重试。');
      await saveAsPlan(topic,workspace.data.dataDir,{ op:'adopt', develop:true, id:turn.id, speaker, body, kind:workKind(direction), bodies });
      if (useUi.getState().view !== current) return;
      onClose();
      if (open) useUi.getState().setView({kind:'world',id:topic.id,branch:turn.branch,direction,preview:true});
      else {
        if (topic.purpose==='collect') useUi.getState().setView({kind:'studio',id:topic.id,branch:turn.branch,purpose:'plan'});
        useUi.getState().showToast({message:'已留到构思稿 · '+directions[direction].title+' · '+bodies.length+' 条'});
      }
    } catch (e) { fail(errorText(e)); wait(false); }
  }
  return <Modal title="留到构思稿" width={640} initialFocus="select" onClose={() => { if (!busy) onClose(); }}>
    <div className="modal-body keep-reply">
      <details>
        <summary>{speaker === 'ai' ? 'AI 提议' : '我的原话'} · {turn.branch || '主线'} · 查看原文</summary>
        <p>{body}</p>
      </details>
      <div className="ink-actions">
        <label>归入<select className="select" value={direction} disabled={busy}
          onChange={e => { setDirection(e.target.value as Direction); choose(0); }}>
          {tabs.map(tab => <option key={tab} value={tab}>{directions[tab].title}</option>)}
        </select></label>
        {direction !== 'world' && sheets[direction].length>1 && <label>类型
          <select className="select" value={template} disabled={busy} onChange={e => choose(Number(e.target.value))}>
            {sheets[direction].map((s,i) => <option key={s.name} value={i}>{s.name}</option>)}
          </select></label>}
        {canSplit && <label><input type="checkbox" checked={split} disabled={busy} onChange={e => toggle(e.target.checked)}/>
          按镜头拆分（{shots.length}）</label>}
      </div>
      {multiple ? <><p className="meta">按镜号取出以下内容，勾选要保留的镜头。原始对话可随时回看。</p>
        {shots.map(({values,include},index) => {
          const revise = (next:typeof values, checked:boolean) =>
            changeShots(shots.map((shot,i) => i === index ? {values:next,include:checked} : shot));
          return <section key={index} className="keep-shot">
            <label><input type="checkbox" checked={include} disabled={busy} onChange={e => revise(values,e.target.checked)}/>
              镜头 {index+1}</label>
            {include && <NoteFields sheet={sheet} values={values} change={next => revise(next,true)} disabled={busy}/>}
          </section>;
        })}
      </> : <label className="form-field">{direction === 'novel' ? '小说构思要点' : '保留的内容'}
        <textarea className="textarea" rows={7} maxLength={6000} value={text} onChange={e => write(e.target.value)} disabled={busy}/>
      </label>}
      {!multiple && body.length===6000 && original.length>6000 && <p className="meta">原文超过 6000 字。请核对截取范围，或回到对话选取片段。</p>}
      <p className="meta">保留原始出处和署名，可再修改、搁置或定案。</p>
      {blocked ? <p role="alert">来源已变化，或本轮设有使用限制。请回到原对话核对。</p> :
        tooLong ? <p role="alert">含栏目名称，每条最多 6000 字。请缩短内容后重试。</p> : error && <p role="alert">{error}</p>}
    </div>
    <div className="modal-actions">
      <button className="btn btn-ghost" disabled={busy} onClick={onClose}>取消</button>
      <button className="btn" disabled={!ready} onClick={() => void keep(true)}>保留并查看</button>
      <button className="btn btn-primary" disabled={!ready} onClick={() => void keep(false)}>{busy ? '保存中…' : '保留'}</button>
    </div>
  </Modal>;
}
