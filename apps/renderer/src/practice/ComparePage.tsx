import { useEffect, useState } from 'react';
import type { ArtifactVersion, ChangeStatus, Comparison, ComparisonItem, Exercise } from '@inkframe/shared';
import { diffText } from '../lib/diff';
import { useUi } from '../store';
import { errorText, newRoundBlocker, usePracticeActions } from './actions';
import { useComparison, useExercise, useVersions } from './data';

interface Option { ref: string; label: string }

const STATUS_TEXT: Record<ChangeStatus, string> = { same: '未变', modified: '改', removed: '删', added: '增' };
const STATUS_GLYPH: Record<ChangeStatus, string> = { same: '=', modified: '~', removed: '−', added: '+' };

/** 可比较的两侧：编辑中一轮的当前草稿 + 全部版本，最新的在前 */
function compareOptions(exercise: Exercise | undefined, versions: ArtifactVersion[] | undefined): Option[] {
  if (!exercise || !versions) return [];
  const options: Option[] = [];
  for (const attempt of [...exercise.attempts].reverse()) {
    if (attempt.status === 'editing') options.push({ ref: `attempt:${attempt.id}`, label: `第 ${attempt.round} 轮 · 当前草稿` });
    for (const version of versions.filter((item) => item.attemptId === attempt.id).reverse()) options.push({ ref: version.id, label: `第 ${attempt.round} 轮 · ${version.label}` });
  }
  return options;
}

/**
 * 没指定的一侧按默认补齐：右侧取最新（有草稿取草稿），左侧取右侧之前的一个；
 * 中央与右侧变化清单用同一个函数，两边看到的是同一对。
 */
export function useCompareRefs(exerciseId: string, compare: { left: string; right: string }) {
  const exercise = useExercise(exerciseId);
  const versions = useVersions(exerciseId);
  const options = compareOptions(exercise.data, versions.data);
  const right = compare.right || options[0]?.ref || '';
  const left = compare.left || options.find((option) => option.ref !== right && options.indexOf(option) > options.findIndex((item) => item.ref === right))?.ref || options.find((option) => option.ref !== right)?.ref || '';
  return { exercise, options, left, right, loading: exercise.isLoading || versions.isLoading };
}

function Cell({ item, side }: { item: ComparisonItem; side: 'left' | 'right' }) {
  const text = side === 'left' ? item.left : item.right;
  if (text === null || !text.trim()) return <div className="compare-cell" data-empty="true">（空）</div>;
  if (item.status !== 'modified') return <div className="compare-cell">{text}</div>;
  const parts = diffText(item.left ?? '', item.right ?? '').filter((part) => part.kind === 'same' || part.kind === (side === 'left' ? 'del' : 'ins'));
  return <div className="compare-cell">{parts.map((part, index) => (part.kind === 'same' ? <span key={index}>{part.text}</span> : <mark key={index} className={`compare-${part.kind}`}>{part.text}</mark>))}</div>;
}

