import type {
  AppSettings,
  AppSettingsUpdate,
  Article,
  ArticleBoardsResponse,
  ArticleListResponse,
  ArticleQueryParams,
  Board,
  Feed,
  FeedHealthResponse,
  Folder,
  InterestBoardResponse,
  InterestTrendsResponse,
  LearningInspectorResponse,
  MaintenanceResult,
  MarkAllReadParams,
  MarkAllReadResponse,
  SearchArticlesOptions,
  SearchResponse,
  Stats,
} from '../types';

const API_BASE = '/api';

// Optional API key held strictly in memory (never persisted to localStorage)
let runtimeApiKey: string | null = resolveInitialApiKey();

function resolveInitialApiKey(): string | null {
  if (typeof window !== 'undefined') {
    const tokenParam = new URLSearchParams(window.location.search).get('token');
    if (tokenParam && tokenParam.trim()) {
      return tokenParam.trim();
    }
  }
  const envKey = (import.meta.env as Record<string, string | undefined>)?.VITE_FEEDA_API_KEY;
  if (envKey && envKey.trim()) {
    return envKey.trim();
  }
  return null;
}

export function setApiKey(key: string | null): void {
  runtimeApiKey = key && key.trim() ? key.trim() : null;
}

export function getApiKey(): string | null {
  return runtimeApiKey;
}

function buildHeaders(extra?: HeadersInit, includeJsonContentType = true): Headers {
  const headers = new Headers(extra);
  if (includeJsonContentType && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (runtimeApiKey && !headers.has('X-API-Key')) {
    headers.set('X-API-Key', runtimeApiKey);
  }
  return headers;
}

async function request<T>(endpoint: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers: buildHeaders(options?.headers, true),
  });

  if (!response.ok) {
    let errorMsg = `API Error: ${response.status} ${response.statusText}`.trim();
    try {
      const errorData = await response.json();
      if (errorData?.detail) {
        errorMsg = typeof errorData.detail === 'string'
          ? errorData.detail
          : JSON.stringify(errorData.detail);
      }
    } catch {
      // Non-JSON error response
    }
    const err = new Error(errorMsg) as Error & { status?: number };
    err.status = response.status;
    throw err;
  }

  // Handle empty responses
  if (response.status === 204 || response.headers.get('content-length') === '0') {
    return {} as T;
  }

  return response.json();
}

export interface FeedUpdatePayload {
  title?: string;
  url?: string;
  folder_id?: number | null;
  poll_interval_minutes?: number;
  is_paused?: boolean;
}

export interface FolderUpdatePayload {
  name?: string;
  position?: number;
}

export interface BoardUpdatePayload {
  name?: string;
  description?: string;
  position?: number;
}

export interface BoardArticlesParams {
  sort?: 'date_added' | 'date';
  page?: number;
  limit?: number;
}

