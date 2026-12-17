from datetime import timedelta

from django.db.models import Count, Sum
from django.db.models.functions import Coalesce
from django.utils import timezone
from rest_framework import serializers

from study.models import StudySession, Subject, Task


class SubjectSerializer(serializers.ModelSerializer):
    """Subject CRUD plus read-only weekly/total progress metrics."""

    week_minutes = serializers.SerializerMethodField()
    total_minutes = serializers.SerializerMethodField()
    sessions_count = serializers.SerializerMethodField()
    pending_tasks_count = serializers.SerializerMethodField()
    notes_count = serializers.SerializerMethodField()
    papers_count = serializers.SerializerMethodField()
    progress_percent = serializers.SerializerMethodField()
    days_to_exam = serializers.SerializerMethodField()

    class Meta:
        model = Subject
        fields = [
            "id",
            "name",
            "color",
            "description",
            "target_minutes_per_week",
            "exam_date",
            "created_at",
            "updated_at",
            "week_minutes",
            "total_minutes",
            "sessions_count",
            "pending_tasks_count",
            "notes_count",
            "papers_count",
            "progress_percent",
            "days_to_exam",
        ]
        read_only_fields = [
            "id",
            "created_at",
            "updated_at",
            "week_minutes",
            "total_minutes",
            "sessions_count",
            "pending_tasks_count",
            "notes_count",
            "papers_count",
            "progress_percent",
            "days_to_exam",
        ]
        extra_kwargs = {"description": {"required": False, "allow_blank": True}}

    @staticmethod
    def _week_range():
        today = timezone.localdate()
        return today - timedelta(days=today.weekday()), today

    def validate_name(self, value):
        name = " ".join((value or "").strip().split())
        if len(name) < 2:
            raise serializers.ValidationError("Subject name must be at least 2 characters long.")
        request = self.context.get("request")
        if request is not None and request.user.is_authenticated:
            duplicates = Subject.objects.filter(user=request.user, name__iexact=name)
            if self.instance is not None:
                duplicates = duplicates.exclude(pk=self.instance.pk)
            if duplicates.exists():
                raise serializers.ValidationError("You already have a subject with this name.")
        return name

    def validate_exam_date(self, value):
        if value is None:
            return value
        unchanged = self.instance is not None and self.instance.exam_date == value
        if value < timezone.localdate() and not unchanged:
            raise serializers.ValidationError("Exam date cannot be in the past.")
        return value

    # --- Metrics: use annotated values when the viewset provides them, else aggregate directly.
    def get_week_minutes(self, obj):
        annotated = getattr(obj, "week_minutes", None)
        if annotated is not None:
            return int(annotated)
        start, today = self._week_range()
        return int(
            obj.sessions.filter(studied_on__range=(start, today)).aggregate(
                total=Coalesce(Sum("duration_minutes"), 0)
            )["total"]
        )

    def get_total_minutes(self, obj):
        annotated = getattr(obj, "total_minutes", None)
        if annotated is not None:
            return int(annotated)
        return int(obj.sessions.aggregate(total=Coalesce(Sum("duration_minutes"), 0))["total"])

    def get_sessions_count(self, obj):
        annotated = getattr(obj, "sessions_count", None)
        if annotated is not None:
            return int(annotated)
        return obj.sessions.count()

    def get_pending_tasks_count(self, obj):
        annotated = getattr(obj, "pending_tasks_count", None)
        if annotated is not None:
            return int(annotated)
        return obj.tasks.filter(status__in=["todo", "in_progress"]).count()

    def get_notes_count(self, obj):
        annotated = getattr(obj, "notes_count", None)
        if annotated is not None:
            return int(annotated)
        return obj.notes.count()

    def get_papers_count(self, obj):
        annotated = getattr(obj, "papers_count", None)
        if annotated is not None:
            return int(annotated)
        return obj.papers.count()

    def get_progress_percent(self, obj):
        target = int(obj.target_minutes_per_week or 0)
        if not target:
            return 0
        return min(100, round(self.get_week_minutes(obj) / target * 100))

    def get_days_to_exam(self, obj):
        if not obj.exam_date:
            return None
        return (obj.exam_date - timezone.localdate()).days


class OwnedSubjectFieldMixin:
    """Limits the writable subject relation to the requesting user's subjects."""

    def _scope_subject(self):
        field = self.fields.get("subject")
        if field is None:
            return
        request = self.context.get("request")
        if request is not None and request.user.is_authenticated:
            field.queryset = Subject.objects.filter(user=request.user)
        else:
            field.queryset = Subject.objects.none()


class StudySessionSerializer(OwnedSubjectFieldMixin, serializers.ModelSerializer):
    """Log and browse focus sessions; subject choices are owner-scoped."""

    subject = serializers.PrimaryKeyRelatedField(queryset=Subject.objects.none())
    subject_name = serializers.CharField(source="subject.name", read_only=True)
    subject_color = serializers.CharField(source="subject.color", read_only=True)
    notes = serializers.CharField(required=False, allow_blank=True, style={"base_template": "textarea.html"})

    class Meta:
        model = StudySession
        fields = [
            "id",
            "subject",
            "subject_name",
            "subject_color",
            "duration_minutes",
            "studied_on",
            "focus_rating",
            "session_type",
            "notes",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "created_at", "updated_at"]

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._scope_subject()

    def validate_studied_on(self, value):
        if value > timezone.localdate():
            raise serializers.ValidationError("You cannot log study time for a future date.")
        return value


class TaskSerializer(OwnedSubjectFieldMixin, serializers.ModelSerializer):
    """Task board CRUD with automatic completion timestamps and overdue detection."""

    subject = serializers.PrimaryKeyRelatedField(
        queryset=Subject.objects.none(), required=False, allow_null=True
    )
    subject_name = serializers.SerializerMethodField()
    subject_color = serializers.SerializerMethodField()
    is_overdue = serializers.BooleanField(read_only=True)
    description = serializers.CharField(required=False, allow_blank=True, style={"base_template": "textarea.html"})

    class Meta:
        model = Task
        fields = [
            "id",
            "title",
            "description",
            "subject",
            "subject_name",
            "subject_color",
            "priority",
            "status",
            "due_date",
            "estimated_minutes",
            "is_overdue",
            "completed_at",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "is_overdue", "completed_at", "created_at", "updated_at"]
        extra_kwargs = {"due_date": {"required": False, "allow_null": True}}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._scope_subject()

    def get_subject_name(self, obj):
        return obj.subject.name if obj.subject_id else None

    def get_subject_color(self, obj):
        return obj.subject.color if obj.subject_id else None

    def validate_title(self, value):
        title = " ".join((value or "").strip().split())
        if not title:
            raise serializers.ValidationError("Give this task a title.")
        return title

    def create(self, validated_data):
        user = validated_data.pop("user")
        status_value = validated_data.get("status", Task.Status.TODO)
        completed_at = timezone.now() if status_value == Task.Status.DONE else None
        return Task.objects.create(user=user, completed_at=completed_at, **validated_data)

    def update(self, instance, validated_data):
        new_status = validated_data.get("status", instance.status)
        if new_status == Task.Status.DONE:
            if instance.status != Task.Status.DONE or instance.completed_at is None:
                validated_data["completed_at"] = timezone.now()
        else:
            validated_data["completed_at"] = None
        return super().update(instance, validated_data)
