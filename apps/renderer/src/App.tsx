import { useEffect, useRef } from 'react';
import { AnalysisDock, AnalysisInspector } from './analysis/AnalysisSlots';
import { AnalysisIndex } from './analysis/AnalysisIndex';
import { AnalysisPage } from './analysis/AnalysisPage';
import { EvidencePanel } from './reader/EvidencePanel';
import { useGraphUi } from './graph/state';
import { ImportWizard } from './library/ImportWizard';
import { LibraryPage } from './library/LibraryPage';
import { ReslicePage } from './library/ReslicePage';
import { api, getHandshake } from './lib/api';
import { applyTheme, applyTypography } from './lib/theme';
import { useSettings } from './lib/useSettings';
import { Reader } from './reader/Reader';
import { SettingsPage } from './settings/SettingsPage';
import { useUi } from './store';
import { AttemptPage } from './practice/AttemptPage';
import { ComparePage } from './practice/ComparePage';
import { PracticeFeedbackSlot, PracticeSidebar } from './practice/PracticePanels';
import { RecoveryBanner } from './practice/RecoveryBanner';
import { VersionView } from './practice/VersionView';
import { CreateExercise } from './practice/CreateExercise';
import { PracticeList } from './practice/PracticeList';
import { FuturePage } from './workbench/FuturePage';
import { Inspector } from './workbench/Inspector';
import { Sidebar } from './workbench/Sidebar';
import { Shell } from './workbench/Shell';

export function App() {
  const view = useUi((state) => state.view);
  const setView = useUi((state) => state.setView);
  const setCurrentChapter = useUi((state) => state.setCurrentChapter);
  const { settings } = useSettings();
  const evidenceFocus = useGraphUi((state) => state.evidenceFocus);
  const booted = useRef(false);

  useEffect(() => { applyTheme(settings.theme); applyTypography(settings.typography); }, [settings]);
  useEffect(() => {
    if (booted.current) return;
    if (view.kind !== 'library') { booted.current = true; return; }
    booted.current = true;
    const lastBook = window.localStorage.getItem('inkframe:lastBook');
    if (!lastBook) return;
    api.listBooks().then((books) => {
      const book = books.find((item) => item.id === lastBook);
      if (!book) return;
      setCurrentChapter(book.readPosition?.chapterOrdinal ?? 1);
      setView({ kind: 'reader', bookId: lastBook });
    }).catch(() => undefined);
  }, [view, setCurrentChapter, setView]);
  useEffect(() => {
    if (view.kind === 'reader') window.localStorage.setItem('inkframe:lastBook', view.bookId);
    else if (view.kind === 'library') window.localStorage.removeItem('inkframe:lastBook');
  }, [view]);

  let handshakeError: Error | null = null;
  try { getHandshake(); } catch (error) { handshakeError = error as Error; }
  if (handshakeError) return <div className="fatal-empty"><h1>没有拿到本地服务地址</h1><p>请通过桌面应用启动墨构；浏览器直接打开时无法连接本地服务。</p><p className="mono meta">{handshakeError.message}</p></div>;

  const reading = view.kind === 'reader' || view.kind === 'reslice';
  const analysis = view.kind === 'analysis';
  const attempt = view.kind === 'practice' && view.exerciseId ? { exerciseId: view.exerciseId, ...(view.attemptId ? { attemptId: view.attemptId } : {}), ...(view.versionId ? { versionId: view.versionId } : {}), ...(view.compare ? { compare: view.compare } : {}) } : null;
  const sidebar = reading ? (close: () => void) => <Sidebar onSelect={close} /> : analysis ? (close: () => void) => <AnalysisIndex onSelect={close} /> : attempt ? () => <PracticeSidebar {...attempt} /> : undefined;
  const inspector = view.kind === 'reader' && evidenceFocus ? <EvidencePanel /> : reading ? <Inspector /> : analysis ? <AnalysisInspector /> : attempt ? <PracticeFeedbackSlot {...attempt} /> : undefined;
  return (
    <Shell sidebar={sidebar} inspector={inspector} dock={analysis ? <AnalysisDock /> : undefined} layout={analysis ? 'analysis' : attempt ? 'practice' : 'reader'}>
      <RecoveryBanner />
      {view.kind === 'library' ? <LibraryPage /> : null}
      {view.kind === 'import' ? <ImportWizard onDone={(bookId) => { setCurrentChapter(1); setView({ kind: 'reader', bookId }); }} onCancel={() => setView({ kind: 'library' })} /> : null}
      {view.kind === 'reader' ? <Reader bookId={view.bookId} initialOrdinal={view.chapterOrdinal} /> : null}
      {view.kind === 'reslice' ? <ReslicePage bookId={view.bookId} /> : null}
      {view.kind === 'analysis' ? <AnalysisPage /> : null}
      {view.kind === 'settings' ? <SettingsPage /> : null}
      {view.kind === 'practice' && !attempt ? <PracticeList /> : null}
      {attempt?.compare ? <ComparePage exerciseId={attempt.exerciseId} compare={attempt.compare} /> : null}
      {attempt && !attempt.compare && attempt.versionId ? <VersionView key={attempt.versionId} exerciseId={attempt.exerciseId} versionId={attempt.versionId} /> : null}
      {attempt && !attempt.compare && !attempt.versionId ? <AttemptPage key={attempt.exerciseId} exerciseId={attempt.exerciseId} {...(attempt.attemptId ? { attemptId: attempt.attemptId } : {})} /> : null}
      {view.kind === 'practice-new' ? <CreateExercise key={JSON.stringify(view.source)} source={view.source} {...(view.back ? { back: view.back } : {})} /> : null}
      {view.kind === 'future' ? <FuturePage section={view.section} /> : null}
    </Shell>
  );
}
