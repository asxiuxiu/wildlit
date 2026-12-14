import { modifier } from '../../lib/shortcut';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DISCUSS_MESSAGE_MAX, type GraphNode, type MessageRef } from '@inkframe/shared';
import { useUi } from '../../store';
import { gotoRef } from '../../reader/jump';
import { useDiscussion, useNodeThread } from '../discussion';
import { errorText, saveNode } from '../edit';
import { useGraphUi } from '../state';
import { MessageRow } from './MessageRow';
import { QuickChips } from './QuickAskBar';
import { openMethodEditor } from '../../methods/data';

interface DiscussionPanelProps {
  node: GraphNode;
  bookId: string;
  onBack: () => void;
  onConclude: () => void;
}

/**
 * 节点讨论：在检查器内替换内容区，顶部保留节点标题栏。
 * 讨论只写消息；「证据不足，我保留原判断」只把审阅改为有争议，不碰摘要与结论。
 */
export function DiscussionPanel({ node, bookId, onBack, onConclude }: DiscussionPanelProps) {
  const thread = useNodeThread(node.id);
  const stream = useDiscussion((state) => state.streams[node.id]);
  const send = useDiscussion((state) => state.send);
  const stop = useDiscussion((state) => state.stop);
  const dismiss = useDiscussion((state) => state.dismiss);
  const draft = useGraphUi((state) => state.drafts[node.id]);
  const setDraft = useGraphUi((state) => state.setDraft);
  const composerFocus = useGraphUi((state) => state.composerFocus);
  const restoring = useGraphUi((state) => state.restore !== null);
  const setView = useUi((state) => state.setView);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const pinned = useRef(true);
  const [disputeError, setDisputeError] = useState<string | null>(null);
  const [disputing, setDisputing] = useState(false);
  const messages = thread.data?.messages ?? [];
  const streaming = stream?.status === 'streaming';
  const text = draft?.text ?? '';
  const tooLong = text.length > DISCUSS_MESSAGE_MAX;

  useEffect(() => {
    if (composerFocus === 0) return;
    const element = input.current;
    // 窄屏时检查器同时挂在收起的面板与抽屉里，只让看得见的那个获得焦点
    if (!element || element.offsetWidth === 0 || document.querySelector('.modal-overlay')) return;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  }, [composerFocus]);

  // 新消息、流式文字到来时，只在用户停在底部时跟随，不抢正在往上翻的视野
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element && pinned.current && !restoring) element.scrollTop = element.scrollHeight;
  }, [messages.length, stream?.text, restoring]);

  const submit = (): void => {
    const message = text.trim();
    if (!message || streaming || tooLong) return;
    pinned.current = true;
    setDraft(node.id, '');
    void send({ nodeId: node.id, runId: node.runId, body: { message, ...(draft?.quick ? { quick: draft.quick } : {}) } });
  };

  const regenerate = (): void => {
    dismiss(node.id);
    void send({ nodeId: node.id, runId: node.runId, body: { regenerate: true } });
  };

  const jump = (messageId: string, ref: MessageRef, index: number): void => {
    gotoRef({ bookId, runId: node.runId, focusId: `${messageId}:${index}`, anchor: ref.anchor });
  };

  const dispute = async (): Promise<void> => {
    setDisputing(true);
    setDisputeError(null);
    try {
      const result = await saveNode(node, { review: 'disputed', note: '讨论中：证据不足，我保留原判断' });
      if (!result.ok) {
        const retry = await saveNode(result.conflict, { review: 'disputed', note: '讨论中：证据不足，我保留原判断' });
        if (!retry.ok) setDisputeError('卡片刚被修改过，请再点一次');
      }
    } catch (error) {
      setDisputeError(errorText(error));
    } finally {
      setDisputing(false);
    }
  };

  const lastAi = [...messages].reverse().find((message) => message.role === 'ai');
  const disputeFooter = (
    <div className="msg-footer">
      {node.review === 'disputed'
        ? <span className="meta" data-testid="disputed-note">已标为有争议，卡片内容没有改动</span>
        : <button type="button" className="btn-text" onClick={() => void dispute()} disabled={disputing} data-testid="keep-judgement">证据不足，我保留原判断</button>}
      {disputeError ? <span className="field-error">{disputeError}</span> : null}
    </div>
  );

  return (
    <div
      className="discussion"
      data-testid="discussion-panel"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && streaming && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); stop(node.id); }
      }}
    >
      <button type="button" className="discussion-head" onClick={onBack} title="返回卡片详情">
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M6.5 2 3.5 5l3 3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
        <span className="discussion-head-type">{node.typeLabel}</span>
        <span className="discussion-head-title">{node.title}</span>
        <span className="discussion-head-back">返回详情</span>
      </button>
      <div
        className="discussion-scroll"
        ref={scroller}
        onScroll={(event) => { const element = event.currentTarget; pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48; }}
        aria-live="polite"
        aria-busy={streaming}
      >
        {thread.isLoading ? <div className="list-skeleton"><div className="skeleton" style={{ width: '40%' }} /><div className="skeleton" style={{ width: '85%' }} /><div className="skeleton" style={{ width: '70%' }} /></div> : null}
        {thread.isError ? <div className="error-box"><span>讨论没有加载出来</span><span className="mono meta">{errorText(thread.error)}</span><button type="button" className="btn btn-sm" onClick={() => void thread.refetch()}>重试</button></div> : null}
        {!thread.isLoading && messages.length === 0 && !stream ? (
          <div className="discussion-empty">
            <p>围绕「{node.title}」讨论：问它的依据，或说出你的不同读法。</p>
            <p className="meta">AI 的回复、你的话和你的结论分开保存，讨论不会改动这张卡片。</p>
          </div>
        ) : null}
        {messages.map((message) => (
          <MessageRow key={message.id} message={message} onJump={(ref, index) => jump(message.id, ref, index)} footer={message.id === lastAi?.id && !stream ? disputeFooter : undefined} />
        ))}
        {stream && (stream.status === 'streaming' || stream.text) ? (
          <MessageRow streaming={stream.status === 'streaming'} pending={stream.text ? undefined : stream.thinking ? '正在思考…' : '正在回复…'} message={{ id: 'live', role: 'ai', authorModel: stream.model || null, content: stream.text || '', refs: [], status: 'interrupted', at: new Date().toISOString() }} />
        ) : null}
        {stream?.status === 'error' && stream.error ? (
          <div className="discussion-error" role="alert" data-testid="discussion-error">
            <p>回复没有完成：{stream.error.message}<span className="mono meta">（{stream.error.code}）</span></p>
            <div className="discussion-error-actions">
              {stream.error.code === 'NO_MODEL'
                ? <button type="button" className="btn btn-sm" onClick={() => setView({ kind: 'settings' })}>去设置模型</button>
                : <button type="button" className="btn btn-sm" onClick={regenerate}>重新回复</button>}
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => dismiss(node.id)}>关闭</button>
            </div>
          </div>
        ) : null}
        {!stream && lastAi && messages.at(-1)?.id === lastAi.id && lastAi.status === 'interrupted' ? (
          <button type="button" className="btn btn-sm discussion-regen" onClick={regenerate}>重新回复</button>
        ) : null}
      </div>
      <div className="composer">
        <QuickChips nodeId={node.id} compact />
        <textarea
          ref={input}
          className="textarea composer-input"
          rows={2}
          value={text}
          placeholder={`对「${node.title}」有疑问？说说你的看法`}
          aria-label="讨论输入"
          data-testid="composer-input"
          onChange={(event) => setDraft(node.id, event.target.value, draft?.quick)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); submit(); }
          }}
        />
        <div className="composer-actions">
          <button type="button" className="btn btn-sm" onClick={onConclude} data-testid="open-conclusion">整理为我的结论</button>
          {thread.data?.threadId && messages.length > 0 ? <button type="button" className="btn btn-sm btn-ghost" onClick={() => openMethodEditor({ source: { kind: 'thread', id: thread.data!.threadId! } })} data-testid="discussion-save-method">存为方法</button> : null}
          <span className="spacer" />
          <span className="meta composer-hint" data-over={tooLong}>{tooLong ? `超出 ${text.length - DISCUSS_MESSAGE_MAX} 字` : `${modifier}+Enter 发送`}</span>
          {streaming
            ? <button type="button" className="btn btn-sm" onClick={() => stop(node.id)} data-testid="discussion-stop">停止 <kbd>Esc</kbd></button>
            : <button type="button" className="btn btn-sm btn-primary" onClick={submit} disabled={!text.trim() || tooLong} data-testid="composer-send">发送</button>}
        </div>
      </div>
    </div>
  );
}
