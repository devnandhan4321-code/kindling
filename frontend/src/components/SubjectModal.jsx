import React, { useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { Modal } from './Modal.jsx';
import { Field, fieldAria } from './Field.jsx';
import { FormAlert } from './States.jsx';
import { subjectApi, ApiError } from '../lib/api.js';
import { DEFAULT_SUBJECT_COLOR, SUBJECT_PALETTE } from '../lib/constants.js';
import { formatMinutesLong, todayISO } from '../lib/format.js';
import { useStudy } from '../context/StudyContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

const TARGET_MIN = 30;
const TARGET_MAX = 3000;
const DESCRIPTION_MAX = 400;

/** Empty or ISO date string, kept simple for the date input. */
function isoOrEmpty(value) {
  return typeof value === 'string' ? value.slice(0, 10) : '';
}

export function SubjectModal({ subject = null, onClose }) {
  const isEdit = Boolean(subject);
  const { refresh } = useStudy();
  const { push } = useToast();

  const [form, setForm] = useState({
    name: subject?.name || '',
    description: subject?.description || '',
    color: subject?.color || DEFAULT_SUBJECT_COLOR,
    target_minutes_per_week: subject?.target_minutes_per_week ?? 180,
    exam_date: isoOrEmpty(subject?.exam_date),
  });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const originalExamDate = isoOrEmpty(subject?.exam_date);
  const colorKnown = SUBJECT_PALETTE.some((swatch) => swatch.value.toLowerCase() === form.color.toLowerCase());

  function update(key, value) {
    setForm((current) => ({ ...current, [key]: value }));
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  }

  function validate() {
    const next = {};
    const name = form.name.trim().replace(/\s+/g, ' ');
    if (!name) next.name = 'Give this subject a name.';
    else if (name.length < 2) next.name = 'Use at least 2 characters.';
    else if (name.length > 80) next.name = 'Keep the name under 80 characters.';
    if (form.description.length > DESCRIPTION_MAX) next.description = `Keep it under ${DESCRIPTION_MAX} characters.`;

    const target = Number(form.target_minutes_per_week);
    if (!Number.isInteger(target) || target < TARGET_MIN || target > TARGET_MAX) {
      next.target_minutes_per_week = `Choose a whole number between ${TARGET_MIN} and ${TARGET_MAX} minutes.`;
    }

    if (form.exam_date) {
      const unchanged = isEdit && form.exam_date === originalExamDate;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(form.exam_date)) next.exam_date = 'Use a valid date (YYYY-MM-DD).';
      else if (form.exam_date < todayISO() && !unchanged) next.exam_date = 'Exam date cannot be in the past.';
    }

    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError('');
    if (!validate()) return;

    const payload = {
      name: form.name.trim().replace(/\s+/g, ' '),
      description: form.description.trim(),
      color: form.color,
      target_minutes_per_week: Number(form.target_minutes_per_week),
      exam_date: form.exam_date || null,
    };

    setSaving(true);
    try {
      const saved = isEdit ? await subjectApi.update(subject.id, payload) : await subjectApi.create(payload);
      push(isEdit ? `“${saved.name}” updated.` : `“${saved.name}” added to your timetable.`, 'success');
      await refresh();
      onClose();
    } catch (error) {
      if (error instanceof ApiError) {
        const fields = error.fields || {};
        const mapped = {};
        ['name', 'description', 'color', 'target_minutes_per_week', 'exam_date'].forEach((key) => {
          if (fields[key]) mapped[key] = fields[key];
        });
        setErrors(mapped);
        setFormError(Object.keys(mapped).length ? '' : error.message || 'Could not save this subject.');
      } else {
        setFormError('Could not save this subject. Please try again.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={isEdit ? 'Edit subject' : 'Add a subject'}
      eyebrow={isEdit ? 'Tune your course' : 'New course'}
      description="Subjects group your sessions, tasks, notes and papers - and give your week a target to aim at."
      onClose={saving ? () => {} : onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" form="subject-form" className="btn btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}
            {saving ? 'Saving...' : isEdit ? 'Save changes' : 'Add subject'}
          </button>
        </>
      }
    >
      <form id="subject-form" className="form-stack" onSubmit={handleSubmit} noValidate>
        <FormAlert>{formError}</FormAlert>

        <Field label="Subject name" htmlFor="subject-name" error={errors.name}>
          <input
            {...fieldAria('subject-name', errors.name)}
            className="input"
            type="text"
            maxLength={80}
            placeholder="e.g. Data Structures & Algorithms"
            value={form.name}
            onChange={(event) => update('name', event.target.value)}
            autoFocus
          />
        </Field>

        <Field
          label="Description"
          htmlFor="subject-description"
          optional
          error={errors.description}
          hint="What does this course cover? A short line is enough."
        >
          <textarea
            {...fieldAria('subject-description', errors.description, 'subject-description-hint')}
            className="textarea"
            rows={2}
            maxLength={DESCRIPTION_MAX}
            placeholder="Graphs, dynamic programming, complexity analysis..."
            value={form.description}
            onChange={(event) => update('description', event.target.value)}
          />
        </Field>

        <div className="field">
          <span className="field-label" id="subject-color-label">
            Colour
          </span>
          <div className="swatch-row" role="group" aria-labelledby="subject-color-label">
            {SUBJECT_PALETTE.map((swatch) => {
              const selected = swatch.value.toLowerCase() === form.color.toLowerCase();
              return (
                <button
                  key={swatch.value}
                  type="button"
                  className={`swatch ${selected ? 'is-selected' : ''}`}
                  style={{ '--swatch': swatch.value }}
                  aria-label={swatch.name}
                  aria-pressed={selected}
                  title={swatch.name}
                  onClick={() => update('color', swatch.value)}
                >
                  {selected && <Check size={15} aria-hidden="true" />}
                </button>
              );
            })}
            {!colorKnown && (
              <span className="swatch swatch-current is-selected" style={{ '--swatch': form.color }} title="Current colour">
                <Check size={15} aria-hidden="true" />
              </span>
            )}
          </div>
          <p className="field-hint">Used for the subject dot, progress bar and its cards.</p>
        </div>

        <div className="form-row-2">
          <Field
            label="Weekly target (minutes)"
            htmlFor="subject-target"
            error={errors.target_minutes_per_week}
            hint={`About ${formatMinutesLong(Number(form.target_minutes_per_week) || 0)} a week.`}
          >
            <input
              {...fieldAria('subject-target', errors.target_minutes_per_week, 'subject-target-hint')}
              className="input"
              type="number"
              inputMode="numeric"
              min={TARGET_MIN}
              max={TARGET_MAX}
              step={15}
              value={form.target_minutes_per_week}
              onChange={(event) => update('target_minutes_per_week', event.target.value === '' ? '' : Number(event.target.value))}
            />
          </Field>

          <Field
            label="Exam date"
            htmlFor="subject-exam"
            optional
            error={errors.exam_date}
            hint="Powers your exam radar and coach nudges."
          >
            <input
              {...fieldAria('subject-exam', errors.exam_date, 'subject-exam-hint')}
              className="input"
              type="date"
              value={form.exam_date}
              onChange={(event) => update('exam_date', event.target.value)}
            />
          </Field>
        </div>
      </form>
    </Modal>
  );
}

export default SubjectModal;
