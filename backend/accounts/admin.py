from django.contrib import admin
from django.contrib.auth.admin import UserAdmin as BaseUserAdmin

from accounts.models import User


@admin.register(User)
class UserAdmin(BaseUserAdmin):
    list_display = ("username", "email", "display_name", "daily_goal_minutes", "is_staff", "date_joined")
    search_fields = ("username", "email", "display_name")
    fieldsets = BaseUserAdmin.fieldsets + (
        ("Kindling profile", {"fields": ("display_name", "daily_goal_minutes")}),
    )
    add_fieldsets = BaseUserAdmin.add_fieldsets + (
        ("Kindling profile", {"fields": ("email", "display_name", "daily_goal_minutes")}),
    )
