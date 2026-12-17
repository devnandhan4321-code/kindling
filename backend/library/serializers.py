import json
from urllib.parse import urlparse

from django.utils import timezone
from django.utils.text import slugify
from rest_framework import serializers

from library.models import Note, QuestionPaper, Tag, clean_upload_name
from library.validators import validate_note_file, validate_paper_file
from study.models import Subject


class FlexibleTagsField(serializers.Field):
    """
    Accepts tags as a JSON list, a real list, a JSON-encoded string (multipart forms) or
    comma-separated text; always serializes tags as a list of names.
    """

    def to_internal_value(self, data):
        if data is None:
            return []
        if isinstance(data, str):
            text = data.strip()
            if not text:
                return []
            try:
                parsed = json.loads(text)
            except (ValueError, TypeError):
                parsed = text.split(",")
            data = parsed
        if isinstance(data, (tuple, set)):
            data = list(data)
        if not isinstance(data, list):
            raise serializers.ValidationError("Tags must be a list or comma-separated text.")

        cleaned, seen = [], set()
        for raw in data:
            if not isinstance(raw, str):
                raise serializers.ValidationError("Each tag must be text.")
            name = " ".join(raw.strip().lstrip("#").strip().split())
            if not name:
                continue
            if len(name) > 24:
                raise serializers.ValidationError("Each tag can be at most 24 characters long.")
            key = name.casefold()
            if key in seen:
                continue
            seen.add(key)
            cleaned.append(name)
        if len(cleaned) > 8:
            raise serializers.ValidationError("Use at most 8 tags.")
        return cleaned

    def to_representation(self, value):
        return [tag.name for tag in value.all()]


def sync_tags(instance, names):
    """Attach a list of tag names to an instance, reusing tags with the same slug for that user."""
    tags = []
    for name in names or []:
        slug = slugify(name)[:40]
        if not slug:
            # Non-Latin tag names still need a stable, unique slug.
            import hashlib

            slug = "tag-" + hashlib.md5(name.casefold().encode("utf-8")).hexdigest()[:10]
        tag, _created = Tag.objects.get_or_create(
            user=instance.user,
            slug=slug,
            defaults={"name": name},
        )
        tags.append(tag)
    instance.tags.set(tags)


class OwnedSubjectMixin:
    """Restricts the writable `subject` relation to subjects owned by the requesting user."""

    def _scope_subject_field(self):
        field = self.fields.get("subject")
        if field is None:
            return
        request = self.context.get("request")
        if request is not None and request.user.is_authenticated:
            field.queryset = Subject.objects.filter(user=request.user)
        else:
            field.queryset = Subject.objects.none()


class FileUrlMixin:
    """Builds absolute or relative file URLs and download endpoints from the request context."""

    def _absolute(self, url):
        request = self.context.get("request")
        return request.build_absolute_uri(url) if request is not None else url


class NoteSerializer(OwnedSubjectMixin, FileUrlMixin, serializers.ModelSerializer):
    """Create/read/update notes, including multipart file uploads."""

    subject = serializers.PrimaryKeyRelatedField(
        queryset=Subject.objects.none(), required=False, allow_null=True
    )
    subject_name = serializers.SerializerMethodField()
    subject_color = serializers.SerializerMethodField()
    tags = FlexibleTagsField(required=False)
    file = serializers.FileField(write_only=True, required=False, allow_null=True, validators=[validate_note_file])
    file_url = serializers.SerializerMethodField()
    download_url = serializers.SerializerMethodField()
    has_file = serializers.BooleanField(read_only=True)
    content = serializers.CharField(required=False, allow_blank=True, style={"base_template": "textarea.html"})

    class Meta:
        model = Note
        fields = [
            "id",
            "title",
            "subject",
            "subject_name",
            "subject_color",
            "content",
            "source_url",
            "file",
            "file_url",
            "download_url",
            "has_file",
            "original_filename",
            "file_size",
            "kind",
            "tags",
            "is_pinned",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "original_filename",
            "file_size",
            "kind",
            "has_file",
            "created_at",
            "updated_at",
        ]
        extra_kwargs = {"source_url": {"required": False, "allow_blank": True}}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._scope_subject_field()

    def get_subject_name(self, obj):
        return obj.subject.name if obj.subject_id else None

    def get_subject_color(self, obj):
        return obj.subject.color if obj.subject_id else None

    def get_file_url(self, obj):
        if not obj.file:
            return None
        try:
            return self._absolute(obj.file.url)
        except ValueError:
            return None

    def get_download_url(self, obj):
        if not obj.file:
            return None
        request = self.context.get("request")
        path = f"/api/library/notes/{obj.pk}/download/"
        return request.build_absolute_uri(path) if request is not None else path

    def validate_title(self, value):
        title = value.strip()
        if not title:
            raise serializers.ValidationError("Give your note a title.")
        return title

    def validate_source_url(self, value):
        url = (value or "").strip()
        if not url:
            return ""
        if urlparse(url).scheme not in {"http", "https"}:
            raise serializers.ValidationError("Only http:// and https:// links are supported.")
        return url

    def validate(self, attrs):
        attrs = super().validate(attrs)
        file_given = "file" in attrs
        new_file = attrs.get("file") if file_given else None

        if self.instance is None:
            title = attrs.get("title", "").strip()
            content = (attrs.get("content") or "").strip()
            source = (attrs.get("source_url") or "").strip()
            if not (content or source or new_file):
                raise serializers.ValidationError("Add some notes, a link, or upload a file.")
        else:
            content = attrs.get("content", self.instance.content) or ""
            source = attrs.get("source_url", self.instance.source_url) or ""
            if "title" in attrs and not attrs["title"].strip():
                raise serializers.ValidationError({"title": "Give your note a title."})
            has_file = bool(new_file) if file_given else bool(self.instance.file)
            if not (content.strip() or source.strip() or has_file):
                raise serializers.ValidationError("A note needs text, a link, or an uploaded file.")
        return attrs

    def create(self, validated_data):
        tags = validated_data.pop("tags", [])
        uploaded = validated_data.get("file")
        if uploaded:
            validated_data["original_filename"] = clean_upload_name(uploaded.name)
            validated_data["file_size"] = uploaded.size
        instance = Note.objects.create(**validated_data)
        sync_tags(instance, tags)
        return instance

    def update(self, instance, validated_data):
        tags = validated_data.pop("tags", None)
        if "file" in validated_data:
            uploaded = validated_data.get("file")
            if uploaded:
                validated_data["original_filename"] = clean_upload_name(uploaded.name)
                validated_data["file_size"] = uploaded.size
            else:
                validated_data["file"] = None
                validated_data["original_filename"] = ""
                validated_data["file_size"] = 0
        instance = super().update(instance, validated_data)
        if tags is not None:
            sync_tags(instance, tags)
        return instance


