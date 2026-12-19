import { StudioPage } from './studio/StudioPage';
import { BookPage } from './library/BookWorkspace';
import { useEffect, useRef } from 'react';
import { AnalysisDock, AnalysisInspector } from './analysis/AnalysisSlots';
import { AnalysisIndex } from './analysis/AnalysisIndex';
import { AnalysisPage } from './analysis/AnalysisPage';
import { useActiveRun } from './analysis/useActiveRun';
import { useRunDetail } from './graph/data';
import { OutlinePage } from './analysis/OutlinePage';
import { Collection } from './collection/Collection';
import { HomePage } from './planning/HomePage';
import { PlanPage } from './planning/PlanPage';
import { EvidencePanel } from './reader/EvidencePanel';
import { useGraphUi } from './graph/state';
import { ImportWizard } from './library/ImportWizard';
import { LibraryPage } from './library/LibraryPage';
import { ReslicePage } from './library/ReslicePage';
import { api, getHandshake } from './lib/api';
import { applyAppearance, applyTheme, applyTypography } from './lib/theme';
import { useSettings } from './lib/useSettings';
import { Reader } from './reader/Reader';
import { SettingsPage } from './settings/SettingsPage';
import { useUi } from './store';
import { MethodEditor, SuggestionPanel } from './methods/MethodEditor';
import { DraftsPanel, MethodFilters, MethodsPage } from './methods/MethodsPage';
import { RecordsPage } from './records/RecordsPage';
import { CorruptPage } from './settings/CorruptPage';
import { useWorkspaceStatus } from './settings/WorkspacePages';
import { Inspector } from './workbench/Inspector';
import { Sidebar } from './workbench/Sidebar';
import { Shell } from './workbench/Shell';

export function App() {
  const view = useUi((state) => state.view);
  const setView = useUi((state) => state.setView);
  const setCurrentChapter = useUi((state) => state.setCurrentChapter);
  const { settings } = useSettings();
  const evidenceFocus = useGraphUi((state) => state.evidenceFocus);
  const { runId } = useActiveRun();
  const run = useRunDetail(runId).data;
  const asking = !!run?.question;
  const inspectAnswer = useGraphUi(state => asking && !!state.selection && run.nodes.some(node => node.id === state.selection));
  const booted = useRef(false);
  const workspace = useWorkspaceStatus();

  useEffect(() => { applyTheme(settings.theme); applyTypography(settings.typography); applyAppearance(settings.appearance); }, [settings]);
  useEffect(() => {
    if (booted.current) return;
    if (view.kind !== 'home') { booted.current = true; return; }
    booted.current = true;
    const lastBook = window.localStorage.getItem('inkframe:lastBook');
    if (!lastBook) return;
    api.listBooks().then((books) => {
      const book = books.find((item) => item.id === lastBook);
      if (!book || useUi.getState().view !== view) return;
      setCurrentChapter(book.readPosition?.chapterOrdinal ?? 1);
      setView({ kind: 'reader', bookId: lastBook });
    }).catch(() => undefined);
  }, [view, setCurrentChapter, setView]);
  useEffect(() => {
    if (view.kind === 'reader' || view.kind === 'analysis' || view.kind === 'outline' || view.kind === 'reslice') window.localStorage.setItem('inkframe:lastBook', view.bookId);
    else window.localStorage.removeItem('inkframe:lastBook');
  }, [view]);

  let handshakeError: Error | null = null;
  try { getHandshake(); } catch (error) { handshakeError = error as Error; }
  if (handshakeError) return <div className="fatal-empty"><h1>没有拿到本地服务地址</h1><p>请通过桌面应用启动墨构；浏览器直接打开时无法连接本地服务。</p><p className="mono meta">{handshakeError.message}</p></div>;

  // 数据库损坏：不进工作台，只给恢复入口
  if (workspace.data?.state === 'corrupt') return <CorruptPage status={workspace.data} />;

  const reading = view.kind === 'reader' || view.kind === 'reslice';
  const analysis = view.kind === 'analysis';
  const methods = view.kind === 'method';
  const methodEdit = view.kind === 'method-edit' ? view : null;
  const sidebar = reading ? (close: () => void) => <Sidebar onSelect={close} /> : analysis ? (close: () => void) => <AnalysisIndex onSelect={close} /> : methods ? () => <MethodFilters /> : undefined;
  const inspector = view.kind === 'reader' && evidenceFocus ? <EvidencePanel /> : reading ? <Inspector /> : analysis ? <AnalysisInspector /> : methods ? <DraftsPanel /> : methodEdit ? <SuggestionPanel {...(methodEdit.source ? { source: methodEdit.source } : {})} {...(methodEdit.draftId ? { draftId: methodEdit.draftId } : {})} /> : undefined;
  return (
    <Shell sidebar={sidebar} inspector={asking && !inspectAnswer ? undefined : inspector} dock={analysis ? <AnalysisDock /> : undefined} layout={asking ? 'answer' : analysis ? 'analysis' : methods || methodEdit ? 'method' : 'reader'}>
      {view.kind === 'studio' && <StudioPage key={[view.purpose,view.id,view.planId,view.target,view.sources?.[0]?.id].join('/')} view={view} />}
      {view.kind === 'collection' && <Collection id={view.id} back={view.back} />}
      {view.kind === 'home' && <HomePage />}
      {view.kind === 'book' && <BookPage key={view.bookId + view.section} view={view} />}
      {view.kind === 'library' ? <LibraryPage /> : null}
      {view.kind === 'import' ? <ImportWizard onDone={(bookId) => { setCurrentChapter(1); setView({ kind: 'reader', bookId }); }} onCancel={() => setView({ kind: 'library' })} /> : null}
      {view.kind === 'reader' ? <Reader key={view.bookId} bookId={view.bookId} initialOrdinal={view.chapterOrdinal} /> : null}
      {view.kind === 'reslice' ? <ReslicePage bookId={view.bookId} /> : null}
      {view.kind === 'analysis' ? <AnalysisPage /> : null}
      {view.kind === 'outline' ? <OutlinePage bookId={view.bookId} /> : null}
      {view.kind === 'plan' ? <PlanPage key={view.planId ?? 'plans'} planId={view.planId} cardId={view.cardId} reference={view.reference} reflectionId={view.reflectionId} /> : null}
      {view.kind === 'settings' ? <SettingsPage /> : null}
      {view.kind === 'method' ? <MethodsPage {...(view.methodId ? { methodId: view.methodId } : {})} /> : null}
      {methodEdit ? <MethodEditor key={JSON.stringify([methodEdit.source, methodEdit.methodId, methodEdit.draftId])} {...(methodEdit.source ? { source: methodEdit.source } : {})} {...(methodEdit.methodId ? { methodId: methodEdit.methodId } : {})} {...(methodEdit.draftId ? { draftId: methodEdit.draftId } : {})} {...(methodEdit.back ? { back: methodEdit.back } : {})} /> : null}
      {view.kind === 'records' ? <RecordsPage /> : null}
    </Shell>
  );
}
