"""Idempotente Annahme von Erfassungen vom Handy (auch nachträglich aus der Offline-Warteschlange)."""
import uuid

from django.db import IntegrityError, transaction
from django.http import JsonResponse

from .models import SyncEintrag


class Ungueltig(Exception):
    """Eingabe kann nie gespeichert werden (Client verwirft den Eintrag)."""

    def __init__(self, meldung, status=400):
        super().__init__(meldung)
        self.meldung = meldung
        self.status = status


def client_uuid(request):
    wert = request.POST.get("client_uuid") or request.headers.get("X-Client-UUID") or ""
    if not wert:
        return None
    try:
        return uuid.UUID(str(wert))
    except ValueError:
        raise Ungueltig("Ungültige Client-ID.")


def annehmen(request, art, erzeugen):
    """Führt ``erzeugen()`` genau einmal je Client-UUID aus.

    ``erzeugen`` liefert (objekt, antwort_dict). Bei einer Wiederholung wird die gespeicherte Antwort
    mit ``doppelt=True`` zurückgegeben, ohne etwas neu anzulegen.
    """
    try:
        uid = client_uuid(request)
        if uid:
            vorhanden = SyncEintrag.objects.filter(client_uuid=uid).first()
            if vorhanden:
                return _doppelt(vorhanden, request)
        try:
            with transaction.atomic():
                sync = SyncEintrag.objects.create(client_uuid=uid, benutzer=request.user, art=art) if uid else None
                obj, antwort = erzeugen()
                antwort = {"ok": True, "art": art, **antwort}
                if sync:
                    sync.objekt_typ = type(obj).__name__ if obj is not None else ""
                    sync.objekt_id = getattr(obj, "pk", None)
                    sync.antwort = antwort
                    sync.save(update_fields=["objekt_typ", "objekt_id", "antwort"])
        except IntegrityError:
            vorhanden = SyncEintrag.objects.filter(client_uuid=uid).first() if uid else None
            if vorhanden:
                return _doppelt(vorhanden, request)
            raise
        return JsonResponse(antwort, status=201)
    except Ungueltig as e:
        return JsonResponse({"ok": False, "fehler": e.meldung}, status=e.status)


def _doppelt(eintrag, request):
    if eintrag.benutzer_id != request.user.pk:
        return JsonResponse({"ok": False, "fehler": "Diese Erfassung gehört zu einem anderen Benutzer."}, status=409)
    return JsonResponse({**(eintrag.antwort or {"ok": True}), "doppelt": True}, status=200)
