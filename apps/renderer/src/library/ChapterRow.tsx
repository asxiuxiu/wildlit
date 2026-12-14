import type { EditableChapter } from '../lib/chapters';

interface ChapterRowProps {
  chapter: EditableChapter;
  selected: boolean;
  editing: boolean;
  draftTitle: string;
  showConfidence: boolean;
  onClick: (event: React.MouseEvent) => void;
  onDoubleClick: () => void;
  onDraftTitle: (value: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
}

export function ChapterRow({
  chapter,
  selected,
  editing,
  draftTitle,
  showConfidence,
  onClick,
  onDoubleClick,
  onDraftTitle,
  onCommitRename,
  onCancelRename,
}: ChapterRowProps) {
  const low = chapter.confidence < 0.7;
  const reason = chapter.reasons.length > 0 ? chapter.reasons.join('；') : '识别置信度高';

  return (
    <div
      className="vrow"
      data-testid={`chapter-row-${chapter.ordinal}`}
      data-selected={selected}
      role="listitem"
      tabIndex={0}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onKeyDown={(event) => {
        if (event.key === 'Enter') onDoubleClick();
      }}
      title={reason}
    >
      <span className="ord">{String(chapter.ordinal).padStart(3, '0')}</span>
      {editing ? (
        <input
          className="rename-input"
          autoFocus
          value={draftTitle}
          onChange={(event) => onDraftTitle(event.target.value)}
          onBlur={onCommitRename}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) { event.stopPropagation(); return; }
            if (event.key === 'Enter') onCommitRename();
            if (event.key === 'Escape') onCancelRename();
            event.stopPropagation();
          }}
          onClick={(event) => event.stopPropagation()}
        />
      ) : (
        <span className="title">{chapter.title}</span>
      )}
      <span className="chars">{chapter.chars > 0 ? chapter.chars.toLocaleString('zh-CN') : '—'}</span>
      {showConfidence ? (
        <span className="conf-dot" data-low={low} aria-label={low ? '置信度低' : '置信度高'}>
          {low ? '○' : '●'}
        </span>
      ) : (
        <span className="conf-dot" />
      )}
    </div>
  );
}
