from .middleware import aktueller_benutzer
from .models import AuditLog


def protokollieren(aktion, obj, details=None, benutzer=None):
    benutzer = benutzer or aktueller_benutzer()
    AuditLog.objects.create(
        benutzer=benutzer if benutzer and benutzer.is_authenticated else None,
        aktion=aktion,
        objekt_typ=obj._meta.label_lower,
        objekt_id=str(obj.pk),
        objekt_text=str(obj)[:255],
        details=details or {},
    )
