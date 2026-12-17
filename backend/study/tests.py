from datetime import date, timedelta

from django.core.cache import cache
from django.test import TestCase
from django.urls import reverse
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase

from accounts.models import User
from coach.engine import build_recommendations
from library.models import Note, QuestionPaper
from study.models import StudySession, Subject, Task
from study.services import build_study_snapshot, compute_streaks, level_from_xp

PASSWORD = "HearthLight#2026"


class LevelRuleTests(TestCase):
    def test_level_one_starts_at_zero(self):
        info = level_from_xp(0)
        self.assertEqual(info["level"], 1)
        self.assertEqual(info["title"], "Spark")
        self.assertEqual(info["xp_for_next_level"], 250)

    def test_level_boundaries(self):
        self.assertEqual(level_from_xp(249)["level"], 1)
        self.assertEqual(level_from_xp(250)["level"], 2)
        self.assertEqual(level_from_xp(250)["title"], "Kindle")
        # Level 3 needs 250 + 500 = 750 XP; level 4 needs 750 + 750 = 1500 XP.
        self.assertEqual(level_from_xp(749)["level"], 2)
        self.assertEqual(level_from_xp(750)["level"], 3)
        self.assertEqual(level_from_xp(1499)["level"], 3)
        self.assertEqual(level_from_xp(1500)["level"], 4)
        self.assertEqual(level_from_xp(1500)["title"], "Hearth Keeper")

    def test_negative_xp_is_clamped(self):
        self.assertEqual(level_from_xp(-50)["xp"], 0)


class StreakRuleTests(TestCase):
    def test_no_activity(self):
        self.assertEqual(compute_streaks([], date(2026, 3, 10)), (0, 0))

    def test_streak_survives_until_end_of_today_without_todays_session(self):
        today = date(2026, 3, 10)
        days = [today - timedelta(days=offset) for offset in (1, 2, 3)]
        self.assertEqual(compute_streaks(days, today), (3, 3))

    def test_streak_breaks_after_a_missed_day(self):
        today = date(2026, 3, 10)
        days = [today - timedelta(days=offset) for offset in (0, 1, 3, 4, 5, 6)]
        self.assertEqual(compute_streaks(days, today), (2, 4))

    def test_duplicate_future_and_unsorted_dates_are_handled(self):
        today = date(2026, 3, 10)
        days = [today + timedelta(days=1), today, today, today - timedelta(days=1)]
        self.assertEqual(compute_streaks(days, today), (2, 2))


class StudyFixtureMixin:
    def make_user(self, username="maya", email=None):
        return User.objects.create_user(
            username=username,
            email=email or f"{username}@example.com",
            password=PASSWORD,
            display_name=username.title(),
            daily_goal_minutes=60,
        )


