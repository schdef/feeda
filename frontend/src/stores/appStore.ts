import { create } from 'zustand';
import { isToday } from 'date-fns';
import { api, type BoardUpdatePayload, type FeedUpdatePayload, type FolderUpdatePayload } from '../api/client';
import { useToastStore } from './toastStore';
import type {
  AppSettings,
  AppSettingsUpdate,
  Article,
  Board,
  Feed,
  FeedHealthResponse,
  FilterView,
  Folder,
  InterestGroup,
  InterestTrendsResponse,
  LearningInspectorResponse,
  LikelihoodFilter,
  MaintenanceResult,
  SortMode,
  Stats,
  ViewMode,
} from '../types';
import {
  saveArticlesOffline,
  getArticlesOffline,
  updateArticleOffline,
  saveFeedsAndFoldersOffline,
  getFeedsAndFoldersOffline,
  queueOfflineAction,
  getOutboxItems,
  removeOutboxItem,
} from '../utils/offlineDb';
import { normalizeUrl } from '../utils/url';

let articlesAbortController: AbortController | null = null;
let articlesRequestSeq = 0;

interface DiscoverPreviousState {
  filterView: FilterView;
  selectedFeedId: number | null;
  selectedFolderId: number | null;
  selectedBoardId: number | null;
  selectedCategory: string | null;
}

