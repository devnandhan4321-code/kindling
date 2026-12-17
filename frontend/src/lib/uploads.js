export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export const NOTE_EXTENSIONS = ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.doc', '.docx', '.txt', '.md'];
export const PAPER_EXTENSIONS = ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.doc', '.docx'];

export const NOTE_ACCEPT = NOTE_EXTENSIONS.join(',');
export const PAPER_ACCEPT = PAPER_EXTENSIONS.join(',');

function extensionOf(filename = '') {
  const dot = filename.lastIndexOf('.');
  return dot === -1 ? '' : filename.slice(dot).toLowerCase();
}

function validateUpload(file, extensions, formatLabel) {
  if (!file) return 'Choose a file first.';
  if (!file.size) return 'That file is empty.';
  if (file.size > MAX_UPLOAD_BYTES) return 'File is too large. The maximum size is 10 MB.';
  const extension = extensionOf(file.name);
  if (!extensions.includes(extension)) {
    return `Unsupported file type${extension ? ` “${extension}”` : ''}. Allowed formats: ${formatLabel}.`;
  }
  return '';
}

/** Returns an error string, or '' when the note file is acceptable. */
export function validateNoteFile(file) {
  return validateUpload(file, NOTE_EXTENSIONS, 'PDF, PNG, JPG, WEBP, DOC/DOCX, TXT or MD');
}

/** Returns an error string, or '' when the question-paper file is acceptable. */
export function validatePaperFile(file) {
  return validateUpload(file, PAPER_EXTENSIONS, 'PDF, PNG, JPG, WEBP or DOC/DOCX');
}
