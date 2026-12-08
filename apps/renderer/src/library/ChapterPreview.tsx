import type { BlockText } from '@inkframe/shared';
import type { EditableChapter } from '../lib/chapters';

interface ChapterPreviewProps {
  chapter: EditableChapter | undefined;
  blocks: BlockText[] | undefined;
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  splitBlockId: number | null;
  onPickSplit: (blockId: number | null) => void;
}

export function ChapterPreview({
  chapter,
  blocks,
  loading,
  error,
  onRetry,
  splitBlockId,
  onPickSplit,
}: ChapterPreviewProps) {
  if (!chapter) {
    return (
      <div className="chapter-preview">
        <div className="preview-head">
          <span>预览</span>
        </div>
        <div className="preview-body muted">选择一章查看正文；点击段落可设为拆分点。</div>
      </div>
    );
  }

  return (
    <div className="chapter-preview">
      <div className="preview-head">
        <span title={chapter.title} style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {chapter.title}
        </span>
        <span className="meta">
          {splitBlockId ? `拆分点 · 段 ${splitBlockId}` : '点击段落设为拆分点'}
        </span>
      </div>
      <div className="preview-body">
        {loading ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="skeleton" style={{ width: `${70 + ((index * 9) % 25)}%` }} />
            ))}
          </div>
        ) : error ? (
          <div className="error-box">
            <div>预览加载失败</div>
            <div className="mono meta">{error.message}</div>
            <button type="button" className="btn btn-sm" onClick={onRetry}>
              重试
            </button>
          </div>
        ) : (
          (blocks ?? []).map((block) => {
            const pickable = block.kind === 'paragraph' || block.kind === 'heading';
            return (
              <div
                key={block.id}
                data-testid={`preview-block-${block.id}`}
                className="preview-paragraph"
                data-heading={block.kind === 'heading'}
                data-split={splitBlockId === block.id}
                onClick={() => {
                  if (!pickable) return;
                  onPickSplit(splitBlockId === block.id ? null : block.id);
                }}
              >
                {block.text || '\u00a0'}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
