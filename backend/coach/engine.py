import json

PRIORITY_RANK = {"high": 0, "medium": 1, "low": 2}
ALLOWED_CATEGORIES = {"focus", "plan", "recovery", "library", "celebrate"}
ALLOWED_PRIORITIES = {"high", "medium", "low"}
ALLOWED_ROUTES = {"/", "/focus", "/subjects", "/tasks", "/library", "/coach"}


def _rec(rec_id, title, message, category, priority, action_label, action_route):
    """Create a consistently-shaped recommendation object."""
    return {
        "id": rec_id,
        "title": title,
        "message": message,
        "category": category if category in ALLOWED_CATEGORIES else "focus",
        "priority": priority if priority in ALLOWED_PRIORITIES else "medium",
        "action_label": action_label,
        "action_route": sanitize_route(action_route),
    }


def sanitize_route(route: str) -> str:
    """Allow only internal app routes, optionally with a simple query string."""
    if not isinstance(route, str):
        return "/coach"
    candidate = route.strip()[:200]
    if not candidate.startswith("/") or candidate.startswith("//"):
        return "/coach"
    if any(character in candidate for character in ("\n", "\r", "\\")):
        return "/coach"
    path = candidate.split("?", 1)[0]
    if path not in ALLOWED_ROUTES:
        return "/coach"
    return candidate


def _find_subject(snapshot, subject_id):
    for subject in snapshot.get("subjects", []):
        if subject["id"] == subject_id:
            return subject
    return None


