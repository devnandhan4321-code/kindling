from datetime import date, timedelta

from django.db.models import Count, Max, Sum
from django.db.models.functions import Coalesce
from django.utils import timezone

from library.models import Note, QuestionPaper
from study.models import PENDING_TASK_STATUSES, StudySession, Subject, Task

# --- Gamification rules (all computed, never stored, so they cannot drift) -------------------
XP_PER_MINUTE = 1
XP_PER_TASK = 15
XP_PER_NOTE = 10
XP_PER_PAPER = 5
LEVEL_STEP = 250

LEVEL_TITLES = {
    1: "Spark",
    2: "Kindle",
    3: "Steady Flame",
    4: "Hearth Keeper",
    5: "Beacon",
    6: "Lighthouse",
}

BADGE_SPECS = [
    ("first_spark", "First Spark", "Log your first focus session.", "flame", "sessions", 1),
    ("steady_flame", "Steady Flame", "Study on 3 days in a row.", "flame", "longest_streak", 3),
    ("week_of_warmth", "Week of Warmth", "Keep a 7-day study streak.", "calendar", "longest_streak", 7),
    ("deep_diver", "Deep Diver", "Complete a single session of 45+ minutes.", "timer", "longest_session", 45),
    ("century_club", "Century Club", "Reach 300 total focus minutes.", "clock", "total_minutes", 300),
    ("task_tamer", "Task Tamer", "Complete 5 tasks.", "check", "tasks_completed", 5),
    ("goal_getter", "Goal Getter", "Hit your daily study goal on 5 different days.", "target", "goal_days", 5),
    ("curator", "Curator", "Save 3 notes or uploaded files.", "library", "notes", 3),
    ("archivist", "Archivist", "Upload 2 question papers.", "archive", "papers", 2),
]


def level_from_xp(total_xp: int) -> dict:
    """
    Convert total XP into a level and title.
    Level 1 starts at 0 XP; advancing from level N to N+1 needs 250 * N XP.
    """
    total_xp = max(0, int(total_xp))
    remaining = total_xp
    level = 1
    step = LEVEL_STEP
    while remaining >= step:
        remaining -= step
        level += 1
        step = LEVEL_STEP * level
    return {
        "level": level,
        "title": LEVEL_TITLES.get(level, "North Star"),
        "xp": total_xp,
        "xp_into_level": remaining,
        "xp_for_next_level": step,
        "level_progress_percent": min(100, round(remaining / step * 100)) if step else 0,
    }


def compute_streaks(active_dates, today: date) -> tuple[int, int]:
    """
    Return (current_streak, longest_streak) for a collection of study dates.
    The current streak stays alive until the end of today if yesterday was studied, or until
    tomorrow if today was studied. Duplicate or future dates are ignored.
    """
    active = sorted({day for day in active_dates if day and day <= today})
    if not active:
        return 0, 0
    active_set = set(active)

    anchor = today if today in active_set else today - timedelta(days=1)
    current = 0
    cursor = anchor
    while cursor in active_set:
        current += 1
        cursor -= timedelta(days=1)

    longest = 0
    run = 0
    previous = None
    for day in active:
        run = run + 1 if previous is not None and day == previous + timedelta(days=1) else 1
        longest = max(longest, run)
        previous = day
    return current, longest


def _sum_by(queryset, key: str, aggregate="total") -> dict:
    """Group a queryset by `key` and turn the aggregate into {key_value: number}."""
    return {
        row[key]: int(row[aggregate] or 0)
        for row in queryset.values(key).annotate(**{aggregate: Sum("duration_minutes")})
    }


def _count_by(queryset, key: str = "subject_id") -> dict:
    """Count rows grouped by `key` into {key_value: count}."""
    return {
        row[key]: int(row["total"] or 0)
        for row in queryset.values(key).annotate(total=Count("pk"))
    }


def _collapse_daily(queryset) -> dict[date, int]:
    """Return {date: total_minutes} for all study days of a user."""
    rows = queryset.values("studied_on").annotate(minutes=Sum("duration_minutes")).order_by("studied_on")
    daily: dict[date, int] = {}
    for row in rows:
        day = row["studied_on"]
        if isinstance(day, str):
            day = date.fromisoformat(day)
        minutes = int(row["minutes"] or 0)
        if minutes > 0:
            daily[day] = minutes
    return daily


