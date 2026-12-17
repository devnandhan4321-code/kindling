from django.contrib import admin

from library.models import Note, QuestionPaper, Tag


@admin.register(Tag)
class TagAdmin(admin.ModelAdmin):
    list_display = ("name", "slug", "user", "created_at")
    search_fields = ("name", "slug", "user__username")


@admin.register(Note)
class NoteAdmin(admin.ModelAdmin):
    list_display = ("title", "kind", "subject", "user", "is_pinned", "updated_at")
    list_filter = ("kind", "is_pinned", "subject")
    search_fields = ("title", "content", "original_filename", "user__username")


@admin.register(QuestionPaper)
class QuestionPaperAdmin(admin.ModelAdmin):
    list_display = ("title", "exam_type", "exam_year", "subject", "user", "download_count")
    list_filter = ("exam_type", "exam_year", "subject")
    search_fields = ("title", "description", "original_filename", "user__username")
