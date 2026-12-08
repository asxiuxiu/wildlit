import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useUi } from '../store';

export function Inspector() {
  const view = useUi((state) => state.view);
  const bookId = view.kind === 'reader' || view.kind === 'reslice' ? view.bookId : null;

  const books = useQuery({ queryKey: ['books'], queryFn: api.listBooks, enabled: bookId !== null });
  const book = books.data?.find((item) => item.id === bookId);

  return (
    <aside className="inspector" aria-label="检查器">
      <div className="panel-head">
        <span>检查器</span>
        <span className="meta">S0</span>
      </div>
      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ fontSize: 12, color: 'var(--text-3)', lineHeight: 1.7 }}>
          本阶段只做阅读。节点、证据与讨论在 S3 之后接入，这里暂时留空。
        </div>
        {book ? (
          <dl style={{ display: 'grid', gridTemplateColumns: '64px 1fr', gap: '6px 10px', margin: 0, fontSize: 12 }}>
            <dt style={{ color: 'var(--text-3)' }}>书名</dt>
            <dd style={{ margin: 0 }}>{book.title}</dd>
            <dt style={{ color: 'var(--text-3)' }}>章节</dt>
            <dd style={{ margin: 0 }}>{book.chapterCount}</dd>
            <dt style={{ color: 'var(--text-3)' }}>字数</dt>
            <dd style={{ margin: 0 }}>{(book.charCount / 10000).toFixed(1)} 万字</dd>
            <dt style={{ color: 'var(--text-3)' }}>编码</dt>
            <dd style={{ margin: 0 }}>{book.charset.toUpperCase()}</dd>
          </dl>
        ) : null}
      </div>
    </aside>
  );
}
