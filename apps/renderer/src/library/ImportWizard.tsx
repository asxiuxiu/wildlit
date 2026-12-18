import { useLayoutEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Charset } from '@inkframe/shared';
import { ChapterEditor } from './ChapterEditor';
import { api, ApiError, pickFile } from '../lib/api';
import { formatBytes, formatCount } from '../lib/format';
import { toCommitChapters, toEditable, type EditableChapter } from '../lib/chapters';
import { useUi } from '../store';
import { Icon } from '../workbench/Icon';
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
  const wizard = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // 放大界面时上一步可能已滚到底，新一步从标题和进度开始。
    if (wizard.current) wizard.current.scrollTop = 0;
  }, [step]);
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
    <div ref={wizard} className="wizard library-wizard" data-step={step}>
      <div className="page-heading wizard-heading">
        <div><h1>导入参考书</h1></div>
        <button type="button" className="btn btn-ghost" disabled={committing} onClick={onCancel}>取消导入</button>
      </div>
      <div className="import-steps" aria-label="导入进度">
        <StepPill index={1} active={step === 1} done={step > 1} label="选择文件" />
        <Icon name="right" />
        <StepPill index={2} active={step === 2} done={false} label="核对章节并导入" />
      </div>

      {step === 1 ? (
        <>
          <div className="wizard-body import-choose">
            {parsing ? (
              <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 560 }}>
                <div className="meta" role="status">正在解析…</div>
                {Array.from({ length: 5 }).map((_, index) => (
                  <div key={index} className="skeleton" style={{ width: `${55 + index * 8}%` }} />
                ))}
              </div>
            ) : !path ? (
              <div className="empty import-empty">
                <Icon name="folder" />
                <h2>选择本地文本</h2>
                <p>自动识别编码和章节。确认后才会导入，源文件会保留。</p>
                <button type="button" className="btn btn-primary" data-testid="choose-file" onClick={choose}><Icon name="import" />选择 TXT 文件</button>
                <p className="meta">支持 UTF-8、UTF-16、GB18030 和 GBK</p>
              </div>
            ) : error ? (
              <div style={{ padding: 16, maxWidth: 560 }}>
                <div className="error-box" role="alert">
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
                {!chapters.length && <div className="hint-bar" role="alert">没有识别到可导入的章节，请核对编码或重新选择文件。</div>}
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
          {data && !parsing && <div className="wizard-foot">
            <span className="meta">确认导入前，可以调整章节。</span>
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
              核对章节 <Icon name="right" />
            </button>
          </div>}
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
              将导入 {chapters.length} 章 · {formatCount(data?.blocks.length ?? 0)}段
            </span>
            <span style={{ flex: 1 }} />
            {error && <span className="field-error" role="alert">{error.message}（{error.code}）</span>}
            <button type="button" className="btn" onClick={() => { setStep(1); setError(null); }} disabled={committing}>
              上一步
            </button>
            <button
              type="button"
              className="btn btn-primary"
              data-testid="wizard-confirm"
              onClick={commit}
              disabled={committing}
            >
              {committing ? '正在写入…' : error ? '重试导入' : '确认章节并导入'}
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
    <span className="step-pill" aria-current={active ? 'step' : undefined} data-active={active} data-done={done}>
      <span className="dot">{done ? '✓' : index}</span>
      {label}
    </span>
  );
}
