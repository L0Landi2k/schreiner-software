"""Nur für die lokale Sichtprüfung: PWA-Routen einbinden und den ICS-Feed ohne Anmeldung erreichbar machen."""
from config.settings import *  # noqa: F401,F403

ROOT_URLCONF = "apps.mobil.tests.urls_dev"
MIDDLEWARE = [m for m in MIDDLEWARE if m != "apps.core.middleware.LoginErforderlichMiddleware"] + [  # noqa: F405
    "apps.mobil.tests.settings_dev.LoginMitAbo",
]


class LoginMitAbo:
    """Wie LoginErforderlichMiddleware, aber /kalender/ics/ ist offen (so soll es im Hauptprojekt werden)."""

    def __init__(self, get_response):
        from apps.core.middleware import LoginErforderlichMiddleware

        self.inner = LoginErforderlichMiddleware(get_response)
        self.get_response = get_response

    def __call__(self, request):
        if request.path.startswith("/kalender/ics/"):
            return self.get_response(request)
        return self.inner(request)
