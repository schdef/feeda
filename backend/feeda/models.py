from pydantic import BaseModel, Field
from typing import Optional, List, Any, Dict
from datetime import datetime

class FolderCreate(BaseModel):
    name: str

class FolderUpdate(BaseModel):
    name: Optional[str] = None
    position: Optional[int] = None

class FolderResponse(BaseModel):
    id: int
    name: str
    position: int
    feed_count: int = 0
    unread_count: int = 0

class FeedCreate(BaseModel):
    url: str
    folder_id: Optional[int] = None
    poll_interval_minutes: Optional[int] = 30

class FeedUpdate(BaseModel):
    title: Optional[str] = None
    url: Optional[str] = None
    folder_id: Optional[int] = None
    poll_interval_minutes: Optional[int] = None
    is_paused: Optional[bool] = None

class FeedResponse(BaseModel):
    id: int
    folder_id: Optional[int] = None
    title: str
    url: str
    site_url: Optional[str] = None
    favicon_url: Optional[str] = None
    description: Optional[str] = None
    poll_interval_minutes: int
    last_polled_at: Optional[datetime] = None
    error_count: int
    last_error: Optional[str] = None
    is_paused: bool = False
    consecutive_failures: int = 0
    created_at: datetime
    unread_count: int = 0

class FeedListResponse(BaseModel):
    feeds: List[FeedResponse]
    folders: List[FolderResponse]

class ArticleResponse(BaseModel):
    id: int
    feed_id: int
    cluster_id: Optional[int] = None
    guid: Optional[str] = None
    url: str
    title: str
    author: Optional[str] = None
    summary: Optional[str] = None
    content: Optional[str] = None
    image_url: Optional[str] = None
    published_at: Optional[datetime] = None
    is_read: bool
    is_starred: bool
    user_vote: int
    interest_score: float
    likelihood_tier: Optional[str] = None
    feed_title: str = "Feed"
    feed_favicon_url: Optional[str] = None
    cluster_count: int = 1
    cluster_sources: List[str] = []
    board_note: Optional[str] = None
    board_added_at: Optional[Any] = None
    ai_summary: Optional[str] = None
    story_signature: Optional[str] = None
    category: Optional[str] = None
    category_slug: Optional[str] = None
    category_emoji: Optional[str] = None
    audio_url: Optional[str] = None
    audio_duration: Optional[str] = None
    score_reasons: List[str] = []
    snippet: Optional[str] = None

class ArticleListResponse(BaseModel):
    articles: List[ArticleResponse]
    total: int
    page: int
    limit: int
    has_more: bool

class InteractionCreate(BaseModel):
    action: str
    dwell_time: Optional[float] = None

class VoteRequest(BaseModel):
    direction: int = Field(..., ge=-1, le=1)

class MarkAllReadRequest(BaseModel):
    feed_id: Optional[int] = None
    folder_id: Optional[int] = None
    older_than: Optional[str] = None
    days: Optional[int] = None
    filter_view: Optional[str] = None
    search_query: Optional[str] = None
    category: Optional[str] = None

class SearchResponse(BaseModel):
    articles: List[ArticleResponse]
    total: int
    page: int = 1
    limit: int = 50
    has_more: bool = False

class StatsResponse(BaseModel):
    total_feeds: int
    total_articles: int
    unread_count: int
    starred_count: int
    today_unread_count: int = 0
    for_you_unread_count: int = 0

class FeedSearchResult(BaseModel):
    title: str
    url: str
    site_url: Optional[str] = None
    description: Optional[str] = None
    favicon_url: Optional[str] = None
    subscribers: int = 0
    is_subscribed: bool = False
    reason: Optional[str] = None

class FeedSearchResponse(BaseModel):
    results: List[FeedSearchResult]

class FeedSuggestionsResponse(BaseModel):
    suggestions: List[FeedSearchResult]
    topics: List[str]

class BoardCreate(BaseModel):
    name: str
    description: Optional[str] = None

class BoardUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    position: Optional[int] = None

class BoardResponse(BaseModel):
    id: int
    name: str
    description: Optional[str] = None
    position: int = 0
    article_count: int = 0
    created_at: Optional[Any] = None
    updated_at: Optional[Any] = None

