import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  GripVertical,
  ListTodo,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { taskApi } from '../lib/api.js';
import { PRIORITY_MAP, TASK_COLUMNS } from '../lib/constants.js';
import { describeDue, excerpt, formatMinutes, pluralize } from '../lib/format.js';
import { useStudy } from '../context/StudyContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useDebouncedValue } from '../hooks/useDebouncedValue.js';
import { ConfirmDialog } from '../components/ConfirmDialog.jsx';
import { TaskModal } from '../components/TaskModal.jsx';
import { EmptyState, ErrorBlock, Spinner } from '../components/States.jsx';

const DUE_FILTERS = [
  { value: '', label: 'Any due date' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'today', label: 'Due today' },
  { value: 'week', label: 'Due this week' },
];

/** Previous / next status for the accessible move buttons on each card. */
const MOVE_STEPS = {
  todo: { forward: 'in_progress', forwardLabel: 'Start', ForwardIcon: ArrowRight },
  in_progress: {
    backward: 'todo',
    backwardLabel: 'To do',
    forward: 'done',
    forwardLabel: 'Mark done',
    ForwardIcon: Check,
  },
  done: { backward: 'in_progress', backwardLabel: 'Reopen', BackwardIcon: RotateCcw },
};

function TaskCard({ task, highlighted, dragging, onDragStart, onDragEnd, onMove, onEdit, onDelete }) {
  const due = describeDue(task.due_date);
  const steps = MOVE_STEPS[task.status] || MOVE_STEPS.todo;
  const ForwardIcon = steps.ForwardIcon || ArrowRight;
  const BackwardIcon = steps.BackwardIcon || ArrowLeft;
  const column = TASK_COLUMNS.find((item) => item.id === task.status);

  return (
    <article
      id={`task-card-${task.id}`}
      className={`task-card ${highlighted ? 'is-highlighted' : ''} ${dragging ? 'is-dragging' : ''} ${
        task.status === 'done' ? 'is-done' : ''
      }`}
      draggable
      onDragStart={(event) => onDragStart(event, task)}
      onDragEnd={onDragEnd}
      aria-label={`${task.title} - ${column?.label || task.status}`}
    >
      <div className="task-card-top">
        <span className="task-card-grip" aria-hidden="true" title="Drag to move">
          <GripVertical size={15} />
        </span>
        <span className={`priority-pill priority-${task.priority}`}>
          {PRIORITY_MAP[task.priority]?.label || task.priority}
        </span>
        {task.status === 'done' ? (
          <span className="due-pill due-sage">
            <CheckCircle2 size={12} aria-hidden="true" /> Completed
          </span>
        ) : (
          <span className={`due-pill due-${due.tone}`}>{due.label}</span>
        )}
        <span className="task-card-tools">
          <button
            type="button"
            className="icon-btn icon-btn-xs"
            onClick={() => onEdit(task)}
            aria-label={`Edit “${task.title}”`}
            title="Edit task"
          >
            <Pencil size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-btn icon-btn-xs icon-btn-danger"
            onClick={() => onDelete(task)}
            aria-label={`Delete “${task.title}”`}
            title="Delete task"
          >
            <Trash2 size={14} aria-hidden="true" />
          </button>
        </span>
      </div>

      <h3 className="task-card-title">{task.title}</h3>
      {task.description && <p className="task-card-desc">{excerpt(task.description, 150)}</p>}

      <div className="task-card-meta">
        <span className="task-subject">
          <i className="color-dot" style={{ background: task.subject_color || '#B7A390' }} aria-hidden="true" />
          {task.subject_name || 'General'}
        </span>
        <span className="task-estimate" title="Estimated effort">
          <Clock size={13} aria-hidden="true" /> {formatMinutes(task.estimated_minutes)}
        </span>
      </div>

      <div className="task-card-move">
        {steps.backward && (
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            onClick={() => onMove(task, steps.backward)}
            aria-label={`Move “${task.title}” to ${TASK_COLUMNS.find((c) => c.id === steps.backward)?.label}`}
          >
            <BackwardIcon size={14} aria-hidden="true" />
            {steps.backwardLabel}
          </button>
        )}
        {steps.forward && (
          <button
            type="button"
            className={`btn btn-xs ${steps.forward === 'done' ? 'btn-sage' : 'btn-secondary'}`}
            onClick={() => onMove(task, steps.forward)}
            aria-label={`Move “${task.title}” to ${TASK_COLUMNS.find((c) => c.id === steps.forward)?.label}`}
          >
            <ForwardIcon size={14} aria-hidden="true" />
            {steps.forwardLabel}
          </button>
        )}
      </div>
    </article>
  );
}

