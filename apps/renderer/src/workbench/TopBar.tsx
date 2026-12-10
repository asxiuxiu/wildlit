import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useSettings } from '../lib/useSettings';
import { useUi } from '../store';

export function TopBar() {
  const view = useUi((state) => state.view);
  const { settings, update } = useSettings();
  const books = useQuery({ queryKey: ['books'], queryFn: api.listBooks });
  const bookId = view.kind === 'reader' || view.kind === 'reslice' || view.kind === 'analysis' ? view.bookId : null;
  const book = books.data?.find((item) => item.id === bookId);
  const exercise = useQuery({ queryKey: ['exercise', view.kind === 'practice' ? view.exerciseId ?? '' : ''], queryFn: () => api.getExercise((view as { exerciseId: string }).exerciseId), enabled: view.kind === 'practice' && view.exerciseId !== undefined, staleTime: 10_000 });
  const practiceTitle = exercise.data?.title;
  const section =
    view.kind === 'library'
      ? '书库'
      : view.kind === 'import'
        ? '书库 / 导入参考书'
        : view.kind === 'reader'
          ? `${book?.title ?? '参考书'} / 阅读`
          : view.kind === 'reslice'
            ? `${book?.title ?? '参考书'} / 章节切分`
            : view.kind === 'analysis'
              ? `${book?.title ?? '参考书'} / 拆书分析`
              : view.kind === 'settings'
                ? '设置'
                : view.kind === 'practice'
                  ? (view.exerciseId ? `练习 / ${practiceTitle ?? '作答'}` : '练习')
                  : view.kind === 'practice-new'
                    ? '练习 / 新建练习'
                : view.kind === 'future'
                  ? { method: '方法', records: '记录', settings: '数据与设置' }[view.section]
                  : '未知';

  return (
    <header className="topbar">
      <button type="button" className="brand" onClick={() => useUi.getState().setView({ kind: 'library' })} aria-label="返回书库">
        <span className="brand-word">INKFRAME</span>
        <span className="brand-cn">墨构</span>
      </button>
      <span className="topbar-divider" />
      <span className="topbar-context" title={section}>{section}</span>
      <span className="topbar-spacer" />
      <button
        type="button"
        className="companion-switch"
        onClick={() => update({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}
        aria-label={settings.theme === 'dark' ? '切换为浅色模式' : '切换为深色模式'}
        title="切换明暗模式，不影响当前工作现场"
      >
        <span className="companion-dot" />
        墨团 · {settings.theme === 'dark' ? '深色' : '浅色'}
      </button>
    </header>
  );
}
