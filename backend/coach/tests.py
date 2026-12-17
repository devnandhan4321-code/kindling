import json
from datetime import timedelta
from unittest.mock import patch

from django.core.cache import cache
from django.test import SimpleTestCase, override_settings
from django.urls import reverse
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase
from rest_framework.throttling import ScopedRateThrottle

from accounts.models import User
from coach import ai as ai_module
from coach.ai import (
    _clean_ai_recommendations,
    _normalise_messages,
    _parse_json_object,
    get_ai_config,
    get_ai_status,
)
from coach.engine import (
    build_recommendations,
    fallback_chat_reply,
    sanitize_route,
    snapshot_for_ai,
)
from coach.models import ChatMessage, Conversation
from study.models import StudySession, Subject, Task
from study.services import build_study_snapshot

PASSWORD = "HearthLight#2026"


def make_snapshot(**overrides):
    """A compact snapshot shaped like build_study_snapshot's output for pure engine tests."""
    base = {
        "user": {"first_name": "Maya", "daily_goal_minutes": 90},
        "today_minutes": 0,
        "today_goal_percent": 0,
        "streak_days": 0,
        "week_minutes": 0,
        "week_sessions": 0,
        "total_sessions": 0,
        "subjects": [],
        "tasks": {
            "pending": 0, "overdue": 0, "due_today": 0,
            "overdue_items": [], "due_soon": [],
        },
        "library": {"notes": 0, "papers": 0},
        "exam_radar": [],
    }
    base.update(overrides)
    return base


