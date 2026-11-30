import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  ExternalLink,
  ThumbsUp,
  ThumbsDown,
  CheckCircle,
  Circle,
  ChevronLeft,
  ChevronRight,
  X,
  FolderPlus,
  FolderKanban,
  StickyNote,
  Pencil,
  Layers,
  Sparkles,
  Headphones,
  Rss,
  Maximize2,
  Minimize2,
  PanelRightClose,
} from 'lucide-react';
import { format } from 'date-fns';
import { useAppStore } from '../stores/appStore';
import { useDwellTime } from '../hooks/useDwellTime';
import { api } from '../api/client';
import { sanitizeArticleHtml } from '../utils/sanitize';
import { getSafeHttpUrl } from '../utils/url';
import type { BoardMembership } from '../types';

function parseStorySignatureEntities(signature?: string | null): string[] {
  if (!signature) return [];
  const parts = signature.split('|');
  for (const part of parts) {
    const colonIdx = part.indexOf(':');
    if (colonIdx === -1) continue;
    const key = part.slice(0, colonIdx).trim().toLowerCase();
    const val = part.slice(colonIdx + 1).trim();
    if (key === 'entity' && val) {
      return val
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 8);
    }
  }
  return [];
}

export function ArticleReader() {
  const {
    articles,
    interestGroups,
    filterView,
    selectedArticle,
    readerPaneOpen,
    readerExpanded,
    minimizeReader,
    closeReader,
    toggleReaderExpanded,
    navigateArticle,
    markArticleRead,
    markArticleUnread,
    toggleArticleStar,
    voteArticle,
    openArticleWebsite,
    setSaveToBoardModalOpen,
    saveToBoardModalOpen,
  } = useAppStore();

  const contentRef = useRef<HTMLDivElement>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const [boardsState, setBoardsState] = useState<{
    articleId: number | null;
    boards: BoardMembership[];
  }>({ articleId: null, boards: [] });
  const [failedFaviconKey, setFailedFaviconKey] = useState<string | null>(null);

  useDwellTime(readerPaneOpen ? selectedArticle?.id : undefined);

  const handleMinimize = () => {
    if (typeof window !== 'undefined' && window.history.state?.feedaModal === 'article') {
      window.history.back();
    } else {
      minimizeReader();
    }
  };

  const handleClose = () => {
    closeReader();
  };

  // Scroll to top and fetch article boards when article changes
  useEffect(() => {
    if (contentRef.current) {
      contentRef.current.scrollTop = 0;
    }

    if (!selectedArticle) return;

    const targetId = selectedArticle.id;
    let isMounted = true;
    api
      .getArticleBoards(targetId)
      .then((res) => {
        if (isMounted) {
          setBoardsState({ articleId: targetId, boards: res.boards || [] });
        }
      })
      .catch(() => {
        if (isMounted) {
          setBoardsState({ articleId: targetId, boards: [] });
        }
      });

    return () => {
      isMounted = false;
    };
  }, [selectedArticle, saveToBoardModalOpen]);

  const articleBoards = useMemo(() => {
    if (!selectedArticle || boardsState.articleId !== selectedArticle.id) {
      return [];
    }
    return boardsState.boards;
  }, [boardsState, selectedArticle]);

  const sanitizedBodyHtml = useMemo(() => {
    if (!selectedArticle) return '';
    const rawHtml = selectedArticle.content || selectedArticle.summary || '';
    return sanitizeArticleHtml(rawHtml);
  }, [selectedArticle]);

  const signatureEntities = useMemo(() => {
    return parseStorySignatureEntities(selectedArticle?.story_signature);
  }, [selectedArticle?.story_signature]);

  const safeAudioUrl = useMemo(() => {
    return getSafeHttpUrl(selectedArticle?.audio_url);
  }, [selectedArticle?.audio_url]);

  const { hasPrev, hasNext } = useMemo(() => {
    if (!selectedArticle) return { hasPrev: false, hasNext: false };
    const list =
      articles.length > 0
        ? articles
        : filterView === 'interests'
          ? interestGroups.flatMap((g) => g.articles)
          : [];
    const idx = list.findIndex((a) => a.id === selectedArticle.id);
    if (idx === -1) return { hasPrev: false, hasNext: false };
    return {
      hasPrev: idx > 0,
      hasNext: idx < list.length - 1,
    };
  }, [articles, interestGroups, filterView, selectedArticle]);

  if (!selectedArticle) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-gray-500 h-full">
        <div className="w-16 h-16 mb-4 rounded-full bg-gray-800 flex items-center justify-center">
          <CheckCircle size={32} className="text-gray-600" />
        </div>
        <p className="text-lg font-medium text-gray-400">No article selected</p>
        <p className="text-sm mt-2">Select an article from the list to start reading</p>
        <div className="mt-8 text-xs text-gray-600 space-y-1 text-center">
          <p>Keyboard shortcuts:</p>
          <p>
            <kbd className="bg-gray-800 px-1.5 py-0.5 rounded">j</kbd> /{' '}
            <kbd className="bg-gray-800 px-1.5 py-0.5 rounded">k</kbd> to navigate
          </p>
          <p>
            <kbd className="bg-gray-800 px-1.5 py-0.5 rounded">m</kbd> to toggle read
          </p>
          <p>
            <kbd className="bg-gray-800 px-1.5 py-0.5 rounded">s</kbd> to star
          </p>
        </div>
      </div>
    );
  }

  const publishedDate = selectedArticle.published_at
    ? format(new Date(selectedArticle.published_at), 'PPP at p')
    : '';

  const faviconRaw = selectedArticle.feed_favicon_url?.trim() || '';
  const isSafeFavicon = Boolean(
    faviconRaw && (getSafeHttpUrl(faviconRaw) || faviconRaw.startsWith('/'))
  );
  const faviconKey = `${selectedArticle.id}:${faviconRaw}`;
  const showFavicon = isSafeFavicon && failedFaviconKey !== faviconKey;

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) {
      touchStartRef.current = null;
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target?.closest('audio, pre, table, input, textarea, button, a')) {
      touchStartRef.current = null;
      return;
    }
    const touch = e.touches[0];
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || e.changedTouches.length !== 1) return;

    const selectedText = typeof window !== 'undefined' ? window.getSelection()?.toString() : '';
    if (selectedText && selectedText.trim().length > 0) return;

    const touch = e.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;

    if (Math.abs(dx) > 75 && Math.abs(dy) < 40) {
      if (dx < 0 && hasNext) {
        navigateArticle('next');
      } else if (dx > 0 && hasPrev) {
        navigateArticle('prev');
      }
    }
  };

  return (
    <div className="flex flex-col h-full w-full relative bg-gray-950">
      {/* Toolbar */}
      <div className="flex items-center gap-1.5 sm:gap-2 px-3 py-2.5 border-b border-gray-800/80 bg-gray-950/90 backdrop-blur-md shrink-0">
        {/* Mobile / Tablet Minimize Button */}
        <button
          onClick={handleMinimize}
          className="lg:hidden p-1.5 -ml-1 text-gray-400 hover:text-gray-100 hover:bg-gray-800 rounded-md transition-colors"
          title="Minimize reading mode"
          aria-label="Minimize reading mode"
        >
          <ChevronLeft size={22} />
        </button>

        <button
          onClick={() =>
            selectedArticle.is_read
              ? markArticleUnread(selectedArticle.id)
              : markArticleRead(selectedArticle.id)
          }
          className="p-2 text-gray-400 hover:text-gray-200 hover:bg-gray-800 rounded-md transition-colors"
          title={selectedArticle.is_read ? 'Keep unread (m)' : 'Mark read (m)'}
          aria-label={selectedArticle.is_read ? 'Keep unread' : 'Mark read'}
        >
          {selectedArticle.is_read ? (
            <CheckCircle size={18} className="text-green-500" />
          ) : (
            <Circle size={18} />
          )}
        </button>

        <button
          onClick={() => toggleArticleStar(selectedArticle.id)}
          className="p-2 text-gray-400 hover:text-gray-200 hover:bg-gray-800 rounded-md transition-colors"
          title={selectedArticle.is_starred ? 'Remove from Read Later (s)' : 'Save to Read Later (s)'}
          aria-label={selectedArticle.is_starred ? 'Remove from Read Later' : 'Save to Read Later'}
        >
          <Bookmark
            size={18}
            className={selectedArticle.is_starred ? 'text-amber-500 fill-amber-500' : ''}
          />
        </button>

        <div className="w-px h-5 bg-gray-700 mx-0.5 sm:mx-1" />

        <button
          onClick={() => voteArticle(selectedArticle.id, selectedArticle.user_vote === 1 ? 0 : 1)}
          className={`p-2 rounded-md transition-colors ${
            selectedArticle.user_vote === 1
              ? 'text-blue-500 bg-blue-500/10'
              : 'text-gray-400 hover:text-gray-200 hover:bg-gray-800'
          }`}
          title="More like this"
          aria-label="More like this"
        >
          <ThumbsUp size={18} />
        </button>

        <button
          onClick={() => voteArticle(selectedArticle.id, selectedArticle.user_vote === -1 ? 0 : -1)}
          className={`p-2 rounded-md transition-colors ${
            selectedArticle.user_vote === -1
              ? 'text-red-500 bg-red-500/10'
              : 'text-gray-400 hover:text-gray-200 hover:bg-gray-800'
          }`}
          title="Less like this"
          aria-label="Less like this"
        >
          <ThumbsDown size={18} />
        </button>

        <div className="w-px h-5 bg-gray-700 mx-0.5 sm:mx-1" />

        <button
          onClick={() => setSaveToBoardModalOpen(true, selectedArticle)}
          className="p-2 text-gray-400 hover:text-blue-400 hover:bg-gray-800 rounded-md transition-colors flex items-center gap-1.5 text-sm font-medium"
          title="Save to Board"
        >
          <FolderPlus size={18} />
          <span className="hidden sm:inline">Save to Board</span>
        </button>

        <div className="flex-1" />

        {/* Header Prev / Next navigation */}
        <div className="flex items-center gap-0.5 bg-gray-900/80 border border-gray-800 rounded-lg p-0.5">
          <button
            type="button"
            onClick={() => navigateArticle('prev')}
            disabled={!hasPrev}
            className="p-1.5 text-gray-300 hover:text-gray-100 hover:bg-gray-800 rounded-md transition-colors disabled:opacity-35 disabled:cursor-not-allowed"
            title="Previous article (k)"
            aria-label="Previous article"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            onClick={() => navigateArticle('next')}
            disabled={!hasNext}
            className="p-1.5 text-gray-300 hover:text-gray-100 hover:bg-gray-800 rounded-md transition-colors disabled:opacity-35 disabled:cursor-not-allowed"
            title="Next article (j)"
            aria-label="Next article"
          >
            <ChevronRight size={16} />
          </button>
        </div>

        <button
          onClick={() => openArticleWebsite(selectedArticle.id, selectedArticle.url)}
          className="p-2 text-gray-400 hover:text-gray-200 hover:bg-gray-800 rounded-md transition-colors flex items-center gap-2 text-sm font-medium"
          title="Open original website (learns interest) (v)"
        >
          <span className="hidden sm:inline">Original</span>
          <ExternalLink size={18} />
        </button>

        <button
          type="button"
          onClick={toggleReaderExpanded}
          className="hidden lg:inline-flex p-2 text-gray-400 hover:text-gray-200 hover:bg-gray-800 rounded-md transition-colors"
          title={readerExpanded ? 'Show article list (f)' : 'Expand reading mode (f)'}
          aria-label={readerExpanded ? 'Show article list' : 'Expand reading mode'}
        >
          {readerExpanded ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
        </button>

        <button
          type="button"
          onClick={handleMinimize}
          className="hidden lg:inline-flex p-2 text-gray-400 hover:text-gray-200 hover:bg-gray-800 rounded-md transition-colors"
          title="Minimize reading mode (p)"
          aria-label="Minimize reading mode"
        >
          <PanelRightClose size={18} />
        </button>

        <button
          onClick={handleClose}
          className="hidden lg:inline-flex p-2 text-gray-400 hover:text-gray-200 hover:bg-gray-800 rounded-md transition-colors ml-0.5"
          title="Close article (Esc)"
          aria-label="Close article"
        >
          <X size={20} />
        </button>
      </div>

      {/* Content */}
      <div
        ref={contentRef}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="flex-1 overflow-y-auto px-5 py-6 md:px-12 lg:px-24"
      >
        <div className="max-w-3xl mx-auto">
          {/* Article Header */}
          <div className="mb-6 space-y-4">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-400">
              {showFavicon ? (
                <img
                  src={faviconRaw}
                  alt=""
                  className="w-4 h-4 rounded-sm shrink-0"
                  onError={() => setFailedFaviconKey(faviconKey)}
                />
              ) : (
                <Rss size={14} className="text-gray-500 shrink-0" />
              )}
              <span className="font-medium text-gray-300">{selectedArticle.feed_title}</span>
              {selectedArticle.author && (
                <>
                  <span>•</span>
                  <span>{selectedArticle.author}</span>
                </>
              )}
              {publishedDate && (
                <>
                  <span>•</span>
                  <span>{publishedDate}</span>
                </>
              )}
            </div>

            <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold text-gray-100 leading-tight">
              {selectedArticle.title}
            </h1>

            {/* Multi-source cluster attribution */}
            {selectedArticle.cluster_count > 1 &&
              selectedArticle.cluster_sources &&
              selectedArticle.cluster_sources.length > 0 && (
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-gray-900/90 border border-gray-800 text-xs text-gray-400">
                  <Layers size={14} className="text-blue-400 shrink-0" />
                  <span>
                    <span className="text-gray-300 font-medium">Also published in:</span>{' '}
                    {selectedArticle.cluster_sources.join(', ')}
                  </span>
                </div>
              )}
          </div>

          {/* Personal Boards & Notes Display */}
          {(articleBoards.length > 0 || selectedArticle.board_note) && (
            <div className="p-3.5 rounded-xl bg-gray-900 border border-gray-800/80 mb-6 space-y-2.5">
              {articleBoards.length > 0 && (
                <div className="flex items-center gap-2 flex-wrap text-xs">
                  <span className="text-gray-400 font-medium flex items-center gap-1.5">
                    <FolderKanban size={14} className="text-blue-400" />
                    Saved to:
                  </span>
                  {articleBoards.map((b) => (
                    <span
                      key={b.board_id}
                      className="inline-flex items-center gap-1 bg-blue-500/10 text-blue-300 border border-blue-500/20 px-2 py-0.5 rounded-md text-xs font-medium"
                    >
                      {b.board_name}
                    </span>
                  ))}
                  <button
                    onClick={() => setSaveToBoardModalOpen(true, selectedArticle)}
                    className="text-[11px] text-gray-400 hover:text-blue-400 underline underline-offset-2 ml-1"
                  >
                    Manage
                  </button>
                </div>
              )}

              {/* Note callout box */}
              {(selectedArticle.board_note || articleBoards.some((b) => b.note)) && (
                <div
                  onClick={() => setSaveToBoardModalOpen(true, selectedArticle)}
                  className="group cursor-pointer flex items-start gap-2.5 p-2.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/15 border border-amber-500/20 text-xs transition-colors"
                  title="Click to edit personal note"
                >
                  <StickyNote size={15} className="text-amber-400 shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between mb-0.5">
                      <span className="font-semibold text-amber-300 text-[11px] uppercase tracking-wider">
                        Personal Note
                      </span>
                      <span className="text-[10px] text-gray-500 group-hover:text-amber-300 flex items-center gap-1">
                        <Pencil size={10} />
                        Edit
                      </span>
                    </div>
                    <p className="text-gray-200 leading-relaxed whitespace-pre-wrap">
                      {selectedArticle.board_note || articleBoards.find((b) => b.note)?.note}
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Key Takeaways Callout Card */}
          {selectedArticle.ai_summary && selectedArticle.ai_summary.trim().length > 0 && (
            <div className="mb-6 p-4 rounded-xl bg-indigo-950/30 border border-indigo-500/25 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-300">
                <Sparkles size={14} className="text-indigo-400 shrink-0" />
                <span>Key Takeaways</span>
              </div>
              <p className="text-sm text-gray-200 leading-relaxed">{selectedArticle.ai_summary}</p>
              {signatureEntities.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {signatureEntities.map((entity) => (
                    <span
                      key={entity}
                      className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-indigo-500/15 text-indigo-200 border border-indigo-500/25 capitalize"
                    >
                      {entity}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Inline Podcast Audio Player */}
          {safeAudioUrl && (
            <div className="mb-6 p-3.5 rounded-xl bg-gray-900/90 border border-gray-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-gray-200">
                  <Headphones size={15} className="text-sky-400 shrink-0" />
                  <span>Podcast Audio</span>
                </div>
                {selectedArticle.audio_duration && (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-medium bg-sky-500/15 text-sky-300 border border-sky-500/25">
                    {selectedArticle.audio_duration}
                  </span>
                )}
              </div>
              <audio
                controls
                preload="none"
                src={safeAudioUrl}
                className="w-full h-10 accent-blue-500"
              />
            </div>
          )}

          {/* Sanitized Article Body */}
          <div className="prose prose-invert prose-blue max-w-none">
            {sanitizedBodyHtml ? (
              <div dangerouslySetInnerHTML={{ __html: sanitizedBodyHtml }} />
            ) : (
              <p className="text-gray-500 italic">No content available for this article.</p>
            )}
          </div>
        </div>
      </div>

      {/* Sticky Footer Navigation */}
      <div className="px-4 py-2.5 border-t border-gray-800/80 bg-gray-950/95 backdrop-blur-md shrink-0">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => navigateArticle('prev')}
            disabled={!hasPrev}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-gray-900 hover:bg-gray-800 text-gray-200 border border-gray-800 transition-colors disabled:opacity-35 disabled:cursor-not-allowed"
          >
            <ChevronLeft size={15} />
            <span>Previous</span>
          </button>

          <span className="text-[11px] text-gray-500 hidden sm:inline">
            Swipe or press <kbd className="bg-gray-900 border border-gray-800 px-1.5 py-0.5 rounded">j</kbd> /{' '}
            <kbd className="bg-gray-900 border border-gray-800 px-1.5 py-0.5 rounded">k</kbd>
          </span>

          <button
            type="button"
            onClick={() => navigateArticle('next')}
            disabled={!hasNext}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-gray-900 hover:bg-gray-800 text-gray-200 border border-gray-800 transition-colors disabled:opacity-35 disabled:cursor-not-allowed"
          >
            <span>Next</span>
            <ChevronRight size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}
