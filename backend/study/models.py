from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator, RegexValidator
from django.db import models
from django.utils import timezone

HEX_COLOR_VALIDATOR = RegexValidator(
    r"^#[0-9A-Fa-f]{6}$", "Use a 6-digit hex colour such as #E4572E."
)

PENDING_TASK_STATUSES = ("todo", "in_progress")


class Subject(models.Model):
    """A course or topic the learner is studying."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="subjects")
    name = models.CharField(max_length=80)
    color = models.CharField(max_length=7, default="#E4572E", validators=[HEX_COLOR_VALIDATOR])
    description = models.TextField(blank=True)
    target_minutes_per_week = models.PositiveIntegerField(
        default=180,
        validators=[MinValueValidator(30), MaxValueValidator(3000)],
        help_text="Weekly study target in minutes (30-3000).",
    )
    exam_date = models.DateField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(fields=["user", "name"], name="unique_subject_name_per_user"),
        ]
        indexes = [models.Index(fields=["user", "exam_date"], name="subject_user_exam_idx")]

    def __str__(self) -> str:
        return self.name


class StudySession(models.Model):
    """One logged block of focused study time."""

    class SessionType(models.TextChoices):
        READING = "reading", "Reading"
        PRACTICE = "practice", "Practice"
        REVISION = "revision", "Revision"
        LECTURE = "lecture", "Lecture"
        ASSIGNMENT = "assignment", "Assignment"

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="sessions")
    subject = models.ForeignKey(Subject, on_delete=models.CASCADE, related_name="sessions")
    duration_minutes = models.PositiveSmallIntegerField(
        validators=[MinValueValidator(1), MaxValueValidator(600)],
        help_text="Session length in minutes (1-600).",
    )
    studied_on = models.DateField(default=timezone.localdate)
    focus_rating = models.PositiveSmallIntegerField(
        default=3,
        validators=[MinValueValidator(1), MaxValueValidator(5)],
        help_text="Self-rated focus from 1 (distracted) to 5 (deep flow).",
    )
    session_type = models.CharField(
        max_length=20, choices=SessionType.choices, default=SessionType.READING
    )
    notes = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-studied_on", "-created_at"]
        indexes = [
            models.Index(fields=["user", "studied_on"], name="session_user_date_idx"),
            models.Index(fields=["subject", "studied_on"], name="session_subject_date_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.subject_id} · {self.duration_minutes} min · {self.studied_on}"


class Task(models.Model):
    """An assignment, revision item or deadline on the task board."""

    class Priority(models.TextChoices):
        LOW = "low", "Low"
        MEDIUM = "medium", "Medium"
        HIGH = "high", "High"

    class Status(models.TextChoices):
        TODO = "todo", "To do"
        IN_PROGRESS = "in_progress", "In progress"
        DONE = "done", "Done"

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="tasks")
    subject = models.ForeignKey(
        Subject, on_delete=models.SET_NULL, null=True, blank=True, related_name="tasks"
    )
    title = models.CharField(max_length=160)
    description = models.TextField(blank=True)
    priority = models.CharField(max_length=10, choices=Priority.choices, default=Priority.MEDIUM)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.TODO)
    due_date = models.DateField(null=True, blank=True)
    estimated_minutes = models.PositiveSmallIntegerField(
        default=30, validators=[MinValueValidator(5), MaxValueValidator(600)]
    )
    completed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["user", "status"], name="task_user_status_idx"),
            models.Index(fields=["user", "due_date"], name="task_user_due_idx"),
        ]

    def __str__(self) -> str:
        return self.title

    @property
    def is_overdue(self) -> bool:
        """True when the task is still open and its due date has passed."""
        return bool(
            self.due_date
            and self.status != self.Status.DONE
            and self.due_date < timezone.localdate()
        )
