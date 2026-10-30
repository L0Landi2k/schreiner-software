from django.conf import settings

from .models import Firma


def plattform(request):
    if not getattr(request, "user", None) or not request.user.is_authenticated:
        return {"firma_name": Firma.aktuell().name}
    from .navigation import navigation_fuer

    return {
        "firma_name": Firma.aktuell().name,
        "navigation": navigation_fuer(request),
        "ki_verfuegbar": bool(settings.ANTHROPIC_API_KEY),
    }
