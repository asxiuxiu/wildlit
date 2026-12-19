import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useSettings } from '../lib/useSettings';
import { useMethod } from '../methods/data';
import { useUi, type View } from '../store';
import { Icon } from './Icon';
import { useUpdateStatus } from '../settings/UpdatePage';
import { openSettingsPage } from '../settings/SettingsPage';
import { SyncIndicator } from './StatusBar';
import { useGlossary } from '../components/Glossary';
import { back as returnFromEvidence } from '../reader/jump';

/** 顶栏对象路径：每种视图都有自己的路径，不出现「未知」 */
function sectionOf(view: View, names: { book?: string | undefined; method?: string | undefined; answering: boolean }): string {
  switch (view.kind) {
    case 'home': return '首页';
    case 'trails': return '灵感脉络';
    case 'progress': return '手稿与章纲';
    case 'worlds': return '构思稿';
    case 'world': return '构思稿 / ' + ({ world:'共用设定', novel:'小说构思', image:'画面', video:'分镜', game:'玩法' })[view.direction ?? 'world'];
    case 'media': return '图像与视频';
    case 'book': return '书库 / ' + (names.book ?? '参考书');
    case 'library': return '书库';
    case 'import': return '书库 / 导入参考书';
    case 'reader': return `${names.book ?? '参考书'} / 阅读`;
    case 'reslice': return `${names.book ?? '参考书'} / 章节切分`;
    case 'analysis': return `${names.book ?? '参考书'} / ${names.answering ? '阅读问答' : '拆书分析'}`;
    case 'outline': return `${names.book ?? '参考书'} / 全书大纲`;
    case 'studio': return view.purpose === 'collect' ? '积累' : '构思';
    case 'plan': return '构思';
    case 'settings': return '数据与设置';
    case 'collection': return view.id ? '积累 / 我的记录' : '我的积累';
    case 'method': return view.methodId ? `积累 / 方法 / ${names.method ?? '方法详情'}` : '积累 / 方法';
    case 'method-edit': return view.methodId ? `积累 / 方法 / ${names.method ?? '方法'} / 编辑` : '积累 / 方法 / 保存为我的方法';
    case 'records': return '记录';
  }
}

export function TopBar({ answering,folded,toggle }: { answering: boolean; folded:boolean; toggle:()=>void }) {
  const canBack = useUi(state => state.previous.length > 0);
  const canForward = useUi(state => state.following.length > 0);
  const travel = useUi(state => state.travel);
  const updateStatus = useUpdateStatus().data;
  const view = useUi((state) => state.view);
  const { settings, update } = useSettings();
  const books = useQuery({ queryKey: ['books'], queryFn: api.listBooks });
  const bookId = view.kind === 'book' || view.kind === 'reader' || view.kind === 'reslice' || view.kind === 'analysis' || view.kind === 'outline' ? view.bookId : null;
  const book = books.data?.find((item) => item.id === bookId);
  const method = useMethod(view.kind === 'method' || view.kind === 'method-edit' ? view.methodId : undefined);

  const section = sectionOf(view, { book: book?.title, method: method.data?.name, answering });

  return (
    <header className="topbar">
      <div className="rail-window-buttons">
      <button type="button" className="title-action" aria-expanded={!folded} aria-label={folded?'展开侧栏':'收起侧栏'} title="切换侧栏" onClick={toggle}><Icon name="panelLeft"/></button>
      <button type="button" className="title-action" aria-label="后退" title="后退" disabled={!canBack} onClick={() => {
        if (view.kind === 'reader' && returnFromEvidence()) return;
        travel('back');
      }}><Icon name="left" /></button>
      <button type="button" className="title-action" aria-label="前进" title="前进" disabled={!canForward} onClick={() => travel('forward')}><Icon name="right" /></button>
      </div>
      {view.kind==='studio' ? <div id="conversation-tools" /> : bookId ?
        <button type="button" className="topbar-context" title="返回书库" aria-label="返回书库" onClick={()=>useUi.getState().setView({kind:'library'})}>{section}</button>
        : <span className="topbar-context" title={section}>{section}</span>}
      {view.kind!=='studio' && <span className="topbar-spacer" />}
      <SyncIndicator />
      {updateStatus && ['available', 'ready'].includes(updateStatus.phase) && <button type="button" className="btn-text"
        onClick={() => { openSettingsPage('update'); useUi.getState().setView({ kind: 'settings' }); }}>
        {updateStatus.phase === 'ready' ? '更新已就绪' : '发现新版'}
      </button>}
      <button type="button" className="title-action" aria-label="名词说明" onClick={() => useGlossary.getState().show()} title="名词说明（F1）" data-testid="open-glossary">
        <Icon name="info" />
      </button>
      <button
        type="button"
        className="title-action"
        onClick={() => update({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}
        aria-label={settings.theme === 'dark' ? '切换为浅色模式' : '切换为深色模式'}
        title={settings.theme === 'dark' ? '切换为浅色模式' : '切换为深色模式'}
      >
        <Icon name={settings.theme === 'dark' ? 'sun' : 'moon'} />
      </button>
    </header>
  );
}
