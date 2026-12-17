from django.urls import path
from rest_framework.routers import DefaultRouter

from study.views import DashboardView, SearchView, StudySessionViewSet, SubjectViewSet, TaskViewSet

router = DefaultRouter()
router.register("subjects", SubjectViewSet, basename="subject")
router.register("sessions", StudySessionViewSet, basename="session")
router.register("tasks", TaskViewSet, basename="task")

urlpatterns = [
    path("dashboard/", DashboardView.as_view(), name="dashboard"),
    path("search/", SearchView.as_view(), name="search"),
] + router.urls
