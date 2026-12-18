import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { TopicTurn } from '@inkframe/shared';
import { CopyButton } from '../components/DiscussionControls';
import { Icon } from '../workbench/Icon';
import { readLocal, storeLocal } from './topics';

interface TranscriptProps {
  scrollKey: string;
  last: TopicTurn;
  target: string;
  keep: (turnId: string, speaker: 'author' | 'ai', body: string) => void;
  question: (turnId: string, body: string) => { reason: string; prepare: () => void };
  children: ReactNode;
}

interface Excerpt {
  turnId: string;
  speaker: 'author' | 'ai';
  body: string;
  top: number;
  left: number;
}

/** 只接受同一条发言中的连续文本，跨角色选择仍交给系统复制。 */
function excerptIn(box: HTMLElement): Excerpt | undefined {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  const paragraph = range.startContainer.parentElement?.closest<HTMLElement>('[data-speaker]');
  if (!paragraph || !box.contains(paragraph) || !paragraph.contains(range.endContainer)) return;
  const turnId = paragraph.closest<HTMLElement>('[data-turn]')?.dataset.turn;
  const speaker = paragraph.dataset.speaker;
  const body = selection.toString().trim();
  if (!body || !turnId || (speaker !== 'ai' && speaker !== 'author')) return;
  const bounds = box.getBoundingClientRect();
  const rect = range.getBoundingClientRect();
  if (rect.bottom < bounds.top || rect.top > bounds.bottom) return;
  const top = rect.top - bounds.top;
  return {
    turnId, speaker, body,
    top: top >= 47 ? top - 43 : Math.min(rect.bottom - bounds.top + 4, bounds.height - 42),
    left: Math.max(94, Math.min(bounds.width - 94, rect.left - bounds.left + rect.width / 2)),
  };
}

/** 一条分支一个滚动位置。只有在末尾阅读时，新回复和输入框高度变化才跟随到底部。 */
export function Transcript({ scrollKey, last, target, keep, question, children }: TranscriptProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const lastSeen = useRef(last);
  const [away, setAway] = useState(false);
  const [previous, remember] = useState<number>();
  const [excerpt, select] = useState<Excerpt>();
  const ask = excerpt?.speaker === 'ai' ? question(excerpt.turnId, excerpt.body) : undefined;

  useEffect(() => {
    const box = viewport.current!;
    const update = () => select(excerptIn(box));
    document.addEventListener('selectionchange',update);
    return () => document.removeEventListener('selectionchange',update);
  },[]);

  function track() {
    const box = viewport.current;
    if (!box?.clientHeight) return;
    following.current = box.scrollHeight - box.scrollTop - box.clientHeight < 24;
    setAway(!following.current);
    storeLocal(scrollKey, following.current ? '' : String(box.scrollTop));
  }
  function jumpToEnd() {
    const box = viewport.current;
    if (!box) return;
    box.scrollTop = box.scrollHeight;
    remember(undefined);
    track();
  }

  useLayoutEffect(() => {
    const box = viewport.current!;
    const saved = readLocal(scrollKey);
    box.scrollTop = saved ? Number(saved) : box.scrollHeight;
    track();
    const observer = new ResizeObserver(() => {
      if (following.current) box.scrollTop = box.scrollHeight;
      track();
      select(undefined);
    });
    observer.observe(box);
    observer.observe(content.current!);
    return () => observer.disconnect();
  }, [scrollKey]);

  useLayoutEffect(() => {
    const box = viewport.current!;
    const turn = target && document.getElementById('turn-' + target);
    if (!turn) return;
    const origin = box.scrollTop;
    turn.focus({ preventScroll:true });
    turn.scrollIntoView({ block:'center', behavior:'instant' });
    remember(Math.abs(origin - box.scrollTop) > 48 ? origin : undefined);
    track();
  }, [target]);

  useLayoutEffect(() => {
    const before = lastSeen.current;
    lastSeen.current = last;
    if (last.id !== before.id) {
      jumpToEnd();
    } else if (last.answer && !before.answer && following.current) {
      // 模型一次性返回整段。长回复从开头读，避免跳过前几屏。
      const answer = document.getElementById('turn-' + last.id)?.querySelector('.studio-answer');
      if (answer && answer.clientHeight > viewport.current!.clientHeight) {
        answer.scrollIntoView({ block:'start', behavior:'instant' });
        track();
      } else jumpToEnd();
    }
  }, [last]);

  return <div className="studio-transcript">
    <div ref={viewport} className="studio-dialogue" role="log" aria-label="对话记录" tabIndex={0} onScroll={() => { track(); select(undefined); }}>
      <div ref={content} className="studio-messages">{children}</div>
    </div>
    {excerpt && <div className="studio-excerpt" role="group" aria-label="所选原句" onMouseDown={e => e.preventDefault()}
      style={{ top:excerpt.top, left:excerpt.left }}>
      <CopyButton text={excerpt.body} label="复制所选内容" />
      {ask && <button disabled={!!ask.reason} title={ask.reason || '把所选原句带到输入框，确认后再发送'}
        onClick={() => {
          window.getSelection()?.removeAllRanges();
          select(undefined);
          ask.prepare();
        }}>
        <Icon name="reply" />追问
      </button>}
      <button disabled={excerpt.body.length > 6000} title={excerpt.body.length > 6000 ? '最多保留 6000 字，请缩短选区。' : '留下所选原句'}
        onClick={() => { select(undefined); keep(excerpt.turnId,excerpt.speaker,excerpt.body); }}>
        <Icon name="bookmark" />留一句
      </button>
    </div>}
    {previous !== undefined && <button className="studio-return" onClick={() => {
      viewport.current!.scrollTop = previous;
      remember(undefined);
      track();
    }}>回到刚才的位置</button>}
    {away && <button className="studio-latest" aria-label="回到最新消息" title="回到最新消息" onClick={jumpToEnd}>
      <Icon name="arrowDown" />
    </button>}
  </div>;
}
