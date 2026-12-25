"""Rechte am Server: was eine Person sehen und schreiben darf.

Die Rolle kommt aus dem Mitglied (Person ``db.benutzer[person_id].rolle`` → ``db.rollen``). Verwalter sehen und
dürfen alles. Unbekannte Rolle oder Person: keine Preise, nur eigene Termine (sicherer Ausfall).

Für Rollen ohne Preise werden Preisfelder entfernt, bevor Daten das Gerät erreichen. Die Liste ist bewusst fest und
aus dem Code der Web-App abgeleitet (Feldnamen ohne „preis“ im Namen wie ``leistungen[].material`` sind Eurobeträge).
Zurückschreiben dürfen diese Rollen nur eine Positivliste von Feldern.
"""
import copy
import datetime
from dataclasses import dataclass

from .mischen import EINSTELLUNG, LAGERBUCH, NUMMER, eintraege_vereinen, vereinigung

# Listen, die Rollen ohne Preise überhaupt sehen (alles andere, auch künftige Listen, bleibt verborgen)
# Nicht darin: post (Posteingang), belege (Eingangsrechnungen mit Beträgen), ordner, rechnungen, preisquellen ...
SICHTBAR_OHNE_PREISE = {
    "kunden", "projekte", "bestellungen", "lieferscheine", "termine", "zeiten", "benutzer", "rollen", "terminarten",
    "uhren", "materialien", "leistungen", "lieferanten", "moebeltypen", "bausteine", "textbausteine", "aufgaben",
    "feierabende", "stundenabschluesse", "kundenupdates", "checklisten", "inventuren", "abwesenheiten",
    EINSTELLUNG, NUMMER, LAGERBUCH,
}
# Rolle „nur Zeiten“ (Kennzeichen ``nurZeiten`` an der Rolle, z. B. Azubi oder Aushilfe): Stempeluhr, eigenes
# Stundenkonto, eigener Urlaub, eigene Termine. Von Projekten kommen nur die der eigenen Termine an, und davon nur
# Titel, Kunde/Adresse, Hinweise und Unterlagen ohne „nur Büro“ (siehe _nur_zeiten_lesbar). Keine Kundenliste, kein
# Material, keine Bestellungen, kein Lager.
SICHTBAR_NUR_ZEITEN = {
    "benutzer", "rollen", "terminarten", "termine", "zeiten", "uhren", "feierabende", "stundenabschluesse",
    "abwesenheiten", "projekte", "kunden", "aufgaben", EINSTELLUNG,
}
NUR_ZEITEN_PROJEKT = ("id", "nr", "titel", "kundeId", "status", "montageTermin", "hinweise", "geaendert")
NUR_ZEITEN_KUNDE = ("id", "nr", "name", "firma", "strasse", "plz", "ort")
# Abwesenheiten (app/js/urlaub.js): Was Kollegen von einer genehmigten Abwesenheit sehen – Zeitraum und zählende Tage,
# nie Art, Grund oder Bemerkung („krank“ ist für Kollegen nur „abwesend“). Anträge anderer sehen sie gar nicht.
ABWESENHEIT_FUER_ALLE = ("id", "benutzerId", "person", "von", "bis", "halb", "status", "tage", "tageListe")
# Was nur die Entscheidung des Büros setzt (eine Person ohne das Recht „Urlaub genehmigen“ schreibt es nie)
ABWESENHEIT_ENTSCHEIDUNG = ("tage", "tageListe", "artName", "urlaub", "stunden", "krank", "entschiedenVon", "entschieden", "grund")
# Mail-Klassen, die Rollen ohne Preise nie bekommen (zweite Sperre, falls „post“ für sie einmal sichtbar wird)
POST_KLASSEN_NUR_PREISE = {"eingangsrechnung", "mahnung", "zahlung", "lieferantenangebot"}
# Einstellungen, die Rollen ohne Preise weder sehen noch ändern (Posteingang, DATEV, KI-Kosten)
# sowie Zahlungs- und Mahnregeln (Skonto, Mahngebühren, E-Rechnung je Kundenart)
NUR_PREISE_EINSTELLUNG = ("postRegeln.", "datev.", "kiVerbrauch.", "postStand.", "ki.", "regeln.zahlung", "regeln.mahnung", "regeln.erechnung")
# Schreibt nur der Server selbst (Mail-Abruf); Geräte nie
NUR_SERVER_EINSTELLUNG = ("postStand.",)
# Nie am Server speichern (Geheimnisse), egal von wem
GEHEIM_EINSTELLUNG = {"ki.schluessel"}
# Kalkulationswerte (db.werte.*) ohne Preise ausblenden
PREIS_WERTE = {
    "stundensatz", "stundensatzMontage", "materialzuschlag", "kleinmaterial", "fremdzuschlag", "gewinn",
    "gewinnImStundensatz", "rundung", "abschlagProzent", "abschlagAb",
    "fahrtKmPreis",  # An- und Abfahrt: km-Satz ist ein Preis; Personen, Zeiten und km bleiben sichtbar
}
# Pfade je Liste: "a" = Feld, "a[].b" = Feld b in jedem Eintrag der Liste a
PREIS_PFADE = {
    "materialien": ["preis", "preisVerlauf", "ek", "vk"],
    "leistungen": ["material", "verschleiss", "fremd"],
    "projekte": ["rabatt", "auftragStand", "nachkalkulation", "positionen[].preisManuell", "positionen[].zeilen[].betrag",
                 "positionen[].einzel", "positionen[].gesamt",
                 # Belege festschreiben: gesendete Angebots-Fassungen (Positionen mit Preisen) und der beim
                 # Nachtrag anerkannte Stand einer Position (enthält ihren Wert)
                 "angebotFassungen", "positionen[].lautAuftrag"],
    "bausteine": ["zeilen[].betrag"],
    "moebeltypen": ["vorlage[].betrag"],
    "bestellungen": ["zeilen[].preis", "summe"],
    "belege": ["betrag", "netto", "mwst", "brutto"],
    "lieferscheine": ["zeilen[].preis"],
    # Inventur (app/js/lager.js): Das festgehaltene Ergebnis trägt den Einkaufspreis des Tages für den Wert der Differenz
    "inventuren": ["ergebnis[].preis"],
    # Wartungsverträge (app/js/arten.js) tragen die Pauschale. Die Liste ist ohne Preisrecht ohnehin nicht sichtbar
    # (nicht in SICHTBAR_OHNE_PREISE); der Eintrag hier ist die zweite Sperre, falls sie es einmal wird.
    "wartungen": ["preis"],
}
# Was Rollen ohne Preise schreiben dürfen
EIGENE_LISTEN = {"zeiten", "uhren", "termine"}  # nur eigene Einträge, ganz
# Anlegen frei. Aufgaben: ändern/erledigen nur eigene, zugewiesene, „für alle“ und selbst angelegte, löschen nur selbst
# angelegte. Lieferscheine: ändern frei, löschen gar nicht (das Büro bucht zurück)
FREI_OHNE_PREISE = {"aufgaben", "lieferscheine", LAGERBUCH}
# Stundenkonto der Kollegen: Übertrag und Beginn des Kontos sieht ohne Preisrecht nur die Person selbst.
# ``wochenstunden`` fehlt nur, wer ohnehin bloß die eigenen Termine sieht: Mit „alle Termine“ rechnet der Wochenplan
# (app/js/planung.js, wochenplan) daraus die Auslastung jeder Person.
PERSON_NUR_EIGEN = ("kontoStart", "kontoAb", "urlaub")  # ``urlaub`` = Anspruch und Übertrag der Person
PERSON_NUR_PLANUNG = ("wochenstunden",)
FELDER_OHNE_PREISE = {
    # ``hinweise`` (anlegen, „gelesen“ für sich selbst, eigene aufheben) und ``verlauf`` (Einträge mit Beträgen bleiben)
    # werden eigens behandelt, siehe _hinweise_schreiben/_verlauf_schreiben. ``geaendert`` = „Zuletzt geändert“,
    # ``checklisten`` = Vermerk, welche Checklisten-Vorlage am Projekt schon angelegt wurde (app/js/hinweise.js).
    # ``dokumente`` (Projektmappe, app/js/dokumente.js): hochladen ja, ändern und löschen nur eigene; Einträge „nur
    # Büro“ kennt das Gerät nicht, sie bleiben am Server erhalten, siehe _dokumente_schreiben.
    "projekte": {"status", "verlauf", "tags", "fotos", "montageTermin", "entnommen", "entnahme", "notizen", "aufmass", "abnahme",
                 "hinweise", "geaendert", "checklisten", "dokumente",
                 # „Erledigt melden“ beim Kleinauftrag (app/js/artenseite.js): Datum, wer, Notiz, Foto, Unterschrift
                 "erledigt"},
    # Bestand ändert die Werkstatt nur über Entnahme, Rückgabe und Lieferschein (die Web-App bucht jede Änderung ins
    # Lagerbuch; Korrektur von Hand und Inventur-Abschluss bietet sie nur dem Büro an). ``bestandPruefen`` = Vermerk,
    # wenn mehr entnommen wurde, als im Bestand war.
    "materialien": {"bestand", "bestandPruefen"},
    "bestellungen": {"status"},  # dazu zeilen[].geliefert, siehe unten
}
# Überstundenkonto (app/js/stunden.js): ohne Preisrecht nur das eigene Konto sehen und den eigenen Tag eintragen,
# nie Korrekturen buchen, nie bestätigen und nichts in einem bestätigten Monat ändern. Mit Preisrecht (Büro) alles.
STUNDEN_LISTEN = {"feierabende", "stundenabschluesse"}
# Nur Verwalter
NUR_VERWALTER_LISTEN = {"benutzer", "rollen", "preisquellen", "checklisten"}  # Checklisten-Vorlagen sind Einstellungen
NUR_VERWALTER_EINSTELLUNG = ("firma.", "werte.", "regeln.", "outlook.", "datev.", "ki.")
# Rechnungen: nach dem Anlegen nur diese Änderungen
# (``mahnsperre`` = „nicht mahnen“ mit Grund, app/js/zahlungen.js)
RECHNUNG_AENDERBAR = {"bezahltAm", "versendet", "mahnsperre"}
# Dazu wachsen an der Rechnung: Zahlungen und Mahnungen (je Eintrag über die id vereint, vorhandene Einträge bleiben,
# gelöscht wird mit Vermerk) und der DATEV-Exportvermerk ``datev`` (nur anhängen).
RECHNUNG_ANHAENGE = ("zahlungen", "mahnungen")
# Nummernkreise: höchstens so weit auf einmal vorstellen (Schutz vor Verstellen)
NUMMER_SPRUNG = 50


