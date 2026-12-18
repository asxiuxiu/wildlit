import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BookSummary } from '@inkframe/shared';
import { Term } from '../components/Glossary';
import { Modal } from '../components/Modal';
import { errorText } from '../graph/edit';
import { api } from '../lib/api';
import { openSettingsPage } from '../settings/SettingsPage';
import { useSyncStatus } from '../settings/SyncPage';
import { useUi } from '../store';
import { Icon } from '../workbench/Icon';
import { BookRow } from './BookRow';
import { RecentRuns } from './RecentRuns';
import '../styles/library.css';

function RemoveBook({ book, close }: { book: BookSummary; close: () => void }) {
  const queryClient = useQueryClient();
  const sync = useSyncStatus();
  const synced = sync.data?.phase === 'ready';
  const remove = useMutation({
    mutationFn: (everywhere: boolean) => api.removeBook(book.id, everywhere),
    onSuccess: async () => {
      useUi.getState().forgetViews(entry => 'bookId' in entry && entry.bookId === book.id);
      close();
      await queryClient.invalidateQueries({ queryKey: ['books'] });
      void queryClient.invalidateQueries({ queryKey: ['records'] });
    },
  });
  return <Modal title="移除这本书" width={490} initialFocus="[data-cancel]" onClose={() => { if (!remove.isPending) close(); }}>
    <div className="modal-body ink-flow">
      <strong>《{book.title}》</strong>
      {synced ? <>
        <p>只从这台电脑删除会保留云端副本。需要时可以从「设置 · 同步 · 云端的书」重新下载。</p>
        <p>从所有设备删除会先自动备份。其他设备将在下次同步时删除这本书。源文件会保留。</p>
      </> : <p>正文、章节和阅读位置会一起删除，源文件会保留。此操作无法撤销。</p>}
      {remove.isError && <p className="field-error" role="alert">移除失败，可以重试。{errorText(remove.error)}</p>}
    </div>
    <div className="modal-actions">
      <button type="button" className="btn" data-cancel disabled={remove.isPending} onClick={close}>取消</button>
      {synced && <button type="button" className="btn btn-danger" disabled={remove.isPending} onClick={() => remove.mutate(true)}>从所有设备删除</button>}
      <button type="button" className="btn btn-danger" disabled={remove.isPending || sync.isPending} onClick={() => remove.mutate(false)}>
        {synced ? '只从这台电脑删除' : '移除这本书'}
      </button>
    </div>
  </Modal>;
}

function LibraryGuide() {
  return <details className="library-guide">
    <summary>第一次拆书</summary>
    <ol className="first-steps">
      <li>导入 TXT，核对目录，读几章想学的文字。</li>
      <li>选择分析角度，比如开篇如何吸引人、人物为何做出选择。</li>
      <li>点开分析卡片，回到原文核对证据，写下自己的判断。</li>
      <li>把喜欢的细节记入积累，或带到构思里。</li>
    </ol>
    <p className="meta">阅读无需模型。AI 分析会将所选内容发送到你配置的模型。</p>
    <button type="button" className="btn-text" onClick={() => {
      window.localStorage.setItem('inkframe:settings:tab', 'models');
      openSettingsPage('ai');
      useUi.getState().setView({ kind: 'settings' });
    }}>配置模型来源</button>
  </details>;
}

export function LibraryPage() {
  const setView = useUi(state => state.setView);
  const setCurrentChapter = useUi(state => state.setCurrentChapter);
  const [removing, setRemoving] = useState<BookSummary | null>(null);
  const books = useQuery({ queryKey: ['books'], queryFn: api.listBooks });
  const [filter, setFilter] = useState('');
  const term = filter.trim().normalize('NFKC').toLowerCase();
  const all = books.data ?? [];
  const matches = all.filter(book => book.title.normalize('NFKC').toLowerCase().includes(term));
  const recent = all.reduce<BookSummary | undefined>((last, book) =>
    (book.readPosition?.updatedAt ?? '') > (last?.readPosition?.updatedAt ?? '') ? book : last, all[0]);
  const open = (book: BookSummary) => {
    setCurrentChapter(book.readPosition?.chapterOrdinal ?? 1);
    setView({ kind: 'reader', bookId: book.id });
  };
  const startImport = <button type="button" className="btn btn-primary" data-testid="import-book"
    onClick={() => setView({ kind: 'import' })}><Icon name="import" />导入 TXT</button>;
  const empty = books.isSuccess && !all.length;

  return (
    <div className="page library-page">
      {empty ? <section className="empty library-empty">
        <Icon name="library" />
        <h1>导入第一本参考书</h1>
        <p>墨构会自动识别章节。你可以在导入前调整目录，源文件会保留。</p>
        {startImport}
        <p className="meta">请导入你有权使用的文本。<Term k="local">数据怎么保存</Term></p>
        <LibraryGuide />
      </section> : <>
        <div className="page-heading">
          <div><h1>书库</h1></div>
          {books.isSuccess && startImport}
        </div>
        <div className="library-layout">
          <section className="library-books" aria-label="参考书">
            {all.length > 0 && <div className="library-tools">
              <label>
                <Icon name="search" />
                <input className="input library-search" type="search" placeholder="搜索书名" aria-label="搜索书名"
                  value={filter} onChange={event => setFilter(event.target.value)}
                  onKeyDown={event => {
                    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.repeat) return;
                    if (event.key === 'Enter' && matches[0]) open(matches[0]);
                    if (event.key === 'Escape') setFilter('');
                  }} />
              </label>
              <span role="status" className="meta">{term ? matches.length + ' / ' : ''}{all.length} 本</span>
            </div>}
            {books.isLoading ? (
              <div className="list-skeleton" aria-label="正在读取书库">{Array.from({ length: 6 }).map((_, index) => <div key={index} className="skeleton" style={{ width: `${50 + ((index * 11) % 40)}%` }} />)}</div>
            ) : books.isError ? (
              <div className="empty" role="alert"><h2>书库加载失败</h2><p className="meta">{errorText(books.error)}</p><button type="button" className="btn" onClick={() => books.refetch()}>重试</button></div>
            ) : !matches.length ? (
              <div className="empty"><h2>没有匹配的书</h2><button className="btn" type="button" onClick={() => setFilter('')}>显示全部</button></div>
            ) : (
              <div className="book-list">
                {matches.map(book => <BookRow key={book.id} book={book} current={recent?.id === book.id}
                  onOpen={() => open(book)} onAnalyze={() => setView({ kind: 'analysis', bookId: book.id })}
                  onReslice={() => setView({ kind: 'reslice', bookId: book.id })} onRemove={() => setRemoving(book)} />)}
              </div>
            )}
          </section>
          {recent && <aside className="library-aside">
            <h2>{recent.readPosition ? '最近阅读' : '最近导入'}</h2>
            <button type="button" className="library-resume" onClick={() => open(recent)}>
              <strong title={recent.title}>{recent.title}</strong>
              <Icon name="right" />
              <span className="meta">{recent.readPosition ? `读到第 ${recent.readPosition.chapterOrdinal} 章，共 ${recent.chapterCount} 章` : '开始阅读'}</span>
            </button>
            <div className="library-run-head"><h2>本书分析</h2>
              <button type="button" className="btn-text" onClick={() => setView({ kind: 'analysis', bookId: recent.id })}>进入分析</button>
            </div>
            <RecentRuns bookId={recent.id} />
          </aside>}
        </div>
      </>}
      {removing && <RemoveBook book={removing} close={() => setRemoving(null)} />}
    </div>
  );
}