function markAllRead(params: MarkAllReadParams): Promise<MarkAllReadResponse>;
function markAllRead(
  feedId?: number,
  folderId?: number,
  olderThan?: '1d' | '1w' | 'all'
): Promise<MarkAllReadResponse>;
function markAllRead(
  paramsOrFeedId?: MarkAllReadParams | number,
  folderId?: number,
  olderThan?: '1d' | '1w' | 'all'
): Promise<MarkAllReadResponse> {
  const rawBody: MarkAllReadParams =
    typeof paramsOrFeedId === 'object' && paramsOrFeedId !== null
      ? paramsOrFeedId
      : {
          ...(paramsOrFeedId ? { feed_id: paramsOrFeedId } : {}),
          ...(folderId ? { folder_id: folderId } : {}),
          ...(olderThan ? { older_than: olderThan } : {}),
        };

  const body: Record<string, string | number> = {};
  Object.entries(rawBody).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      body[key] = value;
    }
  });

  return request<MarkAllReadResponse>('/articles/mark-all-read', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export const api = {
  setApiKey,
  getApiKey,

  // Feeds
  getFeeds: () => request<{ feeds: Feed[]; folders: Folder[] }>('/feeds'),
  getFeedsHealth: () => request<FeedHealthResponse>('/feeds/health'),
  searchFeeds: (query: string) =>
    request<{ results: any[] }>(`/feeds/search?q=${encodeURIComponent(query)}`),
  getFeedSuggestions: (seed?: number) => {
    const q = seed !== undefined ? `?refresh=${encodeURIComponent(seed.toString())}` : '';
    return request<{ suggestions: any[]; topics: string[] }>(`/feeds/suggestions${q}`);
  },
  addFeed: (url: string, folderId?: number) =>
    request<Feed>('/feeds', {
      method: 'POST',
      body: JSON.stringify({ url, folder_id: folderId }),
    }),
  updateFeed: (id: number, payload: FeedUpdatePayload) =>
    request<Feed>(`/feeds/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteFeed: (id: number) => request<void>(`/feeds/${id}`, { method: 'DELETE' }),
  retryFeed: (feedId: number) =>
    request<{ status: string; feed_id: number }>(`/feeds/${feedId}/retry`, { method: 'POST' }),
  refreshFeed: (id: number) => request<void>(`/feeds/${id}/refresh`, { method: 'POST' }),
  refreshAllFeeds: async (includePaused?: boolean) => {
    const q = includePaused ? '?include_paused=true' : '';
    try {
      return await request<{ status: string; count?: number }>(`/feeds/refresh-all${q}`, { method: 'POST' });
    } catch {
      const { feeds } = await api.getFeeds();
      const targetFeeds = includePaused ? feeds : feeds.filter(f => !f.is_paused);
      await Promise.allSettled(targetFeeds.map(f => api.refreshFeed(f.id)));
      return { status: 'refreshing', count: targetFeeds.length };
    }
  },

  // Folders (backend supports PUT and PATCH for /api/folders/{folder_id})
  getFolders: () => request<Folder[]>('/folders'),
  createFolder: (name: string) =>
    request<Folder>('/folders', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  updateFolder: (id: number, dataOrName: string | FolderUpdatePayload) => {
    const payload: FolderUpdatePayload = typeof dataOrName === 'string'
      ? { name: dataOrName }
      : dataOrName;
    return request<Folder>(`/folders/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },
  deleteFolder: (id: number) => request<void>(`/folders/${id}`, { method: 'DELETE' }),
  refreshFolder: (id: number) =>
    request<{ status: string; count: number }>(`/folders/${id}/refresh`, { method: 'POST' }),

  // Boards (backend uses PUT for /api/boards/{board_id})
  getBoards: () => request<{ boards: Board[] }>('/boards'),
  createBoard: (name: string, description?: string) =>
    request<Board>('/boards', {
      method: 'POST',
      body: JSON.stringify({ name, description }),
    }),
  updateBoard: (
    id: number,
    nameOrPayload?: string | BoardUpdatePayload,
    description?: string,
    position?: number
  ) => {
    const payload: BoardUpdatePayload =
      typeof nameOrPayload === 'object' && nameOrPayload !== null
        ? nameOrPayload
        : {
            ...(nameOrPayload !== undefined ? { name: nameOrPayload } : {}),
            ...(description !== undefined ? { description } : {}),
            ...(position !== undefined ? { position } : {}),
          };
    return request<Board>(`/boards/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },
  deleteBoard: (id: number) => request<void>(`/boards/${id}`, { method: 'DELETE' }),
  getBoardArticles: (boardId: number, params?: BoardArticlesParams | 'date_added' | 'date') => {
    const resolved: BoardArticlesParams =
      typeof params === 'string' ? { sort: params } : (params ?? {});
    const searchParams = new URLSearchParams();
    if (resolved.sort !== undefined) searchParams.append('sort', resolved.sort);
    if (resolved.page !== undefined) searchParams.append('page', resolved.page.toString());
    if (resolved.limit !== undefined) searchParams.append('limit', resolved.limit.toString());
    const qs = searchParams.toString();
    return request<ArticleListResponse>(`/boards/${boardId}/articles${qs ? `?${qs}` : ''}`);
  },
  saveArticleToBoard: (boardId: number, articleId: number, note?: string) =>
    request<void>(`/boards/${boardId}/articles`, {
      method: 'POST',
      body: JSON.stringify({ article_id: articleId, note }),
    }),
  removeArticleFromBoard: (boardId: number, articleId: number) =>
    request<void>(`/boards/${boardId}/articles/${articleId}`, { method: 'DELETE' }),
  updateBoardArticleNote: (boardId: number, articleId: number, note: string) =>
    request<void>(`/boards/${boardId}/articles/${articleId}/note`, {
      method: 'PUT',
      body: JSON.stringify({ note }),
    }),
  getArticleBoards: (articleId: number) =>
    request<ArticleBoardsResponse>(`/articles/${articleId}/boards`),

  // Articles
  getArticles: (params: ArticleQueryParams & { signal?: AbortSignal }) => {
    const { signal, ...queryParams } = params;
    const searchParams = new URLSearchParams();
    Object.entries(queryParams).forEach(([key, value]) => {
      if (value !== undefined && value !== null) {
        searchParams.append(key, value.toString());
      }
    });
    return request<ArticleListResponse>(`/articles?${searchParams.toString()}`, { signal });
  },
  getForYouArticles: (
    page?: number,
    limit?: number,
    is_read?: boolean | string,
    sort?: 'date' | 'score',
    signal?: AbortSignal
  ) => {
    const searchParams = new URLSearchParams();
    if (page !== undefined) searchParams.append('page', page.toString());
    if (limit !== undefined) searchParams.append('limit', limit.toString());
    if (is_read !== undefined) {
      searchParams.append('is_read', is_read.toString());
    } else {
      searchParams.append('is_read', 'all');
    }
    if (sort !== undefined) {
      searchParams.append('sort', sort);
    }
    return request<ArticleListResponse>(`/articles/for-you?${searchParams.toString()}`, { signal });
  },
  getArticle: (id: number) => request<Article>(`/articles/${id}`),
  getInterestBoard: (maxGroups?: number) => {
    const q = maxGroups ? `?max_groups=${maxGroups}` : '';
    return request<InterestBoardResponse>(`/articles/interest-board${q}`);
  },
  searchArticles: (query: string, options?: SearchArticlesOptions) => {
    const searchParams = new URLSearchParams({ q: query });
    if (options?.page !== undefined) searchParams.append('page', options.page.toString());
    if (options?.limit !== undefined) searchParams.append('limit', options.limit.toString());
    if (options?.feed_id !== undefined) searchParams.append('feed_id', options.feed_id.toString());
    if (options?.folder_id !== undefined) searchParams.append('folder_id', options.folder_id.toString());
    if (options?.category !== undefined) searchParams.append('category', options.category);
    if (options?.unread_only !== undefined) searchParams.append('unread_only', options.unread_only.toString());
    return request<SearchResponse>(`/articles/search?${searchParams.toString()}`, {
      signal: options?.signal,
    });
  },

  // Actions
  openArticle: async (id: number) => {
    try {
      return await request<{ status: string; article_id?: number }>(`/articles/${id}/open`, {
        method: 'POST',
      });
    } catch {
      return await request<{ status: string; article_id?: number }>(`/articles/${id}/interact`, {
        method: 'POST',
        body: JSON.stringify({ action: 'open_website', dwell_time: 0 }),
      });
    }
  },
  markAsRead: (id: number) => request<void>(`/articles/${id}/read`, { method: 'POST' }),
  markAsUnread: (id: number) => request<void>(`/articles/${id}/unread`, { method: 'POST' }),
  markUnreadBatch: (articleIds: number[]) =>
    request<{ status: string; unmarked_count?: number }>('/articles/mark-unread-batch', {
      method: 'POST',
      body: JSON.stringify({ article_ids: articleIds }),
    }),
  toggleStar: (id: number) => request<void>(`/articles/${id}/star`, { method: 'POST' }),
  voteArticle: (id: number, direction: 1 | 0 | -1) =>
    request<void>(`/articles/${id}/vote`, {
      method: 'POST',
      body: JSON.stringify({ direction }),
    }),
  logInteraction: (id: number, action: string, dwellTime?: number) =>
    request<void>(`/articles/${id}/interact`, {
      method: 'POST',
      body: JSON.stringify({ action, dwell_time: dwellTime }),
    }),
  markAllRead,

  // Settings & Maintenance
  getSettings: () => request<AppSettings>('/settings'),
  updateSettings: (payload: AppSettingsUpdate) =>
    request<AppSettings>('/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  runMaintenance: () =>
    request<MaintenanceResult>('/maintenance/run', { method: 'POST' }),

  // OPML & System
  importOpml: async (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    const response = await fetch(`${API_BASE}/feeds/opml/import`, {
      method: 'POST',
      headers: buildHeaders(undefined, false),
      body: formData,
    });
    if (!response.ok) {
      let errorMsg = response.statusText;
      try {
        const errorData = await response.json();
        if (errorData.detail) errorMsg = errorData.detail;
      } catch {
        // Ignore parse error
      }
      throw new Error(errorMsg);
    }
    return response.json() as Promise<{ imported_feeds: number; imported_folders: number; skipped_feeds: number }>;
  },
  exportOpmlUrl: () => `${API_BASE}/feeds/opml/export`,
  seedFeeds: () => request<any>('/feeds/seed', { method: 'POST' }),

  // Stats
  getStats: () => request<Stats>('/stats'),
  getHealth: () => request<{ status: string; version: string }>('/health'),

  // Analytics & Learning Insights
  getInterestTrends: (period?: string) =>
    request<InterestTrendsResponse>(`/analytics/interest-trends?period=${encodeURIComponent(period || '7d')}`),
  getLearningInspector: (limit?: number) =>
    request<LearningInspectorResponse>(`/analytics/learning-inspector?limit=${limit || 30}`),
  seedDemoActivity: () =>
    request<{ status: string; message: string }>('/analytics/seed-demo-activity', { method: 'POST' }),
};