@dataclass
class Sicht:
    """Was eine Person sehen und tun darf. ``kennung`` ändert sich bei jedem Rollenwechsel."""

    verwalter: bool
    preise: bool
    alle_termine: bool
    person_id: str
    person_name: str
    system: bool = False  # Server selbst (Mail-Abruf, Import), nie ein Gerät
    urlaub_genehmigen: bool | None = None  # None = wie ``voll`` (Rollen von vor dem Urlaubskonto)
    nur_zeiten: bool = False
    # nur bei ``nur_zeiten``: Projekte der eigenen Termine und deren Kunden (siehe sicht_fuer)
    eigene_projekte: frozenset = frozenset()
    eigene_kunden: frozenset = frozenset()

    @property
    def voll(self):
        return self.verwalter or self.preise

    @property
    def urlaub(self):
        """Darf Urlaub genehmigen, Krankmeldungen eintragen und sieht die Art jeder Abwesenheit."""
        return self.verwalter or (self.voll if self.urlaub_genehmigen is None else bool(self.urlaub_genehmigen))

    @property
    def kennung(self):
        # Zusatz nur, wenn er vom früheren Verhalten abweicht: bestehende Geräte laden nicht alle neu
        zusatz = ("u" if self.urlaub != self.voll else "") + ("z" if self.nur_zeiten else "")
        return f"{int(self.verwalter)}{int(self.voll)}{int(self.alle_termine or self.verwalter)}{zusatz}:{self.person_id}"


