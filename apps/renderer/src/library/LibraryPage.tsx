import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BookSummary } from '@inkframe/shared';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { api } from '../lib/api';
import { useUi } from '../store';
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
  const recent = books.data?.find((book) => book.readPosition) ?? books.data?.[0];

  return (
    <div className="page library-page">
      <div className="page-heading"><div><h1>书库</h1><p>从最近的一本书、一个章节或一条方法继续。</p></div><button type="button" className="btn btn-primary" data-testid="import-book" onClick={() => setView({ kind: 'import' })}>导入 TXT</button></div>
      <div className="library-layout">
        <section className="panel library-books" aria-label="参考书">
          <div className="panel-head"><span>参考书</span><span className="meta">{books.data?.length ?? 0} 本 · 本地</span></div>
          {books.isLoading ? <div className="list-skeleton">{Array.from({ length: 6 }).map((_, index) => <div key={index} className="skeleton" style={{ width: `${50 + ((index * 11) % 40)}%` }} />)}</div> : books.isError ? <div className="empty"><h2>书库加载失败</h2><p className="mono meta">{(books.error as Error).message}</p><button type="button" className="btn" onClick={() => books.refetch()}>重试</button></div> : (books.data?.length ?? 0) === 0 ? <div className="empty library-empty"><Mochi compact /><h2>还没有导入的书</h2><p>支持 TXT。章节识别后可拆分、合并、重命名，正文不会被改动。</p><button type="button" className="btn btn-primary" data-testid="choose-file" onClick={() => setView({ kind: 'import' })}>导入 TXT</button><ol className="first-steps"><li><b>导入一本想学的书</b>，确认章节</li><li><b>选几章开始分析</b>，看 AI 一张张写出卡片</li><li><b>点卡片回原文核对</b>，不同意就讨论、写下自己的结论</li><li><b>针对这张卡片练习</b>，提交拿反馈，重写再比较</li></ol><p className="meta">书只保存在这台电脑上。请导入你有权使用的文本，喜欢的书请支持正版。<Term k="local">数据怎么保存</Term></p></div> : <div className="book-list">{books.data!.map((book) => <BookRow key={book.id} book={book} onOpen={() => open(book)} onAnalyze={() => setView({ kind: 'analysis', bookId: book.id })} onReslice={() => setView({ kind: 'reslice', bookId: book.id })} onRemove={() => setRemoving(book)} />)}</div>}
        </section>
        <div className="library-aside">
          <section className="panel companion-summary"><div className="panel-head"><span>墨团 · 陪伴摘要</span><span className="status-text">本地</span></div><div className="companion-summary-body"><Mochi /><p>{recent?.readPosition ? `上次读到《${recent.title}》第 ${recent.readPosition.chapterOrdinal} 章。` : recent ? `《${recent.title}》已准备好，可以从第 1 章开始。` : '导入一本参考书后，我会在这里陪你继续。'}</p>{recent ? <button type="button" className="btn" onClick={() => open(recent)}>{recent.readPosition ? '继续阅读' : '开始阅读'}</button> : null}</div></section>
          <section className="panel recent-panel"><div className="panel-head"><span>最近工作</span></div><div className="recent-content">{recent ? <button type="button" className="recent-book" onClick={() => open(recent)}><span>{recent.title}</span><span className="meta">{recent.readPosition ? `阅读 · 第 ${recent.readPosition.chapterOrdinal} 章` : '尚未开始阅读'}</span></button> : <p className="quiet-note">还没有本地工作记录。</p>}{recent ? <RecentRuns bookId={recent.id} /> : <div className="empty-record"><span>分析记录</span><p>尚无分析记录。</p></div>}</div></section>
        </div>
      </div>
      {removing && !synced ? <ConfirmDialog title="移除这本书" message={`《${removing.title}》的正文、章节与阅读位置会一起删除；源文件不会被改动。此操作不可撤销。`} confirmLabel="移除这本书" danger busy={remove.isPending} onCancel={() => setRemoving(null)} onConfirm={() => remove.mutate({ bookId: removing.id, everywhere: false })} /> : null}
      {removing && synced ? <ConfirmDialog title="移除这本书" message={`只从这台电脑删除：云端保留，其他设备不受影响，以后可以在「设置 · 同步 · 云端的书」里重新下载。从所有设备删除：其他设备下次同步时也删除《${removing.title}》（删除前自动备份）。源文件不会被改动。`} confirmLabel="只从这台电脑删除" danger busy={remove.isPending} onCancel={() => setRemoving(null)} onConfirm={() => remove.mutate({ bookId: removing.id, everywhere: false })} secondary={{ label: '从所有设备删除', danger: true, onClick: () => remove.mutate({ bookId: removing.id, everywhere: true }) }} /> : null}
    </div>
  );
}
