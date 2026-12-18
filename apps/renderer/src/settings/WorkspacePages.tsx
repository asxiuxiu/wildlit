import { Fragment, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { EXPORT_EXCLUDES, EXPORT_INCLUDES, type BackupSummary, type ExportFormat, type ExportResult, type RestoreReport } from '@inkframe/shared';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { api, ApiError, pickBackup, pickImport, showItem, switchWorkspace } from '../lib/api';
import { formatBytes, relativeTime } from '../lib/format';
import { useUi } from '../store';
import { Icon } from '../workbench/Icon';

const errorText = (error: unknown): string => (error instanceof ApiError ? `${error.message}（${error.code}）` : '操作失败，请重试');

export function useWorkspaceStatus() {
  return useQuery({ queryKey: ['workspace-status'], queryFn: api.workspaceStatus, staleTime: 30_000, retry: false });
}

function ShowInFolder({ path }: { path: string }) {
  const [missing, setMissing] = useState(false);
  return <button type="button" className="btn-text" onClick={async () => setMissing(!(await showItem(path)))}>{missing ? '只能在桌面应用里打开' : '在文件夹中显示'}</button>;
}

/** 正在进行的本地长任务：不用全屏转圈，进度条在任务所在区域（G10） */
function TaskProgress({ label }: { label: string }) {
  return <div className="task-progress" role="status" aria-live="polite"><span>{label}</span><div className="task-bar"><span style={{ width: '62%' }} /></div></div>;
}

function SafetyPanel({ items }: { items: string[] }) {
  return (
    <section className="panel settings-section" aria-label="本地安全">
      <h2 className="row"><Icon name="privacy" />本地安全</h2>
      <ul className="check-list" data-tone="include">{items.map((item) => <li key={item}>{item}</li>)}</ul>
    </section>
  );
}

/** 数据：工作区路径、缓存清理、重建索引 */
export function DataPage() {
  const status = useWorkspaceStatus();
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const run = async (key: string, task: () => Promise<{ ms: number; count: number }>, done: (value: { ms: number; count: number }) => string): Promise<void> => {
    setBusy(key);
    setResult(null);
    try { setResult(done(await task())); } catch (error) { setResult(errorText(error)); } finally { setBusy(null); }
  };
  return (
    <section className="panel settings-section" aria-label="数据">
      <h2>工作区</h2>
      <p>书、分析、讨论、个人积累和构思都存在这个目录的本地数据库里。备份、导出、恢复的文件放在工作区之外，删掉工作区它们也还在。</p>
      {status.data ? (
        <dl className="send-facts">
          <dt>工作区</dt><dd className="path-line mono" data-testid="data-dir">{status.data.dataDir}</dd>
          <dt>数据库</dt><dd className="mono">{formatBytes(status.data.dbBytes)}</dd>
          <dt>备份目录</dt><dd className="path-line mono">{status.data.backupDir}</dd>
          <dt>导出目录</dt><dd className="path-line mono">{status.data.exportDir}</dd>
        </dl>
      ) : <div className="skeleton" style={{ width: '70%' }} />}
      <h2>维护</h2>
      <div className="settings-row">
        <button type="button" className="btn" disabled={busy !== null} onClick={() => void run('cache', api.clearCache, (value) => `已清理 ${value.count} 项缓存 · ${value.ms} ms`)} data-testid="clear-cache">{busy === 'cache' ? '正在清理…' : '清理缓存'}</button>
        <button type="button" className="btn" disabled={busy !== null} onClick={() => void run('index', api.reindex, (value) => `已为 ${value.count.toLocaleString('zh-CN')} 段原文重建搜索索引 · ${value.ms} ms`)} data-testid="reindex">{busy === 'index' ? '正在重建…' : '重建搜索索引'}</button>
      </div>
      {result ? <p className="meta" role="status" data-testid="maintenance-result">{result}</p> : <p className="meta">清理只丢掉未确认的导入解析和内存缓存；重建索引只影响原文搜索。都不改任何用户数据。</p>}
    </section>
  );
}

function stampDir(base: string): string {
  const now = new Date();
  const pad = (value: number): string => String(value).padStart(2, '0');
  const sep = base.includes('\\') ? '\\' : '/';
  return `${base}${sep}inkframe-restore-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

/** 恢复到隔离副本：选备份 → 选新目录 → 三项校验 → 通过后才可切换 */
export function RestorePanel({ backups, onRestored }: { backups: BackupSummary[]; onRestored?: (report: RestoreReport) => void }) {
  const status = useWorkspaceStatus();
  const [backup, setBackup] = useState<string>('');
  const [target, setTarget] = useState<string>('');
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<RestoreReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const chosen = backup || backups[0]?.name || '';
  const targetDir = target || (status.data ? stampDir(status.data.restoreDir) : '');
  const restore = async (): Promise<void> => {
    if (!chosen || !targetDir) return;
    setRunning(true);
    setError(null);
    setReport(null);
    try {
      const next = await api.restoreBackup(chosen, targetDir);
      setReport(next);
      onRestored?.(next);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setRunning(false);
    }
  };
  const switchTo = async (): Promise<void> => {
    if (!report) return;
    setSwitching(true);
    const result = await switchWorkspace(report.targetDir);
    if (!result.ok) { setError(result.message ?? '切换失败'); setSwitching(false); }
  };
  return (
    <div className="restore-panel" data-testid="restore-panel">
      <label className="form-field">
        <span>备份文件</span>
        <div className="settings-row">
          <select className="select" value={chosen} onChange={(event) => { setBackup(event.target.value); setReport(null); }} data-testid="restore-backup">
            {backups.map((item) => <option key={item.name} value={item.name}>{item.name} · {formatBytes(item.size)}</option>)}
            {backup && !backups.some((item) => item.name === backup) ? <option value={backup}>{backup}</option> : null}
            {backups.length === 0 && !backup ? <option value="">还没有备份</option> : null}
          </select>
          <button type="button" className="btn btn-sm" onClick={async () => { const file = await pickBackup(); if (file) { setBackup(file); setReport(null); } }}>选择其他备份文件…</button>
        </div>
      </label>
      <label className="form-field">
        <span>恢复到（新的空目录，当前工作区不会被覆盖）</span>
        <input className="input mono" value={targetDir} onChange={(event) => setTarget(event.target.value)} data-testid="restore-target" />
      </label>
      <div className="settings-row">
        <button type="button" className="btn" disabled={!chosen || running} onClick={() => void restore()} data-testid="restore-run">{running ? '正在恢复…' : '恢复并校验'}</button>
      </div>
      {running ? <TaskProgress label="正在解压并校验：完整性、章节覆盖、计数" /> : null}
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      {report ? (
        <div className="task-progress" data-testid="restore-report" data-ok={report.ok}>
          <strong>{report.ok ? '恢复完成，三项校验全部通过' : '恢复没有通过校验，未标记为已恢复'}</strong>
          <ul className="restore-checks">{report.checks.map((check) => <li key={check.id} data-ok={check.ok}><span>{check.label}</span><span className="meta">{check.detail}</span></li>)}</ul>
          <span className="path-line mono">{report.targetDir}</span>
          <div className="settings-row">
            {report.ok ? <button type="button" className="btn btn-primary" disabled={switching} onClick={() => void switchTo()} data-testid="restore-switch">{switching ? '正在切换…' : '切换到恢复的工作区'}</button> : <span className="meta">解压出的内容保留在上面的目录里，可以排查。</span>}
            <span className="meta">原工作区保留不动。</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** 备份：立即备份、备份历史、恢复到隔离副本 */
export function BackupPage() {
  const queryClient = useQueryClient();
  const backups = useQuery({ queryKey: ['backups'], queryFn: api.listBackups, staleTime: 10_000 });
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<{ name: string; path: string; ms: number } | null>(null);
  const showToast = useUi((state) => state.showToast);
  const backupNow = async (): Promise<void> => {
    setRunning(true);
    setError(null);
    try {
      const created = await api.createBackup();
      setLast(created);
      await queryClient.invalidateQueries({ queryKey: ['backups'] });
      showToast({ message: `已备份：${created.name}` });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setRunning(false);
    }
  };
  const list = backups.data ?? [];
  return (
    <div className="settings-columns">
      <div className="settings-stack">
        <section className="panel settings-section" aria-label="备份当前工作区">
          <h2>备份当前工作区</h2>
          <p>包含书籍、分析、图谱、证据、讨论、历史存档、个人积累、方法与已保存的构思版本。不包含卡片暂存草稿、首页留言、API Key、源文件路径、日志、临时文件和搜索索引。</p>
          <div className="settings-row">
            <button type="button" className="btn btn-primary" disabled={running} onClick={() => void backupNow()} data-testid="backup-now">{running ? '正在备份…' : '立即备份到本机'}</button>
            <span className="badge">{list[0] ? `上次备份 · ${relativeTime(list[0].createdAt)}` : '还没有备份'}</span>
          </div>
          {running ? <TaskProgress label="正在复制数据库并打包" /> : null}
          {error ? <p className="field-error" role="alert">{error}</p> : null}
          {last ? <p className="meta" data-testid="backup-result">{last.name} · {last.ms} ms · <ShowInFolder path={last.path} /></p> : null}
        </section>
        <section className="panel settings-section" aria-label="备份历史">
          <h2>备份历史</h2>
          {backups.isLoading ? <div className="skeleton" style={{ width: '60%' }} /> : null}
          {!backups.isLoading && list.length === 0 ? <p className="meta">还没有备份。</p> : null}
          <ul className="backup-list" data-testid="backup-list">
            {list.map((item) => (
              <li key={item.name} className="backup-row">
                <span className="backup-row-name mono">{item.name}</span>
                <span className="meta">{formatBytes(item.size)} · {item.counts ? `${item.counts.book ?? 0} 本书 · ${item.counts.node ?? 0} 张卡片 · ${item.counts.artifact_version ?? 0} 个版本` : '无法读取清单'}</span>
                <ShowInFolder path={item.path} />
              </li>
            ))}
          </ul>
        </section>
        <section className="panel settings-section" aria-label="恢复到隔离副本">
          <h2>恢复到隔离副本</h2>
          <p>先恢复到一个新目录并校验；当前工作区不会被覆盖。校验全部通过后，可以切换过去。</p>
          <RestorePanel backups={list} />
        </section>
      </div>
      <SafetyPanel items={['默认只保存到本机', '失败不破坏当前工作区', '不会自动上传任何东西', '源文件保持不可变']} />
    </div>
  );
}

function Lines({ tone, items }: { tone: 'include' | 'exclude'; items: readonly string[] }): ReactNode {
  return <ul className="check-list" data-tone={tone}>{items.map((item) => <li key={item}>{item}</li>)}</ul>;
}

/** 导出：范围、格式、包含项与排除项；以及把导出的 JSON 再导入 */
export function ExportPage() {
  const books = useQuery({ queryKey: ['books'], queryFn: api.listBooks, staleTime: 30_000 });
  const queryClient = useQueryClient();
  const [bookId, setBookId] = useState('');
  const [format, setFormat] = useState<ExportFormat>('json');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState<string | null>(null);
  const run = async (): Promise<void> => {
    setRunning(true);
    setError(null);
    setResult(null);
    try { setResult(await api.exportWorkspace(format, bookId || undefined)); } catch (err) { setError(errorText(err)); } finally { setRunning(false); }
  };
  const importFile = async (): Promise<void> => {
    const path = await pickImport();
    if (!path) return;
    setImporting(true);
    setImported(null);
    try {
      const done = await api.importWorkspace(path);
      setImported(`已导入 ${done.bookIds.length} 本书、${done.counts.node ?? 0} 张卡片、${done.counts.artifact_version ?? 0} 个历史存档版本 · ${done.ms} ms`);
      await queryClient.invalidateQueries();
    } catch (err) {
      setImported(errorText(err));
    } finally {
      setImporting(false);
    }
  };
  return (
    <div className="settings-stack">
      <div className="settings-columns">
        <section className="panel settings-section" aria-label="导出包含"><h2>导出包含</h2><Lines tone="include" items={EXPORT_INCLUDES} /></section>
        <section className="panel settings-section" aria-label="明确排除"><h2>明确排除</h2><Lines tone="exclude" items={EXPORT_EXCLUDES} /></section>
      </div>
      <section className="panel settings-section" aria-label="导出">
        <h2>导出</h2>
        <div className="settings-row">
          <label className="form-field form-field-inline"><span>范围</span>
            <select className="select" value={bookId} onChange={(event) => setBookId(event.target.value)} data-testid="export-scope">
              <option value="">整个工作区</option>
              {(books.data ?? []).map((book) => <option key={book.id} value={book.id}>{book.title}</option>)}
            </select>
          </label>
        </div>
        <div className="choice-cards" role="radiogroup" aria-label="格式">
          <button type="button" role="radio" aria-checked={format === 'json'} className="choice-card" onClick={() => setFormat('json')} data-testid="export-json"><span>结构 JSON</span><span className="meta">可以再导入；保留结构、来源与版本</span></button>
          <button type="button" role="radio" aria-checked={format === 'md'} className="choice-card" onClick={() => setFormat('md')} data-testid="export-md"><span>Markdown</span><span className="meta">人读合集：书 → 章 → 卡片，证据为引用块</span></button>
        </div>
        <div className="settings-row"><button type="button" className="btn btn-primary" disabled={running} onClick={() => void run()} data-testid="export-run">{running ? '正在导出…' : '检查并导出'}</button></div>
        {running ? <TaskProgress label="正在按白名单整理导出内容" /> : null}
        {error ? <p className="field-error" role="alert">{error}</p> : null}
        {result ? <p className="meta" data-testid="export-result">{result.name} · {formatBytes(result.size)} · {result.counts.book ?? 0} 本书 · {result.counts.node ?? 0} 张卡片 · {result.ms} ms · <ShowInFolder path={result.path} /></p> : null}
      </section>
      <section className="panel settings-section" aria-label="导入">
        <h2>导入导出的 JSON</h2>
        <p>把另一台电脑或另一个工作区导出的 JSON 合进当前工作区；已经存在的书会被拒绝，不会覆盖。</p>
        <div className="settings-row"><button type="button" className="btn" disabled={importing} onClick={() => void importFile()}>{importing ? '正在导入…' : '选择 JSON 并导入…'}</button></div>
        {imported ? <p className="meta" role="status">{imported}</p> : null}
      </section>
    </div>
  );
}

/** 隐私：诊断开关、将记录什么、导出诊断（导出前列出字段类别） */
export function PrivacyPage() {
  const queryClient = useQueryClient();
  const summary = useQuery({ queryKey: ['diagnostics'], queryFn: api.diagnostics, staleTime: 5_000 });
  const [confirming, setConfirming] = useState(false);
  const [exported, setExported] = useState<{ name: string; path: string; count: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toggle = async (enabled: boolean): Promise<void> => {
    try { queryClient.setQueryData(['diagnostics'], await api.setDiagnostics(enabled)); void queryClient.invalidateQueries({ queryKey: ['settings'] }); } catch (err) { setError(errorText(err)); }
  };
  const doExport = async (): Promise<void> => {
    setConfirming(false);
    try { setExported(await api.exportDiagnostics()); } catch (err) { setError(errorText(err)); }
  };
  const data = summary.data;
  return (
    <section className="panel settings-section" aria-label="诊断与隐私">
      <h2>诊断日志</h2>
      <p>仅包含事件、应用版本、错误码、耗时和计数；不保存正文、密钥、请求头或完整路径。不会自动上传，导出前可以查看事件清单。</p>
      <label className="switch"><input type="checkbox" checked={data?.enabled ?? true} onChange={(event) => void toggle(event.target.checked)} data-testid="diag-toggle" />记录诊断日志</label>
      <details>
        <summary>查看将记录什么</summary>
        <p className="meta">每条只有这些字段：{data?.fields.join('、')}。最多保留 {data?.limit ?? 5000} 条，旧的自动丢弃。</p>
        {data && data.codes.length > 0 ? (
          <div className="diag-codes" data-testid="diag-codes">{data.codes.map((item) => <Fragment key={item.code}><span className="mono">{item.code}</span><span className="mono meta">{item.count}</span></Fragment>)}</div>
        ) : <p className="meta">还没有记录。</p>}
      </details>
      <div className="settings-row">
        <button type="button" className="btn" onClick={() => setConfirming(true)} disabled={!data} data-testid="diag-export">导出诊断…</button>
        <span className="meta">{data ? `当前 ${data.count} 条` : ''}</span>
      </div>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      {exported ? <p className="meta" data-testid="diag-result">{exported.name} · {exported.count} 条 · <ShowInFolder path={exported.path} /></p> : null}
      {confirming ? (
        <ConfirmDialog
          title="导出诊断日志？"
          message={`将生成一个只在本机的文件，包含 ${data?.count ?? 0} 条记录，每条只有：${data?.fields.join('、') ?? ''}。不包含正文、密钥、请求头或完整路径，也不会上传。`}
          confirmLabel="导出"
          onCancel={() => setConfirming(false)}
          onConfirm={() => void doExport()}
        />
      ) : null}
    </section>
  );
}
