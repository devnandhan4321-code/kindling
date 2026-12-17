import React, { useMemo, useRef, useState } from 'react';
import { Check, FileText, Loader2, Paperclip, X } from 'lucide-react';
import { Modal } from './Modal.jsx';
import { Field, fieldAria } from './Field.jsx';
import { FormAlert } from './States.jsx';
import { ApiError, paperApi } from '../lib/api.js';
import { EXAM_TYPES, MAX_PAPER_TITLE, MAX_TAGS_PER_ITEM } from '../lib/constants.js';
import { formatBytes } from '../lib/format.js';
import { PAPER_ACCEPT, validatePaperFile } from '../lib/uploads.js';
import { useStudy } from '../context/StudyContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { validateTags } from './NoteModal.jsx';

const MIN_YEAR = 1990;

/**
 * @param {object} props
 * @param {object|null} [props.paper]
 * @param {{ subject?: string }} [props.defaults]
 * @param {() => void} props.onClose
 */
export function PaperModal({ paper = null, defaults = {}, onClose }) {
  const isEdit = Boolean(paper);
  const currentYear = new Date().getFullYear();
  const maxYear = currentYear + 1;
  const { snapshot, refresh } = useStudy();
  const { push } = useToast();
  const subjects = useMemo(() => snapshot?.subjects ?? [], [snapshot]);
  const fileInputRef = useRef(null);

  const presetSubject =
    defaults.subject && subjects.some((subject) => String(subject.id) === String(defaults.subject))
      ? String(defaults.subject)
      : '';

  const [form, setForm] = useState({
    title: paper?.title || '',
    subject: paper?.subject ? String(paper.subject) : presetSubject,
    exam_type: paper?.exam_type || 'final',
    exam_year: paper?.exam_year ?? currentYear,
    description: paper?.description || '',
    tags: paper?.tags?.join(', ') || '',
  });
  const [file, setFile] = useState(null);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  function update(key, value) {
    setForm((current) => ({ ...current, [key]: value }));
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  }

  function handleFileChange(event) {
    const chosen = event.target.files?.[0] || null;
    event.target.value = '';
    if (!chosen) return;
    const message = validatePaperFile(chosen);
    if (message) {
      setErrors((current) => ({ ...current, file: message }));
      return;
    }
    setFile(chosen);
    setErrors((current) => ({ ...current, file: undefined }));
  }

  function validate() {
    const next = {};
    const title = form.title.trim();
    if (!title) next.title = 'Give this paper a clear title.';
    else if (title.length > MAX_PAPER_TITLE) next.title = `Keep the title under ${MAX_PAPER_TITLE} characters.`;

    const year = Number(form.exam_year);
    if (!Number.isInteger(year) || year < MIN_YEAR || year > maxYear) {
      next.exam_year = `Exam year must be between ${MIN_YEAR} and ${maxYear}.`;
    }

    const { error: tagError } = validateTags(form.tags);
    if (tagError) next.tags = tagError;

    if (!isEdit && !file) {
      next.file = 'Choose the question paper file to upload.';
    } else if (file) {
      const fileMessage = validatePaperFile(file);
      if (fileMessage) next.file = fileMessage;
    }

    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError('');
    if (!validate()) return;

    const { tags } = validateTags(form.tags);
    const body = new FormData();
    body.append('title', form.title.trim());
    body.append('subject', form.subject ? String(form.subject) : '');
    body.append('exam_type', form.exam_type);
    body.append('exam_year', String(Number(form.exam_year)));
    body.append('description', form.description.trim());
    body.append('tags', JSON.stringify(tags));
    if (file) body.append('file', file);

    setSaving(true);
    try {
      const saved = isEdit ? await paperApi.update(paper.id, body) : await paperApi.create(body);
      push(isEdit ? `“${saved.title}” updated.` : `“${saved.title}” added to your papers.`, 'success');
      await refresh();
      onClose(saved);
    } catch (error) {
      if (error instanceof ApiError) {
        const fields = error.fields || {};
        const mapped = {};
        ['title', 'subject', 'exam_type', 'exam_year', 'description', 'tags', 'file'].forEach((key) => {
          if (fields[key]) mapped[key] = fields[key];
        });
        setErrors(mapped);
        setFormError(Object.keys(mapped).length ? '' : error.message || 'Could not save this question paper.');
      } else {
        setFormError('Could not save this question paper. Please try again.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={isEdit ? 'Edit question paper' : 'Upload a question paper'}
      eyebrow="Revision archive"
      description="Past papers are the closest thing to a rehearsal. File them by subject, year and exam type."
      onClose={saving ? () => {} : onClose}
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" form="paper-form" className="btn btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}
            {saving ? 'Uploading...' : isEdit ? 'Save changes' : 'Add paper'}
          </button>
        </>
      }
    >
      <form id="paper-form" className="form-stack" onSubmit={handleSubmit} noValidate>
        <FormAlert>{formError}</FormAlert>

        <Field label="Paper title" htmlFor="paper-title" error={errors.title}>
          <input
            {...fieldAria('paper-title', errors.title)}
            className="input"
            type="text"
            maxLength={MAX_PAPER_TITLE}
            placeholder="e.g. Algorithms - End Semester, 2024"
            value={form.title}
            onChange={(event) => update('title', event.target.value)}
            autoFocus
          />
        </Field>

        <div className="form-row-3">
          <Field label="Subject" htmlFor="paper-subject" optional error={errors.subject}>
            <select
              {...fieldAria('paper-subject', errors.subject)}
              className="select"
              value={form.subject}
              onChange={(event) => update('subject', event.target.value)}
            >
              <option value="">Unfiled</option>
              {subjects.map((subject) => (
                <option key={subject.id} value={subject.id}>
                  {subject.name}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Exam type" htmlFor="paper-type" error={errors.exam_type}>
            <select
              {...fieldAria('paper-type', errors.exam_type)}
              className="select"
              value={form.exam_type}
              onChange={(event) => update('exam_type', event.target.value)}
            >
              {EXAM_TYPES.map((type) => (
                <option key={type.value} value={type.value}>
                  {type.label}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Exam year" htmlFor="paper-year" error={errors.exam_year}>
            <input
              {...fieldAria('paper-year', errors.exam_year)}
              className="input"
              type="number"
              inputMode="numeric"
              min={MIN_YEAR}
              max={maxYear}
              step={1}
              value={form.exam_year}
              onChange={(event) => update('exam_year', event.target.value === '' ? '' : Number(event.target.value))}
            />
          </Field>
        </div>

        <Field label="Description" htmlFor="paper-description" optional error={errors.description}>
          <textarea
            {...fieldAria('paper-description', errors.description)}
            className="textarea"
            rows={2}
            maxLength={1000}
            placeholder="Which units does it cover? Any pattern worth noting?"
            value={form.description}
            onChange={(event) => update('description', event.target.value)}
          />
        </Field>

        <Field
          label="Tags"
          htmlFor="paper-tags"
          optional
          error={errors.tags}
          hint={`Comma-separated, up to ${MAX_TAGS_PER_ITEM}. e.g. midterm, important, 2024`}
        >
          <input
            {...fieldAria('paper-tags', errors.tags, 'paper-tags-hint')}
            className="input"
            type="text"
            placeholder="important, graphs, repeated"
            value={form.tags}
            onChange={(event) => update('tags', event.target.value)}
          />
        </Field>

        <div className={`field ${errors.file ? 'has-error' : ''}`}>
          <span className="field-label" id="paper-file-label">
            Paper file <span className="field-optional">{isEdit ? 'Optional · replace to update' : 'Required · max 10 MB'}</span>
          </span>

          {isEdit && paper.has_file && !file && (
            <div className="attachment-row">
              <span className="attachment-icon" aria-hidden="true">
                <FileText size={16} />
              </span>
              <span className="attachment-text">
                <strong>{paper.original_filename || 'Attached file'}</strong>
                <small>{formatBytes(paper.file_size)} · currently attached</small>
              </span>
            </div>
          )}

          {file ? (
            <div className="attachment-row attachment-row-new">
              <span className="attachment-icon" aria-hidden="true">
                <Paperclip size={16} />
              </span>
              <span className="attachment-text">
                <strong>{file.name}</strong>
                <small>{formatBytes(file.size)} · ready to upload</small>
              </span>
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => setFile(null)}>
                <X size={13} aria-hidden="true" /> Clear
              </button>
            </div>
          ) : (
            <div className="attachment-picker">
              <input
                ref={fileInputRef}
                id="paper-file"
                className="sr-only"
                type="file"
                accept={PAPER_ACCEPT}
                onChange={handleFileChange}
                aria-describedby={errors.file ? 'paper-file-error' : 'paper-file-hint'}
              />
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => fileInputRef.current?.click()}>
                <Paperclip size={15} aria-hidden="true" />
                {isEdit && paper.has_file ? 'Replace file' : 'Choose a PDF or image'}
              </button>
              <span className="field-hint" id="paper-file-hint">
                PDF, PNG, JPG, WEBP or DOC/DOCX.
              </span>
            </div>
          )}

          {errors.file && (
            <p className="field-error" id="paper-file-error" role="alert">
              {errors.file}
            </p>
          )}
        </div>
      </form>
    </Modal>
  );
}

export default PaperModal;