class BoardListResponse(BaseModel):
    boards: List[BoardResponse]

class SaveToBoardRequest(BaseModel):
    article_id: int
    note: Optional[str] = None

class UpdateBoardNoteRequest(BaseModel):
    note: Optional[str] = None

class BoardMembership(BaseModel):
    board_id: int
    board_name: str
    note: Optional[str] = None
    added_at: Optional[Any] = None

class ArticleBoardsResponse(BaseModel):
    article_id: int
    boards: List[BoardMembership]

class InterestGroup(BaseModel):
    name: str
    emoji: str
    slug: str
    article_count: int
    articles: List[ArticleResponse]

class InterestBoardResponse(BaseModel):
    groups: List[InterestGroup]

class TopicTrendItem(BaseModel):
    name: str
    count: int
    avg_dwell: float
    score: float

class ArticleHeadline(BaseModel):
    id: int
    title: str
    feed_title: Optional[str] = None
    url: str
    published_at: Optional[str] = None
    is_read: bool = False
    interest_score: float = 0.0

class CategoryTrend(BaseModel):
    name: str
    slug: str
    emoji: str
    article_count: int
    read_count: int
    total_dwell_seconds: float
    share_pct: float
    growth_pct: float
    daily_trend: List[int]
    top_topics: List[TopicTrendItem]
    top_articles: List[ArticleHeadline] = []
    source_feeds: List[str] = []

class HotspotCategory(BaseModel):
    name: str
    slug: str
    emoji: str
    article_count: int
    read_count: int
    total_dwell_seconds: float
    growth_pct: float
    top_topics: List[TopicTrendItem]
    top_articles: List[ArticleHeadline] = []
    source_feeds: List[str] = []

class DailyTimelineItem(BaseModel):
    date: str
    total_reads: int
    by_category: Dict[str, int]

class InterestTrendsResponse(BaseModel):
    period: str
    start_date: str
    end_date: str
    is_demo: bool = False
    hotspot: Optional[HotspotCategory] = None
    categories: List[CategoryTrend]
    daily_timeline: List[DailyTimelineItem]
    unread_catch_up: List[ArticleHeadline] = []

class ModelSummary(BaseModel):
    total_learned_terms: int
    positive_terms_count: int
    negative_terms_count: int
    decay_factor: float = 0.985

class TermWeightItem(BaseModel):
    term: str
    positive_score: float
    negative_score: float
    net_score: float

class FeedAffinityItem(BaseModel):
    feed_id: int
    feed_title: str
    articles_received: int
    articles_read: int
    affinity_score: float

class LearningEventItem(BaseModel):
    id: int
    article_title: str
    action: str
    dwell_time_seconds: Optional[float] = None
    created_at: str
    boosted_terms: List[str] = []

class LearningInspectorResponse(BaseModel):
    model_summary: ModelSummary
    top_positive_terms: List[TermWeightItem]
    top_negative_terms: List[TermWeightItem]
    feed_affinities: List[FeedAffinityItem]
    action_weights: Dict[str, float]
    recent_events: List[LearningEventItem]
    is_demo: bool = False

class SettingsResponse(BaseModel):
    retention_days: int
    scroll_mark_read: bool
    show_ai_tldr: bool
    proxy_fallback_enabled: bool
    db_size_bytes: int
    last_maintenance_at: Optional[str] = None
    unhealthy_feed_count: int

class SettingsUpdate(BaseModel):
    retention_days: Optional[int] = Field(default=None, ge=7, le=3650)
    scroll_mark_read: Optional[bool] = None
    show_ai_tldr: Optional[bool] = None
    proxy_fallback_enabled: Optional[bool] = None

class MaintenanceResponse(BaseModel):
    deleted_articles: int
    deleted_clusters: int
    pruned_terms: int
    ran_at: str

class FeedHealthResponse(BaseModel):
    total_feeds: int
    healthy_count: int
    erroring_count: int
    paused_count: int
    feeds: List[FeedResponse]

class BatchUnreadRequest(BaseModel):
    article_ids: List[int]


