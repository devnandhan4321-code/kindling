import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  BookMarked,
  CalendarClock,
  FileText,
  ListTodo,
  NotebookPen,
  Pencil,
  Plus,
  Search,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import { ApiError, subjectApi } from '../lib/api.js';
import {
  describeExam,
  formatDate,
  formatMinutes,
  formatMinutesLong,
  pluralize,
  todayISO,
} from '../lib/format.js';
import { useStudy } from '../context/StudyContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { ConfirmDialog } from '../components/ConfirmDialog.jsx';
import { SubjectModal } from '../components/SubjectModal.jsx';
import { EmptyState, ErrorBlock } from '../components/States.jsx';

function SubjectCard({ subject, highlighted, onEdit, onDelete }) {
  const exam = subject.exam_date
    ? describeExam(subject.days_to_exam, subject.exam_date)
    : { label: 'No exam date set', tone: 'muted' };
  const overTarget = subject.raw_progress_percent > 100;

  return (
    <article
      id={`subject-card-${subject.id}`}
      className={`card subject-card ${highlighted ? 'is-highlighted' : ''}`}
      style={{ '--subject-color': subject.color }}
      aria-labelledby={`subject-title-${subject.id}`}
    >
      <span className="subject-card-band" aria-hidden="true" />

      <header className="subject-card-head">
        <span className="subject-monogram" aria-hidden="true">
          {subject.name.slice(0, 1).toUpperCase()}
        </span>
        <div className="subject-card-title-wrap">
          <h2 className="subject-card-title" id={`subject-title-${subject.id}`}>
            {subject.name}
          </h2>
          <span className={`exam-pill exam-${exam.tone}`}>
            <CalendarClock size={13} aria-hidden="true" />
            {exam.label}
            {subject.exam_date && subject.days_to_exam >= 0 ? ` · ${formatDate(subject.exam_date)}` : ''}
          </span>
        </div>
        <div className="subject-card-actions">
          <button
            type="button"
            className="icon-btn"
            onClick={() => onEdit(subject)}
            aria-label={`Edit ${subject.name}`}
            title="Edit subject"
          >
            <Pencil size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-btn icon-btn-danger"
            onClick={() => onDelete(subject)}
            aria-label={`Delete ${subject.name}`}
            title="Delete subject"
          >
            <Trash2 size={16} aria-hidden="true" />
          </button>
        </div>
      </header>

      {subject.description ? (
        <p className="subject-card-desc">{subject.description}</p>
      ) : (
        <p className="subject-card-desc subject-card-desc-empty">No description yet - add a line about what it covers.</p>
      )}

      <div className="subject-week">
        <div className="subject-week-top">
          <span className="subject-week-label">This week</span>
          <span className="subject-week-figure">
            <strong>{formatMinutes(subject.week_minutes)}</strong> / {formatMinutes(subject.target_minutes_per_week)}
          </span>
        </div>
        <div
          className="progress"
          role="progressbar"
          aria-label={`${subject.name} weekly target progress`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={subject.progress_percent}
        >
          <span style={{ width: `${subject.progress_percent}%` }} />
        </div>
        <p className="subject-week-foot">
          {overTarget
            ? `Target smashed - ${subject.raw_progress_percent}% of the weekly goal.`
            : `${subject.progress_percent}% of target · ${formatMinutes(Math.max(0, subject.target_minutes_per_week - subject.week_minutes))} to go`}
          <span> · {formatMinutesLong(subject.total_minutes)} all time</span>
        </p>
      </div>

      <dl className="subject-stats">
        <div>
          <dt>
            <Timer size={13} aria-hidden="true" /> Sessions
          </dt>
          <dd>{subject.sessions_count}</dd>
        </div>
        <div>
          <dt>
            <ListTodo size={13} aria-hidden="true" /> Open tasks
          </dt>
          <dd>{subject.pending_tasks}</dd>
        </div>
        <div>
          <dt>
            <NotebookPen size={13} aria-hidden="true" /> Notes
          </dt>
          <dd>{subject.notes_count}</dd>
        </div>
        <div>
          <dt>
            <FileText size={13} aria-hidden="true" /> Papers
          </dt>
          <dd>{subject.papers_count}</dd>
        </div>
      </dl>

      <footer className="subject-card-foot">
        <Link to={`/focus?subject=${subject.id}`} className="btn btn-primary btn-sm">
          <Timer size={15} aria-hidden="true" /> Focus
        </Link>
        <Link to={`/tasks?subject=${subject.id}`} className="btn btn-secondary btn-sm">
          <ListTodo size={15} aria-hidden="true" /> Tasks
        </Link>
        <Link to={`/library?tab=notes&subject=${subject.id}`} className="btn btn-secondary btn-sm">
          <NotebookPen size={15} aria-hidden="true" /> Notes
        </Link>
        <Link to={`/library?tab=papers&subject=${subject.id}`} className="btn btn-ghost btn-sm">
          <FileText size={15} aria-hidden="true" /> Papers
        </Link>
      </footer>
    </article>
  );
}

function SubjectSkeleton() {
  return (
    <div className="card subject-card subject-card-skeleton" aria-hidden="true">
      <span className="skeleton-line" style={{ width: '38%', height: 22 }} />
      <span className="skeleton-line" style={{ width: '82%' }} />
      <span className="skeleton-line" style={{ width: '66%' }} />
      <span className="skeleton-line" style={{ width: '100%', height: 8 }} />
      <span className="skeleton-line" style={{ width: '54%' }} />
    </div>
  );
}

export default function SubjectsPage() {
  const { snapshot, loading, error, refresh, reload } = useStudy();
  const { push } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [query, setQuery] = useState('');
  const [modal, setModal] = useState(null); // { subject: Subject | null }
  const [focusId, setFocusId] = useState(null);
  const [toDelete, setToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const highlightTimer = useRef(null);

  const subjects = snapshot?.subjects ?? [];

  // Deep links: ?new=1 opens the create dialog, ?focus=<id> scrolls to and highlights a card.
  useEffect(() => {
    const newParam = searchParams.get('new');
    const focusParam = searchParams.get('focus');

    if (newParam) {
      setModal({ subject: null });
      const next = new URLSearchParams(searchParams);
      next.delete('new');
      setSearchParams(next, { replace: true });
      return;
    }

    if (focusParam) {
      const id = Number(focusParam);
      if (!Number.isFinite(id)) return;
      setFocusId(id);
      setQuery('');
      const scrollTimer = window.setTimeout(() => {
        document.getElementById(`subject-card-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 90);
      if (highlightTimer.current) window.clearTimeout(highlightTimer.current);
      highlightTimer.current = window.setTimeout(() => setFocusId(null), 2600);
      const next = new URLSearchParams(searchParams);
      next.delete('focus');
      setSearchParams(next, { replace: true });
      return () => window.clearTimeout(scrollTimer);
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  useEffect(
    () => () => {
      if (highlightTimer.current) window.clearTimeout(highlightTimer.current);
    },
    [],
  );

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return subjects;
    return subjects.filter(
      (subject) =>
        subject.name.toLowerCase().includes(term) ||
        (subject.description || '').toLowerCase().includes(term),
    );
  }, [subjects, query]);

  const summary = useMemo(() => {
    const target = subjects.reduce((total, subject) => total + (subject.target_minutes_per_week || 0), 0);
    const week = subjects.reduce((total, subject) => total + (subject.week_minutes || 0), 0);
    const total = subjects.reduce((total, subject) => total + (subject.total_minutes || 0), 0);
    const nextExam = (snapshot?.exam_radar || [])[0] || null;
    return { target, week, total, nextExam };
  }, [subjects, snapshot]);

  async function confirmDelete() {
    if (!toDelete || deleting) return;
    setDeleting(true);
    try {
      await subjectApi.remove(toDelete.id);
      push(`“${toDelete.name}” removed. Its sessions, tasks and notes are gone too.`, 'success');
      setToDelete(null);
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setToDelete(null);
        await refresh();
      } else {
        push(err.message || 'Could not remove that subject.', 'error');
      }
    } finally {
      setDeleting(false);
    }
  }

  if (loading && !snapshot) {
    return (
      <div className="page-wrap">
        <header className="page-head">
          <div>
            <p className="eyebrow">Your courses</p>
            <h1>Subjects</h1>
            <p className="page-sub">Loading your subjects...</p>
          </div>
        </header>
        <div className="subject-grid">
          {[0, 1, 2].map((item) => (
            <SubjectSkeleton key={item} />
          ))}
        </div>
      </div>
    );
  }

  if (error && !snapshot) {
    return (
      <div className="page-wrap">
        <ErrorBlock message={error} onRetry={reload} retryLabel="Reload subjects" className="card" />
      </div>
    );
  }

  return (
    <div className="page-wrap subjects-page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Your courses</p>
          <h1>Subjects</h1>
          <p className="page-sub">
            Give each course a weekly target and an exam date to track progress across the term.
          </p>
        </div>
        <div className="page-head-actions">
          <button type="button" className="btn btn-primary" onClick={() => setModal({ subject: null })}>
            <Plus size={16} aria-hidden="true" /> Add subject
          </button>
        </div>
      </header>

      {subjects.length > 0 && (
        <>
          <section className="summary-strip" aria-label="Subjects summary">
            <div className="summary-item">
              <span className="summary-label">Subjects</span>
              <span className="summary-value">{subjects.length}</span>
            </div>
            <div className="summary-item">
              <span className="summary-label">Weekly target</span>
              <span className="summary-value">{formatMinutes(summary.target)}</span>
            </div>
            <div className="summary-item">
              <span className="summary-label">Logged this week</span>
              <span className="summary-value">
                {formatMinutes(summary.week)}{' '}
                <small>
                  {summary.target > 0 ? `${Math.min(100, Math.round((summary.week / summary.target) * 100))}% of target` : ''}
                </small>
              </span>
            </div>
            <div className="summary-item">
              <span className="summary-label">Next exam</span>
              <span className="summary-value">
                {summary.nextExam ? (
                  <>
                    {summary.nextExam.subject}{' '}
                    <small>
                      {summary.nextExam.days_left === 0
                        ? 'today'
                        : summary.nextExam.days_left === 1
                          ? 'tomorrow'
                          : `in ${pluralize(summary.nextExam.days_left, 'day')}`}
                    </small>
                  </>
                ) : (
                  <small>None scheduled</small>
                )}
              </span>
            </div>
          </section>

          <div className="toolbar">
            <label className="search-field" htmlFor="subject-search">
              <Search size={16} className="search-field-icon" aria-hidden="true" />
              <input
                id="subject-search"
                className="input input-with-icon"
                type="search"
                placeholder="Filter subjects by name or description..."
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              {query && (
                <button type="button" className="search-field-clear" onClick={() => setQuery('')} aria-label="Clear filter">
                  <X size={15} aria-hidden="true" />
                </button>
              )}
            </label>
            <span className="toolbar-note">
              {query.trim()
                ? `Showing ${filtered.length} of ${pluralize(subjects.length, 'subject')}`
                : 'Sorted alphabetically'}
            </span>
          </div>
        </>
      )}

      {subjects.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={BookMarked}
            title="No subjects yet"
            tone="ember"
            action={
              <button type="button" className="btn btn-primary" onClick={() => setModal({ subject: null })}>
                <Plus size={16} aria-hidden="true" /> Add your first subject
              </button>
            }
          >
            <p>
              Start with the course that is on your mind most. You will be able to log focus sessions, collect notes and
              past papers, and track tasks against it right away.
            </p>
          </EmptyState>
        </div>
      ) : filtered.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Search}
            title={`No subject matches “${query.trim()}”`}
            tone="paper"
            action={
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setQuery('')}>
                Clear filter
              </button>
            }
          >
            <p>Try a shorter word, or clear the filter to see all {pluralize(subjects.length, 'subject')}.</p>
          </EmptyState>
        </div>
      ) : (
        <div className="subject-grid">
          {filtered.map((subject) => (
            <SubjectCard
              key={subject.id}
              subject={subject}
              highlighted={focusId === subject.id}
              onEdit={(item) => setModal({ subject: item })}
              onDelete={setToDelete}
            />
          ))}
        </div>
      )}

      {modal && <SubjectModal subject={modal.subject} onClose={() => setModal(null)} />}

      {toDelete && (
        <ConfirmDialog
          title={`Delete “${toDelete.name}”?`}
          message={
            <>
              This removes the subject together with its{' '}
              <strong>
                {pluralize(toDelete.sessions_count, 'session')}, {pluralize(toDelete.pending_tasks, 'open task')},{' '}
                {pluralize(toDelete.notes_count, 'note')} and {pluralize(toDelete.papers_count, 'question paper')}
              </strong>
              . Notes and papers stay in your library as unfiled items; sessions and tasks are deleted. This can’t be
              undone.
            </>
          }
          confirmLabel="Delete subject"
          busy={deleting}
          onConfirm={confirmDelete}
          onClose={() => setToDelete(null)}
        />
      )}
    </div>
  );
}
