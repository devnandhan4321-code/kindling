import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  BookOpen,
  Check,
  Clock,
  Flame,
  Loader2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { ApiError, sessionApi } from '../lib/api.js';
import { FOCUS_PRESETS, FOCUS_RATINGS, SESSION_TYPES, SESSION_TYPE_MAP } from '../lib/constants.js';
import {
  clockFromSeconds,
  excerpt,
  formatDate,
  formatMinutes,
  formatMinutesLong,
  pluralize,
  todayISO,
} from '../lib/format.js';
import { useStudy } from '../context/StudyContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { ConfirmDialog } from '../components/ConfirmDialog.jsx';
import { Field, fieldAria } from '../components/Field.jsx';
import { EmptyState, ErrorBlock, FormAlert, LoadingBlock } from '../components/States.jsx';

const STORAGE_KEY = 'kindling.focus.timer.v1';
const RING_RADIUS = 142;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const MIN_MINUTES = 1;
const MAX_MINUTES = 600;

/** A fresh logger form for today (keeps a subject if one was already chosen). */
function freshLogForm(subject = '') {
  return {
    subject: subject ? String(subject) : '',
    duration_minutes: '',
    studied_on: todayISO(),
    focus_rating: 4,
    session_type: 'practice',
    notes: '',
  };
}

/** Restore the timer from localStorage so a running block survives a refresh. */
function loadRoomState() {
  const fallback = {
    selectedMinutes: 25,
    remaining: 25 * 60,
    running: false,
    endsAt: null,
    timerSubject: '',
    timerType: 'practice',
    isCustom: false,
  };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const saved = JSON.parse(raw);
    const selectedMinutes =
      Number.isInteger(saved.selectedMinutes) && saved.selectedMinutes >= MIN_MINUTES && saved.selectedMinutes <= MAX_MINUTES
        ? saved.selectedMinutes
        : 25;
    const totalSeconds = selectedMinutes * 60;
    const running = Boolean(saved.running && Number(saved.endsAt));
    const remaining = running
      ? Math.max(0, Math.min(totalSeconds, Math.round((Number(saved.endsAt) - Date.now()) / 1000)))
      : Math.max(0, Math.min(totalSeconds, Math.round(Number(saved.remaining) || 0)));
    return {
      selectedMinutes,
      remaining: running ? remaining : remaining || totalSeconds,
      running,
      endsAt: running ? Number(saved.endsAt) : null,
      timerSubject: typeof saved.timerSubject === 'string' ? saved.timerSubject : '',
      timerType: SESSION_TYPE_MAP[saved.timerType] ? saved.timerType : 'practice',
      isCustom: Boolean(saved.isCustom),
    };
  } catch {
    return fallback;
  }
}

