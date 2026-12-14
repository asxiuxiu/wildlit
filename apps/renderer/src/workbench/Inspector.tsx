import { Icon } from './Icon';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useSettings } from '../lib/useSettings';
import { useUi } from '../store';
import { TypographyPopover } from '../reader/TypographyPopover';

export function Inspector() {
  const view = useUi((state) => state.view);
  const bookId = view.kind === 'reader' || view.kind === 'reslice' ? view.bookId : null;
  const books = useQuery({ queryKey: ['books'], queryFn: api.listBooks, enabled: bookId !== null });
  const book = books.data?.find((item) => item.id === bookId);
  const { settings, update } = useSettings();
  const collapsed = useUi((state) => state.inspectorCollapsed);
  const toggle = useUi((state) => state.toggleInspector);

  if (!bookId) return null;
  return (
    <div className="inspector-content">
      <div className="panel-head"><span>阅读排版</span><button type="button" className="icon-button" onClick={toggle} aria-label={collapsed ? '展开阅读排版' : '收起阅读排版'}><Icon name={collapsed ? 'left' : 'right'} /></button></div>
      <div className="inspector-scroll">
        <TypographyPopover typography={settings.typography} onChange={(typography) => update({ typography })} />
        {book ? <dl className="book-facts"><dt>当前参考书</dt><dd>{book.title}</dd><dt>章节</dt><dd>{book.chapterCount.toLocaleString('zh-CN')} 章</dd><dt>字数</dt><dd>{(book.charCount / 10000).toFixed(1)} 万字</dd><dt>编码</dt><dd className="mono">{book.charset.toUpperCase()}</dd></dl> : null}
        <p className="quiet-note">阅读位置会自动保存到本机。排版只属于阅读器，不改变工作台主题。</p>
      </div>
    </div>
  );
}
