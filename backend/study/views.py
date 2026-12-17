from datetime import date, timedelta

from django.db.models import Case, Count, F, IntegerField, OuterRef, Q, Subquery, Sum, Value, When
from django.db.models.functions import Coalesce
from django.utils import timezone
from rest_framework import viewsets
from rest_framework.response import Response
from rest_framework.views import APIView

from library.models import Note, QuestionPaper
from study.models import PENDING_TASK_STATUSES, StudySession, Subject, Task
from study.serializers import StudySessionSerializer, SubjectSerializer, TaskSerializer
from study.services import build_study_snapshot


def annotated_subject_queryset(user):
    """
    Subjects for one user, annotated with progress metrics via correlated subqueries.
    Subqueries avoid the row-multiplication bug that happens when joining several reverse FKs
    (sessions, tasks, notes, papers) in a single aggregate.
    """
    today = timezone.localdate()
    week_start = today - timedelta(days=today.weekday())

    def summed(model, **filters):
        subquery = (
            model.objects.filter(user=user, subject=OuterRef("pk"), **filters)
            .order_by()
            .values("subject")
            .annotate(total=Sum("duration_minutes"))
            .values("total")[:1]
        )
        return Coalesce(Subquery(subquery, output_field=IntegerField()), Value(0))

    def counted(model, **filters):
        subquery = (
            model.objects.filter(user=user, subject=OuterRef("pk"), **filters)
            .order_by()
            .values("subject")
            .annotate(total=Count("pk"))
            .values("total")[:1]
        )
        return Coalesce(Subquery(subquery, output_field=IntegerField()), Value(0))

    return Subject.objects.filter(user=user).annotate(
        week_minutes=summed(StudySession, studied_on__range=(week_start, today)),
        total_minutes=summed(StudySession),
        sessions_count=counted(StudySession),
        pending_tasks_count=counted(Task, status__in=PENDING_TASK_STATUSES),
        notes_count=counted(Note),
        papers_count=counted(QuestionPaper),
    )


class SubjectViewSet(viewsets.ModelViewSet):
    """CRUD for subjects; responses include weekly and lifetime study metrics."""

    serializer_class = SubjectSerializer

    def get_queryset(self):
        queryset = annotated_subject_queryset(self.request.user)
        term = (self.request.query_params.get("search") or "").strip()
        if term:
            queryset = queryset.filter(Q(name__icontains=term) | Q(description__icontains=term))
        return queryset

    def perform_create(self, serializer):
        serializer.save(user=self.request.user)

    def perform_update(self, serializer):
        serializer.save()


class StudySessionViewSet(viewsets.ModelViewSet):
    """Log, browse, edit and delete focus sessions."""

    serializer_class = StudySessionSerializer

    def get_queryset(self):
        queryset = StudySession.objects.filter(user=self.request.user).select_related("subject")
        params = self.request.query_params
        subject = params.get("subject")
        if subject and subject.isdigit():
            queryset = queryset.filter(subject_id=int(subject))
        from_date = self._parse_date(params.get("from"))
        to_date = self._parse_date(params.get("to"))
        if from_date:
            queryset = queryset.filter(studied_on__gte=from_date)
        if to_date:
            queryset = queryset.filter(studied_on__lte=to_date)
        return queryset.order_by("-studied_on", "-created_at")

    @staticmethod
    def _parse_date(raw):
        if not raw:
            return None
        try:
            return date.fromisoformat(raw)
        except (TypeError, ValueError):
            return None

    def perform_create(self, serializer):
        serializer.save(user=self.request.user)


class TaskViewSet(viewsets.ModelViewSet):
    """Task board CRUD with status, priority, subject, due-window and text filters."""

    serializer_class = TaskSerializer

    def get_queryset(self):
        queryset = Task.objects.filter(user=self.request.user).select_related("subject")
        params = self.request.query_params
        today = timezone.localdate()

        status_filter = params.get("status")
        if status_filter == "open":
            queryset = queryset.exclude(status=Task.Status.DONE)
        elif status_filter in Task.Status.values:
            queryset = queryset.filter(status=status_filter)
        subject = params.get("subject")
        if subject == "none":
            queryset = queryset.filter(subject__isnull=True)
        elif subject and subject.isdigit():
            queryset = queryset.filter(subject_id=int(subject))
        priority = params.get("priority")
        if priority in Task.Priority.values:
            queryset = queryset.filter(priority=priority)
        due = params.get("due")
        if due == "overdue":
            queryset = queryset.exclude(status=Task.Status.DONE).filter(due_date__lt=today)
        elif due == "today":
            queryset = queryset.exclude(status=Task.Status.DONE).filter(due_date=today)
        elif due == "week":
            queryset = (
                queryset.exclude(status=Task.Status.DONE)
                .filter(due_date__gte=today, due_date__lte=today + timedelta(days=7))
            )
        term = (params.get("search") or "").strip()
        if term:
            queryset = queryset.filter(Q(title__icontains=term) | Q(description__icontains=term))

        # Open tasks first, then earliest due date (undated last), priority, newest.
        return queryset.annotate(
            _done_order=Case(When(status=Task.Status.DONE, then=1), default=0, output_field=IntegerField()),
            _priority_order=Case(
                When(priority=Task.Priority.HIGH, then=0),
                When(priority=Task.Priority.MEDIUM, then=1),
                default=2,
                output_field=IntegerField(),
            ),
        ).order_by("_done_order", F("due_date").asc(nulls_last=True), "_priority_order", "-created_at")

    def perform_create(self, serializer):
        serializer.save(user=self.request.user)