class SnapshotTests(StudyFixtureMixin, TestCase):
    def setUp(self):
        self.user = self.make_user()
        self.today = timezone.localdate()
        self.dsa = Subject.objects.create(
            user=self.user,
            name="Algorithms",
            color="#D9552B",
            target_minutes_per_week=200,
            exam_date=self.today + timedelta(days=5),
        )
        self.dbms = Subject.objects.create(
            user=self.user,
            name="Databases",
            color="#2F6690",
            target_minutes_per_week=100,
            exam_date=self.today + timedelta(days=2),
        )

    def test_empty_snapshot_is_safe(self):
        lonely = self.make_user("newcomer")
        snapshot = build_study_snapshot(lonely)
        self.assertEqual(snapshot["streak_days"], 0)
        self.assertEqual(snapshot["today_minutes"], 0)
        self.assertEqual(snapshot["xp"], 0)
        self.assertEqual(snapshot["level"], 1)
        self.assertEqual(snapshot["badges_earned"], 0)
        self.assertEqual(len(snapshot["daily_activity"]), 7)
        self.assertTrue(all(day["minutes"] == 0 for day in snapshot["daily_activity"]))
        # Onboarding nudges replace an empty dashboard.
        recs = build_recommendations(snapshot)
        self.assertTrue(any(rec["id"] == "onboarding-subject" for rec in recs))

    def test_snapshot_metrics_goal_and_streak(self):
        for offset, minutes in ((0, 40), (0, 20), (1, 35), (2, 30)):
            StudySession.objects.create(
                user=self.user, subject=self.dsa, duration_minutes=minutes,
                studied_on=self.today - timedelta(days=offset),
            )
        snapshot = build_study_snapshot(self.user, today=self.today)

        self.assertEqual(snapshot["today_minutes"], 60)
        self.assertTrue(snapshot["goal_met_today"])
        self.assertEqual(snapshot["today_goal_percent"], 100)
        self.assertEqual(snapshot["streak_days"], 3)
        self.assertEqual(snapshot["total_minutes"], 125)
        self.assertEqual(snapshot["total_sessions"], 4)
        # All sessions belong to Algorithms: 125 of a 200 minute target this week -> 62%.
        self.assertEqual(snapshot["week_minutes"], 125)
        self.assertEqual(snapshot["week_goal_percent"], 42)  # 125 of 300 combined target minutes
        self.assertEqual(snapshot["subjects"][0]["name"], "Algorithms")
        self.assertEqual(snapshot["subjects"][0]["week_minutes"], 125)
        self.assertEqual(snapshot["subjects"][0]["progress_percent"], 62)
        self.assertEqual(snapshot["subjects"][1]["week_minutes"], 0)
        self.assertEqual(snapshot["recent_sessions"][0]["subject_name"], "Algorithms")

    def test_week_goal_percent_is_clamped_and_sums_subject_targets(self):
        StudySession.objects.create(
            user=self.user, subject=self.dsa, duration_minutes=400, studied_on=self.today
        )
        snapshot = build_study_snapshot(self.user, today=self.today)
        self.assertEqual(snapshot["weekly_target_minutes"], 300)
        self.assertEqual(snapshot["week_goal_percent"], 100)
        algo = snapshot["subjects"][0]
        self.assertEqual(algo["progress_percent"], 100)
        self.assertGreaterEqual(algo["raw_progress_percent"], 100)

    def test_exam_radar_sorted_by_nearest_exam(self):
        snapshot = build_study_snapshot(self.user, today=self.today)
        radar = snapshot["exam_radar"]
        self.assertEqual([item["subject"] for item in radar], ["Databases", "Algorithms"])
        self.assertEqual(radar[0]["days_left"], 2)
        self.assertEqual(radar[1]["days_left"], 5)

    def test_task_signals_and_completion_tracking(self):
        Task.objects.create(
            user=self.user, subject=self.dsa, title="Late essay", due_date=self.today - timedelta(days=2)
        )
        Task.objects.create(user=self.user, subject=self.dsa, title="Today quiz", due_date=self.today)
        Task.objects.create(user=self.user, subject=self.dbms, title="Soon lab", due_date=self.today + timedelta(days=3))
        Task.objects.create(
            user=self.user, subject=self.dbms, title="Finished", status=Task.Status.DONE,
            due_date=self.today - timedelta(days=1), completed_at=timezone.now(),
        )
        snapshot = build_study_snapshot(self.user, today=self.today)
        tasks = snapshot["tasks"]
        self.assertEqual(tasks["total"], 4)
        self.assertEqual(tasks["pending"], 3)
        self.assertEqual(tasks["overdue"], 1)
        self.assertEqual(tasks["due_today"], 1)
        self.assertEqual(tasks["completed_total"], 1)
        self.assertEqual(tasks["completed_this_week"], 1)
        self.assertEqual(tasks["overdue_items"][0]["title"], "Late essay")
        self.assertEqual(tasks["overdue_items"][0]["days_overdue"], 2)
        self.assertEqual(tasks["due_soon"][0]["days_left"], 0)
        self.assertEqual(tasks["completion_rate"], 25)

    def test_xp_level_and_badges(self):
        StudySession.objects.create(user=self.user, subject=self.dsa, duration_minutes=50, studied_on=self.today)
        Task.objects.create(
            user=self.user, subject=self.dsa, title="Done", status=Task.Status.DONE, completed_at=timezone.now()
        )
        Note.objects.create(user=self.user, subject=self.dsa, title="Note 1", content="Body")
        QuestionPaper.objects.create(
            user=self.user, subject=self.dsa, title="Paper 2024", exam_year=2024, file="papers/x.pdf"
        )
        snapshot = build_study_snapshot(self.user, today=self.today)
        # 50 minutes + 1 task (15) + 1 note (10) + 1 paper (5) = 80 XP
        self.assertEqual(snapshot["xp"], 80)
        self.assertEqual(snapshot["level"], 1)
        self.assertEqual(snapshot["xp_into_level"], 80)
        self.assertEqual(snapshot["badges_earned"], 2)  # first_spark + deep_diver (50 >= 45)
        earned = {badge["id"] for badge in snapshot["badges"] if badge["earned"]}
        self.assertEqual(earned, {"first_spark", "deep_diver"})

    def test_subject_stats_count_related_library_and_tasks(self):
        Task.objects.create(user=self.user, subject=self.dsa, title="Open")
        Task.objects.create(user=self.user, subject=self.dsa, title="Closed", status=Task.Status.DONE)
        Note.objects.create(user=self.user, subject=self.dsa, title="N", content="x")
        QuestionPaper.objects.create(user=self.user, subject=self.dbms, title="P", exam_year=2023, file="papers/p.pdf")
        snapshot = build_study_snapshot(self.user, today=self.today)
        algo, db = snapshot["subjects"]
        self.assertEqual(algo["pending_tasks"], 1)
        self.assertEqual(algo["notes_count"], 1)
        self.assertEqual(algo["papers_count"], 0)
        self.assertEqual(db["papers_count"], 1)


