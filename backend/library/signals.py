from django.db.models.signals import post_delete, pre_save
from django.dispatch import receiver

from library.models import Note, QuestionPaper


def _delete_replaced_file(sender, instance):
    """If a stored file changed, delete the previous file from storage."""
    if not instance.pk:
        return
    previous = sender.objects.filter(pk=instance.pk).only("file").first()
    if previous is None or not previous.file:
        return
    new_name = instance.file.name if instance.file else None
    if previous.file.name != new_name:
        previous.file.delete(save=False)


def _delete_file_on_delete(sender, instance):
    """Delete the stored file when its owning record is deleted."""
    if instance.file:
        instance.file.delete(save=False)


@receiver(pre_save, sender=Note)
def note_pre_save(sender, instance, **kwargs):
    _delete_replaced_file(sender, instance)


@receiver(post_delete, sender=Note)
def note_post_delete(sender, instance, **kwargs):
    _delete_file_on_delete(sender, instance)


@receiver(pre_save, sender=QuestionPaper)
def paper_pre_save(sender, instance, **kwargs):
    _delete_replaced_file(sender, instance)


@receiver(post_delete, sender=QuestionPaper)
def paper_post_delete(sender, instance, **kwargs):
    _delete_file_on_delete(sender, instance)