class RulesEngineTests(SimpleTestCase):
    def test_onboarding_when_there_are_no_subjects(self):
        recs = build_recommendations(make_snapshot())
        ids = [rec["id"] for rec in recs]
        self.assertEqual(ids[0], "onboarding-subject")
        self.assertIn("onboarding-focus", ids)
        self.assertIn("onboarding-library", ids)
        self.assertTrue(all(rec["action_route"].startswith("/") for rec in recs))

    def test_overdue_tasks_get_highest_priority_and_are_named(self):
        snapshot = make_snapshot(
            subjects=[{
                "id": 1, "name": "Algorithms", "target_minutes_per_week": 200, "week_minutes": 20,
                "progress_percent": 10, "pending_tasks": 2, "notes_count": 1, "papers_count": 1,
                "days_to_exam": None,
            }],
            tasks={
                "pending": 3, "overdue": 2, "due_today": 0,
                "overdue_items": [{"title": "Late essay"}, {"title": "Late quiz"}], "due_soon": [],
            },
            today_minutes=30,
        )
        recs = build_recommendations(snapshot)
        self.assertEqual(recs[0]["id"], "overdue-tasks")
        self.assertEqual(recs[0]["priority"], "high")
        self.assertIn("Late essay", recs[0]["message"])
        self.assertIn("overdue", recs[0]["action_route"])

    def test_exam_countdown_and_goal_nudges(self):
        snapshot = make_snapshot(
            subjects=[{
                "id": 7, "name": "Databases", "target_minutes_per_week": 180, "week_minutes": 90,
                "progress_percent": 50, "pending_tasks": 0, "notes_count": 1, "papers_count": 1,
                "days_to_exam": 3,
            }],
            exam_radar=[{"subject_id": 7, "subject": "Databases", "days_left": 3, "progress_percent": 50}],
            today_minutes=30,
        )
        recs = build_recommendations(snapshot)
        exam = next(rec for rec in recs if rec["id"] == "exam-7")
        self.assertEqual(exam["priority"], "high")
        self.assertIn("in 3 days", exam["title"])
        self.assertIn("subject=7", exam["action_route"])
        self.assertTrue(any(rec["id"] == "today-remaining" for rec in recs))
        self.assertFalse(any(rec["id"] == "focus-7" for rec in recs))  # not duplicated for the exam subject

    def test_goal_met_and_streak_protection(self):
        unmet_streak = make_snapshot(
            subjects=[{"id": 1, "name": "Maths", "target_minutes_per_week": 100, "week_minutes": 100,
                       "progress_percent": 100, "pending_tasks": 0, "notes_count": 1, "papers_count": 1,
                       "days_to_exam": None}],
            streak_days=4, today_minutes=0,
        )
        recs = build_recommendations(unmet_streak)
        self.assertTrue(any(rec["id"] == "streak-protection" for rec in recs))
        self.assertTrue(any(rec["id"] == "first-spark-today" for rec in recs))

        met = make_snapshot(
            subjects=[{"id": 1, "name": "Maths", "target_minutes_per_week": 100, "week_minutes": 100,
                       "progress_percent": 100, "pending_tasks": 0, "notes_count": 1, "papers_count": 1,
                       "days_to_exam": None}],
            streak_days=8, today_minutes=120,
        )
        recs = build_recommendations(met)
        ids = [rec["id"] for rec in recs]
        self.assertIn("goal-met", ids)
        self.assertIn("streak-celebration", ids)
        self.assertNotIn("streak-protection", ids)

    def test_library_gap_and_task_overload(self):
        snapshot = make_snapshot(
            subjects=[{"id": 2, "name": "Physics", "target_minutes_per_week": 50, "week_minutes": 50,
                       "progress_percent": 100, "pending_tasks": 0, "notes_count": 0, "papers_count": 0,
                       "days_to_exam": 40}],
            tasks={"pending": 9, "overdue": 0, "due_today": 0, "overdue_items": [], "due_soon": []},
            today_minutes=95,
        )
        recs = build_recommendations(snapshot, limit=10)
        ids = [rec["id"] for rec in recs]
        self.assertIn("library-2", ids)
        self.assertIn("task-overload", ids)
        gap = next(rec for rec in recs if rec["id"] == "library-2")
        self.assertIn("subject=2", gap["action_route"])

    def test_limit_and_priority_sorting(self):
        snapshot = make_snapshot(
            subjects=[{"id": 1, "name": "Maths", "target_minutes_per_week": 100, "week_minutes": 0,
                       "progress_percent": 0, "pending_tasks": 0, "notes_count": 1, "papers_count": 1,
                       "days_to_exam": 2}],
            exam_radar=[{"subject_id": 1, "subject": "Maths", "days_left": 2, "progress_percent": 0}],
            tasks={"pending": 2, "overdue": 1, "due_today": 0, "overdue_items": [{"title": "Essay"}], "due_soon": []},
            today_minutes=10,
        )
        recs = build_recommendations(snapshot, limit=2)
        self.assertEqual(len(recs), 2)
        self.assertEqual([rec["priority"] for rec in recs], ["high", "high"])
        all_recs = build_recommendations(snapshot, limit=10)
        ranks = {"high": 0, "medium": 1, "low": 2}
        self.assertEqual([ranks[r["priority"]] for r in all_recs], sorted(ranks[r["priority"]] for r in all_recs))
        self.assertEqual(len({rec["id"] for rec in all_recs}), len(all_recs))

    def test_sanitize_route_blocks_unsafe_targets(self):
        self.assertEqual(sanitize_route("/focus?subject=3"), "/focus?subject=3")
        self.assertEqual(sanitize_route("/subjects?new=1"), "/subjects?new=1")
        self.assertEqual(sanitize_route("https://evil.example"), "/coach")
        self.assertEqual(sanitize_route("//evil.example"), "/coach")
        self.assertEqual(sanitize_route("/admin/"), "/coach")
        self.assertEqual(sanitize_route("/focus\nX"), "/coach")
        self.assertEqual(sanitize_route(None), "/coach")

    def test_snapshot_for_ai_trims_context(self):
        snapshot = make_snapshot(
            subjects=[{"id": 1, "name": "Maths", "color": "#fff", "description": "long", "week_minutes": 10,
                       "target_minutes_per_week": 100, "progress_percent": 10, "pending_tasks": 0,
                       "notes_count": 0, "papers_count": 0, "exam_date": None, "days_to_exam": None,
                       "total_minutes": 99, "sessions_count": 4}],
            exam_radar=[{"subject_id": 1, "days_left": 2}],
            recent_sessions=[{"subject_name": "Maths", "duration_minutes": 25}],
        )
        trimmed = snapshot_for_ai(snapshot)
        self.assertEqual(trimmed["student"], "Maya")
        self.assertEqual(trimmed["subjects"][0]["name"], "Maths")
        self.assertNotIn("description", trimmed["subjects"][0])
        self.assertNotIn("recent_sessions", trimmed)
        self.assertEqual(trimmed["recent_session_subjects"], [{"subject": "Maths", "minutes": 25}])


