import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ChapterOutlineEntry } from '@inkframe/shared';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useBook } from '../graph/data';
import { useGraphUi } from '../graph/state';
import { errorText } from '../graph/edit';
import { api } from '../lib/api';
import { useUi } from '../store';

function groupsOf(entries: ChapterOutlineEntry[]): ChapterOutlineEntry[][] {
  const groups: ChapterOutlineEntry[][] = [];
  for (const entry of entries) {
    const last = groups.at(-1);
    if (!last || last[0]?.volume !== entry.volume || last.length >= 25) groups.push([entry]);
    else last.push(entry);
  }
  return groups;
}

export function OutlinePage({ bookId }: { bookId: string }) {
  const book = useBook(bookId);
  const setView = useUi((state) => state.setView);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const model = useQuery({ queryKey: ['default-model'], queryFn: api.getDefaultModel });
  const outline = useQuery({ queryKey: ['book-outline', bookId], queryFn: () => api.getBookOutline(bookId), refetchInterval: (query) => {
    const status = query.state.data?.progress?.state;
    return status === 'running' || status === 'stopping' ? 2000 : false;
  } });
  const groups = useMemo(() => groupsOf(outline.data?.entries ?? []), [outline.data?.entries]);
  const total = outline.data?.entries.length ?? 0;
  const covered = outline.data?.entries.filter((entry) => entry.card).length ?? 0;
  const progress = outline.data?.progress;
  const running = progress?.state === 'running' || progress?.state === 'stopping';

  const change = async (start: boolean): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      if (start) { await api.seedBuiltinLens(); await api.startBookOutline(bookId); }
      else await api.stopBookOutline(bookId);
      setConfirm(false);
      await outline.refetch();
    } catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  };

  return (
    <div className="page outline-page" data-testid="book-outline">
      <div className="page-heading">
        <div><h1>{book?.title ?? '参考书'} · 全书大纲</h1><p>已覆盖 {covered.toLocaleString()} / {total.toLocaleString()} 章</p></div>
        <div className="row-actions">
          <button type="button" className="btn" onClick={() => setView({ kind: 'analysis', bookId })}>回拆书分析</button>
          {running ? <button type="button" className="btn" disabled={busy || progress?.state === 'stopping'} onClick={() => void change(false)}>停止生成</button> : (
            <button type="button" className="btn btn-primary" disabled={!model.data || total === covered || outline.isLoading} onClick={() => { setError(''); setConfirm(true); }}>{covered ? '继续生成大纲' : '生成全书大纲'}</button>
          )}
        </div>
      </div>
      <section className="outline-progress" aria-label="章纲覆盖">
        <progress value={covered} max={Math.max(total, 1)} />
        <p className="meta">{running ? '按章节分批读取，完成一批就能查看。停止后保留已经生成的章纲。' : '点击有章纲的章节可查看原文依据与拆书过程。缺失章节可以继续生成。'}</p>
        {!model.isLoading && !model.data ? <p className="meta">在「设置 · 模型来源」选择默认模型后即可生成。</p> : null}
        {progress?.message ? <p role="status">{progress.message}</p> : null}
        {outline.isError ? <p role="alert">{errorText(outline.error)}</p> : null}
        {error && !confirm ? <p role="alert">{error}</p> : null}
      </section>
      <div className="outline-groups">
        {groups.map((group) => {
          const first = group[0]!;
          return <details key={first.ordinal} open={open === first.ordinal}>
            <summary onClick={(event) => { event.preventDefault(); setOpen(open === first.ordinal ? null : first.ordinal); }}><b>{first.volume ? `${first.volume} · ` : ''}第 {first.ordinal}–{group.at(-1)!.ordinal} 章</b><span className="meta">{group.filter((entry) => entry.card).length} / {group.length} 章</span></summary>
            {open === first.ordinal ? <StageReview bookId={bookId} entries={group} model={model.data?.modelId} /> : null}
            {open === first.ordinal ? group.map(({ ordinal, chapterTitle, card }) => <article key={ordinal} className="outline-row">
              <div><span className="meta">{chapterTitle}</span><h3>{card?.title ?? '尚无章纲'}</h3></div>
              {card ? <div><p>{card.role}</p>{card.beats?.length ? <ol>{card.beats.map((beat, index) => <li key={index}>{beat}</li>)}</ol> : null}<p className="meta">{card.endState}</p>
                <button type="button" className="btn-text" onClick={() => openCard(bookId, card)}>查看章纲依据</button></div> : null}
            </article>) : null}
          </details>;
        })}
      </div>
      {confirm ? <ConfirmDialog title="生成缺失章节的章纲？" message={`将使用 ${model.data!.modelId} 分批读取未覆盖的 ${total - covered} 章原文。每批最多 5 章，消耗模型额度，可随时停止。${error ? ` ${error}` : ''}`} confirmLabel="开始生成" busy={busy} onConfirm={() => void change(true)} onCancel={() => setConfirm(false)} /> : null}
    </div>
  );
}