function BoardSkeleton() {
  return (
    <div className="board board-skeleton" aria-hidden="true">
      {TASK_COLUMNS.map((column) => (
        <div key={column.id} className="board-col">
          <span className="skeleton-line" style={{ width: '42%', height: 16 }} />
          <div className="card task-card-skeleton">
            <span className="skeleton-line" style={{ width: '36%' }} />
            <span className="skeleton-line" style={{ width: '86%', height: 18 }} />
            <span className="skeleton-line" style={{ width: '64%' }} />
          </div>
          <div className="card task-card-skeleton">
            <span className="skeleton-line" style={{ width: '48%' }} />
            <span className="skeleton-line" style={{ width: '72%', height: 18 }} />
            <span className="skeleton-line" style={{ width: '56%' }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function TasksPage() {
  const { snapshot, refresh } = useStudy();
  const { push } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const subjects = useMemo(() => snapshot?.subjects ?? [], [snapshot]);

  /* --- Filters ------------------------------------------------------------------------------ */
  const [searchInput, setSearchInput] = useState('');
  const debouncedSearch = useDebouncedValue(searchInput.trim(), 280);
  const [subjectFilter, setSubjectFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [dueFilter, setDueFilter] = useState('');

  /* --- Board data --------------------------------------------------------------------------- */
  const [tasks, setTasks] = useState(null); // null = not loaded yet
  const [fetching, setFetching] = useState(true);
  const [error, setError] = useState('');
  const requestSeq = useRef(0);

  /* --- UI state ----------------------------------------------------------------------------- */
  const [modal, setModal] = useState(null); // { task, defaults }
  const [focusId, setFocusId] = useState(null);
  const [toDelete, setToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [dragId, setDragId] = useState(null);
  const [dragOver, setDragOver] = useState(null);

  const loadTasks = useCallback(
    async ({ silent = false } = {}) => {
      const requestId = ++requestSeq.current;
      if (!silent) setFetching(true);
      setError('');
      try {
        const data = await taskApi.list({
          search: debouncedSearch,
          subject: subjectFilter,
          priority: priorityFilter,
          due: dueFilter,
        });
        if (requestId !== requestSeq.current) return;
        setTasks(Array.isArray(data) ? data : []);
      } catch (err) {
        if (requestId !== requestSeq.current) return;
        setError(err.message || 'Could not load your tasks.');
      } finally {
        if (requestId === requestSeq.current) setFetching(false);
      }
    },
    [debouncedSearch, subjectFilter, priorityFilter, dueFilter],
  );

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  /* --- Deep links: ?new=1, ?due=overdue, ?subject=<id>, ?focus=<id> ------------------------- */
  useEffect(() => {
    let changed = false;
    const next = new URLSearchParams(searchParams);

    if (next.get('new')) {
      setModal({
        task: null,
        defaults: {
          status: next.get('status') || 'todo',
          subject: next.get('subject') || '',
        },
      });
      next.delete('new');
      next.delete('status');
      changed = true;
    }
    if (next.get('due')) {
      setDueFilter(next.get('due'));
      next.delete('due');
      changed = true;
    }
    if (next.get('subject')) {
      setSubjectFilter(next.get('subject'));
      next.delete('subject');
      changed = true;
    }
    const focusParam = next.get('focus');
    if (focusParam && /^\d+$/.test(focusParam)) {
      setFocusId(Number(focusParam));
      next.delete('focus');
      changed = true;
    }
    if (changed) setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  // Scroll the focused card into view once it is on the board, then fade the highlight.
  useEffect(() => {
    if (!focusId || !tasks) return undefined;
    if (!tasks.some((task) => task.id === focusId)) {
      setFocusId(null);
      return undefined;
    }
    const scrollTimer = window.setTimeout(() => {
      document.getElementById(`task-card-${focusId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 90);
    const clearTimer = window.setTimeout(() => setFocusId(null), 2800);
    return () => {
      window.clearTimeout(scrollTimer);
      window.clearTimeout(clearTimer);
    };
  }, [focusId, tasks]);

  /* --- Derived board ------------------------------------------------------------------------ */
  const columns = useMemo(() => {
    const list = tasks || [];
    return TASK_COLUMNS.map((column) => ({
      ...column,
      items: list.filter((task) => task.status === column.id),
    }));
  }, [tasks]);

  const filtersActive = Boolean(searchInput.trim() || subjectFilter || priorityFilter || dueFilter);
  const visibleCount = tasks ? tasks.length : 0;

  function clearFilters() {
    setSearchInput('');
    setSubjectFilter('');
    setPriorityFilter('');
    setDueFilter('');
  }

  /* --- Mutations ---------------------------------------------------------------------------- */
  async function moveTask(task, nextStatus) {
    if (!task || task.status === nextStatus) return;
    const previousStatus = task.status;

    // Optimistic move so dragging feels instant; the server response is authoritative.
    setTasks((current) =>
      (current || []).map((item) =>
        item.id === task.id
          ? {
              ...item,
              status: nextStatus,
              is_overdue: nextStatus === 'done' ? false : item.is_overdue,
              completed_at: nextStatus === 'done' ? new Date().toISOString() : null,
            }
          : item,
      ),
    );

    try {
      const updated = await taskApi.update(task.id, { status: nextStatus });
      if (dueFilter) {
        // A due-date filter hides completed tasks, so re-sync the visible list from the server.
        await Promise.all([loadTasks({ silent: true }), refresh()]);
      } else {
        setTasks((current) =>
          (current || []).map((item) => (item.id === task.id ? { ...item, ...updated } : item)),
        );
        refresh();
      }
      if (nextStatus === 'done') {
        push(`“${excerpt(task.title, 46)}” moved to Done.`, 'success');
      }
    } catch (err) {
      setTasks((current) =>
        (current || []).map((item) => (item.id === task.id ? { ...item, status: previousStatus } : item)),
      );
      push(err.message || 'Could not move that task. Please try again.', 'error');
      loadTasks({ silent: true });
    }
  }

  async function confirmDelete() {
    if (!toDelete || deleting) return;
    setDeleting(true);
    try {
      await taskApi.remove(toDelete.id);
      push(`“${excerpt(toDelete.title, 46)}” deleted.`, 'success');
      setToDelete(null);
      await Promise.all([loadTasks({ silent: true }), refresh()]);
    } catch (err) {
      push(err.message || 'Could not delete that task.', 'error');
      setToDelete(null);
      loadTasks({ silent: true });
    } finally {
      setDeleting(false);
    }
  }

  /* --- Drag and drop ------------------------------------------------------------------------ */
  function handleDragStart(event, task) {
    setDragId(task.id);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', String(task.id));
    }
  }

  function handleDragEnd() {
    setDragId(null);
    setDragOver(null);
  }

  function handleDragOver(event, columnId) {
    if (!dragId) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    if (dragOver !== columnId) setDragOver(columnId);
  }

  function handleDragLeave(event, columnId) {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    if (dragOver === columnId) setDragOver(null);
  }

  function handleDrop(event, columnId) {
    event.preventDefault();
    const rawId = event.dataTransfer?.getData('text/plain') || dragId;
    const taskId = Number(rawId);
    setDragId(null);
    setDragOver(null);
    if (!taskId) return;
    const task = (tasks || []).find((item) => item.id === taskId);
    if (task && task.status !== columnId) moveTask(task, columnId);
  }

  /* --- Render ------------------------------------------------------------------------------- */
  if (tasks === null && error) {
    return (
      <div className="page-wrap">
        <header className="page-head">
          <div>
            <p className="eyebrow">Task board</p>
            <h1>Tasks</h1>
          </div>
        </header>
        <ErrorBlock message={error} onRetry={() => loadTasks()} retryLabel="Reload tasks" className="card" />
      </div>
    );
  }

  const globalTasks = snapshot?.tasks;
  const openAdd = (defaults = {}) => setModal({ task: null, defaults });
  const defaultSubjectForNew = subjectFilter && subjectFilter !== 'none' ? subjectFilter : '';

  return (
    <div className="page-wrap tasks-page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Task board</p>
          <h1>Tasks</h1>
          <p className="page-sub">
            Drag a card between columns, or use its move buttons. Overdue tasks also show up on your dashboard.
          </p>
        </div>
        <div className="page-head-actions">
          <button type="button" className="btn btn-primary" onClick={() => openAdd({ subject: defaultSubjectForNew })}>
            <Plus size={16} aria-hidden="true" /> Add task
          </button>
        </div>
      </header>

      {globalTasks && (
        <section className="summary-strip" aria-label="Task summary">
          <div className="summary-item">
            <span className="summary-label">Open</span>
            <span className="summary-value">{globalTasks.pending}</span>
          </div>
          <div className="summary-item">
            <span className="summary-label">In progress</span>
            <span className="summary-value">{globalTasks.in_progress}</span>
          </div>
          <div className="summary-item">
            <span className="summary-label">Overdue</span>
            <span className={`summary-value ${globalTasks.overdue > 0 ? 'is-danger' : ''}`}>
              {globalTasks.overdue}
              {globalTasks.due_today > 0 && <small>{pluralize(globalTasks.due_today, 'task')} due today</small>}
            </span>
          </div>
          <div className="summary-item">
            <span className="summary-label">Done this week</span>
            <span className="summary-value">
              {globalTasks.completed_this_week}
              <small>{globalTasks.completion_rate}% lifetime completion</small>
            </span>
          </div>
        </section>
      )}

      <div className="toolbar toolbar-wrap">
        <label className="search-field" htmlFor="task-search">
          <Search size={16} className="search-field-icon" aria-hidden="true" />
          <input
            id="task-search"
            className="input input-with-icon"
            type="search"
            placeholder="Search tasks..."
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
          {searchInput && (
            <button type="button" className="search-field-clear" onClick={() => setSearchInput('')} aria-label="Clear search">
              <X size={15} aria-hidden="true" />
            </button>
          )}
        </label>

        <div className="filter-group">
          <label className="filter-select">
            <span className="sr-only">Filter by subject</span>
            <select
              className="select"
              value={subjectFilter}
              onChange={(event) => setSubjectFilter(event.target.value)}
            >
              <option value="">All subjects</option>
              <option value="none">No subject</option>
              {subjects.map((subject) => (
                <option key={subject.id} value={subject.id}>
                  {subject.name}
                </option>
              ))}
            </select>
          </label>
          <label className="filter-select">
            <span className="sr-only">Filter by priority</span>
            <select
              className="select"
              value={priorityFilter}
              onChange={(event) => setPriorityFilter(event.target.value)}
            >
              <option value="">Any priority</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </label>
          <label className="filter-select">
            <span className="sr-only">Filter by due date</span>
            <select className="select" value={dueFilter} onChange={(event) => setDueFilter(event.target.value)}>
              {DUE_FILTERS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          {filtersActive && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={clearFilters}>
              <X size={14} aria-hidden="true" /> Clear filters
            </button>
          )}
        </div>

        <span className="toolbar-note" role="status" aria-live="polite">
          {fetching ? (
            <>
              <Spinner size={14} label="Updating board" /> Updating...
            </>
          ) : tasks ? (
            `${pluralize(visibleCount, 'task')} on the board`
          ) : (
            'Loading...'
          )}
        </span>
      </div>

      {tasks === null ? (
        <BoardSkeleton />
      ) : (
        <>
          {error && (
            <div className="inline-notice inline-notice-error" role="alert">
              {error}
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => loadTasks()}>
                <RotateCcw size={13} aria-hidden="true" /> Retry
              </button>
            </div>
          )}

          {visibleCount === 0 && filtersActive ? (
            <div className="card">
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
                <p>Try a different subject, priority or due window - or clear the filters to see the whole board.</p>
              </EmptyState>
            </div>
          ) : (
            <div className="board">
              {columns.map((column) => {
                const isDropTarget = dragOver === column.id;
                const draggedTask = dragId ? (tasks || []).find((task) => task.id === dragId) : null;
                const wouldChange = draggedTask && draggedTask.status !== column.id;
                return (
                  <section
                    key={column.id}
                    className={`board-col board-col-${column.tone} ${isDropTarget ? 'is-drop-target' : ''} ${
                      isDropTarget && wouldChange ? 'is-drop-active' : ''
                    }`}
                    aria-labelledby={`board-col-${column.id}`}
                    onDragOver={(event) => handleDragOver(event, column.id)}
                    onDragLeave={(event) => handleDragLeave(event, column.id)}
                    onDrop={(event) => handleDrop(event, column.id)}
                  >
                    <header className="board-col-head">
                      <div className="board-col-title-row">
                        <span className="board-col-dot" aria-hidden="true" />
                        <h2 className="board-col-title" id={`board-col-${column.id}`}>
                          {column.label}
                        </h2>
                        <span className="board-col-count" aria-label={`${column.items.length} tasks`}>
                          {column.items.length}
                        </span>
                      </div>
                      <p className="board-col-hint">{column.hint}</p>
                    </header>

                    <div className="board-col-body">
                      {column.items.length === 0 ? (
                        <div className="board-col-empty">
                          {column.id === 'done' ? (
                            <>
                              <CheckCircle2 size={18} aria-hidden="true" />
                              <span>Finished tasks land here.</span>
                            </>
                          ) : dragId && wouldChange ? (
                            <>
                              <ArrowRight size={18} aria-hidden="true" />
                              <span>Drop to move here.</span>
                            </>
                          ) : (
                            <>
                              <ListTodo size={18} aria-hidden="true" />
                              <span>{column.id === 'in_progress' ? 'Start a task to see it here.' : 'Nothing waiting. Add a task below.'}</span>
                            </>
                          )}
                        </div>
                      ) : (
                        column.items.map((task) => (
                          <TaskCard
                            key={task.id}
                            task={task}
                            highlighted={focusId === task.id}
                            dragging={dragId === task.id}
                            onDragStart={handleDragStart}
                            onDragEnd={handleDragEnd}
                            onMove={moveTask}
                            onEdit={(item) => setModal({ task: item, defaults: {} })}
                            onDelete={setToDelete}
                          />
                        ))
                      )}
                    </div>

                    {column.id === 'todo' && (
                      <button
                        type="button"
                        className="board-col-add"
                        onClick={() => openAdd({ status: 'todo', subject: defaultSubjectForNew })}
                      >
                        <Plus size={15} aria-hidden="true" /> Add a task
                      </button>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </>
      )}

      {tasks && tasks.length === 0 && !filtersActive && (
        <p className="board-footnote">
          Tip: tasks with a due date show up in your coach&apos;s suggestions. You can also{' '}
          <Link to="/focus" className="text-link text-link-sm">
            log a focus session
          </Link>{' '}
          to track your study time.
        </p>
      )}

      {modal && <TaskModal task={modal.task} defaults={modal.defaults} onClose={() => setModal(null)} />}

      {toDelete && (
        <ConfirmDialog
          title="Delete this task?"
          message={
            <>
              <strong>{toDelete.title}</strong> will be removed from your board for good.
              {toDelete.status === 'done' ? ' Its completion XP will be removed from your level too.' : ''}
            </>
          }
          confirmLabel="Delete task"
          busy={deleting}
          onConfirm={confirmDelete}
          onClose={() => setToDelete(null)}
        />
      )}
    </div>
  );
}