def build_study_snapshot(user, today: date | None = None) -> dict:
    """
    Build the complete analytics payload for a user in one call.
    Used by the dashboard endpoint, the rules engine, the AI context builder and the seed command.
    """
    today = today or timezone.localdate()
    daily_goal = int(user.daily_goal_minutes or 90)
    week_start = today - timedelta(days=today.weekday())

    sessions = StudySession.objects.filter(user=user)
    subjects = list(Subject.objects.filter(user=user))

    # --- Daily history, streak, today and this week -----------------------------------------
    daily_map = _collapse_daily(sessions)
    active_dates = list(daily_map.keys())
    streak_days, longest_streak = compute_streaks(active_dates, today)
    today_minutes = daily_map.get(today, 0)
    goal_met_today = today_minutes >= daily_goal

    daily_activity = []
    for offset in range(6, -1, -1):
        day = today - timedelta(days=offset)
        minutes = daily_map.get(day, 0)
        daily_activity.append(
            {
                "date": day.isoformat(),
                "label": day.strftime("%a"),
                "minutes": minutes,
                "goal_met": minutes >= daily_goal,
                "is_today": day == today,
            }
        )

    totals = sessions.aggregate(
        total_minutes=Coalesce(Sum("duration_minutes"), 0),
        total_sessions=Count("id"),
        longest_session=Coalesce(Max("duration_minutes"), 0),
    )
    total_minutes = int(totals["total_minutes"] or 0)
    total_sessions = int(totals["total_sessions"] or 0)
    longest_session = int(totals["longest_session"] or 0)

    week_rows = sessions.filter(studied_on__range=(week_start, today)).aggregate(
        minutes=Coalesce(Sum("duration_minutes"), 0), count=Count("id")
    )
    week_minutes = int(week_rows["minutes"] or 0)
    week_sessions = int(week_rows["count"] or 0)

    # --- Per-subject aggregates (6 grouped queries, no N+1 per subject) ----------------------
    week_by_subject = _sum_by(
        sessions.filter(studied_on__range=(week_start, today)), "subject_id"
    )
    total_by_subject = _sum_by(sessions, "subject_id")
    sessions_by_subject = _count_by(sessions)
    pending_by_subject = _count_by(
        Task.objects.filter(user=user, status__in=PENDING_TASK_STATUSES, subject__isnull=False)
    )
    notes_by_subject = _count_by(Note.objects.filter(user=user, subject__isnull=False))
    papers_by_subject = _count_by(QuestionPaper.objects.filter(user=user, subject__isnull=False))

    subject_stats = []
    exam_radar = []
    weekly_target_minutes = 0
    for subject in subjects:
        target = int(subject.target_minutes_per_week or 0)
        weekly_target_minutes += target
        subject_week = week_by_subject.get(subject.id, 0)
        subject_total = total_by_subject.get(subject.id, 0)
        raw_percent = round(subject_week / target * 100) if target else 0
        days_to_exam = (subject.exam_date - today).days if subject.exam_date else None
        item = {
            "id": subject.id,
            "name": subject.name,
            "color": subject.color,
            "description": subject.description,
            "target_minutes_per_week": target,
            "week_minutes": subject_week,
            "total_minutes": subject_total,
            "sessions_count": sessions_by_subject.get(subject.id, 0),
            "pending_tasks": pending_by_subject.get(subject.id, 0),
            "notes_count": notes_by_subject.get(subject.id, 0),
            "papers_count": papers_by_subject.get(subject.id, 0),
            "progress_percent": min(100, raw_percent),
            "raw_progress_percent": raw_percent,
            "exam_date": subject.exam_date.isoformat() if subject.exam_date else None,
            "days_to_exam": days_to_exam,
        }
        subject_stats.append(item)
        if subject.exam_date is not None and days_to_exam is not None and days_to_exam >= 0:
            exam_radar.append(
                {
                    "subject_id": subject.id,
                    "subject": subject.name,
                    "color": subject.color,
                    "exam_date": subject.exam_date.isoformat(),
                    "days_left": days_to_exam,
                    "progress_percent": min(100, raw_percent),
                }
            )
    exam_radar.sort(key=lambda item: item["days_left"])
    week_goal_percent = (
        min(100, round(week_minutes / weekly_target_minutes * 100)) if weekly_target_minutes else 0
    )

    # --- Tasks --------------------------------------------------------------------------------
    task_queryset = Task.objects.filter(user=user).select_related("subject")
    all_task_count = task_queryset.count()
    done_total = task_queryset.filter(status=Task.Status.DONE).count()
    completed_this_week = task_queryset.filter(
        status=Task.Status.DONE, completed_at__date__gte=week_start, completed_at__date__lte=today
    ).count()
    pending_list = list(task_queryset.filter(status__in=PENDING_TASK_STATUSES))

    overdue_items, due_soon = [], []
    overdue_count = due_today_count = in_progress_count = 0
    for task in pending_list:
        if task.status == Task.Status.IN_PROGRESS:
            in_progress_count += 1
        if task.due_date is None:
            continue
        delta = (task.due_date - today).days
        base = {
            "id": task.id,
            "title": task.title,
            "subject_id": task.subject_id,
            "subject_name": task.subject.name if task.subject_id else None,
            "subject_color": task.subject.color if task.subject_id else None,
            "priority": task.priority,
            "status": task.status,
            "due_date": task.due_date.isoformat(),
        }
        if delta < 0:
            overdue_count += 1
            overdue_items.append({**base, "days_overdue": -delta})
        elif delta == 0:
            due_today_count += 1
            due_soon.append({**base, "days_left": 0})
        elif delta <= 7:
            due_soon.append({**base, "days_left": delta})
    overdue_items.sort(key=lambda item: (-item["days_overdue"], item["title"].lower()))
    due_soon.sort(key=lambda item: (item["days_left"], item["title"].lower()))
    pending_count = len(pending_list)

    tasks_payload = {
        "total": all_task_count,
        "pending": pending_count,
        "in_progress": in_progress_count,
        "overdue": overdue_count,
        "due_today": due_today_count,
        "completed_total": done_total,
        "completed_this_week": completed_this_week,
        "completion_rate": round(done_total / all_task_count * 100) if all_task_count else 0,
        "overdue_items": overdue_items[:5],
        "due_soon": due_soon[:5],
    }

    # --- Library ------------------------------------------------------------------------------
    note_queryset = Note.objects.filter(user=user)
    paper_queryset = QuestionPaper.objects.filter(user=user)
    notes_count = note_queryset.count()
    notes_with_files = note_queryset.exclude(file="").exclude(file__isnull=True).count()
    papers_count = paper_queryset.count()
    pinned_notes = note_queryset.filter(is_pinned=True).count()
    paper_downloads = int(
        paper_queryset.aggregate(total=Coalesce(Sum("download_count"), 0))["total"] or 0
    )
    recent_notes = [
        {
            "id": note.id,
            "title": note.title,
            "kind": note.kind,
            "is_pinned": note.is_pinned,
            "subject_name": note.subject.name if note.subject_id else None,
            "updated_at": note.updated_at.isoformat(),
        }
        for note in note_queryset.select_related("subject").order_by("-updated_at")[:4]
    ]
    library_payload = {
        "notes": notes_count,
        "notes_with_files": notes_with_files,
        "pinned_notes": pinned_notes,
        "papers": papers_count,
        "paper_downloads": paper_downloads,
    }

    # --- Recent sessions ----------------------------------------------------------------------
    recent_sessions = [
        {
            "id": session.id,
            "subject_id": session.subject_id,
            "subject_name": session.subject.name,
            "subject_color": session.subject.color,
            "duration_minutes": session.duration_minutes,
            "studied_on": session.studied_on.isoformat(),
            "session_type": session.session_type,
            "focus_rating": session.focus_rating,
        }
        for session in sessions.select_related("subject").order_by("-studied_on", "-created_at")[:5]
    ]

    # --- XP, level and badges -----------------------------------------------------------------
    total_xp = (
        total_minutes * XP_PER_MINUTE
        + done_total * XP_PER_TASK
        + notes_count * XP_PER_NOTE
        + papers_count * XP_PER_PAPER
    )
    level = level_from_xp(total_xp)
    goal_days = sum(1 for minutes in daily_map.values() if minutes >= daily_goal)
    badge_values = {
        "sessions": total_sessions,
        "longest_streak": longest_streak,
        "longest_session": longest_session,
        "total_minutes": total_minutes,
        "tasks_completed": done_total,
        "goal_days": goal_days,
        "notes": notes_count,
        "papers": papers_count,
    }
    badges = []
    for badge_id, name, description, icon, value_key, target in BADGE_SPECS:
        current = min(int(badge_values[value_key]), target)
        badges.append(
            {
                "id": badge_id,
                "name": name,
                "description": description,
                "icon": icon,
                "earned": int(badge_values[value_key]) >= target,
                "progress": current,
                "target": target,
                "progress_percent": round(current / target * 100) if target else 0,
            }
        )

    return {
        "generated_at": timezone.now().isoformat(),
        "today": today.isoformat(),
        "week_start": week_start.isoformat(),
        "user": {
            "id": user.id,
            "username": user.username,
            "name": user.display_name or user.username,
            "first_name": user.first_name_display,
            "daily_goal_minutes": daily_goal,
        },
        "today_minutes": today_minutes,
        "today_goal_percent": min(100, round(today_minutes / daily_goal * 100)) if daily_goal else 0,
        "goal_met_today": goal_met_today,
        "streak_days": streak_days,
        "longest_streak": longest_streak,
        "week_minutes": week_minutes,
        "week_sessions": week_sessions,
        "weekly_target_minutes": weekly_target_minutes,
        "week_goal_percent": week_goal_percent,
        "total_minutes": total_minutes,
        "total_sessions": total_sessions,
        "daily_activity": daily_activity,
        "subjects": subject_stats,
        "tasks": tasks_payload,
        "library": library_payload,
        "exam_radar": exam_radar,
        "recent_sessions": recent_sessions,
        "recent_notes": recent_notes,
        "xp": total_xp,
        "level": level["level"],
        "level_title": level["title"],
        "xp_into_level": level["xp_into_level"],
        "xp_for_next_level": level["xp_for_next_level"],
        "level_progress_percent": level["level_progress_percent"],
        "badges": badges,
        "badges_earned": sum(1 for badge in badges if badge["earned"]),
    }