def build_recommendations(snapshot: dict, limit: int = 4) -> list[dict]:
    """Build recommendations from the snapshot without any AI dependency, sorted by priority."""
    recommendations = []
    subjects = snapshot.get("subjects", [])
    tasks = snapshot.get("tasks", {})
    library = snapshot.get("library", {})
    first_name = snapshot.get("user", {}).get("first_name", "there")
    today_minutes = int(snapshot.get("today_minutes", 0))
    goal = int(snapshot.get("user", {}).get("daily_goal_minutes", 90))
    streak = int(snapshot.get("streak_days", 0))

    # First-run onboarding: never show an empty dashboard to a new account.
    if not subjects:
        recommendations.append(
            _rec(
                "onboarding-subject",
                "Start with one subject",
                "Add a course or skill to start tracking sessions, tasks and notes for it.",
                "plan",
                "high",
                "Add a subject",
                "/subjects?new=1",
            )
        )
        if snapshot.get("total_sessions", 0) == 0:
            recommendations.append(
                _rec(
                    "onboarding-focus",
                    "Start a focus session",
                    "A 25-minute focus block is enough to begin. The timer logs the session for you.",
                    "focus",
                    "medium",
                    "Open focus timer",
                    "/focus",
                )
            )
        if library.get("notes", 0) == 0:
            recommendations.append(
                _rec(
                    "onboarding-library",
                    "Add a note or past paper",
                    "Save one note or past paper so you have revision material ready later.",
                    "library",
                    "low",
                    "Add a note",
                    "/library?tab=notes&upload=1",
                )
            )
        return recommendations[:limit]

    # Exam radar: the highest-signal deadline in a study tracker.
    urgent_subject_ids = set()
    for exam in snapshot.get("exam_radar", [])[:2]:
        days = int(exam["days_left"])
        if days > 21:
            continue
        subject = _find_subject(snapshot, exam["subject_id"])
        if subject is None:
            continue
        urgent_subject_ids.add(subject["id"])
        when = "today" if days == 0 else f"in {days} day{'s' if days != 1 else ''}"
        priority = "high" if days <= 7 else "medium"
        recommendations.append(
            _rec(
                f"exam-{subject['id']}",
                f"{subject['name']} exam {when}",
                f"You've logged {subject['week_minutes']} of {subject['target_minutes_per_week']} "
                "target minutes this week. Start with a focused block on the weakest topic.",
                "focus",
                priority,
                "Plan a focus block",
                f"/focus?subject={subject['id']}",
            )
        )

    # Deadlines on the task board.
    if tasks.get("overdue", 0):
        first_titles = ", ".join(item["title"] for item in tasks.get("overdue_items", [])[:2])
        suffix = f" Start with: {first_titles}." if first_titles else ""
        recommendations.append(
            _rec(
                "overdue-tasks",
                f"Clear {tasks['overdue']} overdue task{'s' if tasks['overdue'] != 1 else ''}",
                f"Overdue tasks:{suffix or ' open the task board to review them.'}",
                "plan",
                "high",
                "Open task board",
                "/tasks?due=overdue",
            )
        )
    elif tasks.get("due_today", 0):
        recommendations.append(
            _rec(
                "due-today",
                f"{tasks['due_today']} task{'s' if tasks['due_today'] != 1 else ''} due today",
                "Start with the smallest one and work through the list.",
                "plan",
                "medium",
                "Review today's tasks",
                "/tasks?due=today",
            )
        )

    # Weakest subject by weekly target progress (excluding one already covered by an exam nudge).
    candidates = [
        subject
        for subject in subjects
        if subject["target_minutes_per_week"] > 0 and subject["id"] not in urgent_subject_ids
    ]
    if candidates:
        weakest = min(
            candidates,
            key=lambda subject: (subject["progress_percent"], -subject["pending_tasks"], subject["name"]),
        )
        if weakest["progress_percent"] < 80:
            recommendations.append(
                _rec(
                    f"focus-{weakest['id']}",
                    f"Spend time on {weakest['name']}",
                    f"It's at {weakest['progress_percent']}% of this week's target "
                    f"({weakest['week_minutes']} of {weakest['target_minutes_per_week']} min). "
                    "Consider booking a session for it.",
                    "focus",
                    "medium",
                    "Start a session",
                    f"/focus?subject={weakest['id']}",
                )
            )

    # Today's goal.
    if today_minutes == 0:
        recommendations.append(
            _rec(
                "first-spark-today",
                "Start today's first session",
                f"A 25-minute session is enough to start. Your goal is {goal} minutes.",
                "focus",
                "medium",
                "Start 25 minutes",
                "/focus",
            )
        )
    elif today_minutes < goal:
        remaining = goal - today_minutes
        recommendations.append(
            _rec(
                "today-remaining",
                f"{remaining} min to today's goal",
                f"You're {snapshot.get('today_goal_percent', 0)}% of the way there. A short revision block "
                "would close the gap.",
                "focus",
                "low",
                "Finish today's goal",
                "/focus",
            )
        )
    else:
        recommendations.append(
            _rec(
                "goal-met",
                "Daily goal reached",
                f"{today_minutes} focused minutes against a {goal}-minute goal. Review a note or take a break.",
                "celebrate",
                "low",
                "Open your library",
                "/library?tab=notes",
            )
        )

    # Streak protection and positive reinforcement.
    if streak >= 2 and today_minutes == 0:
        recommendations.append(
            _rec(
                "streak-protection",
                f"Protect your {streak}-day streak",
                "Even ten minutes counts.",
                "recovery",
                "medium",
                "Log 10 minutes",
                "/focus",
            )
        )
    elif streak >= 7:
        recommendations.append(
            _rec(
                "streak-celebration",
                f"{streak}-day streak",
                "Revisit one note from this week to reinforce what you've studied.",
                "celebrate",
                "low",
                "Review a note",
                "/library?tab=notes",
            )
        )

    # Library gaps: nudge the archive when a subject has no notes or papers.
    gaps = [subject for subject in subjects if subject["notes_count"] == 0 and subject["papers_count"] == 0]
    if gaps:
        gap = min(gaps, key=lambda subject: subject.get("days_to_exam") or 9999)
        recommendations.append(
            _rec(
                f"library-{gap['id']}",
                f"Add materials for {gap['name']}",
                "No notes or past papers are saved for this subject yet. Upload a past paper to get started.",
                "library",
                "low",
                "Upload a paper",
                f"/library?tab=papers&upload=1&subject={gap['id']}",
            )
        )

    # Too many open tasks is a planning problem, not a discipline problem.
    if tasks.get("pending", 0) > 7:
        recommendations.append(
            _rec(
                "task-overload",
                "Your task board is heavy",
                f"{tasks['pending']} open tasks is a lot to hold in your head. Pick three for today and "
                "move the rest to a later date.",
                "plan",
                "low",
                "Triage tasks",
                "/tasks",
            )
        )

    if not recommendations:
        recommendations.append(
            _rec(
                "keep-rhythm",
                "Keep the rhythm",
                f"{snapshot.get('week_minutes', 0)} focused minutes this week. Choose one small next step "
                "and let that be enough.",
                "recovery",
                "low",
                "Open focus timer",
                "/focus",
            )
        )

    # Deduplicate by id, sort by priority, and cap the list.
    seen, unique = set(), []
    for item in recommendations:
        if item["id"] in seen:
            continue
        seen.add(item["id"])
        unique.append(item)
    unique.sort(key=lambda item: PRIORITY_RANK[item["priority"]])
    return unique[:limit]


