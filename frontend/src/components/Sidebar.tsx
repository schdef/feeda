import React, { useState, useEffect } from 'react';
import {
  Rss,
  Bookmark,
  Sparkles,
  Flame,
  LayoutDashboard,
  Plus,
  ChevronRight,
  ChevronDown,
  AlignLeft,
  RefreshCw,
  X,
  FolderKanban,
  MoreVertical,
  Pencil,
  Trash2,
  AlertTriangle,
  FolderInput,
  SlidersHorizontal,
  TrendingUp,
  Compass,
  Inbox,
  ArrowUp,
  ArrowDown,
  Keyboard,
  Settings,
  PauseCircle,
} from 'lucide-react';
import { useAppStore } from '../stores/appStore';
import { useConfirmStore } from '../stores/confirmStore';
import type { Board, Feed, Folder } from '../types';
import clsx from 'clsx';

export function formatUnreadCount(count: number): string {
  if (count <= 0) return '';
  if (count >= 1000) return `${Math.floor(count / 1000)}K+`;
  return `${count}`;
}

interface FeedItemRowProps {
  feed: Feed;
  isSelected: boolean;
  isMenuOpen: boolean;
  indented?: boolean;
  onSelect: (feedId: number) => void;
  onRetry: (feedId: number) => void;
  onToggleMenu: (feedId: number, e: React.MouseEvent) => void;
  onChangeFolder: (feed: Feed) => void;
  onRename: (feed: Feed) => void;
  onDelete: (feed: Feed) => void;
}

function FeedItemRow({
  feed,
  isSelected,
  isMenuOpen,
  indented = false,
  onSelect,
  onRetry,
  onToggleMenu,
  onChangeFolder,
  onRename,
  onDelete,
}: FeedItemRowProps) {
  return (
    <div className="relative group/feed">
      <div
        className={clsx(
          'flex items-center gap-2 rounded-md cursor-pointer transition-colors text-xs',
          indented ? 'px-2.5 py-1.5' : 'px-3 py-1.5',
          isSelected
            ? 'bg-gray-800 text-gray-100 font-medium'
            : 'text-gray-400 hover:bg-gray-800/40 hover:text-gray-200'
        )}
        onClick={() => onSelect(feed.id)}
      >
        {feed.favicon_url ? (
          <img
            src={feed.favicon_url}
            alt=""
            className="w-4 h-4 rounded-xs object-contain shrink-0"
            onError={(e) => {
              (e.target as HTMLElement).style.display = 'none';
            }}
          />
        ) : (
          <Rss size={13} className="text-gray-500 shrink-0" />
        )}
        <span className="flex-1 truncate">{feed.title}</span>
        {feed.is_paused && (
          <span title="Feed paused">
            <PauseCircle size={12} className="text-gray-500 shrink-0" />
          </span>
        )}
        {feed.error_count >= 3 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRetry(feed.id);
            }}
            className="p-0.5 text-amber-400 hover:text-amber-300 hover:bg-amber-500/10 rounded transition-colors shrink-0"
            title={
              feed.last_error
                ? `Connection issue: ${feed.last_error} - click to retry`
                : 'Feed connection issue - click to retry'
            }
            aria-label={`Retry feed ${feed.title}`}
          >
            <AlertTriangle size={12} />
          </button>
        )}
        {feed.unread_count > 0 && (
          <span className="text-[11px] text-gray-500 font-medium shrink-0">
            {formatUnreadCount(feed.unread_count)}
          </span>
        )}
        <button
          type="button"
          onClick={(e) => onToggleMenu(feed.id, e)}
          className="opacity-80 md:opacity-0 md:group-hover/feed:opacity-100 p-0.5 text-gray-400 hover:text-gray-100 hover:bg-gray-700/60 rounded transition-opacity shrink-0"
          title="Feed options"
          aria-label={`Options for ${feed.title}`}
        >
          <MoreVertical size={13} />
        </button>
      </div>

      {isMenuOpen && (
        <div
          className="absolute right-2 top-7 z-30 w-44 bg-gray-900 border border-gray-800 rounded-lg shadow-xl py-1 text-xs text-gray-200"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => onChangeFolder(feed)}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-gray-800 text-left text-gray-300 hover:text-gray-100"
          >
            <FolderInput size={13} />
            <span>Change Category...</span>
          </button>
          <button
            type="button"
            onClick={() => onRename(feed)}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-gray-800 text-left text-gray-300 hover:text-gray-100"
          >
            <Pencil size={13} />
            <span>Rename Feed...</span>
          </button>
          <button
            type="button"
            onClick={() => onDelete(feed)}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-red-500/20 text-left text-red-400 hover:text-red-300"
          >
            <Trash2 size={13} />
            <span>Delete Feed...</span>
          </button>
        </div>
      )}
    </div>
  );
}

