const pad = (value) => String(value).padStart(2, '0');

/** Local calendar date as YYYY-MM-DD (never UTC-shifted like toISOString). */
export function todayISO() {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Parse a YYYY-MM-DD string into a local-midnight Date (or null). */
export function parseISODate(iso) {
  if (!iso || typeof iso !== 'string') return null;
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return null;
  return new Date(year, month - 1, day);
}

/** "45m", "2h", "2h 15m". */
export function formatMinutes(total) {
  const mins = Math.max(0, Math.round(Number(total) || 0));
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  if (!hours) return `${rest}m`;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

/** "45 minutes", "2 hours 15 minutes" - for prose and toasts. */
export function formatMinutesLong(total) {
  const mins = Math.max(0, Math.round(Number(total) || 0));
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'}`;
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  const hourPart = `${hours} hour${hours === 1 ? '' : 's'}`;
  return rest ? `${hourPart} ${rest} minute${rest === 1 ? '' : 's'}` : hourPart;
}

/** "17 Dec" (or "17 Dec 2025" with { year: 'numeric' }). */
export function formatDate(iso, options = {}) {
  const date = parseISODate(iso) || (iso ? new Date(iso) : null);
  if (!date || Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...options });
}

/** "Thursday, 17 December" from a Date. */
export function formatLongDate(date = new Date()) {
  return date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
}

/** Signed day difference between an ISO date and today (negative = in the past). */
export function daysFromToday(iso) {
  const target = parseISODate(iso);
  if (!target) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target - today) / 86400000);
}

/** { label, tone } for a task due date. tone: danger | warn | soon | muted */
export function describeDue(iso) {
  if (!iso) return { label: 'No due date', tone: 'muted' };
  const days = daysFromToday(iso);
  if (days === null) return { label: 'No due date', tone: 'muted' };
  if (days < 0) {
    const late = Math.abs(days);
    return { label: late === 1 ? 'Overdue by 1 day' : `Overdue by ${late} days`, tone: 'danger' };
  }
  if (days === 0) return { label: 'Due today', tone: 'warn' };
  if (days === 1) return { label: 'Due tomorrow', tone: 'warn' };
  if (days <= 7) return { label: `Due ${formatDate(iso)}`, tone: 'soon' };
  return { label: `Due ${formatDate(iso, { year: 'numeric' })}`, tone: 'muted' };
}

/** { label, tone } for a subject's exam countdown. tone: danger | warn | soon | muted */
export function describeExam(daysToExam, examDate) {
  if (daysToExam === null || daysToExam === undefined) {
    return { label: 'No exam date', tone: 'muted' };
  }
  if (daysToExam < 0) return { label: 'Exam date passed', tone: 'muted' };
  if (daysToExam === 0) return { label: 'Exam today', tone: 'danger' };
  if (daysToExam === 1) return { label: 'Exam tomorrow', tone: 'danger' };
  if (daysToExam <= 7) return { label: `Exam in ${daysToExam} days`, tone: 'danger' };
  if (daysToExam <= 21) return { label: `Exam in ${daysToExam} days`, tone: 'warn' };
  return { label: `Exam ${formatDate(examDate)} · ${daysToExam} days`, tone: 'soon' };
}

/** "just now", "12m ago", "3h ago", "2d ago", then a date. */
export function relativeTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const seconds = Math.max(0, Math.round((Date.now() - date.getTime()) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return formatDate(iso, { year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}

/** Clock time such as "14:05" for chat messages. */
export function formatClock(iso) {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

/** "820 KB", "1.4 MB". */
export function formatBytes(bytes) {
  const size = Number(bytes) || 0;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

/** Two-letter initials for avatars: "Maya Rao" -> "MR". */
export function initialsOf(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/** "Good morning" / "Good afternoon" / "Good evening". */
export function greetingForNow(date = new Date()) {
  const hour = date.getHours();
  if (hour < 5) return 'Still up';
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

/** 125 -> "2:05" for the focus timer. */
export function clockFromSeconds(totalSeconds) {
  const safe = Math.max(0, Math.round(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${pad(minutes)}:${pad(seconds)}`;
}

/** Pluralise a noun: pluralize(1, 'day') -> "1 day"; pluralize(3, 'day') -> "3 days". */
export function pluralize(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** First `limit` characters of a text, on one line, with an ellipsis when trimmed. */
export function excerpt(text, limit = 140) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= limit) return clean;
  return `${clean.slice(0, limit - 1).trimEnd()}...`;
}
