import threading

from django.conf import settings
from django.shortcuts import redirect
from django.urls import reverse

_lokal = threading.local()


def aktueller_benutzer():
    return getattr(_lokal, "benutzer", None)


class AktuellerBenutzerMiddleware:
    """Merkt sich den angemeldeten Benutzer für das Änderungsprotokoll."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        _lokal.benutzer = request.user if getattr(request, "user", None) and request.user.is_authenticated else None
        try:
            return self.get_response(request)
        finally:
            _lokal.benutzer = None


class LoginErforderlichMiddleware:
    """Alle Seiten außer Login, statische Dateien und PWA-Manifest erfordern eine Anmeldung."""

    # /kalender/ics/ schützt ein geheimes Token im Link (Kalender-Abo in Outlook)
    OFFEN = ("/api/v1/", "/login", "/static/", "/manifest.webmanifest", "/sw.js", "/offline", "/system/login", "/gesund", "/kalender/ics/", "/fortschritt/")

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if not request.user.is_authenticated and not request.path.startswith(self.OFFEN):
            if request.headers.get("HX-Request"):
                from django.http import HttpResponse

                antwort = HttpResponse(status=204)
                antwort["HX-Redirect"] = reverse(settings.LOGIN_URL)
                return antwort
            return redirect(f"{reverse(settings.LOGIN_URL)}?next={request.get_full_path()}")
        return self.get_response(request)


class AlteOberflaecheMiddleware:
    """Im Server-Betrieb mit öffentlicher Adresse ist nur die Web-App erreichbar (Schnittstelle /api/v1/,
    Gesundheitsprüfung und Projektseite für Kunden). Die frühere Server-Oberfläche und /system/ antworten dann mit 404."""

    OFFEN = ("/api/v1/", "/gesund", "/fortschritt/")  # Projektseite für Kunden (geheimer Link)

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if not settings.ALT_OBERFLAECHE and not request.path.startswith(self.OFFEN):
            from django.http import Http404

            raise Http404
        return self.get_response(request)
