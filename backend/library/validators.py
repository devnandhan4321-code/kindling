from pathlib import Path

from django.core.exceptions import ValidationError

MAX_UPLOAD_SIZE = 10 * 1024 * 1024  # 10 MB
MAX_UPLOAD_SIZE_MB = MAX_UPLOAD_SIZE // (1024 * 1024)

NOTE_EXTENSIONS = {".pdf", ".png", ".jpg", ".jpeg", ".webp", ".doc", ".docx", ".txt", ".md"}
PAPER_EXTENSIONS = {".pdf", ".png", ".jpg", ".jpeg", ".webp", ".doc", ".docx"}

ALLOWED_LABEL_NOTE = "PDF, PNG, JPG, WEBP, DOC/DOCX, TXT or MD"
ALLOWED_LABEL_PAPER = "PDF, PNG, JPG, WEBP or DOC/DOCX"


def validate_upload(uploaded_file, allowed_extensions: set[str], allowed_label: str):
    """Validate an uploaded file; raises Django ValidationError for API-friendly 400 errors."""
    if uploaded_file is None:
        raise ValidationError("No file was provided.")
    size = getattr(uploaded_file, "size", 0) or 0
    if size <= 0:
        raise ValidationError("The uploaded file is empty.")
    if size > MAX_UPLOAD_SIZE:
        raise ValidationError(f"File is too large. The maximum size is {MAX_UPLOAD_SIZE_MB} MB.")
    extension = Path(uploaded_file.name or "").suffix.lower()
    if extension not in allowed_extensions:
        raise ValidationError(
            f"Unsupported file type '{extension or 'unknown'}'. Allowed formats: {allowed_label}."
        )
    return uploaded_file


def validate_note_file(uploaded_file):
    """Allow study notes in document, text and image formats up to 10 MB."""
    return validate_upload(uploaded_file, NOTE_EXTENSIONS, ALLOWED_LABEL_NOTE)


def validate_paper_file(uploaded_file):
    """Allow question papers in PDF, image and document formats up to 10 MB."""
    return validate_upload(uploaded_file, PAPER_EXTENSIONS, ALLOWED_LABEL_PAPER)
