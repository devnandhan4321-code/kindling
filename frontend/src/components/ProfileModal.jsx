import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Modal } from './Modal.jsx';
import { Field, fieldAria } from './Field.jsx';
import { FormAlert } from './States.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useStudy } from '../context/StudyContext.jsx';
import { ApiError } from '../lib/api.js';
import { DAILY_GOAL_RANGE } from '../lib/constants.js';
import { formatMinutesLong } from '../lib/format.js';

export function ProfileModal({ onClose }) {
  const { user, updateProfile } = useAuth();
  const { refresh } = useStudy();
  const { push } = useToast();

  const [form, setForm] = useState({
    display_name: user?.display_name || '',
    email: user?.email || '',
    daily_goal_minutes: user?.daily_goal_minutes || 90,
  });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  function update(key, value) {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError('');
    const goal = Number(form.daily_goal_minutes);
    if (!Number.isInteger(goal) || goal < DAILY_GOAL_RANGE.min || goal > DAILY_GOAL_RANGE.max) {
      setErrors({ daily_goal_minutes: `Choose between ${DAILY_GOAL_RANGE.min} and ${DAILY_GOAL_RANGE.max} minutes.` });
      return;
    }
    setSaving(true);
    setErrors({});
    try {
      await updateProfile({
        display_name: form.display_name.trim(),
        email: form.email.trim(),
        daily_goal_minutes: goal,
      });
      await refresh();
      push('Profile updated.', 'success');
      onClose();
    } catch (error) {
      if (error instanceof ApiError) {
        setErrors(error.fields || {});
        setFormError(error.fields && Object.keys(error.fields).length ? '' : error.message);
      } else {
        setFormError('Could not save your profile. Please try again.');
      }
    } finally {
      setSaving(false);
    }
  }

  const goalValue = Number(form.daily_goal_minutes) || DAILY_GOAL_RANGE.min;

  return (
    <Modal
      title="Profile & daily goal"
      eyebrow="Your settings"
      description="Your daily goal shapes today’s ring, streak days and the nudges your coach writes."
      onClose={saving ? () => {} : onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" form="profile-form" className="btn btn-primary" disabled={saving}>
            {saving && <Loader2 size={16} className="spin" aria-hidden="true" />}
            {saving ? 'Saving...' : 'Save changes'}
          </button>
        </>
      }
    >
      <form id="profile-form" className="form-stack" onSubmit={handleSubmit} noValidate>
        <FormAlert>{formError}</FormAlert>

        <div className="field">
          <span className="field-label">Username</span>
          <p className="field-static">@{user?.username}</p>
        </div>

        <Field label="Display name" htmlFor="profile-display-name" error={errors.display_name}>
          <input
            {...fieldAria('profile-display-name', errors.display_name)}
            className="input"
            type="text"
            maxLength={80}
            autoComplete="name"
            placeholder="What should we call you?"
            value={form.display_name}
            onChange={(event) => update('display_name', event.target.value)}
          />
        </Field>

        <Field label="Email" htmlFor="profile-email" error={errors.email}>
          <input
            {...fieldAria('profile-email', errors.email)}
            className="input"
            type="email"
            autoComplete="email"
            value={form.email}
            onChange={(event) => update('email', event.target.value)}
          />
        </Field>

        <Field
          label="Daily focus goal"
          htmlFor="profile-goal-number"
          error={errors.daily_goal_minutes}
          hint={`Currently ${formatMinutesLong(goalValue)} a day. You can change this whenever your term gets busier.`}
        >
          <div className="goal-control">
            <input
              className="goal-range"
              type="range"
              min={DAILY_GOAL_RANGE.min}
              max={DAILY_GOAL_RANGE.max}
              step={5}
              value={Math.min(DAILY_GOAL_RANGE.max, Math.max(DAILY_GOAL_RANGE.min, goalValue))}
              aria-label="Daily focus goal slider in minutes"
              onChange={(event) => update('daily_goal_minutes', Number(event.target.value))}
            />
            <div className="goal-number">
              <input
                {...fieldAria('profile-goal-number', errors.daily_goal_minutes)}
                className="input input-inline"
                type="number"
                inputMode="numeric"
                min={DAILY_GOAL_RANGE.min}
                max={DAILY_GOAL_RANGE.max}
                value={form.daily_goal_minutes}
                onChange={(event) => update('daily_goal_minutes', event.target.value === '' ? '' : Number(event.target.value))}
              />
              <span>min / day</span>
            </div>
          </div>
        </Field>
      </form>
    </Modal>
  );
}

export default ProfileModal;