def sicht_fuer(mitglied):
    from .models import Datensatz

    person = None
    if mitglied.person_id:
        d = Datensatz.objects.filter(betrieb=mitglied.betrieb, liste="benutzer", schluessel=mitglied.person_id, geloescht=False).first()
        person = d.daten if d else None
    rolle = None
    if person and person.get("rolle"):
        d = Datensatz.objects.filter(betrieb=mitglied.betrieb, liste="rollen", schluessel=str(person["rolle"]), geloescht=False).first()
        rolle = d.daten if d else None
    if mitglied.verwalter:
        return Sicht(True, True, True, mitglied.person_id, (person or {}).get("name", ""))
    name = (person or {}).get("name", "")
    nur_zeiten = bool(rolle and rolle.get("nurZeiten") is True)
    genehmigen = rolle.get("urlaubGenehmigen") if rolle and isinstance(rolle.get("urlaubGenehmigen"), bool) else None
    projekte, kunden = frozenset(), frozenset()
    if nur_zeiten:
        projekte = eigene_projekte(mitglied.betrieb, mitglied.person_id, name)
        kunden = frozenset(
            str(k) for k in Datensatz.objects.filter(betrieb=mitglied.betrieb, liste="projekte", schluessel__in=projekte, geloescht=False)
            .values_list("daten__kundeId", flat=True) if k)
    return Sicht(
        verwalter=False,
        # „nur Zeiten“ geht vor: nie Preise, nie fremde Termine, nie genehmigen
        preise=bool(rolle and rolle.get("preise") is True) and not nur_zeiten,
        alle_termine=bool(rolle and rolle.get("kalender") == "alle") and not nur_zeiten,
        person_id=mitglied.person_id,
        person_name=name,
        urlaub_genehmigen=False if nur_zeiten else genehmigen,
        nur_zeiten=nur_zeiten,
        eigene_projekte=projekte,
        eigene_kunden=kunden,
    )


def eigene_projekte(betrieb, person_id, person_name, heute=None):
    """Projekte, die eine Person mit der Rolle „nur Zeiten“ sieht: die ihrer eigenen Termine, die noch nicht vorbei
    sind (ab gestern, Zeitzonen-Spielraum), und das, auf das ihre Uhr gerade läuft."""
    from .models import Datensatz

    ab = ((heute or datetime.date.today()) - datetime.timedelta(days=1)).isoformat()
    ids = set()
    for d in Datensatz.objects.filter(betrieb=betrieb, liste__in=("termine", "uhren"), geloescht=False).values_list("liste", "daten"):
        liste, t = d
        if not isinstance(t, dict) or not t.get("projektId"):
            continue
        if liste == "uhren":
            if person_id and t.get("benutzerId") == person_id:
                ids.add(str(t["projektId"]))
        elif person_name and t.get("person") == person_name and str(t.get("bis") or t.get("datum") or "") >= ab:
            ids.add(str(t["projektId"]))
    return frozenset(ids)


def _entfernen(obj, pfad):
    teile = pfad.split("[].", 1)
    if len(teile) == 1:
        if isinstance(obj, dict):
            obj.pop(pfad, None)
        return
    kopf, rest = teile
    for x in (obj.get(kopf) or []) if isinstance(obj, dict) else []:
        _entfernen(x, rest)


def ist_eigen(sicht, liste, daten):
    if not isinstance(daten, dict):
        return False
    if daten.get("benutzerId"):
        return daten.get("benutzerId") == sicht.person_id
    return bool(sicht.person_name) and daten.get("person") == sicht.person_name


def ist_betriebstermin(liste, daten):
    """Termin ohne Person (Betriebsurlaub, Betriebsversammlung ...): gilt dem ganzen Team und ist für alle sichtbar,
    wie in der Web-App (app/js/planung.js, sichtbareTermine). Ändern dürfen ihn nur Rollen mit „alle Termine“."""
    return liste == "termine" and isinstance(daten, dict) and not daten.get("person") and not daten.get("benutzerId")


