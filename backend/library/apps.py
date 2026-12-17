from django.apps import AppConfig


class LibraryConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "library"
    verbose_name = "Library (Notes & Papers)"

    def ready(self):
        # Importing signals registers the file-cleanup receivers for Note and QuestionPaper.
        from library import signals  # noqa: F401
