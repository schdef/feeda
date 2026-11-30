import { useState, useRef, useMemo, useEffect, useCallback } from 'react';
import {
  Check,
  RefreshCw,
  MoreVertical,
  Sparkles,
  Moon,
  Eye,
  EyeOff,
  FolderKanban,
  CheckCircle2,
  CheckCheck,
  FolderInput,
  ArrowUpDown,
  Pencil,
  Trash2,
  LayoutGrid,
  List,
  PanelRightOpen,
  PanelRightClose,
  Search,
  X,
  Clock,
  Calendar,
} from 'lucide-react';
import { isToday, isYesterday, format } from 'date-fns';
import { useAppStore } from '../stores/appStore';
import { useConfirmStore } from '../stores/confirmStore';
import { ArticleCard } from './ArticleCard';
import { SearchBar } from './SearchBar';
import { formatUnreadCount } from './Sidebar';
import { useInfiniteScroll } from '../hooks/useInfiniteScroll';
import { useScrollMarkAsRead } from '../hooks/useScrollMarkAsRead';
import type { Article } from '../types';
import { normalizeUrl } from '../utils/url';
import clsx from 'clsx';

const EMPTY_ID_SET = new Set<number>();

export function ArticleList() {
  const {
    articles,
    isLoading,
    hasMore,
    loadMoreArticles,
    viewMode,
    setViewMode,
    sortMode,
    setSortMode,
    boardSort,
    setBoardSort,
    markAllAsRead,
    filterView,
    likelihoodFilter,
    setLikelihoodFilter,
    selectedFeedId,
    selectedFolderId,
    selectedCategory,
    setSelectedCategory,
    boards,
    selectedBoardId,
    feeds,
    folders,
    stats,
    settings,
    setSelectFolderModalOpen,
    updateFolder,
    deleteFolder,
    updateFeedTitle,
    deleteFeed,
    toggleSidebar,
    refreshFeed,
    refreshFolder,
    refreshAllFeeds,
    isRefreshing,
    markArticleRead,
    selectedArticle,
    readerPaneOpen,
    readerExpanded,
    minimizeReader,
    expandReader,
    isOffline,
    showRead,
    toggleShowRead,
    searchQuery,
    setSearchQuery,
    searchTotal,
    searchHasMore,
    searchUnreadOnly,
    setSearchUnreadOnly,
    mobileSearchOpen,
    setMobileSearchOpen,
  } = useAppStore();

  const [menuOpen, setMenuOpen] = useState(false);
  const [markReadMenuOpen, setMarkReadMenuOpen] = useState(false);
  const [sessionResetNonce, setSessionResetNonce] = useState(0);
  const [scrollMarkedState, setScrollMarkedState] = useState<{
    key: string;
    ids: Set<number>;
  }>({ key: '', ids: EMPTY_ID_SET });

  const containerRef = useRef<HTMLDivElement>(null);
  const markReadMenuRef = useRef<HTMLDivElement>(null);
  const optionsMenuRef = useRef<HTMLDivElement>(null);

  const trimmedSearch = searchQuery.trim();
  const isSearchActive = trimmedSearch.length > 0;
  const effectiveHasMore = isSearchActive ? searchHasMore : hasMore;

  const loadMoreRef = useInfiniteScroll(loadMoreArticles, effectiveHasMore, isLoading);

  const viewSessionKey = `${filterView}|${selectedFeedId ?? ''}|${selectedFolderId ?? ''}|${selectedBoardId ?? ''}|${selectedCategory ?? ''}|${likelihoodFilter}|${sortMode}|${boardSort}|${showRead}|${trimmedSearch}|${sessionResetNonce}`;

  const activeScrollMarkedIds =
    scrollMarkedState.key === viewSessionKey ? scrollMarkedState.ids : EMPTY_ID_SET;

  const handleScrollMarkRead = useCallback(
    (articleId: number) => {
      setScrollMarkedState((prev) => {
        const nextSet = prev.key === viewSessionKey ? new Set(prev.ids) : new Set<number>();
        if (nextSet.has(articleId)) return prev;
        nextSet.add(articleId);
        return { key: viewSessionKey, ids: nextSet };
      });
      markArticleRead(articleId);
    },
    [viewSessionKey, markArticleRead]
  );

  const scrollMarkEnabled =
    filterView !== 'starred' &&
    selectedBoardId === null &&
    !showRead &&
    !isSearchActive &&
    settings?.scroll_mark_read !== false;

  useScrollMarkAsRead({
    containerRef,
    onMarkRead: handleScrollMarkRead,
    enabled: scrollMarkEnabled,
    filterView,
    selectedBoardId,
    showRead,
    scrollMarkRead: settings?.scroll_mark_read,
    resetKey: viewSessionKey,
  });

  // Close header dropdown menus on outside mousedown or Escape
  useEffect(() => {
    if (!markReadMenuOpen && !menuOpen) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        markReadMenuRef.current?.contains(target) ||
        optionsMenuRef.current?.contains(target)
      ) {
        return;
      }
      setMarkReadMenuOpen(false);
      setMenuOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMarkReadMenuOpen(false);
        setMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [markReadMenuOpen, menuOpen]);

  // Focus mobile search input when drawer opens on mobile
  useEffect(() => {
    if (!mobileSearchOpen) return;
    const raf = requestAnimationFrame(() => {
      const el = document.getElementById('mobile-search-input') as HTMLInputElement | null;
      if (el && (el.offsetWidth > 0 || el.offsetHeight > 0)) {
        el.focus();
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [mobileSearchOpen]);

  let title = 'All';
  if (filterView === 'today') title = 'Today';
  if (filterView === 'unread') title = 'Unread';
  if (filterView === 'starred') title = 'Read Later';
  if (filterView === 'for-you') title = 'For You';
  const selectedFeed = selectedFeedId ? feeds.find((f) => f.id === selectedFeedId) : null;
  const selectedFolder = selectedFolderId ? folders.find((f) => f.id === selectedFolderId) : null;
  const feedFolder = selectedFeed?.folder_id
    ? folders.find((fol) => fol.id === selectedFeed.folder_id)
    : null;
  if (selectedFeed) {
    title = selectedFeed.title || 'Feed';
  }
  if (selectedFolder) {
    title = selectedFolder.name || 'Folder';
  }
  const currentBoard = selectedBoardId ? boards.find((b) => b.id === selectedBoardId) : null;
  if (currentBoard) {
    title = currentBoard.name;
  }

  const activeCategoryLabel = useMemo(() => {
    if (!selectedCategory) return null;
    const matched = articles.find(
      (a) => a.category_slug === selectedCategory && a.category
    );
    if (matched?.category) {
      return matched.category_emoji
        ? `${matched.category_emoji} ${matched.category}`
        : matched.category;
    }
    return selectedCategory
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, (ch) => ch.toUpperCase());
  }, [selectedCategory, articles]);

  const getScopeLabel = (): string => {
    if (isSearchActive) return `search results for "${trimmedSearch}"`;
    if (selectedFeed) return `feed "${selectedFeed.title}"`;
    if (selectedFolder) return `category "${selectedFolder.name}"`;
    if (activeCategoryLabel) return `topic "${activeCategoryLabel}"`;
    if (filterView === 'today') return 'Today';
    if (filterView === 'for-you') return 'For You';
    if (filterView === 'unread') return 'Unread';
    return 'All';
  };

  const confirmAndMarkAllRead = async (olderThan: '1d' | '1w' | 'all') => {
    const scopeLabel = getScopeLabel();
    const ageLabel =
      olderThan === '1d'
        ? 'unread articles older than 1 day'
        : olderThan === '1w'
          ? 'unread articles older than 1 week'
          : 'all unread articles';

    const confirmed = await useConfirmStore.getState().requestConfirm({
      title: 'Mark Articles as Read',
      message: `Mark ${ageLabel} in ${scopeLabel} as read?`,
      confirmLabel: 'Mark as Read',
    });
    if (confirmed) {
      setSessionResetNonce((n) => n + 1);
      await markAllAsRead(olderThan);
    }
  };

  const visibleArticles = useMemo(() => {
    const shouldFilterUnreadOnly =
      !showRead && filterView !== 'starred' && !selectedBoardId && !isSearchActive;

    const raw = shouldFilterUnreadOnly
      ? articles.filter(
          (a) => !a.is_read || a.id === selectedArticle?.id || activeScrollMarkedIds.has(a.id)
        )
      : articles;

    const seenIds = new Set<number>();
    const seenUrls = new Set<string>();
    const seenTitles = new Set<string>();
    const deduped: Article[] = [];

    const normalizeTitle = (t: string) =>
      t
        .toLowerCase()
        .replace(/<[^>]+>/g, '')
        .replace(/\s+[-–—|»/•]\s+.*$/, '')
        .replace(/[^a-z0-9]/g, '')
        .trim();

    for (const a of raw) {
      if (a.id && seenIds.has(a.id)) continue;
      const nUrl = normalizeUrl(a.url);
      if (nUrl && seenUrls.has(nUrl)) continue;
      const nTitle = normalizeTitle(a.title || '');
      if (
        filterView !== 'starred' &&
        !isSearchActive &&
        nTitle &&
        nTitle.length > 10 &&
        seenTitles.has(nTitle)
      ) {
        continue;
      }

      if (a.id) seenIds.add(a.id);
      if (nUrl) seenUrls.add(nUrl);
      if (nTitle && nTitle.length > 10) seenTitles.add(nTitle);
      deduped.push(a);
    }
    return deduped;
  }, [
    articles,
    showRead,
    selectedArticle,
    filterView,
    selectedBoardId,
    isSearchActive,
    activeScrollMarkedIds,
  ]);

  // Calculate unread badge count accurately based on active view and likelihood filter
  let currentUnread: number | undefined;
  if (selectedFolderId) {
    currentUnread = folders.find((f) => f.id === selectedFolderId)?.unread_count;
  } else if (selectedFeedId) {
    currentUnread = feeds.find((f) => f.id === selectedFeedId)?.unread_count;
  } else if (filterView === 'today') {
    currentUnread = stats?.today_unread_count;
  } else if (filterView === 'for-you') {
    currentUnread = stats?.for_you_unread_count;
  } else if (filterView === 'all' || filterView === 'unread') {
    currentUnread = stats?.unread_count;
  } else if (filterView === 'starred') {
    currentUnread = stats?.starred_count;
  } else {
    currentUnread = stats?.unread_count;
  }

  let badgeText = '';
  if (isSearchActive) {
    badgeText = `${searchTotal}`;
  } else if (selectedBoardId) {
    badgeText = `${visibleArticles.length}`;
  } else if (showRead) {
    badgeText = visibleArticles.length > 0 ? `${visibleArticles.length}` : '';
  } else if (filterView === 'starred') {
    const starredCount = stats?.starred_count ?? visibleArticles.length;
    badgeText = formatUnreadCount(starredCount);
  } else {
    const unreadVisibleCount = visibleArticles.filter((a) => !a.is_read).length;
    if (filterView === 'for-you' || likelihoodFilter === 'all') {
      const unreadCount = currentUnread ?? unreadVisibleCount;
      badgeText = formatUnreadCount(unreadCount);
    } else {
      if (currentUnread !== undefined && currentUnread !== unreadVisibleCount) {
        const totalStr = formatUnreadCount(currentUnread) || `${currentUnread}`;
        badgeText = `${unreadVisibleCount} / ${totalStr}`;
      } else {
        badgeText = formatUnreadCount(unreadVisibleCount);
      }
    }
  }

  const groupedArticles = useMemo(() => {
    if (visibleArticles.length === 0) return [];

    if (isSearchActive) {
      return [{ dateHeader: `Search Results`, items: visibleArticles }];
    }

    if (selectedBoardId) {
      if (boardSort === 'date_added') {
        const groups: { dateHeader: string; items: typeof articles }[] = [];
        let currentHeader = '';
        for (const article of visibleArticles) {
          let header = 'Recently Added';
          if (article.board_added_at) {
            const date = new Date(article.board_added_at);
            if (!isNaN(date.getTime())) {
              if (isToday(date)) header = 'Added Today';
              else if (isYesterday(date)) header = 'Added Yesterday';
              else header = `Added ${format(date, 'MMM d, yyyy')}`;
            }
          }
          if (header !== currentHeader) {
            groups.push({ dateHeader: header, items: [article] });
            currentHeader = header;
          } else {
            groups[groups.length - 1].items.push(article);
          }
        }
        return groups;
      }

      const sortedByPublished = [...visibleArticles].sort((a, b) => {
        const dateA = a.published_at ? new Date(a.published_at).getTime() : 0;
        const dateB = b.published_at ? new Date(b.published_at).getTime() : 0;
        return dateB - dateA;
      });
      const groups: { dateHeader: string; items: typeof articles }[] = [];
      let currentHeader = '';
      for (const article of sortedByPublished) {
        let header = 'Older';
        if (article.published_at) {
          const date = new Date(article.published_at);
          if (isToday(date)) header = 'Today';
          else if (isYesterday(date)) header = 'Yesterday';
          else header = format(date, 'MMM d, yyyy');
        }
        if (header !== currentHeader) {
          groups.push({ dateHeader: header, items: [article] });
          currentHeader = header;
        } else {
          groups[groups.length - 1].items.push(article);
        }
      }
      return groups;
    }

    if (sortMode === 'date') {
      const sortedByDate = [...visibleArticles].sort((a, b) => {
        const dateA = a.published_at ? new Date(a.published_at).getTime() : 0;
        const dateB = b.published_at ? new Date(b.published_at).getTime() : 0;
        return dateB - dateA;
      });

      const groups: { dateHeader: string; items: typeof articles }[] = [];
      let currentHeader = '';

      for (const article of sortedByDate) {
        let header = 'Older';
        if (article.published_at) {
          const date = new Date(article.published_at);
          if (isToday(date)) {
            header = 'Today';
          } else if (isYesterday(date)) {
            header = 'Yesterday';
          } else {
            header = format(date, 'MMM d, yyyy');
          }
        }

        if (header !== currentHeader) {
          groups.push({ dateHeader: header, items: [article] });
          currentHeader = header;
        } else {
          groups[groups.length - 1].items.push(article);
        }
      }
      return groups;
    }

    if (likelihoodFilter === 'likely') {
      const getArticleTier = (article: Article): 'high' | 'medium' | 'low' => {
        if (article.likelihood_tier === 'high') return 'high';
        if (article.likelihood_tier === 'medium') return 'medium';
        if (article.likelihood_tier === 'low') return 'low';
        return 'low';
      };

      const sortedArticles = [...visibleArticles].sort((a, b) => {
        const tierWeight = { high: 3, medium: 2, low: 1 };
        const tierA = tierWeight[getArticleTier(a)];
        const tierB = tierWeight[getArticleTier(b)];
        if (tierA !== tierB) return tierB - tierA;
        if ((b.interest_score || 0) !== (a.interest_score || 0)) {
          return (b.interest_score || 0) - (a.interest_score || 0);
        }
        const dateA = a.published_at ? new Date(a.published_at).getTime() : 0;
        const dateB = b.published_at ? new Date(b.published_at).getTime() : 0;
        return dateB - dateA;
      });

      const highItems = sortedArticles.filter((a) => getArticleTier(a) === 'high');
      const mediumItems = sortedArticles.filter((a) => getArticleTier(a) === 'medium');
      const lowItems = sortedArticles.filter((a) => getArticleTier(a) === 'low');

      if (highItems.length === 0 && mediumItems.length === 0) {
        return [{ dateHeader: '✨ Likely Interesting', items: sortedArticles }];
      }

      const groups: { dateHeader: string; items: typeof articles }[] = [];
      if (highItems.length > 0) {
        groups.push({ dateHeader: '🌟 Top Recommendations', items: highItems });
      }
      if (mediumItems.length > 0) {
        groups.push({ dateHeader: '✨ Likely Interesting', items: mediumItems });
      }
      if (lowItems.length > 0) {
        groups.push({ dateHeader: '💡 Suggested Stories', items: lowItems });
      }
      return groups;
    }

    if (likelihoodFilter === 'not_likely') {
      return [{ dateHeader: '💤 Lower Priority Stories', items: visibleArticles }];
    }

    // Default 'all': group by date
    const groups: { dateHeader: string; items: typeof articles }[] = [];
    let currentHeader = '';

    for (const article of visibleArticles) {
      let header = 'Older';
      if (article.published_at) {
        const date = new Date(article.published_at);
        if (isToday(date)) {
          header = 'Today';
        } else if (isYesterday(date)) {
          header = 'Yesterday';
        } else {
          header = format(date, 'MMM d, yyyy');
        }
      }

      if (header !== currentHeader) {
        groups.push({ dateHeader: header, items: [article] });
        currentHeader = header;
      } else {
        groups[groups.length - 1].items.push(article);
      }
    }
    return groups;
  }, [visibleArticles, likelihoodFilter, sortMode, selectedBoardId, boardSort, isSearchActive]);

  const showCaughtUpMarkAll =
    filterView !== 'starred' && selectedBoardId === null && !showRead;
  const isSplitReaderActive = Boolean(selectedArticle && readerPaneOpen && !readerExpanded);

  return (
    <div className="flex flex-col h-full bg-gray-950 text-gray-200">
      {/* Top App Bar */}
      <header className="px-4 py-3 border-b border-gray-900 bg-gray-950/90 backdrop-blur-md sticky top-0 z-20 shrink-0">
        <div
          className={clsx(
            'w-full flex items-center justify-between gap-2',
            !isSplitReaderActive && 'max-w-3xl mx-auto'
          )}
        >
          {/* Left: Unread badge pill button that opens drawer on mobile */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={toggleSidebar}
              className="flex items-center justify-center min-w-[32px] h-7 px-2.5 rounded-full border border-gray-800 text-xs font-semibold text-gray-400 hover:text-gray-200 hover:border-gray-700 active:scale-95 transition-all whitespace-nowrap"
              title="Open Feeds Drawer"
            >
              {badgeText || 'Feeds'}
            </button>
          </div>

          {/* Center: Title & Offline Indicator */}
          <div className="flex flex-col items-center justify-center min-w-0 flex-1">
            <div className="flex items-center justify-center gap-1.5 max-w-full">
              <h1 className="font-bold text-gray-100 text-base truncate text-center">
                {title}
              </h1>
              {isOffline && (
                <span className="text-[10px] bg-amber-500/10 text-amber-400 border border-amber-500/30 px-1.5 py-0.5 rounded font-medium shrink-0">
                  Offline
                </span>
              )}
            </div>
            {selectedFeed && (
              <button
                type="button"
                onClick={() => setSelectFolderModalOpen(true, selectedFeed)}
                className="inline-flex items-center gap-1 mt-0.5 px-2 py-0.5 rounded text-[11px] font-medium bg-gray-800/80 hover:bg-gray-800 text-gray-300 hover:text-gray-100 border border-gray-700/60 transition-colors cursor-pointer group"
                title="Change feed grouping / folder"
              >
                <FolderInput
                  size={11}
                  className="text-gray-400 group-hover:text-emerald-400 transition-colors shrink-0"
                />
                <span className="truncate max-w-[140px]">
                  {feedFolder ? feedFolder.name : 'No Folder (Uncategorized)'}
                </span>
              </button>
            )}
          </div>

          {/* Right: Search (mobile), Sort, View, Refresh, Mark Read, Options */}
          <div className="flex items-center gap-0.5 sm:gap-1 text-gray-400 relative shrink-0">
            <button
              type="button"
              onClick={() => setMobileSearchOpen(!mobileSearchOpen)}
              className={clsx(
                'md:hidden p-1.5 rounded-md transition-colors',
                mobileSearchOpen || isSearchActive
                  ? 'text-blue-400 bg-blue-500/10'
                  : 'text-gray-400 hover:text-gray-100 hover:bg-gray-800/60'
              )}
              title="Search articles"
              aria-label="Search articles"
            >
              <Search size={18} />
            </button>

            {!selectedBoardId && !isSearchActive && (
              <button
                onClick={() => setSortMode(sortMode === 'date' ? 'score' : 'date')}
                className={clsx(
                  'p-1.5 rounded-md transition-colors flex items-center gap-1 text-xs',
                  sortMode === 'date'
                    ? 'text-blue-400 hover:bg-gray-800/60'
                    : 'text-gray-400 hover:text-gray-100 hover:bg-gray-800/60'
                )}
                title={`Sorted by: ${
                  sortMode === 'date' ? 'Date (Newest first)' : 'Relevance (Score)'
                }. Click to switch.`}
              >
                <ArrowUpDown size={17} />
                <span className="hidden sm:inline text-[11px] font-medium capitalize">
                  {sortMode}
                </span>
              </button>
            )}

            <button
              onClick={() => setViewMode(viewMode === 'magazine' ? 'compact' : 'magazine')}
              className="p-1.5 rounded-md transition-colors flex items-center gap-1 text-xs text-gray-400 hover:text-gray-100 hover:bg-gray-800/60"
              title={
                viewMode === 'magazine' ? 'Switch to List view' : 'Switch to Magazine view'
              }
            >
              {viewMode === 'magazine' ? (
                <LayoutGrid size={17} className="text-blue-400" />
              ) : (
                <List size={17} className="text-blue-400" />
              )}
              <span className="hidden sm:inline text-[11px] font-medium capitalize">
                {viewMode === 'magazine' ? 'Magazine' : 'List'}
              </span>
            </button>

            <button
              type="button"
              onClick={() =>
                readerPaneOpen
                  ? minimizeReader()
                  : expandReader(visibleArticles[0] ?? null)
              }
              disabled={!readerPaneOpen && !selectedArticle && visibleArticles.length === 0}
              className={clsx(
                'relative p-1.5 rounded-md transition-colors flex items-center gap-1 text-xs disabled:opacity-35 disabled:cursor-not-allowed',
                readerPaneOpen
                  ? 'text-blue-400 bg-blue-500/10'
                  : 'text-gray-400 hover:text-gray-100 hover:bg-gray-800/60'
              )}
              title={
                readerPaneOpen
                  ? 'Minimize reading mode (p)'
                  : selectedArticle
                    ? 'Resume reading mode (p)'
                    : 'Open reading mode (p)'
              }
              aria-label={
                readerPaneOpen
                  ? 'Minimize reading mode'
                  : selectedArticle
                    ? 'Resume reading mode'
                    : 'Open reading mode'
              }
            >
              {readerPaneOpen ? (
                <PanelRightClose size={17} />
              ) : (
                <PanelRightOpen size={17} />
              )}
              <span className="hidden sm:inline text-[11px] font-medium">Reader</span>
              {selectedArticle && !readerPaneOpen && (
                <span className="w-1.5 h-1.5 rounded-full bg-blue-400 shrink-0" />
              )}
            </button>

            <button
              onClick={() => {
                setSessionResetNonce((n) => n + 1);
                if (selectedFolderId) {
                  refreshFolder(selectedFolderId);
                } else if (selectedFeedId) {
                  refreshFeed(selectedFeedId);
                } else {
                  refreshAllFeeds();
                }
              }}
              disabled={isRefreshing}
              className="p-1.5 hover:text-gray-100 hover:bg-gray-800/60 rounded-md transition-colors"
              title={
                selectedFolderId
                  ? 'Refresh category feeds'
                  : selectedFeedId
                    ? 'Refresh feed'
                    : 'Refresh feeds'
              }
            >
              <RefreshCw
                size={19}
                className={isRefreshing ? 'animate-spin text-blue-400' : ''}
              />
            </button>

            {filterView !== 'starred' && selectedBoardId === null && (
              <div className="relative" ref={markReadMenuRef}>
                <button
                  onClick={() => {
                    setMarkReadMenuOpen(!markReadMenuOpen);
                    setMenuOpen(false);
                  }}
                  className="p-1.5 hover:text-gray-100 hover:bg-gray-800/60 rounded-md transition-colors"
                  title="Mark read options"
                  aria-expanded={markReadMenuOpen}
                >
                  <Check size={20} />
                </button>

                {/* Mark Read Dropdown */}
                {markReadMenuOpen && (
                  <div
                    className="absolute right-0 mt-1 w-56 bg-gray-900 border border-gray-800 rounded-lg shadow-xl py-1 z-30 text-xs"
                    onClick={() => setMarkReadMenuOpen(false)}
                  >
                    <div className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-gray-500 border-b border-gray-800/80">
                      Scope: {getScopeLabel()}
                    </div>
                    <button
                      onClick={() => confirmAndMarkAllRead('all')}
                      className="w-full text-left px-3 py-2 hover:bg-gray-800 text-gray-300 transition-colors"
                    >
                      Mark all as read
                    </button>
                    <button
                      onClick={() => confirmAndMarkAllRead('1d')}
                      className="w-full text-left px-3 py-2 hover:bg-gray-800 text-gray-300 transition-colors"
                    >
                      Mark read older than 1 day
                    </button>
                    <button
                      onClick={() => confirmAndMarkAllRead('1w')}
                      className="w-full text-left px-3 py-2 hover:bg-gray-800 text-gray-300 transition-colors"
                    >
                      Mark read older than 1 week
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="relative" ref={optionsMenuRef}>
              <button
                onClick={() => {
                  setMenuOpen(!menuOpen);
                  setMarkReadMenuOpen(false);
                }}
                className="p-1.5 hover:text-gray-100 hover:bg-gray-800/60 rounded-md transition-colors"
                title="Options"
                aria-expanded={menuOpen}
              >
                <MoreVertical size={20} />
              </button>

              {/* Dropdown menu */}
              {menuOpen && (
                <div
                  className="absolute right-0 mt-1 w-64 bg-gray-900 border border-gray-800 rounded-lg shadow-xl py-1 z-30 text-xs"
                  onClick={() => setMenuOpen(false)}
                >
                  <button
                    onClick={() => setViewMode(viewMode === 'magazine' ? 'compact' : 'magazine')}
                    className="w-full text-left px-3 py-2 hover:bg-gray-800 text-gray-300 flex items-center justify-between"
                  >
                    <span>
                      View layout:{' '}
                      <span className="font-semibold text-blue-400">
                        {viewMode === 'magazine' ? 'Magazine (Images)' : 'List (Compact)'}
                      </span>
                    </span>
                  </button>
                  <button
                    onClick={() => setSortMode(sortMode === 'date' ? 'score' : 'date')}
                    className="w-full text-left px-3 py-2 hover:bg-gray-800 text-gray-300 flex items-center justify-between"
                  >
                    <span>
                      Sort by:{' '}
                      <span className="font-semibold text-blue-400 capitalize">{sortMode}</span>
                    </span>
                  </button>
                  <button
                    onClick={toggleShowRead}
                    className="w-full text-left px-3 py-2 hover:bg-gray-800 text-gray-300 flex items-center justify-between"
                  >
                    <span>Show read articles</span>
                    <span className={showRead ? 'text-blue-400 font-bold' : 'text-gray-500'}>
                      {showRead ? 'ON' : 'OFF'}
                    </span>
                  </button>
                  {selectedFeed && (
                    <>
                      <div className="h-px bg-gray-800 my-1" />
                      <button
                        onClick={() => {
                          setMenuOpen(false);
                          refreshFeed(selectedFeed.id);
                        }}
                        className="w-full text-left px-3 py-2 hover:bg-gray-800 text-gray-300 flex items-center gap-2"
                      >
                        <RefreshCw size={13} className="text-gray-400" />
                        <span>Refresh this feed</span>
                      </button>
                      <button
                        onClick={() => {
                          setMenuOpen(false);
                          setSelectFolderModalOpen(true, selectedFeed);
                        }}
                        className="w-full text-left px-3 py-2 hover:bg-gray-800 text-gray-300 flex items-center gap-2"
                      >
                        <FolderInput size={13} className="text-gray-400" />
                        <span>Change Category...</span>
                      </button>
                      <button
                        onClick={async () => {
                          setMenuOpen(false);
                          const newTitle = await useConfirmStore.getState().requestPrompt({
                            title: 'Rename Feed',
                            message: 'Enter a new title for this feed.',
                            initialValue: selectedFeed.title,
                            placeholder: 'Feed title',
                            confirmLabel: 'Save',
                          });
                          if (
                            newTitle &&
                            newTitle.trim() &&
                            newTitle.trim() !== selectedFeed.title
                          ) {
                            await updateFeedTitle(selectedFeed.id, newTitle.trim());
                          }
                        }}
                        className="w-full text-left px-3 py-2 hover:bg-gray-800 text-gray-300 flex items-center gap-2"
                      >
                        <Pencil size={13} className="text-gray-400" />
                        <span>Rename Feed...</span>
                      </button>
                      <button
                        onClick={async () => {
                          setMenuOpen(false);
                          const confirmed = await useConfirmStore.getState().requestConfirm({
                            title: 'Delete Feed',
                            message: `Delete feed "${selectedFeed.title}" and all its articles?`,
                            confirmLabel: 'Delete',
                            variant: 'danger',
                          });
                          if (confirmed) {
                            await deleteFeed(selectedFeed.id);
                          }
                        }}
                        className="w-full text-left px-3 py-2 hover:bg-red-500/20 text-red-400 hover:text-red-300 flex items-center gap-2"
                      >
                        <Trash2 size={13} className="text-red-400" />
                        <span>Delete Feed...</span>
                      </button>
                    </>
                  )}

                  {selectedFolder && (
                    <>
                      <div className="h-px bg-gray-800 my-1" />
                      <button
                        onClick={() => {
                          setMenuOpen(false);
                          refreshFolder(selectedFolder.id);
                        }}
                        disabled={isRefreshing}
                        className="w-full text-left px-3 py-2 hover:bg-gray-800 text-gray-300 flex items-center gap-2"
                      >
                        <RefreshCw
                          size={13}
                          className={clsx(
                            'text-gray-400',
                            isRefreshing && 'animate-spin text-blue-400'
                          )}
                        />
                        <span>Refresh Category</span>
                      </button>
                      <button
                        onClick={async () => {
                          setMenuOpen(false);
                          const newName = await useConfirmStore.getState().requestPrompt({
                            title: 'Rename Category',
                            message: 'Enter a new category name.',
                            initialValue: selectedFolder.name,
                            placeholder: 'Category name',
                            confirmLabel: 'Save',
                          });
                          if (
                            newName &&
                            newName.trim() &&
                            newName.trim() !== selectedFolder.name
                          ) {
                            await updateFolder(selectedFolder.id, newName.trim());
                          }
                        }}
                        className="w-full text-left px-3 py-2 hover:bg-gray-800 text-gray-300 flex items-center gap-2"
                      >
                        <Pencil size={13} className="text-gray-400" />
                        <span>Rename Category...</span>
                      </button>
                      <button
                        onClick={async () => {
                          setMenuOpen(false);
                          const confirmed = await useConfirmStore.getState().requestConfirm({
                            title: 'Delete Category',
                            message: `Delete category "${selectedFolder.name}"? Feeds inside will be moved to Uncategorized.`,
                            confirmLabel: 'Delete',
                            variant: 'danger',
                          });
                          if (confirmed) {
                            await deleteFolder(selectedFolder.id);
                          }
                        }}
                        className="w-full text-left px-3 py-2 hover:bg-red-500/20 text-red-400 hover:text-red-300 flex items-center gap-2"
                      >
                        <Trash2 size={13} className="text-red-400" />
                        <span>Delete Category...</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Desktop Inline SearchBar */}
        <div className={clsx('hidden md:block mt-2.5', !isSplitReaderActive && 'max-w-3xl mx-auto')}>
          <SearchBar
            inputId="search-input"
            unreadOnly={searchUnreadOnly}
            onToggleUnreadOnly={setSearchUnreadOnly}
            showFilterChips={false}
          />
        </div>

        {/* Mobile Expandable SearchBar Drawer */}
        {(mobileSearchOpen || isSearchActive) && (
          <div className="md:hidden mt-2.5 pt-2 border-t border-gray-900">
            <SearchBar
              inputId="mobile-search-input"
              placeholder="Search articles..."
              unreadOnly={searchUnreadOnly}
              onToggleUnreadOnly={setSearchUnreadOnly}
              showFilterChips={false}
            />
          </div>
        )}

        {/* Active Category Filter Pill */}
        {selectedCategory && (
          <div
            className={clsx(
              'mt-2.5 flex items-center flex-wrap gap-2',
              !isSplitReaderActive && 'max-w-3xl mx-auto'
            )}
          >
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-500/15 text-indigo-200 border border-indigo-500/30 text-xs font-medium">
              <span>Category: {activeCategoryLabel}</span>
              <button
                type="button"
                onClick={() => setSelectedCategory(null)}
                className="p-0.5 rounded-full hover:bg-indigo-500/30 text-indigo-300 hover:text-white transition-colors"
                title="Clear category filter"
                aria-label="Clear category filter"
              >
                <X size={13} />
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Active Search Summary Banner */}
      {isSearchActive && (
        <div className="px-4 py-2 border-b border-gray-900/80 bg-blue-950/20 shrink-0">
          <div
            className={clsx(
              'w-full flex flex-wrap items-center justify-between gap-2 text-xs',
              !isSplitReaderActive && 'max-w-3xl mx-auto'
            )}
          >
            <div className="flex items-center gap-2 text-gray-300">
              <Search size={13} className="text-blue-400 shrink-0" />
              <span>
                <span className="font-semibold text-gray-100">{searchTotal}</span>{' '}
                {searchTotal === 1 ? 'result' : 'results'} for{' '}
                <span className="font-medium text-blue-300">"{trimmedSearch}"</span>
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-pressed={searchUnreadOnly}
                onClick={() => setSearchUnreadOnly(!searchUnreadOnly)}
                className={clsx(
                  'px-2.5 py-1 rounded-full text-xs font-medium border transition-colors',
                  searchUnreadOnly
                    ? 'bg-blue-500/20 text-blue-300 border-blue-500/40'
                    : 'bg-gray-900 text-gray-400 border-gray-800 hover:text-gray-200'
                )}
              >
                Unread only
              </button>

              {searchHasMore && (
                <button
                  type="button"
                  onClick={() => loadMoreArticles()}
                  disabled={isLoading}
                  className="px-2.5 py-1 rounded-full text-xs font-medium bg-gray-900 hover:bg-gray-800 text-blue-300 border border-blue-500/30 transition-colors disabled:opacity-50"
                >
                  {isLoading ? 'Loading...' : 'Load more'}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setMobileSearchOpen(false);
                }}
                className="p-1 rounded-full text-gray-400 hover:text-gray-100 hover:bg-gray-800 transition-colors"
                title="Clear search"
                aria-label="Clear search"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Board Sorting Sub-header */}
      {selectedBoardId !== null && !isSearchActive && (
        <div className="px-4 py-2 border-b border-gray-900/80 bg-gray-950/70 shrink-0">
          <div
            className={clsx(
              'w-full flex flex-wrap items-center justify-between gap-2',
              !isSplitReaderActive && 'max-w-3xl mx-auto'
            )}
          >
            <span className="text-xs font-medium text-gray-400">Sort board items</span>
            <div className="flex items-center gap-1 bg-gray-900/70 p-0.5 rounded-full border border-gray-800">
              <button
                type="button"
                onClick={() => setBoardSort('date_added')}
                className={clsx(
                  'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold transition-all',
                  boardSort === 'date_added'
                    ? 'bg-blue-600/30 text-blue-300 border border-blue-500/40'
                    : 'text-gray-400 hover:text-gray-200 border border-transparent'
                )}
              >
                <Clock size={12} />
                <span>Recently Added</span>
              </button>
              <button
                type="button"
                onClick={() => setBoardSort('date')}
                className={clsx(
                  'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold transition-all',
                  boardSort === 'date'
                    ? 'bg-blue-600/30 text-blue-300 border border-blue-500/40'
                    : 'text-gray-400 hover:text-gray-200 border border-transparent'
                )}
              >
                <Calendar size={12} />
                <span>Published Date</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Likelihood Filter Segmented Bar - only for general streams and feeds */}
      {!selectedBoardId &&
        !isSearchActive &&
        filterView !== 'for-you' &&
        filterView !== 'starred' && (
          <div className="px-4 py-2 border-b border-gray-900/80 bg-gray-950/70 shrink-0">
            <div
              className={clsx(
                'w-full flex items-center justify-start gap-1.5 overflow-x-auto',
                !isSplitReaderActive && 'max-w-3xl mx-auto'
              )}
            >
              <button
                onClick={() => setLikelihoodFilter('likely')}
                className={clsx(
                  'flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-all border shrink-0',
                  likelihoodFilter === 'likely'
                    ? 'bg-blue-600/30 text-blue-400 border-blue-500/40 shadow-sm'
                    : 'text-gray-400 border-transparent hover:text-gray-200 hover:bg-gray-900/60'
                )}
                title="Articles most likely to match your interests"
              >
                <Sparkles
                  size={14}
                  className={likelihoodFilter === 'likely' ? 'text-blue-400' : 'text-gray-400'}
                />
                <span>Likely</span>
              </button>

              <button
                onClick={() => setLikelihoodFilter('all')}
                className={clsx(
                  'flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-all border shrink-0',
                  likelihoodFilter === 'all'
                    ? 'bg-blue-600/30 text-blue-400 border-blue-500/40 shadow-sm'
                    : 'text-gray-400 border-transparent hover:text-gray-200 hover:bg-gray-900/60'
                )}
                title="All articles regardless of likelihood"
              >
                <span>All</span>
              </button>

              <button
                onClick={() => setLikelihoodFilter('not_likely')}
                className={clsx(
                  'flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-all border shrink-0',
                  likelihoodFilter === 'not_likely'
                    ? 'bg-blue-600/30 text-blue-400 border-blue-500/40 shadow-sm'
                    : 'text-gray-400 border-transparent hover:text-gray-200 hover:bg-gray-900/60'
                )}
                title="Lower priority or less likely articles"
              >
                <Moon
                  size={14}
                  className={
                    likelihoodFilter === 'not_likely' ? 'text-blue-400' : 'text-gray-400'
                  }
                />
                <span>Less Likely</span>
              </button>

              <div className="ml-auto flex items-center shrink-0 pl-2">
                <button
                  onClick={toggleShowRead}
                  className={clsx(
                    'flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-medium transition-all border',
                    showRead
                      ? 'bg-blue-600/30 text-blue-400 border-blue-500/40 shadow-sm'
                      : 'text-gray-400 border-gray-800/80 hover:text-gray-300 hover:border-gray-700 bg-gray-900/40'
                  )}
                  title={
                    showRead
                      ? 'Showing read articles (click to hide)'
                      : 'Hiding read articles (click to show)'
                  }
                >
                  {showRead ? <Eye size={13} /> : <EyeOff size={13} />}
                  <span>{showRead ? 'Read visible' : 'Unread only'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

      {/* For You Sub-header with showRead toggle */}
      {!selectedBoardId && !isSearchActive && filterView === 'for-you' && (
        <div className="px-4 py-2 border-b border-gray-900/80 bg-gray-950/70 shrink-0">
          <div
            className={clsx(
              'w-full flex items-center justify-between',
              !isSplitReaderActive && 'max-w-3xl mx-auto'
            )}
          >
            <div className="flex items-center gap-1.5 text-xs text-purple-400 font-semibold">
              <Sparkles size={14} className="text-purple-400" />
              <span>Personalized Top Recommendations</span>
            </div>
            <div className="flex items-center shrink-0">
              <button
                onClick={toggleShowRead}
                className={clsx(
                  'flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-medium transition-all border',
                  showRead
                    ? 'bg-blue-600/30 text-blue-400 border-blue-500/40 shadow-sm'
                    : 'text-gray-400 border-gray-800/80 hover:text-gray-300 hover:border-gray-700 bg-gray-900/40'
                )}
                title={
                  showRead
                    ? 'Showing read articles (click to hide)'
                    : 'Hiding read articles (click to show)'
                }
              >
                {showRead ? <Eye size={13} /> : <EyeOff size={13} />}
                <span>{showRead ? 'Read visible' : 'Unread only'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Article List Stream */}
      <div ref={containerRef} className="flex-1 overflow-y-auto pb-32">
        <div
          className={clsx(
            'w-full mx-auto',
            !isSplitReaderActive && 'max-w-3xl px-2 sm:px-6 py-2'
          )}
        >
          {currentBoard && (
            <div className="px-4 py-3 mb-2 rounded-xl bg-gray-900/60 border border-gray-800/60">
              <div className="flex items-center gap-2 text-xs text-blue-400 font-semibold">
                <FolderKanban size={15} />
                <span>Personal Board</span>
                <span className="text-gray-600">&middot;</span>
                <span className="text-gray-400 font-normal">
                  {articles.length} {articles.length === 1 ? 'article' : 'articles'}
                </span>
              </div>
              {currentBoard.description && (
                <p className="text-xs text-gray-400 mt-1.5 leading-relaxed">
                  {currentBoard.description}
                </p>
              )}
            </div>
          )}

          {visibleArticles.length === 0 && !isLoading && (
            <div className="p-12 text-center text-gray-500 text-sm">
              {selectedBoardId
                ? "No articles saved to this board yet. Click the 'Save to Board' icon on any article to add it here!"
                : isSearchActive
                  ? `No articles matched "${trimmedSearch}".`
                  : 'No articles found.'}
            </div>
          )}

          <div>
            {groupedArticles.map(({ dateHeader, items }) => (
              <div key={dateHeader}>
                <div className="text-blue-500 font-semibold text-sm px-4 sm:px-6 my-2">
                  {dateHeader}
                </div>
                {items.map((article) => (
                  <ArticleCard
                    key={article.id}
                    article={article}
                    viewMode={viewMode}
                    isDimmed={activeScrollMarkedIds.has(article.id) && article.is_read}
                  />
                ))}
              </div>
            ))}
          </div>

          {effectiveHasMore && (
            <div ref={loadMoreRef} className="p-4 flex justify-center text-gray-500">
              {isLoading ? <RefreshCw className="animate-spin text-gray-400" size={18} /> : null}
            </div>
          )}

          {!effectiveHasMore && articles.length > 0 && (
            <div className="py-12 flex flex-col items-center justify-center text-center">
              <div className="w-12 h-12 rounded-full bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-400 mb-3">
                <CheckCircle2 size={24} />
              </div>
              <h3 className="text-base font-semibold text-gray-200">
                You're all caught up! 🎉
              </h3>
              <p className="text-xs text-gray-400 mt-1 max-w-xs">
                {selectedBoardId
                  ? 'End of saved articles on this board.'
                  : filterView === 'starred'
                    ? 'End of your Read Later list.'
                    : showRead
                      ? 'End of articles in this view.'
                      : 'No more unread articles in this stream.'}
              </p>
              {showCaughtUpMarkAll && (
                <button
                  onClick={() => confirmAndMarkAllRead('all')}
                  className="mt-3 px-4 py-2 rounded-full bg-blue-600/20 hover:bg-blue-600/30 text-blue-400 border border-blue-500/30 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                >
                  <CheckCheck size={14} /> Mark all as read
                </button>
              )}
              {/* Spacer below the card so the last articles can easily be scrolled up */}
              <div className="h-48" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