export default function FocusPage() {
  const { snapshot, refresh } = useStudy();
  const { push } = useToast();
  const [searchParams] = useSearchParams();

  const subjects = useMemo(() => snapshot?.subjects ?? [], [snapshot]);
  const subjectParam = searchParams.get('subject');
  const logRequested = searchParams.get('log');

  const [room, setRoom] = useState(loadRoomState);
  const [customValue, setCustomValue] = useState('');
  const [timerDone, setTimerDone] = useState(null);
  const finishedEndsAtRef = useRef(null);
  const logRef = useRef(null);
  const durationRef = useRef(null);

  const [logForm, setLogForm] = useState(() => freshLogForm());
  const [logErrors, setLogErrors] = useState({});
  const [logError, setLogError] = useState('');
  const [logSaving, setLogSaving] = useState(false);

  const [sessions, setSessions] = useState([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionsError, setSessionsError] = useState('');
  const [sessionToDelete, setSessionToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const totalSeconds = room.selectedMinutes * 60;
  const elapsedFraction = totalSeconds > 0 ? 1 - room.remaining / totalSeconds : 0;
  const ringOffset = RING_CIRCUMFERENCE * Math.max(0, Math.min(1, elapsedFraction));
  const timerSubject = subjects.find((subject) => String(subject.id) === String(room.timerSubject));
  const timerSubjectName = timerSubject?.name || '';
  const isPausedMidway = !room.running && room.remaining > 0 && room.remaining < totalSeconds;

  /* --- Persist the timer so a refresh never loses a block ------------------------------- */
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(room));
    } catch {
      /* Storage can be unavailable; the timer still works for this visit. */
    }
  }, [room]);

  /* --- Keep the tab title useful while a block is running ------------------------------- */
  useEffect(() => {
    if (!room.running) return undefined;
    document.title = `${clockFromSeconds(room.remaining)} - Focus - Kindling`;
    return () => {
      document.title = 'Kindling - Study Tracker';
    };
  }, [room.running, room.remaining]);

  /* --- Tick every 250ms from the absolute end time (drift-free) ------------------------- */
  useEffect(() => {
    if (!room.running || !room.endsAt) return undefined;
    const tick = () => {
      const next = Math.max(0, Math.round((room.endsAt - Date.now()) / 1000));
      setRoom((current) => (current.running ? { ...current, remaining: next } : current));
    };
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [room.running, room.endsAt]);

  /* --- When the countdown reaches zero: stop, prefill the logger, celebrate ------------- */
  useEffect(() => {
    if (!room.running || room.remaining > 0) return;
    if (finishedEndsAtRef.current === room.endsAt) return;
    finishedEndsAtRef.current = room.endsAt;

    const minutes = room.selectedMinutes;
    const subjectId = room.timerSubject || (subjects[0] ? String(subjects[0].id) : '');
    const subjectName = subjects.find((subject) => String(subject.id) === subjectId)?.name || 'your session';

    setRoom((current) => ({ ...current, running: false, endsAt: null, remaining: minutes * 60 }));
    setLogForm((current) => ({
      ...current,
      subject: subjectId ? String(subjectId) : current.subject,
      duration_minutes: String(minutes),
      studied_on: todayISO(),
      session_type: room.timerType,
    }));
    setLogErrors({});
    setLogError('');
    setTimerDone({ minutes, subjectName });
    push(`${formatMinutesLong(minutes)} block finished on ${subjectName}. Confirm the details and log it.`, 'success');
    window.setTimeout(() => logRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
  }, [room, subjects, push]);

  /* --- Keep timer + logger subjects valid when subjects load or change ------------------ */
  useEffect(() => {
    if (!subjects.length) return;
    const hasTimerSubject = subjects.some((subject) => String(subject.id) === String(room.timerSubject));
    if (!hasTimerSubject) {
      const preferred = subjects.find((subject) => String(subject.id) === String(subjectParam)) || subjects[0];
      setRoom((current) => ({ ...current, timerSubject: String(preferred.id) }));
    }
  }, [subjects, room.timerSubject, subjectParam]);

  useEffect(() => {
    if (!subjects.length) return;
    setLogForm((current) => {
      const wanted = current.subject || (subjectParam && subjects.some((s) => String(s.id) === String(subjectParam)) ? String(subjectParam) : '');
      const valid = wanted && subjects.some((subject) => String(subject.id) === String(wanted));
      if (valid && current.subject) return current;
      const fallbackSubject = valid ? wanted : String(subjects[0].id);
      return { ...current, subject: fallbackSubject };
    });
  }, [subjects, subjectParam]);

  /* --- Honour ?log=1 (scroll + focus the logger) and ?subject=<id> ----------------------- */
  useEffect(() => {
    if (subjectParam && subjects.some((subject) => String(subject.id) === String(subjectParam))) {
      setLogForm((current) => ({ ...current, subject: String(subjectParam) }));
    }
    if (logRequested) {
      const timer = window.setTimeout(() => {
        logRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        durationRef.current?.focus({ preventScroll: true });
      }, 140);
      return () => window.clearTimeout(timer);
    }
    return undefined;
    // Only react to query-string changes, not to every subject refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logRequested, subjectParam]);

  /* --- Session history ------------------------------------------------------------------ */
  const loadSessions = useCallback(async () => {
    setSessionsError('');
    try {
      const data = await sessionApi.list();
      setSessions(Array.isArray(data) ? data : []);
    } catch (err) {
      setSessionsError(err.message || 'Could not load your study sessions.');
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  /* --- Timer controls ------------------------------------------------------------------- */
  function choosePreset(minutes, isCustom = false) {
    if (room.running) return;
    setRoom((current) => ({
      ...current,
      selectedMinutes: minutes,
      remaining: minutes * 60,
      isCustom,
      endsAt: null,
    }));
    setTimerDone(null);
    setCustomValue(isCustom ? String(minutes) : '');
  }

  function applyCustom() {
    const value = Number(customValue);
    if (!Number.isInteger(value) || value < MIN_MINUTES || value > MAX_MINUTES) {
      push(`Enter a whole number of minutes between ${MIN_MINUTES} and ${MAX_MINUTES}.`, 'error');
      return;
    }
    choosePreset(value, true);
  }

  function startTimer() {
    if (!subjects.length) {
      push('Add a subject first so your focus time has a home.', 'error');
      return;
    }
    const subjectId = room.timerSubject || String(subjects[0].id);
    const baseSeconds = room.remaining > 0 ? room.remaining : room.selectedMinutes * 60;
    setTimerDone(null);
    setRoom((current) => ({
      ...current,
      timerSubject: subjectId,
      running: true,
      endsAt: Date.now() + baseSeconds * 1000,
      remaining: baseSeconds,
    }));
  }

  function pauseTimer() {
    setRoom((current) => {
      if (!current.running || !current.endsAt) return current;
      const left = Math.max(0, Math.round((current.endsAt - Date.now()) / 1000));
      return { ...current, running: false, endsAt: null, remaining: left };
    });
  }

  function resetTimer() {
    finishedEndsAtRef.current = null; // a reset must not be mistaken for a finished block
    setRoom((current) => ({
      ...current,
      running: false,
      endsAt: null,
      remaining: current.selectedMinutes * 60,
    }));
    setTimerDone(null);
  }

  /* --- Manual logging ------------------------------------------------------------------- */
  function updateLog(key, value) {
    setLogForm((current) => ({ ...current, [key]: value }));
    if (logErrors[key]) setLogErrors((current) => ({ ...current, [key]: undefined }));
  }

  async function handleLogSubmit(event) {
    event.preventDefault();
    setLogError('');

    const nextErrors = {};
    const subjectId = Number(logForm.subject);
    const minutes = Number(logForm.duration_minutes);
    if (!subjectId) nextErrors.subject = 'Choose a subject for this session.';
    if (!logForm.duration_minutes) nextErrors.duration_minutes = 'How long did you focus?';
    else if (!Number.isFinite(minutes) || minutes < 1 || minutes > 600) {
      nextErrors.duration_minutes = 'Enter between 1 and 600 minutes.';
    }
    if (!logForm.studied_on) nextErrors.studied_on = 'Pick the day you studied.';
    else if (logForm.studied_on > todayISO()) nextErrors.studied_on = 'You cannot log study time for a future date.';

    if (Object.keys(nextErrors).length) {
      setLogErrors(nextErrors);
      return;
    }

    setLogSaving(true);
    try {
      const subjectName = subjects.find((subject) => subject.id === subjectId)?.name || 'your subject';
      await sessionApi.create({
        subject: subjectId,
        duration_minutes: Math.round(minutes),
        studied_on: logForm.studied_on,
        focus_rating: Number(logForm.focus_rating),
        session_type: logForm.session_type,
        notes: logForm.notes.trim(),
      });
      push(`${formatMinutesLong(Math.round(minutes))} of ${subjectName} logged.`, 'success');
      setLogForm((current) => freshLogForm(current.subject));
      setLogErrors({});
      setTimerDone(null);
      finishedEndsAtRef.current = null;
      await Promise.all([loadSessions(), refresh()]);
    } catch (err) {
      if (err instanceof ApiError) {
        const mapped = {};
        Object.entries(err.fields || {}).forEach(([key, message]) => {
          if (['subject', 'duration_minutes', 'studied_on', 'focus_rating', 'session_type', 'notes'].includes(key)) {
            mapped[key] = message;
          }
        });
        setLogErrors(mapped);
        setLogError(Object.keys(mapped).length ? '' : err.message || 'Could not log that session.');
      } else {
        setLogError('Could not log that session. Please try again.');
      }
    } finally {
      setLogSaving(false);
    }
  }

  async function confirmDeleteSession() {
    if (!sessionToDelete || deleting) return;
    setDeleting(true);
    try {
      await sessionApi.remove(sessionToDelete.id);
      push('Session removed. Your analytics have been updated.', 'success');
      setSessionToDelete(null);
      await Promise.all([loadSessions(), refresh()]);
    } catch (err) {
      push(err.message || 'Could not remove that session.', 'error');
    } finally {
      setDeleting(false);
    }
  }

  /* --- Render --------------------------------------------------------------------------- */
  const visibleSessions = sessions.slice(0, 20);
  const ratingLabel = FOCUS_RATINGS.find((item) => item.value === Number(logForm.focus_rating))?.label || 'Steady';
  const scheduledTotal = snapshot?.user?.daily_goal_minutes ?? 90;

  return (
    <div className="page-wrap focus-page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Focus room</p>
          <h1>One block at a time.</h1>
          <p className="page-sub">
            Run the timer, then confirm the details. Every logged minute feeds your streak, weekly rhythm and XP.
            {snapshot
              ? ` Today: ${formatMinutes(snapshot.today_minutes)} of ${scheduledTotal} min · This week: ${formatMinutes(snapshot.week_minutes)}.`
              : ''}
          </p>
        </div>
      </header>

      <div className="focus-layout">
        {/* --- Timer room ------------------------------------------------------------------ */}
        <section className={`focus-room ${room.running ? 'is-running' : ''}`} aria-labelledby="focus-room-title">
          <div className="focus-room-glow" aria-hidden="true" />
          <header className="focus-room-head">
            <div>
              <p className="eyebrow eyebrow-on-dusk">Focus timer</p>
              <h2 id="focus-room-title">
                {room.running
                  ? `Focusing on ${timerSubjectName || 'your study'}`
                  : isPausedMidway
                    ? 'Paused - the fire is still warm'
                    : 'Light a focus block'}
              </h2>
            </div>
            <span className="chip chip-on-dusk">
              <Flame size={13} aria-hidden="true" fill="currentColor" />
              {pluralize(snapshot?.streak_days ?? 0, 'day')} streak
            </span>
          </header>

          <div className="timer-stage">
            <div
              className="timer-ring"
              role="timer"
              aria-label={`${clockFromSeconds(room.remaining)} remaining of a ${room.selectedMinutes} minute block`}
            >
              <svg viewBox="0 0 320 320" aria-hidden="true">
                <circle cx="160" cy="160" r={RING_RADIUS} className="timer-track" />
                <circle
                  cx="160"
                  cy="160"
                  r={RING_RADIUS}
                  className="timer-value"
                  strokeDasharray={RING_CIRCUMFERENCE}
                  strokeDashoffset={ringOffset}
                  transform="rotate(-90 160 160)"
                />
              </svg>
              <div className="timer-center" aria-hidden="true">
                <span className="timer-time">{clockFromSeconds(room.remaining)}</span>
                <span className="timer-caption">
                  {room.running
                    ? timerSubjectName
                      ? `on ${timerSubjectName}`
                      : 'stay with it'
                    : isPausedMidway
                      ? `${room.selectedMinutes}-minute block · paused`
                      : `${room.selectedMinutes}-minute block`}
                </span>
              </div>
            </div>
          </div>

          <div className="timer-controls">
            {room.running ? (
              <button type="button" className="btn btn-on-dusk btn-lg timer-primary" onClick={pauseTimer}>
                <Pause size={18} aria-hidden="true" /> Pause
              </button>
            ) : (
              <button type="button" className="btn btn-primary btn-lg timer-primary" onClick={startTimer}>
                <Play size={18} aria-hidden="true" /> {isPausedMidway ? 'Resume focus' : 'Start focus'}
              </button>
            )}
            <button
              type="button"
              className="btn btn-on-dusk-ghost btn-lg"
              onClick={resetTimer}
              disabled={room.running || (!isPausedMidway && room.remaining === totalSeconds)}
            >
              <RotateCcw size={17} aria-hidden="true" /> Reset
            </button>
          </div>

          <div className="focus-options">
            <div className="focus-option-group">
              <span className="focus-option-label" id="duration-label">
                Block length
              </span>
              <div className="chip-row" role="group" aria-labelledby="duration-label">
                {FOCUS_PRESETS.map((minutes) => {
                  const selected = !room.isCustom && room.selectedMinutes === minutes;
                  return (
                    <button
                      key={minutes}
                      type="button"
                      className={`choice-chip ${selected ? 'is-selected' : ''}`}
                      aria-pressed={selected}
                      disabled={room.running}
                      onClick={() => choosePreset(minutes)}
                    >
                      {minutes} min
                    </button>
                  );
                })}
                <span className="custom-minutes">
                  <input
                    className="input input-on-dusk input-sm"
                    type="number"
                    inputMode="numeric"
                    min={MIN_MINUTES}
                    max={MAX_MINUTES}
                    placeholder="Custom"
                    aria-label="Custom block length in minutes"
                    value={customValue}
                    disabled={room.running}
                    onChange={(event) => setCustomValue(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        applyCustom();
                      }
                    }}
                  />
                  <span aria-hidden="true">min</span>
                  <button type="button" className="btn btn-on-dusk btn-sm" onClick={applyCustom} disabled={room.running}>
                    Set
                  </button>
                </span>
              </div>
            </div>

            <div className="focus-option-grid">
              <label className="focus-select">
                <span className="focus-option-label">Subject</span>
                <select
                  className="select select-on-dusk"
                  value={room.timerSubject}
                  disabled={room.running || subjects.length === 0}
                  onChange={(event) => setRoom((current) => ({ ...current, timerSubject: event.target.value }))}
                >
                  {subjects.length === 0 && <option value="">No subjects yet</option>}
                  {subjects.map((subject) => (
                    <option key={subject.id} value={subject.id}>
                      {subject.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="focus-select">
                <span className="focus-option-label">Kind of study</span>
                <select
                  className="select select-on-dusk"
                  value={room.timerType}
                  disabled={room.running}
                  onChange={(event) => setRoom((current) => ({ ...current, timerType: event.target.value }))}
                >
                  {SESSION_TYPES.map((type) => (
                    <option key={type.value} value={type.value}>
                      {type.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {subjects.length === 0 && (
              <p className="focus-warning">
                Add a subject first so sessions know where to go.{' '}
                <Link to="/subjects?new=1" className="text-link text-link-on-dusk">
                  Add a subject <Plus size={13} aria-hidden="true" />
                </Link>
              </p>
            )}
            {room.running && (
              <p className="focus-hint">
                The timer keeps running if you refresh or switch tabs - come back and it will still be counting.
              </p>
            )}
          </div>
        </section>

        {/* --- Logger ---------------------------------------------------------------------- */}
        <section className="card log-card" ref={logRef} aria-labelledby="log-title">
          <header className="card-head">
            <div>
              <p className="eyebrow">Session log</p>
              <h2 className="card-title" id="log-title">
                {timerDone ? 'Log this finished block' : 'Log a session'}
              </h2>
            </div>
            <span className="soft-pill">
              <Clock size={13} aria-hidden="true" /> {formatDate(todayISO())}
            </span>
          </header>

          {timerDone && (
            <div className="log-banner" role="status">
              <span className="log-banner-icon" aria-hidden="true">
                <Flame size={17} fill="currentColor" />
              </span>
              <p>
                <strong>
                  {formatMinutesLong(timerDone.minutes)} on {timerDone.subjectName} complete.
                </strong>{' '}
                Check the details below and confirm to log the session.
              </p>
            </div>
          )}

          <form className="form-stack" onSubmit={handleLogSubmit} noValidate>
            <FormAlert>{logError}</FormAlert>

            <Field label="Subject" htmlFor="log-subject" error={logErrors.subject}>
              <select
                {...fieldAria('log-subject', logErrors.subject)}
                className="select"
                value={logForm.subject}
                disabled={subjects.length === 0}
                onChange={(event) => updateLog('subject', event.target.value)}
              >
                {subjects.length === 0 && <option value="">Add a subject first</option>}
                {subjects.map((subject) => (
                  <option key={subject.id} value={subject.id}>
                    {subject.name}
                  </option>
                ))}
              </select>
            </Field>

            <div className="form-row-2">
              <Field label="Minutes" htmlFor="log-duration" error={logErrors.duration_minutes}>
                <input
                  {...fieldAria('log-duration', logErrors.duration_minutes)}
                  ref={durationRef}
                  className="input"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={600}
                  step={1}
                  placeholder="e.g. 40"
                  value={logForm.duration_minutes}
                  onChange={(event) => updateLog('duration_minutes', event.target.value)}
                />
              </Field>
              <Field label="Studied on" htmlFor="log-date" error={logErrors.studied_on}>
                <input
                  {...fieldAria('log-date', logErrors.studied_on)}
                  className="input"
                  type="date"
                  max={todayISO()}
                  value={logForm.studied_on}
                  onChange={(event) => updateLog('studied_on', event.target.value)}
                />
              </Field>
            </div>

            <Field label="Kind of study" htmlFor="log-type" error={logErrors.session_type}>
              <select
                {...fieldAria('log-type', logErrors.session_type)}
                className="select"
                value={logForm.session_type}
                onChange={(event) => updateLog('session_type', event.target.value)}
              >
                {SESSION_TYPES.map((type) => (
                  <option key={type.value} value={type.value}>
                    {type.label}
                  </option>
                ))}
              </select>
            </Field>

            <div className="field">
              <span className="field-label" id="focus-rating-label">
                How focused were you? <span className="field-optional">{ratingLabel}</span>
              </span>
              <div className="rating-row" role="radiogroup" aria-labelledby="focus-rating-label">
                {FOCUS_RATINGS.map((rating) => {
                  const selected = Number(logForm.focus_rating) === rating.value;
                  return (
                    <button
                      key={rating.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      aria-label={`${rating.value} of 5 - ${rating.label}`}
                      title={rating.label}
                      className={`rating-dot ${selected ? 'is-selected' : ''}`}
                      onClick={() => updateLog('focus_rating', rating.value)}
                    >
                      <Flame size={15} aria-hidden="true" fill={selected ? 'currentColor' : 'none'} />
                      <span>{rating.value}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <Field label="Session notes" htmlFor="log-notes" optional error={logErrors.notes}>
              <textarea
                {...fieldAria('log-notes', logErrors.notes)}
                className="textarea"
                rows={3}
                maxLength={600}
                placeholder="What did you cover? Any win or snag worth remembering?"
                value={logForm.notes}
                onChange={(event) => updateLog('notes', event.target.value)}
              />
            </Field>

            <button type="submit" className="btn btn-primary btn-block btn-lg" disabled={logSaving || subjects.length === 0}>
              {logSaving ? <Loader2 size={18} className="spin" aria-hidden="true" /> : <Check size={18} aria-hidden="true" />}
              {logSaving ? 'Logging...' : timerDone ? 'Confirm & log this block' : 'Log session'}
            </button>
          </form>
        </section>
      </div>

      {/* --- Session history ----------------------------------------------------------------- */}
      <section className="card sessions-card" aria-labelledby="history-title">
        <header className="card-head">
          <div>
            <p className="eyebrow">Your focus log</p>
            <h2 className="card-title" id="history-title">
              Recent sessions
            </h2>
          </div>
          {sessions.length > 0 && (
            <span className="soft-pill">
              {pluralize(sessions.length, 'session')}
              {sessions.length > visibleSessions.length ? ` · showing latest ${visibleSessions.length}` : ''}
            </span>
          )}
        </header>

        {sessionsLoading ? (
          <LoadingBlock label="Loading sessions" rows={3} />
        ) : sessionsError ? (
          <ErrorBlock message={sessionsError} onRetry={loadSessions} />
        ) : sessions.length === 0 ? (
          <EmptyState
            icon={BookOpen}
            title="No sessions yet"
            tone="ember"
            action={
              <button type="button" className="btn btn-primary btn-sm" onClick={() => durationRef.current?.focus()}>
                <Plus size={15} aria-hidden="true" /> Log your first session
              </button>
            }
          >
            <p>Finish a timer block or log one manually to see it here and on your dashboard.</p>
          </EmptyState>
        ) : (
          <ul className="session-history">
            {visibleSessions.map((session) => {
              const typeMeta = SESSION_TYPE_MAP[session.session_type] || SESSION_TYPE_MAP.reading;
              const TypeIcon = typeMeta.icon;
              return (
                <li key={session.id} className="session-row">
                  <div className="session-date" aria-hidden="true">
                    <span className="session-date-day">{formatDate(session.studied_on, { day: '2-digit' })}</span>
                    <span className="session-date-month">{formatDate(session.studied_on, { month: 'short' })}</span>
                  </div>
                  <div className="session-main">
                    <div className="session-title-row">
                      <span className="session-subject">
                        <i className="color-dot" style={{ background: session.subject_color }} aria-hidden="true" />
                        {session.subject_name}
                      </span>
                      <span className="session-type">
                        <TypeIcon size={13} aria-hidden="true" /> {typeMeta.label}
                      </span>
                    </div>
                    {session.notes ? (
                      <p className="session-notes">{excerpt(session.notes, 140)}</p>
                    ) : (
                      <p className="session-notes session-notes-empty">No notes for this block.</p>
                    )}
                  </div>
                  <div className="session-side">
                    <div className="session-focus" aria-label={`Focus rating ${session.focus_rating} of 5`}>
                      {[1, 2, 3, 4, 5].map((step) => (
                        <Flame
                          key={step}
                          size={13}
                          aria-hidden="true"
                          className={step <= session.focus_rating ? 'is-lit' : 'is-dim'}
                          fill={step <= session.focus_rating ? 'currentColor' : 'none'}
                        />
                      ))}
                    </div>
                    <span className="session-minutes">{formatMinutes(session.duration_minutes)}</span>
                  </div>
                  <button
                    type="button"
                    className="icon-btn icon-btn-quiet"
                    onClick={() => setSessionToDelete(session)}
                    aria-label={`Delete ${session.duration_minutes} minute ${session.subject_name} session from ${formatDate(session.studied_on)}`}
                    title="Delete session"
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {sessionToDelete && (
        <ConfirmDialog
          title="Delete this session?"
          message={
            <>
              <strong>
                {formatMinutes(sessionToDelete.duration_minutes)} of {sessionToDelete.subject_name}
              </strong>{' '}
              on {formatDate(sessionToDelete.studied_on)} will be removed from your history, streak and analytics.
              This can’t be undone.
            </>
          }
          confirmLabel="Delete session"
          busy={deleting}
          onConfirm={confirmDeleteSession}
          onClose={() => setSessionToDelete(null)}
        />
      )}
    </div>
  );
}
