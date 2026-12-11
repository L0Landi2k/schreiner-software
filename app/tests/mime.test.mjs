import test from "node:test";
import assert from "node:assert/strict";
import { mimeLesen, woerterDekodieren, parameterLesen, adressenLesen, htmlZuText, datumLesen } from "../js/mime.js";

const CRLF = (s) => s.replace(/\r?\n/g, "\r\n");
const b64 = (s) => Buffer.from(s).toString("base64");

test("Kopfzeilen: RFC 2047 (B und Q, gemischte Zeichensätze, benachbarte Wörter), Faltung, Adressen", () => {
  assert.equal(woerterDekodieren("=?UTF-8?B?UmVjaG51bmcgZsO8cg==?= =?UTF-8?Q?_K=C3=BCche?="), "Rechnung für Küche");
  assert.equal(woerterDekodieren("=?iso-8859-1?Q?M=E4ngel_an_T=FCr?="), "Mängel an Tür");
  assert.equal(woerterDekodieren("Re: =?utf-8?q?Gr=C3=BC=C3=9Fe?= aus Haar"), "Re: Grüße aus Haar");
  // UTF-8-Mehrbytezeichen über zwei kodierte Wörter verteilt
  assert.equal(woerterDekodieren("=?UTF-8?B?w6Q=?= =?UTF-8?B?w7Y=?="), "äö");
  const m = mimeLesen(CRLF(`From: =?utf-8?q?Kl=C3=B6pfer_Holz?= <Rechnung@Kloepfer.de>
To: "Rauscher, Anton" <kontakt@schreinereirauscher.de>, buero@schreinereirauscher.de
Cc: a@b.de (Anna)
Subject: Ihre Rechnung
 RE-2026-1 =?utf-8?q?f=C3=BCr_November?=
Date: Wed, 02 Dec 2026 08:15:00 +0100 (CET)
Message-ID: <abc@kloepfer.de>
In-Reply-To: <vorher@schreinereirauscher.de>
References: <erst@x.de> <vorher@schreinereirauscher.de>
List-Unsubscribe: <mailto:ab@x.de>
Auto-Submitted: auto-generated
Precedence: bulk
X-Spam-Flag: YES

Hallo`));
  assert.equal(m.von, "rechnung@kloepfer.de");
  assert.equal(m.vonName, "Klöpfer Holz");
  assert.deepEqual(m.an, ["kontakt@schreinereirauscher.de", "buero@schreinereirauscher.de"]);
  assert.deepEqual(m.cc, ["a@b.de"]);
  assert.equal(m.betreff, "Ihre Rechnung RE-2026-1 für November");
  assert.equal(m.datum, "2026-12-02T07:15:00.000Z");
  assert.equal(m.mid, "abc@kloepfer.de");
  assert.equal(m.antwortAuf, "vorher@schreinereirauscher.de");
  assert.deepEqual(m.kopf.references, ["erst@x.de", "vorher@schreinereirauscher.de"]);
  assert.equal(m.kopf.autoSubmitted, "auto-generated");
  assert.equal(m.kopf.precedence, "bulk");
  assert.equal(m.kopf.spamFlag, true);
  assert.ok(m.kopf.listUnsubscribe.includes("mailto"));
  assert.equal(m.text, "Hallo");
});

test("Parameter: RFC 2231 (filename*=, Fortsetzungen), Anführungszeichen mit Semikolon", () => {
  assert.equal(parameterLesen("attachment; filename*=UTF-8''Rechnung%20M%C3%A4rz.pdf").params.filename, "Rechnung März.pdf");
  assert.equal(parameterLesen("attachment; filename*0*=UTF-8''Lieferschein%20; filename*1*=%C3%9Cbersicht.pdf").params.filename, "Lieferschein Übersicht.pdf");
  assert.equal(parameterLesen("attachment; filename*0=\"Teil eins \"; filename*1=\"zwei.pdf\"").params.filename, "Teil eins zwei.pdf");
  const p = parameterLesen('application/pdf; name="a;b.pdf"; charset=UTF-8');
  assert.equal(p.wert, "application/pdf");
  assert.equal(p.params.name, "a;b.pdf");
  assert.equal(parameterLesen('attachment; filename="=?utf-8?B?R3LDtsOfZS5wZGY=?="').params.filename, "Größe.pdf");
});

