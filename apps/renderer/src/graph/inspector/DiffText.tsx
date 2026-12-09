import { diffText } from '../../lib/diff';

/**
 * 删改用删除线 + 「删」、新增用下划线 + 「增」的读屏文字，不只靠颜色。
 * mode=text：字级差异（标题、摘要）；mode=lines：按行整体替换（类型、审阅、属性这类结构化值）。
 */
export function DiffText({ before, after, mode = 'text' }: { before: string; after: string; mode?: 'text' | 'lines' }) {
  if (mode === 'lines') {
    const from = before ? before.split('\n') : [];
    const to = after ? after.split('\n') : [];
    const kept = new Set(from.filter((line) => to.includes(line)));
    if (from.length === 0 && to.length === 0) return <span className="meta">（空）</span>;
    return (
      <span className="diff-lines">
        {from.filter((line) => !kept.has(line)).map((line) => <del key={`d${line}`}><span className="sr-only">删：</span>{line}</del>)}
        {to.map((line) => (kept.has(line) ? <span key={`s${line}`} className="diff-same">{line}</span> : <ins key={`i${line}`}><span className="sr-only">增：</span>{line}</ins>))}
      </span>
    );
  }
  const parts = diffText(before, after);
  if (parts.length === 0) return <span className="meta">（空）</span>;
  return (
    <span className="diff-text">
      {parts.map((part, index) => part.kind === 'same'
        ? <span key={index}>{part.text}</span>
        : part.kind === 'del'
          ? <del key={index}><span className="sr-only">删：</span>{part.text}</del>
          : <ins key={index}><span className="sr-only">增：</span>{part.text}</ins>)}
    </span>
  );
}
