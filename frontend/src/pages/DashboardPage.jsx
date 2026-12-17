import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Archive,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  FileText,
  Flame,
  Library,
  ListTodo,
  Loader2,
  NotebookPen,
  Plus,
  RefreshCw,
  Sparkles,
  Target,
  Timer,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { coachApi, taskApi } from '../lib/api.js';
import {
  NOTE_KINDS,
  REC_CATEGORIES,
  REC_PRIORITY_LABEL,
  SESSION_TYPE_MAP,
} from '../lib/constants.js';
import {
  excerpt,
  formatDate,
  formatLongDate,
  formatMinutes,
  greetingForNow,
  pluralize,
  relativeTime,
} from '../lib/format.js';
import { useStudy } from '../context/StudyContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { EmptyState, ErrorBlock, LoadingBlock } from '../components/States.jsx';

/* -------------------------------------------------------------------------------------------
 * Small presentational building blocks
 * ----------------------------------------------------------------------------------------- */

const BADGE_ICONS = {
  flame: Flame,
  calendar: CalendarDays,
  timer: Timer,
  clock: Clock,
  check: CheckCircle2,
  target: Target,
  library: Library,
  archive: Archive,
};

function GoalRing({ percent, minutes, goal, met }) {
  const radius = 84;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, percent || 0));
  const offset = circumference * (1 - clamped / 100);

  return (
    <div
      className={`goal-ring ${met ? 'is-met' : ''}`}
      role="img"
      aria-label={`Today: ${minutes} of ${goal} focused minutes${met ? ', goal met' : ''}`}
    >
      <svg viewBox="0 0 200 200" aria-hidden="true">
        <defs>
          <linearGradient id="hearth-ring-gradient" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#F6C36A" />
            <stop offset="55%" stopColor="#F2A541" />
            <stop offset="100%" stopColor="#E4572E" />
          </linearGradient>
        </defs>
        <circle cx="100" cy="100" r={radius} className="goal-ring-track" />
        <circle
          cx="100"
          cy="100"
          r={radius}
          className="goal-ring-value"
          stroke="url(#hearth-ring-gradient)"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform="rotate(-90 100 100)"
        />
      </svg>
      <div className="goal-ring-center">
        <span className="goal-ring-number">{minutes}</span>
        <span className="goal-ring-unit">of {goal} min</span>
        <span className={`goal-ring-state ${met ? 'is-met' : ''}`}>
          {met ? (
            <>
              <Check size={13} aria-hidden="true" /> Goal met
            </>
          ) : (
            `${clamped}% there`
          )}
        </span>
      </div>
    </div>
  );
}

function StatCard({ icon: Icon, tone, label, value, foot, progress, to }) {
  return (
    <Link to={to} className="stat-card card card-hover">
      <span className={`stat-icon tile-${tone}`} aria-hidden="true">
        <Icon size={19} />
      </span>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {typeof progress === 'number' && (
        <span className="progress" aria-hidden="true">
          <span style={{ width: `${Math.max(0, Math.min(100, progress))}%` }} />
        </span>
      )}
      <span className="stat-foot">{foot}</span>
      <ArrowUpRight size={16} className="stat-arrow" aria-hidden="true" />
    </Link>
  );
}

function RhythmTooltip({ active, payload, goal }) {
  if (!active || !payload || !payload.length) return null;
  const day = payload[0].payload;
  return (
    <div className="chart-tip">
      <p className="chart-tip-label">{day.is_today ? 'Today' : formatDate(day.date, { weekday: 'short' })} · {formatDate(day.date)}</p>
      <p className="chart-tip-value">{formatMinutes(day.minutes)} focused</p>
      <p className="chart-tip-sub">
        {day.goal_met
          ? `Goal met (${goal} min)`
          : day.minutes === 0
            ? 'No sessions logged'
            : `${formatMinutes(Math.max(0, goal - day.minutes))} short of goal`}
      </p>
    </div>
  );
}

/** Cut a next-step route like "/subjects?focus=2" into something safe for React Router. */
function safeRoute(route, fallback = '/coach') {
  return typeof route === 'string' && route.startsWith('/') && !route.startsWith('//') ? route : fallback;
}