/** 中央：两版并排（原型 S6-18）。结构产物逐字段、正文逐段，改动处标出字级差异；可只看变化 */
export function ComparePage({ exerciseId, compare }: { exerciseId: string; compare: { left: string; right: string } }) {
  const setView = useUi((state) => state.setView);
  const { exercise, options, left, right, loading } = useCompareRefs(exerciseId, compare);
  const comparison = useComparison(left || undefined, right || undefined);
  const [onlyChanges, setOnlyChanges] = useState(false);
  const choose = (side: 'left' | 'right', ref: string): void => setView({ kind: 'practice', exerciseId, compare: { left: side === 'left' ? ref : left, right: side === 'right' ? ref : right } });
  const back = (): void => setView({ kind: 'practice', exerciseId });

  const head = (
    <div className="compare-head">
      <h1>比较版本</h1>
      <div className="compare-pickers">
        <select className="select" aria-label="左侧版本" value={left} onChange={(event) => choose('left', event.target.value)} data-testid="compare-left">
          {options.map((option) => <option key={option.ref} value={option.ref}>{option.label}</option>)}
        </select>
        <button type="button" className="btn btn-sm btn-icon" aria-label="交换左右" title="交换左右" onClick={() => setView({ kind: 'practice', exerciseId, compare: { left: right, right: left } })}>⇄</button>
        <select className="select" aria-label="右侧版本" value={right} onChange={(event) => choose('right', event.target.value)} data-testid="compare-right">
          {options.map((option) => <option key={option.ref} value={option.ref}>{option.label}</option>)}
        </select>
      </div>
      <label className="choice compare-only"><input type="checkbox" checked={onlyChanges} onChange={(event) => setOnlyChanges(event.target.checked)} data-testid="compare-only-changes" />只看变化</label>
      <span className="spacer" />
      <button type="button" className="btn btn-sm" onClick={back}>回到作答</button>
    </div>
  );

  if (!loading && options.length < 2) {
    return <div className="page compare-page" data-testid="compare-page">{head}<div className="empty"><p>至少要有两个版本才能比较：提交或定稿一次就会生成版本。</p><button type="button" className="btn" onClick={back}>回到作答</button></div></div>;
  }
  if (comparison.isError) {
    return <div className="page compare-page" data-testid="compare-page">{head}<div className="empty" role="alert"><p>{errorText(comparison.error)}</p><button type="button" className="btn" onClick={() => void comparison.refetch()}>重试</button></div></div>;
  }
  const data: Comparison | undefined = comparison.data;
  if (!data || !exercise.data) {
    return <div className="page compare-page" data-testid="compare-page">{head}<div className="list-skeleton">{[50, 90, 90, 70].map((width, index) => <div key={index} className="skeleton" style={{ width: `${width}%`, height: index === 0 ? 16 : 48 }} />)}</div></div>;
  }
  const items = onlyChanges ? data.items.filter((item) => item.status !== 'same') : data.items;
  return (
    <div className="page compare-page" data-testid="compare-page" data-stale={comparison.isFetching && comparison.isPlaceholderData}>
      {head}
      <p className="compare-summary" data-testid="compare-summary">
        {data.counts.modified + data.counts.added + data.counts.removed === 0 ? '两个版本内容相同' : [data.counts.modified ? `${data.counts.modified} 处修改` : '', data.counts.added ? `${data.counts.added} 处新增` : '', data.counts.removed ? `${data.counts.removed} 处删除` : ''].filter(Boolean).join(' · ')}
        <span className="meta"> · {data.kind === 'opening' ? '按字段比较' : data.kind === 'scene_list' ? '按场景逐栏比较，调整顺序不算改动' : '按段落比较，内容不变的段落先对齐'}</span>
      </p>
      <div className="compare-columns" role="table" aria-label="两版对照">
        <div className="compare-row compare-row-head" role="row">
          <span role="columnheader">{data.left.label}</span>
          <span role="columnheader">{data.right.label}</span>
        </div>
        {items.length === 0 ? <p className="meta compare-none">两个版本没有差别。</p> : null}
        {items.map((item) => (
          <div key={item.key} id={`cmp-${item.key}`} className="compare-row" role="row" data-status={item.status} data-testid={`compare-item-${item.key}`}>
            <div className="compare-label" role="rowheader"><span>{item.label}</span><span className="compare-tag" data-status={item.status}>{STATUS_TEXT[item.status]}</span></div>
            <Cell item={item} side="left" />
            <Cell item={item} side="right" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** 右侧：变化清单，点一项滚到对应位置；基于任一版本生成新草稿 */
export function ChangeList({ exerciseId, compare }: { exerciseId: string; compare: { left: string; right: string } }) {
  const { exercise, left, right } = useCompareRefs(exerciseId, compare);
  const comparison = useComparison(left || undefined, right || undefined);
  const actions = usePracticeActions(exerciseId);
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    if (!flash) return;
    const element = document.getElementById(`cmp-${flash}`);
    element?.setAttribute('data-flash', 'true');
    const timer = window.setTimeout(() => element?.removeAttribute('data-flash'), 1400);
    return () => { window.clearTimeout(timer); element?.removeAttribute('data-flash'); };
  }, [flash]);
  const data = comparison.data;
  const changed = data?.items.filter((item) => item.status !== 'same') ?? [];
  const blocker = newRoundBlocker(exercise.data);
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const go = (key: string): void => {
    document.getElementById(`cmp-${key}`)?.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    setFlash(null);
    window.requestAnimationFrame(() => setFlash(key));
  };
  return (
    <div className="inspector-content change-list" data-testid="change-list">
      <div className="panel-head"><span>变化清单</span>{data ? <span className="meta mono">{changed.length}</span> : null}</div>
      <div className="inspector-scroll">
        {!data ? <div className="list-skeleton">{[70, 50, 60].map((width) => <div key={width} className="skeleton" style={{ width: `${width}%` }} />)}</div> : changed.length === 0 ? <p className="meta">没有变化。</p> : (
          <ul className="change-items">
            {changed.map((item) => (
              <li key={item.key}>
                <button type="button" className="change-item" data-status={item.status} onClick={() => go(item.key)}>
                  <span className="change-glyph mono" aria-label={STATUS_TEXT[item.status]}>{STATUS_GLYPH[item.status]}</span>
                  <span className="change-label">{item.label}</span>
                  <span className="change-kind">{STATUS_TEXT[item.status]}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {data && exercise.data?.status !== 'closed' ? (
        <div className="feedback-actions">
          {[data.left, data.right].filter((side) => !side.live).map((side, index, list) => (
            <button key={side.ref} type="button" className={index === list.length - 1 ? 'btn btn-primary' : 'btn'} disabled={actions.busy !== null || blocker !== null} onClick={() => void actions.rewrite(side.ref)} data-testid="compare-rewrite">
              基于「{side.label}」生成新草稿
            </button>
          ))}
          <p className="meta">{blocker ?? '新草稿是新的一轮；旧版本保留为只读，不会被覆盖。'}</p>
        </div>
      ) : null}
    </div>
  );
}