test("Adressen: Gruppen, Kommentare, Komma im Namen", () => {
  assert.deepEqual(adressenLesen('"Meier, Petra" <P.Meier@Example.org>, hans@x.de (Hans), Team: a@b.de, c@d.de;'), [
    { name: "Meier, Petra", adresse: "p.meier@example.org" }, { name: "Hans", adresse: "hans@x.de" }, { name: "", adresse: "a@b.de" }, { name: "", adresse: "c@d.de" },
  ]);
});

test("Datum: RFC 2822 mit Zone, ohne Wochentag, Kommentar", () => {
  assert.equal(datumLesen("Thu, 3 Dec 2026 23:30:00 +0100"), "2026-12-03T22:30:00.000Z");
  assert.equal(datumLesen("3 Dec 2026 10:00:00 -0000 (UTC)"), "2026-12-03T10:00:00.000Z");
  assert.equal(datumLesen("Unsinn"), "");
});

test("Verschachteltes multipart: Text vor HTML, alle Anhänge, inline-Bilder, base64/QP/8bit, Zeichensätze", () => {
  const pdf = "%PDF-1.4 Testinhalt";
  const roh = CRLF(`From: a@b.de
Subject: Test
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="aussen"

Präambel wird ignoriert
--aussen
Content-Type: multipart/related; boundary="rel"

--rel
Content-Type: multipart/alternative; boundary=alt

--alt
Content-Type: text/plain; charset=iso-8859-1
Content-Transfer-Encoding: quoted-printable

Sehr geehrte Damen und Herren,=0A=
anbei die R=E4chnung f=FCr die T=FCr.
--alt
Content-Type: text/html; charset=utf-8

<p>HTML-Version</p>
--alt--
--rel
Content-Type: image/png
Content-ID: <logo@x>
Content-Disposition: inline; filename="logo.png"
Content-Transfer-Encoding: base64

${b64("\x89PNG....")}
--rel--
--aussen
Content-Type: application/pdf; name="Rechnung.pdf"
Content-Disposition: attachment; filename="Rechnung.pdf"
Content-Transfer-Encoding: base64

${b64(pdf)}
--aussen
Content-Type: application/octet-stream
Content-Disposition: attachment; filename*=UTF-8''Gr%C3%B6%C3%9Fe.xml
Content-Transfer-Encoding: 8bit

<x>ä</x>
--aussen
Content-Type: application/pdf
Content-Disposition: inline; filename="Lieferschein.pdf"
Content-Transfer-Encoding: base64

${b64(pdf)}
--aussen--
Epilog`);
  const m = mimeLesen(new TextEncoder().encode(roh));
  assert.equal(m.text, "Sehr geehrte Damen und Herren,\nanbei die Rächnung für die Tür.");
  assert.equal(m.anhaenge.length, 4);
  const [logo, rechnung, xml, ls] = m.anhaenge;
  assert.deepEqual([logo.name, logo.inline, logo.typ], ["logo.png", true, "image/png"]);
  assert.deepEqual([rechnung.name, rechnung.inline, rechnung.groesse], ["Rechnung.pdf", false, pdf.length]);
  assert.equal(new TextDecoder().decode(rechnung.bytes), pdf);
  assert.equal(xml.name, "Größe.xml");
  assert.equal(new TextDecoder().decode(xml.bytes), "<x>ä</x>");
  // inline ohne Content-ID (Apple Mail) ist ein echter Anhang
  assert.deepEqual([ls.name, ls.inline], ["Lieferschein.pdf", false]);
});

test("Nur HTML: sauber zu Text (Stil, Skript, Kommentar weg; Tabellen und Absätze als Zeilen; Entitäten)", () => {
  const t = htmlZuText("<html><head><style>p{color:red}</style><title>X</title></head><body><!-- k --><script>alert(1)</script><p>Gr&uuml;&szlig;e&nbsp;aus&#32;Haar</p><table><tr><td>Netto</td><td>100,00&nbsp;&euro;</td></tr></table><br>Ende &amp; aus</body></html>");
  assert.equal(t, "Grüße aus Haar\nNetto 100,00 €\nEnde & aus");
  const m = mimeLesen(CRLF(`From: a@b.de\nContent-Type: text/html; charset=utf-8\nContent-Transfer-Encoding: base64\n\n${b64("<div>Hallo <b>Welt</b></div><div>Zeile 2</div>")}`));
  assert.equal(m.text, "Hallo Welt\nZeile 2");
});

