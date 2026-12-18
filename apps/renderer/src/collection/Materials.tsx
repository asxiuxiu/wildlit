import { useDeferredValue, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { MATERIAL_KINDS, type Material, type MaterialKind } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { errorText } from '../graph/edit';
import { useGraphUi } from '../graph/state';
import { api } from '../lib/api';
import { useUi, type View } from '../store';

export const keyOf = (item: Material) => item.kind + ':' + item.id;

export async function openMaterial(item: Material, returnTo?: View) {
  const ui = useUi.getState();
  if (item.kind === 'passage' && item.bookId && item.chapter) {
    const { material, blockId, charStart, charEnd } = await api.passage({ bookId: item.bookId, chapter: item.chapter, quote: item.excerpt }, item);
    if (useUi.getState().view !== ui.view) return;
    ui.requestJump({ bookId: item.bookId, chapterOrdinal: material.chapter!, blockId, highlight: { charStart, charEnd } });
    ui.setView({ kind: 'reader', bookId: item.bookId, chapterOrdinal: material.chapter, ...(returnTo ? { returnTo } : {}) });
    return;
  }
  const fresh = await api.material(item.kind, item.id);
  if (useUi.getState().view !== ui.view) return;
  if (fresh.kind === 'reflection') ui.setView({ kind: 'collection', id: fresh.id, back: returnTo ?? ui.view });
  else if (fresh.kind === 'method') ui.setView({ kind: 'method', methodId: fresh.id, ...(returnTo ? { returnTo } : {}) });
  else if (fresh.nodeId && fresh.bookId && fresh.runId) {
    useGraphUi.setState({ selection: fresh.nodeId, inspectorTab: 'detail' });
    ui.setView({ kind: 'analysis', bookId: fresh.bookId, runId: fresh.runId, ...(returnTo ? { returnTo } : {}) });
    ui.revealInspector();
  }
}

export function MaterialCard({ item, live, onRemove, children }: { item: Material; live?: Material | null; onRemove?: () => void; children?: React.ReactNode }) {
  const [error, setError] = useState('');
  const changed = live && (item.stamp !== live.stamp || item.excerpt !== live.excerpt || item.title !== live.title);
  return <article className="source-piece">
    <div className="meta">{item.attribution}</div>
    <strong>{item.title}</strong>
    <p>{item.excerpt}</p>
    {live === null && <p className="meta">来源已移除或不可用，保留当时的摘录。</p>}
    {changed && <details><summary>来源有更新 · 查看新版</summary><strong>{live.title}</strong><p>{live.excerpt}</p></details>}
    <div className="ink-actions">
      {children}
      {item.kind !== 'review' && live !== null && !onRemove && <button type="button" className="btn-text" onClick={() => void openMaterial(item).catch(e => setError(errorText(e)))}>{item.kind === 'passage' ? '回到原文' : '查看来源'}</button>}
      {onRemove && <button type="button" className="btn-text" onClick={onRemove}>移除关联</button>}
    </div>
    {error && <p role="alert" className="field-error">{error}</p>}
  </article>;
}

export function MaterialPicker({ current, exclude, initial = '', limit = 16, onPick, onClose }: {
  current: Material[]; exclude?: string; initial?: string; limit?: number; onPick: (items: Material[]) => void; onClose: () => void;
}) {
  const [q, setQ] = useState(initial);
  const [filter, setFilter] = useState<MaterialKind | ''>('');
  const [selected, setSelected] = useState<Material[]>([]);
  const search = useDeferredValue(q);
  const data = useQuery({ queryKey: ['materials', search, filter], queryFn: () => api.materials(search, filter || undefined), staleTime: 0 });
  const matches = data.data?.filter(item => !(item.kind === 'reflection' && item.id === exclude) && !current.some(old => keyOf(old) === keyOf(item)));
  function toggle(item: Material) {
    setSelected(prev => prev.some(old => keyOf(old) === keyOf(item)) ? prev.filter(old => keyOf(old) !== keyOf(item)) : [...prev, item]);
  }
  return <Modal title="找材料" width={680} onClose={onClose} initialFocus="input">
    <div className="modal-body ink-flow">
      <div className="ink-search">
        <input type="search" className="input" aria-label="搜索材料" placeholder="输入主题、书名或细节，多个词用空格分开" maxLength={200} value={q} onChange={e => setQ(e.target.value)} />
        <select className="select" aria-label="材料类型" value={filter} onChange={e => setFilter(e.target.value as MaterialKind | '')}>
          <option value="">全部来源</option>{Object.entries(MATERIAL_KINDS).filter(([key]) => key !== 'review').map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </div>
      <p className="meta">本机每类显示最近 40 条匹配，切换搜索会保留已选材料。还可以选择 {limit - current.length - selected.length} 条。</p>
      {selected.length > 0 && <div className="ink-actions">{selected.map(item => <button key={keyOf(item)} type="button" className="quick-chip" onClick={() => toggle(item)}>{item.title} ×</button>)}</div>}
      <div className="ink-results">
        {data.isLoading && <div className="skeleton" style={{ height: 80 }} />}
        {data.isError && <button type="button" className="btn" onClick={() => void data.refetch()}>读取失败，重试</button>}
        {matches?.length === 0 && <p className="meta">没有更多匹配的材料。试试更短的词，或清空搜索。</p>}
        {matches?.map(item => {
          const checked = selected.some(old => keyOf(old) === keyOf(item));
          return <label key={keyOf(item)} className="ink-match" data-checked={checked}>
            <input type="checkbox" checked={checked} disabled={!checked && current.length + selected.length >= limit} onChange={() => toggle(item)} />
            <span><small className="meta">{item.attribution}</small><strong>{item.title}</strong><span>{item.excerpt}</span></span>
          </label>;
        })}
      </div>
    </div>
    <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>取消</button>
      <button type="button" className="btn btn-primary" disabled={!selected.length} onClick={() => onPick(selected)}>加入所选 · {selected.length}</button>
    </div>
  </Modal>;
}

export function CardMaterials({ items, onChange, context }: { items: Material[]; context: string; onChange?: (items: Material[]) => void }) {
  const [picking, setPicking] = useState(false);
  const [keywords, setKeywords] = useState('');
  function contextualSearch() {
    const words = new Intl.Segmenter('zh', { granularity: 'word' }).segment(context);
    const terms = new Set<string>();
    for (const { segment, isWordLike } of words) {
      if (isWordLike && segment.length > 1 && segment.length <= 20 && !['一个', '什么', '为什么', '突然', '故事', '一句话', '场景', '人物', '他们', '自己', '没有', '就是', '已经', '可能'].includes(segment)) terms.add(segment);
      if (terms.size >= 8) break;
    }
    setKeywords([...terms].join(' '));
    setPicking(true);
  }
  const live = useQuery({ queryKey: ['material-status', items], queryFn: () => api.resolveMaterials(items), enabled: !!items.length, staleTime: 0 });
  if (!onChange && !items.length) return null;
  return <section className="ink-flow card-materials">
    <div className="ink-actions"><strong>创作参考 · {items.length}</strong>
      {onChange && <button type="button" className="btn-text" disabled={items.length >= 16} onClick={() => { setKeywords(''); setPicking(true); }}>从积累找材料</button>}
    </div>
    {onChange && context.trim() && items.length < 16 && <button type="button" className="btn btn-sm" onClick={contextualSearch}>按构思里的词查找</button>}
    {live.isError && <button type="button" className="btn-text" onClick={() => void live.refetch()}>来源状态读取失败，重试</button>}
    {items.map((item, i) => <MaterialCard key={keyOf(item)} item={item} live={live.data?.[i]}>
      {onChange && <button type="button" className="btn-text" onClick={() => onChange(items.filter(other => other !== item))}>移除</button>}
    </MaterialCard>)}
    {items.length > 0 && <p className="meta">保留什么，改变什么？把你的决定写在构思笔记里。自查不会发送这些参考材料。</p>}
    {picking && onChange && <MaterialPicker current={items} initial={keywords} onClose={() => setPicking(false)} onPick={added => { onChange([...items, ...added]); setPicking(false); }} />}
  </section>;
}
