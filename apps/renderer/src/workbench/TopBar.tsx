import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useSettings } from '../lib/useSettings';
import { useMethod } from '../methods/data';
import { useUi, type View } from '../store';
import { Icon } from './Icon';
import { useUpdateStatus } from '../settings/UpdatePage';
import { openSettingsPage } from '../settings/SettingsPage';
import { useGlossary } from '../components/Glossary';

/** 顶栏对象路径：每种视图都有自己的路径，不出现「未知」 */
function sectionOf(view: View, names: { book?: string | undefined; exercise?: string | undefined; method?: string | undefined }): string {
  switch (view.kind) {
    case 'home': return '创作首页';
    case 'library': return '书库';
    case 'import': return '书库 / 导入参考书';
    case 'reader': return `${names.book ?? '参考书'} / 阅读`;
    case 'reslice': return `${names.book ?? '参考书'} / 章节切分`;
    case 'analysis': return `${names.book ?? '参考书'} / 拆书分析`;
    case 'outline': return `${names.book ?? '参考书'} / 全书大纲`;
    case 'plan': return '构思';
    case 'settings': return '数据与设置';
    case 'practice': return view.compare ? `练习 / ${names.exercise ?? '作答'} / 比较版本` : view.exerciseId ? `练习 / ${names.exercise ?? '作答'}` : '练习';
    case 'practice-new': return '练习 / 新建练习';
    case 'collection': return view.id ? '积累 / 我的记录' : '我的积累';
    case 'method': return view.methodId ? `积累 / 方法 / ${names.method ?? '方法详情'}` : '积累 / 方法';
    case 'method-edit': return view.methodId ? `积累 / 方法 / ${names.method ?? '方法'} / 编辑` : '积累 / 方法 / 保存为我的方法';
    case 'records': return '记录';
  }
}

export function TopBar() {
  const updateStatus = useUpdateStatus().data;
  const view = useUi((state) => state.view);
  const { settings, update } = useSettings();
  const books = useQuery({ queryKey: ['books'], queryFn: api.listBooks });
  const bookId = view.kind === 'reader' || view.kind === 'reslice' || view.kind === 'analysis' || view.kind === 'outline' ? view.bookId : null;
  const book = books.data?.find((item) => item.id === bookId);
  const exercise = useQuery({ queryKey: ['exercise', view.kind === 'practice' ? view.exerciseId ?? '' : ''], queryFn: () => api.getExercise((view as { exerciseId: string }).exerciseId), enabled: view.kind === 'practice' && view.exerciseId !== undefined, staleTime: 10_000 });
  const method = useMethod(view.kind === 'method' || view.kind === 'method-edit' ? view.methodId : undefined);
  const section = sectionOf(view, { book: book?.title, exercise: exercise.data?.title, method: method.data?.name });

  return (
    <header className="topbar">
      <button type="button" className="brand" onClick={() => useUi.getState().setView({ kind: 'library' })} aria-label="返回书库">
        <img className="brand-mark" src={new URL('../../../../site/inkframe.svg', import.meta.url).href} alt="" />
        <span className="brand-word">INKFRAME</span>
        <span className="brand-cn">墨构</span>
      </button>
      <span className="topbar-divider" />
      <span className="topbar-context" title={section}>{section}</span>
      <span className="topbar-spacer" />
      {updateStatus && ['available', 'ready'].includes(updateStatus.phase) && <button type="button" className="btn-text"
        onClick={() => { openSettingsPage('update'); useUi.getState().setView({ kind: 'settings' }); }}>
        {updateStatus.phase === 'ready' ? '更新已就绪' : '发现新版'}
      </button>}
      <button type="button" className="topbar-help" onClick={() => useGlossary.getState().show()} title="名词说明（F1）" data-testid="open-glossary">
        <span className="topbar-help-mark" aria-hidden="true">?</span>名词说明
      </button>
      <button
        type="button"
        className="companion-switch"
        onClick={() => update({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}
        aria-label={settings.theme === 'dark' ? '切换为浅色模式' : '切换为深色模式'}
        title="切换明暗模式，不影响当前工作现场"
      >
        <Icon name={settings.theme === 'dark' ? 'moon' : 'sun'} />
        墨团 · {settings.theme === 'dark' ? '深色' : '浅色'}
      </button>
    </header>
  );
}
