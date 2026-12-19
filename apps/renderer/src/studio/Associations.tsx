import { useId, useRef } from 'react';
import type { TopicTurn } from '@inkframe/shared';

const newsQuestion = '有没有相似的新闻事件？哪处相像，哪处又不一样？';
const choices = [
  ['文学名著', '哪部文学名著里有相似的细节？'],
  ['影视作品', '这让你想到哪部影视作品里的哪一幕？'],
  ['游戏体验', '这让你想到哪款游戏里的一次选择或一个动作？它为什么能让人产生这种感觉？'],
  ['新闻事件', newsQuestion],
  ['试两种感觉', '我还说不清。能不能只换一个细节，让我感受一下两种可能？'],
] as const;

export function Associations({ turn, busy, draft, automatic, blocked, choose }: {
  turn: TopicTurn; busy: boolean; draft: string; automatic: boolean; blocked: string; choose: (value: string, news?: string) => void;
}) {
  const id = useId();
  const anchor = '--reply-' + turn.id;
  const panel = useRef<HTMLDivElement>(null);
  const prefix = draft.trim() ? draft + '\n' : '';
  const news = () => choose(prefix + newsQuestion, turn.newsSuggestion ?? turn.news?.query ?? '');
  const reason = turn.sources.length ? '含一次性摘录，这轮回复不能再次发送。'
    : turn.excluded ? '这轮已排除，恢复使用后才能联想。' : blocked;
  return <>
    <button className="btn-text studio-associate" disabled={busy} popoverTarget={id} style={{ anchorName:anchor }}>
      <svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
        <path d="M8 3 Q9 10 15 11 Q9 12 8 18 Q7 12 1 11 Q7 10 8 3Z M15 1v6 M12 4h6" />
      </svg>联想
    </button>
    <div className="studio-associations" ref={panel} id={id} popover="auto" style={{ positionAnchor:anchor }} role="group" aria-label="从这条回复联想">
      {reason ? <p>{reason}</p> : <>
        <p>加入输入框，可编辑后发送</p>
        {choices.map(([label, question]) => <button key={label} disabled={busy || prefix.length + question.length > 6000}
          onClick={() => { panel.current?.hidePopover(); if (label === '新闻事件' && !automatic) news(); else choose(prefix + question); }}>
          {label}{label === '新闻事件' && <span>{automatic ? '自动查找' : '联网查找'}</span>}
        </button>)}
        {choices.some(([,q]) => prefix.length + q.length > 6000) && <p>草稿过长，请先缩短内容。</p>}
      </>}
    </div>
    {turn.newsSuggestion && !turn.news && !reason && <button className="studio-news-suggestion"
      title="把建议的关键词放进输入框，发送后才会联网" disabled={busy || prefix.length + newsQuestion.length > 6000}
      onClick={news}>查新闻 · {turn.newsSuggestion}</button>}
  </>;
}
