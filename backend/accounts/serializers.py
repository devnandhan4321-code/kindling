import re

from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers
from rest_framework_simplejwt.serializers import TokenObtainPairSerializer

User = get_user_model()

USERNAME_RE = re.compile(r"^[\w.@+-]+$")


class UserSerializer(serializers.ModelSerializer):
    """Public account representation; username and id are immutable."""

    class Meta:
        model = User
        fields = ["id", "username", "email", "display_name", "daily_goal_minutes", "date_joined"]
        read_only_fields = ["id", "username", "date_joined"]
        extra_kwargs = {"email": {"validators": []}}

    def validate_email(self, value: str) -> str:
        email = value.strip().lower()
        existing = User.objects.filter(email__iexact=email)
        if self.instance is not None:
            existing = existing.exclude(pk=self.instance.pk)
        if existing.exists():
            raise serializers.ValidationError("An account with this email already exists.")
        return email

    def validate_display_name(self, value: str) -> str:
        return value.strip()


class RegisterSerializer(serializers.ModelSerializer):
    """Creates a user after Django's password validators pass."""

    password = serializers.CharField(write_only=True, style={"input_type": "password"}, trim_whitespace=False)
    password_confirm = serializers.CharField(
        write_only=True, required=False, style={"input_type": "password"}, trim_whitespace=False
    )

    class Meta:
        model = User
        fields = [
            "id",
            "username",
            "email",
            "display_name",
            "password",
            "password_confirm",
            "daily_goal_minutes",
            "date_joined",
        ]
        read_only_fields = ["id", "date_joined"]
        extra_kwargs = {
            "username": {"validators": []},
            "email": {"validators": []},
            "display_name": {"required": False},
        }

    def validate_username(self, value: str) -> str:
        username = value.strip()
        if len(username) < 3:
            raise serializers.ValidationError("Username must be at least 3 characters long.")
        if not USERNAME_RE.match(username):
            raise serializers.ValidationError("Use letters, digits and @/./+/-/_ only.")
        if User.objects.filter(username__iexact=username).exists():
            raise serializers.ValidationError("That username is already taken.")
        return username

    def validate_email(self, value: str) -> str:
        email = value.strip().lower()
        if User.objects.filter(email__iexact=email).exists():
            raise serializers.ValidationError("An account with this email already exists.")
        return email

    def validate_display_name(self, value: str) -> str:
        return value.strip()

    def validate(self, attrs):
        password = attrs.get("password")
        confirm = attrs.pop("password_confirm", None)
        if confirm is not None and password != confirm:
            raise serializers.ValidationError({"password_confirm": "Passwords do not match."})
        try:
            validate_password(password)
        except DjangoValidationError as exc:
            raise serializers.ValidationError({"password": list(exc.messages)}) from exc
        return attrs

    def create(self, validated_data):
        password = validated_data.pop("password")
        return User.objects.create_user(password=password, **validated_data)


class LoginSerializer(TokenObtainPairSerializer):
    """Accepts either a username or an email address in the `username` field."""

    def validate(self, attrs):
        identifier = (attrs.get(self.username_field) or "").strip()
        if "@" in identifier:
            user = User.objects.filter(email__iexact=identifier).first()
            if user is not None:
                attrs[self.username_field] = user.username
        else:
            attrs[self.username_field] = identifier
        data = super().validate(attrs)
        data["user"] = UserSerializer(self.user).data
        return data
