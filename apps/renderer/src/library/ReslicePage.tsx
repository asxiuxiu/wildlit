import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ChapterEditor } from '../library/ChapterEditor';
import { api } from '../lib/api';
import { toCommitChapters, toEditable, type EditableChapter } from '../lib/chapters';
import { useUi } from '../store';

export function ReslicePage({ bookId }: { bookId: string }) {
  const setView = useUi((state) => state.setView);
  const setCurrentChapter = useUi((state) => state.setCurrentChapter);
  const setNotice = useUi((state) => state.setNotice);
  const queryClient = useQueryClient();

  const [chapters, setChapters] = useState<EditableChapter[] | null>(null);
  const [original, setOriginal] = useState<EditableChapter[]>([]);
  const [undo, setUndo] = useState<EditableChapter[][]>([]);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['chapters', bookId],
    queryFn: () => api.listChapters(bookId),
  });
  const books = useQuery({ queryKey: ['books'], queryFn: api.listBooks });
  const book = books.data?.find((item) => item.id === bookId);

  useEffect(() => {
    if (query.data && chapters === null) {
      const editable = query.data.map(toEditable);
      setChapters(editable);
      setOriginal(editable);
    }
  }, [query.data, chapters]);

  const save = useMutation({
    mutationFn: () => api.reslice(bookId, toCommitChapters(chapters ?? []), 'manual'),
    onSuccess: async (result) => {
      queryClient.removeQueries({ queryKey: ['position', bookId] });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['chapters', bookId] }),
        queryClient.invalidateQueries({ queryKey: ['books'] }),
      ]);
      setNotice(`切分已保存 · ${result.chapterCount} 章`);
      setConfirming(false);
      setCurrentChapter(1);
      setView({ kind: 'reader', bookId });
    },
    onError: (caught) => {
      setConfirming(false);
      setError((caught as Error).message);
    },
  });

  return (
    <div className="wizard">
      <div className="wizard-head">
        <span style={{ fontWeight: 500 }}>重新切分 · {book?.title ?? ''}</span>
        <span className="meta">只改章节归属，正文与阅读位置不受影响</span>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => setView({ kind: 'library' })}
        >
          取消
        </button>
      </div>

      {query.isError ? (
        <div className="empty">
          <div style={{ color: 'var(--danger)' }}>章节目录加载失败</div>
          <div className="mono meta">{(query.error as Error).message}</div>
          <button type="button" className="btn" onClick={() => query.refetch()}>
            重试
          </button>
        </div>
      ) : query.isLoading || chapters === null ? (
        <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
          {Array.from({ length: 8 }).map((_, index) => (
            <div key={index} className="skeleton" style={{ width: `${50 + ((index * 7) % 40)}%` }} />
          ))}
        </div>
      ) : (
        <>
          <div className="wizard-body" style={{ flexDirection: 'column' }}>
            <ChapterEditor
              cacheKey={`book:${bookId}`}
              chapters={chapters}
              modified={undo.length}
              canUndo={undo.length > 0}
              showConfidence={false}
              loadBlocks={(from, to) => api.getBlocks(bookId, from, to)}
              onChange={(next) => {
                setUndo((stack) => [...stack, chapters]);
                setChapters(next);
              }}
              onUndo={() => {
                setUndo((stack) => {
                  if (stack.length === 0) return stack;
                  setChapters(stack[stack.length - 1]!);
                  return stack.slice(0, -1);
                });
              }}
              onReset={() => {
                setUndo((stack) => [...stack, chapters]);
                setChapters(original);
              }}
            />
          </div>
          <div className="wizard-foot">
            {error ? <span style={{ color: 'var(--danger)', fontSize: 12 }}>{error}</span> : null}
            {undo.length === 0 ? <span className="meta">没有修改</span> : null}
            <span style={{ flex: 1 }} />
            <button type="button" className="btn" onClick={() => setView({ kind: 'library' })}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={undo.length === 0 || save.isPending}
              onClick={() => setConfirming(true)}
            >
              保存切分
            </button>
          </div>
        </>
      )}

      {confirming ? (
        <ConfirmDialog
          title="保存新的切分"
          message="章节区间会整体替换；正文不会改动，已有分析结果不受影响。"
          confirmLabel="保存"
          busy={save.isPending}
          onCancel={() => setConfirming(false)}
          onConfirm={() => save.mutate()}
        />
      ) : null}
    </div>
  );
}