class QuestionPaperSerializer(OwnedSubjectMixin, FileUrlMixin, serializers.ModelSerializer):
    """Upload and manage past question papers with metadata and tags."""

    subject = serializers.PrimaryKeyRelatedField(
        queryset=Subject.objects.none(), required=False, allow_null=True
    )
    subject_name = serializers.SerializerMethodField()
    subject_color = serializers.SerializerMethodField()
    tags = FlexibleTagsField(required=False)
    file = serializers.FileField(write_only=True, validators=[validate_paper_file])
    file_url = serializers.SerializerMethodField()
    download_url = serializers.SerializerMethodField()
    has_file = serializers.BooleanField(read_only=True)
    exam_type = serializers.ChoiceField(
        choices=QuestionPaper.ExamType.choices, default=QuestionPaper.ExamType.OTHER
    )
    exam_year = serializers.IntegerField(min_value=1990)
    description = serializers.CharField(required=False, allow_blank=True, style={"base_template": "textarea.html"})

    class Meta:
        model = QuestionPaper
        fields = [
            "id",
            "title",
            "subject",
            "subject_name",
            "subject_color",
            "exam_type",
            "exam_year",
            "description",
            "file",
            "file_url",
            "download_url",
            "has_file",
            "original_filename",
            "file_size",
            "tags",
            "download_count",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "original_filename",
            "file_size",
            "has_file",
            "download_count",
            "created_at",
            "updated_at",
        ]

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._scope_subject_field()

    def get_subject_name(self, obj):
        return obj.subject.name if obj.subject_id else None

    def get_subject_color(self, obj):
        return obj.subject.color if obj.subject_id else None

    def get_file_url(self, obj):
        if not obj.file:
            return None
        try:
            return self._absolute(obj.file.url)
        except ValueError:
            return None

    def get_download_url(self, obj):
        request = self.context.get("request")
        path = f"/api/library/papers/{obj.pk}/download/"
        return request.build_absolute_uri(path) if request is not None else path

    def validate_title(self, value):
        title = value.strip()
        if not title:
            raise serializers.ValidationError("Give this paper a clear title.")
        return title

    def validate_exam_year(self, value):
        current_year = timezone.localdate().year
        if value < 1990 or value > current_year + 1:
            raise serializers.ValidationError(f"Exam year must be between 1990 and {current_year + 1}.")
        return value

    def create(self, validated_data):
        tags = validated_data.pop("tags", [])
        uploaded = validated_data.get("file")
        validated_data["original_filename"] = clean_upload_name(uploaded.name)
        validated_data["file_size"] = uploaded.size
        instance = QuestionPaper.objects.create(**validated_data)
        sync_tags(instance, tags)
        return instance

    def update(self, instance, validated_data):
        tags = validated_data.pop("tags", None)
        uploaded = validated_data.get("file")
        if uploaded:
            validated_data["original_filename"] = clean_upload_name(uploaded.name)
            validated_data["file_size"] = uploaded.size
        instance = super().update(instance, validated_data)
        if tags is not None:
            sync_tags(instance, tags)
        return instance
