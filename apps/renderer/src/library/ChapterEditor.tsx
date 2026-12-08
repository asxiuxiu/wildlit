import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { BlockText } from '@inkframe/shared';
import { VirtualList } from '../components/VirtualList';
import {
  countChars,
  mergeEditable,
  renameEditable,
  splitEditable,
  type EditableChapter,
} from '../lib/chapters';
import { ChapterPreview } from './ChapterPreview';
import { ChapterRow } from './ChapterRow';

interface ChapterEditorProps {
  cacheKey: string;
  chapters: EditableChapter[];
  modified: number;
  canUndo: boolean;
  showConfidence: boolean;
  loadBlocks: (from: number, to: number) => Promise<BlockText[]>;
  onChange: (next: EditableChapter[], reason: 'split' | 'merge' | 'rename') => void;
  onUndo: () => void;
  onReset: () => void;
}

export function ChapterEditor({
  cacheKey,
  chapters,
  modified,
  canUndo,
  showConfidence,
  loadBlocks,
  onChange,
  onUndo,
  onReset,
}: ChapterEditorProps) {
  const [selected, setSelected] = useState<number[]>([]);
  const [anchor, setAnchor] = useState<number | null>(null);
  const [splitPoint, setSplitPoint] = useState<{ ordinal: number; blockId: number } | null>(null);
  const [renaming, setRenaming] = useState<number | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const primary = chapters.find((chapter) => chapter.ordinal === selected[0]);

  const preview = useQuery({
    queryKey: ['preview', cacheKey, primary?.startBlock, primary?.endBlock],
    queryFn: () => loadBlocks(primary!.startBlock, primary!.endBlock),
    enabled: primary !== undefined,
    staleTime: 60_000,
  });

  const splitCapable =
    selected.length === 1 && splitPoint !== null && splitPoint.ordinal === selected[0];

  const selectRow = (ordinal: number, event: React.MouseEvent): void => {
    if (event.shiftKey && anchor !== null) {
      const from = Math.min(anchor, ordinal);
      const to = Math.max(anchor, ordinal);
      setSelected(
        chapters.filter((c) => c.ordinal >= from && c.ordinal <= to).map((c) => c.ordinal),
      );
    } else {
      setSelected([ordinal]);
      setAnchor(ordinal);
    }
    setSplitPoint(null);
  };

  const doSplit = (): void => {
    if (!splitCapable || !primary || !splitPoint) return;
    try {
      const blocks = preview.data;
      let headChars = 0;
      let tailChars = 0;
      const complete =
        blocks !== undefined &&
        blocks.length > 0 &&
        blocks[0]!.id === primary.startBlock &&
        blocks[blocks.length - 1]!.id === primary.endBlock;
      if (complete) {
        headChars = countChars(blocks, primary.startBlock, splitPoint.blockId - 1);
        tailChars = countChars(blocks, splitPoint.blockId, primary.endBlock);
      }
      const ordinal = primary.ordinal;
      const next = splitEditable(chapters, ordinal, splitPoint.blockId, headChars, tailChars);
      onChange(next, 'split');
      setSelected([ordinal, ordinal + 1]);
      setAnchor(ordinal);
      setSplitPoint(null);
      setActionError(null);
    } catch (error) {
      setActionError((error as Error).message);
    }
  };

  const doMerge = (): void => {
    const sorted = [...selected].sort((a, b) => a - b);
    if (sorted.length < 2) {
      setActionError('合并需要选中相邻的两章或更多');
      return;
    }
    for (let i = 1; i < sorted.length; i += 1) {
      if (sorted[i]! !== sorted[i - 1]! + 1) {
        setActionError('只能合并连续的章节');
        return;
      }
    }
    try {
      let next = chapters;
      const first = sorted[0]!;
      for (let i = 0; i < sorted.length - 1; i += 1) {
        next = mergeEditable(next, first, first + 1);
      }
      onChange(next, 'merge');
      setSelected([first]);
      setAnchor(first);
      setSplitPoint(null);
      setActionError(null);
    } catch (error) {
      setActionError((error as Error).message);
    }
  };

  const startRename = (): void => {
    if (selected.length !== 1 || !primary) return;
    setRenaming(primary.ordinal);
    setDraftTitle(primary.title);
  };

  const commitRename = (): void => {
    if (renaming === null) return;
    const value = draftTitle;
    setRenaming(null);
    try {
      onChange(renameEditable(chapters, renaming, value), 'rename');
      setActionError(null);
    } catch (error) {
      setActionError((error as Error).message);
    }
  };

  return (
    <div className="editor-layout">
      <section className="chapter-table panel">
        <div className="panel-head"><span>识别章节 · {chapters.length.toLocaleString('zh-CN')}</span><span className="meta">{modified > 0 ? `已修改 ${modified} 处` : '未修改'}</span></div>
        <div className="chapter-toolbar">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setSelected(chapters.map((c) => c.ordinal));
              setAnchor(null);
            }}
          >
            全选
          </button>
          <button
            type="button"
            className="btn btn-sm"
            data-testid="chapter-split"
            disabled={!splitCapable}
            onClick={doSplit}
          >
            拆分
          </button>
          <button
            type="button"
            className="btn btn-sm"
            data-testid="chapter-merge"
            disabled={selected.length < 2}
            onClick={doMerge}
          >
            合并
          </button>
          <button
            type="button"
            className="btn btn-sm"
            data-testid="chapter-rename"
            disabled={selected.length !== 1}
            onClick={startRename}
          >
            重命名
          </button>
          <button type="button" className="btn btn-sm" disabled={!canUndo} onClick={onUndo}>
            撤销
          </button>
          <span style={{ flex: 1 }} />
          <span className="meta">{modified > 0 ? `已修改 ${modified} 处` : '未修改'}</span>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={onReset}
            disabled={modified === 0}
          >
            恢复自动识别
          </button>
        </div>
        {actionError ? (
          <div style={{ padding: '4px 12px', color: 'var(--danger)', fontSize: 12 }}>{actionError}</div>
        ) : null}
        <VirtualList
          items={chapters}
          rowHeight={28}
          ariaLabel="章节列表"
          renderRow={(chapter) => (
            <ChapterRow
              chapter={chapter}
              selected={selectedSet.has(chapter.ordinal)}
              editing={renaming === chapter.ordinal}
              draftTitle={draftTitle}
              showConfidence={showConfidence}
              onClick={(event) => selectRow(chapter.ordinal, event)}
              onDoubleClick={() => {
                setSelected([chapter.ordinal]);
                setRenaming(chapter.ordinal);
                setDraftTitle(chapter.title);
              }}
              onDraftTitle={setDraftTitle}
              onCommitRename={commitRename}
              onCancelRename={() => setRenaming(null)}
            />
          )}
        />
      </section>
      <ChapterPreview
        chapter={primary}
        blocks={preview.data}
        loading={preview.isLoading}
        error={preview.error as Error | null}
        onRetry={() => preview.refetch()}
        splitBlockId={splitPoint?.blockId ?? null}
        onPickSplit={(blockId) => {
          if (blockId === null || !primary) {
            setSplitPoint(null);
            return;
          }
          setSplitPoint({ ordinal: primary.ordinal, blockId });
        }}
      />
    </div>
  );
}
