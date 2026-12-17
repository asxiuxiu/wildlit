import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ARTIFACT_KIND_LABELS, type ArtifactKind, type ExerciseConstraints, type ExerciseSpec } from '@inkframe/shared';
import { api, ApiError } from '../lib/api';
import { useUi, type PracticeSource, type View } from '../store';
import { Mochi } from '../workbench/Mochi';
import { AutoTextarea } from './artifacts/AutoTextarea';
import { invalidatePractice } from './data';
import { constraintLines, MATERIAL_LABELS } from './labels';

const errorText = (error: unknown): string => (error instanceof ApiError ? error.message : '操作失败，请重试');
const POVS = ['', '第一人称', '第三人称'];

function TagInput({ values, onChange, placeholder, label, testId }: { values: string[]; onChange: (values: string[]) => void; placeholder: string; label: string; testId?: string }) {
  const [text, setText] = useState('');
  const add = (): void => {
    const items = text.split(/[，,、\s]+/).map((item) => item.trim()).filter(Boolean);
    if (items.length > 0) onChange([...new Set([...values, ...items])].slice(0, 8));
    setText('');
  };
  return (
    <div className="tag-input" data-testid={testId}>
      {values.map((value) => (
        <span key={value} className="practice-chip" data-removable="true">
          {value}
          <button type="button" aria-label={`移除${label}「${value}」`} onClick={() => onChange(values.filter((item) => item !== value))}>×</button>
        </span>
      ))}
      <input
        className="tag-input-field"
        value={text}
        aria-label={`添加${label}`}
        placeholder={values.length === 0 ? placeholder : '添加…'}
        maxLength={20}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter' || event.key === ',' || event.key === '，') { event.preventDefault(); add(); }
          if (event.key === 'Backspace' && !text && values.length > 0) onChange(values.slice(0, -1));
        }}
        onBlur={add}
      />
    </div>
  );
}

/**
 * 新建练习：来源 | 可编辑定义 | 开始前确认。
 * 默认值由镜头与节点类型推导，全部可改；点「开始练习」才创建练习和第一轮空白作答（PRAC-031）。
 */