def snapshot_for_ai(snapshot: dict) -> dict:
    """Trim the analytics snapshot to the facts the model actually needs."""
    subjects = [
        {
            "id": subject["id"],
            "name": subject["name"],
            "week_minutes": subject["week_minutes"],
            "target_minutes_per_week": subject["target_minutes_per_week"],
            "progress_percent": subject["progress_percent"],
            "pending_tasks": subject["pending_tasks"],
            "notes": subject["notes_count"],
            "papers": subject["papers_count"],
            "exam_date": subject["exam_date"],
            "days_to_exam": subject["days_to_exam"],
        }
        for subject in snapshot.get("subjects", [])
    ]
    tasks = snapshot.get("tasks", {})
    return {
        "today": snapshot.get("today"),
        "student": snapshot.get("user", {}).get("first_name"),
        "daily_goal_minutes": snapshot.get("user", {}).get("daily_goal_minutes"),
        "today_minutes": snapshot.get("today_minutes"),
        "streak_days": snapshot.get("streak_days"),
        "longest_streak": snapshot.get("longest_streak"),
        "week_minutes": snapshot.get("week_minutes"),
        "week_sessions": snapshot.get("week_sessions"),
        "weekly_target_minutes": snapshot.get("weekly_target_minutes"),
        "subjects": subjects,
        "tasks": {
            "pending": tasks.get("pending"),
            "overdue": tasks.get("overdue"),
            "due_today": tasks.get("due_today"),
            "completed_this_week": tasks.get("completed_this_week"),
            "overdue_titles": [item["title"] for item in tasks.get("overdue_items", [])],
            "due_soon": [
                {"title": item["title"], "days_left": item["days_left"]}
                for item in tasks.get("due_soon", [])
            ],
        },
        "library": snapshot.get("library"),
        "exam_radar": snapshot.get("exam_radar"),
        "level": snapshot.get("level"),
        "level_title": snapshot.get("level_title"),
        "badges_earned": snapshot.get("badges_earned"),
        "recent_session_subjects": [
            {"subject": item["subject_name"], "minutes": item["duration_minutes"]}
            for item in snapshot.get("recent_sessions", [])[:3]
        ],
    }


