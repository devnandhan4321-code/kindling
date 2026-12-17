from django.contrib.auth.models import AbstractUser
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models


class User(AbstractUser):
    """Kindling's user: Django's secure auth user plus a few study preferences."""

    email = models.EmailField("email address", unique=True)
    display_name = models.CharField(max_length=80, blank=True)
    daily_goal_minutes = models.PositiveIntegerField(
        default=90,
        validators=[MinValueValidator(15), MaxValueValidator(720)],
        help_text="Personal daily focus goal in minutes (15-720).",
    )

    class Meta:
        ordering = ["username"]

    def __str__(self) -> str:
        return self.display_name or self.username

    @property
    def first_name_display(self) -> str:
        """Name used in greetings: display name's first word, else username."""
        source = self.display_name.strip() or self.username
        return source.split()[0]