export function CreateExercise({ source, back }: { source: PracticeSource; back?: View }) {
  const setView = useUi((state) => state.setView);
  const draft = useQuery({ queryKey: ['exercise-draft', source], queryFn: () => api.exerciseDraft(source), staleTime: 0, gcTime: 0 });
  const [spec, setSpec] = useState<ExerciseSpec | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const setStatus = useUi((state) => state.setStatus);
  useEffect(() => { setStatus({ left: '本地工作区 · 已保存' }); }, [setStatus]);

  useEffect(() => { if (draft.data && !spec) setSpec(draft.data.spec); }, [draft.data, spec]);

  const cancel = (): void => setView(back ?? { kind: 'practice' });
  const supported = useMemo(() => (spec && draft.data ? draft.data.supportedConstraints[spec.artifactKind] ?? [] : []), [spec, draft.data]);

  if (draft.isError) {
    return <div className="page"><div className="empty" role="alert"><p>没能读取练习来源：{errorText(draft.error)}</p><div className="row-actions"><button type="button" className="btn" onClick={() => void draft.refetch()}>重试</button><button type="button" className="btn btn-ghost" onClick={cancel}>返回</button></div></div></div>;
  }
  if (!draft.data || !spec) {
    return (
      <div className="page create-exercise" aria-busy="true">
        {[0, 1, 2].map((column) => <section key={column} className="panel create-column"><div className="list-skeleton">{[50, 80, 65, 90].map((width) => <div key={width} className="skeleton" style={{ width: `${width}%` }} />)}</div></section>)}
      </div>
    );
  }

  const data = draft.data;
  const goalValid = spec.goal.trim().length >= 4 && spec.goal.length <= 300;
  const patch = (next: Partial<ExerciseSpec>): void => setSpec({ ...spec, ...next });
  const patchConstraints = (next: Partial<ExerciseConstraints>): void => {
    const merged = { ...spec.constraints, ...next };
    for (const key of Object.keys(merged) as Array<keyof ExerciseConstraints>) if (merged[key] === undefined) delete merged[key];
    patch({ constraints: merged });
  };
  const switchKind = (kind: ArtifactKind): void => {
    // 切产物换成该产物的默认限制，用户填过的禁用词保留
    patch({ artifactKind: kind, constraints: { ...(data.constraintsByKind[kind] ?? {}), ...(spec.constraints.forbidden ? { forbidden: spec.constraints.forbidden } : {}) } });
  };
  const numberField = (key: 'chapterCount' | 'maxChars', label: string, unit: string, min: number, max: number) => supported.includes(key) ? (
    <label className="form-field form-field-inline">
      <span>{label}</span>
      <span className="number-unit">
        <input className="input" type="number" min={min} max={max} value={spec.constraints[key] ?? ''} placeholder="不限" onChange={(event) => patchConstraints({ [key]: event.target.value === '' ? undefined : Math.max(min, Math.min(max, Number(event.target.value))) })} />
        <span className="meta">{unit}</span>
      </span>
    </label>
  ) : null;

  const start = async (): Promise<void> => {
    if (!goalValid || starting) return;
    setStarting(true);
    setError(null);
    try {
      const { exerciseId } = await api.createExercise({ sourceKind: source.sourceKind, sourceId: data.sourceId, title: data.title, spec });
      const { attemptId } = await api.createAttempt(exerciseId);
      invalidatePractice();
      setView({ kind: 'practice', exerciseId, attemptId });
    } catch (err) {
      setError(errorText(err));
      setStarting(false);
    }
  };

  return (
    <div
      className="page create-exercise"
      data-testid="create-exercise"
      onKeyDown={(event) => {
        if (event.key === 'Escape') { event.stopPropagation(); cancel(); }
        if (!event.nativeEvent.isComposing && (event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); void start(); }
      }}
    >
      <section className="panel create-column" aria-label="练习来源">
        <div className="panel-head"><span>练习来源</span></div>
        <div className="create-scroll">
          <p className="create-source-label" data-testid="create-source">{data.source.label}</p>
          <p className="meta" data-testid="create-source-detail">{data.source.detail}</p>
          {data.source.summary ? <p className="create-source-summary">{data.source.summary}</p> : null}
          {data.source.evidence.length > 0 ? (
            <ul className="create-evidence">
              {data.source.evidence.map((item) => <li key={item.id}><span className="meta mono">{item.label}</span><p>{item.quote}</p></li>)}
            </ul>
          ) : null}
          {spec.reflectionId && <p className="hint-bar">提交反馈时会发送目标和作答。只有允许参考时，才会附上这条积累的摘要和勾选的材料。</p>}
          <p className="meta create-derived">默认值来自{data.derivedFrom}，都可以改。</p>
        </div>
      </section>

      <section className="panel create-column create-definition" aria-label="练习定义">
        <div className="panel-head"><span>练习定义</span></div>
        <div className="create-scroll">
          <label className="form-field">
            <span>训练目标 {spec.goal !== data.spec.goal ? <button type="button" className="btn-text" onClick={() => patch({ goal: data.spec.goal })}>恢复默认</button> : null}</span>
            <AutoTextarea className="textarea create-goal" rows={2} value={spec.goal} maxLength={300} onChange={(event) => patch({ goal: event.target.value })} data-testid="create-goal" />
            {!goalValid ? <span className="field-error">训练目标至少 4 个字</span> : null}
          </label>
          <fieldset className="choice-group">
            <legend>写成什么</legend>
            {data.artifactKinds.map((kind) => (
              <label key={kind} className="choice" data-checked={spec.artifactKind === kind}>
                <input type="radio" name="artifact-kind" checked={spec.artifactKind === kind} onChange={() => switchKind(kind)} data-testid={`create-kind-${kind}`} />
                {ARTIFACT_KIND_LABELS[kind]}
              </label>
            ))}
          </fieldset>
          <fieldset className="choice-group">
            <legend>材料</legend>
            {(['new', 'same'] as const).map((material) => (
              <label key={material} className="choice" data-checked={spec.material === material}>
                <input type="radio" name="material" checked={spec.material === material} onChange={() => patch({ material })} />
                {MATERIAL_LABELS[material]}
              </label>
            ))}
          </fieldset>
          <fieldset className="constraint-group">
            <legend>限制</legend>
            {numberField('chapterCount', '章节数', '章', 1, 20)}
            {numberField('maxChars', '字数上限', '字', 50, 50000)}
            {supported.includes('pov') ? (
              <label className="form-field form-field-inline">
                <span>视角</span>
                <select className="input" value={spec.constraints.pov ?? ''} onChange={(event) => patchConstraints({ pov: event.target.value || undefined })}>
                  {POVS.map((pov) => <option key={pov} value={pov}>{pov || '不限'}</option>)}
                </select>
              </label>
            ) : null}
            {supported.includes('forbidden') ? (
              <div className="form-field">
                <span>禁用捷径</span>
                <TagInput values={spec.constraints.forbidden ?? []} label="禁用词" placeholder="例如：金手指、系统（回车添加）" onChange={(forbidden) => patchConstraints({ forbidden: forbidden.length ? forbidden : undefined })} testId="create-forbidden" />
              </div>
            ) : null}
          </fieldset>
          <div className="form-field">
            <span>反馈关注</span>
            <TagInput values={spec.feedbackFocus} label="关注点" placeholder="例如：期待链（回车添加）" onChange={(feedbackFocus) => patch({ feedbackFocus })} testId="create-focus" />
          </div>
          <label className="choice choice-check">
            <input type="checkbox" checked={spec.allowReference} onChange={(event) => patch({ allowReference: event.target.checked })} />
            {spec.reflectionId ? '允许作答时查看参考，反馈时发送积累摘要与所选材料' : '作答时允许查看原书证据'}
          </label>
          {spec.reflectionId && spec.allowReference && data.source.evidence.map(item => <label key={item.id} className="choice"><input type="checkbox" checked={spec.sourceEvidenceIds.includes(item.id)} onChange={e => patch({ sourceEvidenceIds: e.target.checked ? [...spec.sourceEvidenceIds, item.id].slice(0, 4) : spec.sourceEvidenceIds.filter(id => id !== item.id) })} disabled={spec.sourceEvidenceIds.length >= 4 && !spec.sourceEvidenceIds.includes(item.id)} />{item.label}（最多 4 条，每条前 120 字）</label>)}
        </div>
      </section>

      <section className="panel create-column create-confirm" aria-label="开始前确认">
        <div className="panel-head"><span>开始前确认</span></div>
        <div className="create-scroll">
          <Mochi compact />
          <p className="create-confirm-title">{ARTIFACT_KIND_LABELS[spec.artifactKind]} · 第 1 轮</p>
          <ul className="practice-rules">{constraintLines(spec).map((line) => <li key={line}>{line}</li>)}</ul>
          <p className="meta">作答区从空白开始，AI 不会预填任何正文或方案。提交后才有反馈：硬性条件、结构观察、主观效果，不打总分。</p>
          {error ? <p className="field-error" role="alert">{error}</p> : null}
        </div>
        <div className="create-actions">
          <button type="button" className="btn" onClick={cancel} disabled={starting}>取消</button>
          <button type="button" className="btn btn-primary" onClick={() => void start()} disabled={!goalValid || starting} data-testid="create-start">{starting ? '正在创建…' : '开始练习'}</button>
        </div>
      </section>
    </div>
  );
}
