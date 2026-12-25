import pytest


@pytest.fixture(autouse=True)
def alte_oberflaeche_an(settings):
    """Die frühere Server-Oberfläche (/start/, /login/, /system/ …) ist im Betrieb abgeschaltet (ALT_OBERFLAECHE=0).
    Ihre Tests laufen weiter, deshalb ist sie hier an; Tests der Abschaltung stellen sie selbst wieder aus."""
    settings.ALT_OBERFLAECHE = True