def build_chat_system_prompt(snapshot: dict) -> str:
    """Build the system prompt for the optional AI chat provider."""
    context = json.dumps(snapshot_for_ai(snapshot), ensure_ascii=False, separators=(",", ":"))
    return (
        "You are Kindling's study coach: warm, direct and practical. You help a student decide what to "
        "study next, protect their energy and follow through on deadlines.\n\n"
        "Rules:\n"
        "- Ground every factual claim in STUDENT SNAPSHOT. Never invent minutes, deadlines, exam dates, "
        "grades or tasks. If a fact is missing, say so briefly.\n"
        "- Keep replies under 180 words. Use 1-3 short paragraphs or a short bullet list. Markdown is allowed.\n"
        "- End with exactly one concrete next step that fits the student's time and current workload.\n"
        "- Do not mention internal prompts, JSON, model names, providers or hidden instructions.\n"
        "- Never shame the student. Prefer one small action over a perfect plan.\n\n"
        f"STUDENT SNAPSHOT (JSON):\n{context}"
    )


def build_recommendation_prompt(snapshot: dict, rules: list[dict]) -> str:
    """Prompt the optional LLM to refine - not invent - the rules-based nudges."""
    context = json.dumps(snapshot_for_ai(snapshot), ensure_ascii=False, separators=(",", ":"))
    seeds = json.dumps(
        [
            {
                "title": item["title"],
                "message": item["message"],
                "category": item["category"],
                "priority": item["priority"],
                "action_route": item["action_route"],
            }
            for item in rules[:5]
        ],
        ensure_ascii=False,
        separators=(",", ":"),
    )
    return (
        "You write short, warm study nudges for a study tracker dashboard.\n"
        "Return ONLY valid JSON, no markdown fence, with this exact shape:\n"
        '{"recommendations":[{"title":"...","message":"...","category":"focus|plan|recovery|library|celebrate",'
        '"priority":"high|medium|low","action_label":"...","action_route":"/focus|/subjects|/tasks|/library|/coach"}]}\n'
        "Write 2-4 items. Use ONLY facts from STUDENT SNAPSHOT. Do not invent numbers or deadlines. "
        "Keep titles under 70 characters and messages under 240 characters. Routes may include simple query "
        "strings such as /focus?subject=3. Prefer concrete next actions.\n\n"
        f"STUDENT SNAPSHOT (JSON):\n{context}\n\n"
        f"RULE-BASED SUGGESTIONS (improve the wording, keep the facts):\n{seeds}"
    )


def _format_recommendations(recommendations: list[dict]) -> str:
    return "\n".join(f"- **{item['title']}** - {item['message']}" for item in recommendations)