def _eigen_oder_fuer_alle(sicht, liste, daten):
    return ist_eigen(sicht, liste, daten) or ist_betriebstermin(liste, daten)


def lesbar(sicht, liste, schluessel, daten):
    """Gefilterte Kopie für diese Sicht oder None (nicht sichtbar)."""
    if sicht.verwalter:
        return daten
    if liste in STUNDEN_LISTEN and not sicht.voll and daten is not None and not ist_eigen(sicht, liste, daten):
        return None
    if liste in EIGENE_LISTEN and not sicht.alle_termine and daten is not None and not _eigen_oder_fuer_alle(sicht, liste, daten):
        return None
    if liste == "abwesenheiten" and daten is not None and not sicht.urlaub:
        if not isinstance(daten, dict):
            return None
        if ist_eigen(sicht, liste, daten):
            return daten
        if daten.get("status") != "genehmigt":
            return None
        return {k: daten[k] for k in ABWESENHEIT_FUER_ALLE if k in daten}
    if sicht.preise:
        return daten
    if sicht.nur_zeiten:
        daten = _nur_zeiten_lesbar(sicht, liste, schluessel, daten)
        if daten is None or liste in ("projekte", "kunden"):
            return daten
    if liste == "benutzer" and isinstance(daten, dict) and schluessel != sicht.person_id:
        weg = PERSON_NUR_EIGEN + (() if sicht.alle_termine else PERSON_NUR_PLANUNG)
        if any(k in daten for k in weg):
            daten = {k: v for k, v in daten.items() if k not in weg}
    if liste not in SICHTBAR_OHNE_PREISE:
        return None
    if liste == EINSTELLUNG and schluessel.startswith("werte.") and schluessel[6:] in PREIS_WERTE:
        return None
    if liste == EINSTELLUNG and schluessel.startswith(NUR_PREISE_EINSTELLUNG):
        return None
    if liste == "post" and isinstance(daten, dict) and daten.get("klasse") in POST_KLASSEN_NUR_PREISE:
        return None
    if daten is None or liste not in PREIS_PFADE:
        return daten
    d = copy.deepcopy(daten)
    for p in PREIS_PFADE[liste]:
        _entfernen(d, p)
    if liste == "projekte" and isinstance(d.get("verlauf"), list):
        d["verlauf"] = [v for v in d["verlauf"] if not verlauf_hat_betrag(v)]
    if liste == "projekte" and isinstance(d.get("dokumente"), list):
        d["dokumente"] = [x for x in d["dokumente"] if not dokument_nur_buero(x)]
    return d


def _nur_zeiten_lesbar(sicht, liste, schluessel, daten):
    """Filter für die Rolle „nur Zeiten“ (vor den allgemeinen Regeln für Rollen ohne Preise)."""
    if liste not in SICHTBAR_NUR_ZEITEN:
        return None
    if daten is None:
        return None if liste in ("projekte", "kunden", "aufgaben") else daten
    if liste == "projekte":
        if schluessel not in sicht.eigene_projekte or not isinstance(daten, dict):
            return None
        d = {k: copy.deepcopy(daten[k]) for k in NUR_ZEITEN_PROJEKT if k in daten}
        d["dokumente"] = [x for x in daten.get("dokumente") or [] if not dokument_nur_buero(x)]
        # leere Listen, damit die Web-App mit dem Projekt rechnen kann, ohne dass Inhalte ankommen
        d.update({"positionen": [], "verlauf": [], "tags": []})
        return d
    if liste == "kunden":
        if schluessel not in sicht.eigene_kunden or not isinstance(daten, dict):
            return None
        return {k: daten[k] for k in NUR_ZEITEN_KUNDE if k in daten}
    if liste == "aufgaben":
        return daten if isinstance(daten, dict) and sicht.person_name and daten.get("person") == sicht.person_name else None
    return daten


def dokument_nur_buero(d):
    """Dokument der Projektmappe, das Rollen ohne Preise nicht sehen (Angebot, Rechnung, Vertrag …). Nur ein
    ausdrückliches ``nurBuero: false`` gibt es frei; alles Unklare bleibt beim Büro (sicherer Ausfall)."""
    return not isinstance(d, dict) or d.get("nurBuero") is not False


# Was die Werkstatt an einem eigenen Dokument ändern darf (Löschen = Vermerk ``geloescht`` am Eintrag)
DOKUMENT_AENDERBAR = ("name", "art")