class FallbackChatTests(SimpleTestCase):
    def setUp(self):
        self.snapshot = make_snapshot(
            subjects=[
                {"id": 1, "name": "Algorithms", "target_minutes_per_week": 200, "week_minutes": 40,
                 "progress_percent": 20, "pending_tasks": 1, "notes_count": 1, "papers_count": 1, "days_to_exam": 3},
                {"id": 2, "name": "Databases", "target_minutes_per_week": 100, "week_minutes": 80,
                 "progress_percent": 80, "pending_tasks": 0, "notes_count": 1, "papers_count": 1, "days_to_exam": None},
            ],
            tasks={
                "pending": 3, "overdue": 1, "due_today": 0,
                "overdue_items": [{"title": "Graph problem set", "days_overdue": 2}], "due_soon": [],
            },
            library={"notes": 4, "papers": 2},
            exam_radar=[
                {"subject_id": 1, "subject": "Algorithms", "days_left": 3, "progress_percent": 20},
                {"subject_id": 2, "subject": "Databases", "days_left": 12, "progress_percent": 80},
            ],
            today_minutes=20, week_minutes=120, week_sessions=4, streak_days=5,
        )

    def test_hello_intent_uses_real_numbers(self):
        reply = fallback_chat_reply(self.snapshot, "Hi there")
        self.assertIn("Maya", reply)
        self.assertIn("120 focused minutes", reply)
        self.assertIn("5-day streak", reply)

    def test_deadline_intent_lists_overdue_task(self):
        reply = fallback_chat_reply(self.snapshot, "What about my deadlines?")
        self.assertIn("1 overdue", reply)
        self.assertIn("Graph problem set", reply)
        self.assertIn("2 day(s) overdue", reply)

    def test_exam_intent_lists_radar(self):
        reply = fallback_chat_reply(self.snapshot, "When is my exam?")
        self.assertIn("Algorithms", reply)
        self.assertIn("3 day(s) left", reply)

    def test_progress_intent_compares_strongest_and_weakest(self):
        reply = fallback_chat_reply(self.snapshot, "How am I doing this week?")
        self.assertIn("Databases", reply)
        self.assertIn("Algorithms", reply)
        self.assertIn("80%", reply)

    def test_stuck_intent_is_encouraging(self):
        reply = fallback_chat_reply(self.snapshot, "I feel stuck and can't start")
        self.assertIn("10-minute timer", reply)

    def test_unknown_intent_returns_data_summary(self):
        reply = fallback_chat_reply(self.snapshot, "Tell me something")
        self.assertIn("120 focused minutes", reply)
        self.assertIn("Next step", reply)


class AIHelpersTests(SimpleTestCase):
    def test_parse_json_object_tolerates_code_fences(self):
        raw = '```json\n{"recommendations": [{"title": "A"}]}\n```'
        self.assertEqual(_parse_json_object(raw)["recommendations"][0]["title"], "A")
        with self.assertRaises(ValueError):
            _parse_json_object("not json at all")

    def test_clean_ai_recommendations_validates_each_field(self):
        payload = {
            "recommendations": [
                {
                    "title": "  Review   graphs ",
                    "message": "Revisit the BFS note.",
                    "category": "nonsense",
                    "priority": "urgent",
                    "action_label": "Open notes",
                    "action_route": "https://evil.example",
                },
                {"title": "", "message": "missing title"},
                "not a dict",
            ]
        }
        cleaned = _clean_ai_recommendations(payload, limit=4)
        self.assertEqual(len(cleaned), 1)
        self.assertEqual(cleaned[0]["title"], "Review graphs")
        self.assertEqual(cleaned[0]["category"], "focus")
        self.assertEqual(cleaned[0]["priority"], "medium")
        self.assertEqual(cleaned[0]["action_route"], "/coach")
        with self.assertRaises(ValueError):
            _clean_ai_recommendations({"recommendations": []}, limit=4)
        with self.assertRaises(ValueError):
            _clean_ai_recommendations({"recommendations": "nope"}, limit=4)

    def test_normalise_messages_keeps_recent_user_first_history(self):
        history = [
            {"role": "assistant", "content": "orphan"},
            {"role": "system", "content": "ignored"},
            *[{"role": "user" if i % 2 == 0 else "assistant", "content": f"m{i}"} for i in range(20)],
        ]
        cleaned = _normalise_messages(history)
        self.assertLessEqual(len(cleaned), 12)
        self.assertEqual(cleaned[0]["role"], "user")
        self.assertEqual(cleaned[-1]["content"], "m19")

    @override_settings(AI_PROVIDER="auto", GEMINI_API_KEY="", AI_API_KEY="", GEMINI_MODEL="gemini-2.5-flash")
    def test_no_keys_means_rules_provider(self):
        self.assertIsNone(get_ai_config())
        status_payload = get_ai_status()
        self.assertFalse(status_payload["configured"])
        self.assertEqual(status_payload["provider"], "rules")

    @override_settings(AI_PROVIDER="rules", GEMINI_API_KEY="secret", AI_API_KEY="")
    def test_rules_provider_forces_rules_even_with_a_key(self):
        self.assertIsNone(get_ai_config())

    @override_settings(AI_PROVIDER="auto", GEMINI_API_KEY="secret", AI_API_KEY="openai-key")
    def test_gemini_preferred_in_auto_mode_and_status_never_leaks_keys(self):
        config = get_ai_config()
        self.assertEqual(config["provider"], "gemini")
        status_payload = get_ai_status()
        self.assertTrue(status_payload["configured"])
        self.assertNotIn("secret", json.dumps(status_payload))
        self.assertNotIn("openai-key", json.dumps(status_payload))

    @override_settings(AI_PROVIDER="openai", GEMINI_API_KEY="secret", AI_API_KEY="openai-key", AI_MODEL="gpt-4o-mini")
    def test_openai_provider_resolution(self):
        config = get_ai_config()
        self.assertEqual(config["provider"], "openai")
        self.assertEqual(config["label"], "AI · gpt-4o-mini")