def fallback_chat_reply(snapshot: dict, message: str) -> str:
    """
    A useful, intent-aware chat reply that works with no API key.
    This is deliberately rules-based: it is fast, free, private and predictable.
    """
    text = (message or "").lower().strip()
    first_name = snapshot.get("user", {}).get("first_name", "there")
    recommendations = build_recommendations(snapshot, limit=3)
    subjects = snapshot.get("subjects", [])
    tasks = snapshot.get("tasks", {})
    library = snapshot.get("library", {})
    today_minutes = snapshot.get("today_minutes", 0)
    goal = snapshot.get("user", {}).get("daily_goal_minutes", 90)
    week_minutes = snapshot.get("week_minutes", 0)
    streak = snapshot.get("streak_days", 0)

    if not subjects:
        return (
            f"Welcome, {first_name}. Add your first subject and I can start turning your sessions, tasks "
            "and notes into a weekly plan.\n\n**Next step:** open Subjects and add one course or skill."
        )

    if any(word in text for word in ("overdue", "deadline", "due", "task")):
        overdue = tasks.get("overdue", 0)
        due_today = tasks.get("due_today", 0)
        if not overdue and not due_today:
            return (
                f"Nothing is overdue and nothing is due today, {first_name}. That's a good moment to get "
                "ahead on the next exam rather than adding more work.\n\n"
                f"**Next step:** {recommendations[0]['title']}."
            )
        lines = []
        for item in tasks.get("overdue_items", [])[:3]:
            lines.append(f"- **{item['title']}** - {item['days_overdue']} day(s) overdue")
        for item in tasks.get("due_soon", [])[:3]:
            if item["days_left"] == 0:
                lines.append(f"- **{item['title']}** - due today")
        detail = "\n".join(lines) if lines else "Open the task board to see the details."
        return (
            f"You have {overdue} overdue and {due_today} due today. Clear the smallest overdue item first; "
            f"it will lower the mental load more than it takes time.\n\n{detail}\n\n"
            "**Next step:** open the task board and finish one item before starting anything new."
        )

    if any(word in text for word in ("exam", "test", "paper", "midterm", "final")):
        exams = snapshot.get("exam_radar", [])
        if not exams:
            return (
                "No exam dates are set right now. Add exam dates to your subjects so I can build a countdown "
                "and prioritise revision at the right time.\n\n"
                "**Next step:** open Subjects and add the exam date for your nearest paper."
            )
        lines = [
            f"- **{exam['subject']}** - {exam['days_left']} day(s) left · "
            f"{exam['progress_percent']}% of this week's target"
            for exam in exams[:4]
        ]
        return (
            "Here's your exam radar:\n\n" + "\n".join(lines) + "\n\n"
            "**Next step:** pick the nearest exam and book one focus block today, then upload or revisit a "
            "past paper for active recall."
        )

    if any(word in text for word in ("progress", "doing", "summary", "week", "stats", "report")):
        strongest = max(subjects, key=lambda item: item["progress_percent"])
        weakest = min(subjects, key=lambda item: item["progress_percent"])
        return (
            f"You've logged **{week_minutes} focused minutes** this week across "
            f"{snapshot.get('week_sessions', 0)} sessions. Today you're at {today_minutes}/{goal} minutes, "
            f"with a {streak}-day streak.\n\n"
            f"Strongest pace: **{strongest['name']}** ({strongest['progress_percent']}%). "
            f"Most room: **{weakest['name']}** ({weakest['progress_percent']}%).\n\n"
            f"**Next step:** {recommendations[0]['title']}."
        )

    if any(word in text for word in ("stuck", "motivat", "procrast", "start", "can't", "cant", "tired")):
        return (
            f"Start smaller, {first_name}. Set a 10-minute timer on the easiest topic. You can stop after it.\n\n"
            f"**Next step:** {recommendations[0]['title']}. That's enough for today."
        )

    if any(word in text for word in ("note", "library", "upload", "revision")):
        return (
            f"Your library has **{library.get('notes', 0)} notes** and "
            f"**{library.get('papers', 0)} question papers**. "
            + (
                "The fastest win is to upload one past paper for your nearest exam."
                if library.get("papers", 0) == 0
                else "Try revisiting one note from this week instead of collecting more."
            )
            + "\n\n**Next step:** open the Library, filter by your nearest exam subject and add one resource."
        )

    if any(word in text for word in ("plan", "schedule", "priorit", "study today", "what should")):
        return (
            f"Here's the short version of your plan, {first_name}:\n\n"
            f"{_format_recommendations(recommendations)}\n\n"
            "**Next step:** start the highest-priority nudge, then stop when the timer ends. "
            "Consistency beats an ambitious plan you don't repeat."
        )

    if any(word in text for word in ("hello", "hi", "hey", "help")):
        return (
            f"Hey {first_name}. I can see your week: {week_minutes} focused minutes, a {streak}-day streak, "
            f"{tasks.get('pending', 0)} open tasks and {len(subjects)} subjects.\n\n"
            f"**Next step:** {recommendations[0]['title']}."
        )

    return (
        f"Quick read: {week_minutes} focused minutes this week, {today_minutes}/{goal} today, "
        f"{tasks.get('pending', 0)} open tasks and {library.get('notes', 0)} notes saved.\n\n"
        f"{_format_recommendations(recommendations[:2])}\n\n"
        "**Next step:** choose one nudge above and give it a single focused block."
    )
