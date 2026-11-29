import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  Database,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  Loader2,
  PauseCircle,
  Pencil,
  PlayCircle,
  RefreshCw,
  Settings,
  Sliders,
  Upload,
  X,
} from 'lucide-react';
import clsx from 'clsx';
import { format } from 'date-fns';
import { useAppStore } from '../stores/appStore';
import { useToastStore } from '../stores/toastStore';
import { api } from '../api/client';
import type { Feed, MaintenanceResult } from '../types';

const POLL_INTERVAL_OPTIONS = [
  { value: 15, label: 'Every 15m' },
  { value: 30, label: 'Every 30m' },
  { value: 60, label: 'Every 1h' },
  { value: 180, label: 'Every 3h' },
  { value: 360, label: 'Every 6h' },
  { value: 720, label: 'Every 12h' },
  { value: 1440, label: 'Every 24h' },
];

function formatBytesToMb(bytes?: number | string | null): string {
  const num = Number(bytes ?? 0);
  if (!Number.isFinite(num) || num <= 0) return '0.00 MB';
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

export function SettingsModal() {
  const settingsModalOpen = useAppStore((s) => s.settingsModalOpen);
  const settingsInitialTab = useAppStore((s) => s.settingsInitialTab);
  const setSettingsModalOpen = useAppStore((s) => s.setSettingsModalOpen);

  if (!settingsModalOpen) return null;

  return (
    <SettingsModalContent
      key={settingsInitialTab}
      initialTab={settingsInitialTab}
      onClose={() => setSettingsModalOpen(false)}
    />
  );
}

interface SettingsModalContentProps {
  initialTab: 'general' | 'health' | 'storage';
  onClose: () => void;
}

function SettingsModalContent({ initialTab, onClose }: SettingsModalContentProps) {
  const {
    settings,
    fetchSettings,
    updateSettings,
    feedsHealth,
    fetchFeedsHealth,
    retryFeed,
    updateFeed,
    runMaintenance,
    importOpml,
    fetchFeeds,
    fetchStats,
    feeds,
  } = useAppStore();

  const [activeTab, setActiveTab] = useState<'general' | 'health' | 'storage'>(initialTab);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  // In-memory API key state
  const [apiKeyInput, setApiKeyInput] = useState<string>(() => api.getApiKey() ?? '');
  const [showApiKey, setShowApiKey] = useState(false);

  // OPML import state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isImportingOpml, setIsImportingOpml] = useState(false);

  // Feed Health inline edit / busy state
  const [editingUrlFeedId, setEditingUrlFeedId] = useState<number | null>(null);
  const [editingUrlValue, setEditingUrlValue] = useState('');
  const [busyFeedId, setBusyFeedId] = useState<number | null>(null);
  const [isRefreshingHealth, setIsRefreshingHealth] = useState(false);

  // Storage & Retention state
  const [prevRetentionDays, setPrevRetentionDays] = useState<number | undefined>(settings?.retention_days);
  const [retentionDaysInput, setRetentionDaysInput] = useState<string>(
    String(settings?.retention_days ?? 90)
  );
  const [isRunningMaintenance, setIsRunningMaintenance] = useState(false);
  const [maintenanceResult, setMaintenanceResult] = useState<MaintenanceResult | null>(null);

  if (settings?.retention_days !== undefined && settings.retention_days !== prevRetentionDays) {
    setPrevRetentionDays(settings.retention_days);
    setRetentionDaysInput(String(settings.retention_days));
  }

  // Fetch latest settings & health when modal opens
  useEffect(() => {
    fetchSettings();
    fetchFeedsHealth();
  }, [fetchSettings, fetchFeedsHealth]);

  // Escape handler fallback
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleToggleSetting = async (
    key: 'scroll_mark_read' | 'show_ai_tldr' | 'proxy_fallback_enabled',
    nextValue: boolean
  ) => {
    setSavingKey(key);
    try {
      await updateSettings({ [key]: nextValue });
    } catch {
      // Error toast surfaced by store
    } finally {
      setSavingKey(null);
    }
  };

  const handleApplyApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = apiKeyInput.trim();
    api.setApiKey(trimmed || null);
    useToastStore.getState().addToast({
      type: 'info',
      message: trimmed
        ? 'API key applied for this session (stored in memory only)'
        : 'Session API key cleared',
    });
    await Promise.all([fetchSettings(), fetchFeedsHealth(), fetchFeeds(), fetchStats()]);
  };

  const handleClearApiKey = () => {
    setApiKeyInput('');
    api.setApiKey(null);
    useToastStore.getState().addToast({
      type: 'info',
      message: 'Session API key cleared',
    });
  };

  const handleOpmlFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsImportingOpml(true);
    try {
      await importOpml(file);
      useToastStore.getState().addToast({
        type: 'success',
        message: 'OPML subscriptions imported',
      });
    } catch (err) {
      useToastStore.getState().addToast({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to import OPML',
      });
    } finally {
      setIsImportingOpml(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleExportOpml = () => {
    const link = document.createElement('a');
    link.href = api.exportOpmlUrl();
    link.setAttribute('download', 'feeda-export.opml');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleRefreshHealth = async () => {
    setIsRefreshingHealth(true);
    try {
      await fetchFeedsHealth();
    } finally {
      setIsRefreshingHealth(false);
    }
  };

  const handleRetryFeed = async (feedId: number) => {
    setBusyFeedId(feedId);
    try {
      await retryFeed(feedId);
    } catch {
      // Error toast surfaced by store
    } finally {
      setBusyFeedId(null);
    }
  };

  const handleTogglePause = async (feed: Feed) => {
    setBusyFeedId(feed.id);
    try {
      const nextPaused = !feed.is_paused;
      await updateFeed(feed.id, { is_paused: nextPaused });
      useToastStore.getState().addToast({
        type: 'success',
        message: nextPaused ? `Paused "${feed.title}"` : `Resumed "${feed.title}"`,
      });
    } catch {
      // Error toast surfaced by store
    } finally {
      setBusyFeedId(null);
    }
  };

  const handlePollIntervalChange = async (feedId: number, minutes: number) => {
    setBusyFeedId(feedId);
    try {
      await updateFeed(feedId, { poll_interval_minutes: minutes });
      useToastStore.getState().addToast({
        type: 'success',
        message: 'Poll interval updated',
      });
    } catch {
      // Error toast surfaced by store
    } finally {
      setBusyFeedId(null);
    }
  };

  const handleSaveFeedUrl = async (feedId: number) => {
    const trimmed = editingUrlValue.trim();
    if (!trimmed) return;
    setBusyFeedId(feedId);
    try {
      await updateFeed(feedId, { url: trimmed });
      setEditingUrlFeedId(null);
      useToastStore.getState().addToast({
        type: 'success',
        message: 'Feed URL updated',
      });
    } catch {
      // Error toast surfaced by store
    } finally {
      setBusyFeedId(null);
    }
  };

  const handleSaveRetention = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInt(retentionDaysInput, 10);
    if (!Number.isFinite(parsed) || parsed < 1) {
      useToastStore.getState().addToast({
        type: 'error',
        message: 'Retention days must be at least 1',
      });
      return;
    }
    const clamped = Math.min(3650, Math.max(1, parsed));
    setSavingKey('retention_days');
    try {
      await updateSettings({ retention_days: clamped });
      setRetentionDaysInput(String(clamped));
    } catch {
      // Error toast surfaced by store
    } finally {
      setSavingKey(null);
    }
  };

  const handleRunMaintenance = async () => {
    setIsRunningMaintenance(true);
    try {
      const res = await runMaintenance();
      setMaintenanceResult(res);
    } catch {
      // Error toast surfaced by store
    } finally {
      setIsRunningMaintenance(false);
    }
  };

  const unhealthyFeeds: Feed[] =
    feedsHealth?.feeds ?? feeds.filter((f) => f.error_count > 0 || f.is_paused);
  const totalFeedsCount = feedsHealth?.total_feeds ?? feeds.length;
  const healthyCount =
    feedsHealth?.healthy_count ??
    feeds.filter((f) => f.error_count === 0 && !f.is_paused).length;
  const erroringCount =
    feedsHealth?.erroring_count ??
    feeds.filter((f) => f.error_count > 0 && !f.is_paused).length;
  const pausedCount =
    feedsHealth?.paused_count ?? feeds.filter((f) => f.is_paused).length;

  const formattedLastMaintenance = settings?.last_maintenance_at
    ? (() => {
        try {
          return format(new Date(settings.last_maintenance_at), 'PPP p');
        } catch {
          return settings.last_maintenance_at;
        }
      })()
    : 'Never run';

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-xs flex items-center justify-center p-0 md:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="fixed inset-0 h-[100dvh] w-full rounded-none flex flex-col min-h-0 bg-gray-950 md:static md:h-auto md:max-h-[90vh] md:max-w-3xl md:rounded-2xl md:bg-gray-900 md:border md:border-gray-800 shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-800 bg-gray-900/90 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-400">
              <Settings size={18} />
            </div>
            <div>
              <h2 id="settings-modal-title" className="font-bold text-gray-100 text-base sm:text-lg">
                Settings & Feed Health
              </h2>
              <p className="text-xs text-gray-400">
                Reading preferences, feed diagnostics, and storage maintenance
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="text-gray-400 hover:text-gray-200 p-1.5 rounded-lg hover:bg-gray-800 transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-gray-800 bg-gray-950/60 px-4 shrink-0 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('general')}
            className={clsx(
              'flex items-center gap-2 px-4 py-3 text-xs sm:text-sm font-medium border-b-2 transition-colors whitespace-nowrap',
              activeTab === 'general'
                ? 'border-blue-500 text-blue-400'
                : 'border-transparent text-gray-400 hover:text-gray-200'
            )}
          >
            <Sliders size={15} />
            <span>General & Reading</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('health')}
            className={clsx(
              'flex items-center gap-2 px-4 py-3 text-xs sm:text-sm font-medium border-b-2 transition-colors whitespace-nowrap',
              activeTab === 'health'
                ? 'border-blue-500 text-blue-400'
                : 'border-transparent text-gray-400 hover:text-gray-200'
            )}
          >
            <Activity size={15} />
            <span>Feed Health</span>
            {erroringCount + pausedCount > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                {erroringCount + pausedCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('storage')}
            className={clsx(
              'flex items-center gap-2 px-4 py-3 text-xs sm:text-sm font-medium border-b-2 transition-colors whitespace-nowrap',
              activeTab === 'storage'
                ? 'border-blue-500 text-blue-400'
                : 'border-transparent text-gray-400 hover:text-gray-200'
            )}
          >
            <HardDrive size={15} />
            <span>Storage & Retention</span>
          </button>
        </div>

        {/* Tab Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-6">
          {activeTab === 'general' && (
            <>
              {/* Reading & Fetch Preferences */}
              <section className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-gray-400">
                  Reading & Sync Preferences
                </h3>
                <div className="bg-gray-950/70 border border-gray-800/80 rounded-xl divide-y divide-gray-800/60">
                  {/* Scroll-to-mark-read */}
                  <div className="flex items-center justify-between gap-4 p-4">
                    <div>
                      <div className="text-sm font-medium text-gray-200">
                        Scroll-to-mark-read
                      </div>
                      <p className="text-xs text-gray-400 mt-0.5">
                        Automatically mark articles as read as they scroll past the top of the list.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings?.scroll_mark_read ?? true}
                      aria-label="Toggle scroll to mark read"
                      disabled={savingKey === 'scroll_mark_read'}
                      onClick={() =>
                        handleToggleSetting('scroll_mark_read', !(settings?.scroll_mark_read ?? true))
                      }
                      className={clsx(
                        'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none disabled:opacity-50',
                        (settings?.scroll_mark_read ?? true) ? 'bg-blue-600' : 'bg-gray-700'
                      )}
                    >
                      <span
                        className={clsx(
                          'pointer-events-none inline-block h-5 w-5 transform rounded-full bg-gray-100 shadow-sm transition-transform',
                          (settings?.scroll_mark_read ?? true) ? 'translate-x-5' : 'translate-x-0'
                        )}
                      />
                    </button>
                  </div>

                  {/* Show AI TL;DR chips */}
                  <div className="flex items-center justify-between gap-4 p-4">
                    <div>
                      <div className="text-sm font-medium text-gray-200">
                        Show AI TL;DR chips
                      </div>
                      <p className="text-xs text-gray-400 mt-0.5">
                        Display concise summary highlights and relevance reason chips on article cards.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings?.show_ai_tldr ?? true}
                      aria-label="Toggle AI TL;DR chips"
                      disabled={savingKey === 'show_ai_tldr'}
                      onClick={() =>
                        handleToggleSetting('show_ai_tldr', !(settings?.show_ai_tldr ?? true))
                      }
                      className={clsx(
                        'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none disabled:opacity-50',
                        (settings?.show_ai_tldr ?? true) ? 'bg-blue-600' : 'bg-gray-700'
                      )}
                    >
                      <span
                        className={clsx(
                          'pointer-events-none inline-block h-5 w-5 transform rounded-full bg-gray-100 shadow-sm transition-transform',
                          (settings?.show_ai_tldr ?? true) ? 'translate-x-5' : 'translate-x-0'
                        )}
                      />
                    </button>
                  </div>

                  {/* Use public proxy fallback */}
                  <div className="flex items-center justify-between gap-4 p-4">
                    <div>
                      <div className="text-sm font-medium text-gray-200">
                        Use public proxy fallback
                      </div>
                      <p className="text-xs text-gray-400 mt-0.5">
                        Attempt public CORS/RSS fallback when a direct feed fetch is blocked or fails.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings?.proxy_fallback_enabled ?? true}
                      aria-label="Toggle public proxy fallback"
                      disabled={savingKey === 'proxy_fallback_enabled'}
                      onClick={() =>
                        handleToggleSetting(
                          'proxy_fallback_enabled',
                          !(settings?.proxy_fallback_enabled ?? true)
                        )
                      }
                      className={clsx(
                        'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none disabled:opacity-50',
                        (settings?.proxy_fallback_enabled ?? true) ? 'bg-blue-600' : 'bg-gray-700'
                      )}
                    >
                      <span
                        className={clsx(
                          'pointer-events-none inline-block h-5 w-5 transform rounded-full bg-gray-100 shadow-sm transition-transform',
                          (settings?.proxy_fallback_enabled ?? true) ? 'translate-x-5' : 'translate-x-0'
                        )}
                      />
                    </button>
                  </div>
                </div>
              </section>

              {/* Optional In-Memory API Key */}
              <section className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-gray-400 flex items-center gap-1.5">
                  <KeyRound size={13} />
                  <span>Session API Key (Optional)</span>
                </h3>
                <form
                  onSubmit={handleApplyApiKey}
                  className="bg-gray-950/70 border border-gray-800/80 rounded-xl p-4 space-y-3"
                >
                  <p className="text-xs text-gray-400">
                    If your Feeda backend requires an API key, enter it here. Stored strictly in memory for this browser session and never persisted to <code className="text-gray-300">localStorage</code>.
                  </p>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex-1">
                      <input
                        type={showApiKey ? 'text' : 'password'}
                        value={apiKeyInput}
                        onChange={(e) => setApiKeyInput(e.target.value)}
                        placeholder="Paste X-API-Key token..."
                        autoComplete="off"
                        className="w-full bg-gray-900 border border-gray-700 rounded-lg px-3 py-2 pr-9 text-sm text-gray-200 placeholder-gray-500 focus:outline-none focus:border-blue-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowApiKey((v) => !v)}
                        aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-200"
                      >
                        {showApiKey ? <EyeOff size={15} /> : <Eye size={15} />}
                      </button>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="submit"
                        className="px-3.5 py-2 bg-blue-600 hover:bg-blue-500 text-gray-100 text-xs font-semibold rounded-lg transition-colors"
                      >
                        Apply Key
                      </button>
                      {apiKeyInput && (
                        <button
                          type="button"
                          onClick={handleClearApiKey}
                          className="px-3 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 text-xs font-medium rounded-lg border border-gray-700 transition-colors"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                </form>
              </section>

              {/* OPML Import / Export Shortcuts */}
              <section className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-gray-400">
                  Subscriptions Backup (OPML)
                </h3>
                <div className="bg-gray-950/70 border border-gray-800/80 rounded-xl p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".opml,.xml"
                    onChange={handleOpmlFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={isImportingOpml}
                    onClick={() => fileInputRef.current?.click()}
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-gray-900 hover:bg-gray-800 text-gray-200 border border-gray-700 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50"
                  >
                    {isImportingOpml ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />}
                    <span>{isImportingOpml ? 'Importing OPML...' : 'Import OPML'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportOpml}
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-gray-900 hover:bg-gray-800 text-gray-200 border border-gray-700 rounded-lg text-xs font-semibold transition-colors"
                  >
                    <Download size={15} />
                    <span>Export OPML</span>
                  </button>
                </div>
              </section>
            </>
          )}

          {activeTab === 'health' && (
            <>
              {/* Summary Strip */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="grid grid-cols-3 gap-2.5 flex-1">
                  <div className="bg-gray-950/80 border border-emerald-500/20 rounded-xl px-3.5 py-2.5">
                    <div className="text-[11px] text-gray-400 uppercase tracking-wider font-semibold">
                      Healthy
                    </div>
                    <div className="text-lg font-bold text-emerald-400 mt-0.5">
                      {healthyCount}
                      <span className="text-xs text-gray-500 font-normal ml-1">/ {totalFeedsCount}</span>
                    </div>
                  </div>
                  <div className="bg-gray-950/80 border border-amber-500/25 rounded-xl px-3.5 py-2.5">
                    <div className="text-[11px] text-gray-400 uppercase tracking-wider font-semibold">
                      Erroring
                    </div>
                    <div className="text-lg font-bold text-amber-400 mt-0.5">{erroringCount}</div>
                  </div>
                  <div className="bg-gray-950/80 border border-gray-700/60 rounded-xl px-3.5 py-2.5">
                    <div className="text-[11px] text-gray-400 uppercase tracking-wider font-semibold">
                      Paused
                    </div>
                    <div className="text-lg font-bold text-gray-300 mt-0.5">{pausedCount}</div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleRefreshHealth}
                  disabled={isRefreshingHealth}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700 rounded-lg text-xs font-medium transition-colors shrink-0 disabled:opacity-50"
                >
                  <RefreshCw size={13} className={isRefreshingHealth ? 'animate-spin' : ''} />
                  <span>Recheck</span>
                </button>
              </div>

              {/* Erroring / Paused Feeds List */}
              {unhealthyFeeds.length === 0 ? (
                <div className="bg-gray-950/60 border border-gray-800 rounded-xl p-8 text-center">
                  <div className="w-11 h-11 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto mb-3">
                    <Check size={20} />
                  </div>
                  <p className="text-sm font-medium text-gray-200">All {totalFeedsCount} feeds are healthy</p>
                  <p className="text-xs text-gray-400 mt-1">
                    No feeds are currently failing or paused.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {unhealthyFeeds.map((feed) => {
                    const isEditingUrl = editingUrlFeedId === feed.id;
                    const isBusy = busyFeedId === feed.id;
                    const failures = feed.consecutive_failures ?? feed.error_count ?? 0;

                    return (
                      <div
                        key={feed.id}
                        className="bg-gray-950/80 border border-gray-800 rounded-xl p-4 space-y-3"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-semibold text-gray-100 truncate">
                                {feed.title || 'Untitled Feed'}
                              </span>
                              {feed.is_paused && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-gray-800 text-gray-300 border border-gray-700">
                                  <PauseCircle size={11} />
                                  Paused
                                </span>
                              )}
                              {failures > 0 && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                  <AlertTriangle size={11} />
                                  {failures} {failures === 1 ? 'failure' : 'failures'}
                                </span>
                              )}
                            </div>

                            {isEditingUrl ? (
                              <div className="mt-2 flex items-center gap-1.5">
                                <input
                                  type="url"
                                  autoFocus
                                  value={editingUrlValue}
                                  onChange={(e) => setEditingUrlValue(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleSaveFeedUrl(feed.id);
                                    if (e.key === 'Escape') setEditingUrlFeedId(null);
                                  }}
                                  className="flex-1 bg-gray-900 border border-blue-500 rounded-lg px-2.5 py-1 text-xs text-gray-100 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleSaveFeedUrl(feed.id)}
                                  className="px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-gray-100 rounded-lg text-xs font-medium disabled:opacity-50"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingUrlFeedId(null)}
                                  className="px-2 py-1 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-lg text-xs"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <div className="mt-1 flex items-center gap-2 text-xs text-gray-400">
                                <span className="truncate font-mono text-[11px]">{feed.url}</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingUrlFeedId(feed.id);
                                    setEditingUrlValue(feed.url);
                                  }}
                                  className="inline-flex items-center gap-1 text-blue-400 hover:text-blue-300 shrink-0"
                                  title="Edit feed URL"
                                >
                                  <Pencil size={11} />
                                  <span>Edit URL</span>
                                </button>
                              </div>
                            )}

                            {feed.last_error && (
                              <p className="mt-2 text-xs text-red-400 bg-red-950/30 border border-red-900/40 rounded-lg px-2.5 py-1.5 break-words">
                                {feed.last_error}
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Actions */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-gray-800/70">
                          <div className="flex items-center gap-2">
                            <label
                              htmlFor={`health-poll-${feed.id}`}
                              className="text-[11px] text-gray-400"
                            >
                              Poll interval:
                            </label>
                            <select
                              id={`health-poll-${feed.id}`}
                              value={feed.poll_interval_minutes || 60}
                              disabled={isBusy}
                              onChange={(e) =>
                                handlePollIntervalChange(feed.id, Number(e.target.value))
                              }
                              className="bg-gray-900 border border-gray-700 rounded-lg px-2 py-1 text-xs text-gray-200 focus:outline-none focus:border-blue-500"
                            >
                              {POLL_INTERVAL_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleTogglePause(feed)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-gray-900 hover:bg-gray-800 text-gray-200 border border-gray-700 transition-colors disabled:opacity-50"
                            >
                              {feed.is_paused ? (
                                <>
                                  <PlayCircle size={13} className="text-emerald-400" />
                                  <span>Resume</span>
                                </>
                              ) : (
                                <>
                                  <PauseCircle size={13} className="text-amber-400" />
                                  <span>Pause</span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleRetryFeed(feed.id)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-gray-100 transition-colors disabled:opacity-50"
                            >
                              {isBusy ? (
                                <Loader2 size={13} className="animate-spin" />
                              ) : (
                                <RefreshCw size={13} />
                              )}
                              <span>Retry Now</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {activeTab === 'storage' && (
            <>
              {/* Database & Maintenance Stats */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-gray-950/70 border border-gray-800 rounded-xl p-4">
                  <div className="flex items-center gap-2 text-xs text-gray-400 font-medium">
                    <Database size={14} className="text-blue-400" />
                    <span>Database Size</span>
                  </div>
                  <div className="text-xl font-bold text-gray-100 mt-1.5">
                    {formatBytesToMb(settings?.db_size_bytes)}
                  </div>
                </div>

                <div className="bg-gray-950/70 border border-gray-800 rounded-xl p-4">
                  <div className="flex items-center gap-2 text-xs text-gray-400 font-medium">
                    <HardDrive size={14} className="text-emerald-400" />
                    <span>Last Maintenance</span>
                  </div>
                  <div className="text-sm font-semibold text-gray-200 mt-2">
                    {formattedLastMaintenance}
                  </div>
                </div>
              </div>

              {/* Retention Policy */}
              <form
                onSubmit={handleSaveRetention}
                className="bg-gray-950/70 border border-gray-800 rounded-xl p-4 space-y-3"
              >
                <div>
                  <label
                    htmlFor="retention-days-input"
                    className="block text-sm font-medium text-gray-200"
                  >
                    Article Retention Window (days)
                  </label>
                  <p className="text-xs text-gray-400 mt-0.5">
                    Read, unstarred articles older than this many days are pruned during maintenance. Starred and board-saved articles are always kept.
                  </p>
                </div>
                <div className="flex items-center gap-2.5">
                  <input
                    id="retention-days-input"
                    type="number"
                    min={1}
                    max={3650}
                    value={retentionDaysInput}
                    onChange={(e) => setRetentionDaysInput(e.target.value)}
                    className="w-28 bg-gray-900 border border-gray-700 rounded-lg px-3 py-1.5 text-sm text-gray-100 focus:outline-none focus:border-blue-500"
                  />
                  <span className="text-xs text-gray-400">days (default 90)</span>
                  <button
                    type="submit"
                    disabled={savingKey === 'retention_days'}
                    className="ml-auto px-3.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-gray-100 text-xs font-semibold rounded-lg transition-colors disabled:opacity-50"
                  >
                    {savingKey === 'retention_days' ? 'Saving...' : 'Save Retention'}
                  </button>
                </div>
              </form>

              {/* Run Maintenance Now */}
              <div className="bg-gray-950/70 border border-gray-800 rounded-xl p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-gray-200">
                      Database Maintenance
                    </div>
                    <p className="text-xs text-gray-400 mt-0.5">
                      Prune expired articles, orphaned story clusters, and stale learned terms.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isRunningMaintenance}
                    onClick={handleRunMaintenance}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-gray-800 hover:bg-gray-700 text-gray-100 border border-gray-700 rounded-lg text-xs font-semibold transition-colors shrink-0 disabled:opacity-50"
                  >
                    {isRunningMaintenance ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <HardDrive size={14} />
                    )}
                    <span>{isRunningMaintenance ? 'Running...' : 'Run Maintenance Now'}</span>
                  </button>
                </div>

                {maintenanceResult && (
                  <div className="p-3 bg-emerald-500/10 border border-emerald-500/25 rounded-lg text-xs text-emerald-300 space-y-1">
                    <div className="font-semibold">Maintenance completed</div>
                    <div className="text-emerald-200/90">
                      Pruned {maintenanceResult.deleted_articles} articles,{' '}
                      {maintenanceResult.deleted_clusters} clusters, and{' '}
                      {maintenanceResult.pruned_terms} stale terms.
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-gray-800 bg-gray-900/90 flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-200 text-xs font-semibold rounded-lg border border-gray-700 transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
