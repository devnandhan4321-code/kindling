import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  ArrowUpRight,
  BookMarked,
  FileText,
  Flame,
  Library,
  ListTodo,
  NotebookPen,
  Search,
  Sparkles,
  Timer,
} from 'lucide-react';
import { searchApi } from '../lib/api.js';
import { useDebouncedValue } from '../hooks/useDebouncedValue.js';
import { Spinner } from './States.jsx';

const GROUP_META = {
  subjects: { label: 'Subjects', icon: BookMarked },
  tasks: { label: 'Tasks', icon: ListTodo },
  notes: { label: 'Notes', icon: NotebookPen },
  papers: { label: 'Question papers', icon: FileText },
  jump: { label: 'Jump to', icon: ArrowUpRight },
};

const QUICK_LINKS = [
  { id: 'jump-dashboard', group: 'jump', icon: Flame, title: 'Dashboard', subtitle: 'Streaks, goals and weekly rhythm', meta: 'Go', route: '/' },
  { id: 'jump-focus', group: 'jump', icon: Timer, title: 'Focus room', subtitle: 'Start a timer or log a session', meta: 'Go', route: '/focus' },
  { id: 'jump-tasks', group: 'jump', icon: ListTodo, title: 'Tasks', subtitle: 'Kanban board and deadlines', meta: 'Go', route: '/tasks' },
  { id: 'jump-library', group: 'jump', icon: Library, title: 'Library', subtitle: 'Notes and question papers', meta: 'Go', route: '/library' },
  { id: 'jump-coach', group: 'jump', icon: Sparkles, title: 'Study coach', subtitle: 'Recommendations and chat', meta: 'Go', route: '/coach' },
];

export function CommandPalette({ onClose }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const debounced = useDebouncedValue(query.trim(), 220);
  const [state, setState] = useState({ status: 'idle', groups: {}, detail: '' });
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const closeRef = useRef(onClose);

  useEffect(() => {
    closeRef.current = onClose;
  });

  // Lock page scroll + restore focus when the palette closes.
  useEffect(() => {
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
      if (previousFocus && typeof previousFocus.focus === 'function') {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  // Query the backend when the debounced term is long enough.
  useEffect(() => {
    const term = debounced.trim();
    if (term.length < 2) {
      setState({ status: 'idle', groups: {}, detail: '' });
      setActiveIndex(0);
      return undefined;
    }
    let cancelled = false;
    setState((current) => ({ ...current, status: 'loading' }));
    searchApi
      .query(term)
      .then((data) => {
        if (cancelled) return;
        setState({ status: 'done', groups: data.groups || {}, detail: data.detail || '' });
        setActiveIndex(0);
      })
      .catch((error) => {
        if (cancelled) return;
        setState({ status: 'error', groups: {}, detail: error.message || 'Search is unavailable right now.' });
      });
    return () => {
      cancelled = true;
    };
  }, [debounced]);

  const term = query.trim();
  const isSearching = term.length >= 2;

  // Flat, ordered list used for keyboard navigation and rendering.
  const items = useMemo(() => {
    if (!isSearching) return QUICK_LINKS;
    const flat = [];
    Object.keys(GROUP_META).forEach((group) => {
      if (group === 'jump') return;
      (state.groups[group] || []).forEach((row) => flat.push({ ...row, group }));
    });
    return flat;
  }, [isSearching, state.groups]);

  // Keep the active row visible while arrow-keying through long results.
  useEffect(() => {
    const node = listRef.current?.querySelector('[data-active="true"]');
    if (node && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  function go(item) {
    if (!item) return;
    closeRef.current?.();
    navigate(item.route);
  }

  function handleKeyDown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeRef.current?.();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (items.length) setActiveIndex((index) => (index + 1) % items.length);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (items.length) setActiveIndex((index) => (index - 1 + items.length) % items.length);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (state.status !== 'loading' && items[activeIndex]) go(items[activeIndex]);
    }
  }

  // Grouped render model: consecutive items sharing a group key.
  const sections = useMemo(() => {
    const grouped = [];
    let cursor = 0;
    items.forEach((item) => {
      const last = grouped[grouped.length - 1];
      if (last && last.group === item.group) {
        last.rows.push({ item, index: cursor });
      } else {
        grouped.push({ group: item.group, rows: [{ item, index: cursor }] });
      }
      cursor += 1;
    });
    return grouped;
  }, [items]);

  const activeId = items[activeIndex] ? `palette-item-${activeIndex}` : undefined;

  return createPortal(
    <div
      className="palette-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeRef.current?.();
      }}
    >
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search Kindling" onKeyDown={handleKeyDown}>
        <div className="palette-input-row">
          <Search size={18} className="palette-search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            className="palette-input"
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            placeholder="Search subjects, tasks, notes, papers..."
            aria-label="Search your study data"
            aria-controls="palette-results"
            aria-activedescendant={activeId}
            autoComplete="off"
            spellCheck="false"
            autoFocus
          />
          {state.status === 'loading' && <Spinner size={16} label="Searching" />}
          <button type="button" className="palette-esc" onClick={() => closeRef.current?.()}>
            esc
          </button>
        </div>

        <div className="palette-results" id="palette-results" role="listbox" aria-label="Search results" ref={listRef}>
          {isSearching && state.status === 'loading' && items.length === 0 && (
            <p className="palette-note">Looking through your study shelf...</p>
          )}

          {isSearching && state.status === 'error' && (
            <p className="palette-note palette-note-error" role="alert">
              {state.detail}
            </p>
          )}

          {isSearching && state.status === 'done' && items.length === 0 && (
            <div className="palette-empty">
              <p className="palette-empty-title">No matches for “{term}”</p>
              <p className="palette-empty-copy">
                Try a subject name, a task keyword, a note title, a tag, or an exam year.
              </p>
            </div>
          )}

          {!isSearching && term.length === 1 && (
            <p className="palette-note">Keep typing - search starts at two characters.</p>
          )}

          {sections.map((section) => {
            const meta = GROUP_META[section.group] || GROUP_META.jump;
            return (
              <div className="palette-section" key={section.group}>
                <p className="palette-section-label">{meta.label}</p>
                {section.rows.map(({ item, index }) => {
                  const Icon = item.icon || meta.icon;
                  const isActive = index === activeIndex;
                  return (
                    <button
                      key={`${section.group}-${item.id}`}
                      id={`palette-item-${index}`}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      data-active={isActive ? 'true' : 'false'}
                      className={`palette-row ${isActive ? 'is-active' : ''}`}
                      onMouseEnter={() => setActiveIndex(index)}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => go(item)}
                    >
                      <span className={`palette-row-icon tile-${section.group === 'jump' ? 'ember' : section.group}`} aria-hidden="true">
                        <Icon size={16} />
                      </span>
                      <span className="palette-row-text">
                        <span className="palette-row-title">{item.title}</span>
                        {item.subtitle && <span className="palette-row-sub">{item.subtitle}</span>}
                      </span>
                      {item.meta && <span className="palette-row-meta">{item.meta}</span>}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>

        <footer className="palette-foot">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> move
          </span>
          <span>
            <kbd>↵</kbd> open
          </span>
          <span>
            <kbd>esc</kbd> close
          </span>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

export default CommandPalette;
