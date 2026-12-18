import { useQuery } from '@tanstack/react-query';
import type { WorkspaceStatus } from '@inkframe/shared';
import { api } from '../lib/api';
import { Icon } from '../workbench/Icon';
import { RestorePanel } from './WorkspacePages';

/**
 * 工作区打不开（损坏，或数据来自更新版本的墨构）：不进工作台、不静默清空、不动原文件。
 * 说明发生了什么；损坏时给出从备份恢复到新目录的入口，校验通过后切过去。
 */
export function CorruptPage({ status }: { status: WorkspaceStatus }) {
  const backups = useQuery({ queryKey: ['backups'], queryFn: api.listBackups, staleTime: 10_000 });
  const tooNew = status.problem?.code === 'WORKSPACE_TOO_NEW';
  return (
    <div className="corrupt-page" data-testid="corrupt-page">
      <section className="corrupt-card" role="alert">
        <h1 className="row"><Icon name="info" />{tooNew ? '需要升级墨构' : '工作区数据库已损坏'}</h1>
        <p>{status.problem?.message ?? '数据库无法打开。'}</p>
        {tooNew ? <p>安装最新版本的墨构后重新打开即可继续使用。如果是有意装回旧版本，可以从升级前的自动备份（文件名带 pre-migrate）恢复到新目录。</p> : null}
        <p className="meta">原文件没有被改动或清空，位置：</p>
        <p className="path-line mono">{status.dataDir}</p>
        <h2>从备份恢复</h2>
        {backups.isLoading ? <div className="skeleton" style={{ width: '60%' }} /> : null}
        {backups.data && backups.data.length === 0 ? <p className="meta">备份目录里没有备份。可以用「选择其他备份文件…」指定别处的备份。</p> : null}
        <RestorePanel backups={backups.data ?? []} />
        <p className="meta mono">{status.problem?.code}</p>
      </section>
    </div>
  );
}