class FakeResponse:
    def __init__(self, payload, status_code=200):
        self._payload = payload
        self.status_code = status_code

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")

    def json(self):
        return self._payload


GEMINI_OK = {
    "candidates": [{"content": {"parts": [{"text": "Focus on graph traversal for 25 minutes."}]}}]
}


class CoachApiTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(
            username="maya", email="maya@example.com", password=PASSWORD, display_name="Maya", daily_goal_minutes=60
        )
        self.other = User.objects.create_user(username="other", email="other@example.com", password=PASSWORD)
        self.subject = Subject.objects.create(user=self.user, name="Algorithms", target_minutes_per_week=100)
        StudySession.objects.create(user=self.user, subject=self.subject, duration_minutes=30)
        Task.objects.create(
            user=self.user, title="Late lab", due_date=timezone.localdate() - timedelta(days=1)
        )
        self.client.force_authenticate(self.user)

    def test_status_endpoint_reports_rules_mode(self):
        response = self.client.get(reverse("coach-status"))
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertFalse(response.data["configured"])
        self.assertEqual(response.data["provider"], "rules")

    def test_recommendations_without_key_use_rules(self):
        response = self.client.get(reverse("coach-recommendations"))
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["source"], "rules")
        self.assertEqual(response.data["provider"], "Local coach")
        titles = [item["title"] for item in response.data["recommendations"]]
        self.assertTrue(any("overdue" in title.lower() for title in titles))

    def test_create_list_and_retrieve_conversations(self):
        created = self.client.post(reverse("conversation-list"), {"title": "Plan for exams"}, format="json")
        self.assertEqual(created.status_code, status.HTTP_201_CREATED)
        self.assertEqual(created.data["title"], "Plan for exams")
        self.assertEqual(created.data["messages"], [])

        default = self.client.post(reverse("conversation-list"), {}, format="json")
        self.assertEqual(default.data["title"], "New conversation")

        listing = self.client.get(reverse("conversation-list"))
        self.assertEqual(len(listing.data), 2)
        self.assertEqual(listing.data[0]["title"], "New conversation")  # newest updated first

        Conversation.objects.create(user=self.other, title="Private thread")
        self.client.force_authenticate(self.other)
        other_list = self.client.get(reverse("conversation-list"))
        self.assertEqual([row["title"] for row in other_list.data], ["Private thread"])
        self.assertEqual(
            self.client.get(reverse("conversation-detail", args=[created.data["id"]])).status_code,
            status.HTTP_404_NOT_FOUND,
        )

    def test_send_message_persists_reply_and_autotitles_thread(self):
        conversation = Conversation.objects.create(user=self.user, title="New conversation")
        response = self.client.post(
            reverse("conversation-send-message", args=[conversation.pk]),
            {"content": "What should I study today given my deadlines?"},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data["user_message"]["role"], "user")
        self.assertEqual(response.data["assistant_message"]["role"], "assistant")
        self.assertEqual(response.data["source"], "rules")
        self.assertEqual(response.data["assistant_message"]["metadata"]["source"], "rules")
        conversation.refresh_from_db()
        self.assertTrue(conversation.title.startswith("What should I study today"))
        self.assertEqual(conversation.messages.count(), 2)
        self.assertIn("Late lab", response.data["assistant_message"]["content"])

        detail = self.client.get(reverse("conversation-detail", args=[conversation.pk]))
        self.assertEqual(len(detail.data["messages"]), 2)
        self.assertEqual(detail.data["message_count"], 2)
        self.assertIn("You have 1 overdue", detail.data["last_message"])

    def test_message_validation(self):
        conversation = Conversation.objects.create(user=self.user, title="Thread")
        url = reverse("conversation-send-message", args=[conversation.pk])
        blank = self.client.post(url, {"content": "   "}, format="json")
        too_long = self.client.post(url, {"content": "x" * 2001}, format="json")
        self.assertEqual(blank.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(too_long.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(conversation.messages.count(), 0)

    def test_cannot_post_to_another_users_conversation(self):
        foreign = Conversation.objects.create(user=self.other, title="Theirs")
        response = self.client.post(
            reverse("conversation-send-message", args=[foreign.pk]), {"content": "Hello"}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(foreign.messages.count(), 0)

    @override_settings(AI_PROVIDER="auto", GEMINI_API_KEY="test-key", GEMINI_MODEL="gemini-2.5-flash")
    @patch("coach.ai.requests.post")
    def test_chat_uses_ai_provider_when_configured(self, mock_post):
        mock_post.return_value = FakeResponse(GEMINI_OK)
        conversation = Conversation.objects.create(user=self.user, title="Thread")
        response = self.client.post(
            reverse("conversation-send-message", args=[conversation.pk]), {"content": "What now?"}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data["source"], "ai")
        self.assertEqual(response.data["provider"], "Gemini · gemini-2.5-flash")
        self.assertEqual(response.data["assistant_message"]["content"], "Focus on graph traversal for 25 minutes.")
        self.assertEqual(mock_post.call_count, 1)
        called_url = mock_post.call_args.args[0]
        self.assertIn("gemini-2.5-flash:generateContent", called_url)
        self.assertEqual(mock_post.call_args.kwargs["headers"]["x-goog-api-key"], "test-key")

    @override_settings(AI_PROVIDER="auto", GEMINI_API_KEY="test-key")
    @patch("coach.ai.requests.post", side_effect=ConnectionError("provider down"))
    def test_chat_falls_back_to_rules_when_provider_fails(self, mock_post):
        conversation = Conversation.objects.create(user=self.user, title="Thread")
        response = self.client.post(
            reverse("conversation-send-message", args=[conversation.pk]),
            {"content": "Any deadlines?"}, format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data["source"], "rules")
        self.assertIn("Late lab", response.data["assistant_message"]["content"])
        mock_post.assert_called_once()

    @override_settings(AI_PROVIDER="auto", GEMINI_API_KEY="test-key")
    @patch("coach.ai.requests.post")
    def test_ai_recommendations_are_sanitized_and_can_fall_back(self, mock_post):
        good = {
            "candidates": [{
                "content": {"parts": [{"text": '```json\n{"recommendations":[{"title":"Tame the late lab",'
                '"message":"Finish the overdue lab first.","category":"plan","priority":"high",'
                '"action_label":"Open tasks","action_route":"/tasks?due=overdue"}]}\n```'}]}
            }]
        }
        mock_post.return_value = FakeResponse(good)
        response = self.client.get(reverse("coach-recommendations"))
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["source"], "ai")
        self.assertEqual(response.data["recommendations"][0]["title"], "Tame the late lab")
        self.assertEqual(response.data["recommendations"][0]["action_route"], "/tasks?due=overdue")

        broken = {"candidates": [{"content": {"parts": [{"text": "not json"}]}}]}
        mock_post.return_value = FakeResponse(broken)
        cache.clear()
        fallback = self.client.get(reverse("coach-recommendations"))
        self.assertEqual(fallback.status_code, status.HTTP_200_OK)
        self.assertEqual(fallback.data["source"], "rules")
        self.assertTrue(fallback.data["recommendations"])

    def test_real_snapshot_builds_coach_reply(self):
        snapshot = build_study_snapshot(self.user)
        reply = fallback_chat_reply(snapshot, "How is my week going?")
        self.assertIn("30 focused minutes", reply)
        self.assertIn("Algorithms", reply)


class CoachThrottleTests(APITestCase):
    def test_coach_endpoints_are_rate_limited(self):
        # /status/ is intentionally unthrottled; recommendations and chat share the "coach" scope.
        # ScopedRateThrottle reads its rate table once at import, so patch the mapping directly.
        cache.clear()
        self.addCleanup(cache.clear)
        user = User.objects.create_user(username="maya", email="maya@example.com", password=PASSWORD)
        self.client.force_authenticate(user)
        with patch.object(ScopedRateThrottle, "THROTTLE_RATES", {"coach": "2/min", "auth": "30/min"}):
            rec_codes = [self.client.get(reverse("coach-recommendations")).status_code for _ in range(3)]
        self.assertEqual(rec_codes[:2], [status.HTTP_200_OK, status.HTTP_200_OK])
        self.assertEqual(rec_codes[2], status.HTTP_429_TOO_MANY_REQUESTS)
