import { useEffect, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent } from 'react';
import { useUi } from '../store';
import { Icon } from '../workbench/Icon';

/** 无模型等需要回车换行的场景应在调用前判断。长按回车只提交一次。 */
export function isChatSubmit(event: KeyboardEvent<HTMLTextAreaElement>) {
  if (event.key !== 'Enter' || event.shiftKey || event.altKey ||
      event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return false;
  event.preventDefault();
  return !event.repeat;
}

type SendProps = ButtonHTMLAttributes<HTMLButtonElement> & { label?: string; stopping?: boolean };

export function SendButton({ stopping = false, label = stopping ? '停止' : '发送', className = '', ...props }: SendProps) {
  return <button type="button" aria-label={label} className={`chat-submit ${className}`}
    title={stopping ? `${label}（Esc）` : `Enter ${label}，Shift + Enter 换行`}
    aria-keyshortcuts={stopping ? 'Escape' : 'Enter Control+Enter Meta+Enter'} {...props}>
    <Icon name={stopping ? 'stop' : 'send'} />
  </button>;
}

export function CopyButton({ text, label = '复制回复' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      useUi.getState().showToast({ message: '无法写入剪贴板，请选中文字后手动复制。' });
    }
  }
  const title = copied ? '已复制' : label;
  return <button type="button" className="chat-copy" onClick={() => void copy()} title={title} aria-label={title}>
    <Icon name={copied ? 'check' : 'copy'} />
  </button>;
}