export function Sidebar() {
  const {
    feeds,
    folders,
    boards,
    selectedBoardId,
    selectBoard,
    setCreateBoardModalOpen,
    updateBoard,
    deleteBoard,
    filterView,
    setFilterView,
    selectedFeedId,
    selectFeed,
    selectedFolderId,
    selectFolder,
    selectedCategory,
    discoverViewOpen,
    setDiscoverViewOpen,
    setAddFeedModalOpen,
    setSelectFolderModalOpen,
    setManageFeedsModalOpen,
    setShortcutsModalOpen,
    setSettingsModalOpen,
    feedsHealth,
    updateFolder,
    deleteFolder,
    updateFeedTitle,
    deleteFeed,
    setSidebarOpen,
    stats,
    refreshAllFeeds,
    refreshFeed,
    refreshFolder,
    isRefreshing,
  } = useAppStore();

  const [expandedFolders, setExpandedFolders] = useState<Record<number, boolean>>({
    1: true,
  });
  const [unreadFeedsOnly, setUnreadFeedsOnly] = useState(false);
  const [menuBoardId, setMenuBoardId] = useState<number | null>(null);
  const [menuFolderId, setMenuFolderId] = useState<number | null>(null);
  const [menuFeedId, setMenuFeedId] = useState<number | null>(null);

  useEffect(() => {
    const handleOutsideClick = () => {
      setMenuBoardId(null);
      setMenuFolderId(null);
      setMenuFeedId(null);
    };
    window.addEventListener('click', handleOutsideClick);
    return () => window.removeEventListener('click', handleOutsideClick);
  }, []);

  const toggleFolder = (id: number, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpandedFolders((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const hasSubSelection =
    discoverViewOpen ||
    Boolean(selectedFeedId) ||
    Boolean(selectedFolderId) ||
    Boolean(selectedBoardId) ||
    Boolean(selectedCategory);

  const totalUnread = stats?.unread_count ?? feeds.reduce((acc, f) => acc + (f.unread_count || 0), 0);

  const unhealthyFeedCount = feedsHealth
    ? feedsHealth.erroring_count + feedsHealth.paused_count
    : feeds.filter((f) => f.error_count > 0 || f.is_paused).length;

  const visibleUncategorizedFeeds = feeds.filter(
    (f) => !f.folder_id && (!unreadFeedsOnly || f.unread_count > 0 || f.id === selectedFeedId)
  );

  const handleRenameFeed = async (feed: Feed) => {
    setMenuFeedId(null);
    const newTitle = await useConfirmStore.getState().requestPrompt({
      title: 'Rename Feed',
      initialValue: feed.title,
      placeholder: 'Enter new feed title',
      confirmLabel: 'Save',
    });
    if (newTitle && newTitle.trim() && newTitle.trim() !== feed.title) {
      await updateFeedTitle(feed.id, newTitle.trim());
    }
  };

  const handleDeleteFeed = async (feed: Feed) => {
    setMenuFeedId(null);
    const confirmed = await useConfirmStore.getState().requestConfirm({
      title: 'Delete Feed',
      message: `Delete feed "${feed.title}" and all its articles? This action cannot be undone.`,
      confirmLabel: 'Delete',
      variant: 'danger',
    });
    if (confirmed) {
      await deleteFeed(feed.id);
    }
  };

  const handleRenameFolder = async (folder: Folder) => {
    setMenuFolderId(null);
    const newName = await useConfirmStore.getState().requestPrompt({
      title: 'Rename Category',
      initialValue: folder.name,
      placeholder: 'Enter new category name',
      confirmLabel: 'Save',
    });
    if (newName && newName.trim() && newName.trim() !== folder.name) {
      await updateFolder(folder.id, newName.trim());
    }
  };

  const handleDeleteFolder = async (folder: Folder) => {
    setMenuFolderId(null);
    const confirmed = await useConfirmStore.getState().requestConfirm({
      title: 'Delete Category',
      message: `Delete category "${folder.name}"? Feeds will be moved to Uncategorized.`,
      confirmLabel: 'Delete',
      variant: 'danger',
    });
    if (confirmed) {
      await deleteFolder(folder.id);
    }
  };

  const handleDeleteBoard = async (board: Board) => {
    setMenuBoardId(null);
    const confirmed = await useConfirmStore.getState().requestConfirm({
      title: 'Delete Board',
      message: `Delete board "${board.name}"? Articles will not be removed from your feeds.`,
      confirmLabel: 'Delete',
      variant: 'danger',
    });
    if (confirmed) {
      await deleteBoard(board.id);
    }
  };

  const handleMoveBoard = async (index: number, direction: -1 | 1, e: React.MouseEvent) => {
    e.stopPropagation();
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= boards.length) return;

    const reordered = [...boards];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIndex, 0, moved);

    const updates = reordered
      .map((b, idx) => ({ board: b, newPos: idx }))
      .filter(({ board, newPos }) => board.position !== newPos || board.id === moved.id || board.id === boards[targetIndex].id);

    await Promise.all(
      updates.map(({ board, newPos }) => updateBoard(board.id, { position: newPos }))
    );
  };

  const handleMoveFolder = async (index: number, direction: -1 | 1, e: React.MouseEvent) => {
    e.stopPropagation();
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= folders.length) return;

    const reordered = [...folders];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIndex, 0, moved);

    const updates = reordered
      .map((f, idx) => ({ folder: f, newPos: idx }))
      .filter(({ folder, newPos }) => folder.position !== newPos || folder.id === moved.id || folder.id === folders[targetIndex].id);

    await Promise.all(
      updates.map(({ folder, newPos }) => updateFolder(folder.id, { position: newPos }))
    );
  };

  const topItemClass = (isActive: boolean) =>
    clsx(
      'flex items-center gap-3.5 px-3.5 py-2 rounded-lg cursor-pointer transition-colors duration-150 text-sm font-medium',
      isActive
        ? 'bg-gray-800/80 text-blue-400'
        : 'text-gray-300 hover:bg-gray-800/50 hover:text-gray-100'
    );

  return (
    <div className="flex flex-col h-full bg-gray-950 text-gray-200 select-none border-r border-gray-800/60">
      {/* Header bar with Feed Health badge, Manage Feeds & Close on mobile */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-gray-800/60">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-2.5 h-2.5 rounded-full bg-blue-500 shrink-0" />
          <span className="font-bold tracking-tight text-gray-100 text-base">Feeda</span>
          {unhealthyFeedCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setSidebarOpen(false);
                setSettingsModalOpen(true, 'health');
              }}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-[10px] font-semibold transition-colors"
              title={`${unhealthyFeedCount} feed${unhealthyFeedCount === 1 ? '' : 's'} need attention — open Feed Health`}
              aria-label={`${unhealthyFeedCount} unhealthy feeds, open feed health`}
            >
              <AlertTriangle size={10} />
              <span>{unhealthyFeedCount}</span>
            </button>
          )}
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setSidebarOpen(false);
              setManageFeedsModalOpen(true);
            }}
            className="text-xs font-semibold text-gray-400 hover:text-gray-200 transition-colors"
          >
            Manage Feeds
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close sidebar"
            className="md:hidden p-1 text-gray-400 hover:text-gray-200"
          >
            <X size={18} />
          </button>
        </div>
      </div>

      {/* Navigation Links */}
      <div className="px-3 pt-3 pb-2 space-y-0.5">
        <div
          className={topItemClass(filterView === 'today' && !hasSubSelection)}
          onClick={() => setFilterView('today')}
        >
          <Flame size={18} className="text-gray-400 shrink-0" />
          <span className="flex-1">Today</span>
          {stats?.today_unread_count ? (
            <span className="text-xs text-gray-500 font-medium">{formatUnreadCount(stats.today_unread_count)}</span>
          ) : null}
        </div>

        <div
          className={topItemClass(filterView === 'unread' && !hasSubSelection)}
          onClick={() => setFilterView('unread')}
        >
          <Inbox size={18} className="text-gray-400 shrink-0" />
          <span className="flex-1">Unread</span>
          {totalUnread > 0 ? (
            <span className="text-xs text-gray-500 font-medium">{formatUnreadCount(totalUnread)}</span>
          ) : null}
        </div>

        <div
          className={topItemClass(filterView === 'starred' && !hasSubSelection)}
          onClick={() => setFilterView('starred')}
        >
          <Bookmark size={18} className="text-gray-400 shrink-0" />
          <span className="flex-1">Read Later</span>
          {stats?.starred_count ? (
            <span className="text-xs text-gray-500 font-medium">{stats.starred_count}</span>
          ) : null}
        </div>

        <div
          className={topItemClass(filterView === 'for-you' && !hasSubSelection)}
          onClick={() => setFilterView('for-you')}
        >
          <Sparkles size={18} className="text-gray-400 shrink-0" />
          <span className="flex-1">For You</span>
          {stats?.for_you_unread_count ? (
            <span className="text-xs text-gray-500 font-medium">{formatUnreadCount(stats.for_you_unread_count)}</span>
          ) : null}
        </div>

        <div
          className={topItemClass(filterView === 'interests' && !hasSubSelection)}
          onClick={() => setFilterView('interests')}
        >
          <LayoutDashboard size={18} className="text-gray-400 shrink-0" />
          <span className="flex-1">Interests</span>
        </div>

        <div
          className={topItemClass(filterView === 'trends' && !hasSubSelection)}
          onClick={() => setFilterView('trends')}
        >
          <TrendingUp size={18} className="text-gray-400 shrink-0" />
          <span className="flex-1">Trends & Insights</span>
        </div>

        <div
          className={topItemClass(discoverViewOpen)}
          onClick={() => {
            setDiscoverViewOpen(true);
            setSidebarOpen(false);
          }}
        >
          <Compass size={18} className="text-gray-400 shrink-0" />
          <span className="flex-1">Discover</span>
        </div>
      </div>

      <div className="h-px bg-gray-800/50 mx-4 my-1.5" />

      {/* Content Section (Boards & Feeds) */}
      <div className="flex-1 overflow-y-auto px-3 pb-4">
        {/* BOARDS Section */}
        <div className="mb-2">
          <div className="px-3 py-1.5 flex items-center justify-between">
            <h2 className="text-[11px] font-bold text-gray-500 uppercase tracking-wider flex items-center gap-1.5">
              <FolderKanban size={13} className="text-gray-500" />
              <span>Boards</span>
            </h2>
            <button
              type="button"
              onClick={() => setCreateBoardModalOpen(true)}
              className="p-1 text-gray-500 hover:text-gray-300 rounded transition-colors"
              title="Create new board"
              aria-label="Create new board"
            >
              <Plus size={14} />
            </button>
          </div>

          <div className="space-y-0.5 mt-0.5">
            {boards.map((board, index) => {
              const isSelected = selectedBoardId === board.id;
              return (
                <div key={board.id} className="relative group">
                  <div
                    className={clsx(
                      'flex items-center gap-2 px-3 py-2 rounded-lg cursor-pointer transition-colors text-sm',
                      isSelected
                        ? 'bg-gray-800/80 text-blue-400 font-medium'
                        : 'text-gray-300 hover:bg-gray-800/50 hover:text-gray-100'
                    )}
                    onClick={() => selectBoard(board.id)}
                  >
                    <FolderKanban
                      size={15}
                      className={isSelected ? 'text-blue-400 shrink-0' : 'text-gray-400 shrink-0'}
                    />
                    <span className="flex-1 truncate">{board.name}</span>
                    {board.article_count > 0 && (
                      <span className="text-xs text-gray-500 font-medium shrink-0">
                        {board.article_count}
                      </span>
                    )}
                    {boards.length > 1 && (
                      <div className="flex items-center opacity-80 md:opacity-0 md:group-hover:opacity-100 transition-opacity shrink-0">
                        <button
                          type="button"
                          disabled={index === 0}
                          onClick={(e) => handleMoveBoard(index, -1, e)}
                          className="p-0.5 text-gray-500 hover:text-gray-200 disabled:opacity-30 rounded"
                          title="Move board up"
                          aria-label={`Move ${board.name} up`}
                        >
                          <ArrowUp size={12} />
                        </button>
                        <button
                          type="button"
                          disabled={index === boards.length - 1}
                          onClick={(e) => handleMoveBoard(index, 1, e)}
                          className="p-0.5 text-gray-500 hover:text-gray-200 disabled:opacity-30 rounded"
                          title="Move board down"
                          aria-label={`Move ${board.name} down`}
                        >
                          <ArrowDown size={12} />
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMenuBoardId(menuBoardId === board.id ? null : board.id);
                      }}
                      className="opacity-80 md:opacity-0 md:group-hover:opacity-100 p-0.5 text-gray-500 hover:text-gray-300 rounded transition-opacity shrink-0"
                      title="Board options"
                      aria-label={`Options for board ${board.name}`}
                    >
                      <MoreVertical size={14} />
                    </button>
                  </div>

                  {menuBoardId === board.id && (
                    <div
                      className="absolute right-2 top-8 z-30 w-36 bg-gray-900 border border-gray-800 rounded-lg shadow-xl py-1 text-xs text-gray-200"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setMenuBoardId(null);
                          setCreateBoardModalOpen(true, board);
                        }}
                        className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-gray-800 text-left text-gray-300 hover:text-gray-100"
                      >
                        <Pencil size={13} />
                        <span>Edit / Rename</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteBoard(board)}
                        className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-red-500/20 text-left text-red-400 hover:text-red-300"
                      >
                        <Trash2 size={13} />
                        <span>Delete Board</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            {boards.length === 0 && (
              <div
                onClick={() => setCreateBoardModalOpen(true)}
                className="px-3 py-1.5 text-xs text-gray-500 hover:text-gray-400 cursor-pointer italic"
              >
                + Create your first board...
              </div>
            )}
          </div>
        </div>

        <div className="h-px bg-gray-800/50 mx-2 mb-2" />

        {/* FEEDS Section */}
        <div>
          <div className="px-3 py-1.5 flex items-center justify-between gap-1">
            <h2 className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Feeds</h2>
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-pressed={unreadFeedsOnly}
                onClick={() => setUnreadFeedsOnly((v) => !v)}
                className={clsx(
                  'px-1.5 py-0.5 rounded text-[10px] font-semibold border transition-colors',
                  unreadFeedsOnly
                    ? 'bg-blue-500/15 text-blue-300 border-blue-500/40'
                    : 'bg-gray-900 text-gray-400 border-gray-800 hover:text-gray-200'
                )}
                title="Show only feeds with unread articles"
              >
                Unread only
              </button>
              <button
                type="button"
                onClick={() => {
                  setSidebarOpen(false);
                  setManageFeedsModalOpen(true);
                }}
                className="p-1 text-gray-500 hover:text-gray-300 rounded transition-colors"
                title="Manage Feeds & Categories"
                aria-label="Manage Feeds and Categories"
              >
                <SlidersHorizontal size={13} />
              </button>
              <button
                type="button"
                onClick={() => setAddFeedModalOpen(true)}
                className="p-1 text-gray-500 hover:text-gray-300 rounded transition-colors"
                title="Add Feed"
                aria-label="Add Feed"
              >
                <Plus size={14} />
              </button>
              <button
                type="button"
                onClick={refreshAllFeeds}
                disabled={isRefreshing}
                className="p-1 text-gray-500 hover:text-gray-300 rounded transition-colors"
                title="Refresh all feeds"
                aria-label="Refresh all feeds"
              >
                <RefreshCw size={13} className={isRefreshing ? 'animate-spin text-blue-400' : ''} />
              </button>
            </div>
          </div>

          {/* "All" item */}
          <div
            className={clsx(
              'flex items-center gap-3 px-3 py-2 rounded-lg cursor-pointer transition-colors text-sm font-medium mb-1',
              filterView === 'all' && !hasSubSelection
                ? 'bg-gray-800/80 text-gray-100'
                : 'text-gray-300 hover:bg-gray-800/50 hover:text-gray-100'
            )}
            onClick={() => setFilterView('all')}
          >
            <AlignLeft size={18} className="text-gray-400" />
            <span className="flex-1">All</span>
            {totalUnread > 0 && (
              <span className="text-xs text-gray-500 font-medium">
                {formatUnreadCount(totalUnread)}
              </span>
            )}
          </div>

          {/* Folders List */}
          <div className="space-y-0.5 mt-1">
            {folders.map((folder, index) => {
              const isExpanded = !!expandedFolders[folder.id];
              const allFolderFeeds = feeds.filter((f) => f.folder_id === folder.id);
              const folderFeeds = unreadFeedsOnly
                ? allFolderFeeds.filter((f) => f.unread_count > 0 || f.id === selectedFeedId)
                : allFolderFeeds;
              const isSelected = selectedFolderId === folder.id;

              if (unreadFeedsOnly && folderFeeds.length === 0 && !isSelected) {
                return null;
              }

              return (
                <div key={folder.id} className="relative group">
                  <div
                    className={clsx(
                      'flex items-center gap-2 px-3 py-2 rounded-lg cursor-pointer transition-colors text-sm',
                      isSelected
                        ? 'bg-gray-800/80 text-gray-100 font-medium'
                        : 'text-gray-300 hover:bg-gray-800/50 hover:text-gray-100'
                    )}
                    onClick={() => selectFolder(folder.id)}
                  >
                    <button
                      type="button"
                      onClick={(e) => toggleFolder(folder.id, e)}
                      className="p-0.5 text-gray-500 hover:text-gray-300"
                      aria-label={isExpanded ? `Collapse ${folder.name}` : `Expand ${folder.name}`}
                    >
                      {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    </button>
                    <span className="flex-1 truncate">{folder.name}</span>
                    {folder.unread_count > 0 && (
                      <span className="text-xs text-gray-500 font-medium">
                        {formatUnreadCount(folder.unread_count)}
                      </span>
                    )}
                    {folders.length > 1 && (
                      <div className="flex items-center opacity-80 md:opacity-0 md:group-hover:opacity-100 transition-opacity shrink-0">
                        <button
                          type="button"
                          disabled={index === 0}
                          onClick={(e) => handleMoveFolder(index, -1, e)}
                          className="p-0.5 text-gray-500 hover:text-gray-200 disabled:opacity-30 rounded"
                          title="Move category up"
                          aria-label={`Move ${folder.name} up`}
                        >
                          <ArrowUp size={12} />
                        </button>
                        <button
                          type="button"
                          disabled={index === folders.length - 1}
                          onClick={(e) => handleMoveFolder(index, 1, e)}
                          className="p-0.5 text-gray-500 hover:text-gray-200 disabled:opacity-30 rounded"
                          title="Move category down"
                          aria-label={`Move ${folder.name} down`}
                        >
                          <ArrowDown size={12} />
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        refreshFolder(folder.id);
                      }}
                      className="opacity-80 md:opacity-0 md:group-hover:opacity-100 p-0.5 text-gray-500 hover:text-gray-300 rounded transition-opacity shrink-0"
                      title="Refresh category feeds"
                      aria-label={`Refresh ${folder.name}`}
                    >
                      <RefreshCw size={13} className={isRefreshing ? 'animate-spin text-blue-400' : ''} />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMenuFolderId(menuFolderId === folder.id ? null : folder.id);
                        setMenuFeedId(null);
                        setMenuBoardId(null);
                      }}
                      className="opacity-80 md:opacity-0 md:group-hover:opacity-100 p-0.5 text-gray-500 hover:text-gray-300 rounded transition-opacity shrink-0"
                      title="Category options"
                      aria-label={`Options for category ${folder.name}`}
                    >
                      <MoreVertical size={14} />
                    </button>
                  </div>

                  {menuFolderId === folder.id && (
                    <div
                      className="absolute right-2 top-8 z-30 w-40 bg-gray-900 border border-gray-800 rounded-lg shadow-xl py-1 text-xs text-gray-200"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={async () => {
                          setMenuFolderId(null);
                          await refreshFolder(folder.id);
                        }}
                        className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-gray-800 text-left text-gray-300 hover:text-gray-100"
                      >
                        <RefreshCw size={13} className={isRefreshing ? 'animate-spin text-blue-400' : ''} />
                        <span>Refresh Category</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRenameFolder(folder)}
                        className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-gray-800 text-left text-gray-300 hover:text-gray-100"
                      >
                        <Pencil size={13} />
                        <span>Rename Category</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteFolder(folder)}
                        className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-red-500/20 text-left text-red-400 hover:text-red-300"
                      >
                        <Trash2 size={13} />
                        <span>Delete Category</span>
                      </button>
                    </div>
                  )}

                  {/* Indented feeds list under folder */}
                  {isExpanded && (
                    <div className="ml-5 space-y-0.5 pl-2 border-l border-gray-800/60 my-0.5">
                      {folderFeeds.map((feed) => (
                        <FeedItemRow
                          key={feed.id}
                          feed={feed}
                          indented
                          isSelected={selectedFeedId === feed.id}
                          isMenuOpen={menuFeedId === feed.id}
                          onSelect={selectFeed}
                          onRetry={refreshFeed}
                          onToggleMenu={(id, e) => {
                            e.stopPropagation();
                            setMenuFeedId(menuFeedId === id ? null : id);
                            setMenuFolderId(null);
                            setMenuBoardId(null);
                          }}
                          onChangeFolder={(f) => {
                            setMenuFeedId(null);
                            setSelectFolderModalOpen(true, f);
                          }}
                          onRename={handleRenameFeed}
                          onDelete={handleDeleteFeed}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Uncategorized Feeds */}
          {visibleUncategorizedFeeds.length > 0 && (
            <div className="mt-3 pt-2 border-t border-gray-800/50 space-y-0.5">
              {visibleUncategorizedFeeds.map((feed) => (
                <FeedItemRow
                  key={feed.id}
                  feed={feed}
                  isSelected={selectedFeedId === feed.id}
                  isMenuOpen={menuFeedId === feed.id}
                  onSelect={selectFeed}
                  onRetry={refreshFeed}
                  onToggleMenu={(id, e) => {
                    e.stopPropagation();
                    setMenuFeedId(menuFeedId === id ? null : id);
                    setMenuFolderId(null);
                    setMenuBoardId(null);
                  }}
                  onChangeFolder={(f) => {
                    setMenuFeedId(null);
                    setSelectFolderModalOpen(true, f);
                  }}
                  onRename={handleRenameFeed}
                  onDelete={handleDeleteFeed}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Footer: Add Content + Shortcuts + Settings & Health */}
      <div className="p-3 border-t border-gray-800/60 space-y-2">
        <button
          type="button"
          onClick={() => setAddFeedModalOpen(true)}
          className="w-full flex items-center justify-center gap-2 bg-gray-900 hover:bg-gray-800 text-gray-300 py-2 px-3 rounded-lg border border-gray-800 transition-colors text-sm font-medium"
        >
          <Plus size={16} />
          <span>Add Content / Import</span>
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSidebarOpen(false);
              setShortcutsModalOpen(true);
            }}
            className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-gray-900/70 hover:bg-gray-800 text-gray-400 hover:text-gray-200 border border-gray-800/80 text-xs font-medium transition-colors"
            title="Keyboard shortcuts (?)"
            aria-label="Keyboard shortcuts"
          >
            <Keyboard size={14} />
            <span>?</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSidebarOpen(false);
              setSettingsModalOpen(true, 'general');
            }}
            className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-gray-900/70 hover:bg-gray-800 text-gray-400 hover:text-gray-200 border border-gray-800/80 text-xs font-medium transition-colors"
            title="Settings & Feed Health"
          >
            <Settings size={14} />
            <span>Settings & Health</span>
            {unhealthyFeedCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[10px] font-semibold">
                {unhealthyFeedCount}
              </span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
