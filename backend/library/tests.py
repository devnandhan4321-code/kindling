import os
import shutil
import tempfile
from datetime import timedelta

from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.urls import reverse
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase

from accounts.models import User
from library.models import Note, QuestionPaper, Tag
from library.validators import MAX_UPLOAD_SIZE
from study.models import Subject

PASSWORD = "HearthLight#2026"
PDF_BYTES = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n"


def pdf(name="sample.pdf", content=PDF_BYTES):
    return SimpleUploadedFile(name, content, content_type="application/pdf")


class LibraryTestBase(APITestCase):
    def setUp(self):
        cache.clear()
        self.media_dir = tempfile.mkdtemp(prefix="kindling-media-")
        self.override = override_settings(MEDIA_ROOT=self.media_dir)
        self.override.enable()
        self.addCleanup(self.override.disable)
        self.addCleanup(shutil.rmtree, self.media_dir, True)

        self.user = User.objects.create_user(username="maya", email="maya@example.com", password=PASSWORD)
        self.other = User.objects.create_user(username="other", email="other@example.com", password=PASSWORD)
        self.subject = Subject.objects.create(user=self.user, name="Algorithms")
        self.other_subject = Subject.objects.create(user=self.other, name="Algorithms")
        self.client.force_authenticate(self.user)


