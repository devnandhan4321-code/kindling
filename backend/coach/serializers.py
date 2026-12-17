from rest_framework import serializers

from coach.models import ChatMessage, Conversation


class ChatMessageSerializer(serializers.ModelSerializer):
    """A persisted chat message with optional provenance metadata."""

    class Meta:
        model = ChatMessage
        fields = ["id", "role", "content", "metadata", "created_at"]
        read_only_fields = ["id", "role", "content", "metadata", "created_at"]


class ConversationListSerializer(serializers.ModelSerializer):
    """Compact thread preview used by the coach sidebar."""

    message_count = serializers.SerializerMethodField()
    last_message = serializers.SerializerMethodField()

    class Meta:
        model = Conversation
        fields = ["id", "title", "message_count", "last_message", "created_at", "updated_at"]

    def get_message_count(self, obj):
        annotated = getattr(obj, "message_count", None)
        return int(annotated) if annotated is not None else obj.messages.count()

    def get_last_message(self, obj):
        message = obj.messages.order_by("-created_at", "-id").only("content").first()
        if message is None:
            return ""
        text = " ".join(message.content.split())
        return text[:90] + ("..." if len(text) > 90 else "")


class ConversationDetailSerializer(ConversationListSerializer):
    """Full thread with ordered messages."""

    messages = ChatMessageSerializer(many=True, read_only=True)

    class Meta(ConversationListSerializer.Meta):
        fields = ConversationListSerializer.Meta.fields + ["messages"]


class ConversationCreateSerializer(serializers.Serializer):
    """Optional custom title for a new thread."""

    title = serializers.CharField(required=False, allow_blank=True, max_length=120)

    def validate_title(self, value):
        return value.strip()


class MessageCreateSerializer(serializers.Serializer):
    """A user's chat message, capped to keep prompts predictable and abuse-resistant."""

    content = serializers.CharField(max_length=2000, trim_whitespace=True)

    def validate_content(self, value):
        content = value.strip()
        if not content:
            raise serializers.ValidationError("Write a message first.")
        return content
