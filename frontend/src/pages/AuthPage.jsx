import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Eye,
  EyeOff,
  Flame,
  KeyRound,
  Library,
  Loader2,
  Lock,
  Mail,
  Sparkles,
  Target,
  User,
} from 'lucide-react';
import { Logo } from '../components/Logo.jsx';
import { Field, fieldAria } from '../components/Field.jsx';
import { FormAlert } from '../components/States.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { ApiError } from '../lib/api.js';
import { DAILY_GOAL_OPTIONS } from '../lib/constants.js';

/** Seeded by `python manage.py seed_demo`; local demo data only. */
const DEMO_CREDENTIALS = { identifier: 'demo', password: 'KindleDemo2026!' };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function StoryPanel() {
  return (
    <section className="auth-story" aria-label="About Kindling">
      <div className="auth-story-glow" aria-hidden="true" />
      <div className="auth-story-top">
        <Logo variant="light" />
      </div>

      <div className="auth-story-body">
        <p className="eyebrow eyebrow-on-dusk">Study tracker</p>
        <h1 className="auth-headline">
          Your study week,
          <br />
          <em>in one place.</em>
        </h1>
        <p className="auth-story-copy">
          Kindling brings focus sessions, tasks, notes and past papers into one view of your week, then
          suggests a small next step.
        </p>

        <ul className="auth-points">
          <li>
            <span className="auth-point-icon" aria-hidden="true">
              <Flame size={16} />
            </span>
            <div>
              <strong>Built from real sessions</strong>
              <span>Timers, streaks and weekly targets that add up from what you actually did.</span>
            </div>
          </li>
          <li>
            <span className="auth-point-icon" aria-hidden="true">
              <Library size={16} />
            </span>
            <div>
              <strong>One shelf for revision</strong>
              <span>Notes and past question papers with tags, downloads and instant search.</span>
            </div>
          </li>
          <li>
            <span className="auth-point-icon" aria-hidden="true">
              <Sparkles size={16} />
            </span>
            <div>
              <strong>A study coach that uses your data</strong>
              <span>Suggestions and chat based on your sessions, deadlines and notes.</span>
            </div>
          </li>
        </ul>
      </div>

      <figure className="auth-demo" aria-label="Example of a daily summary">
        <div className="auth-demo-ring" aria-hidden="true">
          <svg viewBox="0 0 120 120">
            <circle cx="60" cy="60" r="50" className="ring-track" />
            <circle
              cx="60"
              cy="60"
              r="50"
              className="ring-value ring-value-ember"
              strokeDasharray="314.16"
              strokeDashoffset="0"
              transform="rotate(-90 60 60)"
            />
          </svg>
          <div className="auth-demo-ring-text">
            <strong>110</strong>
            <span>of 90 min</span>
          </div>
        </div>
        <figcaption className="auth-demo-copy">
          <p className="eyebrow eyebrow-on-dusk">Today</p>
          <p className="auth-demo-title">Goal met before dinner.</p>
          <div className="auth-demo-chips">
            <span className="chip chip-on-dusk">
              <Flame size={13} aria-hidden="true" /> 5-day streak
            </span>
            <span className="chip chip-on-dusk">Level 6 · Lighthouse</span>
          </div>
        </figcaption>
      </figure>

      <p className="auth-story-foot">Private by default. The coach works with or without an AI key.</p>
    </section>
  );
}

