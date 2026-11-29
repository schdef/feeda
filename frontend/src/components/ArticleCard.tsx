import React, { useState } from 'react';
import {
  Bookmark,
  Layers,
  ExternalLink,
  Sparkles,
  FolderPlus,
  Trash2,
  StickyNote,
  Check,
  RotateCcw,
  ThumbsUp,
  ThumbsDown,
  Headphones,
} from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import type { Article, ViewMode } from '../types';
import { useAppStore } from '../stores/appStore';
import { useConfirmStore } from '../stores/confirmStore';
import { getSafeHttpUrl } from '../utils/url';
import clsx from 'clsx';

interface Props {
  article: Article;
  viewMode: ViewMode;
  isDimmed?: boolean;
}

function renderHighlightedSnippet(snippet: string): React.ReactNode {
  const parts = snippet.split(/(<mark>.*?<\/mark>)/gi);
  return parts.map((part, idx) => {
    const match = part.match(/^<mark>(.*?)<\/mark>$/i);
    if (match) {
      return (
        <mark key={idx} className="bg-amber-500/25 text-amber-200 px-0.5 rounded">
          {match[1]}
        </mark>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export function ArticleCard({ article, viewMode, isDimmed = false }: Props) {
  const {
    selectedArticle,
    selectArticle,
    toggleArticleStar,
    markArticleRead,
    markArticleUnread,
    voteArticle,
    filterView,
    likelihoodFilter,
    openArticleWebsite,
    selectedBoardId,
    setSaveToBoardModalOpen,
    removeArticleFromBoard,
    settings,
  } = useAppStore();

  const isSelected = selectedArticle?.id === article.id;
  const [imageError, setImageError] = useState(false);
  const [sourcesExpanded, setSourcesExpanded] = useState(false);

  const handleClick = () => {
    selectArticle(article);
  };

  const handleStarClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    toggleArticleStar(article.id);
  };

  const handleToggleReadClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (article.is_read) {
      markArticleUnread(article.id);
    } else {
      markArticleRead(article.id);
    }
  };

  const handleVoteClick = (e: React.MouseEvent, direction: 1 | -1) => {
    e.stopPropagation();
    const nextDirection = article.user_vote === direction ? 0 : direction;
    voteArticle(article.id, nextDirection);
  };

  const handleToggleSources = (e: React.MouseEvent) => {
    e.stopPropagation();
    setSourcesExpanded((prev) => !prev);
  };

  const handleRemoveFromBoard = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!selectedBoardId) return;
    const confirmed = await useConfirmStore.getState().requestConfirm({
      title: 'Remove from Board',
      message: 'Remove this article from the current board?',
      confirmLabel: 'Remove',
      variant: 'danger',
    });
    if (confirmed) {
      await removeArticleFromBoard(selectedBoardId, article.id);
    }
  };

  const timeAgo = article.published_at
    ? formatDistanceToNow(new Date(article.published_at), { addSuffix: false })
        .replace('about ', '')
        .replace('less than a minute', 'now')
    : 'now';

  const isLikely = article.likelihood_tier === 'high';
  const isMedium = article.likelihood_tier === 'medium';

  const likelihoodBadge = isLikely ? (
    <span className="inline-flex items-center gap-1 text-[10px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30 px-1.5 py-0.5 rounded shrink-0">
      <Sparkles size={10} className="text-amber-400" />
      Top Match
    </span>
  ) : isMedium ? (
    <span className="inline-flex items-center gap-1 text-[10px] font-medium bg-blue-500/15 text-blue-300 border border-blue-500/30 px-1.5 py-0.5 rounded shrink-0">
      <Sparkles size={10} className="text-blue-400" />
      Likely
    </span>
  ) : likelihoodFilter === 'likely' && article.likelihood_tier === 'low' ? (
    <span className="inline-flex items-center gap-1 text-[10px] font-normal text-gray-500 bg-gray-900 border border-gray-800 px-1.5 py-0.5 rounded shrink-0">
      Suggested
    </span>
  ) : null;

  const hasAudio = Boolean(getSafeHttpUrl(article.audio_url));
  const audioPill = hasAudio ? (
    <span
      className="inline-flex items-center gap-1 text-[10px] font-medium bg-sky-500/10 text-sky-300 border border-sky-500/25 px-1.5 py-0.5 rounded shrink-0"
      title={article.audio_duration ? `Audio (${article.audio_duration})` : 'Audio available'}
    >
      <Headphones size={10} />
      <span>{article.audio_duration || 'Audio'}</span>
    </span>
  ) : null;

  const showScoreReasons =
    !selectedBoardId &&
    (filterView === 'for-you' || filterView === 'today' || filterView === 'all') &&
    Array.isArray(article.score_reasons) &&
    article.score_reasons.length > 0;
  const visibleScoreReasons = showScoreReasons ? article.score_reasons!.slice(0, 2) : [];

  const clusterSources = Array.isArray(article.cluster_sources) ? article.cluster_sources : [];
  const hasClusterBadge = article.cluster_count > 1;
  const extraSourcesCount = Math.max(1, article.cluster_count - 1);

  const clusterBadgeButton = hasClusterBadge ? (
    <button
      type="button"
      onClick={handleToggleSources}
      aria-expanded={sourcesExpanded}
      className={clsx(
        'shrink-0 inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded border transition-colors cursor-pointer',
        sourcesExpanded
          ? 'bg-blue-500/15 text-blue-300 border-blue-500/30'
          : 'bg-gray-800 text-gray-400 border-gray-700/60 hover:text-gray-200 hover:border-gray-600'
      )}
      title={
        clusterSources.length > 0
          ? `Click to view ${clusterSources.length} related sources`
          : `Reported in ${article.cluster_count} sources`
      }
    >
      <Layers size={10} />
      <span>
        +{extraSourcesCount} {extraSourcesCount === 1 ? 'source' : 'sources'}
      </span>
    </button>
  ) : null;

  const expandedSourcesList =
    sourcesExpanded && hasClusterBadge ? (
      <div
        onClick={(e) => e.stopPropagation()}
        className="mt-2 px-2.5 py-2 rounded-lg bg-gray-900/90 border border-gray-800 text-[11px] text-gray-300 space-y-1"
      >
        <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
          Also covered by ({clusterSources.length || extraSourcesCount})
        </div>
        {clusterSources.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {clusterSources.map((src, idx) => (
              <span
                key={`${src}-${idx}`}
                className="px-2 py-0.5 rounded bg-gray-800/90 border border-gray-700/60 text-gray-200"
              >
                {src}
              </span>
            ))}
          </div>
        ) : (
          <p className="text-gray-400">Merged from {article.cluster_count} matching feed sources.</p>
        )}
      </div>
    ) : null;

  const renderTriageButtons = (includeStar: boolean) => (
    <div className="flex items-center gap-0.5 sm:gap-1 flex-wrap justify-end">
      <button
        type="button"
        onClick={handleToggleReadClick}
        className={clsx(
          'p-1 rounded transition-colors',
          article.is_read
            ? 'text-emerald-400 hover:text-gray-300'
            : 'text-gray-500 hover:text-emerald-400'
        )}
        title={article.is_read ? 'Mark unread' : 'Mark read'}
        aria-label={article.is_read ? 'Mark unread' : 'Mark read'}
      >
        {article.is_read ? <RotateCcw size={14} /> : <Check size={14} />}
      </button>

      <button
        type="button"
        onClick={(e) => handleVoteClick(e, 1)}
        className={clsx(
          'p-1 rounded transition-colors',
          article.user_vote === 1
            ? 'text-blue-400 bg-blue-500/10'
            : 'text-gray-500 hover:text-blue-400'
        )}
        title="More like this"
        aria-label="More like this"
      >
        <ThumbsUp size={14} />
      </button>

      <button
        type="button"
        onClick={(e) => handleVoteClick(e, -1)}
        className={clsx(
          'p-1 rounded transition-colors',
          article.user_vote === -1
            ? 'text-rose-400 bg-rose-500/10'
            : 'text-gray-500 hover:text-rose-400'
        )}
        title="Less like this"
        aria-label="Less like this"
      >
        <ThumbsDown size={14} />
      </button>

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setSaveToBoardModalOpen(true, article);
        }}
        className="p-1 text-gray-500 hover:text-blue-400 transition-colors"
        title="Save to Board"
        aria-label="Save to Board"
      >
        <FolderPlus size={15} />
      </button>

      {selectedBoardId && (
        <button
          type="button"
          onClick={handleRemoveFromBoard}
          className="p-1 text-gray-500 hover:text-red-400 transition-colors"
          title="Remove from board"
          aria-label="Remove from board"
        >
          <Trash2 size={15} />
        </button>
      )}

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          openArticleWebsite(article.id, article.url);
        }}
        className="p-1 text-gray-500 hover:text-blue-400 transition-colors"
        title="Open original website (learns interest)"
        aria-label="Open original website"
      >
        <ExternalLink size={15} />
      </button>

      {includeStar && (
        <button
          type="button"
          onClick={handleStarClick}
          className={clsx(
            'p-1 transition-colors',
            article.is_starred ? 'text-amber-400' : 'text-gray-500 hover:text-amber-400'
          )}
          title={article.is_starred ? 'Remove from Read Later' : 'Save to Read Later'}
          aria-label={article.is_starred ? 'Remove from Read Later' : 'Save to Read Later'}
        >
          <Bookmark size={15} className={article.is_starred ? 'fill-amber-400' : ''} />
        </button>
      )}
    </div>
  );

  if (viewMode === 'compact') {
    return (
      <div
        onClick={handleClick}
        data-article-id={article.id}
        data-is-read={article.is_read}
        className={clsx(
          'px-4 py-2.5 cursor-pointer transition-all border-b border-gray-900',
          isSelected ? 'bg-gray-800/90' : 'hover:bg-gray-900/60',
          isDimmed && 'opacity-50'
        )}
      >
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={handleStarClick}
            className="shrink-0 p-1 text-gray-500 hover:text-gray-300"
            title={article.is_starred ? 'Remove from Read Later' : 'Save to Read Later'}
            aria-label={article.is_starred ? 'Remove from Read Later' : 'Save to Read Later'}
          >
            <Bookmark
              size={16}
              className={article.is_starred ? 'text-amber-400 fill-amber-400' : ''}
            />
          </button>

          <div className="flex-1 min-w-0 flex items-baseline gap-2">
            <h3
              className={clsx(
                'truncate text-sm leading-snug transition-colors hover:text-blue-400',
                !article.is_read ? 'font-bold text-gray-100' : 'font-normal text-gray-400'
              )}
            >
              {article.title}
            </h3>
            <span className="text-xs text-gray-500 shrink-0 hidden sm:inline">
              {article.feed_title} / {timeAgo}
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap shrink-0">
            {article.category && (
              <span
                className="inline-flex items-center gap-1 text-[10px] font-medium bg-gray-800/80 text-gray-300 border border-gray-700/60 px-1.5 py-0.5 rounded shrink-0"
                title={`Category: ${article.category}`}
              >
                {article.category_emoji && <span>{article.category_emoji}</span>}
                <span className="truncate max-w-[100px]">{article.category}</span>
              </span>
            )}

            {audioPill}

            {article.board_note && (
              <span
                className="inline-flex items-center gap-1 text-[10px] bg-amber-500/15 text-amber-300 border border-amber-500/30 px-1.5 py-0.5 rounded shrink-0"
                title={`Note: ${article.board_note}`}
              >
                <StickyNote size={10} />
                Note
              </span>
            )}

            {likelihoodBadge}
            {clusterBadgeButton}
          </div>

          <div className="shrink-0 ml-auto">{renderTriageButtons(false)}</div>
        </div>

        {article.snippet && (
          <p className="mt-1.5 pl-7 text-xs text-gray-400 leading-relaxed line-clamp-2">
            {renderHighlightedSnippet(article.snippet)}
          </p>
        )}

        {expandedSourcesList && <div className="pl-7">{expandedSourcesList}</div>}
      </div>
    );
  }

  // Magazine View layout
  const hasImage = !!article.image_url && !imageError;
  const isReadLater = filterView === 'starred';
  const showAiTldr =
    settings?.show_ai_tldr !== false && Boolean(article.ai_summary && article.ai_summary.trim());

  return (
    <div
      onClick={handleClick}
      data-article-id={article.id}
      data-is-read={article.is_read}
      className={clsx(
        'px-4 py-2.5 sm:py-3 cursor-pointer transition-all border-b border-gray-900/80',
        isSelected ? 'bg-gray-800/80' : 'hover:bg-gray-900/40',
        isDimmed && 'opacity-50'
      )}
    >
      <div className="flex items-start justify-between gap-3">
        {/* Left Column: Title, Source / Time, Snippet */}
        <div className="flex-1 min-w-0">
          {/* Article Title */}
          <h3
            className={clsx(
              'text-[14px] sm:text-[15px] leading-snug tracking-tight mb-1 transition-colors hover:text-blue-400',
              !article.is_read ? 'font-bold text-gray-100' : 'font-normal text-gray-400'
            )}
          >
            {article.title}
          </h3>

          {/* Source / relative time & intelligence badges */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-gray-500 mb-1.5 font-medium">
            {isReadLater && (
              <>
                <button
                  type="button"
                  onClick={handleStarClick}
                  className="text-emerald-500 hover:text-red-400 font-medium text-xs flex items-center gap-1 cursor-pointer transition-colors group"
                  title="Remove from Read Later"
                >
                  <Bookmark
                    size={14}
                    className="fill-emerald-500 group-hover:fill-red-400 text-emerald-500 group-hover:text-red-400"
                  />
                  <span className="group-hover:line-through">Read later</span>
                </button>
                <span>&middot;</span>
              </>
            )}
            <span>{article.feed_title}</span>
            <span>/</span>
            <span>{timeAgo}</span>

            {article.category && (
              <span
                className="inline-flex items-center gap-1 text-[10px] font-medium bg-gray-800/80 text-gray-300 border border-gray-700/60 px-1.5 py-0.5 rounded shrink-0"
                title={`Category: ${article.category}`}
              >
                {article.category_emoji && <span>{article.category_emoji}</span>}
                <span className="truncate max-w-[120px]">{article.category}</span>
              </span>
            )}

            {likelihoodBadge}
            {audioPill}

            {visibleScoreReasons.map((reason, idx) => (
              <span
                key={`${reason}-${idx}`}
                className="inline-flex items-center text-[10px] font-medium bg-gray-800/70 text-gray-300 border border-gray-700/60 px-1.5 py-0.5 rounded shrink-0"
              >
                {reason}
              </span>
            ))}

            {clusterBadgeButton}
          </div>

          {/* Highlighted Search Snippet or Preview Summary */}
          {article.snippet ? (
            <p className="text-xs text-gray-400 leading-relaxed line-clamp-2">
              {renderHighlightedSnippet(article.snippet)}
            </p>
          ) : (
            !isReadLater &&
            article.summary && (
              <p className="text-xs text-gray-400 leading-relaxed line-clamp-2">
                {article.summary}
              </p>
            )
          )}

          {/* Optional 1-line AI TL;DR Chip */}
          {showAiTldr && (
            <div className="mt-1.5 flex items-center gap-1.5 px-2 py-1 rounded-md bg-indigo-500/10 border border-indigo-500/20 text-[11px] text-indigo-200/90">
              <Sparkles size={11} className="text-indigo-400 shrink-0" />
              <span className="truncate">{article.ai_summary}</span>
            </div>
          )}

          {/* Expandable multi-source list */}
          {expandedSourcesList}

          {/* Personal board note callout box */}
          {article.board_note && (
            <div className="mt-2.5 flex items-start gap-2 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-200 text-xs">
              <StickyNote size={14} className="text-amber-400 shrink-0 mt-0.5" />
              <div className="flex-1 leading-relaxed whitespace-pre-wrap text-gray-300">
                <span className="font-semibold text-amber-300 mr-1.5">Note:</span>
                {article.board_note}
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Square Thumbnail Image & Quick Triage Actions */}
        <div className="flex flex-col items-end gap-1 sm:gap-1.5 shrink-0">
          {isReadLater ? (
            hasImage ? (
              <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-lg overflow-hidden shrink-0 shadow-sm border border-gray-800">
                <img
                  src={article.image_url!}
                  alt=""
                  className="w-full h-full object-cover"
                  loading="lazy"
                  onError={() => setImageError(true)}
                />
              </div>
            ) : (
              <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-lg border border-gray-800 bg-gray-900/30 shrink-0" />
            )
          ) : (
            hasImage && (
              <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-lg overflow-hidden bg-gray-800 shrink-0 border border-gray-800/80 shadow-sm">
                <img
                  src={article.image_url!}
                  alt=""
                  className="w-full h-full object-cover"
                  loading="lazy"
                  onError={() => setImageError(true)}
                />
              </div>
            )
          )}

          {renderTriageButtons(true)}
        </div>
      </div>
    </div>
  );
}