function openCard(bookId: string, card: NonNullable<ChapterOutlineEntry['card']>): void {
  useGraphUi.getState().setView('1');
  useGraphUi.setState({ selection: card.id, inspectorTab: 'evidence' });
  useUi.getState().setView({ kind: 'analysis', bookId, runId: card.runId });
  useUi.getState().revealInspector();
}

function StageReview({ bookId, entries, model }: { bookId: string; entries: ChapterOutlineEntry[]; model?: string }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const from = entries[0]!.ordinal;
  const to = entries.at(-1)!.ordinal;
  const count = entries.filter((entry) => entry.card).length;
  const stage = useQuery({ queryKey: ['outline-stage', bookId, from, to, count], queryFn: () => api.getOutlineStage(bookId, from, to) });
  const data = stage.data;

  const analyze = async (): Promise<void> => {
    setBusy(true);
    setError('');
    try { await api.analyzeOutlineStage(bookId, from, to); setConfirm(false); await stage.refetch(); }
    catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  };

  return <section className="stage-review" aria-label="阶段节奏复盘">
    <div className="row-actions"><b>{data?.analysis.title ?? '阶段节奏复盘'}</b><button className="btn btn-sm" type="button" disabled={count < 2 || !model || busy} onClick={() => { setError(''); setConfirm(true); }}>{data ? '更新复盘' : '分析这一段'}</button></div>
    {data?.stale ? <p className="meta">章纲已有更新，这份复盘基于较早的材料。</p> : null}
    {data ? <>
      <p>{data.analysis.summary}</p>
      <ol className="stage-beats">{data.analysis.turningPoints.map((beat, index) => <li key={index}><b>{beat.kind}</b> {beat.finding}
        <span className="stage-sources">{[...new Set(beat.chapters)].map((ordinal) => {
          const entry = entries.find((item) => item.ordinal === ordinal);
          return entry?.card ? <button className="btn-text" type="button" key={ordinal} onClick={() => openCard(bookId, entry.card!)}>第 {ordinal} 章</button> : null;
        })}</span>
      </li>)}</ol>
      {data.analysis.openQuestions.length ? <p className="meta">待核对 · {data.analysis.openQuestions.join('；')}</p> : null}
    </> : <p className="meta">从已生成的章纲中找推进、加压、高潮和兑现。每个判断都可回到支撑它的章节。</p>}
    {stage.isError ? <p role="alert">{errorText(stage.error)}</p> : null}
    {confirm ? <ConfirmDialog title="复盘这段剧情节奏？" message={`将向 ${model} 发送第 ${from}–${to} 章已生成的 ${count} 份章纲。${error ? ` ${error}` : ''}`} confirmLabel="发送并复盘" busy={busy} onConfirm={() => void analyze()} onCancel={() => setConfirm(false)} /> : null}
  </section>;
}
