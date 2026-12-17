from django.urls import path
from rest_framework.routers import DefaultRouter

from library.views import NoteViewSet, QuestionPaperViewSet, TagListAPIView

router = DefaultRouter()
router.register("notes", NoteViewSet, basename="note")
router.register("papers", QuestionPaperViewSet, basename="paper")

urlpatterns = [
    path("tags/", TagListAPIView.as_view(), name="library-tags"),
] + router.urls