class DashboardView(APIView):
    """GET /api/dashboard/ - aggregated payload for the dashboard page."""

    def get(self, request):
        from coach.engine import build_recommendations  # local import keeps app loading order flexible

        snapshot = build_study_snapshot(request.user)
        recommendations = build_recommendations(snapshot, limit=4)
        return Response(
            {
                **snapshot,
                "recommendations": recommendations,
                "recommendation_source": "rules",
            }
        )


def _snippet(text: str, limit: int = 96) -> str:
    cleaned = " ".join((text or "").split())
    return cleaned if len(cleaned) <= limit else cleaned[: limit - 1].rstrip() + "..."


class SearchView(APIView):
    """GET /api/search/?q= - search subjects, tasks, notes and question papers in one request."""

    def get(self, request):
        term = (request.query_params.get("q") or "").strip()
        empty_groups = {"subjects": [], "tasks": [], "notes": [], "papers": []}
        if len(term) < 2:
            return Response(
                {
                    "query": term,
                    "total": 0,
                    "groups": empty_groups,
                    "detail": "Type at least 2 characters to search.",
                }
            )

        user = request.user
        today = timezone.localdate()
        groups = {"subjects": [], "tasks": [], "notes": [], "papers": []}

        subjects = Subject.objects.filter(user=user).filter(
            Q(name__icontains=term) | Q(description__icontains=term)
        )[:6]
        for subject in subjects:
            groups["subjects"].append(
                {
                    "id": subject.id,
                    "title": subject.name,
                    "subtitle": _snippet(subject.description) or "Subject",
                    "meta": f"{subject.target_minutes_per_week} min/week target",
                    "route": f"/subjects?focus={subject.id}",
                }
            )

        tasks = (
            Task.objects.filter(user=user)
            .select_related("subject")
            .filter(Q(title__icontains=term) | Q(description__icontains=term))[:6]
        )
        for task in tasks:
            if task.status == Task.Status.DONE:
                due_label = "Completed"
            elif task.due_date is None:
                due_label = task.get_status_display()
            elif task.due_date < today:
                due_label = f"Overdue since {task.due_date:%d %b}"
            elif task.due_date == today:
                due_label = "Due today"
            else:
                due_label = f"Due {task.due_date:%d %b}"
            groups["tasks"].append(
                {
                    "id": task.id,
                    "title": task.title,
                    "subtitle": _snippet(task.description)
                    or (task.subject.name if task.subject_id else "General task"),
                    "meta": due_label,
                    "route": f"/tasks?focus={task.id}",
                }
            )

        notes = (
            Note.objects.filter(user=user)
            .select_related("subject")
            .prefetch_related("tags")
            .filter(
                Q(title__icontains=term)
                | Q(content__icontains=term)
                | Q(source_url__icontains=term)
                | Q(original_filename__icontains=term)
                | Q(tags__name__icontains=term)
            )
            .distinct()[:6]
        )
        for note in notes:
            subtitle = _snippet(note.content) or note.original_filename or note.source_url or note.get_kind_display()
            meta_bits = [note.subject.name] if note.subject_id else []
            meta_bits.append(note.get_kind_display())
            groups["notes"].append(
                {
                    "id": note.id,
                    "title": note.title,
                    "subtitle": subtitle,
                    "meta": " · ".join(meta_bits),
                    "route": f"/library?tab=notes&focus={note.id}",
                }
            )

        paper_query = (
            Q(title__icontains=term)
            | Q(description__icontains=term)
            | Q(original_filename__icontains=term)
            | Q(tags__name__icontains=term)
        )
        if term.isdigit():
            paper_query |= Q(exam_year=int(term))
        papers = (
            QuestionPaper.objects.filter(user=user)
            .select_related("subject")
            .prefetch_related("tags")
            .filter(paper_query)
            .distinct()[:6]
        )
        for paper in papers:
            groups["papers"].append(
                {
                    "id": paper.id,
                    "title": paper.title,
                    "subtitle": _snippet(paper.description)
                    or (paper.subject.name if paper.subject_id else "Question paper"),
                    "meta": f"{paper.exam_year} · {paper.get_exam_type_display()}",
                    "route": f"/library?tab=papers&focus={paper.id}",
                }
            )

        total = sum(len(items) for items in groups.values())
        return Response({"query": term, "total": total, "groups": groups})
