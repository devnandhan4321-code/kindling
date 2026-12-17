import React, { useMemo, useRef, useState } from 'react';
import { Check, FileText, Loader2, Paperclip, X } from 'lucide-react';
import { Modal } from './Modal.jsx';
import { Field, fieldAria } from './Field.jsx';
import { FormAlert } from './States.jsx';
import { ApiError, noteApi } from '../lib/api.js';
import { MAX_NOTE_TITLE, MAX_TAGS_PER_ITEM, MAX_TAG_LENGTH } from '../lib/constants.js';
import { formatBytes } from '../lib/format.js';
import { NOTE_ACCEPT, validateNoteFile } from '../lib/uploads.js';
import { useStudy } from '../context/StudyContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

/** Parse comma-separated tag text into a clean, de-duplicated list (max 8, each ≤ 24 chars). */
export function parseTagInput(raw) {
  const cleaned = [];
  const seen = new Set();
  String(raw || '')
    .split(',')
    .forEach((piece) => {
      const name = piece.trim().replace(/^#+/, '').trim().replace(/\s+/g, ' ').slice(0, 80);
      if (!name) return;
      const key = name.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      cleaned.push(name);
    });
  return cleaned;
}

/** Returns { tags, error } for a tag input string. */
export function validateTags(raw) {
  const tags = parseTagInput(raw);
  if (tags.length > MAX_TAGS_PER_ITEM) {
    return { tags, error: `Use at most ${MAX_TAGS_PER_ITEM} tags.` };
  }
  const tooLong = tags.find((tag) => tag.length > MAX_TAG_LENGTH);
  if (tooLong) {
    return { tags, error: `Keep each tag to ${MAX_TAG_LENGTH} characters or fewer (“${tooLong.slice(0, 30)}...”).` };
  }
  return { tags, error: '' };
}

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * @param {object} props
 * @param {object|null} [props.note]
 * @param {{ subject?: string }} [props.defaults]
 * @param {() => void} props.onClose
 */
export function NoteModal({ note = null, defaults = {}, onClose }) {
  const isEdit = Boolean(note);
  const { snapshot, refresh } = useStudy();
  const { push } = useToast();
  const subjects = useMemo(() => snapshot?.subjects ?? [], [snapshot]);
  const fileInputRef = useRef(null);

  const presetSubject =
    defaults.subject && subjects.some((subject) => String(subject.id) === String(defaults.subject))
      ? String(defaults.subject)
      : '';

  const [form, setForm] = useState({
    title: note?.title || '',
    subject: note?.subject ? String(note.subject) : presetSubject,
    content: note?.content || '',
    source_url: note?.source_url || '',
    tags: note?.tags?.join(', ') || '',
  });
  const [file, setFile] = useState(null);
  const [removeFile, setRemoveFile] = useState(false);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  function update(key, value) {
    setForm((current) => ({ ...current, [key]: value }));
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  }

  function handleFileChange(event) {
    const chosen = event.target.files?.[0] || null;
    event.target.value = ''; // allow re-selecting the same file after a validation error
    if (!chosen) return;
    const message = validateNoteFile(chosen);
    if (message) {
      setErrors((current) => ({ ...current, file: message }));
      return;
    }
    setFile(chosen);
    setRemoveFile(false);
    setErrors((current) => ({ ...current, file: undefined }));
  }

  function clearChosenFile() {
    setFile(null);
    setErrors((current) => ({ ...current, file: undefined }));
  }

  function validate() {
    const next = {};
    const title = form.title.trim();
    if (!title) next.title = 'Give your note a title.';
    else if (title.length > MAX_NOTE_TITLE) next.title = `Keep the title under ${MAX_NOTE_TITLE} characters.`;

    const sourceUrl = form.source_url.trim();
    if (sourceUrl && !isHttpUrl(sourceUrl)) next.source_url = 'Only http:// and https:// links are supported.';

    const { tags, error: tagError } = validateTags(form.tags);
    if (tagError) next.tags = tagError;

    if (file) {
      const fileMessage = validateNoteFile(file);
      if (fileMessage) next.file = fileMessage;
    }

    // A note must carry something: text, a link, a new file, or a kept existing file.
    const keepExistingFile = isEdit && note.has_file && !removeFile;
    const content = form.content.trim();
    const source = sourceUrl;
    if (isEdit) {
      if (!content && !source && !file && !keepExistingFile) {
        setFormError('A note needs some text, a link, or an uploaded file.');
      }
    } else if (!content && !source && !file) {
      setFormError('Add some notes, a link, or upload a file.');
    }
    setErrors(next);
    return Object.keys(next).length === 0 && !(!content && !source && !file && !keepExistingFile);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError('');
    if (!validate()) return;

    const { tags } = validateTags(form.tags);
    const subjectValue = form.subject ? Number(form.subject) : null;
    const base = {
      title: form.title.trim(),
      content: form.content.trim(),
      source_url: form.source_url.trim(),
      tags,
      subject: subjectValue,
    };

    setSaving(true);
    try {
      let saved;
      if (file) {
        // Multipart upload: tags travel as a JSON string; blank subject clears/omits the relation.
        const body = new FormData();
        body.append('title', base.title);
        body.append('content', base.content);
        body.append('source_url', base.source_url);
        body.append('tags', JSON.stringify(tags));
        body.append('subject', form.subject ? String(form.subject) : '');
        body.append('file', file);
        saved = isEdit ? await noteApi.update(note.id, body) : await noteApi.create(body);
      } else if (isEdit) {
        const patch = { ...base };
        if (removeFile && note.has_file) patch.file = null;
        saved = await noteApi.update(note.id, patch);
      } else {
        saved = await noteApi.create(base);
      }
      push(isEdit ? `“${saved.title}” updated.` : `“${saved.title}” added to your shelf.`, 'success');
      await refresh();
      onClose(saved);
    } catch (error) {
      if (error instanceof ApiError) {
        const fields = error.fields || {};
        const mapped = {};
        ['title', 'subject', 'content', 'source_url', 'tags', 'file'].forEach((key) => {
          if (fields[key]) mapped[key] = fields[key];
        });
        setErrors(mapped);
        setFormError(Object.keys(mapped).length ? '' : error.message || 'Could not save this note.');
      } else {
        setFormError('Could not save this note. Please try again.');
      }
    } finally {
      setSaving(false);
    }
  }

  const existingFileKept = isEdit && note.has_file && !removeFile && !file;

  return (
    <Modal
      title={isEdit ? 'Edit note' : 'Add a note'}
      eyebrow="Your shelf"
      description="Write it out, save a link, or attach a file - pin the notes you come back to most."
      onClose={saving ? () => {} : onClose}
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" form="note-form" className="btn btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}
            {saving ? 'Saving...' : isEdit ? 'Save changes' : 'Add note'}
          </button>
        </>
      }
    >
      <form id="note-form" className="form-stack" onSubmit={handleSubmit} noValidate>
        <FormAlert>{formError}</FormAlert>

        <div className="form-row-2">
          <Field label="Title" htmlFor="note-title" error={errors.title}>
            <input
              {...fieldAria('note-title', errors.title)}
              className="input"
              type="text"
              maxLength={MAX_NOTE_TITLE}
              placeholder="e.g. Dijkstra’s algorithm - the lazy version"
              value={form.title}
              onChange={(event) => update('title', event.target.value)}
              autoFocus
            />
          </Field>
          <Field label="Subject" htmlFor="note-subject" optional error={errors.subject}>
            <select
              {...fieldAria('note-subject', errors.subject)}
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
        </div>

        <Field
          label="Note text"
          htmlFor="note-content"
          optional
          error={errors.content}
          hint="Markdown-lite works: **bold**, `code`, - lists, ## headings and [links](https://...)."
        >
          <textarea
            {...fieldAria('note-content', errors.content, 'note-content-hint')}
            className="textarea"
            rows={6}
            maxLength={20000}
            placeholder="What is worth remembering later?"
            value={form.content}
            onChange={(event) => update('content', event.target.value)}
          />
        </Field>

        <div className="form-row-2">
          <Field label="Source link" htmlFor="note-source" optional error={errors.source_url}>
            <input
              {...fieldAria('note-source', errors.source_url)}
              className="input"
              type="url"
              inputMode="url"
              maxLength={500}
              placeholder="https://..."
              value={form.source_url}
              onChange={(event) => update('source_url', event.target.value)}
            />
          </Field>
          <Field
            label="Tags"
            htmlFor="note-tags"
            optional
            error={errors.tags}
            hint={`Comma-separated, up to ${MAX_TAGS_PER_ITEM}. e.g. graphs, dp, revision`}
          >
            <input
              {...fieldAria('note-tags', errors.tags, 'note-tags-hint')}
              className="input"
              type="text"
              placeholder="graphs, dp, revision"
              value={form.tags}
              onChange={(event) => update('tags', event.target.value)}
            />
          </Field>
        </div>

        <div className={`field ${errors.file ? 'has-error' : ''}`}>
          <span className="field-label" id="note-file-label">
            Attachment <span className="field-optional">Optional · max 10 MB</span>
          </span>

          {existingFileKept && (
            <div className="attachment-row">
              <span className="attachment-icon" aria-hidden="true">
                <FileText size={16} />
              </span>
              <span className="attachment-text">
                <strong>{note.original_filename || 'Attached file'}</strong>
                <small>{formatBytes(note.file_size)} · currently attached</small>
              </span>
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => setRemoveFile(true)}>
                <X size={13} aria-hidden="true" /> Remove
              </button>
            </div>
          )}

          {isEdit && note.has_file && removeFile && !file && (
            <div className="attachment-row attachment-row-removed">
              <span className="attachment-text">
                <strong>{note.original_filename || 'Attached file'} will be removed</strong>
                <small>Save changes to detach it from this note.</small>
              </span>
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => setRemoveFile(false)}>
                Undo
              </button>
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
              <button type="button" className="btn btn-ghost btn-xs" onClick={clearChosenFile}>
                <X size={13} aria-hidden="true" /> Clear
              </button>
            </div>
          ) : (
            <div className="attachment-picker">
              <input
                ref={fileInputRef}
                id="note-file"
                className="sr-only"
                type="file"
                accept={NOTE_ACCEPT}
                onChange={handleFileChange}
                aria-describedby={errors.file ? 'note-file-error' : 'note-file-hint'}
              />
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => fileInputRef.current?.click()}>
                <Paperclip size={15} aria-hidden="true" />
                {isEdit && note.has_file ? 'Replace file' : 'Choose a file'}
              </button>
              <span className="field-hint" id="note-file-hint">
                PDF, PNG, JPG, WEBP, DOC/DOCX, TXT or MD.
              </span>
            </div>
          )}

          {errors.file && (
            <p className="field-error" id="note-file-error" role="alert">
              {errors.file}
            </p>
          )}
        </div>
      </form>
    </Modal>
  );
}

export default NoteModal;