class SubjectApiTests(StudyFixtureMixin, APITestCase):
    def setUp(self):
        cache.clear()
        self.user = self.make_user()
        self.other = self.make_user("other")
        self.client.force_authenticate(self.user)

    def test_create_subject_returns_metrics(self):
        response = self.client.post(
            reverse("subject-list"),
            {
                "name": "  Operating   Systems ",
                "color": "#2F6690",
                "description": "Processes and memory",
                "target_minutes_per_week": 240,
                "exam_date": (timezone.localdate() + timedelta(days=10)).isoformat(),
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data["name"], "Operating Systems")
        self.assertEqual(response.data["week_minutes"], 0)
        self.assertEqual(response.data["sessions_count"], 0)
        self.assertEqual(response.data["pending_tasks_count"], 0)
        self.assertEqual(response.data["days_to_exam"], 10)
        self.assertEqual(Subject.objects.get().user, self.user)

    def test_duplicate_subject_name_is_rejected_per_user(self):
        Subject.objects.create(user=self.user, name="Algorithms")
        response = self.client.post(reverse("subject-list"), {"name": "algorithms"}, format="json")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("name", response.data)
        # Another user may still use the same name.
        self.client.force_authenticate(self.other)
        ok = self.client.post(reverse("subject-list"), {"name": "Algorithms"}, format="json")
        self.assertEqual(ok.status_code, status.HTTP_201_CREATED)

    def test_past_exam_date_rejected_unless_unchanged(self):
        subject = Subject.objects.create(
            user=self.user, name="History", exam_date=timezone.localdate() - timedelta(days=3)
        )
        # An unchanged past date may be saved while editing the description.
        keep = self.client.patch(
            reverse("subject-detail", args=[subject.pk]),
            {"description": "Old exam", "exam_date": subject.exam_date.isoformat()},
            format="json",
        )
        self.assertEqual(keep.status_code, status.HTTP_200_OK)
        # A new past date is rejected.
        subject.exam_date = None
        subject.save()
        bad = self.client.patch(
            reverse("subject-detail", args=[subject.pk]),
            {"exam_date": (timezone.localdate() - timedelta(days=1)).isoformat()},
            format="json",
        )
        self.assertEqual(bad.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("exam_date", bad.data)

    def test_metrics_are_annotated_without_cross_join_inflation(self):
        subject = Subject.objects.create(user=self.user, name="Statistics", target_minutes_per_week=100)
        StudySession.objects.create(user=self.user, subject=subject, duration_minutes=50, studied_on=timezone.localdate())
        Task.objects.create(user=self.user, subject=subject, title="A")
        Task.objects.create(user=self.user, subject=subject, title="B", status=Task.Status.DONE)
        Note.objects.create(user=self.user, subject=subject, title="N", content="body")
        QuestionPaper.objects.create(user=self.user, subject=subject, title="P", exam_year=2024, file="papers/p.pdf")
        response = self.client.get(reverse("subject-detail", args=[subject.pk]))
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["week_minutes"], 50)
        self.assertEqual(response.data["sessions_count"], 1)
        self.assertEqual(response.data["pending_tasks_count"], 1)
        self.assertEqual(response.data["notes_count"], 1)
        self.assertEqual(response.data["papers_count"], 1)
        self.assertEqual(response.data["progress_percent"], 50)

    def test_subject_listing_is_isolated_and_searchable(self):
        Subject.objects.create(user=self.user, name="Algorithms")
        Subject.objects.create(user=self.user, name="Databases")
        Subject.objects.create(user=self.other, name="Algorithms for Others")
        listing = self.client.get(reverse("subject-list"))
        self.assertEqual(listing.status_code, status.HTTP_200_OK)
        self.assertEqual({row["name"] for row in listing.data}, {"Algorithms", "Databases"})
        filtered = self.client.get(reverse("subject-list"), {"search": "data"})
        self.assertEqual([row["name"] for row in filtered.data], ["Databases"])

    def test_color_validation(self):
        response = self.client.post(reverse("subject-list"), {"name": "Art", "color": "red"}, format="json")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("color", response.data)

    def test_subject_requires_authentication(self):
        self.client.force_authenticate(None)
        self.assertEqual(self.client.get(reverse("subject-list")).status_code, status.HTTP_401_UNAUTHORIZED)


class SessionApiTests(StudyFixtureMixin, APITestCase):
    def setUp(self):
        cache.clear()
        self.user = self.make_user()
        self.other = self.make_user("other")
        self.subject = Subject.objects.create(user=self.user, name="Algorithms")
        self.other_subject = Subject.objects.create(user=self.other, name="Algorithms")
        self.client.force_authenticate(self.user)

    def test_log_session(self):
        response = self.client.post(
            reverse("session-list"),
            {
                "subject": self.subject.pk,
                "duration_minutes": 40,
                "studied_on": timezone.localdate().isoformat(),
                "focus_rating": 4,
                "session_type": "practice",
                "notes": "Graphs",
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data["subject_name"], "Algorithms")
        self.assertEqual(self.subject.sessions.get().user, self.user)

    def test_cannot_use_another_users_subject(self):
        response = self.client.post(
            reverse("session-list"), {"subject": self.other_subject.pk, "duration_minutes": 20}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("subject", response.data)

    def test_future_study_date_is_rejected(self):
        response = self.client.post(
            reverse("session-list"),
            {"subject": self.subject.pk, "duration_minutes": 20, "studied_on": (timezone.localdate() + timedelta(days=1)).isoformat()},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("studied_on", response.data)

    def test_duration_and_focus_bounds(self):
        too_long = self.client.post(
            reverse("session-list"), {"subject": self.subject.pk, "duration_minutes": 601}, format="json"
        )
        zero = self.client.post(
            reverse("session-list"), {"subject": self.subject.pk, "duration_minutes": 0}, format="json"
        )
        bad_focus = self.client.post(
            reverse("session-list"), {"subject": self.subject.pk, "duration_minutes": 25, "focus_rating": 9}, format="json"
        )
        self.assertEqual(too_long.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(zero.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(bad_focus.status_code, status.HTTP_400_BAD_REQUEST)

    def test_filtering_and_isolation(self):
        StudySession.objects.create(user=self.user, subject=self.subject, duration_minutes=30, studied_on=date(2026, 1, 5))
        StudySession.objects.create(user=self.user, subject=self.subject, duration_minutes=30, studied_on=date(2026, 2, 5))
        StudySession.objects.create(user=self.other, subject=self.other_subject, duration_minutes=30, studied_on=date(2026, 2, 5))
        response = self.client.get(reverse("session-list"), {"from": "2026-02-01", "to": "2026-02-28"})
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(response.data), 1)
        self.assertEqual(response.data[0]["studied_on"], "2026-02-05")

    def test_other_users_session_is_not_found(self):
        session = StudySession.objects.create(user=self.other, subject=self.other_subject, duration_minutes=30)
        response = self.client.get(reverse("session-detail", args=[session.pk]))
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)


class TaskApiTests(StudyFixtureMixin, APITestCase):
    def setUp(self):
        cache.clear()
        self.user = self.make_user()
        self.other = self.make_user("other")
        self.subject = Subject.objects.create(user=self.user, name="Algorithms")
        self.client.force_authenticate(self.user)

    def test_create_task_defaults(self):
        response = self.client.post(reverse("task-list"), {"title": "  Solve   two pointers "}, format="json")
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data["title"], "Solve two pointers")
        self.assertEqual(response.data["status"], "todo")
        self.assertEqual(response.data["priority"], "medium")
        self.assertEqual(response.data["estimated_minutes"], 30)
        self.assertIsNone(response.data["completed_at"])
        self.assertFalse(response.data["is_overdue"])

    def test_completion_timestamp_is_set_and_cleared(self):
        created = self.client.post(reverse("task-list"), {"title": "Essay", "subject": self.subject.pk}, format="json")
        pk = created.data["id"]
        done = self.client.patch(reverse("task-detail", args=[pk]), {"status": "done"}, format="json")
        self.assertEqual(done.status_code, status.HTTP_200_OK)
        self.assertIsNotNone(done.data["completed_at"])
        reopened = self.client.patch(reverse("task-detail", args=[pk]), {"status": "in_progress"}, format="json")
        self.assertIsNone(reopened.data["completed_at"])

    def test_creating_task_as_done_sets_timestamp(self):
        response = self.client.post(reverse("task-list"), {"title": "Already done", "status": "done"}, format="json")
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertIsNotNone(response.data["completed_at"])

    def test_cannot_link_another_users_subject(self):
        foreign = Subject.objects.create(user=self.other, name="Foreign")
        response = self.client.post(reverse("task-list"), {"title": "Sneaky", "subject": foreign.pk}, format="json")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("subject", response.data)

    def test_overdue_flag_and_due_filters(self):
        today = timezone.localdate()
        late = Task.objects.create(user=self.user, title="Late", due_date=today - timedelta(days=1))
        Task.objects.create(user=self.user, title="Today", due_date=today)
        Task.objects.create(user=self.user, title="Week", due_date=today + timedelta(days=3))
        Task.objects.create(user=self.user, title="Later", due_date=today + timedelta(days=20))
        Task.objects.create(user=self.user, title="Done late", status=Task.Status.DONE, due_date=today - timedelta(days=4))
        Task.objects.create(user=self.other, title="Other late", due_date=today - timedelta(days=1))

        detail = self.client.get(reverse("task-detail", args=[late.pk]))
        self.assertTrue(detail.data["is_overdue"])

        overdue = self.client.get(reverse("task-list"), {"due": "overdue"})
        self.assertEqual([row["title"] for row in overdue.data], ["Late"])
        today_rows = self.client.get(reverse("task-list"), {"due": "today"})
        self.assertEqual([row["title"] for row in today_rows.data], ["Today"])
        week_rows = self.client.get(reverse("task-list"), {"due": "week"})
        self.assertEqual({row["title"] for row in week_rows.data}, {"Today", "Week"})

    def test_open_filter_and_ordering(self):
        today = timezone.localdate()
        Task.objects.create(user=self.user, title="Done", status=Task.Status.DONE)
        Task.objects.create(user=self.user, title="No date")
        Task.objects.create(user=self.user, title="Later", due_date=today + timedelta(days=2))
        Task.objects.create(user=self.user, title="Urgent", due_date=today, priority="high")
        open_rows = self.client.get(reverse("task-list"), {"status": "open"})
        self.assertEqual([row["title"] for row in open_rows.data], ["Urgent", "Later", "No date"])

    def test_priority_due_and_search_filters(self):
        today = timezone.localdate()
        Task.objects.create(user=self.user, title="High priority essay", priority="high", due_date=today)
        Task.objects.create(user=self.user, title="Low priority reading", priority="low", subject=self.subject)
        high = self.client.get(reverse("task-list"), {"priority": "high"})
        self.assertEqual([row["title"] for row in high.data], ["High priority essay"])
        by_subject = self.client.get(reverse("task-list"), {"subject": self.subject.pk})
        self.assertEqual([row["title"] for row in by_subject.data], ["Low priority reading"])
        by_search = self.client.get(reverse("task-list"), {"search": "ESSAY"})
        self.assertEqual([row["title"] for row in by_search.data], ["High priority essay"])


class DashboardAndSearchApiTests(StudyFixtureMixin, APITestCase):
    def setUp(self):
        cache.clear()
        self.user = self.make_user()
        self.other = self.make_user("other")
        self.dsa = Subject.objects.create(user=self.user, name="Algorithms", description="Graphs and greedy")
        self.client.force_authenticate(self.user)

    def test_dashboard_combines_snapshot_and_recommendations(self):
        StudySession.objects.create(user=self.user, subject=self.dsa, duration_minutes=30)
        response = self.client.get(reverse("dashboard"))
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        for key in (
            "today_minutes", "streak_days", "daily_activity", "subjects", "tasks", "library",
            "exam_radar", "level", "badges", "xp", "recommendations", "recommendation_source",
        ):
            self.assertIn(key, response.data)
        self.assertEqual(response.data["today_minutes"], 30)
        self.assertEqual(response.data["recommendation_source"], "rules")
        self.assertTrue(response.data["recommendations"])
        for item in response.data["recommendations"]:
            self.assertIn("title", item)
            self.assertIn("action_route", item)

    def test_dashboard_requires_auth(self):
        self.client.force_authenticate(None)
        self.assertEqual(self.client.get(reverse("dashboard")).status_code, status.HTTP_401_UNAUTHORIZED)

    def test_search_short_query_returns_hint(self):
        response = self.client.get(reverse("search"), {"q": "a"})
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["total"], 0)
        self.assertIn("detail", response.data)

    def test_search_groups_and_links(self):
        Task.objects.create(user=self.user, title="Graph traversal worksheet", due_date=timezone.localdate())
        Note.objects.create(user=self.user, subject=self.dsa, title="Graph notes", content="BFS and DFS")
        QuestionPaper.objects.create(
            user=self.user, subject=self.dsa, title="Graph paper 2024", exam_year=2024, file="papers/g.pdf"
        )
        response = self.client.get(reverse("search"), {"q": "graph"})
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        groups = response.data["groups"]
        self.assertEqual(response.data["total"], 4)
        self.assertEqual(groups["subjects"][0]["route"], f"/subjects?focus={self.dsa.pk}")
        self.assertIn("/tasks?focus=", groups["tasks"][0]["route"])
        self.assertIn("/library?tab=notes&focus=", groups["notes"][0]["route"])
        self.assertIn("/library?tab=papers&focus=", groups["papers"][0]["route"])
        self.assertEqual(groups["tasks"][0]["meta"], "Due today")

    def test_search_respects_ownership(self):
        Task.objects.create(user=self.other, title="Graph secret")
        Note.objects.create(user=self.other, title="Graph secret note", content="x")
        response = self.client.get(reverse("search"), {"q": "graph"})
        self.assertEqual(response.data["total"], 1)  # only the user's own "Algorithms" subject
        self.assertEqual(response.data["groups"]["subjects"][0]["title"], "Algorithms")
        self.assertEqual(response.data["groups"]["tasks"], [])
        self.assertEqual(response.data["groups"]["notes"], [])

    def test_search_matches_paper_year(self):
        QuestionPaper.objects.create(
            user=self.user, subject=self.dsa, title="End sem", exam_year=2022, file="papers/end.pdf"
        )
        response = self.client.get(reverse("search"), {"q": "2022"})
        self.assertEqual(len(response.data["groups"]["papers"]), 1)
