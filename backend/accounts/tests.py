from django.core.cache import cache
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from accounts.models import User

STRONG_PASSWORD = "HearthLight#2026"


class RegistrationTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.url = reverse("auth-register")
        self.payload = {
            "username": "maya",
            "email": "Maya@Example.com",
            "display_name": "Maya Rao",
            "password": STRONG_PASSWORD,
            "password_confirm": STRONG_PASSWORD,
            "daily_goal_minutes": 120,
        }

    def test_register_creates_account_and_returns_tokens(self):
        response = self.client.post(self.url, self.payload, format="json")
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertIn("access", response.data)
        self.assertIn("refresh", response.data)
        self.assertEqual(response.data["user"]["email"], "maya@example.com")
        self.assertNotIn("password", response.data["user"])

        user = User.objects.get(username="maya")
        self.assertTrue(user.check_password(STRONG_PASSWORD))
        self.assertEqual(user.daily_goal_minutes, 120)

    def test_register_rejects_mismatched_confirmation(self):
        payload = {**self.payload, "password_confirm": "SomethingElse#2026"}
        response = self.client.post(self.url, payload, format="json")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("password_confirm", response.data)
        self.assertFalse(User.objects.filter(username="maya").exists())

    def test_register_rejects_weak_password(self):
        payload = {**self.payload, "password": "password", "password_confirm": "password"}
        response = self.client.post(self.url, payload, format="json")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("password", response.data)

    def test_register_rejects_duplicate_email_case_insensitively(self):
        User.objects.create_user(username="first", email="taken@example.com", password=STRONG_PASSWORD)
        payload = {**self.payload, "email": "TAKEN@example.com"}
        response = self.client.post(self.url, payload, format="json")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("email", response.data)

    def test_register_rejects_invalid_username_characters(self):
        payload = {**self.payload, "username": "maya rao!"}
        response = self.client.post(self.url, payload, format="json")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("username", response.data)


class LoginAndTokenTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(
            username="dev", email="dev@example.com", password=STRONG_PASSWORD, display_name="Dev"
        )

    def test_login_with_username(self):
        response = self.client.post(
            reverse("auth-login"), {"username": "dev", "password": STRONG_PASSWORD}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["user"]["username"], "dev")
        self.assertTrue(response.data["access"])
        self.assertTrue(response.data["refresh"])

    def test_login_with_email_resolves_username(self):
        response = self.client.post(
            reverse("auth-login"), {"username": "DEV@example.com", "password": STRONG_PASSWORD}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["user"]["id"], self.user.id)

    def test_login_rejects_wrong_password(self):
        response = self.client.post(
            reverse("auth-login"), {"username": "dev", "password": "WrongPass#2026"}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_refresh_rotates_and_logout_blacklists(self):
        login = self.client.post(
            reverse("auth-login"), {"username": "dev", "password": STRONG_PASSWORD}, format="json"
        )
        access, refresh = login.data["access"], login.data["refresh"]

        rotated = self.client.post(reverse("auth-refresh"), {"refresh": refresh}, format="json")
        self.assertEqual(rotated.status_code, status.HTTP_200_OK)
        new_refresh = rotated.data["refresh"]
        self.assertNotEqual(new_refresh, refresh)

        # The old refresh token was rotated and blacklisted by SimpleJWT.
        stale = self.client.post(reverse("auth-refresh"), {"refresh": refresh}, format="json")
        self.assertEqual(stale.status_code, status.HTTP_401_UNAUTHORIZED)

        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {access}")
        logout = self.client.post(reverse("auth-logout"), {"refresh": new_refresh}, format="json")
        self.assertEqual(logout.status_code, status.HTTP_200_OK)

        replay = self.client.post(reverse("auth-refresh"), {"refresh": new_refresh}, format="json")
        self.assertEqual(replay.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_logout_refuses_another_users_refresh_token(self):
        other = User.objects.create_user(username="other", email="other@example.com", password=STRONG_PASSWORD)
        other_login = self.client.post(
            reverse("auth-login"), {"username": other.username, "password": STRONG_PASSWORD}, format="json"
        )
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {other_login.data['access']}")
        login = self.client.post(
            reverse("auth-login"), {"username": "dev", "password": STRONG_PASSWORD}, format="json"
        )
        response = self.client.post(reverse("auth-logout"), {"refresh": login.data["refresh"]}, format="json")
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertIn("belongs to another account", response.data["detail"])


class ProfileTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(
            username="maya", email="maya@example.com", password=STRONG_PASSWORD
        )
        self.client.force_authenticate(self.user)

    def test_me_requires_authentication(self):
        self.client.force_authenticate(None)
        self.assertEqual(self.client.get(reverse("auth-me")).status_code, status.HTTP_401_UNAUTHORIZED)

    def test_me_returns_profile(self):
        response = self.client.get(reverse("auth-me"))
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["username"], "maya")
        self.assertEqual(response.data["daily_goal_minutes"], 90)

    def test_patch_profile_updates_goal_and_display_name(self):
        response = self.client.patch(
            reverse("auth-me"), {"daily_goal_minutes": 150, "display_name": "Maya Rao"}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.user.refresh_from_db()
        self.assertEqual(self.user.daily_goal_minutes, 150)
        self.assertEqual(self.user.display_name, "Maya Rao")

    def test_patch_profile_validates_goal_bounds(self):
        too_high = self.client.patch(reverse("auth-me"), {"daily_goal_minutes": 9999}, format="json")
        too_low = self.client.patch(reverse("auth-me"), {"daily_goal_minutes": 1}, format="json")
        self.assertEqual(too_high.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(too_low.status_code, status.HTTP_400_BAD_REQUEST)

    def test_patch_profile_rejects_email_of_another_account(self):
        User.objects.create_user(username="other", email="taken@example.com", password=STRONG_PASSWORD)
        response = self.client.patch(reverse("auth-me"), {"email": "TAKEN@example.com"}, format="json")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("email", response.data)
