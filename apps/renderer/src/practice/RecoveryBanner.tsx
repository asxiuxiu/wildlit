import { useState } from 'react';
import { ARTIFACT_KIND_LABELS } from '@inkframe/shared';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { api } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import { useUi } from '../store';
import { errorText } from './actions';
import { attemptKey, invalidatePractice, recoveryKey, useAttemptDrafts, useRecovery } from './data';

const clock = (iso: string): string => new Date(iso).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/**
 * 启动时扫描未提交的自动保存（S6 §3）：内容已经恢复在作答区里，这里只说明一次，
 * 不擅自覆盖、不跳转；用户可以去继续编辑，或丢弃自动保存（清空该字段，回到这一轮的起点）。
 */
export function RecoveryBanner() {
  const recovery = useRecovery();
  const [dismissed, setDismissed] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const setView = useUi((state) => state.setView);
  const showToast = useUi((state) => state.showToast);
  const items = recovery.data ?? [];
  if (dismissed || items.length === 0) return null;
  const first = items[0]!;

  const discard = async (attemptId: string): Promise<void> => {
    setBusy(true);
    try {
      const next = await api.discardAutosave(attemptId);
      useAttemptDrafts.getState().discard(attemptId);
      queryClient.setQueryData(attemptKey(attemptId), next);
      queryClient.setQueryData(recoveryKey, items.filter((item) => item.attemptId !== attemptId));
      invalidatePractice(items.find((item) => item.attemptId === attemptId)?.exerciseId);
      showToast({ message: '已丢弃自动保存' });
      setConfirming(null);
    } catch (error) {
      showToast({ message: errorText(error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="recovery-banner" role="status" data-testid="recovery-banner">
      <div className="recovery-text">
        <strong>上次编辑未提交，已恢复</strong>
        <span className="meta">
          「{first.exerciseTitle}」第 {first.round} 轮 · {ARTIFACT_KIND_LABELS[first.kind]} · 自动保存于 {clock(first.autosavedAt)}
          {items.length > 1 ? ` · 另有 ${items.length - 1} 个练习也有未提交的内容` : ''}
        </span>
      </div>
      <button type="button" className="btn btn-sm btn-primary" onClick={() => { setDismissed(true); setView({ kind: 'practice', exerciseId: first.exerciseId, attemptId: first.attemptId }); }} data-testid="recovery-open">继续编辑</button>
      <button type="button" className="btn btn-sm" onClick={() => setConfirming(first.attemptId)} data-testid="recovery-discard">丢弃自动保存</button>
      <button type="button" className="btn btn-sm btn-icon" aria-label="收起提示" onClick={() => setDismissed(true)}>×</button>
      {confirming ? (
        <ConfirmDialog
          title="丢弃这份自动保存？"
          message={`「${first.exerciseTitle}」第 ${first.round} 轮里未提交的内容会被清空，回到这一轮的起点。已提交和定稿的版本不受影响。`}
          confirmLabel="丢弃"
          danger
          busy={busy}
          onCancel={() => setConfirming(null)}
          onConfirm={() => void discard(confirming)}
        />
      ) : null}
    </div>
  );
}