/* -------------------------------------------------------------------------------------------
 * Page
 * ----------------------------------------------------------------------------------------- */
export default function DashboardPage() {
  const { snapshot, loading, error, refresh, reload } = useStudy();
  const { push } = useToast();

  const [nudges, setNudges] = useState(null); // AI-refined override: { recommendations, source, provider }
  const [nudgesLoading, setNudgesLoading] = useState(false);
  const [completingId, setCompletingId] = useState(null);

  // When the underlying snapshot changes (e.g. a session was logged), fall back to its fresh nudges.
  useEffect(() => {
    setNudges(null);
  }, [snapshot?.generated_at]);

  const suggestions = useMemo(() => {
    if (nudges) return nudges;
    return {
      recommendations: snapshot?.recommendations || [],
      source: snapshot?.recommendation_source || 'rules',
      provider: 'Local coach',
    };
  }, [nudges, snapshot]);

  async function refineNudges() {
    if (nudgesLoading) return;
    setNudgesLoading(true);
    try {
      const data = await coachApi.recommendations();
      setNudges({ recommendations: data.recommendations || [], source: data.source, provider: data.provider });
      push(
        data.source === 'ai'
          ? `Nudges refined by ${data.provider}.`
          : 'Nudges refreshed from your local coach.',
        'success',
      );
    } catch (err) {
      push(err.message || 'Could not refresh your nudges right now.', 'error');
    } finally {
      setNudgesLoading(false);
    }
  }

  async function completeTask(task) {
    if (completingId) return;
    setCompletingId(task.id);
    try {
      await taskApi.update(task.id, { status: 'done' });
      push(`“${excerpt(task.title, 44)}” marked done.`, 'success');
      await refresh();
    } catch (err) {
      push(err.message || 'Could not complete that task.', 'error');
    } finally {
      setCompletingId(null);
    }
  }

  if (loading && !snapshot) {
    return (
      <div className="page-wrap">
        <LoadingBlock rows={5} className="card" label="Loading dashboard" />
        <div className="stat-grid" aria-hidden="true">
          {[0, 1, 2, 3].map((item) => (
            <div key={item} className="card stat-card stat-card-skeleton">
              <span className="skeleton-line" style={{ width: '42%' }} />
              <span className="skeleton-line" style={{ width: '64%', height: 26 }} />
              <span className="skeleton-line" style={{ width: '84%' }} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (error && !snapshot) {
    return (
      <div className="page-wrap">
        <ErrorBlock message={error} onRetry={reload} retryLabel="Reload" className="card" />
      </div>
    );
  }

  if (!snapshot) return null;

  const { user, tasks, library, subjects, badges, exam_radar: examRadar, daily_activity: activity } = snapshot;
  const goal = user.daily_goal_minutes;
  const firstName = user.first_name || user.name;
  const remaining = Math.max(0, goal - snapshot.today_minutes);
  const nextSubject = subjects.find((subject) => subject.exam_date) || subjects[0];

  const headline = snapshot.goal_met_today
    ? 'Daily goal reached.'
    : snapshot.today_minutes > 0
      ? `${formatMinutes(remaining)} left to reach today’s goal.`
      : snapshot.streak_days > 0
        ? 'Log a short session to keep your streak going.'
        : 'Ready to start your first session?';

  const intro = snapshot.goal_met_today
    ? `${snapshot.today_minutes} focused minutes against a ${goal}-minute goal.`
    : snapshot.today_minutes > 0
      ? `${formatMinutes(snapshot.today_minutes)} logged today. One short block would close the gap.`
      : `Nothing logged yet today. Your goal is ${goal} minutes.`;

  const xpToNext = Math.max(0, snapshot.xp_for_next_level - snapshot.xp_into_level);
  const libraryCount = library.notes + library.papers;
  const openTaskItems = [
    ...tasks.overdue_items.map((item) => ({ ...item, dueText: `${pluralize(item.days_overdue, 'day')} overdue`, tone: 'danger' })),
    ...tasks.due_soon.map((item) => ({
      ...item,
      dueText: item.days_left === 0 ? 'Due today' : item.days_left === 1 ? 'Due tomorrow' : `Due in ${item.days_left} days`,
      tone: item.days_left === 0 ? 'warn' : 'soon',
    })),
  ].slice(0, 5);

  return (
    <div className="page-wrap dashboard">
      <header className="page-head">
        <div>
          <p className="eyebrow">{formatLongDate()}</p>
          <h1>
            {greetingForNow()}, {firstName}.
          </h1>
          <p className="page-sub">{intro}</p>
        </div>
        <div className="page-head-actions">
          <Link to="/tasks?new=1" className="btn btn-secondary">
            <ListTodo size={16} aria-hidden="true" /> Add a task
          </Link>
          <Link to="/focus" className="btn btn-primary">
            <Timer size={16} aria-hidden="true" /> Open focus room
          </Link>
        </div>
      </header>

      {/* --- Today's summary ---------------------------------------------------------------- */}
      <section className="hearth-hero" aria-labelledby="hearth-hero-title">
        <div className="hearth-hero-glow" aria-hidden="true" />
        <div className="hearth-hero-ring">
          <GoalRing
            percent={snapshot.today_goal_percent}
            minutes={snapshot.today_minutes}
            goal={goal}
            met={snapshot.goal_met_today}
          />
        </div>
        <div className="hearth-hero-copy">
          <p className="eyebrow eyebrow-on-dusk">Today</p>
          <h2 id="hearth-hero-title">{headline}</h2>
          <p className="hearth-hero-text">
            {snapshot.goal_met_today
              ? 'Goal met for today.'
              : nextSubject
                ? `Suggested next: ${nextSubject.name}${nextSubject.days_to_exam !== null && nextSubject.days_to_exam >= 0 ? ` (exam in ${pluralize(nextSubject.days_to_exam, 'day')})` : ''}. A 25-minute block is enough to count.`
                : 'Start with a 25-minute block.'}
          </p>
          <div className="hearth-hero-actions">
            <Link
              to={nextSubject ? `/focus?subject=${nextSubject.id}` : '/focus'}
              className="btn btn-primary"
            >
              <Timer size={16} aria-hidden="true" /> Start a 25-min focus
            </Link>
            <Link to="/focus?log=1" className="btn btn-on-dusk">
              <Plus size={16} aria-hidden="true" /> Log a session
            </Link>
          </div>
        </div>
        <dl className="hearth-hero-meta">
          <div>
            <dt>Streak</dt>
            <dd>
              <Flame size={15} fill="currentColor" aria-hidden="true" /> {pluralize(snapshot.streak_days, 'day')}
            </dd>
          </div>
          <div>
            <dt>This week</dt>
            <dd>
              {formatMinutes(snapshot.week_minutes)} <small>of {formatMinutes(snapshot.weekly_target_minutes)} target</small>
            </dd>
          </div>
          <div>
            <dt>Level {snapshot.level}</dt>
            <dd>
              {snapshot.level_title} <small>{snapshot.xp.toLocaleString()} XP</small>
            </dd>
          </div>
        </dl>
      </section>

      {/* --- Four headline stats ------------------------------------------------------------- */}
      <div className="stat-grid">
        <StatCard
          icon={Timer}
          tone="ember"
          label="Focus this week"
          value={formatMinutes(snapshot.week_minutes)}
          progress={snapshot.week_goal_percent}
          foot={`${pluralize(snapshot.week_sessions, 'session')} · ${snapshot.week_goal_percent}% of weekly target`}
          to="/focus"
        />
        <StatCard
          icon={Flame}
          tone="amber"
          label="Current streak"
          value={pluralize(snapshot.streak_days, 'day')}
          foot={`Longest streak: ${pluralize(snapshot.longest_streak, 'day')}`}
          to="/focus"
        />
        <StatCard
          icon={ListTodo}
          tone="sage"
          label="Open tasks"
          value={String(tasks.pending)}
          foot={
            tasks.overdue > 0
              ? `${pluralize(tasks.overdue, 'task')} overdue · ${tasks.completed_this_week} done this week`
              : `${tasks.completed_this_week} completed this week · nothing overdue`
          }
          to="/tasks"
        />
        <StatCard
          icon={Library}
          tone="steel"
          label="On your shelf"
          value={String(libraryCount)}
          foot={`${library.notes} notes · ${library.papers} papers · ${library.paper_downloads} downloads`}
          to="/library"
        />
      </div>

      {/* --- Nudges + weekly rhythm --------------------------------------------------------- */}
      <div className="dash-grid dash-grid-wide-left">
        <section className="card nudges-card" aria-labelledby="nudges-title">
          <header className="card-head">
            <div>
              <p className="eyebrow">From your recent activity</p>
              <h2 className="card-title" id="nudges-title">
                Coach suggestions
              </h2>
            </div>
            <div className="card-head-actions">
              <span className={`source-pill ${suggestions.source === 'ai' ? 'source-pill-ai' : ''}`}>
                {suggestions.source === 'ai' ? (
                  <>
                    <Sparkles size={13} aria-hidden="true" /> {suggestions.provider || 'AI'}
                  </>
                ) : (
                  'Local coach'
                )}
              </span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={refineNudges} disabled={nudgesLoading}>
                {nudgesLoading ? (
                  <Loader2 size={15} className="spin" aria-hidden="true" />
                ) : (
                  <RefreshCw size={15} aria-hidden="true" />
                )}
                {nudgesLoading ? 'Refreshing...' : 'Refresh'}
              </button>
            </div>
          </header>

          {suggestions.recommendations.length === 0 ? (
            <EmptyState icon={Sparkles} title="No nudges right now" tone="ember" compact>
              <p>Log a session or add a subject and tailored next steps will appear here.</p>
            </EmptyState>
          ) : (
            <ul className="nudge-list">
              {suggestions.recommendations.map((rec) => {
                const meta = REC_CATEGORIES[rec.category] || REC_CATEGORIES.focus;
                const CategoryIcon = meta.icon;
                return (
                  <li key={rec.id} className={`nudge nudge-${rec.priority}`}>
                    <span className={`nudge-icon tile-${rec.category}`} aria-hidden="true">
                      <CategoryIcon size={18} />
                    </span>
                    <div className="nudge-body">
                      <div className="nudge-top">
                        <h3 className="nudge-title">{rec.title}</h3>
                        <span className={`priority-pill priority-${rec.priority}`}>
                          {REC_PRIORITY_LABEL[rec.priority] || rec.priority}
                        </span>
                      </div>
                      <p className="nudge-message">{rec.message}</p>
                      <Link to={safeRoute(rec.action_route)} className="nudge-action">
                        {rec.action_label || 'Open'} <ArrowRight size={14} aria-hidden="true" />
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="card-footnote">
            Suggestions are based on your current study data. Add a Gemini API key in the backend <code>.env</code> to
            enable AI replies.
          </p>
        </section>

        <section className="card chart-card" aria-labelledby="rhythm-title">
          <header className="card-head">
            <div>
              <p className="eyebrow">Last seven days</p>
              <h2 className="card-title" id="rhythm-title">
                Weekly rhythm
              </h2>
            </div>
            <span className="soft-pill">{formatMinutes(snapshot.week_minutes)} this week</span>
          </header>

          <div className="chart-wrap">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={activity} margin={{ top: 14, right: 58, left: -20, bottom: 0 }} barCategoryGap="26%">
                <CartesianGrid vertical={false} stroke="rgba(60, 38, 22, 0.09)" strokeDasharray="3 6" />
                <XAxis
                  dataKey="label"
                  tickLine={false}
                  axisLine={false}
                  dy={8}
                  tick={{ fill: '#7A6553', fontSize: 12, fontFamily: '"DM Mono", monospace' }}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  width={46}
                  allowDecimals={false}
                  tick={{ fill: '#9A8573', fontSize: 11 }}
                />
                <Tooltip cursor={{ fill: 'rgba(228, 87, 46, 0.06)' }} content={<RhythmTooltip goal={goal} />} />
                <ReferenceLine
                  y={goal}
                  stroke="#B89A7E"
                  strokeDasharray="4 5"
                  label={{ value: `Goal ${goal}m`, position: 'right', fill: '#8A6F58', fontSize: 11 }}
                />
                <Bar dataKey="minutes" radius={[8, 8, 3, 3]} maxBarSize={40}>
                  {activity.map((day) => (
                    <Cell
                      key={day.date}
                      fill={day.goal_met ? '#E4572E' : day.is_today ? '#F2A541' : '#E8CDB8'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="chart-legend" aria-hidden="true">
            <span>
              <i className="legend-dot" style={{ background: '#E4572E' }} /> Goal met
            </span>
            <span>
              <i className="legend-dot" style={{ background: '#F2A541' }} /> Today
            </span>
            <span>
              <i className="legend-dot" style={{ background: '#E8CDB8' }} /> Below goal
            </span>
          </div>
          <p className="card-footnote">
            {snapshot.total_minutes > 0
              ? `${formatMinutes(snapshot.total_minutes)} focused across ${pluralize(snapshot.total_sessions, 'session')} all time.`
              : 'Your bars will appear here as soon as you log your first focus session.'}
          </p>
        </section>
      </div>

      {/* --- Subjects + exam radar ---------------------------------------------------------- */}
      <div className="dash-grid dash-grid-wide-left">
        <section className="card" aria-labelledby="subjects-progress-title">
          <header className="card-head">
            <div>
              <p className="eyebrow">This week against target</p>
              <h2 className="card-title" id="subjects-progress-title">
                Subject progress
              </h2>
            </div>
            <Link to="/subjects" className="text-link">
              Manage subjects <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </header>

          {subjects.length === 0 ? (
            <EmptyState
              icon={Target}
              title="Add your first subject"
              tone="ember"
              action={
                <Link to="/subjects?new=1" className="btn btn-primary btn-sm">
                  <Plus size={15} aria-hidden="true" /> Add a subject
                </Link>
              }
            >
              <p>Subjects group your sessions, tasks and notes - and give your week a target to aim at.</p>
            </EmptyState>
          ) : (
            <ul className="subject-progress-list">
              {subjects.map((subject) => (
                <li key={subject.id} className="subject-progress-row">
                  <div className="subject-progress-top">
                    <span className="subject-progress-name">
                      <i className="color-dot" style={{ background: subject.color }} aria-hidden="true" />
                      {subject.name}
                    </span>
                    <span className="subject-progress-figure">
                      {formatMinutes(subject.week_minutes)}{' '}
                      <small>/ {formatMinutes(subject.target_minutes_per_week)}</small>
                    </span>
                  </div>
                  <div
                    className="progress"
                    role="progressbar"
                    aria-label={`${subject.name} weekly target progress`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={subject.progress_percent}
                  >
                    <span style={{ width: `${subject.progress_percent}%`, background: subject.color }} />
                  </div>
                  <div className="subject-progress-meta">
                    <span>{subject.progress_percent}% of target</span>
                    <span>
                      {pluralize(subject.pending_tasks, 'open task')} · {subject.notes_count} notes ·{' '}
                      {subject.papers_count} papers
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card" aria-labelledby="exam-radar-title">
          <header className="card-head">
            <div>
              <p className="eyebrow">Countdowns</p>
              <h2 className="card-title" id="exam-radar-title">
                Exam radar
              </h2>
            </div>
          </header>

          {examRadar.length === 0 ? (
            <EmptyState icon={CalendarDays} title="No exams on the radar" tone="steel" compact>
              <p>Add an exam date to a subject and its countdown will appear here.</p>
            </EmptyState>
          ) : (
            <ul className="exam-list">
              {examRadar.map((exam) => {
                const urgent = exam.days_left <= 7;
                return (
                  <li key={exam.subject_id} className={`exam-item ${urgent ? 'is-urgent' : ''}`}>
                    <div className="exam-item-main">
                      <span className="exam-item-name">
                        <i className="color-dot" style={{ background: exam.color }} aria-hidden="true" />
                        {exam.subject}
                      </span>
                      <span className="exam-item-date">{formatDate(exam.exam_date, { year: 'numeric' })}</span>
                    </div>
                    <div className="exam-item-side">
                      <span className={`exam-days ${urgent ? 'is-urgent' : ''}`}>
                        {exam.days_left === 0 ? 'Today' : exam.days_left === 1 ? '1 day' : `${exam.days_left} days`}
                      </span>
                      <Link to={`/subjects?focus=${exam.subject_id}`} className="text-link text-link-sm">
                        Subject <ArrowRight size={13} aria-hidden="true" />
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="card-footnote">Nearest exams first. Progress lives in each subject card.</p>
        </section>
      </div>

      {/* --- Level & badges + tasks needing attention --------------------------------------- */}
      <div className="dash-grid dash-grid-even">
        <section className="card" aria-labelledby="level-title">
          <header className="card-head">
            <div>
              <p className="eyebrow">Earned by showing up</p>
              <h2 className="card-title" id="level-title">
                Level &amp; badges
              </h2>
            </div>
            <span className="soft-pill">
              {snapshot.badges_earned} / {badges.length} badges
            </span>
          </header>

          <div className="level-block">
            <div className="level-identity">
              <span className="level-number">{snapshot.level}</span>
              <div>
                <p className="level-name">{snapshot.level_title}</p>
                <p className="level-xp">
                  {snapshot.xp_into_level} / {snapshot.xp_for_next_level} XP this level · {xpToNext} XP to level{' '}
                  {snapshot.level + 1}
                </p>
              </div>
            </div>
            <div
              className="progress progress-ember"
              role="progressbar"
              aria-label="Level progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={snapshot.level_progress_percent}
            >
              <span style={{ width: `${snapshot.level_progress_percent}%` }} />
            </div>
            <p className="level-formula">
              XP = focus minutes + 15 per completed task + 10 per note + 5 per paper - {snapshot.xp.toLocaleString()} XP
              earned so far.
            </p>
          </div>

          <ul className="badge-grid">
            {badges.map((badge) => {
              const BadgeIcon = BADGE_ICONS[badge.icon] || Flame;
              return (
                <li
                  key={badge.id}
                  className={`badge-item ${badge.earned ? 'is-earned' : 'is-locked'}`}
                  title={`${badge.description} (${badge.progress}/${badge.target})`}
                >
                  <span className="badge-icon" aria-hidden="true">
                    <BadgeIcon size={16} />
                  </span>
                  <div className="badge-text">
                    <span className="badge-name">{badge.name}</span>
                    <span className="badge-desc">
                      {badge.earned ? 'Earned' : `${badge.progress} / ${badge.target} · ${badge.description}`}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="card" aria-labelledby="task-focus-title">
          <header className="card-head">
            <div>
              <p className="eyebrow">Deadlines</p>
              <h2 className="card-title" id="task-focus-title">
                Tasks needing attention
              </h2>
            </div>
            <Link to="/tasks" className="text-link">
              Task board <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </header>

          {openTaskItems.length === 0 ? (
            <EmptyState
              icon={CheckCircle2}
              title="Nothing overdue or due soon"
              tone="sage"
              compact
              action={
                <Link to="/tasks?new=1" className="btn btn-secondary btn-sm">
                  <Plus size={15} aria-hidden="true" /> Add a task
                </Link>
              }
            >
              <p>Your board is calm. If something is coming up, add it with a due date so it lands here.</p>
            </EmptyState>
          ) : (
            <ul className="task-focus-list">
              {openTaskItems.map((task) => (
                <li key={task.id} className="task-focus-item">
                  <button
                    type="button"
                    className="task-check"
                    onClick={() => completeTask(task)}
                    disabled={completingId === task.id}
                    aria-label={`Mark “${task.title}” as done`}
                    title="Mark done"
                  >
                    {completingId === task.id ? (
                      <Loader2 size={15} className="spin" aria-hidden="true" />
                    ) : (
                      <Check size={15} aria-hidden="true" />
                    )}
                  </button>
                  <div className="task-focus-text">
                    <p className="task-focus-title">{task.title}</p>
                    <p className="task-focus-meta">
                      <i className="color-dot" style={{ background: task.subject_color || '#B89A7E' }} aria-hidden="true" />
                      {task.subject_name || 'General'} ·{' '}
                      <span className={`due-text due-${task.tone}`}>{task.dueText}</span>
                    </p>
                  </div>
                  <Link to={`/tasks?focus=${task.id}`} className="icon-btn" aria-label={`Open “${task.title}” on the task board`}>
                    <ArrowUpRight size={16} aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <p className="card-footnote">
            {tasks.completed_this_week > 0
              ? `${pluralize(tasks.completed_this_week, 'task')} completed this week · ${tasks.completion_rate}% lifetime completion rate.`
              : 'Tick a task here and it moves straight to Done on your board.'}
          </p>
        </section>
      </div>

      {/* --- Recent sessions + recent notes ------------------------------------------------- */}
      <div className="dash-grid dash-grid-wide-left">
        <section className="card" aria-labelledby="recent-sessions-title">
          <header className="card-head">
            <div>
              <p className="eyebrow">Latest focus blocks</p>
              <h2 className="card-title" id="recent-sessions-title">
                Recent sessions
              </h2>
            </div>
            <Link to="/focus" className="text-link">
              Focus room <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </header>

          {snapshot.recent_sessions.length === 0 ? (
            <EmptyState
              icon={Timer}
              title="No sessions logged yet"
              tone="ember"
              compact
              action={
                <Link to="/focus" className="btn btn-primary btn-sm">
                  <Timer size={15} aria-hidden="true" /> Start a focus block
                </Link>
              }
            >
              <p>Your finished timers and manual logs will line up here.</p>
            </EmptyState>
          ) : (
            <ul className="session-mini-list">
              {snapshot.recent_sessions.map((session) => {
                const typeMeta = SESSION_TYPE_MAP[session.session_type] || SESSION_TYPE_MAP.reading;
                const TypeIcon = typeMeta.icon;
                const isToday = session.studied_on === snapshot.today;
                return (
                  <li key={session.id} className="session-mini">
                    <span className="session-mini-bar" style={{ background: session.subject_color }} aria-hidden="true" />
                    <div className="session-mini-text">
                      <p className="session-mini-subject">{session.subject_name}</p>
                      <p className="session-mini-meta">
                        <TypeIcon size={13} aria-hidden="true" /> {typeMeta.label} ·{' '}
                        {isToday ? 'Today' : formatDate(session.studied_on)} · focus {session.focus_rating}/5
                      </p>
                    </div>
                    <span className="session-mini-minutes">{formatMinutes(session.duration_minutes)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="card" aria-labelledby="recent-notes-title">
          <header className="card-head">
            <div>
              <p className="eyebrow">Fresh on the shelf</p>
              <h2 className="card-title" id="recent-notes-title">
                Recent notes
              </h2>
            </div>
            <Link to="/library" className="text-link">
              Library <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </header>

          {snapshot.recent_notes.length === 0 ? (
            <EmptyState icon={NotebookPen} title="Your shelf is empty" tone="paper" compact>
              <p>
                Save a quick note or upload a past paper -{' '}
                <Link to="/library?tab=notes&upload=1" className="text-link text-link-sm">
                  add a note
                </Link>
                .
              </p>
            </EmptyState>
          ) : (
            <ul className="note-mini-list">
              {snapshot.recent_notes.map((note) => {
                const kindMeta = NOTE_KINDS[note.kind] || NOTE_KINDS.text;
                const KindIcon = kindMeta.icon;
                return (
                  <li key={note.id} className="note-mini">
                    <span className={`note-mini-icon tile-${kindMeta.tone}`} aria-hidden="true">
                      <KindIcon size={16} />
                    </span>
                    <div className="note-mini-text">
                      <Link to={`/library?tab=notes&focus=${note.id}`} className="note-mini-title">
                        {note.title}
                      </Link>
                      <p className="note-mini-meta">
                        {note.subject_name || 'Unfiled'} · {relativeTime(note.updated_at)}
                      </p>
                    </div>
                    {note.is_pinned && (
                      <span className="note-mini-pin" title="Pinned note" aria-label="Pinned">
                        <FileText size={14} aria-hidden="true" />
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="card-footnote">
            {library.pinned_notes > 0
              ? `${pluralize(library.pinned_notes, 'pinned note')} · ${library.notes_with_files} notes carry an uploaded file.`
              : 'Pin the notes you revise most so they stay at the top of your shelf.'}
          </p>
        </section>
      </div>
    </div>
  );
}
