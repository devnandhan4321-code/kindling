import uuid
from pathlib import Path

from django.conf import settings
from django.db import models
from django.utils.text import slugify


def note_upload_path(instance, filename: str) -> str:
    """Store note uploads under notes/user_<id>/ with an unguessable UUID filename."""
    extension = Path(filename).suffix.lower()
    return f"notes/user_{instance.user_id}/{uuid.uuid4().hex}{extension}"


def paper_upload_path(instance, filename: str) -> str:
    """Store question papers under papers/user_<id>/ with an unguessable UUID filename."""
    extension = Path(filename).suffix.lower()
    return f"papers/user_{instance.user_id}/{uuid.uuid4().hex}{extension}"


def clean_upload_name(name: str) -> str:
    """Keep only the base filename and cap it at the database column length."""
    return (Path(name or "file").name or "file")[:255]


class Tag(models.Model):
    """A per-user label that can be attached to notes and question papers."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="tags")
    name = models.CharField(max_length=30)
    slug = models.SlugField(max_length=40)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(fields=["user", "slug"], name="unique_tag_slug_per_user"),
        ]

    def __str__(self) -> str:
        return self.name

    def save(self, *args, **kwargs):
        if not self.slug:
            self.slug = slugify(self.name)[:40]
        super().save(*args, **kwargs)


class Note(models.Model):
    """A study note: rich text, a saved link, or an uploaded file with optional commentary."""

    class Kind(models.TextChoices):
        TEXT = "text", "Text note"
        LINK = "link", "Saved link"
        PDF = "pdf", "PDF"
        IMAGE = "image", "Image"
        DOC = "doc", "Document"
        FILE = "file", "Uploaded file"

    KIND_BY_EXTENSION = {
        ".pdf": Kind.PDF,
        ".png": Kind.IMAGE,
        ".jpg": Kind.IMAGE,
        ".jpeg": Kind.IMAGE,
        ".webp": Kind.IMAGE,
        ".doc": Kind.DOC,
        ".docx": Kind.DOC,
    }

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="notes")
    subject = models.ForeignKey(
        "study.Subject", on_delete=models.SET_NULL, null=True, blank=True, related_name="notes"
    )
    title = models.CharField(max_length=140)
    content = models.TextField(blank=True, help_text="Markdown-friendly notes or commentary.")
    source_url = models.URLField(max_length=500, blank=True, help_text="Optional link to an external resource.")
    file = models.FileField(upload_to=note_upload_path, blank=True, null=True)
    original_filename = models.CharField(max_length=255, blank=True)
    file_size = models.PositiveBigIntegerField(default=0)
    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.TEXT, editable=False)
    tags = models.ManyToManyField(Tag, blank=True, related_name="notes")
    is_pinned = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-is_pinned", "-updated_at"]
        indexes = [
            models.Index(fields=["user", "-updated_at"], name="note_user_updated_idx"),
            models.Index(fields=["user", "kind"], name="note_user_kind_idx"),
        ]

    def __str__(self) -> str:
        return self.title

    def save(self, *args, **kwargs):
        """Keep kind, original filename and size in sync with the attached file."""
        if self.file:
            if not self.original_filename:
                self.original_filename = clean_upload_name(self.file.name)
            try:
                self.file_size = self.file.size or self.file_size
            except (OSError, ValueError):
                pass
            extension = Path(self.original_filename or self.file.name).suffix.lower()
            self.kind = self.KIND_BY_EXTENSION.get(extension, self.Kind.FILE)
        elif self.source_url:
            self.kind = self.Kind.LINK
        else:
            self.kind = self.Kind.TEXT
        super().save(*args, **kwargs)

    @property
    def has_file(self) -> bool:
        return bool(self.file)


class QuestionPaper(models.Model):
    """A past exam paper stored in the user's searchable question-paper repository."""

    class ExamType(models.TextChoices):
        MIDTERM = "midterm", "Midterm"
        FINAL = "final", "Final"
        QUIZ = "quiz", "Quiz"
        ASSIGNMENT = "assignment", "Assignment"
        OTHER = "other", "Other"

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="papers")
    subject = models.ForeignKey(
        "study.Subject", on_delete=models.SET_NULL, null=True, blank=True, related_name="papers"
    )
    title = models.CharField(max_length=160)
    exam_type = models.CharField(max_length=20, choices=ExamType.choices, default=ExamType.OTHER)
    exam_year = models.PositiveSmallIntegerField()
    description = models.TextField(blank=True)
    file = models.FileField(upload_to=paper_upload_path)
    original_filename = models.CharField(max_length=255, blank=True)
    file_size = models.PositiveBigIntegerField(default=0)
    tags = models.ManyToManyField(Tag, blank=True, related_name="papers")
    download_count = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-exam_year", "-created_at"]
        indexes = [
            models.Index(fields=["user", "subject", "exam_year"], name="paper_user_subject_year_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.title} ({self.exam_year})"

    def save(self, *args, **kwargs):
        """Record the original filename and file size for display and download headers."""
        if self.file:
            if not self.original_filename:
                self.original_filename = clean_upload_name(self.file.name)
            try:
                self.file_size = self.file.size or self.file_size
            except (OSError, ValueError):
                pass
        super().save(*args, **kwargs)

    @property
    def has_file(self) -> bool:
        return bool(self.file)