def _dokumente_schreiben(sicht, alt, neu):
    """Dokumente am Projekt von einer Rolle ohne Preise: neue anlegen (immer unter eigenem Namen, nie „nur Büro“),
    eigene umbenennen, umsortieren und löschen (Vermerk). Fremde und „nur Büro“-Einträge bleiben, wie sie sind –
    das Gerät kennt die verborgenen gar nicht und darf sie darum weder löschen noch überschreiben."""
    alt = [d for d in (alt if isinstance(alt, list) else []) if isinstance(d, dict)]
    if not isinstance(neu, list):
        return alt
    eingang = {d.get("id"): d for d in neu if isinstance(d, dict) and d.get("id") is not None}
    aus, bekannt = [], set()
    for d in alt:
        bekannt.add(d.get("id"))
        n = eingang.get(d.get("id"))
        eigen = bool(sicht.person_id) and d.get("benutzerId") == sicht.person_id
        if n is None or not eigen or dokument_nur_buero(d) or d.get("geloescht"):
            aus.append(d)
            continue
        if n.get("geloescht"):
            aus.append({"id": d.get("id"), "name": d.get("name", ""), "art": d.get("art", ""), "nurBuero": False,
                        "benutzerId": d.get("benutzerId"), "zeit": d.get("zeit", ""), "geloescht": n["geloescht"],
                        "geloeschtVon": sicht.person_name or ""})
            continue
        aus.append({**d, **{k: n[k] for k in DOKUMENT_AENDERBAR if isinstance(n.get(k), str)}})
    for d in neu:
        if not isinstance(d, dict) or d.get("id") is None or d.get("id") in bekannt or d.get("geloescht"):
            continue
        bekannt.add(d["id"])
        aus.append({**d, "benutzerId": sicht.person_id, "wer": sicht.person_name or d.get("wer", ""), "nurBuero": False})
    return aus


def verlauf_hat_betrag(v):
    """Verlaufseintrag, der Beträge nennt (wie ``hatBetrag`` in app/js/hinweise.js): Kennzeichen ``nurBuero`` oder,
    bei Einträgen von früher, ein Eurozeichen im Text („Angebot … über 1.200,00 € gesendet“)."""
    return isinstance(v, dict) and (v.get("nurBuero") is True or "€" in str(v.get("text") or ""))


def _verlauf_schreiben(alt, neu):
    """Verlauf von einem Gerät ohne Preisrecht: Es kennt die Einträge mit Beträgen nicht und darf sie darum weder
    löschen noch selbst welche anlegen."""
    if not isinstance(neu, list):
        return alt
    aus = [v for v in neu if isinstance(v, dict) and not verlauf_hat_betrag(v)]
    aus += [v for v in (alt if isinstance(alt, list) else []) if verlauf_hat_betrag(v)]
    return sorted(aus, key=lambda v: str(v.get("zeit") or ""), reverse=True)[:200]


def _hinweise_schreiben(sicht, alt, neu):
    """Hinweise am Projekt (app/js/hinweise.js) von einer Rolle ohne Preise: neue anlegen (immer unter eigenem Namen),
    bei fremden nur das eigene „gelesen“ setzen, eigene ändern und aufheben. Nichts löschen."""
    alt = [h for h in (alt if isinstance(alt, list) else []) if isinstance(h, dict)]
    if not isinstance(neu, list):
        return alt
    eingang = {h.get("id"): h for h in neu if isinstance(h, dict) and h.get("id") is not None}
    aus, bekannt = [], set()
    for h in alt:
        bekannt.add(h.get("id"))
        n = eingang.get(h.get("id"))
        if n is None:
            aus.append(h)
            continue
        eigen = bool(sicht.person_id) and h.get("benutzerId") == sicht.person_id
        ziel = {**n, "benutzerId": h.get("benutzerId"), "wer": h.get("wer"), "zeit": h.get("zeit")} if eigen else dict(h)
        gelesen = dict(h.get("gelesen") or {}) if isinstance(h.get("gelesen"), dict) else {}
        mein = (n.get("gelesen") or {}).get(sicht.person_id) if isinstance(n.get("gelesen"), dict) and sicht.person_id else None
        if mein and sicht.person_id not in gelesen:
            gelesen[sicht.person_id] = mein
        ziel["gelesen"] = gelesen
        aus.append(ziel)
    for h in neu:
        if not isinstance(h, dict) or h.get("id") is None or h.get("id") in bekannt:
            continue
        bekannt.add(h["id"])
        mein = (h.get("gelesen") or {}).get(sicht.person_id) if isinstance(h.get("gelesen"), dict) and sicht.person_id else None
        aus.append({**h, "benutzerId": sicht.person_id, "wer": sicht.person_name or h.get("wer", ""),
                    "gelesen": {sicht.person_id: mein} if mein else {}})
    return aus


def _aufgabe_darf(sicht, alt, selbst_angelegt):
    """Aufgabe ändern oder erledigen ohne Preisrecht: zugewiesene, „für alle“ (ohne Person) und selbst angelegte."""
    person = alt.get("person") or ""
    if not person or (sicht.person_name and person == sicht.person_name):
        return True
    if sicht.person_id and alt.get("vonId") == sicht.person_id:
        return True
    return bool(selbst_angelegt and selbst_angelegt())


def sichtbar(sicht, liste, schluessel, daten):
    """Ob ein (auch gelöschter) Datensatz dieser Sicht überhaupt gemeldet wird."""
    if sicht.verwalter or sicht.preise:
        if liste in EIGENE_LISTEN and not sicht.alle_termine and daten is not None:
            return _eigen_oder_fuer_alle(sicht, liste, daten)
        return True
    return lesbar(sicht, liste, schluessel, daten) is not None or (daten is None and liste in SICHTBAR_OHNE_PREISE)


class Abgelehnt(Exception):
    pass


