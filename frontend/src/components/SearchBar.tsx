import { useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import clsx from 'clsx';
import { useAppStore } from '../stores/appStore';

interface SearchBarProps {
  inputId?: string;
  placeholder?: string;
  unreadOnly?: boolean;
  onToggleUnreadOnly?: (next: boolean) => void;
  showFilterChips?: boolean;
  className?: string;
}

export function SearchBar({
  inputId = 'search-input',
  placeholder = 'Search articles... (/)',
  unreadOnly,
  onToggleUnreadOnly,
  showFilterChips = true,
  className,
}: SearchBarProps) {
  const { searchQuery, setSearchQuery, showRead, setShowRead } = useAppStore();
  const [localQuery, setLocalQuery] = useState(searchQuery);
  const [prevStoreQuery, setPrevStoreQuery] = useState(searchQuery);
  const inputRef = useRef<HTMLInputElement>(null);

  // Sync external store searchQuery clears/changes without triggering set-state-in-effect
  if (searchQuery !== prevStoreQuery) {
    setPrevStoreQuery(searchQuery);
    if (searchQuery !== localQuery) {
      setLocalQuery(searchQuery);
    }
  }

  // Debounce local input changes to store
  useEffect(() => {
    if (localQuery === searchQuery) return;
    const timer = setTimeout(() => {
      setSearchQuery(localQuery);
    }, 300);

    return () => clearTimeout(timer);
  }, [localQuery, searchQuery, setSearchQuery]);

  const effectiveUnreadOnly = unreadOnly !== undefined ? unreadOnly : !showRead;

  const handleToggleUnread = () => {
    const next = !effectiveUnreadOnly;
    if (onToggleUnreadOnly) {
      onToggleUnreadOnly(next);
    } else {
      setShowRead(!next);
    }
  };

  const handleClear = () => {
    setLocalQuery('');
    setPrevStoreQuery('');
    setSearchQuery('');
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (localQuery) {
        e.preventDefault();
        handleClear();
      } else {
        inputRef.current?.blur();
      }
    }
  };

  return (
    <div className={clsx('flex flex-col sm:flex-row sm:items-center gap-2', className)}>
      <div className="relative flex-1 min-w-0">
        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
          <Search size={15} className="text-gray-500" />
        </div>
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          aria-label="Search articles"
          placeholder={placeholder}
          value={localQuery}
          onChange={(e) => setLocalQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          className="block w-full pl-9 pr-9 py-1.5 bg-gray-950 border border-gray-700/60 rounded-lg text-sm text-gray-200 placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500 transition-colors"
        />
        {localQuery ? (
          <button
            type="button"
            onClick={handleClear}
            aria-label="Clear search"
            title="Clear search"
            className="absolute inset-y-0 right-0 pr-2.5 flex items-center text-gray-400 hover:text-gray-200 transition-colors"
          >
            <X size={15} />
          </button>
        ) : (
          <div className="hidden sm:flex absolute inset-y-0 right-0 pr-2.5 items-center pointer-events-none">
            <kbd className="px-1.5 py-0.5 text-[10px] font-mono text-gray-500 bg-gray-900 border border-gray-800 rounded">
              /
            </kbd>
          </div>
        )}
      </div>

      {showFilterChips && (
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            aria-pressed={effectiveUnreadOnly}
            onClick={handleToggleUnread}
            className={clsx(
              'px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap',
              effectiveUnreadOnly
                ? 'bg-blue-500/15 text-blue-300 border-blue-500/40'
                : 'bg-gray-900 text-gray-400 border-gray-700/60 hover:text-gray-200 hover:border-gray-600'
            )}
          >
            Unread only
          </button>
        </div>
      )}
    </div>
  );
}
