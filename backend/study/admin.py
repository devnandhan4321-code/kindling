from django.contrib import admin

from study.models import StudySession, Subject, Task


@admin.register(Subject)
class SubjectAdmin(admin.ModelAdmin):
    list_display = ("name", "user", "target_minutes_per_week", "exam_date", "color")
    search_fields = ("name", "description", "user__username")
    list_filter = ("exam_date",)


@admin.register(StudySession)
class StudySessionAdmin(admin.ModelAdmin):
    list_display = ("subject", "user", "duration_minutes", "studied_on", "session_type", "focus_rating")
    list_filter = ("session_type", "studied_on", "focus_rating")
    search_fields = ("subject__name", "notes", "user__username")


@admin.register(Task)
class TaskAdmin(admin.ModelAdmin):
    list_display = ("title", "user", "subject", "status", "priority", "due_date", "completed_at")
    list_filter = ("status", "priority", "due_date")
    search_fields = ("title", "description", "user__username")
