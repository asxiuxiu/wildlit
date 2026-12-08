import { useEffect, useRef } from 'react';
import { ImportWizard } from './library/ImportWizard';
import { LibraryPage } from './library/LibraryPage';
import { ReslicePage } from './library/ReslicePage';
import { api, getHandshake } from './lib/api';
import { applyTheme, applyTypography } from './lib/theme';
import { useSettings } from './lib/useSettings';
import { Reader } from './reader/Reader';
import { useUi } from './store';
import { Shell } from './workbench/Shell';

export function App() {
  const view = useUi((state) => state.view);
  const setView = useUi((state) => state.setView);
  const setCurrentChapter = useUi((state) => state.setCurrentChapter);
  const { settings } = useSettings();
  const booted = useRef(false);

  useEffect(() => {
    applyTheme(settings.theme);
    applyTypography(settings.typography);
  }, [settings]);

  useEffect(() => {
    if (booted.current) return;
    if (view.kind !== 'library') {
      booted.current = true;
      return;
    }
    booted.current = true;
    const lastBook = window.localStorage.getItem('inkframe:lastBook');
    if (!lastBook) return;
    api
      .listBooks()
      .then((books) => {
        const book = books.find((item) => item.id === lastBook);
        if (!book) return;
        setCurrentChapter(book.readPosition?.chapterOrdinal ?? 1);
        setView({ kind: 'reader', bookId: lastBook });
      })
      .catch(() => undefined);
  }, [view, setCurrentChapter, setView]);

  useEffect(() => {
    if (view.kind === 'reader') {
      window.localStorage.setItem('inkframe:lastBook', view.bookId);
    }
  }, [view]);

  let handshakeError: Error | null = null;
  try {
    getHandshake();
  } catch (error) {
    handshakeError = error as Error;
  }

  if (handshakeError) {
    return (
      <div className="empty" style={{ padding: 48 }}>
        <h2>没有拿到本地服务地址</h2>
        <div>请通过桌面应用启动墨构；浏览器直接打开时无法连接本地服务。</div>
        <div className="mono meta">{handshakeError.message}</div>
      </div>
    );
  }

  return (
    <Shell>
      {view.kind === 'library' ? <LibraryPage /> : null}
      {view.kind === 'import' ? (
        <ImportWizard
          onDone={(bookId) => {
            setCurrentChapter(1);
            setView({ kind: 'reader', bookId });
          }}
          onCancel={() => setView({ kind: 'library' })}
        />
      ) : null}
      {view.kind === 'reader' ? (
        <Reader bookId={view.bookId} initialOrdinal={view.chapterOrdinal} />
      ) : null}
      {view.kind === 'reslice' ? <ReslicePage bookId={view.bookId} /> : null}
    </Shell>
  );
}