class NoteApiTests(LibraryTestBase):
    def test_create_text_note_with_tags(self):
        response = self.client.post(
            reverse("note-list"),
            {
                "title": "  Big-O cheat sheet ",
                "subject": self.subject.pk,
                "content": "Patterns worth recognising",
                "tags": "#Revision, complexity, revision",
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data["title"], "Big-O cheat sheet")
        self.assertEqual(response.data["kind"], "text")
        self.assertEqual(response.data["tags"], ["Revision", "complexity"])
        self.assertEqual(response.data["subject_name"], "Algorithms")
        self.assertEqual(response.data["subject_color"], self.subject.color)
        self.assertFalse(response.data["has_file"])
        self.assertIsNone(response.data["file_url"])
        self.assertEqual(Tag.objects.filter(user=self.user).count(), 2)
        self.assertEqual(Note.objects.get().user, self.user)

    def test_note_requires_some_content(self):
        empty = self.client.post(reverse("note-list"), {"title": "Nothing here"}, format="json")
        self.assertEqual(empty.status_code, status.HTTP_400_BAD_REQUEST)
        blank = self.client.post(reverse("note-list"), {"title": "   ", "content": "Body"}, format="json")
        self.assertEqual(blank.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("title", blank.data)

    def test_link_note_gets_link_kind_and_only_http_urls(self):
        ok = self.client.post(
            reverse("note-list"),
            {"title": "Docs", "source_url": "https://react.dev/learn"},
            format="json",
        )
        self.assertEqual(ok.status_code, status.HTTP_201_CREATED)
        self.assertEqual(ok.data["kind"], "link")
        bad = self.client.post(
            reverse("note-list"),
            {"title": "Bad", "source_url": "javascript:alert(1)"},
            format="json",
        )
        self.assertEqual(bad.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("source_url", bad.data)

    def test_upload_note_file_sets_kind_metadata_and_download_url(self):
        response = self.client.post(
            reverse("note-list"),
            {"title": "Graph walkthrough", "subject": self.subject.pk, "file": pdf("Graph walkthrough.PDF")},
            format="multipart",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data["kind"], "pdf")
        self.assertEqual(response.data["original_filename"], "Graph walkthrough.PDF")
        self.assertEqual(response.data["file_size"], len(PDF_BYTES))
        self.assertTrue(response.data["has_file"])
        self.assertIn("/media/notes/", response.data["file_url"])
        self.assertIn(f"/api/library/notes/{response.data['id']}/download/", response.data["download_url"])

        note = Note.objects.get()
        stored = os.path.join(self.media_dir, note.file.name)
        self.assertTrue(os.path.exists(stored))
        # The stored path is scoped by user and does not reuse the client filename.
        self.assertTrue(note.file.name.startswith(f"notes/user_{self.user.pk}/"))
        self.assertNotIn("Graph walkthrough", note.file.name)

    def test_upload_rejects_disallowed_extension(self):
        bad = SimpleUploadedFile("virus.exe", b"MZ fake", content_type="application/octet-stream")
        response = self.client.post(
            reverse("note-list"), {"title": "Bad file", "file": bad}, format="multipart"
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("file", response.data)
        self.assertEqual(Note.objects.count(), 0)

    def test_upload_rejects_file_over_size_limit(self):
        big = SimpleUploadedFile("huge.pdf", b"0" * (MAX_UPLOAD_SIZE + 1), content_type="application/pdf")
        response = self.client.post(
            reverse("note-list"), {"title": "Too large", "file": big}, format="multipart"
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("file", response.data)
        self.assertEqual(Note.objects.count(), 0)

    def test_download_streams_attachment_and_is_owner_only(self):
        created = self.client.post(
            reverse("note-list"), {"title": "Sheet", "file": pdf("sheet.pdf")}, format="multipart"
        )
        note_id = created.data["id"]
        response = self.client.get(reverse("note-download", args=[note_id]))
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn("attachment", response["Content-Disposition"])
        self.assertIn("sheet.pdf", response["Content-Disposition"])
        body = b"".join(response.streaming_content)
        self.assertEqual(body, PDF_BYTES)
        response.close()

        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.get(reverse("note-download", args=[note_id])).status_code, status.HTTP_404_NOT_FOUND)

    def test_download_without_file_returns_404(self):
        note = Note.objects.create(user=self.user, title="Text only", content="Body")
        response = self.client.get(reverse("note-download", args=[note.pk]))
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_replace_file_deletes_previous_upload(self):
        created = self.client.post(
            reverse("note-list"), {"title": "Sheet", "file": pdf("first.pdf")}, format="multipart"
        )
        note = Note.objects.get(pk=created.data["id"])
        old_path = os.path.join(self.media_dir, note.file.name)
        self.assertTrue(os.path.exists(old_path))

        updated = self.client.patch(
            reverse("note-detail", args=[note.pk]),
            {"file": pdf("second.pdf", PDF_BYTES + b"% second\n")},
            format="multipart",
        )
        self.assertEqual(updated.status_code, status.HTTP_200_OK)
        note.refresh_from_db()
        new_path = os.path.join(self.media_dir, note.file.name)
        self.assertFalse(os.path.exists(old_path))
        self.assertTrue(os.path.exists(new_path))
        self.assertEqual(note.original_filename, "second.pdf")

    def test_remove_file_resets_metadata_when_other_content_remains(self):
        created = self.client.post(
            reverse("note-list"),
            {"title": "Sheet", "content": "Keep this text", "file": pdf()},
            format="multipart",
        )
        note = Note.objects.get(pk=created.data["id"])
        file_path = os.path.join(self.media_dir, note.file.name)
        # Clearing an uploaded file is a JSON null (multipart cannot encode "remove this file").
        response = self.client.patch(
            reverse("note-detail", args=[note.pk]), {"file": None}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        note.refresh_from_db()
        self.assertEqual(note.kind, "text")
        self.assertEqual(note.original_filename, "")
        self.assertEqual(note.file_size, 0)
        self.assertFalse(os.path.exists(file_path))

    def test_removing_only_content_is_rejected(self):
        created = self.client.post(
            reverse("note-list"), {"title": "Sheet", "file": pdf()}, format="multipart"
        )
        response = self.client.patch(
            reverse("note-detail", args=[created.data["id"]]), {"file": None}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_delete_note_removes_upload(self):
        created = self.client.post(
            reverse("note-list"), {"title": "Sheet", "file": pdf()}, format="multipart"
        )
        note = Note.objects.get(pk=created.data["id"])
        file_path = os.path.join(self.media_dir, note.file.name)
        self.assertTrue(os.path.exists(file_path))
        response = self.client.delete(reverse("note-detail", args=[note.pk]))
        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(os.path.exists(file_path))
        self.assertFalse(Note.objects.filter(pk=note.pk).exists())

    def test_cannot_link_another_users_subject(self):
        response = self.client.post(
            reverse("note-list"),
            {"title": "Leak", "content": "Body", "subject": self.other_subject.pk},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("subject", response.data)

    def test_json_tags_list_is_accepted_and_capped(self):
        too_many = [f"tag{i}" for i in range(9)]
        bad = self.client.post(
            reverse("note-list"), {"title": "Many", "content": "x", "tags": too_many}, format="json"
        )
        self.assertEqual(bad.status_code, status.HTTP_400_BAD_REQUEST)
        too_long = self.client.post(
            reverse("note-list"), {"title": "Long", "content": "x", "tags": ["x" * 25]}, format="json"
        )
        self.assertEqual(too_long.status_code, status.HTTP_400_BAD_REQUEST)
        ok = self.client.post(
            reverse("note-list"), {"title": "Fine", "content": "x", "tags": '["graphs", "DP"]'}, format="json"
        )
        self.assertEqual(ok.status_code, status.HTTP_201_CREATED)
        # Tags serialize in the Tag model's stable alphabetical order.
        self.assertEqual(ok.data["tags"], ["DP", "graphs"])

    def test_filters_and_owner_isolation(self):
        mine_pinned = Note.objects.create(
            user=self.user, subject=self.subject, title="Pinned graph note", content="BFS", is_pinned=True
        )
        mine_pinned.tags.add(Tag.objects.create(user=self.user, name="graphs", slug="graphs"))
        Note.objects.create(user=self.user, title="Plain note", content="SQL joins")
        Note.objects.create(user=self.other, title="Other graph note", content="BFS")
        other_tagged = Note.objects.create(user=self.other, title="Other", content="x")
        other_tagged.tags.add(Tag.objects.create(user=self.other, name="graphs", slug="graphs"))

        listing = self.client.get(reverse("note-list"))
        self.assertEqual({row["title"] for row in listing.data}, {"Pinned graph note", "Plain note"})
        self.assertEqual(listing.data[0]["title"], "Pinned graph note")  # pinned first

        self.assertEqual(len(self.client.get(reverse("note-list"), {"search": "bfs"}).data), 1)
        self.assertEqual(len(self.client.get(reverse("note-list"), {"subject": self.subject.pk}).data), 1)
        self.assertEqual(len(self.client.get(reverse("note-list"), {"subject": "none"}).data), 1)
        self.assertEqual(len(self.client.get(reverse("note-list"), {"pinned": "true"}).data), 1)
        self.assertEqual(len(self.client.get(reverse("note-list"), {"tag": "graphs"}).data), 1)
        self.assertEqual(len(self.client.get(reverse("note-list"), {"kind": "text"}).data), 2)

    def test_other_user_cannot_modify_note(self):
        note = Note.objects.create(user=self.other, title="Private", content="Mine")
        self.assertEqual(self.client.patch(reverse("note-detail", args=[note.pk]), {"title": "Hacked"}, format="json").status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.client.delete(reverse("note-detail", args=[note.pk])).status_code, status.HTTP_404_NOT_FOUND)


class QuestionPaperApiTests(LibraryTestBase):
    def payload(self, **overrides):
        data = {
            "title": "DSA End Semester Paper 2024",
            "subject": self.subject.pk,
            "exam_type": "final",
            "exam_year": 2024,
            "description": "Graphs, greedy and dynamic programming.",
            "tags": "graphs, dp",
            "file": pdf("dsa-2024.pdf"),
        }
        data.update(overrides)
        return data

    def test_upload_paper(self):
        response = self.client.post(reverse("paper-list"), self.payload(), format="multipart")
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data["exam_type"], "final")
        self.assertEqual(response.data["exam_year"], 2024)
        self.assertEqual(response.data["original_filename"], "dsa-2024.pdf")
        self.assertEqual(response.data["download_count"], 0)
        self.assertEqual(response.data["tags"], ["dp", "graphs"])
        self.assertIn("/api/library/papers/", response.data["download_url"])
        paper = QuestionPaper.objects.get()
        self.assertTrue(paper.file.name.startswith(f"papers/user_{self.user.pk}/"))

    def test_file_is_required(self):
        data = self.payload()
        data.pop("file")
        multipart = {key: value for key, value in data.items()}
        response = self.client.post(reverse("paper-list"), multipart, format="multipart")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("file", response.data)

    def test_exam_year_bounds(self):
        current_year = timezone.localdate().year
        future = self.client.post(reverse("paper-list"), self.payload(exam_year=current_year + 2), format="multipart")
        ancient = self.client.post(reverse("paper-list"), self.payload(exam_year=1980), format="multipart")
        self.assertEqual(future.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(ancient.status_code, status.HTTP_400_BAD_REQUEST)
        newest = self.client.post(reverse("paper-list"), self.payload(exam_year=current_year + 1), format="multipart")
        self.assertEqual(newest.status_code, status.HTTP_201_CREATED)

    def test_bad_extension_is_rejected(self):
        archive = SimpleUploadedFile("notes.zip", b"PK fake", content_type="application/zip")
        response = self.client.post(reverse("paper-list"), self.payload(file=archive), format="multipart")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("file", response.data)

    def test_download_increments_counter_and_requires_owner(self):
        created = self.client.post(reverse("paper-list"), self.payload(), format="multipart")
        paper_id = created.data["id"]
        first = self.client.get(reverse("paper-download", args=[paper_id]))
        self.assertEqual(first.status_code, status.HTTP_200_OK)
        self.assertIn("attachment", first["Content-Disposition"])
        b"".join(first.streaming_content)
        first.close()
        second = self.client.get(reverse("paper-download", args=[paper_id]))
        b"".join(second.streaming_content)
        second.close()
        self.assertEqual(QuestionPaper.objects.get(pk=paper_id).download_count, 2)

        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.get(reverse("paper-download", args=[paper_id])).status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(QuestionPaper.objects.get(pk=paper_id).download_count, 2)

    def test_update_can_replace_title_and_file_cleans_old(self):
        created = self.client.post(reverse("paper-list"), self.payload(), format="multipart")
        paper = QuestionPaper.objects.get(pk=created.data["id"])
        old_path = os.path.join(self.media_dir, paper.file.name)
        response = self.client.patch(
            reverse("paper-detail", args=[paper.pk]),
            {"title": "Renamed paper", "file": pdf("renamed.pdf", PDF_BYTES + b"% v2\n")},
            format="multipart",
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["title"], "Renamed paper")
        self.assertEqual(response.data["original_filename"], "renamed.pdf")
        paper.refresh_from_db()
        self.assertFalse(os.path.exists(old_path))
        self.assertTrue(os.path.exists(os.path.join(self.media_dir, paper.file.name)))

        delete = self.client.delete(reverse("paper-detail", args=[paper.pk]))
        self.assertEqual(delete.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(os.path.exists(os.path.join(self.media_dir, paper.file.name)))

    def test_filters_search_and_isolation(self):
        QuestionPaper.objects.create(user=self.user, subject=self.subject, title="Graphs final 2024", exam_year=2024, exam_type="final", file="papers/a.pdf")
        QuestionPaper.objects.create(user=self.user, title="SQL quiz 2023", exam_year=2023, exam_type="quiz", file="papers/b.pdf")
        QuestionPaper.objects.create(user=self.other, subject=self.other_subject, title="Graphs final 2024", exam_year=2024, exam_type="final", file="papers/c.pdf")

        all_rows = self.client.get(reverse("paper-list"))
        self.assertEqual(len(all_rows.data), 2)
        self.assertEqual(len(self.client.get(reverse("paper-list"), {"exam_type": "final"}).data), 1)
        self.assertEqual(len(self.client.get(reverse("paper-list"), {"year": 2023}).data), 1)
        self.assertEqual(len(self.client.get(reverse("paper-list"), {"subject": self.subject.pk}).data), 1)
        self.assertEqual(len(self.client.get(reverse("paper-list"), {"subject": "none"}).data), 1)
        self.assertEqual(len(self.client.get(reverse("paper-list"), {"search": "graph"}).data), 1)
        self.assertEqual(len(self.client.get(reverse("paper-list"), {"search": "2023"}).data), 1)


class TagListTests(LibraryTestBase):
    def test_tag_list_counts_notes_and_papers_for_owner(self):
        created = self.client.post(
            reverse("note-list"), {"title": "Note", "content": "x", "tags": "graphs, revision"}, format="json"
        )
        self.assertEqual(created.status_code, status.HTTP_201_CREATED)
        self.client.post(
            reverse("paper-list"),
            {
                "title": "Paper", "exam_year": 2024, "exam_type": "final", "tags": "graphs",
                "file": pdf("paper.pdf"),
            },
            format="multipart",
        )
        self.client.post(
            reverse("note-list"), {"title": "Second note", "content": "y", "tags": "revision"}, format="json"
        )
        other_note = Note.objects.create(user=self.other, title="Other", content="z")
        other_note.tags.add(Tag.objects.create(user=self.other, name="graphs", slug="graphs"))

        response = self.client.get(reverse("library-tags"))
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        by_name = {row["name"]: row for row in response.data}
        self.assertEqual(set(by_name), {"graphs", "revision"})
        self.assertEqual(by_name["graphs"]["note_count"], 1)
        self.assertEqual(by_name["graphs"]["paper_count"], 1)
        self.assertEqual(by_name["revision"]["note_count"], 2)
        self.assertEqual(by_name["graphs"]["slug"], "graphs")

    def test_tag_list_requires_auth(self):
        self.client.force_authenticate(None)
        self.assertEqual(self.client.get(reverse("library-tags")).status_code, status.HTTP_401_UNAUTHORIZED)
