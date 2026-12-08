import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Charset } from '@inkframe/shared';
import { ChapterEditor } from './ChapterEditor';
import { api, ApiError, pickFile } from '../lib/api';
import { formatBytes, formatCount } from '../lib/format';
import { toCommitChapters, toEditable, type EditableChapter } from '../lib/chapters';
import { useUi } from '../store';
import type { InspectResponse } from '@inkframe/shared';

const CHARSET_OPTIONS: Array<{ value: 'auto' | Charset; label: string }> = [
  { value: 'auto', label: '自动' },
  { value: 'utf-8', label: 'UTF-8' },
  { value: 'utf-16le', label: 'UTF-16LE' },
  { value: 'gb18030', label: 'GB18030' },
  { value: 'gbk', label: 'GBK' },
];

function basename(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

export function ImportWizard({
  onDone,
  onCancel,
}: {
  onDone: (bookId: string) => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const setNotice = useUi((state) => state.setNotice);

  const [step, setStep] = useState<1 | 2>(1);
  const [path, setPath] = useState<string | null>(null);
  const [charset, setCharset] = useState<'auto' | Charset>('auto');
  const [data, setData] = useState<InspectResponse | null>(null);
  const [chapters, setChapters] = useState<EditableChapter[]>([]);
  const [original, setOriginal] = useState<EditableChapter[]>([]);
  const [undo, setUndo] = useState<EditableChapter[][]>([]);
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);

  const parse = async (filePath: string, choice: 'auto' | Charset): Promise<void> => {
    setParsing(true);
    setError(null);
    try {
      const result = await api.inspect(filePath, choice);
      const editable = result.chapters.map(toEditable);
      setData(result);
      setChapters(editable);
      setOriginal(editable);
      setUndo([]);
      setStep(1);
    } catch (caught) {
      setData(null);
      setError(
        caught instanceof ApiError
          ? { code: caught.code, message: caught.message }
          : { code: 'INTERNAL', message: (caught as Error).message },
      );
    } finally {
      setParsing(false);
    }
  };

  const choose = async (): Promise<void> => {
    const picked = await pickFile();
    if (!picked) return;
    setPath(picked);
    await parse(picked, charset);
  };

  const changeCharset = async (value: 'auto' | Charset): Promise<void> => {
    setCharset(value);
    if (path) await parse(path, value);
  };

  const applyChange = (next: EditableChapter[]): void => {
    setUndo((stack) => [...stack, chapters]);
    setChapters(next);
  };

  const undoChange = (): void => {
    setUndo((stack) => {
      if (stack.length === 0) return stack;
      const previous = stack[stack.length - 1]!;
      setChapters(previous);
      return stack.slice(0, -1);
    });
  };

  const reset = (): void => {
    setUndo((stack) => (chapters === original ? stack : [...stack, chapters]));
    setChapters(original);
  };

  const commit = async (): Promise<void> => {
    if (!data) return;
    setCommitting(true);
    setError(null);
    try {
      const result = await api.commit(data.token, toCommitChapters(chapters));
      await queryClient.invalidateQueries({ queryKey: ['books'] });
      const elapsed =
        result.elapsedMs >= 1000
          ? `${(result.elapsedMs / 1000).toFixed(1)} s`
          : `${result.elapsedMs} ms`;
      setNotice(`导入完成 · ${result.chapterCount} 章 · 用时 ${elapsed}`);
      onDone(result.bookId);
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? { code: caught.code, message: caught.message }
          : { code: 'INTERNAL', message: (caught as Error).message },
      );
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div className="wizard">
      <div className="page-heading wizard-heading">
        <div><h1>导入参考书</h1><p>{step === 1 ? '选择本地 TXT，确认编码与识别结果。' : '核对章节与原文；所有调整在确认前都可撤销。'}</p></div>
        <span className="stage-badge">步骤 {step} / 3</span>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>取消导入</button>
      </div>
      <div className="import-steps" aria-label="导入进度"><StepPill index={1} active={step === 1} done={step > 1} label="选择与解码" /><StepPill index={2} active={step === 2} done={false} label="章节预览" /><StepPill index={3} active={false} done={false} label="确认导入" /></div>

      {step === 1 ? (
        <>
          <div className="wizard-body">
            {parsing ? (
              <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 560 }}>
                <div className="meta">正在解析…</div>
                {Array.from({ length: 5 }).map((_, index) => (
                  <div key={index} className="skeleton" style={{ width: `${55 + index * 8}%` }} />
                ))}
              </div>
            ) : !path ? (
              <div className="empty import-empty">
                <div className="file-symbol" aria-hidden="true">TXT</div>
                <h2>选择本地 TXT 文件</h2>
                <p>支持 UTF-8 / UTF-16 / GB18030 / GBK，自动检测编码。文件只在确认后导入本机。</p>
                <button type="button" className="btn btn-primary" data-testid="choose-file" onClick={choose}>选择 TXT 文件</button>
              </div>
            ) : error ? (
              <div style={{ padding: 16, maxWidth: 560 }}>
                <div className="error-box">
                  <div>{error.message}</div>
                  <div className="mono meta">{error.code}</div>
                  <div className="row">
                    <button type="button" className="btn btn-sm" onClick={choose}>
                      重新选择
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => parse(path, charset)}>
                      重试
                    </button>
                  </div>
                </div>
              </div>
            ) : data ? (
              <>
                <div className="import-file-name">{basename(path)}</div>
                <dl className="meta-table panel">
                  <dt>文件名</dt>
                  <dd>{basename(path)}</dd>
                  <dt>大小</dt>
                  <dd>{formatBytes(data.meta.byteSize)}</dd>
                  <dt>编码</dt>
                  <dd>
                    <select
                      className="select"
                      value={charset}
                      onChange={(event) => changeCharset(event.target.value as 'auto' | Charset)}
                      aria-label="编码"
                    >
                      {CHARSET_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.value === 'auto' ? `自动（${data.meta.charset.toUpperCase()}）` : option.label}
                        </option>
                      ))}
                    </select>
                  </dd>
                  <dt>正文字数</dt>
                  <dd className="mono">{data.meta.charCount.toLocaleString('zh-CN')}</dd>
                  <dt>替换字符</dt>
                  <dd className="mono">{data.meta.replacementCount} 个</dd>
                  <dt>识别章节</dt>
                  <dd className="mono">{data.chapters.length}</dd>
                </dl>
                {data.meta.replacementCount > 50 ? (
                  <div style={{ padding: '0 16px 16px' }}>
                    <div className="hint-bar">
                      有 {data.meta.replacementCount} 个字符无法解码，可能显示为 ?。建议切换编码后重新解析。
                    </div>
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
          <div className="wizard-foot">
            <span className="meta">预览阶段不写入数据库，确认后才落库。</span>
            <span style={{ flex: 1 }} />
            <button type="button" className="btn" onClick={choose}>
              重新选择
            </button>
            <button
              type="button"
              className="btn btn-primary"
              data-testid="wizard-next"
              disabled={!data || parsing || chapters.length === 0}
              onClick={() => setStep(2)}
            >
              下一步：核对章节
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="wizard-body chapter-editor-body">
            <ChapterEditor
              cacheKey={data?.token ?? 'none'}
              chapters={chapters}
              modified={undo.length}
              canUndo={undo.length > 0}
              showConfidence
              loadBlocks={(from, to) => api.inspectBlocks(data!.token, from, to).then((res) => res.blocks)}
              onChange={(next) => applyChange(next)}
              onUndo={undoChange}
              onReset={reset}
            />
          </div>
          <div className="wizard-foot">
            <span className="meta">
              识别到 {data?.chapters.length ?? 0} 章 · {formatCount(data?.blocks.length ?? 0)}段
            </span>
            <span style={{ flex: 1 }} />
            {error ? <span style={{ color: 'var(--danger)', fontSize: 12 }}>{error.message}</span> : null}
            <button type="button" className="btn" onClick={() => setStep(1)} disabled={committing}>
              上一步
            </button>
            <button
              type="button"
              className="btn btn-primary"
              data-testid="wizard-confirm"
              onClick={commit}
              disabled={committing}
            >
              {committing ? '正在写入…' : '确认章节并导入'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function StepPill({
  index,
  active,
  done,
  label,
}: {
  index: number;
  active: boolean;
  done: boolean;
  label: string;
}) {
  return (
    <span className="step-pill" data-active={active} data-done={done}>
      <span className="dot">{done ? '✓' : index}</span>
      {label}
    </span>
  );
}
