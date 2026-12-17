from django.db.models import Count
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from coach.ai import chat_response, get_ai_status, recommendation_response
from coach.models import ChatMessage, Conversation
from coach.serializers import (
    ChatMessageSerializer,
    ConversationCreateSerializer,
    ConversationDetailSerializer,
    ConversationListSerializer,
    MessageCreateSerializer,
)
from study.services import build_study_snapshot


class ConversationViewSet(
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.RetrieveModelMixin,
    mixins.DestroyModelMixin,
    viewsets.GenericViewSet,
):
    """List/create/read/delete conversations, plus POST .../messages/ to chat."""

    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "coach"

    def get_queryset(self):
        return (
            Conversation.objects.filter(user=self.request.user)
            .annotate(message_count=Count("messages"))
            .prefetch_related("messages")
            .order_by("-updated_at", "-id")
        )

    def get_serializer_class(self):
        if self.action == "retrieve":
            return ConversationDetailSerializer
        if self.action == "create":
            return ConversationCreateSerializer
        return ConversationListSerializer

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        title = serializer.validated_data.get("title") or "New conversation"
        conversation = Conversation.objects.create(user=request.user, title=title[:120])
        detail = ConversationDetailSerializer(conversation, context=self.get_serializer_context())
        return Response(detail.data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], url_path="messages")
    def send_message(self, request, pk=None):
        """POST /api/coach/conversations/<id>/messages/ - save the prompt and return a reply."""
        conversation = self.get_object()
        serializer = MessageCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        content = serializer.validated_data["content"]

        user_message = ChatMessage.objects.create(
            conversation=conversation,
            role=ChatMessage.Role.USER,
            content=content,
        )
        if conversation.title in {"", "New conversation"}:
            title = " ".join(content.split())
            conversation.title = title[:60] + ("..." if len(title) > 60 else "")
            conversation.save(update_fields=["title", "updated_at"])

        recent_messages = list(
            conversation.messages.order_by("-created_at", "-id")[:12]
        )
        recent_messages.reverse()
        history = [{"role": message.role, "content": message.content} for message in recent_messages]

        snapshot = build_study_snapshot(request.user)
        result = chat_response(snapshot, history)
        assistant_message = ChatMessage.objects.create(
            conversation=conversation,
            role=ChatMessage.Role.ASSISTANT,
            content=result["content"],
            metadata={
                "source": result["source"],
                "provider": result["provider"],
                "model": result.get("model"),
            },
        )
        conversation.save(update_fields=["updated_at"])

        return Response(
            {
                "conversation": ConversationListSerializer(conversation).data,
                "user_message": ChatMessageSerializer(user_message).data,
                "assistant_message": ChatMessageSerializer(assistant_message).data,
                "source": result["source"],
                "provider": result["provider"],
            },
            status=status.HTTP_201_CREATED,
        )


class RecommendationView(APIView):
    """GET /api/coach/recommendations/ - AI-refined or rules-based nudges."""

    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "coach"

    def get(self, request):
        snapshot = build_study_snapshot(request.user)
        payload = recommendation_response(snapshot, limit=4)
        return Response({"generated_at": timezone.now().isoformat(), **payload})


class CoachStatusView(APIView):
    """GET /api/coach/status/ - whether a real AI provider is configured (never leaks keys)."""

    def get(self, request):
        return Response(get_ai_status())
