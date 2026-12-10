import { memo, useCallback, useRef } from 'react';
import { SCENE_FIELDS, SCENES_MAX, type Scene, type SceneFieldKey, type SceneListContent } from '@inkframe/shared';
import { useFocusTarget } from '../FocusTarget';
import { AutoTextarea } from './AutoTextarea';

interface SceneListFormProps {
  content: SceneListContent;
  readOnly: boolean;
  onChange: (content: SceneListContent) => void;
  onBlur: () => void;
}

const BODY_FIELDS = SCENE_FIELDS.filter((field) => field.key !== 'title');

const nextId = (scenes: Scene[]): string => `s${scenes.reduce((max, scene) => Math.max(max, Number(scene.id.slice(1)) || 0), 0) + 1}`;
const blank = (id: string): Scene => ({ id, title: '', goal: '', obstacle: '', turn: '', result: '', link: '' });
const filled = (scene: Scene): boolean => SCENE_FIELDS.some((field) => scene[field.key].trim() !== '');

const Field = memo(function Field({ sceneId, field, value, readOnly, onChange, onBlur }: {
  sceneId: string;
  field: (typeof SCENE_FIELDS)[number];
  value: string;
  readOnly: boolean;
  onChange: (sceneId: string, key: SceneFieldKey, value: string) => void;
  onBlur: () => void;
}) {
  const row = useRef<HTMLLabelElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const path = `${sceneId}.${field.key}`;
  const located = useFocusTarget({ kind: 'field', path }, row, input);
  return (
    <label className="scene-field" ref={row} data-key={field.key} data-target={`field:${path}`} data-located={located}>
      <span className="scene-field-label">{field.label}</span>
      <AutoTextarea
        id={`scene-${path}`}
        ref={input}
        className="opening-input"
        rows={1}
        value={value}
        readOnly={readOnly}
        placeholder={readOnly ? '（未填写）' : field.hint}
        onChange={(event) => onChange(sceneId, field.key, event.target.value)}
        onBlur={onBlur}
        data-testid={`scene-${path}`}
      />
    </label>
  );
});

/**
 * 场景清单（PRAC-042）：每场戏一行，目标、阻碍、转折、结果、承接。
 * 场景 id 稳定：上移、下移、删除别的场景都不改它，反馈与版本比较按 id 定位（PRAC-051）。
 */
export function SceneListForm({ content, readOnly, onChange, onBlur }: SceneListFormProps) {
  const latest = useRef({ content, onChange });
  latest.current = { content, onChange };
  const setField = useCallback((sceneId: string, key: SceneFieldKey, value: string) => {
    const { content: current, onChange: emit } = latest.current;
    emit({ scenes: current.scenes.map((scene) => (scene.id === sceneId ? { ...scene, [key]: value } : scene)) });
  }, []);
  const scenes = content.scenes;
  const focusScene = (id: string): void => {
    window.requestAnimationFrame(() => {
      const element = document.getElementById(`scene-${id}.title`);
      element?.scrollIntoView({ block: 'center', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      element?.focus({ preventScroll: true });
    });
  };
  const add = (after?: number): void => {
    if (scenes.length >= SCENES_MAX) return;
    const id = nextId(scenes);
    const at = after === undefined ? scenes.length : after + 1;
    onChange({ scenes: [...scenes.slice(0, at), blank(id), ...scenes.slice(at)] });
    focusScene(id);
  };
  const move = (index: number, delta: -1 | 1): void => {
    const target = index + delta;
    if (target < 0 || target >= scenes.length) return;
    const next = [...scenes];
    [next[index], next[target]] = [next[target]!, next[index]!];
    onChange({ scenes: next });
  };
  const remove = (index: number): void => {
    if (scenes.length <= 1) { onChange({ scenes: [blank(scenes[0]!.id)] }); return; }
    onChange({ scenes: scenes.filter((_, i) => i !== index) });
  };
  const done = scenes.filter(filled).length;

  return (
    <div className="opening-form scene-form">
      <div className="scene-column">
      <ol className="scene-list">
        {scenes.map((scene, index) => (
          <li key={scene.id} className="scene-item" data-testid={`scene-item-${index + 1}`}>
            <div className="scene-head">
              <span className="opening-field-index mono" aria-hidden="true">{index + 1}</span>
              <Field sceneId={scene.id} field={SCENE_FIELDS[0]} value={scene.title} readOnly={readOnly} onChange={setField} onBlur={onBlur} />
              {readOnly ? null : (
                <span className="scene-tools">
                  <button type="button" className="icon-button" onClick={() => move(index, -1)} disabled={index === 0} aria-label={`把场景 ${index + 1} 上移`} title="上移">↑</button>
                  <button type="button" className="icon-button" onClick={() => move(index, 1)} disabled={index === scenes.length - 1} aria-label={`把场景 ${index + 1} 下移`} title="下移">↓</button>
                  <button type="button" className="icon-button" onClick={() => remove(index)} aria-label={`删除场景 ${index + 1}`} title="删除这场戏">×</button>
                </span>
              )}
            </div>
            <div className="scene-grid">
              {BODY_FIELDS.map((field) => <Field key={field.key} sceneId={scene.id} field={field} value={scene[field.key]} readOnly={readOnly} onChange={setField} onBlur={onBlur} />)}
            </div>
            {readOnly || index === scenes.length - 1 ? null : <button type="button" className="scene-insert" onClick={() => add(index)} aria-label={`在场景 ${index + 1} 后插入一场`}>＋ 在这里插入一场</button>}
          </li>
        ))}
      </ol>
      {readOnly ? null : (
        <button type="button" className="btn scene-add" onClick={() => add()} disabled={scenes.length >= SCENES_MAX} data-testid="scene-add">＋ 添加一场戏</button>
      )}
      </div>
      <nav className="structure-preview" aria-label={`场景预览：已写 ${done}/${scenes.length} 场`}>
        <span className="structure-preview-title">场景预览 <span className="mono">{done}/{scenes.length}</span></span>
        {scenes.map((scene, index) => (
          <button key={scene.id} type="button" className="structure-step" data-filled={filled(scene)} onClick={() => focusScene(scene.id)} title={scene.title || `场景 ${index + 1}`}>
            <span className="structure-dot mono" aria-hidden="true">{index + 1}</span>
            <span className="structure-step-label">{scene.title.trim() || `场景 ${index + 1}`}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
