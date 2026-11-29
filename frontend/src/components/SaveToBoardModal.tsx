import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  X,
  FolderKanban,
  Check,
  Plus,
  StickyNote,
  Loader2,
} from 'lucide-react';
import { useAppStore } from '../stores/appStore';
import { api } from '../api/client';
import type { Article } from '../types';
import clsx from 'clsx';

interface SaveToBoardModalContentProps {
  article: Article;
}

function SaveToBoardModalContent({ article }: SaveToBoardModalContentProps) {
  const {
    setSaveToBoardModalOpen,
    boards,
    selectedBoardId,
    createBoard,
    saveArticleToBoard,
    removeArticleFromBoard,
    updateBoardArticleNote,
  } = useAppStore();

  const [savedBoardIds, setSavedBoardIds] = useState<Set<number>>(() => new Set());
  const [boardNotes, setBoardNotes] = useState<Record<number, string>>({});
  const [initialBoardNotes, setInitialBoardNotes] = useState<Record<number, string>>({});
  const [activeNoteBoardId, setActiveNoteBoardId] = useState<number | null>(null);
  const [unassignedNote, setUnassignedNote] = useState<string>(article.board_note || '');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isCreatingBoard, setIsCreatingBoard] = useState<boolean>(false);
  const [newBoardName, setNewBoardName] = useState<string>('');
  const [actionInProgress, setActionInProgress] = useState<number | null>(null);
  const [isSavingNote, setIsSavingNote] = useState<boolean>(false);
  const [noteSavedMessage, setNoteSavedMessage] = useState<boolean>(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;

    api
      .getArticleBoards(article.id)
      .then((res) => {
        if (!isMounted) return;
        const memberships = res.boards || [];
        const ids = new Set(memberships.map((b) => b.board_id));
        const notesMap: Record<number, string> = {};
        for (const membership of memberships) {
          notesMap[membership.board_id] = membership.note || '';
        }

        setSavedBoardIds(ids);
        setBoardNotes(notesMap);
        setInitialBoardNotes(notesMap);

        if (selectedBoardId && ids.has(selectedBoardId)) {
          setActiveNoteBoardId(selectedBoardId);
        } else if (memberships.length > 0) {
          setActiveNoteBoardId(memberships[0].board_id);
        } else {
          setActiveNoteBoardId(null);
        }
      })
      .catch((err) => {
        console.warn('Failed to get article boards:', err);
        if (!isMounted) return;
        if (selectedBoardId && article.board_note) {
          setBoardNotes({ [selectedBoardId]: article.board_note });
          setInitialBoardNotes({ [selectedBoardId]: article.board_note });
        }
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [article.id, article.board_note, selectedBoardId]);

  const dirtyBoardIds = useMemo(() => {
    return Array.from(savedBoardIds).filter((boardId) => {
      const current = (boardNotes[boardId] ?? '').trim();
      const initial = (initialBoardNotes[boardId] ?? '').trim();
      return current !== initial;
    });
  }, [savedBoardIds, boardNotes, initialBoardNotes]);

  const handleClose = useCallback(() => {
    if (!isSavingNote) {
      setSaveToBoardModalOpen(false);
    }
  }, [isSavingNote, setSaveToBoardModalOpen]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleClose]);

  const saveDirtyNotes = async (): Promise<boolean> => {
    if (dirtyBoardIds.length === 0) return true;
    setIsSavingNote(true);
    setSaveError(null);

    try {
      for (const boardId of dirtyBoardIds) {
        const trimmed = (boardNotes[boardId] ?? '').trim();
        await updateBoardArticleNote(boardId, article.id, trimmed);
      }

      setInitialBoardNotes((prev) => {
        const next = { ...prev };
        for (const boardId of dirtyBoardIds) {
          next[boardId] = (boardNotes[boardId] ?? '').trim();
        }
        return next;
      });
      setBoardNotes((prev) => {
        const next = { ...prev };
        for (const boardId of dirtyBoardIds) {
          next[boardId] = (prev[boardId] ?? '').trim();
        }
        return next;
      });
      setNoteSavedMessage(true);
      setTimeout(() => setNoteSavedMessage(false), 2000);
      return true;
    } catch (err) {
      console.error('Error saving note:', err);
      setSaveError('Failed to save note changes. Please try again.');
      return false;
    } finally {
      setIsSavingNote(false);
    }
  };

  const handleDone = async () => {
    if (isSavingNote) return;
    if (dirtyBoardIds.length > 0) {
      const saved = await saveDirtyNotes();
      if (!saved) return;
    }
    setSaveToBoardModalOpen(false);
  };

  const handleToggleBoard = async (boardId: number) => {
    if (actionInProgress !== null) return;
    setActionInProgress(boardId);
    setSaveError(null);

    const isCurrentlySaved = savedBoardIds.has(boardId);

    try {
      if (isCurrentlySaved) {
        await removeArticleFromBoard(boardId, article.id);
        setSavedBoardIds((prev) => {
          const next = new Set(prev);
          next.delete(boardId);
          if (activeNoteBoardId === boardId) {
            const firstRemaining = next.values().next().value ?? null;
            setActiveNoteBoardId(firstRemaining);
          }
          return next;
        });
      } else {
        const existingDraft = boardNotes[boardId];
        const noteToSave = (
          existingDraft !== undefined ? existingDraft : unassignedNote
        ).trim();

        await saveArticleToBoard(
          boardId,
          article.id,
          noteToSave ? noteToSave : undefined
        );
        setSavedBoardIds((prev) => {
          const next = new Set(prev);
          next.add(boardId);
          return next;
        });
        setBoardNotes((prev) => ({
          ...prev,
          [boardId]: noteToSave,
        }));
        setInitialBoardNotes((prev) => ({
          ...prev,
          [boardId]: noteToSave,
        }));
        setActiveNoteBoardId(boardId);
      }
    } catch (err) {
      console.error('Error toggling board membership:', err);
      setSaveError('Failed to update board membership.');
    } finally {
      setActionInProgress(null);
    }
  };

  const handleCreateAndSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newBoardName.trim();
    if (!trimmed) return;

    setSaveError(null);
    try {
      const newBoard = await createBoard(trimmed);
      setNewBoardName('');
      setIsCreatingBoard(false);

      const noteToSave = unassignedNote.trim();
      await saveArticleToBoard(
        newBoard.id,
        article.id,
        noteToSave ? noteToSave : undefined
      );
      setSavedBoardIds((prev) => {
        const next = new Set(prev);
        next.add(newBoard.id);
        return next;
      });
      setBoardNotes((prev) => ({
        ...prev,
        [newBoard.id]: noteToSave,
      }));
      setInitialBoardNotes((prev) => ({
        ...prev,
        [newBoard.id]: noteToSave,
      }));
      setActiveNoteBoardId(newBoard.id);
    } catch (err) {
      console.error('Error creating board:', err);
      setSaveError('Failed to create board.');
    }
  };

  const savedBoardsList = boards.filter((b) => savedBoardIds.has(b.id));
  const resolvedActiveBoardId =
    activeNoteBoardId !== null && savedBoardIds.has(activeNoteBoardId)
      ? activeNoteBoardId
      : (savedBoardsList[0]?.id ?? null);

  const activeBoard =
    resolvedActiveBoardId !== null
      ? boards.find((b) => b.id === resolvedActiveBoardId) || null
      : null;

  const currentNoteValue =
    resolvedActiveBoardId !== null
      ? (boardNotes[resolvedActiveBoardId] ?? '')
      : unassignedNote;

  const handleNoteChange = (value: string) => {
    if (resolvedActiveBoardId !== null) {
      setBoardNotes((prev) => ({
        ...prev,
        [resolvedActiveBoardId]: value,
      }));
    } else {
      setUnassignedNote(value);
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center sm:p-4"
      onClick={handleClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="save-to-board-title"
        onClick={(e) => e.stopPropagation()}
        className="bg-gray-900 border border-gray-800 w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl overflow-hidden shadow-2xl flex flex-col max-h-[85vh] animate-in slide-in-from-bottom-4 sm:slide-in-from-bottom-0 sm:zoom-in-95 duration-200"
      >
        {/* Top Header */}
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-gray-800 shrink-0">
          <div className="flex items-center gap-2">
            <FolderKanban size={18} className="text-blue-400" />
            <h2 id="save-to-board-title" className="font-semibold text-gray-100 text-base">
              Save to Board
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close dialog"
            className="p-1 text-gray-400 hover:text-gray-200 rounded-lg hover:bg-gray-800 transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Article Preview */}
        <div className="px-4 py-3 bg-gray-950/60 border-b border-gray-800 shrink-0">
          <div className="text-[11px] font-medium text-gray-400 mb-1 truncate">
            {article.feed_title}
          </div>
          <div className="text-sm font-semibold text-gray-200 line-clamp-2 leading-snug">
            {article.title}
          </div>
        </div>

        {/* Boards List & Form */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {saveError && (
            <div className="p-2.5 bg-red-500/10 border border-red-500/30 text-red-400 text-xs rounded-lg">
              {saveError}
            </div>
          )}

          {/* Quick Create Board Section */}
          {isCreatingBoard ? (
            <form onSubmit={handleCreateAndSave} className="flex gap-2">
              <input
                type="text"
                autoFocus
                placeholder="Board name"
                value={newBoardName}
                onChange={(e) => setNewBoardName(e.target.value)}
                className="flex-1 bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-blue-500"
              />
              <button
                type="submit"
                disabled={!newBoardName.trim()}
                className="bg-blue-600 hover:bg-blue-500 text-gray-100 px-3.5 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
              >
                Create
              </button>
              <button
                type="button"
                onClick={() => setIsCreatingBoard(false)}
                className="text-gray-400 hover:text-gray-200 px-2 py-2 text-sm"
              >
                Cancel
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setIsCreatingBoard(true)}
              className="w-full flex items-center justify-center gap-2 py-2 px-3 border border-dashed border-gray-700 hover:border-blue-500/50 rounded-lg text-xs font-medium text-gray-300 hover:text-blue-400 bg-gray-800/40 hover:bg-gray-800/80 transition-colors"
            >
              <Plus size={14} />
              <span>Create new board</span>
            </button>
          )}

          {/* Boards List */}
          <div className="space-y-1">
            <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wider mb-2">
              Your Boards
            </div>

            {isLoading ? (
              <div className="flex items-center justify-center py-6 text-gray-500">
                <Loader2 size={20} className="animate-spin text-blue-400 mr-2" />
                <span className="text-sm">Loading boards...</span>
              </div>
            ) : boards.length === 0 ? (
              <div className="text-center py-6 text-gray-500 text-xs">
                No boards yet. Create your first board above!
              </div>
            ) : (
              boards.map((board) => {
                const isSaved = savedBoardIds.has(board.id);
                const isPending = actionInProgress === board.id;
                const boardNoteText = (boardNotes[board.id] ?? '').trim();
                const isEditingNote = resolvedActiveBoardId === board.id;

                return (
                  <div
                    key={board.id}
                    onClick={() => handleToggleBoard(board.id)}
                    className={clsx(
                      'flex items-center justify-between p-3 rounded-xl cursor-pointer transition-colors border',
                      isSaved
                        ? 'bg-blue-500/10 border-blue-500/30 text-gray-100'
                        : 'bg-gray-800/40 hover:bg-gray-800 border-gray-800/60 text-gray-300'
                    )}
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1 mr-3">
                      <FolderKanban
                        size={18}
                        className={isSaved ? 'text-blue-400 shrink-0' : 'text-gray-500 shrink-0'}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium truncate">{board.name}</div>
                        <div className="text-xs text-gray-500 flex items-center gap-2">
                          <span>
                            {board.article_count}{' '}
                            {board.article_count === 1 ? 'article' : 'articles'}
                          </span>
                          {isSaved && boardNoteText && (
                            <span className="text-amber-400/90 truncate max-w-[160px]">
                              • {boardNoteText}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {isSaved && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveNoteBoardId(board.id);
                          }}
                          title={`Edit note for ${board.name}`}
                          className={clsx(
                            'p-1.5 rounded-lg border text-xs transition-colors',
                            isEditingNote
                              ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                              : 'bg-gray-800 border-gray-700 text-gray-400 hover:text-amber-300'
                          )}
                        >
                          <StickyNote size={13} />
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isPending}
                        aria-label={isSaved ? `Remove from ${board.name}` : `Save to ${board.name}`}
                        className={clsx(
                          'flex items-center justify-center w-7 h-7 rounded-lg border text-xs font-medium transition-colors shrink-0',
                          isSaved
                            ? 'bg-blue-600 border-blue-500 text-gray-100'
                            : 'border-gray-700 bg-gray-800 text-gray-400 hover:text-gray-200'
                        )}
                      >
                        {isPending ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : isSaved ? (
                          <Check size={14} />
                        ) : (
                          <Plus size={14} />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Per-Board Personal Note Section */}
          <div className="pt-2 border-t border-gray-800">
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="board-note"
                className="flex items-center gap-1.5 text-xs font-semibold text-gray-300"
              >
                <StickyNote size={14} className="text-amber-400" />
                <span>
                  {activeBoard ? `Note for "${activeBoard.name}"` : 'Personal Note'}
                </span>
              </label>
              {noteSavedMessage && (
                <span className="text-[11px] text-green-400 font-medium">
                  Note saved!
                </span>
              )}
            </div>

            {savedBoardsList.length > 1 && (
              <div className="flex items-center gap-1.5 flex-wrap mb-2">
                {savedBoardsList.map((board) => {
                  const isActive = resolvedActiveBoardId === board.id;
                  const isBoardDirty = dirtyBoardIds.includes(board.id);
                  return (
                    <button
                      key={board.id}
                      type="button"
                      onClick={() => setActiveNoteBoardId(board.id)}
                      className={clsx(
                        'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors',
                        isActive
                          ? 'bg-blue-500/15 border-blue-500/40 text-blue-300'
                          : 'bg-gray-800/60 border-gray-700/60 text-gray-400 hover:text-gray-200'
                      )}
                    >
                      <span className="truncate max-w-[120px]">{board.name}</span>
                      {isBoardDirty && (
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-amber-400"
                          title="Unsaved note changes"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            <textarea
              id="board-note"
              rows={3}
              value={currentNoteValue}
              onChange={(e) => handleNoteChange(e.target.value)}
              placeholder={
                activeBoard
                  ? `Add notes or takeaways for ${activeBoard.name}...`
                  : 'Add your personal insights, takeaways, or tags...'
              }
              className="w-full bg-gray-800 border border-gray-700 rounded-lg p-2.5 text-xs text-gray-200 placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none leading-relaxed"
            />

            {savedBoardIds.size > 0 && dirtyBoardIds.length > 0 && (
              <div className="flex justify-end mt-2">
                <button
                  type="button"
                  onClick={() => {
                    void saveDirtyNotes();
                  }}
                  disabled={isSavingNote}
                  className="flex items-center gap-1.5 bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700 text-xs px-3 py-1.5 rounded-lg transition-colors font-medium disabled:opacity-50"
                >
                  {isSavingNote && <Loader2 size={12} className="animate-spin" />}
                  <span>
                    Save note {dirtyBoardIds.length > 1 ? `changes (${dirtyBoardIds.length})` : 'changes'}
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 bg-gray-950 border-t border-gray-800 flex items-center justify-between shrink-0">
          <span className="text-[11px] text-gray-500">
            {dirtyBoardIds.length > 0 ? 'Unsaved note edits will be saved' : ''}
          </span>
          <button
            type="button"
            disabled={isSavingNote}
            onClick={() => {
              void handleDone();
            }}
            className="flex items-center gap-1.5 px-4 py-1.5 bg-blue-600 hover:bg-blue-500 text-gray-100 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50"
          >
            {isSavingNote && <Loader2 size={12} className="animate-spin" />}
            <span>Done</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function SaveToBoardModal() {
  const { saveToBoardModalOpen, targetArticleForBoard } = useAppStore();

  if (!saveToBoardModalOpen || !targetArticleForBoard) return null;

  return <SaveToBoardModalContent key={targetArticleForBoard.id} article={targetArticleForBoard} />;
}