def schreiben(sicht, liste, schluessel, alt, neu, gesperrt=None, selbst_angelegt=None):
    """Prüft eine Änderung. alt/neu = gespeicherter/eingehender Inhalt (None = gibt es nicht / löschen).

    ``gesperrt(benutzer_id, monat)`` sagt, ob ein Monat im Stundenkonto vom Büro bestätigt ist.
    ``selbst_angelegt()`` sagt, ob die schreibende Person diesen Datensatz angelegt hat (laut Protokoll).
    Liefert den Inhalt, der gespeichert werden soll (bei Rollen ohne Preise auf erlaubte Felder beschränkt),
    oder wirft ``Abgelehnt``.
    """
    if liste in STUNDEN_LISTEN:
        return _stunden_schreiben(sicht, liste, schluessel, alt, neu, gesperrt or (lambda b, m: False))
    if liste == "abwesenheiten":
        return _abwesenheit_schreiben(sicht, alt, neu, gesperrt or (lambda b, m: False))
    if sicht.nur_zeiten and liste not in EIGENE_LISTEN:
        return _nur_zeiten_schreiben(sicht, liste, schluessel, alt, neu)
    if liste == EINSTELLUNG and schluessel in GEHEIM_EINSTELLUNG:
        raise Abgelehnt("Schlüssel und Passwörter werden nicht am Server gespeichert")
    if liste == EINSTELLUNG and schluessel.startswith(NUR_SERVER_EINSTELLUNG) and not sicht.system:
        if neu is not None and alt is not None and _gleich(alt, neu):
            return alt
        raise Abgelehnt("Der Abrufstand der Postfächer wird nur vom Server geschrieben")
    if liste == "post" and neu is None and alt is not None and not sicht.system:
        raise Abgelehnt("Mails werden nicht gelöscht, nur verdichtet (stub)")
    if liste == EINSTELLUNG and schluessel.startswith("kiVerbrauch.") and neu is not None and not sicht.system:
        if not sicht.voll:
            raise Abgelehnt("KI-Verbrauch nur mit Preisrecht")
        return ki_verbrauch_max(alt, neu)
    if liste == "rechnungen":
        if not sicht.voll:
            raise Abgelehnt("Rechnungen nur mit Preisrecht")
        if alt is not None:
            if neu is None:
                raise Abgelehnt("Rechnungen können nicht gelöscht werden, nur storniert")
            erlaubt = dict(alt)
            for k in RECHNUNG_AENDERBAR:
                if k in neu:
                    erlaubt[k] = neu[k]
            if neu.get("storniert") is True:
                erlaubt["storniert"] = True
            for k in RECHNUNG_ANHAENGE:
                if k in alt or k in neu:
                    erlaubt[k] = eintraege_vereinen(alt.get(k), neu.get(k))
            if isinstance(alt.get("datev"), list) or isinstance(neu.get("datev"), list):
                erlaubt["datev"] = vereinigung(alt.get("datev"), neu.get("datev"), "am")
            fest = RECHNUNG_AENDERBAR | set(RECHNUNG_ANHAENGE) | {"storniert", "datev", "_g"}
            unterschiede = {k for k in set(alt) | set(neu) if k not in fest and alt.get(k) != neu.get(k)}
            if unterschiede:
                raise Abgelehnt("Rechnungen sind festgeschrieben (geändert: " + ", ".join(sorted(unterschiede)[:5]) + ")")
            return erlaubt
        return neu
    if liste == NUMMER:
        if neu is None:
            raise Abgelehnt("Nummernkreise können nicht gelöscht werden")
        if not sicht.voll:
            raise Abgelehnt("Nummernkreise ändert das Büro")
        alt_w, neu_w = _zahl((alt or {}).get("w")), _zahl(neu.get("w"))
        if neu_w < alt_w:
            return alt
        if alt is not None and neu_w > alt_w + NUMMER_SPRUNG and not sicht.verwalter:
            raise Abgelehnt("Nummernkreis zu weit vorgestellt")
        return {"w": neu_w}
    if liste == LAGERBUCH and not sicht.verwalter:
        if alt is not None or neu is None:
            raise Abgelehnt("Lagerbuch-Einträge sind unveränderlich")
        return neu
    if sicht.verwalter:
        return neu
    if liste in NUR_VERWALTER_LISTEN:
        raise Abgelehnt("Benutzer und Rollen ändert nur der Verwalter")
    if liste == EINSTELLUNG and schluessel.startswith(NUR_VERWALTER_EINSTELLUNG):
        raise Abgelehnt("Firmendaten, Kalkulationswerte, DATEV und KI-Einstellungen ändert nur der Verwalter")
    if liste in EIGENE_LISTEN:
        if not sicht.alle_termine:
            if alt is not None and not ist_eigen(sicht, liste, alt):
                raise Abgelehnt("Nur eigene Einträge")
            if neu is not None:
                neu = {**neu, "benutzerId": sicht.person_id, "person": sicht.person_name or neu.get("person", "")}
        return neu
    if liste == "kundenupdates" and not sicht.voll:
        return _kundenupdate_schreiben(sicht, alt, neu)
    if liste == "inventuren" and not sicht.voll:
        return _inventur_schreiben(sicht, alt, neu)
    if sicht.preise:
        return neu
    # Ab hier: Rollen ohne Preise
    if liste in FREI_OHNE_PREISE:
        if neu is None and alt is not None:
            if liste == "lieferscheine":
                raise Abgelehnt("Lieferscheine löscht das Büro")
            if liste == "aufgaben" and not (selbst_angelegt and selbst_angelegt()):
                raise Abgelehnt("Aufgaben anderer löscht das Büro")
        if liste == "aufgaben" and neu is not None:
            if alt is None:
                neu = {**neu, "vonId": sicht.person_id, "von": sicht.person_name or neu.get("von", "")}
            elif not _aufgabe_darf(sicht, alt, selbst_angelegt):
                raise Abgelehnt("Aufgaben anderer ändert das Büro")
            else:
                neu = {**neu, **{k: alt[k] for k in ("vonId", "von") if k in alt}}
        return neu
    if liste == EINSTELLUNG and schluessel.startswith(NUR_PREISE_EINSTELLUNG):
        raise Abgelehnt("Posteingang-Regeln und DATEV nur mit Preisrecht")
    if liste == "belege":
        # Abgeben (z. B. Quittung fotografiert) ja, danach sieht und ändert ihn nur das Büro
        if alt is None and neu is not None:
            return neu
        raise Abgelehnt("Belege bearbeitet das Büro")
    if liste in FELDER_OHNE_PREISE:
        if alt is None or neu is None:
            raise Abgelehnt("Anlegen und Löschen nur mit Preisrecht")
        aus = copy.deepcopy(alt)
        for k in FELDER_OHNE_PREISE[liste]:
            if liste == "projekte" and k == "hinweise":
                if "hinweise" in neu or "hinweise" in alt:
                    aus[k] = _hinweise_schreiben(sicht, alt.get(k), neu.get(k))
            elif liste == "projekte" and k == "verlauf":
                if "verlauf" in neu:
                    aus[k] = _verlauf_schreiben(alt.get(k), neu[k])
            elif liste == "projekte" and k == "dokumente":
                if "dokumente" in neu or "dokumente" in alt:
                    aus[k] = _dokumente_schreiben(sicht, alt.get(k), neu.get(k))
            elif k in neu:
                aus[k] = neu[k]
        if liste == "bestellungen":
            geliefert = {z.get("id"): z.get("geliefert") for z in neu.get("zeilen") or [] if isinstance(z, dict)}
            for z in aus.get("zeilen") or []:
                if isinstance(z, dict) and z.get("id") in geliefert and geliefert[z["id"]] is not None:
                    z["geliefert"] = geliefert[z["id"]]
        return aus
    raise Abgelehnt("Keine Berechtigung für " + liste)


