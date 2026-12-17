import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BookSummary } from '@inkframe/shared';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { api } from '../lib/api';
import { useUi } from '../store';
import { Icon } from '../workbench/Icon';
import { openSettingsPage } from '../settings/SettingsPage';
import { Mochi } from '../workbench/Mochi';
import { BookRow } from './BookRow';
import { RecentRuns } from './RecentRuns';
import { Term } from '../components/Glossary';
import { useSyncStatus } from '../settings/SyncPage';

export function LibraryPage() {
  const setView = useUi((state) => state.setView);
  const setCurrentChapter = useUi((state) => state.setCurrentChapter);
  const queryClient = useQueryClient();
  const [removing, setRemoving] = useState<BookSummary | null>(null);
  const books = useQuery({ queryKey: ['books'], queryFn: api.listBooks });
  const remove = useMutation({ mutationFn: (input: { bookId: string; everywhere: boolean }) => api.removeBook(input.bookId, input.everywhere), onSuccess: async () => { setRemoving(null); await queryClient.invalidateQueries({ queryKey: ['books'] }); } });
  const sync = useSyncStatus();
  const synced = sync.data?.phase === 'ready';
  const open = (book: BookSummary): void => { setCurrentChapter(book.readPosition?.chapterOrdinal ?? 1); setView({ kind: 'reader', bookId: book.id }); };
  const [filter, setFilter] = useState('');
  const term = filter.trim().toLowerCase();
  const all = books.data ?? [];
  const matches = all.filter((book) => book.title.toLowerCase().includes(term));
  const recent = all.reduce<BookSummary | undefined>((last, book) =>
    (book.readPosition?.updatedAt ?? '') > (last?.readPosition?.updatedAt ?? '') ? book : last, all[0]);
  const startImport = () => setView({ kind: 'import' });
  const empty = books.isSuccess && !all.length;

  return (
    <div className="page library-page">
      <div className="page-heading">
        <div><h1>书库</h1><p>{empty ? '从一本想学的小说开始，拆解它的写法。' : '继续阅读，或选一本参考书开始分析。'}</p></div>
        {books.isSuccess && !empty && <button type="button" className="btn btn-primary" data-testid="import-book" onClick={startImport}><Icon name="import" />导入 TXT</button>}
      </div>
      <div className="library-layout">
        <section className="panel library-books" aria-label="参考书">
          <div className="panel-head">
            <span>参考书</span>
            {all.length > 0 && <input className="input library-search" type="search" placeholder="搜索书名" aria-label="搜索书名"
              value={filter} onChange={(event) => setFilter(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Enter' && matches[0]) open(matches[0]);
              }} />}
            <span className="meta">{term ? matches.length + ' / ' : ''}{all.length} 本 · 本地</span>
          </div>
          {books.isLoading ? (
            <div className="list-skeleton">{Array.from({ length: 6 }).map((_, index) => <div key={index} className="skeleton" style={{ width: `${50 + ((index * 11) % 40)}%` }} />)}</div>
          ) : books.isError ? (
            <div className="empty"><h2>书库加载失败</h2><p className="mono meta">{books.error.message}</p><button type="button" className="btn" onClick={() => books.refetch()}>重试</button></div>
          ) : empty ? (
            <div className="empty library-empty">
              <Mochi compact />
              <h2>导入第一本参考书</h2>
              <p>自动识别章节，可拆分、合并和改名。原文件不会被改动。</p>
              <button type="button" className="btn btn-primary" data-testid="import-book" onClick={startImport}><Icon name="import" />导入 TXT</button>
              <p className="meta">请导入你有权使用的文本，喜欢的书请支持正版。<Term k="local">数据怎么保存</Term></p>
            </div>
          ) : !matches.length ? (
            <div className="empty"><h2>没有匹配的书</h2><button className="btn" type="button" onClick={() => setFilter('')}>显示全部</button></div>
          ) : (
            <div className="book-list">
              {matches.map((book) => <BookRow key={book.id} book={book} current={recent?.id === book.id}
                onOpen={() => open(book)} onAnalyze={() => setView({ kind: 'analysis', bookId: book.id })}
                onReslice={() => setView({ kind: 'reslice', bookId: book.id })} onRemove={() => setRemoving(book)} />)}
            </div>
          )}
        </section>
        {recent ? (
          <div className="library-aside">
            <section className="panel companion-summary">
              <div className="panel-head"><span>最近阅读</span><span className="status-text">本地</span></div>
              <div className="companion-summary-body">
                <Mochi />
                <p title={recent.title}>《{recent.title}》{recent.readPosition ? ` · 第 ${recent.readPosition.chapterOrdinal} 章` : ' · 尚未开始'}</p>
                <button type="button" className="btn" onClick={() => open(recent)}>{recent.readPosition ? '继续阅读' : '开始阅读'}</button>
              </div>
            </section>
            <section className="panel recent-panel">
              <div className="panel-head"><span>本书分析</span><button type="button" className="btn-text" onClick={() => setView({ kind: 'analysis', bookId: recent.id })}>进入分析</button></div>
              <div className="recent-content"><RecentRuns bookId={recent.id} /></div>
            </section>
          </div>
        ) : empty ? (
          <section className="panel library-guide">
            <div className="panel-head">第一次拆书</div>
            <ol className="first-steps">
              <li><span><b>选一段想学的开篇</b><br />核对目录，先读前三章。</span></li>
              <li><span><b>选一个想追问的角度</b><br />看开篇如何吸引人，或看人物为什么做出艰难的选择。</span></li>
              <li><span><b>回到原文核对</b><br />点开卡片，找到证据，写下自己的判断。</span></li>
              <li><span><b>留下你的读法</b><br />把触动你的细节放进积累，或带到构思里。</span></li>
            </ol>
            <p className="meta">阅读无需模型。AI 分析会将所选内容发送到你配置的模型。</p>
            <button type="button" className="btn" onClick={() => {
              window.localStorage.setItem('inkframe:settings:tab', 'models');
              openSettingsPage('ai');
              setView({ kind: 'settings' });
            }}>配置模型来源</button>
          </section>
        ) : null}
      </div>
      {removing && !synced ? <ConfirmDialog title="移除这本书" message={`《${removing.title}》的正文、章节与阅读位置会一起删除；源文件不会被改动。此操作不可撤销。`} confirmLabel="移除这本书" danger busy={remove.isPending} onCancel={() => setRemoving(null)} onConfirm={() => remove.mutate({ bookId: removing.id, everywhere: false })} /> : null}
      {removing && synced ? <ConfirmDialog title="移除这本书" message={`只从这台电脑删除：云端保留，其他设备不受影响，以后可以在「设置 · 同步 · 云端的书」里重新下载。从所有设备删除：其他设备下次同步时也删除《${removing.title}》（删除前自动备份）。源文件不会被改动。`} confirmLabel="只从这台电脑删除" danger busy={remove.isPending} onCancel={() => setRemoving(null)} onConfirm={() => remove.mutate({ bookId: removing.id, everywhere: false })} secondary={{ label: '从所有设备删除', danger: true, onClick: () => remove.mutate({ bookId: removing.id, everywhere: true }) }} /> : null}
    </div>
  );
}
