import type { ReactNode } from 'react';
import type { MessageRef, ThreadMessage } from '@inkframe/shared';
import { CopyButton } from '../../components/DiscussionControls';
import { StateGlyph } from '../StateBadges';
import { shortTime } from '../labels';

/** 把 [[原文]] 渲染成引文；refs 给出时按出现顺序编号，未定位的标出来 */
export function renderContent(text: string, refs: MessageRef[] | null, base = 0): ReactNode[] {
  const out: ReactNode[] = [];
  let index = 0;
  let cursor = 0;
  let key = 0;
  for (;;) {
    const start = text.indexOf('[[', cursor);
    const end = start === -1 ? -1 : text.indexOf(']]', start + 2);
    if (start === -1 || end === -1) break;
    if (start > cursor) out.push(<span key={key++}>{text.slice(cursor, start)}</span>);
    const quote = text.slice(start + 2, end).trim();
    const ref = refs?.[base + index];
    out.push(
      <q key={key++} className="msg-quote" data-located={ref ? ref.located : undefined}>
        {quote}
        {refs ? <sup className="msg-ref-mark">{ref?.located ? base + index + 1 : '未定位'}</sup> : null}
      </q>,
    );
    index += 1;
    cursor = end + 2;
  }
  if (cursor < text.length) out.push(<span key={key++}>{text.slice(cursor)}</span>);
  return out;
}

interface MessageRowProps {
  message: Pick<ThreadMessage, 'id' | 'role' | 'authorModel' | 'content' | 'refs' | 'status' | 'at'>;
  streaming?: boolean;
  /** 流式回复尚未开始输出正文时的说明 */
  pending?: string;
  onJump?: (ref: MessageRef, index: number) => void;
  footer?: ReactNode;
}

/** 用户原话靠右，回复与原文引证保留完整阅读宽度。 */
export function MessageRow({ message, streaming = false, pending, onJump, footer }: MessageRowProps) {
  const mine = message.role === 'user';
  const refs = streaming ? null : message.refs;
  return (
    <article className="msg" data-role={message.role} data-status={streaming ? 'streaming' : message.status} data-testid={`msg-${message.role}`}>
      <header className="msg-label">
        <span className="msg-author">{mine ? '你' : 'AI'}</span>
        <span className="mono">{message.at ? shortTime(message.at).slice(0, 5) : ''}</span>
        {!mine && message.authorModel ? <span className="msg-model" title={message.authorModel}>· {message.authorModel}</span> : null}
        {!streaming && message.content && <CopyButton text={message.content} label={mine ? '复制我的消息' : '复制回复'} />}
        {streaming ? <span className="msg-live">{pending ?? '正在回复…'}</span> : null}
        {!streaming && message.status === 'interrupted' ? <span className="state-tag" data-axis="incomplete">已停止 · 未完成</span> : null}
      </header>
      <div className="msg-body">{paragraphs(message.content).map((paragraph, index) => <p key={index}>{renderContent(paragraph.text, refs, paragraph.base)}</p>)}</div>
      {refs && refs.length > 0 ? (
        <ul className="msg-refs" aria-label="引用的原文">
          {refs.map((ref, index) => (
            <li key={index} className="msg-ref" data-located={ref.located} data-focus-id={`${message.id}:${index}`}>
              {ref.located && ref.anchor ? (
                <>
                  <span className="mono msg-ref-loc">{index + 1}. 第 {ref.anchor.chapterOrdinal} 章 §{ref.anchor.paragraph}</span>
                  {ref.evidenceId ? <span className="msg-ref-tag">原文依据</span> : null}
                  <span className="msg-ref-quote">「{ref.quote}」</span>
                  <button type="button" className="btn btn-sm msg-ref-jump" onClick={() => onJump?.(ref, index)} title="跳到原文并高亮（Backspace 返回）" data-testid={`ref-jump-${index}`}>原文</button>
                </>
              ) : (
                <>
                  <span className="state-tag" data-axis="evidence" data-value="pending" title="这段引文在原文中没有唯一定位到，只作纯文本显示，不能跳转"><StateGlyph kind="pending" />未定位</span>
                  <span className="msg-ref-quote">「{ref.quote}」</span>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {footer}
    </article>
  );
}

/** 按空行分段；base 是该段第一处引文在整条消息 refs 里的下标 */
function paragraphs(content: string): Array<{ text: string; base: number }> {
  let base = 0;
  return content.split(/\n{2,}/).map((text) => {
    const item = { text, base };
    base += (text.match(/\[\[[\s\S]*?\]\]/g) ?? []).length;
    return item;
  });
}