def _kundenupdate_schreiben(sicht, alt, neu):
    """Kunden-Updates (app/js/kundeninfo.js): die Werkstatt schlägt Fotos vor, freigeben und senden nur das Büro.

    Ohne Preisrecht: eigene Vorschläge anlegen, ändern und zurückziehen; nie den Status über „vorschlag“ hinaus.
    """
    if alt is not None and not (ist_eigen(sicht, "kundenupdates", alt) and alt.get("status") == "vorschlag"):
        raise Abgelehnt("Freigegebene Kunden-Updates ändert das Büro")
    if neu is None:
        return None
    if neu.get("status") != "vorschlag":
        raise Abgelehnt("Kunden-Updates gibt das Büro frei")
    return {**neu, "benutzerId": sicht.person_id, "von": sicht.person_name or neu.get("von", "")}


def _inventur_schreiben(sicht, alt, neu):
    """Inventur (app/js/lager.js) ohne Preisrecht: in einer laufenden Inventur zählen (``gezaehlt`` je Material, immer
    unter eigenem Namen), sonst nichts – nicht starten, nicht abschließen, nicht löschen, kein Ergebnis schreiben."""
    if alt is None or neu is None:
        raise Abgelehnt("Inventur startet und löscht das Büro")
    if alt.get("status") != "laeuft":
        raise Abgelehnt("Diese Inventur ist abgeschlossen")
    bisher = alt.get("gezaehlt") if isinstance(alt.get("gezaehlt"), dict) else {}
    eingang = neu.get("gezaehlt") if isinstance(neu.get("gezaehlt"), dict) else None
    if eingang is None:
        return alt
    gezaehlt = {}
    for k, v in eingang.items():
        if not isinstance(v, dict):
            continue
        if k in bisher and _gleich(bisher[k], v):
            gezaehlt[k] = bisher[k]
        else:
            gezaehlt[k] = {"menge": v.get("menge"), "buch": v.get("buch"), "wer": sicht.person_name or v.get("wer", ""),
                           "zeit": v.get("zeit", "")}
    return {**alt, "gezaehlt": gezaehlt}


def _nur_zeiten_schreiben(sicht, liste, schluessel, alt, neu):
    """Rolle „nur Zeiten“: außer Zeiten, Uhr, eigenen Terminen, Feierabend und Abwesenheiten (eigene Regeln) nur
    Hinweise an den eigenen Projekten (lesen bestätigen, neue anlegen) und das Abhaken zugewiesener Aufgaben."""
    if liste == "projekte" and alt is not None and neu is not None and schluessel in sicht.eigene_projekte:
        aus = copy.deepcopy(alt)
        if "hinweise" in neu or "hinweise" in alt:
            aus["hinweise"] = _hinweise_schreiben(sicht, alt.get("hinweise"), neu.get("hinweise"))
        return aus
    if liste == "aufgaben" and alt is not None and neu is not None and sicht.person_name and alt.get("person") == sicht.person_name:
        return {**alt, **{k: neu[k] for k in ("erledigt", "erledigtAm", "erledigtVon") if k in neu}}
    raise Abgelehnt("Mit dieser Rolle lassen sich nur Zeiten, eigene Termine und Abwesenheiten eintragen")


