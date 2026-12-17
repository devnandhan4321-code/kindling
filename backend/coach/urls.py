from django.urls import path
from rest_framework.routers import DefaultRouter

from coach.views import CoachStatusView, ConversationViewSet, RecommendationView

router = DefaultRouter()
router.register("conversations", ConversationViewSet, basename="conversation")

urlpatterns = [
    path("recommendations/", RecommendationView.as_view(), name="coach-recommendations"),
    path("status/", CoachStatusView.as_view(), name="coach-status"),
] + router.urls
