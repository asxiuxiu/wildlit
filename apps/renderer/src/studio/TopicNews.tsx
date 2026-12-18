import { useId, useRef, useState, type Ref } from 'react';
import type { TopicNews } from '@inkframe/shared';
import { CopyButton } from '../components/DiscussionControls';
import { Icon } from '../workbench/Icon';
import { readLocal, storeLocal } from './topics';

function NewsIcon() {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65">
    <circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4" ry="9.5"/><path d="M3 12h18"/>
  </svg>;
}

export const newsNotice = '只把简短关键词发给 360 资讯和央视网。墨构会访问公开报道，并把可读的正文或摘要交给当前模型。';

export function NewsMenu({ enabled, change, manual, choose, disabled, focus }: {
  enabled: boolean; change: (value: boolean) => void; manual: boolean; choose: () => void; disabled: boolean; focus: () => void;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const label = enabled ? '自动查新闻' : '查新闻';
  return <>
    <button className="studio-news-toggle" aria-label={label} popoverTarget={id} disabled={disabled}
      data-active={enabled || manual} title={enabled ? '自动查新闻已开启，点击调整' : '开启自动查新闻，或指定本轮关键词'}>
      <NewsIcon/><span>{label}</span>{enabled ? <b aria-hidden="true">✓</b> : <Icon name="chevronDown" />}
    </button>
    <div id={id} ref={panel} popover="auto" className="studio-news-menu" role="group" aria-label="查新闻设置"
      onToggle={e => { if (e.currentTarget.matches(':popover-open')) e.currentTarget.querySelector('input')?.focus(); }}>
      <label className="studio-organize">自动查新闻
        <input type="checkbox" checked={enabled} disabled={disabled} aria-describedby={id + '-notice'} onChange={e => {
          change(e.target.checked);
          panel.current?.hidePopover();
          focus();
        }} />
      </label>
      <p id={id + '-notice'}>在本机的积累和构思里，AI 会按聊天内容决定何时查新闻。{newsNotice}</p>
      <button disabled={disabled} onClick={() => { panel.current?.hidePopover(); choose(); }}>
        <Icon name="search" />{manual ? '修改本轮关键词' : '本轮指定关键词'}
      </button>
    </div>
  </>;
}

export function NewsInput({ query, change, cancel, next, inputRef, disabled, automatic }: {
  query: string; change: (value: string) => void; cancel: () => void; next: () => void;
  inputRef?: Ref<HTMLInputElement>; disabled?: boolean; automatic: boolean;
}) {
  const note = useId();
  const close = automatic ? '取消指定关键词，恢复自动查新闻' : '取消联网查新闻';
  return <div className="studio-news-input">
    <div>
      <label><NewsIcon/>查新闻
        <input ref={inputRef} aria-label="新闻关键词" aria-describedby={note} placeholder="填写公开关键词，如外卖骑手 休息"
          maxLength={60} value={query} disabled={disabled} onChange={e => change(e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
            if (e.key === 'Escape' || e.key === 'Enter') {
              e.preventDefault();
              if (e.key === 'Escape') cancel();
              else if (query.trim()) next();
            }
          }} />
      </label>
      <button aria-label={close} title={close} disabled={disabled} onClick={cancel}><Icon name="close" /></button>
    </div>
    <small id={note}>发送后，{newsNotice}</small>
  </div>;
}

export function NewsSources({ news, topicId, turnId }: { news: TopicNews; topicId: string; turnId: string }) {
  const [failed, setFailed] = useState('');
  const read = news.items.filter(item => item.read).length;
  async function open(url: string) {
    const ok = await window.inkframe?.openNews?.(url,topicId,turnId).catch(() => false);
    setFailed(ok ? '' : url);
  }
  return <details className="studio-news-sources" aria-label="新闻来源" open={!news.automatic}>
    <summary>{news.automatic ? '自动查新闻' : '新闻来源'} · {read ? '已读 ' + read + ' 篇原文' :
      news.items.some(item => item.snippet) ? '仅标题与摘要' : '仅标题'}</summary>
    <div>检索词「{news.query}」</div>
    {news.items.map((item, i) => <button key={item.url} title={'在浏览器中打开 · ' + item.url} onClick={() => void open(item.url)}>
      <span>[{i + 1}]</span>
      <span>{item.title} <span aria-hidden="true">↗</span><small>{new URL(item.url).hostname} · <time dateTime={item.date}>{item.dateApprox && '约 '}{item.date}</time>
        {' · '}{item.partial ? '已读原文节选' : item.read ? '已读原文' : item.snippet ? '仅标题与摘要' : '仅标题'}</small></span>
    </button>)}
    {failed && <div role="alert">无法打开浏览器，请复制网址访问。<CopyButton text={failed} label="复制新闻网址" /> {failed}</div>}
  </details>;
}

export function RetryReply({ storageKey, disabled, retry, automatic }: {
  storageKey: string; disabled: boolean; retry: (query?: string) => void; automatic: boolean;
}) {
  const [query, setQuery] = useState(() => readLocal(storageKey) || undefined);
  const button = useRef<HTMLButtonElement>(null);
  const focus = () => button.current?.focus();
  function update(value?: string) {
    setQuery(value);
    storeLocal(storageKey,value ?? '');
  }
  return <div className="studio-retry">
    {query !== undefined && <NewsInput query={query} change={update} next={focus} automatic={automatic}
      cancel={() => { update(); requestAnimationFrame(focus); }} />}
    <span>原话已保存，还没有收到回复。</span>
    <button ref={button} disabled={disabled || (query !== undefined && !query.trim())}
      onClick={() => retry(query?.trim())}>{query === undefined ? '重试回复' : '查新闻并重试'}</button>
  </div>;
}
