from django.db.models import Count, F, Q
from django.http import FileResponse
from django.shortcuts import get_object_or_404
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from library.models import Note, QuestionPaper, Tag
from library.serializers import NoteSerializer, QuestionPaperSerializer


def _download_response(record, filename: str) -> FileResponse:
    """Stream a stored FieldFile as an attachment with its original filename."""
    handle = record.file.open("rb")
    return FileResponse(handle, as_attachment=True, filename=filename or "download")


class NoteViewSet(viewsets.ModelViewSet):
    """CRUD + upload/download/search for study notes."""

    serializer_class = NoteSerializer
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get_queryset(self):
        queryset = (
            Note.objects.filter(user=self.request.user)
            .select_related("subject")
            .prefetch_related("tags")
        )
        params = self.request.query_params
        subject = params.get("subject")
        if subject == "none":
            queryset = queryset.filter(subject__isnull=True)
        elif subject and subject.isdigit():
            queryset = queryset.filter(subject_id=int(subject))
        if params.get("tag"):
            queryset = queryset.filter(tags__slug=params["tag"])
        if params.get("kind"):
            queryset = queryset.filter(kind=params["kind"])
        if params.get("pinned") in {"1", "true", "True"}:
            queryset = queryset.filter(is_pinned=True)
        term = (params.get("search") or "").strip()
        if term:
            queryset = queryset.filter(
                Q(title__icontains=term)
                | Q(content__icontains=term)
                | Q(source_url__icontains=term)
                | Q(original_filename__icontains=term)
                | Q(tags__name__icontains=term)
            )
        return queryset.distinct()

    def perform_create(self, serializer):
        serializer.save(user=self.request.user)

    def perform_update(self, serializer):
        serializer.save()

    @action(detail=True, methods=["get"], url_path="download")
    def download(self, request, pk=None):
        """GET /api/library/notes/<id>/download/ - download the note's uploaded file."""
        note = get_object_or_404(self.get_queryset(), pk=pk)
        if not note.file:
            return Response({"detail": "This note has no file attached."}, status=status.HTTP_404_NOT_FOUND)
        filename = note.original_filename or note.file.name.rsplit("/", 1)[-1]
        return _download_response(note, filename)


class QuestionPaperViewSet(viewsets.ModelViewSet):
    """CRUD + upload/download/search for the question-paper repository."""

    serializer_class = QuestionPaperSerializer
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get_queryset(self):
        queryset = (
            QuestionPaper.objects.filter(user=self.request.user)
            .select_related("subject")
            .prefetch_related("tags")
        )
        params = self.request.query_params
        subject = params.get("subject")
        if subject == "none":
            queryset = queryset.filter(subject__isnull=True)
        elif subject and subject.isdigit():
            queryset = queryset.filter(subject_id=int(subject))
        if params.get("tag"):
            queryset = queryset.filter(tags__slug=params["tag"])
        if params.get("exam_type"):
            queryset = queryset.filter(exam_type=params["exam_type"])
        year = params.get("year")
        if year and str(year).isdigit():
            queryset = queryset.filter(exam_year=int(year))
        term = (params.get("search") or "").strip()
        if term:
            query = (
                Q(title__icontains=term)
                | Q(description__icontains=term)
                | Q(original_filename__icontains=term)
                | Q(tags__name__icontains=term)
            )
            if term.isdigit():
                query |= Q(exam_year=int(term))
            queryset = queryset.filter(query)
        return queryset.distinct()

    def perform_create(self, serializer):
        serializer.save(user=self.request.user)

    @action(detail=True, methods=["get"], url_path="download")
    def download(self, request, pk=None):
        """GET /api/library/papers/<id>/download/ - count and stream the question paper file."""
        paper = get_object_or_404(self.get_queryset(), pk=pk)
        if not paper.file:
            return Response({"detail": "This paper has no file attached."}, status=status.HTTP_404_NOT_FOUND)
        QuestionPaper.objects.filter(pk=paper.pk).update(download_count=F("download_count") + 1)
        filename = paper.original_filename or paper.file.name.rsplit("/", 1)[-1]
        return _download_response(paper, filename)


class TagListAPIView(APIView):
    """GET /api/library/tags/ - the user's tags with note and paper usage counts."""

    def get(self, request):
        tags = (
            Tag.objects.filter(user=request.user)
            .annotate(
                note_count=Count("notes", distinct=True),
                paper_count=Count("papers", distinct=True),
            )
            .order_by("name")
        )
        payload = [
            {
                "id": tag.id,
                "name": tag.name,
                "slug": tag.slug,
                "note_count": tag.note_count,
                "paper_count": tag.paper_count,
            }
            for tag in tags
        ]
        return Response(payload)
