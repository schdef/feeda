import React, { useEffect } from 'react';
import { BookOpen, Maximize2, X } from 'lucide-react';
import { useAppStore } from '../stores/appStore';
import { AddFeedModal } from './AddFeedModal';
import { SelectFolderModal } from './SelectFolderModal';
import { SaveToBoardModal } from './SaveToBoardModal';
import { CreateBoardModal } from './CreateBoardModal';
import { KeyboardShortcutsModal } from './KeyboardShortcutsModal';
import { BoardSwitcherModal } from './BoardSwitcherModal';
import { ManageFeedsModal } from './ManageFeedsModal';
import { BottomNav } from './BottomNav';

interface LayoutProps {
  sidebar: React.ReactNode;
  articleList: React.ReactNode;
  articleReader: React.ReactNode;
}

export function Layout({ sidebar, articleList, articleReader }: LayoutProps) {
  const {
    selectedArticle,
    readerPaneOpen,
    readerExpanded,
    expandReader,
    closeReader,
    addFeedModalOpen,
    selectFolderModalOpen,
    sidebarOpen,
    setSidebarOpen,
  } = useAppStore();

  useEffect(() => {
    const handlePopState = () => {
      const state = useAppStore.getState();
      if (state.readerPaneOpen) {
        state.minimizeReader();
      } else if (state.settingsModalOpen) {
        state.setSettingsModalOpen(false);
      } else if (state.manageFeedsModalOpen) {
        state.setManageFeedsModalOpen(false);
      } else if (state.discoverViewOpen) {
        state.setDiscoverViewOpen(false);
      } else if (state.sidebarOpen) {
        state.setSidebarOpen(false);
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const isReaderVisible = Boolean(selectedArticle && readerPaneOpen);
  const isSplitReader = isReaderVisible && !readerExpanded;

  return (
    <div className="flex h-screen overflow-hidden bg-gray-950 text-gray-200">
      {/* 1. Mobile Backdrop overlay when drawer is open */}
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 bg-black/70 backdrop-blur-xs z-40 md:hidden transition-opacity duration-200"
        />
      )}

      {/* 2. Sidebar / Mobile Slide-in Drawer */}
      <aside
        className={`
          fixed inset-y-0 left-0 z-50 w-72 bg-gray-950 border-r border-gray-800/80 transition-transform duration-200 ease-in-out md:static md:w-64 md:translate-x-0 md:flex md:flex-col md:z-10 shrink-0
          ${sidebarOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full'}
        `}
      >
        {sidebar}
      </aside>

      {/* 3. Main Article List Stream */}
      <main
        className={`
          flex flex-col min-w-0 bg-gray-950 transition-all duration-200
          ${!isReaderVisible
            ? 'flex-1 w-full'
            : isSplitReader
              ? 'hidden lg:flex lg:w-[380px] xl:w-[440px] lg:shrink-0 lg:flex-none lg:border-r lg:border-gray-800/80'
              : 'hidden'
          }
        `}
      >
        {articleList}
      </main>

      {/* 4. Article Reader Panel (Fullscreen overlay on < lg, Split or Expanded on lg+) */}
      <section
        className={`
          bg-gray-950 transition-all duration-200
          ${isReaderVisible
            ? 'fixed inset-0 z-50 lg:static flex flex-1 min-w-0'
            : 'hidden'
          }
        `}
      >
        {articleReader}
      </section>

      {/* 5. Minimized / Resume Reading Bar */}
      {selectedArticle && !readerPaneOpen && (
        <div className="fixed bottom-20 left-3 right-3 md:bottom-5 md:left-auto md:right-6 md:w-96 z-30">
          <div className="bg-gray-900/95 backdrop-blur-md border border-gray-700/80 rounded-xl shadow-2xl px-3 py-2 flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => expandReader()}
              className="flex-1 min-w-0 text-left flex items-center gap-2.5 cursor-pointer"
              title="Resume reading"
            >
              <BookOpen size={18} className="text-blue-400 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="text-[10px] font-medium text-blue-300/90 truncate">
                  Minimized · {selectedArticle.feed_title}
                </div>
                <div className="text-xs font-semibold text-gray-100 truncate">
                  {selectedArticle.title}
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => expandReader()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium shrink-0 transition-colors"
              title="Expand reading mode (p)"
            >
              <Maximize2 size={13} />
              <span>Expand</span>
            </button>
            <button
              type="button"
              onClick={() => closeReader()}
              className="p-1.5 text-gray-400 hover:text-gray-100 hover:bg-gray-800 rounded-lg transition-colors shrink-0"
              aria-label="Close minimized article"
              title="Dismiss"
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      {/* 6. Mobile Bottom Navigation Bar */}
      {!isReaderVisible && <BottomNav />}

      {/* 6. Modals */}
      {addFeedModalOpen && <AddFeedModal />}
      {selectFolderModalOpen && <SelectFolderModal />}
      <SaveToBoardModal />
      <CreateBoardModal />
      <KeyboardShortcutsModal />
      <BoardSwitcherModal />
      <ManageFeedsModal />
    </div>
  );
}
