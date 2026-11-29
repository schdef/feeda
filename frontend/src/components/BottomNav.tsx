import { useEffect, useState } from 'react';
import {
  AlignLeft,
  Bookmark,
  Compass,
  Flame,
  FolderKanban,
  Inbox,
  Keyboard,
  LayoutDashboard,
  Menu,
  Search,
  Settings,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react';
import { useAppStore } from '../stores/appStore';
import clsx from 'clsx';

export function BottomNav() {
  const {
    toggleSidebar,
    filterView,
    setFilterView,
    discoverViewOpen,
    setDiscoverViewOpen,
    setMobileSearchOpen,
    setBoardSwitcherModalOpen,
    setSettingsModalOpen,
    setShortcutsModalOpen,
    feedsHealth,
    feeds,
    stats,
    selectedFeedId,
    selectedFolderId,
    selectedBoardId,
  } = useAppStore();

  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    if (!moreOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setMoreOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [moreOpen]);

  const hasSubSelection = discoverViewOpen || Boolean(selectedFeedId) || Boolean(selectedFolderId) || Boolean(selectedBoardId);
  const isForYouActive = filterView === 'for-you' && !hasSubSelection;
  const isTodayActive = filterView === 'today' && !hasSubSelection;
  const isSavedActive = filterView === 'starred' && !hasSubSelection;

  const unhealthyFeedCount = feedsHealth
    ? feedsHealth.erroring_count + feedsHealth.paused_count
    : feeds.filter((f) => f.error_count > 0 || f.is_paused).length;

  const closeSheetAndRun = (action: () => void) => {
    setMoreOpen(false);
    action();
  };

  return (
    <>
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-30 md:hidden bg-gray-950/95 backdrop-blur-md border-t border-gray-800/80 px-2 py-1.5 flex items-center justify-around h-16"
      >
        {/* 1. Feeds Drawer */}
        <button
          type="button"
          onClick={() => {
            setMoreOpen(false);
            toggleSidebar();
          }}
          aria-label="Open feeds drawer"
          className="flex flex-col items-center justify-center gap-0.5 px-2.5 py-1 text-gray-400 hover:text-gray-100 active:scale-95 transition-all"
        >
          <AlignLeft size={20} />
          <span className="text-[10px] font-medium">Feeds</span>
        </button>

        {/* 2. For You */}
        <button
          type="button"
          onClick={() => {
            setMoreOpen(false);
            setDiscoverViewOpen(false);
            setFilterView('for-you');
          }}
          aria-label="For You"
          className={clsx(
            'relative flex flex-col items-center justify-center gap-0.5 px-2.5 py-1 active:scale-95 transition-all',
            isForYouActive ? 'text-amber-400' : 'text-gray-400 hover:text-gray-100'
          )}
        >
          <Sparkles size={20} className={isForYouActive ? 'fill-amber-400/20' : ''} />
          <span className="text-[10px] font-medium">For You</span>
          {Boolean(stats?.for_you_unread_count && stats.for_you_unread_count > 0) && (
            <span className="absolute top-1 right-2.5 w-2 h-2 rounded-full bg-amber-400 ring-2 ring-gray-950" />
          )}
        </button>

        {/* 3. Today */}
        <button
          type="button"
          onClick={() => {
            setMoreOpen(false);
            setDiscoverViewOpen(false);
            setFilterView('today');
          }}
          aria-label="Today"
          className={clsx(
            'relative flex flex-col items-center justify-center gap-0.5 px-2.5 py-1 active:scale-95 transition-all',
            isTodayActive ? 'text-blue-400' : 'text-gray-400 hover:text-gray-100'
          )}
        >
          <Flame size={20} />
          <span className="text-[10px] font-medium">Today</span>
          {Boolean(stats?.today_unread_count && stats.today_unread_count > 0) && (
            <span className="absolute top-1 right-2.5 w-2 h-2 rounded-full bg-blue-400 ring-2 ring-gray-950" />
          )}
        </button>

        {/* 4. Saved (Read Later) */}
        <button
          type="button"
          onClick={() => {
            setMoreOpen(false);
            setDiscoverViewOpen(false);
            setFilterView(filterView === 'starred' ? 'all' : 'starred');
          }}
          aria-label="Saved articles"
          className={clsx(
            'flex flex-col items-center justify-center gap-0.5 px-2.5 py-1 active:scale-95 transition-all',
            isSavedActive ? 'text-emerald-400' : 'text-gray-400 hover:text-gray-100'
          )}
        >
          <Bookmark size={20} className={isSavedActive ? 'fill-emerald-400/20' : ''} />
          <span className="text-[10px] font-medium">Saved</span>
        </button>

        {/* 5. More */}
        <button
          type="button"
          onClick={() => setMoreOpen((v) => !v)}
          aria-label="More navigation options"
          aria-expanded={moreOpen}
          className={clsx(
            'relative flex flex-col items-center justify-center gap-0.5 px-2.5 py-1 active:scale-95 transition-all',
            moreOpen ? 'text-blue-400' : 'text-gray-400 hover:text-gray-100'
          )}
        >
          <Menu size={20} />
          <span className="text-[10px] font-medium">More</span>
          {unhealthyFeedCount > 0 && (
            <span className="absolute top-1 right-2.5 w-2 h-2 rounded-full bg-amber-400 ring-2 ring-gray-950" />
          )}
        </button>
      </nav>

      {/* Mobile Action Sheet for "More" */}
      {moreOpen && (
        <div
          className="fixed inset-0 z-50 md:hidden bg-black/70 backdrop-blur-xs flex items-end"
          onClick={() => setMoreOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="More actions"
            onClick={(e) => e.stopPropagation()}
            className="w-full bg-gray-900 border-t border-gray-800 rounded-t-2xl p-4 pb-6 space-y-3 shadow-2xl"
          >
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-bold uppercase tracking-wider text-gray-400">
                More Actions
              </span>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Close more menu"
                className="p-1.5 text-gray-400 hover:text-gray-200 rounded-lg hover:bg-gray-800"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() =>
                  closeSheetAndRun(() => {
                    setDiscoverViewOpen(false);
                    if (filterView === 'interests' || filterView === 'trends') {
                      setFilterView('all');
                    }
                    setMobileSearchOpen(true);
                    requestAnimationFrame(() => {
                      document.getElementById('search-input')?.focus();
                    });
                  })
                }
                aria-label="Search Articles"
                className="flex items-center gap-2.5 p-3 rounded-xl bg-gray-950/80 hover:bg-gray-800 border border-gray-800 text-left text-gray-200 text-xs font-medium transition-colors"
              >
                <Search size={16} className="text-blue-400 shrink-0" />
                <span>Search Articles</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  closeSheetAndRun(() => {
                    setDiscoverViewOpen(false);
                    setFilterView('unread');
                  })
                }
                aria-label="Unread articles"
                className="flex items-center gap-2.5 p-3 rounded-xl bg-gray-950/80 hover:bg-gray-800 border border-gray-800 text-left text-gray-200 text-xs font-medium transition-colors"
              >
                <Inbox size={16} className="text-sky-400 shrink-0" />
                <span>Unread</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  closeSheetAndRun(() => {
                    setDiscoverViewOpen(false);
                    setFilterView('interests');
                  })
                }
                aria-label="Interests Board"
                className="flex items-center gap-2.5 p-3 rounded-xl bg-gray-950/80 hover:bg-gray-800 border border-gray-800 text-left text-gray-200 text-xs font-medium transition-colors"
              >
                <LayoutDashboard size={16} className="text-indigo-400 shrink-0" />
                <span>Interests Board</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  closeSheetAndRun(() => {
                    setDiscoverViewOpen(false);
                    setFilterView('trends');
                  })
                }
                aria-label="Trends and Insights"
                className="flex items-center gap-2.5 p-3 rounded-xl bg-gray-950/80 hover:bg-gray-800 border border-gray-800 text-left text-gray-200 text-xs font-medium transition-colors"
              >
                <TrendingUp size={16} className="text-emerald-400 shrink-0" />
                <span>Trends & Insights</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  closeSheetAndRun(() => {
                    setDiscoverViewOpen(true);
                  })
                }
                aria-label="Discover Feeds"
                className="flex items-center gap-2.5 p-3 rounded-xl bg-gray-950/80 hover:bg-gray-800 border border-gray-800 text-left text-gray-200 text-xs font-medium transition-colors"
              >
                <Compass size={16} className="text-teal-400 shrink-0" />
                <span>Discover Feeds</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  closeSheetAndRun(() => {
                    setBoardSwitcherModalOpen(true);
                  })
                }
                aria-label="Boards"
                className="flex items-center gap-2.5 p-3 rounded-xl bg-gray-950/80 hover:bg-gray-800 border border-gray-800 text-left text-gray-200 text-xs font-medium transition-colors"
              >
                <FolderKanban size={16} className="text-purple-400 shrink-0" />
                <span>Boards</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  closeSheetAndRun(() => {
                    setSettingsModalOpen(true, unhealthyFeedCount > 0 ? 'health' : 'general');
                  })
                }
                aria-label="Feed Health and Settings"
                className="flex items-center justify-between gap-2 p-3 rounded-xl bg-gray-950/80 hover:bg-gray-800 border border-gray-800 text-left text-gray-200 text-xs font-medium transition-colors"
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Settings size={16} className="text-amber-400 shrink-0" />
                  <span className="truncate">Feed Health & Settings</span>
                </span>
                {unhealthyFeedCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[10px] font-semibold shrink-0">
                    {unhealthyFeedCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() =>
                  closeSheetAndRun(() => {
                    setShortcutsModalOpen(true);
                  })
                }
                aria-label="Keyboard Shortcuts"
                className="flex items-center gap-2.5 p-3 rounded-xl bg-gray-950/80 hover:bg-gray-800 border border-gray-800 text-left text-gray-200 text-xs font-medium transition-colors"
              >
                <Keyboard size={16} className="text-gray-400 shrink-0" />
                <span>Shortcuts</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
