"""Einstellungen der Schreiner-Plattform.

Alle betriebsrelevanten Werte kommen aus Umgebungsvariablen (siehe .env.example).
Fachliche Werte (Stundensatz, Zuschläge, Firmendaten) pflegt der Admin in der App.
"""
import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def env(name, default=None):
    return os.environ.get(name, default)


def env_bool(name, default=False):
    value = os.environ.get(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "ja", "on"}


SECRET_KEY = env("DJANGO_SECRET_KEY", "dev-nur-lokal-unsicher-bitte-in-env-setzen")
DEBUG = env_bool("DJANGO_DEBUG", False)
ALLOWED_HOSTS = [h.strip() for h in env("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1").split(",") if h.strip()]
CSRF_TRUSTED_ORIGINS = [o.strip() for o in env("DJANGO_CSRF_TRUSTED_ORIGINS", "").split(",") if o.strip()]
# Öffentliche Adresse des Betriebs (Caddy oder Tunnel): erlaubt sie und schaltet sichere Cookies ein
DOMAIN = env("DOMAIN", "").strip().lower()
if DOMAIN:
    ALLOWED_HOSTS.append(DOMAIN)
    CSRF_TRUSTED_ORIGINS.append(f"https://{DOMAIN}")

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "django.contrib.humanize",
    "django.contrib.postgres",
    "apps.core",
    "apps.kunden",
    "apps.projekte",
    "apps.kalkulation",
    "apps.belege",
    "apps.posteingang",
    "apps.zeiterfassung",
    "apps.kalender",
    "apps.mobil",
    "apps.plattform",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.locale.LocaleMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "apps.core.middleware.AlteOberflaecheMiddleware",
    "apps.core.middleware.AktuellerBenutzerMiddleware",
    "apps.core.middleware.LoginErforderlichMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
                "apps.core.context_processors.plattform",
            ],
            "builtins": ["apps.core.templatetags.ui"],
        },
    }
]

WSGI_APPLICATION = "config.wsgi.application"

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": env("POSTGRES_DB", "schreiner"),
        "USER": env("POSTGRES_USER", "schreiner"),
        "PASSWORD": env("POSTGRES_PASSWORD", "schreiner"),
        "HOST": env("POSTGRES_HOST", "localhost"),
        "PORT": env("POSTGRES_PORT", "5432"),
        "CONN_MAX_AGE": 60,
    }
}

AUTH_USER_MODEL = "core.Benutzer"
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 10}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
]
LOGIN_URL = "core:login"
LOGIN_REDIRECT_URL = "core:start"
LOGOUT_REDIRECT_URL = "core:login"
SESSION_COOKIE_AGE = 60 * 60 * 24 * 30  # 30 Tage angemeldet bleiben (VPN-geschützt)

LANGUAGE_CODE = "de-de"
TIME_ZONE = "Europe/Berlin"
USE_I18N = True
USE_TZ = True
USE_THOUSAND_SEPARATOR = True

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
STATICFILES_DIRS = [BASE_DIR / "static"]
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage"},
}
if DEBUG or env_bool("TESTING", False):
    STORAGES["staticfiles"] = {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"}

MEDIA_URL = "/dateien/"
MEDIA_ROOT = Path(env("MEDIA_ROOT", BASE_DIR / "media"))
DATA_UPLOAD_MAX_MEMORY_SIZE = 50 * 1024 * 1024
FILE_UPLOAD_MAX_MEMORY_SIZE = 10 * 1024 * 1024

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# Web-App (Ordner app/) wird vom Server unter / ausgeliefert; die bisherige Server-Oberfläche bleibt unter /start/.
WHITENOISE_ROOT = BASE_DIR / "app"
WHITENOISE_INDEX_FILE = True
# Frühere Server-Oberfläche (/start/, /login/, /system/ …): aus. Sie nimmt dieselben Zugänge nur mit Passwort an,
# ohne zweiten Faktor und ohne Sperre nach Fehlversuchen. Nur mit ausdrücklichem ALT_OBERFLAECHE=1 erreichbar
# (z. B. kurz für die Systemverwaltung unter /system/ im Büronetz).
ALT_OBERFLAECHE = env_bool("ALT_OBERFLAECHE", False)
# Schlüssel für verschlüsselte Zugangsdaten (Postfächer, Preis-Links). Leer = aus DJANGO_SECRET_KEY abgeleitet.
PLATTFORM_SCHLUESSEL = env("PLATTFORM_SCHLUESSEL", "")
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
SECURE_CONTENT_TYPE_NOSNIFF = True
X_FRAME_OPTIONS = "DENY"
if env_bool("DJANGO_SECURE_COOKIES", False) or DOMAIN:
    SECURE_HSTS_SECONDS = 60 * 60 * 24 * 180

# Hinter Caddy/Tailscale-Proxy
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SESSION_COOKIE_SECURE = env_bool("DJANGO_SECURE_COOKIES", False) or bool(DOMAIN)
CSRF_COOKIE_SECURE = SESSION_COOKIE_SECURE

# KI (Claude API)
ANTHROPIC_API_KEY = env("ANTHROPIC_API_KEY", "")

# Microsoft 365 / Outlook (App-Registrierung in Entra ID)
M365_TENANT_ID = env("M365_TENANT_ID", "")
M365_CLIENT_ID = env("M365_CLIENT_ID", "")
M365_CLIENT_SECRET = env("M365_CLIENT_SECRET", "")

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {"einfach": {"format": "%(asctime)s %(levelname)s %(name)s: %(message)s"}},
    "handlers": {"console": {"class": "logging.StreamHandler", "formatter": "einfach"}},
    "root": {"handlers": ["console"], "level": env("LOG_LEVEL", "INFO")},
    "loggers": {
        "django.db.backends": {"level": "WARNING"},
        # WeasyPrint-Schriftverarbeitung ist sehr gesprächig
        "fontTools": {"level": "WARNING"},
        "weasyprint": {"level": "WARNING"},
    },
}
