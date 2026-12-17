import React, { useCallback, useMemo, useRef, useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Download,
  ExternalLink,
  FileText,
  Library,
  Link2,
  NotebookPen,
  Pencil,
  Pin,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { noteApi, paperApi, tagApi } from '../lib/api.js';
import { EXAM_TYPES, NOTE_KINDS } from '../lib/constants.js';
import { excerpt, formatBytes, formatDate, pluralize, relativeTime } from '../lib/format.js';
import { RichText } from '../lib/markdown.jsx';
import { useStudy } from '../context/StudyContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useDebouncedValue } from '../hooks/useDebouncedValue.js';
import { ConfirmDialog } from '../components/ConfirmDialog.jsx';
import { NoteModal } from '../components/NoteModal.jsx';
import { PaperModal } from '../components/PaperModal.jsx';
import { EmptyState, ErrorBlock, Spinner } from '../components/States.jsx';

const EXAM_TYPE_MAP = Object.fromEntries(EXAM_TYPES.map((item) => [item.value, item]));

const sortNotes = (list) =>
  [...list].sort(
    (a, b) => Number(b.is_pinned) - Number(a.is_pinned) || new Date(b.updated_at) - new Date(a.updated_at),
  );

const sortPapers = (list) =>
  [...list].sort((a, b) => b.exam_year - a.exam_year || new Date(b.created_at) - new Date(a.created_at));

/** Keep line breaks for markdown previews, trimming only at the limit. */
function previewText(text, limit = 340) {
  const clean = String(text || '').trim();
  if (clean.length <= limit) return clean;
  return `${clean.slice(0, limit - 1).trimEnd()}...`;
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function fileExtension(filename = '') {
  const dot = filename.lastIndexOf('.');
  return dot === -1 ? 'FILE' : filename.slice(dot + 1).slice(0, 4).toUpperCase();
}

function LibrarySkeleton() {
  return (
    <div className="library-grid" aria-hidden="true">
      {[0, 1, 2, 3].map((item) => (
        <div key={item} className="card library-skeleton">
          <span className="skeleton-line" style={{ width: '30%' }} />
          <span className="skeleton-line" style={{ width: '74%', height: 20 }} />
          <span className="skeleton-line" style={{ width: '94%' }} />
          <span className="skeleton-line" style={{ width: '84%' }} />
          <span className="skeleton-line" style={{ width: '48%' }} />
        </div>
      ))}
    </div>
  );
}

export default function LibraryPage() {
  const { snapshot, refresh } = useStudy();
  const { push } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') === 'papers' ? 'papers' : 'notes';

  const subjects = useMemo(() => snapshot?.subjects ?? [], [snapshot]);

  /* --- Filters ------------------------------------------------------------------------------ */
  const [searchInput, setSearchInput] = useState('');
  const debouncedSearch = useDebouncedValue(searchInput.trim(), 280);
  const [subjectFilter, setSubjectFilter] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [examTypeFilter, setExamTypeFilter] = useState('');

  /* --- Data --------------------------------------------------------------------------------- */
  const [notes, setNotes] = useState(null);
  const [papers, setPapers] = useState(null);
  const [tags, setTags] = useState([]);
  const [fetching, setFetching] = useState(true);
  const [listError, setListError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const requestSeq = useRef(0);

  /* --- UI state ----------------------------------------------------------------------------- */
  const [modal, setModal] = useState(null); // { type: 'notes'|'papers', item, defaults }
  const [focusSession, setFocusSession] = useState(null); // { tab, id }
  const [toDelete, setToDelete] = useState(null); // { type: 'note'|'paper', item }
  const [deleting, setDeleting] = useState(false);

  const loadTags = useCallback(async () => {
    try {
      const data = await tagApi.list();
      setTags(Array.isArray(data) ? data : []);
    } catch {
      /* Tags are a filter enhancement; the library still works without them. */
    }
  }, []);

  useEffect(() => {
    loadTags();
  }, [loadTags]);

  /* --- Load the active tab with the current filters ----------------------------------------- */
  useEffect(() => {
    const requestId = ++requestSeq.current;
    setFetching(true);
    setListError('');

    const params = { search: debouncedSearch, subject: subjectFilter, tag: tagFilter };
    const pending =
      tab === 'notes' ? noteApi.list(params) : paperApi.list({ ...params, exam_type: examTypeFilter });

    pending
      .then((data) => {
        if (requestId !== requestSeq.current) return;
        const list = Array.isArray(data) ? data : [];
        if (tab === 'notes') setNotes(list);
        else setPapers(list);
      })
      .catch((err) => {
        if (requestId === requestSeq.current) setListError(err.message || 'Could not load your library.');
      })
      .finally(() => {
        if (requestId === requestSeq.current) setFetching(false);
      });
  }, [tab, debouncedSearch, subjectFilter, tagFilter, examTypeFilter, reloadKey]);

  /* --- Tabs --------------------------------------------------------------------------------- */
  function switchTab(nextTab) {
    if (nextTab === tab) return;
    const next = new URLSearchParams(searchParams);
    next.set('tab', nextTab);
    setSearchParams(next, { replace: true });
  }

  /* --- Deep links: ?upload=1, ?subject=<id>, ?focus=<id> ------------------------------------ */
  useEffect(() => {
    const next = new URLSearchParams(searchParams);
    let changed = false;
    const tabParam = next.get('tab') === 'papers' ? 'papers' : 'notes';
    const subjectParam = next.get('subject');
    const uploadParam = next.get('upload');
    const focusParam = next.get('focus');

    if (subjectParam) {
      setSubjectFilter(subjectParam);
      next.delete('subject');
      changed = true;
    }
    if (uploadParam) {
      setModal({ type: tabParam, item: null, defaults: { subject: subjectParam || subjectFilter } });
      next.delete('upload');
      changed = true;
    }
    if (focusParam && /^\d+$/.test(focusParam)) {
      setFocusSession({ tab: tabParam, id: Number(focusParam) });
      next.delete('focus');
      changed = true;
    }
    if (changed) setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Scroll the focused card into view once its tab has loaded, then fade the highlight.
  useEffect(() => {
    if (!focusSession) return undefined;
    const { tab: wantedTab, id } = focusSession;
    if (wantedTab !== tab) {
      const next = new URLSearchParams(searchParams);
      next.set('tab', wantedTab);
      setSearchParams(next, { replace: true });
      return undefined;
    }
    const list = tab === 'notes' ? notes : papers;
    if (!list) return undefined;
    if (!list.some((item) => item.id === id)) {
      setFocusSession(null);
      return undefined;
    }
    const scrollTimer = window.setTimeout(() => {
      document
        .getElementById(`${tab === 'notes' ? 'note' : 'paper'}-card-${id}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 90);
    const clearTimer = window.setTimeout(() => setFocusSession(null), 2800);
    return () => {
      window.clearTimeout(scrollTimer);
      window.clearTimeout(clearTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusSession, tab, notes, papers]);

  const activeList = tab === 'notes' ? notes : papers;
  const filtersActive = Boolean(
    searchInput.trim() || subjectFilter || tagFilter || (tab === 'papers' && examTypeFilter),
  );

  function clearFilters() {
    setSearchInput('');
    setSubjectFilter('');
    setTagFilter('');
    setExamTypeFilter('');
  }

  /* --- Handlers ----------------------------------------------------------------------------- */
  function openCreate() {
    setModal({
      type: tab,
      item: null,
      defaults: { subject: subjectFilter && subjectFilter !== 'none' ? subjectFilter : '' },
    });
  }

  function handleModalClose(saved) {
    setModal(null);
    if (saved) {
      setReloadKey((key) => key + 1);
      loadTags();
    }
  }

  async function togglePin(note) {
    const nextPinned = !note.is_pinned;
    setNotes((current) =>
      sortNotes((current || []).map((item) => (item.id === note.id ? { ...item, is_pinned: nextPinned } : item))),
    );
    try {
      const updated = await noteApi.update(note.id, { is_pinned: nextPinned });
      setNotes((current) => sortNotes((current || []).map((item) => (item.id === note.id ? updated : item))));
      push(nextPinned ? `“${excerpt(note.title, 40)}” pinned to the top.` : 'Note unpinned.', 'success');
      refresh();
    } catch (err) {
      setNotes((current) =>
        sortNotes((current || []).map((item) => (item.id === note.id ? { ...item, is_pinned: !nextPinned } : item))),
      );
      push(err.message || 'Could not update the pin.', 'error');
    }
  }

  function handleTagClick(name) {
    const match = tags.find((tag) => tag.name.toLowerCase() === String(name).toLowerCase());
    if (!match) return;
    setTagFilter((current) => (current === match.slug ? '' : match.slug));
  }

  function handlePaperDownload(paper) {
    // The server increments the counter when the file streams; reflect it optimistically and re-sync.
    push(`Downloading “${excerpt(paper.title, 46)}”...`, 'info');
    setPapers((current) =>
      (current || []).map((item) =>
        item.id === paper.id ? { ...item, download_count: (item.download_count || 0) + 1 } : item,
      ),
    );
    window.setTimeout(() => {
      setReloadKey((key) => key + 1);
      refresh();
    }, 1500);
  }

  async function confirmDelete() {
    if (!toDelete || deleting) return;
    const { type, item } = toDelete;
    setDeleting(true);
    try {
      if (type === 'note') {
        await noteApi.remove(item.id);
        setNotes((current) => (current || []).filter((note) => note.id !== item.id));
        push(`“${excerpt(item.title, 46)}” deleted from your shelf.`, 'success');
      } else {
        await paperApi.remove(item.id);
        setPapers((current) => (current || []).filter((paper) => paper.id !== item.id));
        push(`“${excerpt(item.title, 46)}” deleted from your papers.`, 'success');
      }
      setToDelete(null);
      await Promise.all([refresh(), loadTags()]);
      setReloadKey((key) => key + 1);
    } catch (err) {
      push(err.message || 'Could not delete that item.', 'error');
      setToDelete(null);
      setReloadKey((key) => key + 1);
    } finally {
      setDeleting(false);
    }
  }

  /* --- Render ------------------------------------------------------------------------------- */
  const summary = snapshot?.library;
  const tabCount = (which) => {
    if (summary) return which === 'notes' ? summary.notes : summary.papers;
    return which === 'notes' ? (notes?.length ?? 0) : (papers?.length ?? 0);
  };

  return (
    <div className="page-wrap library-page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Notes &amp; papers</p>
          <h1>Library</h1>
          <p className="page-sub">
            One shelf for everything you revise from: quick notes, saved links, uploaded sheets and past question
            papers - tagged, searchable and downloadable.
          </p>
        </div>
        <div className="page-head-actions">
          <button type="button" className="btn btn-secondary" onClick={() => setModal({ type: 'papers', item: null, defaults: { subject: subjectFilter && subjectFilter !== 'none' ? subjectFilter : '' } })}>
            <Upload size={16} aria-hidden="true" /> Upload paper
          </button>
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            <Plus size={16} aria-hidden="true" /> {tab === 'notes' ? 'Add note' : 'Upload paper'}
          </button>
        </div>
      </header>

      {summary && (
        <section className="summary-strip" aria-label="Library summary">
          <div className="summary-item">
            <span className="summary-label">Notes</span>
            <span className="summary-value">
              {summary.notes}
              <small>{summary.notes_with_files} with files</small>
            </span>
          </div>
          <div className="summary-item">
            <span className="summary-label">Question papers</span>
            <span className="summary-value">{summary.papers}</span>
          </div>
          <div className="summary-item">
            <span className="summary-label">Pinned notes</span>
            <span className="summary-value">{summary.pinned_notes}</span>
          </div>
          <div className="summary-item">
            <span className="summary-label">Paper downloads</span>
            <span className="summary-value">{summary.paper_downloads}</span>
          </div>
        </section>
      )}

      <div className="library-tabs" role="tablist" aria-label="Library sections">
        <button
          type="button"
          role="tab"
          id="library-tab-notes"
          aria-selected={tab === 'notes'}
          aria-controls="library-panel"
          className={`library-tab ${tab === 'notes' ? 'is-active' : ''}`}
          onClick={() => switchTab('notes')}
        >
          <NotebookPen size={16} aria-hidden="true" />
          Notes
          <span className="library-tab-count">{tabCount('notes')}</span>
        </button>
        <button
          type="button"
          role="tab"
          id="library-tab-papers"
          aria-selected={tab === 'papers'}
          aria-controls="library-panel"
          className={`library-tab ${tab === 'papers' ? 'is-active' : ''}`}
          onClick={() => switchTab('papers')}
        >
          <FileText size={16} aria-hidden="true" />
          Question papers
          <span className="library-tab-count">{tabCount('papers')}</span>
        </button>
      </div>

      <div
        id="library-panel"
        role="tabpanel"
        aria-labelledby={tab === 'notes' ? 'library-tab-notes' : 'library-tab-papers'}
        className="library-panel"
      >
        <div className="toolbar toolbar-wrap">
          <label className="search-field" htmlFor="library-search">
            <Search size={16} className="search-field-icon" aria-hidden="true" />
            <input
              id="library-search"
              className="input input-with-icon"
              type="search"
              placeholder={tab === 'notes' ? 'Search notes, tags, filenames...' : 'Search papers, years, tags, filenames...'}
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
            />
            {searchInput && (
              <button
                type="button"
                className="search-field-clear"
                onClick={() => setSearchInput('')}
                aria-label="Clear search"
              >
                <X size={15} aria-hidden="true" />
              </button>
            )}
          </label>

          <div className="filter-group">
            <label className="filter-select">
              <span className="sr-only">Filter by subject</span>
              <select className="select" value={subjectFilter} onChange={(event) => setSubjectFilter(event.target.value)}>
                <option value="">All subjects</option>
                <option value="none">Unfiled</option>
                {subjects.map((subject) => (
                  <option key={subject.id} value={subject.id}>
                    {subject.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="filter-select">
              <span className="sr-only">Filter by tag</span>
              <select className="select" value={tagFilter} onChange={(event) => setTagFilter(event.target.value)}>
                <option value="">All tags</option>
                {tags.map((tag) => {
                  const count = tab === 'notes' ? tag.note_count : tag.paper_count;
                  return (
                    <option key={tag.id} value={tag.slug}>
                      #{tag.name} ({count})
                    </option>
                  );
                })}
              </select>
            </label>

            {tab === 'papers' && (
              <label className="filter-select">
                <span className="sr-only">Filter by exam type</span>
                <select
                  className="select"
                  value={examTypeFilter}
                  onChange={(event) => setExamTypeFilter(event.target.value)}
                >
                  <option value="">Any exam type</option>
                  {EXAM_TYPES.map((type) => (
                    <option key={type.value} value={type.value}>
                      {type.label}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {filtersActive && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={clearFilters}>
                <X size={14} aria-hidden="true" /> Clear filters
              </button>
            )}
          </div>

          <span className="toolbar-note" role="status" aria-live="polite">
            {fetching ? (
              <>
                <Spinner size={14} label="Updating shelf" /> Updating...
              </>
            ) : activeList ? (
              `${pluralize(activeList.length, tab === 'notes' ? 'note' : 'paper')} on this shelf`
            ) : (
              'Loading...'
            )}
          </span>
        </div>

        {activeList === null && fetching && <LibrarySkeleton />}

        {activeList === null && !fetching && listError && (
          <ErrorBlock
            message={listError}
            onRetry={() => setReloadKey((key) => key + 1)}
            retryLabel="Reload library"
            className="card"
          />
        )}

        {activeList !== null && listError && (
          <div className="inline-notice inline-notice-error" role="alert">
            {listError}
            <button type="button" className="btn btn-ghost btn-xs" onClick={() => setReloadKey((key) => key + 1)}>
              Retry
            </button>
          </div>
        )}

        {activeList !== null && activeList.length === 0 && (
          <div className="card">
            {filtersActive ? (
              <EmptyState
                icon={Search}
                title="Nothing matches these filters"
                tone="paper"
                action={
                  <button type="button" className="btn btn-secondary btn-sm" onClick={clearFilters}>
                    <X size={14} aria-hidden="true" /> Clear filters
                  </button>
                }
              >
                <p>Try a different word, tag or subject - or clear the filters to browse the whole shelf.</p>
              </EmptyState>
            ) : tab === 'notes' ? (
              <EmptyState
                icon={NotebookPen}
                title="Your shelf is waiting for its first note"
                tone="ember"
                action={
                  <button type="button" className="btn btn-primary" onClick={() => setModal({ type: 'notes', item: null, defaults: {} })}>
                    <Plus size={16} aria-hidden="true" /> Add your first note
                  </button>
                }
              >
                <p>
                  Jot a short explanation, save a link you keep re-opening, or upload a PDF or photo of handwritten
                  notes. Tag them so revision week is painless.
                </p>
              </EmptyState>
            ) : (
              <EmptyState
                icon={FileText}
                title="No question papers yet"
                tone="steel"
                action={
                  <button type="button" className="btn btn-primary" onClick={() => setModal({ type: 'papers', item: null, defaults: {} })}>
                    <Upload size={16} aria-hidden="true" /> Upload your first paper
                  </button>
                }
              >
                <p>
                  Upload past papers as PDFs, images or documents. File them by year and exam type, and download any
                  paper again in one click when you sit down to practise.
                </p>
              </EmptyState>
            )}
          </div>
        )}

        {activeList !== null && activeList.length > 0 && tab === 'notes' && (
          <div className="library-grid">
            {activeList.map((note) => {
              const kindMeta = NOTE_KINDS[note.kind] || NOTE_KINDS.text;
              const KindIcon = kindMeta.icon;
              const highlighted = focusSession?.tab === 'notes' && focusSession.id === note.id;
              return (
                <article
                  key={note.id}
                  id={`note-card-${note.id}`}
                  className={`card note-card ${note.is_pinned ? 'is-pinned' : ''} ${
                    highlighted ? 'is-highlighted' : ''
                  }`}
                >
                  <header className="note-card-head">
                    <span className={`note-kind tile-${kindMeta.tone}`} aria-hidden="true">
                      <KindIcon size={17} />
                    </span>
                    <div className="note-card-heading">
                      <h3 className="note-card-title">{note.title}</h3>
                      <p className="note-card-meta">
                        {note.subject_name ? (
                          <span className="note-subject">
                            <i
                              className="color-dot"
                              style={{ background: note.subject_color || '#B7A390' }}
                              aria-hidden="true"
                            />
                            {note.subject_name}
                          </span>
                        ) : (
                          <span>Unfiled</span>
                        )}
                        <span aria-hidden="true"> · </span>
                        <span>Updated {relativeTime(note.updated_at)}</span>
                      </p>
                    </div>
                    <button
                      type="button"
                      className={`icon-btn pin-btn ${note.is_pinned ? 'is-active' : ''}`}
                      onClick={() => togglePin(note)}
                      aria-pressed={note.is_pinned}
                      aria-label={note.is_pinned ? `Unpin “${note.title}”` : `Pin “${note.title}” to the top`}
                      title={note.is_pinned ? 'Unpin note' : 'Pin to top'}
                    >
                      <Pin size={16} fill={note.is_pinned ? 'currentColor' : 'none'} aria-hidden="true" />
                    </button>
                  </header>

                  {note.content && (
                    <div className="note-card-content">
                      <RichText text={previewText(note.content)} />
                    </div>
                  )}

                  {note.has_file && note.download_url && (
                    <a
                      className="note-file"
                      href={note.download_url}
                      title={`Download ${note.original_filename || 'attachment'}`}
                    >
                      <span className="note-file-icon" aria-hidden="true">
                        <FileText size={16} />
                      </span>
                      <span className="note-file-text">
                        <strong>{note.original_filename || 'Attached file'}</strong>
                        <small>
                          {formatBytes(note.file_size)} · {kindMeta.label}
                        </small>
                      </span>
                      <Download size={16} className="note-file-dl" aria-hidden="true" />
                    </a>
                  )}

                  {note.source_url && (
                    <a
                      className="note-source"
                      href={note.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={note.source_url}
                    >
                      <Link2 size={14} aria-hidden="true" />
                      <span>{hostOf(note.source_url)}</span>
                      <ExternalLink size={13} aria-hidden="true" />
                    </a>
                  )}

                  {note.tags?.length > 0 && (
                    <ul className="tag-row" aria-label="Tags">
                      {note.tags.map((tagName) => (
                        <li key={tagName}>
                          <button
                            type="button"
                            className="tag tag-btn"
                            onClick={() => handleTagClick(tagName)}
                            title={`Filter by #${tagName}`}
                          >
                            #{tagName}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}

                  <footer className="note-card-foot">
                    <span className="note-card-kind">{kindMeta.label}</span>
                    <div className="note-card-actions">
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        onClick={() => setModal({ type: 'notes', item: note, defaults: {} })}
                        aria-label={`Edit “${note.title}”`}
                      >
                        <Pencil size={14} aria-hidden="true" /> Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs btn-ghost-danger"
                        onClick={() => setToDelete({ type: 'note', item: note })}
                        aria-label={`Delete “${note.title}”`}
                      >
                        <Trash2 size={14} aria-hidden="true" /> Delete
                      </button>
                    </div>
                  </footer>
                </article>
              );
            })}
          </div>
        )}

        {activeList !== null && activeList.length > 0 && tab === 'papers' && (
          <div className="library-grid">
            {activeList.map((paper) => {
              const examMeta = EXAM_TYPE_MAP[paper.exam_type];
              const highlighted = focusSession?.tab === 'papers' && focusSession.id === paper.id;
              const extension = fileExtension(paper.original_filename || '');
              return (
                <article
                  key={paper.id}
                  id={`paper-card-${paper.id}`}
                  className={`card paper-card ${highlighted ? 'is-highlighted' : ''}`}
                >
                  <header className="paper-card-head">
                    <span className="paper-badge" aria-hidden="true">
                      <strong>{extension}</strong>
                      <small>paper</small>
                    </span>
                    <div className="paper-card-heading">
                      <h3 className="paper-card-title">{paper.title}</h3>
                      <p className="paper-card-meta">
                        {paper.subject_name ? (
                          <span className="note-subject">
                            <i
                              className="color-dot"
                              style={{ background: paper.subject_color || '#B7A390' }}
                              aria-hidden="true"
                            />
                            {paper.subject_name}
                          </span>
                        ) : (
                          <span>Unfiled</span>
                        )}
                        <span aria-hidden="true"> · </span>
                        <span>
                          {examMeta?.label || paper.exam_type} {paper.exam_year}
                        </span>
                      </p>
                    </div>
                  </header>

                  {paper.description && <p className="paper-desc">{excerpt(paper.description, 190)}</p>}

                  {paper.tags?.length > 0 && (
                    <ul className="tag-row" aria-label="Tags">
                      {paper.tags.map((tagName) => (
                        <li key={tagName}>
                          <button
                            type="button"
                            className="tag tag-btn"
                            onClick={() => handleTagClick(tagName)}
                            title={`Filter by #${tagName}`}
                          >
                            #{tagName}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className="paper-file-row">
                    <span className="paper-file-name" title={paper.original_filename}>
                      <FileText size={14} aria-hidden="true" />
                      <span>{paper.original_filename || 'Question paper'}</span>
                    </span>
                    <span className="paper-file-size">{formatBytes(paper.file_size)}</span>
                  </div>

                  <footer className="paper-card-foot">
                    <span className="paper-downloads" title={`Added ${formatDate(paper.created_at, { year: 'numeric' })}`}>
                      <Download size={14} aria-hidden="true" />
                      {pluralize(paper.download_count || 0, 'download')}
                    </span>
                    <div className="paper-card-actions">
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setModal({ type: 'papers', item: paper, defaults: {} })}
                        aria-label={`Edit “${paper.title}”`}
                      >
                        <Pencil size={15} aria-hidden="true" /> Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm btn-ghost-danger"
                        onClick={() => setToDelete({ type: 'paper', item: paper })}
                        aria-label={`Delete “${paper.title}”`}
                      >
                        <Trash2 size={15} aria-hidden="true" /> Delete
                      </button>
                      <a
                        className="btn btn-primary btn-sm"
                        href={paper.download_url}
                        onClick={() => handlePaperDownload(paper)}
                        aria-label={`Download “${paper.title}”`}
                      >
                        <Download size={15} aria-hidden="true" /> Download
                      </a>
                    </div>
                  </footer>
                </article>
              );
            })}
          </div>
        )}

        {activeList !== null && activeList.length > 0 && (
          <p className="library-footnote">
            <Library size={14} aria-hidden="true" /> All uploads are private to your account and capped at 10 MB per
            file.
          </p>
        )}
      </div>

      {modal?.type === 'notes' && (
        <NoteModal note={modal.item} defaults={modal.defaults} onClose={handleModalClose} />
      )}
      {modal?.type === 'papers' && (
        <PaperModal paper={modal.item} defaults={modal.defaults} onClose={handleModalClose} />
      )}

      {toDelete && (
        <ConfirmDialog
          title={toDelete.type === 'note' ? 'Delete this note?' : 'Delete this question paper?'}
          message={
            <>
              <strong>{toDelete.item.title}</strong>
              {toDelete.type === 'note'
                ? ' will be removed from your shelf'
                : ' and its uploaded file will be removed from your papers'}
              {toDelete.item.has_file ? ', along with its attached file' : ''}. This can&apos;t be undone.
            </>
          }
          confirmLabel={toDelete.type === 'note' ? 'Delete note' : 'Delete paper'}
          busy={deleting}
          onConfirm={confirmDelete}
          onClose={() => setToDelete(null)}
        />
      )}
    </div>
  );
}