test("Angehängte Mail (message/rfc822) wird rekursiv gelesen, samt ihrer Anhänge", () => {
  const innen = CRLF(`From: Seefelder <rechnung@seefelder.net>\nSubject: Rechnung 555\nMessage-ID: <innen@x>\nContent-Type: multipart/mixed; boundary=i\n\n--i\nContent-Type: text/plain\n\nAnbei Rechnung\n--i\nContent-Type: application/pdf; name=r.pdf\nContent-Transfer-Encoding: base64\n\n${b64("%PDF-1.4")}\n--i--\n`);
  const m = mimeLesen(CRLF(`From: kollege@schreinereirauscher.de\nSubject: WG: Rechnung 555\nContent-Type: multipart/mixed; boundary=a\n\n--a\nContent-Type: text/plain\n\nbitte buchen\n--a\nContent-Type: message/rfc822\n\n${innen}\n--a--\n`));
  assert.equal(m.anhaenge.length, 1);
  const a = m.anhaenge[0];
  assert.equal(a.typ, "message/rfc822");
  assert.equal(a.name, "Rechnung 555.eml");
  assert.equal(a.mail.von, "rechnung@seefelder.net");
  assert.equal(a.mail.anhaenge[0].name, "r.pdf");
  assert.equal(a.mail.text, "Anbei Rechnung");
});

test("Kaputte Mails: fehlende Endmarke, keine Kopfzeilen, unbekannter Zeichensatz – nie ein Absturz", () => {
  const m = mimeLesen(CRLF(`From: a@b.de\nContent-Type: multipart/mixed; boundary=x\n\n--x\nContent-Type: text/plain; charset=gibtesnicht\n\nText ä\n--x\nContent-Type: application/pdf; name=a.pdf\nContent-Transfer-Encoding: base64\n\n${b64("%PDF")}`));
  assert.ok(m.fehler.some((f) => /Endmarke/.test(f)));
  assert.equal(m.text, "Text ä");
  assert.equal(m.anhaenge.length, 1);
  assert.ok(mimeLesen("").fehler.length);
  const ohneName = mimeLesen(CRLF(`From: a@b.de\nContent-Type: multipart/mixed; boundary=x\n\n--x\nContent-Type: application/pdf\nContent-Transfer-Encoding: base64\n\n${b64("%PDF")}\n--x--`));
  assert.equal(ohneName.anhaenge[0].name, "anhang1.pdf");
  // Windows-1252-Text ohne Angabe und 8-Bit-Kopf
  const w = mimeLesen(Uint8Array.from([...Buffer.from("From: a@b.de\r\nSubject: T\xc3\xbcr\r\nContent-Type: text/plain; charset=windows-1252\r\n\r\n", "latin1"), 0x80, 0x20, 0x31]));
  assert.equal(w.betreff, "Tür");
  assert.equal(w.text, "€ 1");
});

test("Technische Teile: Kalenderform in multipart/alternative und Zustellbericht zählen nicht als Anhang", () => {
  const roh = CRLF(`From: Innung <a@innung.example>
To: b@firma.example
Subject: Einladung
Content-Type: multipart/mixed; boundary="X"

--X
Content-Type: multipart/alternative; boundary="Y"

--Y
Content-Type: text/plain; charset=utf-8

Einladung zur Versammlung
--Y
Content-Type: text/calendar; method=REQUEST

BEGIN:VCALENDAR
END:VCALENDAR
--Y--
--X
Content-Type: application/ics; name="einladung.ics"
Content-Disposition: attachment; filename="einladung.ics"

BEGIN:VCALENDAR
END:VCALENDAR
--X--
`);
  const m = mimeLesen(roh);
  assert.deepEqual(m.anhaenge.map((a) => [a.typ, a.inline, !!a.technisch]), [["text/calendar", true, true], ["application/ics", false, false]]);
  const bericht = mimeLesen(CRLF(`From: MAILER-DAEMON@mx.example
Subject: Undelivered Mail
Content-Type: multipart/report; report-type=delivery-status; boundary="R"

--R
Content-Type: text/plain

Zustellung fehlgeschlagen
--R
Content-Type: message/delivery-status

Final-Recipient: rfc822; x@y.example
--R
Content-Type: message/rfc822

From: b@firma.example
Subject: Angebot

Text
--R--
`));
  assert.equal(bericht.kopf.contentType, "multipart/report");
  assert.deepEqual(bericht.anhaenge.filter((a) => !a.inline).map((a) => a.typ), ["message/rfc822"]);
});