export default function AuthPage({ mode = 'login' }) {
  const isLogin = mode === 'login';
  const { login, register } = useAuth();
  const { push } = useToast();

  const [form, setForm] = useState({
    identifier: '',
    displayName: '',
    username: '',
    email: '',
    password: '',
    passwordConfirm: '',
    dailyGoal: 90,
  });
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);

  const busy = submitting || demoLoading;

  function update(key, value) {
    setForm((current) => ({ ...current, [key]: value }));
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  }

  function validate() {
    const next = {};
    if (isLogin) {
      if (!form.identifier.trim()) next.identifier = 'Enter your username or email.';
      if (!form.password) next.password = 'Enter your password.';
    } else {
      if (!form.username.trim()) next.username = 'Choose a username.';
      else if (form.username.trim().length < 3) next.username = 'Username must be at least 3 characters long.';
      if (!form.email.trim()) next.email = 'Enter your email address.';
      else if (!EMAIL_PATTERN.test(form.email.trim())) next.email = 'That email address doesn’t look right.';
      if (!form.password) next.password = 'Choose a password.';
      else if (form.password.length < 8) next.password = 'Use at least 8 characters so your account stays secure.';
      if (form.password !== form.passwordConfirm) next.passwordConfirm = 'Passwords do not match.';
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  function applyServerErrors(error) {
    if (!(error instanceof ApiError)) {
      setFormError('Something went wrong. Please try again.');
      return;
    }
    const fields = error.fields || {};
    const mapped = {};
    if (fields.username) mapped.username = fields.username;
    if (fields.email) mapped.email = fields.email;
    if (fields.display_name) mapped.displayName = fields.display_name;
    if (fields.password) mapped.password = fields.password;
    if (fields.password_confirm) mapped.passwordConfirm = fields.password_confirm;
    if (fields.daily_goal_minutes) mapped.dailyGoal = fields.daily_goal_minutes;
    if (fields.username && isLogin) mapped.identifier = fields.username;
    if (fields.non_field_errors) setFormError(fields.non_field_errors);
    setErrors((current) => ({ ...current, ...mapped }));

    const hasMapped = Object.keys(mapped).length > 0;
    if (!hasMapped) {
      if (error.status === 401) {
        setFormError('We couldn’t sign you in with those details. Check your username or email and password.');
      } else {
        setFormError(error.message || 'Something went wrong. Please try again.');
      }
    } else {
      setFormError('');
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError('');
    if (!validate()) return;
    setSubmitting(true);
    try {
      if (isLogin) {
        const user = await login({ identifier: form.identifier.trim(), password: form.password });
        push(`Welcome back, ${user.display_name?.trim() || user.username}.`, 'success');
      } else {
        const user = await register({
          username: form.username.trim(),
          email: form.email.trim(),
          display_name: form.displayName.trim(),
          password: form.password,
          password_confirm: form.passwordConfirm,
          daily_goal_minutes: Number(form.dailyGoal) || 90,
        });
        push(`Welcome to Kindling, ${user.display_name?.trim() || user.username}.`, 'success');
      }
    } catch (error) {
      applyServerErrors(error);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDemoLogin() {
    setFormError('');
    setErrors({});
    setDemoLoading(true);
    try {
      const user = await login(DEMO_CREDENTIALS);
      push(`Signed in as the demo learner, ${user.display_name || user.username}.`, 'success');
    } catch (error) {
      setFormError(
        error instanceof ApiError && error.status === 401
          ? 'The demo account hasn’t been seeded on this server yet. Run “python manage.py seed_demo” on the backend, or create your own account.'
          : error.message || 'Could not reach the demo account. Please try again.',
      );
    } finally {
      setDemoLoading(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-shell">
        <StoryPanel />

        <section className="auth-panel">
          <div className="auth-panel-inner">
            <div className="auth-mobile-brand">
              <Logo variant="dark" />
            </div>

            <header className="auth-head">
              <p className="eyebrow">{isLogin ? 'Welcome back' : 'New here'}</p>
              <h2 className="auth-title">{isLogin ? 'Welcome back.' : 'Create your account.'}</h2>
              <p className="auth-sub">
                {isLogin
                  ? 'Pick up your streak, sessions and library where you left off.'
                  : 'Keep your sessions, deadlines, notes and past papers in one place.'}
              </p>
            </header>

            <form className="auth-form" onSubmit={handleSubmit} noValidate>
              <FormAlert>{formError}</FormAlert>

              {isLogin ? (
                <>
                  <Field label="Username or email" htmlFor="auth-identifier" error={errors.identifier}>
                    <div className="input-affix">
                      <User size={16} className="input-icon" aria-hidden="true" />
                      <input
                        {...fieldAria('auth-identifier', errors.identifier)}
                        className="input input-with-icon"
                        type="text"
                        name="username"
                        autoComplete="username"
                        autoCapitalize="none"
                        spellCheck="false"
                        placeholder="maya or maya@example.com"
                        value={form.identifier}
                        onChange={(event) => update('identifier', event.target.value)}
                      />
                    </div>
                  </Field>

                  <Field label="Password" htmlFor="auth-password" error={errors.password}>
                    <div className="input-affix">
                      <Lock size={16} className="input-icon" aria-hidden="true" />
                      <input
                        {...fieldAria('auth-password', errors.password)}
                        className="input input-with-icon input-with-action"
                        type={showPassword ? 'text' : 'password'}
                        name="password"
                        autoComplete="current-password"
                        placeholder="Your password"
                        value={form.password}
                        onChange={(event) => update('password', event.target.value)}
                      />
                      <button
                        type="button"
                        className="input-action"
                        onClick={() => setShowPassword((visible) => !visible)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        aria-pressed={showPassword}
                      >
                        {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                      </button>
                    </div>
                  </Field>

                  <button type="submit" className="btn btn-primary btn-block btn-lg" disabled={busy}>
                    {submitting ? (
                      <Loader2 size={18} className="spin" aria-hidden="true" />
                    ) : (
                      <Flame size={18} aria-hidden="true" />
                    )}
                    {submitting ? 'Signing in...' : 'Sign in'}
                  </button>

                  <div className="auth-divider" role="separator">
                    <span>or explore first</span>
                  </div>

                  <button
                    type="button"
                    className="btn btn-demo btn-block"
                    onClick={handleDemoLogin}
                    disabled={busy}
                  >
                    {demoLoading ? (
                      <Loader2 size={17} className="spin" aria-hidden="true" />
                    ) : (
                      <Sparkles size={17} aria-hidden="true" />
                    )}
                    {demoLoading ? 'Signing in...' : 'Try the demo account'}
                  </button>
                  <p className="auth-fineprint">
                    Uses a seeded demo learner with six weeks of sessions, tasks, notes and papers.
                  </p>
                </>
              ) : (
                <>
                  <div className="form-row-2">
                    <Field label="Display name" htmlFor="auth-display-name" optional error={errors.displayName}>
                      <input
                        {...fieldAria('auth-display-name', errors.displayName)}
                        className="input"
                        type="text"
                        name="name"
                        autoComplete="name"
                        placeholder="Maya"
                        value={form.displayName}
                        onChange={(event) => update('displayName', event.target.value)}
                      />
                    </Field>
                    <Field label="Username" htmlFor="auth-username" error={errors.username}>
                      <input
                        {...fieldAria('auth-username', errors.username)}
                        className="input"
                        type="text"
                        name="username"
                        autoComplete="username"
                        autoCapitalize="none"
                        spellCheck="false"
                        placeholder="maya"
                        value={form.username}
                        onChange={(event) => update('username', event.target.value)}
                      />
                    </Field>
                  </div>

                  <Field label="Email" htmlFor="auth-email" error={errors.email}>
                    <div className="input-affix">
                      <Mail size={16} className="input-icon" aria-hidden="true" />
                      <input
                        {...fieldAria('auth-email', errors.email)}
                        className="input input-with-icon"
                        type="email"
                        name="email"
                        autoComplete="email"
                        placeholder="maya@example.com"
                        value={form.email}
                        onChange={(event) => update('email', event.target.value)}
                      />
                    </div>
                  </Field>

                  <div className="form-row-2">
                    <Field
                      label="Password"
                      htmlFor="auth-new-password"
                      error={errors.password}
                      hint="At least 8 characters."
                    >
                      <div className="input-affix">
                        <KeyRound size={16} className="input-icon" aria-hidden="true" />
                        <input
                          {...fieldAria('auth-new-password', errors.password, 'auth-new-password-hint')}
                          className="input input-with-icon input-with-action"
                          type={showPassword ? 'text' : 'password'}
                          name="new-password"
                          autoComplete="new-password"
                          placeholder="A phrase you’ll remember"
                          value={form.password}
                          onChange={(event) => update('password', event.target.value)}
                        />
                        <button
                          type="button"
                          className="input-action"
                          onClick={() => setShowPassword((visible) => !visible)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          aria-pressed={showPassword}
                        >
                          {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                        </button>
                      </div>
                    </Field>
                    <Field label="Confirm password" htmlFor="auth-confirm" error={errors.passwordConfirm}>
                      <div className="input-affix">
                        <Lock size={16} className="input-icon" aria-hidden="true" />
                        <input
                          {...fieldAria('auth-confirm', errors.passwordConfirm)}
                          className="input input-with-icon"
                          type={showPassword ? 'text' : 'password'}
                          name="confirm-password"
                          autoComplete="new-password"
                          placeholder="Repeat it"
                          value={form.passwordConfirm}
                          onChange={(event) => update('passwordConfirm', event.target.value)}
                        />
                      </div>
                    </Field>
                  </div>

                  <Field
                    label="Daily focus goal"
                    htmlFor="auth-goal"
                    error={errors.dailyGoal}
                    hint="Today’s ring, streak days and nudges all follow this. Change it any time."
                  >
                    <div className="input-affix">
                      <Target size={16} className="input-icon" aria-hidden="true" />
                      <select
                        {...fieldAria('auth-goal', errors.dailyGoal, 'auth-goal-hint')}
                        className="input input-with-icon select"
                        value={form.dailyGoal}
                        onChange={(event) => update('dailyGoal', Number(event.target.value))}
                      >
                        {DAILY_GOAL_OPTIONS.map((minutes) => (
                          <option key={minutes} value={minutes}>
                            {minutes} minutes a day
                          </option>
                        ))}
                      </select>
                    </div>
                  </Field>

                  <button type="submit" className="btn btn-primary btn-block btn-lg" disabled={busy}>
                    {submitting ? (
                      <Loader2 size={18} className="spin" aria-hidden="true" />
                    ) : (
                      <Flame size={18} aria-hidden="true" />
                    )}
                    {submitting ? 'Creating account...' : 'Create account'}
                  </button>
                </>
              )}
            </form>

            <p className="auth-switch">
              {isLogin ? (
                <>
                  New to Kindling? <Link to="/register">Create an account</Link>
                  <ArrowRight size={14} aria-hidden="true" />
                </>
              ) : (
                <>
                  Already have an account? <Link to="/login">Sign in instead</Link>
                  <ArrowRight size={14} aria-hidden="true" />
                </>
              )}
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