function deduplicateArticles(existing: Article[], incoming: Article[], skipTitleDedup: boolean = false): Article[] {
  const seenIds = new Set<number>();
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();
  const result: Article[] = [];

  const normalizeTitle = (title: string) => {
    return title.toLowerCase().replace(/<[^>]+>/g, '').replace(/\s+[-–—|»/•]\s+.*$/, '').replace(/[^a-z0-9]/g, '').trim();
  };

  const addArticle = (a: Article) => {
    if (a.id && seenIds.has(a.id)) return;
    const nUrl = normalizeUrl(a.url);
    if (nUrl && seenUrls.has(nUrl)) return;
    const nTitle = normalizeTitle(a.title || '');
    if (!skipTitleDedup && nTitle && nTitle.length > 10 && seenTitles.has(nTitle)) return;

    if (a.id) seenIds.add(a.id);
    if (nUrl) seenUrls.add(nUrl);
    if (nTitle && nTitle.length > 10) seenTitles.add(nTitle);
    result.push(a);
  };

  existing.forEach(addArticle);
  incoming.forEach(addArticle);
  return result;
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

interface AppState {
  feeds: Feed[];
  folders: Folder[];
  articles: Article[];
  selectedArticle: Article | null;
  readerPaneOpen: boolean;
  readerExpanded: boolean;
  stats: Stats | null;

  viewMode: ViewMode;
  sortMode: SortMode;
  filterView: FilterView;
  likelihoodFilter: LikelihoodFilter;
  selectedFeedId: number | null;
  selectedFolderId: number | null;
  selectedCategory: string | null;
  boards: Board[];
  selectedBoardId: number | null;
  boardSort: 'date_added' | 'date';
  saveToBoardModalOpen: boolean;
  targetArticleForBoard: Article | null;
  createBoardModalOpen: boolean;
  editingBoard: Board | null;
  sidebarOpen: boolean;
  addFeedModalOpen: boolean;
  searchQuery: string;
  searchPage: number;
  searchTotal: number;
  searchHasMore: boolean;
  searchUnreadOnly: boolean;
  mobileSearchOpen: boolean;
  isLoading: boolean;
  isRefreshing: boolean;
  isOffline: boolean;
  interestGroups: InterestGroup[];
  interestBoardLoading: boolean;

  // Interest Trends & Learning Insights
  trendsPeriod: '7d' | '14d' | '30d' | 'all';
  activeTrendsTab: 'radar' | 'mindmap' | 'learning' | 'visual';
  interestTrends: InterestTrendsResponse | null;
  learningData: LearningInspectorResponse | null;
  trendsLoading: boolean;
  learningLoading: boolean;

  selectFolderModalOpen: boolean;
  targetFeedForFolder: Feed | null;
  manageFeedsModalOpen: boolean;
  discoverViewOpen: boolean;
  discoverPreviousState: DiscoverPreviousState | null;
  shortcutsModalOpen: boolean;
  boardSwitcherModalOpen: boolean;

  // Settings & Feed Health
  settings: AppSettings | null;
  settingsModalOpen: boolean;
  settingsInitialTab: 'general' | 'health' | 'storage';
  feedsHealth: FeedHealthResponse | null;

  page: number;
  hasMore: boolean;
  showRead: boolean;

  // Actions
  fetchStats: () => Promise<void>;
  fetchFeeds: () => Promise<void>;
  fetchBoards: () => Promise<void>;
  fetchInterestBoard: () => Promise<void>;
  setTrendsPeriod: (period: '7d' | '14d' | '30d' | 'all') => void;
  setActiveTrendsTab: (tab: 'radar' | 'mindmap' | 'learning' | 'visual') => void;
  fetchInterestTrends: (period?: string) => Promise<void>;
  fetchLearningInspector: () => Promise<void>;
  seedDemoAnalytics: () => Promise<void>;
  fetchArticles: (reset?: boolean) => Promise<void>;
  loadMoreArticles: () => Promise<void>;
  selectArticle: (article: Article | number | null) => void;
  minimizeReader: () => void;
  expandReader: (fallbackArticle?: Article | null) => void;
  closeReader: () => void;
  toggleReaderExpanded: () => void;
  selectFeed: (feedId: number | null) => void;
  selectFolder: (folderId: number | null) => void;
  selectBoard: (boardId: number | null) => void;
  setSelectedCategory: (slug: string | null) => void;
  setBoardSort: (sort: 'date_added' | 'date') => void;
  setShowRead: (show: boolean) => void;
  toggleShowRead: () => void;
  setViewMode: (mode: ViewMode) => void;
  setSortMode: (mode: SortMode) => void;
  setFilterView: (view: FilterView) => void;
  setLikelihoodFilter: (filter: LikelihoodFilter) => void;
  setSidebarOpen: (open: boolean) => void;
  toggleSidebar: () => void;
  setAddFeedModalOpen: (open: boolean) => void;
  setSelectFolderModalOpen: (open: boolean, feed?: Feed | null) => void;
  setManageFeedsModalOpen: (open: boolean) => void;
  setSaveToBoardModalOpen: (open: boolean, article?: Article | null) => void;
  setCreateBoardModalOpen: (open: boolean, board?: Board | null) => void;
  setShortcutsModalOpen: (open: boolean) => void;
  setBoardSwitcherModalOpen: (open: boolean) => void;
  setDiscoverViewOpen: (open: boolean) => void;
  setSearchQuery: (query: string) => void;
  setSearchUnreadOnly: (unreadOnly: boolean) => void;
  setMobileSearchOpen: (open: boolean) => void;
  setOffline: (offline: boolean) => void;
  syncOfflineActions: () => Promise<void>;

  // Settings & Health Actions
  setSettingsModalOpen: (open: boolean, tab?: 'general' | 'health' | 'storage') => void;
  fetchSettings: () => Promise<void>;
  updateSettings: (payload: AppSettingsUpdate) => Promise<AppSettings>;
  fetchFeedsHealth: () => Promise<void>;
  retryFeed: (feedId: number) => Promise<void>;
  runMaintenance: () => Promise<MaintenanceResult>;

  createBoard: (name: string, description?: string) => Promise<Board>;
  updateBoard: (id: number, nameOrPayload?: string | BoardUpdatePayload, description?: string, position?: number) => Promise<void>;
  deleteBoard: (id: number) => Promise<void>;
  saveArticleToBoard: (boardId: number, articleId: number, note?: string) => Promise<void>;
  removeArticleFromBoard: (boardId: number, articleId: number) => Promise<void>;
  updateBoardArticleNote: (boardId: number, articleId: number, note: string) => Promise<void>;

  markArticleRead: (id: number) => Promise<void>;
  markArticleUnread: (id: number) => Promise<void>;
  openArticleWebsite: (id: number, url: string) => Promise<void>;
  toggleArticleStar: (id: number) => Promise<void>;
  voteArticle: (id: number, direction: 1 | 0 | -1) => Promise<void>;
  markAllAsRead: (olderThan?: '1d' | '1w' | 'all') => Promise<void>;
  addFeed: (url: string, folderId?: number) => Promise<void>;
  updateFeed: (id: number, payload: FeedUpdatePayload) => Promise<void>;
  updateFeedFolder: (feedId: number, folderId: number | null) => Promise<void>;
  updateFeedTitle: (id: number, title: string) => Promise<void>;
  createFolder: (name: string) => Promise<Folder>;
  updateFolder: (id: number, dataOrName: string | FolderUpdatePayload) => Promise<void>;
  deleteFolder: (id: number) => Promise<void>;
  deleteFeed: (id: number) => Promise<void>;
  refreshFeed: (id: number) => Promise<void>;
  refreshFolder: (id: number) => Promise<void>;
  refreshAllFeeds: () => Promise<void>;
  navigateArticle: (direction: 'next' | 'prev') => void;
  importOpml: (file: File) => Promise<void>;
  seedFeeds: () => Promise<void>;
}

export const useAppStore = create<AppState>((set, get) => ({
  feeds: [],
  folders: [],
  articles: [],
  selectedArticle: null,
  readerPaneOpen: false,
  readerExpanded: typeof localStorage !== 'undefined' && localStorage.getItem('feeda_reader_expanded') === 'true',
  stats: null,

  viewMode: (typeof localStorage !== 'undefined' && (localStorage.getItem('feeda_view_mode') as ViewMode)) || 'magazine',
  sortMode: 'date',
  filterView: 'for-you',
  likelihoodFilter: 'all',
  selectedFeedId: null,
  selectedFolderId: null,
  selectedCategory: null,
  boards: [],
  selectedBoardId: null,
  boardSort: 'date_added',
  saveToBoardModalOpen: false,
  targetArticleForBoard: null,
  createBoardModalOpen: false,
  editingBoard: null,
  sidebarOpen: false,
  addFeedModalOpen: false,
  selectFolderModalOpen: false,
  targetFeedForFolder: null,
  manageFeedsModalOpen: false,
  discoverViewOpen: false,
  discoverPreviousState: null,
  shortcutsModalOpen: false,
  boardSwitcherModalOpen: false,
  settings: null,
  settingsModalOpen: false,
  settingsInitialTab: 'general',
  feedsHealth: null,
  showRead: false,
  searchQuery: '',
  searchPage: 1,
  searchTotal: 0,
  searchHasMore: false,
  searchUnreadOnly: false,
  mobileSearchOpen: false,
  isLoading: false,
  isRefreshing: false,
  isOffline: typeof navigator !== 'undefined' ? !navigator.onLine : false,

  interestGroups: [],
  interestBoardLoading: false,

  trendsPeriod: '7d',
  activeTrendsTab: 'radar',
  interestTrends: null,
  learningData: null,
  trendsLoading: false,
  learningLoading: false,

  page: 1,
  hasMore: true,

  fetchStats: async () => {
    try {
      const stats = await api.getStats();
      set({ stats });
    } catch (e) {
      console.warn('Failed to fetch stats', e);
    }
  },

  fetchInterestBoard: async () => {
    set({ interestBoardLoading: true });
    try {
      const res = await api.getInterestBoard(5);
      set({
        interestGroups: res.groups || [],
        interestBoardLoading: false,
      });
    } catch (error) {
      console.error('Failed to fetch interest board:', error);
      set({ interestBoardLoading: false });
    }
  },

  setTrendsPeriod: (period) => {
    set({ trendsPeriod: period });
    get().fetchInterestTrends(period);
  },

  setActiveTrendsTab: (tab) => set({ activeTrendsTab: tab }),

  fetchInterestTrends: async (period) => {
    const p = period || get().trendsPeriod;
    set({ trendsLoading: true });
    try {
      const data = await api.getInterestTrends(p);
      set({ interestTrends: data, trendsLoading: false });
    } catch (error) {
      console.error('Failed to fetch interest trends:', error);
      set({ trendsLoading: false });
    }
  },

  fetchLearningInspector: async () => {
    set({ learningLoading: true });
    try {
      const data = await api.getLearningInspector(30);
      set({ learningData: data, learningLoading: false });
    } catch (error) {
      console.error('Failed to fetch learning inspector:', error);
      set({ learningLoading: false });
    }
  },

  seedDemoAnalytics: async () => {
    set({ trendsLoading: true, learningLoading: true });
    try {
      await api.seedDemoActivity();
      await Promise.all([
        get().fetchInterestTrends(get().trendsPeriod),
        get().fetchLearningInspector(),
      ]);
    } catch (error) {
      console.error('Failed to seed demo activity:', error);
    } finally {
      set({ trendsLoading: false, learningLoading: false });
    }
  },

  fetchFeeds: async () => {
    const offlineCache = await getFeedsAndFoldersOffline();
    if (offlineCache.feeds.length > 0 && get().feeds.length === 0) {
      set({ feeds: offlineCache.feeds, folders: offlineCache.folders });
    }

    try {
      const [data, stats] = await Promise.all([
        api.getFeeds(),
        api.getStats().catch(() => null),
      ]);
      set({
        feeds: data.feeds,
        folders: data.folders,
        stats: stats || get().stats,
        isOffline: false,
      });
      saveFeedsAndFoldersOffline(data.feeds, data.folders);
      get().fetchBoards().catch(console.error);
      get().syncOfflineActions();
    } catch (error) {
      console.warn('Network error fetching feeds, using offline cache:', error);
      set({ isOffline: true });
    }
  },

  fetchArticles: async (reset = true) => {
    const state = get();
    if ((state.filterView === 'interests' || state.filterView === 'trends') && !state.searchQuery.trim() && !state.selectedBoardId) {
      if (articlesAbortController) {
        articlesAbortController.abort();
        articlesAbortController = null;
      }
      set({ isLoading: false });
      return;
    }

    if (articlesAbortController) {
      articlesAbortController.abort();
    }
    const controller = new AbortController();
    articlesAbortController = controller;
    const reqId = ++articlesRequestSeq;

    set({ isLoading: true });

    if (reset) {
      set({
        page: 1,
        articles: [],
        hasMore: true,
        selectedArticle: null,
        readerPaneOpen: false,
        ...(state.searchQuery.trim() ? { searchPage: 1 } : {}),
      });
    }

    const currentPage = reset ? 1 : state.page;
    const trimmedSearch = state.searchQuery.trim();

    try {
      let response;
      if (trimmedSearch) {
        response = await api.searchArticles(trimmedSearch, {
          page: currentPage,
          limit: 50,
          ...(state.selectedFeedId ? { feed_id: state.selectedFeedId } : {}),
          ...(state.selectedFolderId ? { folder_id: state.selectedFolderId } : {}),
          ...(state.selectedCategory ? { category: state.selectedCategory } : {}),
          ...(state.searchUnreadOnly ? { unread_only: true } : {}),
          signal: controller.signal,
        });
      } else if (state.selectedBoardId) {
        response = await api.getBoardArticles(state.selectedBoardId, {
          sort: state.boardSort,
          page: currentPage,
          limit: 50,
        });
      } else if (state.filterView === 'for-you') {
        response = await api.getForYouArticles(
          currentPage,
          50,
          state.showRead ? undefined : false,
          state.sortMode || 'date',
          controller.signal
        );
      } else {
        const isStarred = state.filterView === 'starred';
        const params: Record<string, any> = {
          page: currentPage,
          limit: 50,
          sort: state.sortMode || 'date',
          likelihood: isStarred ? 'all' : state.likelihoodFilter,
        };
        if (state.selectedFeedId) params.feed_id = state.selectedFeedId;
        if (state.selectedFolderId) params.folder_id = state.selectedFolderId;
        if (state.selectedCategory) params.category = state.selectedCategory;
        if (state.filterView === 'unread' || state.filterView === 'today') {
          params.is_read = false;
          if (state.filterView === 'today') {
            params.today = true;
            params.likelihood = 'all';
          }
        } else if (!state.showRead && !isStarred) {
          params.is_read = false;
        }
        if (isStarred) {
          params.is_starred = true;
          params.likelihood = 'all';
          params.dedup = false;
        }

        response = await api.getArticles({ ...params, signal: controller.signal });
      }

      if (reqId !== articlesRequestSeq || controller.signal.aborted) {
        return;
      }

      const isStarredView = state.filterView === 'starred';
      const resolvedHasMore = Boolean(response.has_more);
      const resolvedPage = response.page ?? currentPage;

      set((s) => ({
        articles: deduplicateArticles(reset ? [] : s.articles, response.articles, isStarredView),
        hasMore: resolvedHasMore,
        page: resolvedPage,
        ...(trimmedSearch
          ? {
              searchPage: resolvedPage,
              searchTotal: response.total ?? response.articles.length,
              searchHasMore: resolvedHasMore,
            }
          : {}),
        isLoading: false,
        isOffline: false,
      }));

      if (!trimmedSearch) {
        if (state.filterView === 'for-you' && response.total !== undefined && !state.showRead) {
          set((s) => ({ stats: s.stats ? { ...s.stats, for_you_unread_count: response.total } : s.stats }));
        } else if (state.filterView === 'today' && response.total !== undefined) {
          set((s) => ({ stats: s.stats ? { ...s.stats, today_unread_count: response.total } : s.stats }));
        } else if (state.filterView === 'unread' && response.total !== undefined && state.likelihoodFilter === 'all') {
          set((s) => ({ stats: s.stats ? { ...s.stats, unread_count: response.total } : s.stats }));
        } else if (state.filterView === 'starred' && response.total !== undefined) {
          set((s) => ({ stats: s.stats ? { ...s.stats, starred_count: response.total } : s.stats }));
        } else if (state.filterView === 'all' && response.total !== undefined) {
          if (!state.selectedFeedId && !state.selectedFolderId && !state.selectedCategory) {
            if (!state.showRead && state.likelihoodFilter === 'all') {
              set((s) => ({ stats: s.stats ? { ...s.stats, unread_count: response.total } : s.stats }));
            } else if (state.showRead && state.likelihoodFilter === 'all') {
              set((s) => ({ stats: s.stats ? { ...s.stats, total_articles: response.total } : s.stats }));
            }
          } else if (state.selectedFeedId && !state.showRead && state.likelihoodFilter === 'all') {
            set((s) => ({
              feeds: s.feeds.map((f) => (f.id === state.selectedFeedId ? { ...f, unread_count: response.total } : f)),
            }));
          } else if (state.selectedFolderId && !state.showRead && state.likelihoodFilter === 'all') {
            set((s) => ({
              folders: s.folders.map((fol) => (fol.id === state.selectedFolderId ? { ...fol, unread_count: response.total } : fol)),
            }));
          }
        }
      }

      saveArticlesOffline(response.articles);
    } catch (error) {
      if ((error as Error)?.name === 'AbortError' || controller.signal.aborted || reqId !== articlesRequestSeq) {
        return;
      }
      console.warn('Network error fetching articles, loading from offline database:', error);
      const cached = await getArticlesOffline({
        feedId: state.selectedFeedId,
        isRead: state.filterView === 'unread' || state.filterView === 'today' || (!state.showRead && state.filterView !== 'starred') ? false : undefined,
        isStarred: state.filterView === 'starred' ? true : undefined,
        limit: 50,
      });

      if (reqId !== articlesRequestSeq) return;

      set((s) => ({
        articles: deduplicateArticles(reset ? [] : s.articles, cached, state.filterView === 'starred'),
        hasMore: false,
        isLoading: false,
        isOffline: true,
      }));
    }
  },

  loadMoreArticles: async () => {
    const state = get();
    const canLoadMore = state.searchQuery.trim() ? state.searchHasMore : state.hasMore;
    if (!canLoadMore || state.isLoading) return;
    const nextPage = state.page + 1;
    set({
      page: nextPage,
      ...(state.searchQuery.trim() ? { searchPage: nextPage } : {}),
    });
    await get().fetchArticles(false);
  },

  selectArticle: async (articleOrId) => {
    let article: Article | null = null;
    if (typeof articleOrId === 'number') {
      const existing = get().articles.find((a) => a.id === articleOrId);
      if (existing) {
        article = existing;
      } else {
        try {
          article = await api.getArticle(articleOrId);
        } catch (e) {
          console.error('Failed to fetch article by id:', e);
        }
      }
    } else {
      article = articleOrId;
    }

    if (article && typeof window !== 'undefined') {
      if (window.history.state?.feedaModal !== 'article') {
        window.history.pushState({ feedaModal: 'article' }, '');
      }
    }
    set({ selectedArticle: article, readerPaneOpen: Boolean(article) });
    if (article && !article.is_read) {
      get().markArticleRead(article.id);
    }
  },

  minimizeReader: () => {
    set({ readerPaneOpen: false });
  },

  expandReader: (fallbackArticle) => {
    const state = get();
    if (state.selectedArticle) {
      if (typeof window !== 'undefined' && window.history.state?.feedaModal !== 'article') {
        window.history.pushState({ feedaModal: 'article' }, '');
      }
      set({ readerPaneOpen: true });
      return;
    }

    const candidate =
      fallbackArticle ??
      state.articles[0] ??
      (state.filterView === 'interests' ? state.interestGroups.flatMap((g) => g.articles)[0] : undefined) ??
      null;
    if (candidate) {
      get().selectArticle(candidate);
    }
  },

  closeReader: () => {
    if (typeof window !== 'undefined' && window.history.state?.feedaModal === 'article') {
      window.history.replaceState({}, '');
    }
    set({ selectedArticle: null, readerPaneOpen: false });
  },

  toggleReaderExpanded: () => {
    set((s) => {
      const next = !s.readerExpanded;
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem('feeda_reader_expanded', next ? 'true' : 'false');
        } catch (e) {
          console.warn('Failed to save feeda_reader_expanded to localStorage', e);
        }
      }
      return { readerExpanded: next };
    });
  },

  selectFeed: (feedId) => {
    set({
      selectedFeedId: feedId,
      selectedFolderId: null,
      selectedBoardId: null,
      selectedCategory: null,
      filterView: 'all',
      sortMode: 'date',
      likelihoodFilter: 'all',
      searchQuery: '',
      searchPage: 1,
      searchTotal: 0,
      searchHasMore: false,
      sidebarOpen: false,
      discoverViewOpen: false,
      discoverPreviousState: null,
      articles: [],
      page: 1,
    });
    get().fetchArticles(true);
  },

  selectFolder: (folderId) => {
    set({
      selectedFolderId: folderId,
      selectedFeedId: null,
      selectedBoardId: null,
      selectedCategory: null,
      filterView: 'all',
      sortMode: 'date',
      likelihoodFilter: 'all',
      searchQuery: '',
      searchPage: 1,
      searchTotal: 0,
      searchHasMore: false,
      sidebarOpen: false,
      discoverViewOpen: false,
      discoverPreviousState: null,
      articles: [],
      page: 1,
    });
    get().fetchArticles(true);
  },

  selectBoard: (boardId) => {
    set({
      selectedBoardId: boardId,
      selectedFeedId: null,
      selectedFolderId: null,
      selectedCategory: null,
      filterView: 'all',
      searchQuery: '',
      searchPage: 1,
      searchTotal: 0,
      searchHasMore: false,
      sidebarOpen: false,
      discoverViewOpen: false,
      discoverPreviousState: null,
      articles: [],
      page: 1,
    });
    get().fetchArticles(true);
  },

  setSelectedCategory: (slug) => {
    const currentFilter = get().filterView;
    set({
      selectedCategory: slug,
      selectedFeedId: null,
      selectedFolderId: null,
      selectedBoardId: null,
      filterView: currentFilter === 'interests' || currentFilter === 'trends' ? 'all' : currentFilter,
      sidebarOpen: false,
      discoverViewOpen: false,
      discoverPreviousState: null,
      selectedArticle: null,
      readerPaneOpen: false,
      articles: [],
      page: 1,
    });
    get().fetchArticles(true);
  },

  setBoardSort: (sort) => {
    set({ boardSort: sort });
    if (get().selectedBoardId) {
      get().fetchArticles(true);
    }
  },

  setShowRead: (show) => {
    set({ showRead: show });
    get().fetchArticles(true);
  },

  toggleShowRead: () => {
    set((s) => ({ showRead: !s.showRead }));
    get().fetchArticles(true);
  },

  setViewMode: (mode) => {
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem('feeda_view_mode', mode);
      } catch (e) {
        console.warn('Failed to save feeda_view_mode to localStorage', e);
      }
    }
    set({ viewMode: mode });
  },

  setSortMode: (mode) => {
    set({ sortMode: mode });
    get().fetchArticles(true);
  },

  setFilterView: (view) => {
    set({
      filterView: view,
      sortMode: 'date',
      selectedFeedId: null,
      selectedFolderId: null,
      selectedBoardId: null,
      selectedCategory: null,
      selectedArticle: null,
      readerPaneOpen: false,
      searchQuery: '',
      searchPage: 1,
      searchTotal: 0,
      searchHasMore: false,
      sidebarOpen: false,
      discoverViewOpen: false,
      discoverPreviousState: null,
      articles: [],
      page: 1,
      isLoading: false,
      ...(view === 'all' || view === 'unread' ? { likelihoodFilter: 'all' as const } : {}),
    });
    get().fetchStats();
    if (view === 'interests') {
      get().fetchInterestBoard();
    } else if (view === 'trends') {
      get().fetchInterestTrends();
      get().fetchLearningInspector();
    } else {
      get().fetchArticles(true);
    }
  },

  setLikelihoodFilter: (filter) => {
    set({ likelihoodFilter: filter });
    get().fetchArticles(true);
  },

  setSidebarOpen: (open) => set({ sidebarOpen: open }),
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
  setAddFeedModalOpen: (open) => set({ addFeedModalOpen: open }),
  setSelectFolderModalOpen: (open, feed) => set({ selectFolderModalOpen: open, targetFeedForFolder: feed || null }),
  setManageFeedsModalOpen: (open) => set({ manageFeedsModalOpen: open }),
  setSaveToBoardModalOpen: (open, article) => set({ saveToBoardModalOpen: open, targetArticleForBoard: article || null }),
  setCreateBoardModalOpen: (open, board) => set({ createBoardModalOpen: open, editingBoard: board || null }),
  setShortcutsModalOpen: (open) => set({ shortcutsModalOpen: open }),
  setBoardSwitcherModalOpen: (open) => set({ boardSwitcherModalOpen: open }),

  setDiscoverViewOpen: (open) => {
    const state = get();
    if (open) {
      const snapshot: DiscoverPreviousState = state.discoverViewOpen && state.discoverPreviousState
        ? state.discoverPreviousState
        : {
            filterView: state.filterView,
            selectedFeedId: state.selectedFeedId,
            selectedFolderId: state.selectedFolderId,
            selectedBoardId: state.selectedBoardId,
            selectedCategory: state.selectedCategory,
          };
      set({
        discoverViewOpen: true,
        discoverPreviousState: snapshot,
        selectedFeedId: null,
        selectedFolderId: null,
        selectedBoardId: null,
        selectedCategory: null,
        readerPaneOpen: false,
        filterView: 'all',
        sidebarOpen: false,
        searchQuery: '',
        searchPage: 1,
        searchTotal: 0,
        searchHasMore: false,
      });
      return;
    }

    const prev = state.discoverPreviousState;
    if (state.discoverViewOpen && prev) {
      set({
        discoverViewOpen: false,
        discoverPreviousState: null,
        filterView: prev.filterView,
        selectedFeedId: prev.selectedFeedId,
        selectedFolderId: prev.selectedFolderId,
        selectedBoardId: prev.selectedBoardId,
        selectedCategory: prev.selectedCategory,
        selectedArticle: null,
        readerPaneOpen: false,
      });
      if (prev.filterView === 'interests') {
        get().fetchInterestBoard();
      } else if (prev.filterView === 'trends') {
        get().fetchInterestTrends();
        get().fetchLearningInspector();
      } else {
        get().fetchArticles(true);
      }
    } else {
      set({ discoverViewOpen: false, discoverPreviousState: null });
    }
  },

  setSearchQuery: (query) => {
    if (!query || !query.trim()) {
      set({
        searchQuery: '',
        searchPage: 1,
        searchTotal: 0,
        searchHasMore: false,
      });
      get().fetchArticles(true);
      return;
    }
    set({
      searchQuery: query,
      searchPage: 1,
      searchTotal: 0,
      searchHasMore: false,
    });
    get().fetchArticles(true);
  },

  setSearchUnreadOnly: (unreadOnly) => {
    set({ searchUnreadOnly: unreadOnly, searchPage: 1 });
    if (get().searchQuery.trim()) {
      get().fetchArticles(true);
    }
  },

  setMobileSearchOpen: (open) => set({ mobileSearchOpen: open }),

  setOffline: (offline: boolean) => set({ isOffline: offline }),

  setSettingsModalOpen: (open, tab) =>
    set((s) => ({
      settingsModalOpen: open,
      settingsInitialTab: open ? (tab ?? 'general') : s.settingsInitialTab,
    })),

  fetchSettings: async () => {
    try {
      const settings = await api.getSettings();
      set({ settings });
    } catch (error) {
      console.warn('Failed to fetch settings:', error);
    }
  },

  updateSettings: async (payload) => {
    try {
      const updated = await api.updateSettings(payload);
      set({ settings: updated });
      useToastStore.getState().addToast({
        type: 'success',
        message: 'Settings saved',
      });
      return updated;
    } catch (error) {
      useToastStore.getState().addToast({
        type: 'error',
        message: errorMessage(error, 'Failed to update settings'),
      });
      throw error;
    }
  },

  fetchFeedsHealth: async () => {
    try {
      const feedsHealth = await api.getFeedsHealth();
      set({ feedsHealth });
    } catch (error) {
      console.warn('Failed to fetch feeds health:', error);
    }
  },

  retryFeed: async (feedId) => {
    try {
      await api.retryFeed(feedId);
      await Promise.all([
        get().fetchFeeds(),
        get().fetchFeedsHealth(),
        get().fetchStats(),
        get().fetchArticles(true),
      ]);
      useToastStore.getState().addToast({
        type: 'success',
        message: 'Feed retry queued',
      });
    } catch (error) {
      useToastStore.getState().addToast({
        type: 'error',
        message: errorMessage(error, 'Failed to retry feed'),
      });
      throw error;
    }
  },

  runMaintenance: async () => {
    try {
      const result = await api.runMaintenance();
      await Promise.all([
        get().fetchSettings(),
        get().fetchStats(),
        get().fetchFeeds(),
        get().fetchArticles(true),
      ]);
      useToastStore.getState().addToast({
        type: 'success',
        message: `Maintenance complete: pruned ${result.deleted_articles} articles, ${result.deleted_clusters} clusters, ${result.pruned_terms} terms`,
      });
      return result;
    } catch (error) {
      useToastStore.getState().addToast({
        type: 'error',
        message: errorMessage(error, 'Failed to run maintenance'),
      });
      throw error;
    }
  },

  syncOfflineActions: async () => {
    const items = await getOutboxItems();
    if (!items || items.length === 0) return;

    for (const item of items) {
      try {
        if (item.action === 'read') {
          await api.markAsRead(item.articleId);
        } else if (item.action === 'unread') {
          await api.markAsUnread(item.articleId);
        } else if (item.action === 'star') {
          await api.toggleStar(item.articleId);
        } else if (item.action === 'vote') {
          await api.voteArticle(item.articleId, item.payload?.direction ?? 1);
        }
        if (item.id) await removeOutboxItem(item.id);
      } catch (err) {
        console.warn('[Sync] Still offline, stopping outbox sync:', err);
        break;
      }
    }
  },

  markArticleRead: async (id) => {
    const state = get();
    let article = state.articles.find((a) => a.id === id);
    if (!article && state.interestGroups.length > 0) {
      for (const group of state.interestGroups) {
        const found = group.articles.find((a) => a.id === id);
        if (found) {
          article = found;
          break;
        }
      }
    }
    if (article && article.is_read) {
      return;
    }
    const wasUnread = article ? !article.is_read : true;
    const isArticleToday = article?.published_at
      ? isToday(new Date(article.published_at)) || Date.now() - new Date(article.published_at).getTime() <= 24 * 3600 * 1000
      : false;
    const isArticleForYou = article ? article.likelihood_tier === 'high' : false;

    set((s) => {
      const feedId = article?.feed_id;
      const feed = feedId ? s.feeds.find((f) => f.id === feedId) : null;
      const folderId = feed?.folder_id;

      const updatedInterestGroups =
        s.interestGroups.length > 0
          ? s.interestGroups.map((group) => {
              const containsArticle = group.articles.some((a) => a.id === id);
              if (!containsArticle) return group;
              const updatedArticles = group.articles.map((a) => (a.id === id ? { ...a, is_read: true } : a));
              const visibleCount = updatedArticles.filter((a) => !a.is_read || a.is_starred).length;
              return {
                ...group,
                article_count: visibleCount,
                articles: updatedArticles,
              };
            })
          : s.interestGroups;

      return {
        articles: s.articles.map((a) => (a.id === id ? { ...a, is_read: true } : a)),
        selectedArticle: s.selectedArticle?.id === id ? { ...s.selectedArticle, is_read: true } : s.selectedArticle,
        interestGroups: updatedInterestGroups,
        stats:
          wasUnread && s.stats
            ? {
                ...s.stats,
                unread_count: Math.max(0, s.stats.unread_count - 1),
                today_unread_count:
                  isArticleToday && s.stats.today_unread_count !== undefined
                    ? Math.max(0, s.stats.today_unread_count - 1)
                    : s.stats.today_unread_count,
                for_you_unread_count:
                  isArticleForYou && s.stats.for_you_unread_count !== undefined
                    ? Math.max(0, s.stats.for_you_unread_count - 1)
                    : s.stats.for_you_unread_count,
              }
            : s.stats,
        feeds:
          wasUnread && feedId
            ? s.feeds.map((f) =>
                f.id === feedId
                  ? {
                      ...f,
                      unread_count: Math.max(0, f.unread_count - 1),
                    }
                  : f
              )
            : s.feeds,
        folders:
          wasUnread && folderId
            ? s.folders.map((fol) =>
                fol.id === folderId
                  ? {
                      ...fol,
                      unread_count: Math.max(0, fol.unread_count - 1),
                    }
                  : fol
              )
            : s.folders,
      };
    });

    updateArticleOffline(id, { is_read: true });

    try {
      await api.markAsRead(id);
    } catch (error) {
      console.warn('[Offline] Queuing mark-read action for article', id, error);
      queueOfflineAction('read', id);
      set({ isOffline: true });
    }
  },

  markArticleUnread: async (id) => {
    const state = get();
    let article = state.articles.find((a) => a.id === id);
    if (!article && state.interestGroups.length > 0) {
      for (const group of state.interestGroups) {
        const found = group.articles.find((a) => a.id === id);
        if (found) {
          article = found;
          break;
        }
      }
    }
    if (article && !article.is_read) {
      return;
    }
    const wasRead = article ? article.is_read : false;
    const isArticleToday = article?.published_at
      ? isToday(new Date(article.published_at)) || Date.now() - new Date(article.published_at).getTime() <= 24 * 3600 * 1000
      : false;
    const isArticleForYou = article ? article.likelihood_tier === 'high' : false;

    set((s) => {
      const feedId = article?.feed_id;
      const feed = feedId ? s.feeds.find((f) => f.id === feedId) : null;
      const folderId = feed?.folder_id;

      const updatedInterestGroups =
        s.interestGroups.length > 0
          ? s.interestGroups.map((group) => {
              const containsArticle = group.articles.some((a) => a.id === id);
              if (!containsArticle) return group;
              const updatedArticles = group.articles.map((a) => (a.id === id ? { ...a, is_read: false } : a));
              const visibleCount = updatedArticles.filter((a) => !a.is_read || a.is_starred).length;
              return {
                ...group,
                article_count: visibleCount,
                articles: updatedArticles,
              };
            })
          : s.interestGroups;

      return {
        articles: s.articles.map((a) => (a.id === id ? { ...a, is_read: false } : a)),
        selectedArticle: s.selectedArticle?.id === id ? { ...s.selectedArticle, is_read: false } : s.selectedArticle,
        interestGroups: updatedInterestGroups,
        stats:
          wasRead && s.stats
            ? {
                ...s.stats,
                unread_count: s.stats.unread_count + 1,
                today_unread_count:
                  isArticleToday && s.stats.today_unread_count !== undefined
                    ? s.stats.today_unread_count + 1
                    : s.stats.today_unread_count,
                for_you_unread_count:
                  isArticleForYou && s.stats.for_you_unread_count !== undefined
                    ? s.stats.for_you_unread_count + 1
                    : s.stats.for_you_unread_count,
              }
            : s.stats,
        feeds:
          wasRead && feedId
            ? s.feeds.map((f) =>
                f.id === feedId
                  ? {
                      ...f,
                      unread_count: f.unread_count + 1,
                    }
                  : f
              )
            : s.feeds,
        folders:
          wasRead && folderId
            ? s.folders.map((fol) =>
                fol.id === folderId
                  ? {
                      ...fol,
                      unread_count: fol.unread_count + 1,
                    }
                  : fol
              )
            : s.folders,
      };
    });

    updateArticleOffline(id, { is_read: false });

    try {
      await api.markAsUnread(id);
    } catch (error) {
      console.warn('[Offline] Queuing mark-unread action for article', id, error);
      queueOfflineAction('unread', id);
      set({ isOffline: true });
    }
  },

  openArticleWebsite: async (id, url) => {
    if (typeof window !== 'undefined' && url) {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
    await get().markArticleRead(id);
    try {
      await api.openArticle(id);
    } catch (error) {
      console.warn('Failed to report openArticle to backend:', error);
    }
  },

  toggleArticleStar: async (id) => {
    let nextStarred = false;
    set((s) => {
      let article = s.articles.find((a) => a.id === id) || (s.selectedArticle?.id === id ? s.selectedArticle : null);
      if (!article && s.interestGroups.length > 0) {
        for (const group of s.interestGroups) {
          const found = group.articles?.find((a) => a.id === id);
          if (found) {
            article = found;
            break;
          }
        }
      }
      nextStarred = article ? !article.is_starred : false;
      return {
        articles:
          s.filterView === 'starred' && !nextStarred
            ? s.articles.filter((a) => a.id !== id)
            : s.articles.map((a) => (a.id === id ? { ...a, is_starred: nextStarred } : a)),
        selectedArticle: s.selectedArticle?.id === id ? { ...s.selectedArticle, is_starred: nextStarred } : s.selectedArticle,
        interestGroups:
          s.interestGroups.length > 0
            ? s.interestGroups.map((group) => {
                const updatedArticles = group.articles.map((a) => (a.id === id ? { ...a, is_starred: nextStarred } : a));
                const visibleCount = updatedArticles.filter((a) => !a.is_read || a.is_starred).length;
                return {
                  ...group,
                  article_count: visibleCount,
                  articles: updatedArticles,
                };
              })
            : s.interestGroups,
        stats: s.stats
          ? {
              ...s.stats,
              starred_count: nextStarred ? (s.stats.starred_count || 0) + 1 : Math.max(0, (s.stats.starred_count || 1) - 1),
            }
          : s.stats,
      };
    });

    updateArticleOffline(id, { is_starred: nextStarred });

    try {
      await api.toggleStar(id);
    } catch (error) {
      console.warn('[Offline] Queuing toggle-star action for article', id, error);
      queueOfflineAction('star', id);
      set({ isOffline: true });
    }
  },

  voteArticle: async (id, direction) => {
    set((s) => ({
      articles: s.articles.map((a) => (a.id === id ? { ...a, user_vote: direction } : a)),
      selectedArticle: s.selectedArticle?.id === id ? { ...s.selectedArticle, user_vote: direction } : s.selectedArticle,
      interestGroups:
        s.interestGroups.length > 0
          ? s.interestGroups.map((group) => ({
              ...group,
              articles: group.articles.map((a) => (a.id === id ? { ...a, user_vote: direction } : a)),
            }))
          : s.interestGroups,
    }));

    updateArticleOffline(id, { user_vote: direction });

    try {
      await api.voteArticle(id, direction);
    } catch (error) {
      console.warn('[Offline] Queuing vote action for article', id, error);
      queueOfflineAction('vote', id, { direction });
      set({ isOffline: true });
    }
  },

  markAllAsRead: async (olderThan?: '1d' | '1w' | 'all') => {
    const { selectedFeedId, selectedFolderId, filterView, searchQuery, selectedCategory } = get();
    try {
      const normalizedFilterView = filterView === 'for-you' ? 'for_you' : filterView;
      const res = await api.markAllRead({
        ...(selectedFeedId ? { feed_id: selectedFeedId } : {}),
        ...(selectedFolderId ? { folder_id: selectedFolderId } : {}),
        ...(olderThan ? { older_than: olderThan } : {}),
        ...(normalizedFilterView ? { filter_view: normalizedFilterView } : {}),
        ...(searchQuery.trim() ? { search_query: searchQuery.trim() } : {}),
        ...(selectedCategory ? { category: selectedCategory } : {}),
      });

      const now = Date.now();
      const oneDayAgo = now - 24 * 60 * 60 * 1000;
      const oneWeekAgo = now - 7 * 24 * 60 * 60 * 1000;

      set((s) => ({
        articles: s.articles.map((a) => {
          if (!a.published_at) return { ...a, is_read: true };
          const pubTime = new Date(a.published_at).getTime();
          if (olderThan === '1d' && pubTime < oneDayAgo) return { ...a, is_read: true };
          if (olderThan === '1w' && pubTime < oneWeekAgo) return { ...a, is_read: true };
          if (!olderThan || olderThan === 'all') return { ...a, is_read: true };
          return a;
        }),
        interestGroups:
          s.interestGroups.length > 0
            ? s.interestGroups.map((group) => {
                const updatedArticles = group.articles.map((a) => {
                  if (!a.published_at) return { ...a, is_read: true };
                  const pubTime = new Date(a.published_at).getTime();
                  if (olderThan === '1d' && pubTime < oneDayAgo) return { ...a, is_read: true };
                  if (olderThan === '1w' && pubTime < oneWeekAgo) return { ...a, is_read: true };
                  if (!olderThan || olderThan === 'all') return { ...a, is_read: true };
                  return a;
                });
                const unreadCount = updatedArticles.filter((a) => !a.is_read).length;
                return {
                  ...group,
                  article_count: unreadCount,
                  articles: updatedArticles,
                };
              })
            : s.interestGroups,
        selectedArticle: s.selectedArticle
          ? {
              ...s.selectedArticle,
              is_read: (() => {
                if (!olderThan || olderThan === 'all') return true;
                if (!s.selectedArticle.published_at) return true;
                const pubTime = new Date(s.selectedArticle.published_at).getTime();
                if (olderThan === '1d' && pubTime < oneDayAgo) return true;
                if (olderThan === '1w' && pubTime < oneWeekAgo) return true;
                return s.selectedArticle.is_read;
              })(),
            }
          : null,
      }));

      const fetchList = [get().fetchFeeds(), get().fetchStats()];
      if (get().filterView === 'interests') {
        fetchList.push(get().fetchInterestBoard());
      } else {
        fetchList.push(get().fetchArticles(true));
      }
      await Promise.all(fetchList);

      const count = res?.marked_count ?? res?.article_ids?.length ?? 0;
      const undoIds = res?.article_ids ?? [];
      if (count > 0) {
        useToastStore.getState().addToast({
          type: 'success',
          message: `Marked ${count} ${count === 1 ? 'article' : 'articles'} as read`,
          ...(undoIds.length > 0
            ? {
                actionLabel: 'Undo',
                onAction: async () => {
                  try {
                    await api.markUnreadBatch(undoIds);
                    await Promise.all([
                      get().fetchFeeds(),
                      get().fetchStats(),
                      get().filterView === 'interests' ? get().fetchInterestBoard() : get().fetchArticles(true),
                    ]);
                    useToastStore.getState().addToast({
                      type: 'info',
                      message: `Restored ${undoIds.length} unread ${undoIds.length === 1 ? 'article' : 'articles'}`,
                    });
                  } catch (undoErr) {
                    useToastStore.getState().addToast({
                      type: 'error',
                      message: errorMessage(undoErr, 'Failed to undo mark as read'),
                    });
                  }
                },
              }
            : {}),
        });
      } else {
        useToastStore.getState().addToast({
          type: 'info',
          message: 'No matching unread articles to mark as read',
        });
      }
    } catch (error) {
      console.error('Failed to mark all as read:', error);
      useToastStore.getState().addToast({
        type: 'error',
        message: errorMessage(error, 'Failed to mark articles as read'),
      });
    }
  },

  addFeed: async (url, folderId) => {
    try {
      await api.addFeed(url, folderId);
      await Promise.all([get().fetchFeeds(), get().fetchFeedsHealth(), get().fetchStats()]);
      set({ addFeedModalOpen: false });
      useToastStore.getState().addToast({
        type: 'success',
        message: 'Feed added successfully',
      });
    } catch (error) {
      console.error('Failed to add feed:', error);
      useToastStore.getState().addToast({
        type: 'error',
        message: errorMessage(error, 'Failed to add feed'),
      });
      throw error;
    }
  },

  updateFeed: async (id, payload) => {
    try {
      await api.updateFeed(id, payload);
      await Promise.all([get().fetchFeeds(), get().fetchFeedsHealth()]);
    } catch (error) {
      console.error('Failed to update feed:', error);
      useToastStore.getState().addToast({
        type: 'error',
        message: errorMessage(error, 'Failed to update feed'),
      });
      throw error;
    }
  },

  updateFeedFolder: async (feedId, folderId) => {
    set((s) => {
      const newFeeds = s.feeds.map((f) => (f.id === feedId ? { ...f, folder_id: folderId } : f));
      return {
        feeds: newFeeds,
        targetFeedForFolder:
          s.targetFeedForFolder?.id === feedId ? { ...s.targetFeedForFolder, folder_id: folderId } : s.targetFeedForFolder,
      };
    });

    try {
      await api.updateFeed(feedId, { folder_id: folderId });
      await get().fetchFeeds();
    } catch (error) {
      console.error('Failed to update feed folder:', error);
      await get().fetchFeeds();
      throw error;
    }
  },

  updateFeedTitle: async (id, title) => {
    try {
      await api.updateFeed(id, { title });
      await get().fetchFeeds();
    } catch (error) {
      console.error('Failed to update feed title:', error);
      throw error;
    }
  },

  createFolder: async (name) => {
    try {
      const folder = await api.createFolder(name);
      await get().fetchFeeds();
      return folder;
    } catch (error) {
      console.error('Failed to create folder:', error);
      throw error;
    }
  },

  updateFolder: async (id, dataOrName) => {
    try {
      await api.updateFolder(id, dataOrName);
      await get().fetchFeeds();
    } catch (error) {
      console.error('Failed to update folder:', error);
      useToastStore.getState().addToast({
        type: 'error',
        message: errorMessage(error, 'Failed to update category'),
      });
      throw error;
    }
  },

  deleteFolder: async (id) => {
    try {
      await api.deleteFolder(id);
      if (get().selectedFolderId === id) {
        set({ selectedFolderId: null, filterView: 'for-you' });
      }
      await Promise.all([get().fetchFeeds(), get().fetchArticles(true), get().fetchStats()]);
    } catch (error) {
      console.error('Failed to delete folder:', error);
      throw error;
    }
  },

  deleteFeed: async (id) => {
    try {
      await api.deleteFeed(id);
      if (get().selectedFeedId === id) {
        set({ selectedFeedId: null, filterView: 'for-you' });
      }
      await Promise.all([get().fetchFeeds(), get().fetchFeedsHealth(), get().fetchArticles(true), get().fetchStats()]);
    } catch (error) {
      console.error('Failed to delete feed:', error);
      throw error;
    }
  },

  refreshFeed: async (id) => {
    try {
      await api.refreshFeed(id);
      await Promise.all([get().fetchFeeds(), get().fetchFeedsHealth(), get().fetchArticles(true), get().fetchStats()]);
      useToastStore.getState().addToast({
        type: 'success',
        message: 'Feed refreshed',
      });
    } catch (error) {
      console.error('Failed to refresh feed:', error);
      useToastStore.getState().addToast({
        type: 'error',
        message: errorMessage(error, 'Failed to refresh feed'),
      });
    }
  },

  refreshFolder: async (id) => {
    set({ isRefreshing: true });
    try {
      await api.refreshFolder(id);
      await Promise.all([get().fetchFeeds(), get().fetchFeedsHealth(), get().fetchStats(), get().fetchArticles(true)]);
      useToastStore.getState().addToast({
        type: 'success',
        message: 'Category feeds refreshed',
      });
    } catch (error) {
      console.error('Failed to refresh category feeds:', error);
      useToastStore.getState().addToast({
        type: 'error',
        message: errorMessage(error, 'Failed to refresh category feeds'),
      });
    } finally {
      set({ isRefreshing: false });
    }
  },

  refreshAllFeeds: async () => {
    set({ isRefreshing: true });
    try {
      await api.refreshAllFeeds();
      await new Promise((r) => setTimeout(r, 600));
      const fetchList = [get().fetchFeeds(), get().fetchFeedsHealth(), get().fetchStats()];
      if (get().filterView === 'interests') {
        fetchList.push(get().fetchInterestBoard());
      } else {
        fetchList.push(get().fetchArticles(true));
      }
      await Promise.all(fetchList);
      useToastStore.getState().addToast({
        type: 'success',
        message: 'All feeds refreshed',
      });
    } catch (error) {
      console.error('Failed to refresh feeds:', error);
      useToastStore.getState().addToast({
        type: 'error',
        message: errorMessage(error, 'Failed to refresh feeds'),
      });
    } finally {
      set({ isRefreshing: false });
    }
  },

  navigateArticle: (direction) => {
    const { articles, selectedArticle } = get();
    let articleList = articles;
    if (articleList.length === 0 && get().filterView === 'interests') {
      articleList = get().interestGroups.flatMap((g) => g.articles);
    }
    if (articleList.length === 0) return;

    if (!selectedArticle) {
      get().selectArticle(articleList[0]);
      return;
    }

    const currentIndex = articleList.findIndex((a) => a.id === selectedArticle.id);
    if (currentIndex === -1) return;

    if (direction === 'next' && currentIndex < articleList.length - 1) {
      get().selectArticle(articleList[currentIndex + 1]);
    } else if (direction === 'prev' && currentIndex > 0) {
      get().selectArticle(articleList[currentIndex - 1]);
    }
  },

  importOpml: async (file) => {
    try {
      await api.importOpml(file);
      await Promise.all([get().fetchFeeds(), get().fetchFeedsHealth(), get().fetchArticles(true)]);
      set({ addFeedModalOpen: false });
    } catch (error) {
      console.error('Failed to import OPML:', error);
      throw error;
    }
  },

  seedFeeds: async () => {
    try {
      await api.seedFeeds();
      await Promise.all([get().fetchFeeds(), get().fetchFeedsHealth(), get().fetchArticles(true)]);
      set({ addFeedModalOpen: false });
    } catch (error) {
      console.error('Failed to seed feeds:', error);
      throw error;
    }
  },

  fetchBoards: async () => {
    try {
      const data = await api.getBoards();
      const boardsList = Array.isArray(data) ? data : data.boards || [];
      set({ boards: boardsList });
    } catch (error) {
      console.warn('Failed to fetch boards:', error);
    }
  },

  createBoard: async (name, description) => {
    const newBoard = await api.createBoard(name, description);
    set((s) => ({ boards: [...s.boards, newBoard] }));
    return newBoard;
  },

  updateBoard: async (id, nameOrPayload, description, position) => {
    const updated = await api.updateBoard(id, nameOrPayload, description, position);
    set((s) => ({
      boards: s.boards
        .map((b) => (b.id === id ? { ...b, ...updated } : b))
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0)),
    }));
  },

  deleteBoard: async (id) => {
    await api.deleteBoard(id);
    const wasSelected = get().selectedBoardId === id;
    set((s) => ({
      boards: s.boards.filter((b) => b.id !== id),
      selectedBoardId: s.selectedBoardId === id ? null : s.selectedBoardId,
    }));
    if (wasSelected) {
      get().setFilterView('all');
    }
  },

  saveArticleToBoard: async (boardId, articleId, note) => {
    await api.saveArticleToBoard(boardId, articleId, note);
    set((s) => ({
      boards: s.boards.map((b) => (b.id === boardId ? { ...b, article_count: b.article_count + 1 } : b)),
    }));
    if (get().selectedBoardId === boardId) {
      get().fetchArticles(false);
    }
  },

  removeArticleFromBoard: async (boardId, articleId) => {
    await api.removeArticleFromBoard(boardId, articleId);
    set((s) => {
      const shouldClear = s.selectedArticle?.id === articleId && s.selectedBoardId === boardId;
      return {
        boards: s.boards.map((b) => (b.id === boardId ? { ...b, article_count: Math.max(0, b.article_count - 1) } : b)),
        articles: s.selectedBoardId === boardId ? s.articles.filter((a) => a.id !== articleId) : s.articles,
        selectedArticle: shouldClear ? null : s.selectedArticle,
        readerPaneOpen: shouldClear ? false : s.readerPaneOpen,
      };
    });
  },

  updateBoardArticleNote: async (boardId, articleId, note) => {
    await api.updateBoardArticleNote(boardId, articleId, note);
    set((s) => ({
      articles: s.articles.map((a) => (a.id === articleId ? { ...a, board_note: note } : a)),
      selectedArticle: s.selectedArticle?.id === articleId ? { ...s.selectedArticle, board_note: note } : s.selectedArticle,
    }));
  },
}));
