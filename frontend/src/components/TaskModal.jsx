import React, { useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { Modal } from './Modal.jsx';
import { Field, fieldAria } from './Field.jsx';
import { FormAlert } from './States.jsx';
import { ApiError, taskApi } from '../lib/api.js';
import { PRIORITIES, TASK_COLUMNS } from '../lib/constants.js';
import { useStudy } from '../context/StudyContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

const ESTIMATE_MIN = 5;
const ESTIMATE_MAX = 600;

function isoOrEmpty(value) {
  return typeof value === 'string' ? value.slice(0, 10) : '';
}

/**
 * @param {object} props
 * @param {object|null} [props.task] - existing task when editing
 * @param {{ status?: string, subject?: string }} [props.defaults] - presets for a new task
 * @param {() => void} props.onClose
 */
export function TaskModal({ task = null, defaults = {}, onClose }) {
  const isEdit = Boolean(task);
  const { snapshot, refresh } = useStudy();
  const { push } = useToast();
  const subjects = snapshot?.subjects ?? [];

  const presetSubject = defaults.subject && subjects.some((s) => String(s.id) === String(defaults.subject))
    ? String(defaults.subject)
    : '';
  const presetStatus = TASK_COLUMNS.some((column) => column.id === defaults.status) ? defaults.status : 'todo';

  const [form, setForm] = useState({
    title: task?.title || '',
    description: task?.description || '',
    subject: task?.subject ? String(task.subject) : presetSubject,
    priority: task?.priority || 'medium',
    status: task?.status || presetStatus,
    due_date: isoOrEmpty(task?.due_date),
    estimated_minutes: task?.estimated_minutes ?? 30,
  });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  function update(key, value) {
    setForm((current) => ({ ...current, [key]: value }));
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  }

  function validate() {
    const next = {};
    const title = form.title.trim();
    if (!title) next.title = 'Give this task a title.';
    else if (title.length > 160) next.title = 'Keep the title under 160 characters.';

    if (form.due_date && !/^\d{4}-\d{2}-\d{2}$/.test(form.due_date)) next.due_date = 'Use a valid date.';

    const estimate = Number(form.estimated_minutes);
    if (!Number.isInteger(estimate) || estimate < ESTIMATE_MIN || estimate > ESTIMATE_MAX) {
      next.estimated_minutes = `Enter between ${ESTIMATE_MIN} and ${ESTIMATE_MAX} minutes.`;
    }

    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError('');
    if (!validate()) return;

    const payload = {
      title: form.title.trim().replace(/\s+/g, ' '),
      description: form.description.trim(),
      subject: form.subject ? Number(form.subject) : null,
      priority: form.priority,
      status: form.status,
      due_date: form.due_date || null,
      estimated_minutes: Number(form.estimated_minutes),
    };

    setSaving(true);
    try {
      const saved = isEdit ? await taskApi.update(task.id, payload) : await taskApi.create(payload);
      push(isEdit ? `“${saved.title}” updated.` : `“${saved.title}” added to your board.`, 'success');
      await refresh();
      onClose(saved);
    } catch (error) {
      if (error instanceof ApiError) {
        const fields = error.fields || {};
        const mapped = {};
        ['title', 'description', 'subject', 'priority', 'status', 'due_date', 'estimated_minutes'].forEach((key) => {
          if (fields[key]) mapped[key] = fields[key];
        });
        setErrors(mapped);
        setFormError(Object.keys(mapped).length ? '' : error.message || 'Could not save this task.');
      } else {
        setFormError('Could not save this task. Please try again.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={isEdit ? 'Edit task' : 'Add a task'}
      eyebrow={isEdit ? 'Update the plan' : 'New on the board'}
      description="Keep it small enough to start. Due dates and subjects help surface it at the right time."
      onClose={saving ? () => {} : onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" form="task-form" className="btn btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}
            {saving ? 'Saving...' : isEdit ? 'Save changes' : 'Add task'}
          </button>
        </>
      }
    >
      <form id="task-form" className="form-stack" onSubmit={handleSubmit} noValidate>
        <FormAlert>{formError}</FormAlert>

        <Field label="Title" htmlFor="task-title" error={errors.title}>
          <input
            {...fieldAria('task-title', errors.title)}
            className="input"
            type="text"
            maxLength={160}
            placeholder="e.g. Solve three graph traversal problems"
            value={form.title}
            onChange={(event) => update('title', event.target.value)}
            autoFocus
          />
        </Field>

        <Field label="Details" htmlFor="task-description" optional error={errors.description}>
          <textarea
            {...fieldAria('task-description', errors.description)}
            className="textarea"
            rows={2}
            maxLength={1000}
            placeholder="Chapter, problem set, or the first tiny step..."
            value={form.description}
            onChange={(event) => update('description', event.target.value)}
          />
        </Field>

        <div className="form-row-2">
          <Field label="Subject" htmlFor="task-subject" optional error={errors.subject}>
            <select
              {...fieldAria('task-subject', errors.subject)}
              className="select"
              value={form.subject}
              onChange={(event) => update('subject', event.target.value)}
            >
              <option value="">No subject (general)</option>
              {subjects.map((subject) => (
                <option key={subject.id} value={subject.id}>
                  {subject.name}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Priority" htmlFor="task-priority" error={errors.priority}>
            <select
              {...fieldAria('task-priority', errors.priority)}
              className="select"
              value={form.priority}
              onChange={(event) => update('priority', event.target.value)}
            >
              {PRIORITIES.map((priority) => (
                <option key={priority.value} value={priority.value}>
                  {priority.label} - {priority.hint}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="form-row-2">
          <Field label="Due date" htmlFor="task-due" optional error={errors.due_date} hint="Leave empty for no deadline.">
            <input
              {...fieldAria('task-due', errors.due_date, 'task-due-hint')}
              className="input"
              type="date"
              value={form.due_date}
              onChange={(event) => update('due_date', event.target.value)}
            />
          </Field>

          <Field
            label="Estimated minutes"
            htmlFor="task-estimate"
            error={errors.estimated_minutes}
            hint="Rough effort, not a promise."
          >
            <input
              {...fieldAria('task-estimate', errors.estimated_minutes, 'task-estimate-hint')}
              className="input"
              type="number"
              inputMode="numeric"
              min={ESTIMATE_MIN}
              max={ESTIMATE_MAX}
              step={5}
              value={form.estimated_minutes}
              onChange={(event) => update('estimated_minutes', event.target.value === '' ? '' : Number(event.target.value))}
            />
          </Field>
        </div>

        <Field label="Status" htmlFor="task-status" error={errors.status} hint="Moving the card on the board changes this too.">
          <select
            {...fieldAria('task-status', errors.status, 'task-status-hint')}
            className="select"
            value={form.status}
            onChange={(event) => update('status', event.target.value)}
          >
            {TASK_COLUMNS.map((column) => (
              <option key={column.id} value={column.id}>
                {column.label}
              </option>
            ))}
          </select>
        </Field>
      </form>
    </Modal>
  );
}

export default TaskModal;
