import { useEffect, useRef } from 'react';
import { useAppStore } from '../stores/appStore';
import { useConfirmStore } from '../stores/confirmStore';
import type { LikelihoodFilter } from '../types';

export function useKeyboard() {
  const {
    navigateArticle,
    selectedArticle,
    markArticleRead,
    markArticleUnread,
    toggleArticleStar,
    markAllAsRead,
    refreshFeed,
    refreshFolder,
    refreshAllFeeds,
    fetchInterestBoard,
    fetchInterestTrends,
    fetchLearningInspector,
    selectedFeedId,
    selectedFolderId,
    filterView,
    readerPaneOpen,
    minimizeReader,
    expandReader,
    closeReader,
    toggleReaderExpanded,
    openArticleWebsite,
    setFilterView,
    likelihoodFilter,
    setLikelihoodFilter,
    addFeedModalOpen,
    setAddFeedModalOpen,
    manageFeedsModalOpen,
    setManageFeedsModalOpen,
    saveToBoardModalOpen,
    setSaveToBoardModalOpen,
    createBoardModalOpen,
    setCreateBoardModalOpen,
    selectFolderModalOpen,
    setSelectFolderModalOpen,
    shortcutsModalOpen,
    setShortcutsModalOpen,
    boardSwitcherModalOpen,
    setBoardSwitcherModalOpen,
    settingsModalOpen,
    setSettingsModalOpen,
    mobileSearchOpen,
    setMobileSearchOpen,
  } = useAppStore();

  const confirmDialogOpen = useConfirmStore((s) => s.isOpen);
  const closeConfirmDialog = useConfirmStore((s) => s.closeDialog);

  const lastGPressRef = useRef<number>(0);

  useEffect(() => {
    const isAnyModalOpen = () =>
      useConfirmStore.getState().isOpen ||
      confirmDialogOpen ||
      shortcutsModalOpen ||
      boardSwitcherModalOpen ||
      createBoardModalOpen ||
      saveToBoardModalOpen ||
      selectFolderModalOpen ||
      manageFeedsModalOpen ||
      addFeedModalOpen ||
      settingsModalOpen;

    const closeTopmostModal = () => {
      const confirmState = useConfirmStore.getState();
      if (confirmState.isOpen || confirmDialogOpen) {
        confirmState.options?.onCancel?.();
        closeConfirmDialog();
        return true;
      }
      if (shortcutsModalOpen) {
        setShortcutsModalOpen(false);
        return true;
      }
      if (boardSwitcherModalOpen) {
        setBoardSwitcherModalOpen(false);
        return true;
      }
      if (createBoardModalOpen) {
        setCreateBoardModalOpen(false);
        return true;
      }
      if (saveToBoardModalOpen) {
        setSaveToBoardModalOpen(false);
        return true;
      }
      if (selectFolderModalOpen) {
        setSelectFolderModalOpen(false, null);
        return true;
      }
      if (manageFeedsModalOpen) {
        setManageFeedsModalOpen(false);
        return true;
      }
      if (addFeedModalOpen) {
        setAddFeedModalOpen(false);
        return true;
      }
      if (settingsModalOpen) {
        setSettingsModalOpen(false);
        return true;
      }
      return false;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const modalOpen = isAnyModalOpen();

      // Always let Escape close topmost open modal cleanly, even if focused inside a modal input
      if (e.key === 'Escape' && modalOpen) {
        e.preventDefault();
        closeTopmostModal();
        return;
      }

      // Block all triage / navigation shortcuts while any modal is open
      if (modalOpen) {
        return;
      }

      // Ignore if focus is in an input, textarea, select, or contentEditable element
      const activeEl = document.activeElement as HTMLElement | null;
      if (
        activeEl?.tagName === 'INPUT' ||
        activeEl?.tagName === 'TEXTAREA' ||
        activeEl?.tagName === 'SELECT' ||
        activeEl?.isContentEditable
      ) {
        if (e.key === 'Escape') {
          activeEl.blur();
        }
        return;
      }

      const now = Date.now();
      const isGChord = now - lastGPressRef.current < 1500;

      // Two-key chord handler for 'g' navigation (gt, gf, gu, gs, ga)
      if (isGChord && !e.metaKey && !e.ctrlKey && !e.altKey) {
        lastGPressRef.current = 0;
        switch (e.key.toLowerCase()) {
          case 't':
            e.preventDefault();
            setFilterView('today');
            return;
          case 'f':
            e.preventDefault();
            setFilterView('for-you');
            return;
          case 'u':
            e.preventDefault();
            setFilterView('unread');
            return;
          case 's':
            e.preventDefault();
            setFilterView('starred');
            return;
          case 'a':
            e.preventDefault();
            setFilterView('all');
            return;
        }
      }

      // Record 'g' press for chord
      if (e.key === 'g' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        lastGPressRef.current = now;
        return;
      }

      // Ignore browser/OS modifier combinations for single-key shortcuts
      if (e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }

      // Mark read tiers: Shift+A, Shift+D, Shift+W
      if (e.shiftKey && (e.key === 'A' || e.key === 'a')) {
        e.preventDefault();
        markAllAsRead('all');
        return;
      }
      if (e.shiftKey && (e.key === 'D' || e.key === 'd')) {
        e.preventDefault();
        markAllAsRead('1d');
        return;
      }
      if (e.shiftKey && (e.key === 'W' || e.key === 'w')) {
        e.preventDefault();
        markAllAsRead('1w');
        return;
      }

      // Show Shortcuts Modal: '?' or 'Shift + /'
      if (e.key === '?' || (e.key === '/' && e.shiftKey)) {
        e.preventDefault();
        setShortcutsModalOpen(true);
        return;
      }

      // Quick Board Switcher: 'b'
      if (e.key === 'b' && !e.shiftKey) {
        e.preventDefault();
        setBoardSwitcherModalOpen(true);
        return;
      }

      // Likelihood keys: 1 (Likely), 2 (All), 3 (Less Likely), l (Cycle)
      if (e.key === '1') {
        setLikelihoodFilter('likely');
        return;
      }
      if (e.key === '2') {
        setLikelihoodFilter('all');
        return;
      }
      if (e.key === '3') {
        setLikelihoodFilter('not_likely');
        return;
      }
      if (e.key === 'l' && !e.shiftKey) {
        const cycleMap: Record<string, LikelihoodFilter> = {
          likely: 'all',
          all: 'not_likely',
          not_likely: 'likely',
        };
        setLikelihoodFilter(cycleMap[likelihoodFilter] || 'all');
        return;
      }

      // Other actions
      switch (e.key) {
        case 'j':
          navigateArticle('next');
          break;
        case 'k':
          navigateArticle('prev');
          break;
        case 'm':
          if (selectedArticle) {
            if (selectedArticle.is_read) {
              markArticleUnread(selectedArticle.id);
            } else {
              markArticleRead(selectedArticle.id);
            }
          }
          break;
        case 's':
          if (selectedArticle) {
            toggleArticleStar(selectedArticle.id);
          }
          break;
        case 'v':
          if (selectedArticle?.url) {
            openArticleWebsite(selectedArticle.id, selectedArticle.url);
          }
          break;
        case 'p':
          e.preventDefault();
          if (readerPaneOpen) {
            minimizeReader();
          } else {
            expandReader();
          }
          break;
        case 'f':
          if (readerPaneOpen) {
            e.preventDefault();
            toggleReaderExpanded();
          }
          break;
        case 'r':
          if (selectedFeedId) {
            refreshFeed(selectedFeedId);
          } else if (selectedFolderId) {
            refreshFolder(selectedFolderId);
          } else if (filterView === 'interests') {
            fetchInterestBoard();
          } else if (filterView === 'trends') {
            fetchInterestTrends();
            fetchLearningInspector();
          } else {
            refreshAllFeeds();
          }
          break;
        case '/': {
          e.preventDefault();
          const searchInput = document.getElementById('search-input') as HTMLInputElement | null;
          const isVisible = Boolean(
            searchInput &&
            (searchInput.offsetWidth > 0 || searchInput.offsetHeight > 0 || searchInput.getClientRects().length > 0)
          );
          if (searchInput && isVisible) {
            searchInput.focus();
          } else {
            setMobileSearchOpen(true);
            requestAnimationFrame(() => {
              const input = document.getElementById('search-input') as HTMLInputElement | null;
              input?.focus();
            });
          }
          break;
        }
        case 'Escape':
          if (mobileSearchOpen) {
            setMobileSearchOpen(false);
          } else if (readerPaneOpen) {
            closeReader();
          }
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    navigateArticle,
    selectedArticle,
    markArticleRead,
    markArticleUnread,
    toggleArticleStar,
    markAllAsRead,
    refreshFeed,
    refreshFolder,
    refreshAllFeeds,
    fetchInterestBoard,
    fetchInterestTrends,
    fetchLearningInspector,
    selectedFeedId,
    selectedFolderId,
    filterView,
    readerPaneOpen,
    minimizeReader,
    expandReader,
    closeReader,
    toggleReaderExpanded,
    openArticleWebsite,
    setFilterView,
    likelihoodFilter,
    setLikelihoodFilter,
    addFeedModalOpen,
    setAddFeedModalOpen,
    manageFeedsModalOpen,
    setManageFeedsModalOpen,
    saveToBoardModalOpen,
    setSaveToBoardModalOpen,
    createBoardModalOpen,
    setCreateBoardModalOpen,
    selectFolderModalOpen,
    setSelectFolderModalOpen,
    shortcutsModalOpen,
    setShortcutsModalOpen,
    boardSwitcherModalOpen,
    setBoardSwitcherModalOpen,
    settingsModalOpen,
    setSettingsModalOpen,
    mobileSearchOpen,
    setMobileSearchOpen,
    confirmDialogOpen,
    closeConfirmDialog,
  ]);
}