def _monate(von, bis):
    """Monate „JJJJ-MM“ von ``von`` bis ``bis`` (ISO-Datum), höchstens fünf Jahre."""
    try:
        j, m = int(str(von)[:4]), int(str(von)[5:7])
        ende = str(bis or von)[:7]
    except ValueError:
        return
    for _ in range(60):
        monat = f"{j:04d}-{m:02d}"
        if monat > ende:
            return
        yield monat
        j, m = (j + 1, 1) if m == 12 else (j, m + 1)


def _abwesenheit_fest(d, gesperrt):
    """Genehmigte Abwesenheit, die in einen vom Büro bestätigten Monat des Stundenkontos reicht."""
    if not isinstance(d, dict) or d.get("status") != "genehmigt":
        return False
    return any(gesperrt(d.get("benutzerId") or "", m) for m in _monate(d.get("von"), d.get("bis")))


def _abwesenheit_schreiben(sicht, alt, neu, gesperrt):
    """Urlaub, Krank und andere Abwesenheiten (app/js/urlaub.js).

    Genehmigtes zählt im Stundenkonto: In einem bestätigten Monat ändert daran niemand etwas, bevor das Büro die
    Bestätigung aufhebt. Mit dem Recht „Urlaub genehmigen“ sonst alles. Ohne: eigene Anträge stellen, ändern und
    zurückziehen; eigenes Genehmigtes nur zurücknehmen, solange es ganz in der Zukunft liegt (wird wieder Antrag).
    Nie selbst genehmigen, ablehnen oder die festgehaltenen Tage setzen.
    """
    if alt is not None and neu is not None and _gleich(alt, neu):
        return alt
    if not sicht.system and (_abwesenheit_fest(alt, gesperrt) or _abwesenheit_fest(neu, gesperrt)):
        raise Abgelehnt("Der Monat ist im Stundenkonto bestätigt. Erst die Bestätigung aufheben.")
    if sicht.urlaub:
        return neu
    if alt is not None and not (sicht.person_id and alt.get("benutzerId") == sicht.person_id):
        raise Abgelehnt("Nur eigene Abwesenheiten")
    if alt is not None:
        status = alt.get("status")
        heute = datetime.date.today().isoformat()
        if status == "genehmigt" and not str(alt.get("von") or "") > heute:
            raise Abgelehnt("Genehmigtes, das schon begonnen hat, nimmt das Büro zurück")
        if status not in ("beantragt", "genehmigt"):
            raise Abgelehnt("Entschiedene Anträge ändert das Büro. Bitte einen neuen Antrag stellen.")
    if neu is None:
        if alt is not None and alt.get("status") != "beantragt":
            raise Abgelehnt("Genehmigtes wird zurückgenommen, nicht gelöscht")
        return None
    if neu.get("status") not in ("beantragt", "storniert"):
        raise Abgelehnt("Genehmigen und ablehnen kann nur das Büro")
    aus = {k: v for k, v in neu.items() if k not in ABWESENHEIT_ENTSCHEIDUNG}
    return {**aus, "benutzerId": sicht.person_id, "person": sicht.person_name or neu.get("person", "")}


def _stunden_schreiben(sicht, liste, schluessel, alt, neu, gesperrt):
    if sicht.voll:
        return neu
    if liste == "stundenabschluesse":
        raise Abgelehnt("Monate bestätigt das Büro")
    for d in (alt, neu):
        if d is None:
            continue
        if not ist_eigen(sicht, liste, d):
            raise Abgelehnt("Nur das eigene Stundenkonto")
        if d.get("art") == "korrektur":
            raise Abgelehnt("Korrekturen und Auszahlungen bucht das Büro")
        if gesperrt(d.get("benutzerId") or sicht.person_id, str(d.get("datum") or "")[:7]):
            raise Abgelehnt("Dieser Monat ist vom Büro bestätigt")
    if neu is not None:
        datum = str(neu.get("datum") or "")
        # Ein Tag je Person: Schlüssel = Person + Datum (so kann niemand einen Tag eines Kollegen vorab belegen)
        if schluessel != f"{sicht.person_id}-{datum}":
            raise Abgelehnt("Schlüssel passt nicht zu Person und Datum")
        morgen = (datetime.date.today() + datetime.timedelta(days=1)).isoformat()  # Zeitzonen-Spielraum
        if datum > morgen:
            raise Abgelehnt("Tage in der Zukunft können nicht eingetragen werden")
        neu = {**neu, "benutzerId": sicht.person_id, "person": sicht.person_name or neu.get("person", "")}
    return neu


def _zahl(x):
    try:
        return int(float(x))
    except (TypeError, ValueError):
        return 0


def _gleich(a, b):
    from .mischen import gleich

    return gleich(a, b)


def _betrag(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return 0.0


def ki_verbrauch_max(alt, neu):
    """KI-Verbrauch eines Monats ({"w": {eur, aufrufe}}) sinkt nie: je Feld das Maximum aus Server und Gerät."""
    a = (alt or {}).get("w") if isinstance((alt or {}).get("w"), dict) else {}
    n = (neu or {}).get("w") if isinstance((neu or {}).get("w"), dict) else {}
    return {"w": {"eur": round(max(_betrag(a.get("eur")), _betrag(n.get("eur"))), 4),
                  "aufrufe": max(_zahl(a.get("aufrufe")), _zahl(n.get("aufrufe")))}}
