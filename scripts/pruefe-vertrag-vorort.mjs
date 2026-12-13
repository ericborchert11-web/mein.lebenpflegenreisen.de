#!/usr/bin/env node
/**
 * Prueft die Vorlage "Vertrag vor Ort" (vertrag-vorort-vorlage.js).
 *
 * Abnahmekriterien aus dem Briefing vom 24.11.2026, soweit ohne Browser
 * pruefbar: Summe = Naechte × Pauschale, Preise nur aus den Werten, kein
 * Kaestchen vorbelegt, Absatz "Ihr Auftrag wirkt weiter" woertlich, ENTWURF
 * ohne Freigabe, Pflichtfelder. Nur Fantasiedaten.
 *
 * Aufruf:  node scripts/pruefe-vertrag-vorort.mjs
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const wurzel = join(dirname(fileURLToPath(import.meta.url)), '..');
const VV = require(join(wurzel, 'vertrag-vorort-vorlage.js'));
const quelle = readFileSync(join(wurzel, 'vertrag-vorort-vorlage.js'), 'utf8');

const fehler = [];
const pruefe = (name, bedingung, hinweis = '') => { if (!bedingung) fehler.push(`${name}\n    ${hinweis}`); };

const VEREIN = { name: 'Leben Pflegen Reisen e.V.', strasse: 'Stephanstr. 46', ort: '10559 Berlin',
  register: 'Amtsgericht Charlottenburg, VR 42682 B', email: 'info@lebenpflegenreisen.de', telefon: '0174 3409116' };
// Absichtlich KRUMME Werte: taucht im Dokument trotzdem 300,00 auf, stammt es aus dem Template.
const WERTE_KRUMM = { modelle: { A: { stunden: 11, pauschale_cents: 31111 } },
  zusatzstunde_cents: 3999, steuerhinweis: 'STEUERHINWEIS-AUS-KONFIG',
  freigabe: { werte: false, vertrag: false, kv: false, datenschutz: false } };
const WERTE = { modelle: { A: { stunden: 12, pauschale_cents: 30000 } },
  zusatzstunde_cents: 2500, steuerhinweis: 'Umsatzsteuerfrei nach § 19 UStG (Kleinunternehmerregelung).',
  freigabe: { werte: true, vertrag: true, kv: true, datenschutz: true } };

const FALL = {
  modell: 'A', von: '19:00', bis: '07:00', ersteNacht: '2026-12-01', naechte: 10,
  kundin: { anrede: 'Frau', vorname: 'Erika', nachname: 'Musterfrau', strasse: 'Musterweg 1', plzOrt: '10115 Berlin',
    telefon: '030 1234567', email: 'erika.musterfrau@example.org' },
  handlung: 'eigen', person: { vorname: 'Gertrud', nachname: 'Musterfrau' },
  einrichtung: { name: 'Seniorenresidenz Am Beispielpark', anschrift: 'Beispielallee 5, 14195 Berlin', wohnbereich: 'WB 2, App. 214',
    ansprech: { name: 'Petra Probe', funktion: 'Wohnbereichsleitung', telefon: '030 7654321' },
    zustimmungAm: '2026-11-20', zustimmungDurch: 'Petra Probe' },
  erkl: { widerrufErhalten: true, leistungsbeginn: true, emailPdf: true, datenschutzErhalten: true },
  ort: 'Berlin', datum: '2026-11-24', nameDruck: 'Erika Musterfrau', kvGueltigBis: '2026-12-08',
  nummern: { vertrag: 'LPR-V-2026-001', kv: 'LPR-KV-2026-001', fall: 'LPR-F-2026-001' }
};

// 1 — Rechnung
pruefe('A: 10 × 300 = 3.000', VV.berechne(FALL, WERTE).summe_cents === 300000, JSON.stringify(VV.berechne(FALL, WERTE)));
pruefe('7 Nächte = 2.100', VV.berechne({ ...FALL, naechte: 7 }, WERTE).summe_cents === 210000, '');
pruefe('ein Modell: Feld modell egal', VV.berechne({ ...FALL, modell: '' }, WERTE).summe_cents === 300000, '');
pruefe('ohne Nächte keine Summe', VV.berechne({ ...FALL, naechte: 0 }, WERTE).summe_cents === null, '');
pruefe('Dauer 19–07 = 12', VV.dauer('19:00', '07:00') === 12, '');
pruefe('Nächte 01.–10.12. = 10', VV.naechteZwischen('2026-12-01', '2026-12-10') === 10, '');
pruefe('Nächte über Zeitumstellung (24.–31.03.2027) = 8', VV.naechteZwischen('2027-03-24', '2027-03-31') === 8,
  VV.naechteZwischen('2027-03-24', '2027-03-31'));
pruefe('letzte Nacht über Monatsende', VV.plusTage('2026-12-28', 9) === '2027-01-06', VV.plusTage('2026-12-28', 9));
pruefe('22:00 + 8 h = 06:00', VV.uhrPlus('22:00', 8) === '06:00', VV.uhrPlus('22:00', 8));
pruefe('21:00 + 10 h = 07:00', VV.uhrPlus('21:00', 10) === '07:00', VV.uhrPlus('21:00', 10));
pruefe('Dauer 22–06 = 8', VV.dauer('22:00', '06:00') === 8, '');
pruefe('Eurobetrag deutsch', VV.eur(375000) === '3.750,00 €', VV.eur(375000));

// 2 — Preise nur aus den Werten
const paketKrumm = VV.paketHtml(FALL, WERTE_KRUMM, VEREIN);
const kvKrumm = VV.kvHtml(FALL, WERTE_KRUMM, VEREIN);
for (const [name, html] of [['Paket', paketKrumm], ['KV', kvKrumm]]) {
  for (const fest of ['300,00', '25,00', '3.000,00', '12 Stunden', '§ 19']) {
    pruefe(`${name}: kein fester Wert "${fest}"`, !html.includes(fest), 'Wert steht im Template statt in der Konfiguration');
  }
  pruefe(`${name}: Steuerhinweis aus der Konfiguration`, html.includes('STEUERHINWEIS-AUS-KONFIG'), '');
}
pruefe('Paket: Pauschale A aus Werten', paketKrumm.includes('311,11'), '');
pruefe('Paket: Zusatzstunde aus Werten', paketKrumm.includes('39,99') && kvKrumm.includes('39,99'), '');
pruefe('Paket: Stunden aus Werten', paketKrumm.includes('11 Stunden je Nacht') && kvKrumm.includes('11 Stunden'), '');
// Fassung 2026-11-24-3: kein Ausfall, kein Storno, kein zweites Modell
for (const [name, html] of [['Paket', VV.paketHtml(FALL, WERTE, VEREIN)], ['KV', VV.kvHtml(FALL, WERTE, VEREIN)]]) {
  for (const weg of ['Ausfall', 'Storno', 'stornier', 'abgesagt', 'Modell B', 'Modell A', '24 Stunden vor']) {
    pruefe(`${name}: kein "${weg}"`, !html.includes(weg), '');
  }
}
pruefe('Fassung 2026-12-13-1', VV.FASSUNG === '2026-12-13-1', VV.FASSUNG);
// Quelltext selbst: kein Eurobetrag
const ohneKommentare = quelle.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
pruefe('Quelltext ohne Eurobetrag', !/\d+,\d{2}\s*(€|EUR)/.test(ohneKommentare), (ohneKommentare.match(/\d+,\d{2}\s*(€|EUR)/) || [''])[0]);

// 3 — Kein Kaestchen vorbelegt
const leerFall = { kundin: {}, person: {}, einrichtung: {}, erkl: {} };
const leerPaket = VV.paketHtml(leerFall, WERTE, VEREIN);
pruefe('leeres Formular: kein Kästchen angekreuzt', !/vv-cb[^"]*\ban\b/.test(leerPaket), '');
pruefe('leeres Formular: Ausfülllinien statt Werte', (leerPaket.match(/vv-linie/g) || []).length > 20, '');
const voll = VV.paketHtml(FALL, WERTE, VEREIN);
const angekreuzt = (voll.match(/class="vv-cb[^"]*\ban\b/g) || []).length;
// eigen + Leistungsbeginn + E-Mail + Widerruf erhalten + Datenschutz erhalten = 5
pruefe('volles Formular: genau 5 Kreuze', angekreuzt === 5, String(angekreuzt));

// 4 — Fester Wortlaut
const WIRKT = 'Leben Pflegen Reisen ist ein gemeinnütziger Verein. Niemand verdient hier an Gewinnen. Was nach Deckung unserer Kosten bleibt, fließt vollständig in unsere Arbeit: in Sitzwachen für Menschen, die nachts im Krankenhaus nicht allein sein sollen, in die Schulung unserer Ehrenamtlichen und in begleitete Reisen für Menschen mit Pflegebedarf und ihre Angehörigen. Mit Ihrer Rechnung ermöglichen Sie uns, mehr Gutes zu tun. Dafür danken wir Ihnen.';
pruefe('KV: "Ihr Auftrag wirkt weiter" wörtlich', kvKrumm.includes('Ihr Auftrag wirkt weiter') && kvKrumm.includes(WIRKT), '');
pruefe('Paket: KV als Anlage 3 enthält den Absatz', voll.includes(WIRKT), '');
pruefe('Widerruf: "Vertragsabschlusses"', voll.includes('ab dem Tag des Vertragsabschlusses.'), '');
pruefe('Widerruf: Telefon in der Belehrung', voll.includes('Telefon 0174 3409116, E-Mail info@lebenpflegenreisen.de) mittels'), '');
pruefe('Formular: "Bestellt am (*)/erhalten am (*)"', voll.includes('Bestellt am (*)/erhalten am (*)'), '');
pruefe('Paket: alle Teile', ['Dienstleistungsvertrag', 'Anlage 1 – Widerrufsbelehrung', 'Anlage 2 – Muster-Widerrufsformular',
  'Kostenvoranschlag – Nachtbegleitung', 'Datenschutzinformation'].every((t) => voll.includes(t)), '');
pruefe('Paket: drei Seitenumbrüche + einer', (voll.match(/class="vv-umbruch"/g) || []).length === 4, '');

// 4b — Datenschutzinformation fertig (seit 24.11.2026, Fassung 2026-11-24-2)
pruefe('Datenschutz: keine Pruefvermerke', !voll.includes('[prüfen') && !voll.includes('vv-pruef') && !/Frist festlegen/.test(voll), '');
pruefe('Datenschutz: eigene Fassung', VV.FASSUNG_DATENSCHUTZ === '2026-12-13-1', VV.FASSUNG_DATENSCHUTZ);
// 4c — Familienbericht (27.11.2026, Familienzugang)
pruefe('Vertrag: § 10 Abs. 3 Familienbericht', voll.includes('persönlichen Link, über den nach jedem abgeschlossenen Dienst') && voll.includes('gibt den Link nicht an Dritte weiter'), '');
pruefe('Datenschutz: Abschnitt 4a Familienbericht', voll.includes('4a. Familienbericht (auf Wunsch)') && voll.includes('nicht umkehrbaren Prüfwert'), '');
pruefe('Datenschutz: Portal-Satz ehrlich', voll.includes('legen wir die begleitete Person zusätzlich mit Name und Anschrift in unserem Portal an'), '');
pruefe('Datenschutz: Notfall-Grundlage', voll.includes('Art. 9 Abs. 2 Buchst. c DSGVO'), '');
pruefe('Datenschutz: USA-Grundlage', voll.includes('Data Privacy Framework') && voll.includes('Art. 46 Abs. 2 Buchst. c DSGVO'), '');
pruefe('Datenschutz: Löschfrist drei Monate', voll.includes('spätestens drei Monate nach dem Ende des Einsatzes'), '');

// 5 — Gate
pruefe('ohne Freigabe: Banner', paketKrumm.includes('ENTWURF – FREIGABE AUSSTEHEND') && kvKrumm.includes('ENTWURF – FREIGABE AUSSTEHEND'), '');
pruefe('mit Freigabe: kein Banner', !voll.includes('ENTWURF') && !VV.kvHtml(FALL, WERTE, VEREIN).includes('ENTWURF'), '');
pruefe('Gate: eine fehlende Freigabe genügt', !VV.gate({ ...WERTE, freigabe: { ...WERTE.freigabe, datenschutz: false } }, 'vertrag').freigegeben, '');
pruefe('Gate: KV braucht keine Vertragsfreigabe', VV.gate({ ...WERTE, freigabe: { werte: true, kv: true } }, 'kv').freigegeben, '');
pruefe('Gate: ohne Freigabeobjekt zu', !VV.gate({ modelle: WERTE.modelle }, 'kv').freigegeben, '');

// 6 — Pflichtfelder
pruefe('voller Fall: nichts fehlt', VV.pflichtfehlt(FALL, 'vertrag').length === 0, VV.pflichtfehlt(FALL, 'vertrag').join(' | '));
pruefe('leerer Fall: vieles fehlt', VV.pflichtfehlt(leerFall, 'vertrag').length >= 15, String(VV.pflichtfehlt(leerFall, 'vertrag').length));
pruefe('ohne E-Mail-Einverständnis kein Versand', VV.pflichtfehlt({ ...FALL, erkl: { ...FALL.erkl, emailPdf: false } }, 'vertrag')
  .some((t) => /E-Mail/.test(t)), '');
pruefe('Leistungsbeginn ist freiwillig', VV.pflichtfehlt({ ...FALL, erkl: { ...FALL.erkl, leistungsbeginn: false } }, 'vertrag').length === 0, '');
pruefe('Vertretung ohne Grund fehlt', VV.pflichtfehlt({ ...FALL, handlung: 'vertretung' }, 'vertrag').length === 1, '');
pruefe('ungültige Mail erkannt', VV.pflichtfehlt({ ...FALL, kundin: { ...FALL.kundin, email: 'erika@' } }, 'kv').length === 1, '');

// 7 — Escaping und Mail
const boese = VV.paketHtml({ ...FALL, kundin: { ...FALL.kundin, nachname: '<img src=x onerror=alert(1)>"' } }, WERTE, VEREIN);
pruefe('Eingaben werden maskiert', !boese.includes('<img src=x') && boese.includes('&lt;img'), '');
const m = VV.vertragMail(FALL, VEREIN);
pruefe('Mail-Betreff nur mit Initialen', m.betreff === 'Ihr Vertrag mit Leben Pflegen Reisen e. V. – Nachtbegleitung G. M.', m.betreff);
pruefe('Mail-Anrede', m.text.startsWith('Guten Tag Frau Musterfrau,'), m.text.split('\n')[0]);
pruefe('Mail: kein Name der begleiteten Person', !m.text.includes('Gertrud') && !m.betreff.includes('Gertrud'), '');

// 8 — Muendlich geschlossen, Bestaetigung per Mail
const MU = { ...FALL, abschluss: 'muendlich', nameDruck: '', erkl: { emailPdf: true }, bestaetigtAm: '2026-11-26' };
pruefe('mündlich: nichts fehlt ohne Druckname und Empfangskreuze', VV.pflichtfehlt(MU, 'vertrag').length === 0, VV.pflichtfehlt(MU, 'vertrag').join(' | '));
pruefe('mündlich: E-Mail-Einverständnis Pflicht', VV.pflichtfehlt({ ...MU, erkl: {} }, 'vertrag').some((t) => /E-Mail/.test(t)), '');
const muPaket = VV.paketHtml(MU, WERTE, VEREIN);
pruefe('mündlich: Bestätigungstext', muPaket.includes('mündlich geschlossen') && muPaket.includes('§ 312f Abs. 1 BGB'), '');
pruefe('mündlich: keine Empfangskästchen', !muPaket.includes('Empfangsbestätigungen'), '');
pruefe('mündlich: Leistungsbeginn als Bitte um Textform', muPaket.includes('„Ich verlange ausdrücklich, dass der Verein vor Ablauf der Widerrufsfrist mit der Leistung beginnt.“'), '');
pruefe('mündlich: genau 2 Kreuze (eigen + E-Mail)', (muPaket.match(/class="vv-cb[^"]*\ban\b/g) || []).length === 2, '');
pruefe('mündlich: Unterschriftsfeld Kundin ohne Bild', (muPaket.match(/alt="Unterschrift"/g) || []).length === 0, '');
pruefe('mündlich: Ort, Datum = Bestätigungstag', muPaket.includes('26.11.2026') && muPaket.includes('am <span class="vv-wert">24.11.2026</span>'), '');
pruefe('vor Ort: kein Bestätigungstext', !voll.includes('§ 312f'), '');
const mm = VV.vertragMail(MU, VEREIN);
pruefe('mündlich: Betreff wie Vertrag (Edge-Muster)', mm.betreff === m.betreff, mm.betreff);
pruefe('mündlich: Mail bittet um beide Sätze', mm.text.includes('Ich verlange ausdrücklich') && mm.text.includes('habe ich erhalten'), '');
pruefe('mündlich: Mail ohne Namen der Person', !mm.text.includes('Gertrud'), '');
const ABW = { ...MU, ersteNachtVon: '22:00', ersteNachtBis: '07:00' };
const abwPaket = VV.paketHtml(ABW, WERTE, VEREIN);
pruefe('erste Nacht abweichend: in § 4 und KV', (abwPaket.match(/Abweichend davon: erste Nacht \(\d\d\.\d\d\.\d{4}\) von 22:00 Uhr bis 07:00 Uhr\./g) || []).length >= 2, '');
pruefe('erste Nacht abweichend: ohne Angabe kein Satz', !muPaket.includes('Abweichend davon'), '');
pruefe('erste Nacht abweichend: nur Beginn = Fehler', VV.pflichtfehlt({ ...MU, ersteNachtVon: '22:00' }, 'vertrag').some((t) => /ersten Nacht/.test(t)), '');
pruefe('erste Nacht abweichend: vollständig = nichts fehlt', VV.pflichtfehlt(ABW, 'vertrag').length === 0, VV.pflichtfehlt(ABW, 'vertrag').join(' | '));
const BETREFF_RE = /^Ihr (Vertrag mit|Kostenvoranschlag von) Leben Pflegen Reisen e\. V\. – Nachtbegleitung [A-ZÄÖÜ. ]{0,20}$/;
pruefe('Betreff passt zum Muster der Edge Function', BETREFF_RE.test(mm.betreff) && BETREFF_RE.test(VV.kvMail(FALL, VEREIN).betreff), '');

// 9 — Fassung 2026-11-30-1: Dienstarten, Einsatzliste, Preise je Auftrag (Briefing 27.11.2026)
const DIENSTE_FREI = { nacht12: true, nacht8: true, tag4: true };
const WERTE_NEU = { dienste: {
    nacht12: { bezeichnung: 'Nachtbegleitung', stunden: 12, von: '19:00', bis: '07:00', betrag_cents: 30000 },
    nacht8: { bezeichnung: 'Nachtbegleitung', stunden: 8, von: '22:00', bis: '06:00', betrag_cents: 20000 },
    tag4: { bezeichnung: 'Tagbegleitung', stunden: 4, von: '', bis: '', betrag_cents: 12500 } },
  zusatzstunde_cents: 2500, steuerhinweis: WERTE.steuerhinweis,
  freigabe: { werte: true, vertrag: true, kv: true, datenschutz: true, dienste: DIENSTE_FREI } };
const WERTE_NEU_KRUMM = { dienste: {
    nacht12: { bezeichnung: 'Nachtbegleitung', stunden: 11, von: '19:00', bis: '06:00', betrag_cents: 27777 },
    nacht8: { bezeichnung: 'Nachtbegleitung', stunden: 7, von: '23:00', bis: '06:00', betrag_cents: 19191 },
    tag4: { bezeichnung: 'Tagbegleitung', stunden: 3, von: '', bis: '', betrag_cents: 11313 } },
  zusatzstunde_cents: 3999, steuerhinweis: 'STEUERHINWEIS-AUS-KONFIG', freigabe: { werte: false } };
const naechte = (start, n, dienst) => Array.from({ length: n }, (_, i) => ({ datum: VV.plusTage(start, i), dienst }));

// 9a — Eine Dienstart sieht aus wie Fassung 2026-11-27-1
const EIN = { ...FALL, einsatz: naechte('2026-12-01', 10, 'nacht12'), zeiten: { nacht12: { von: '19:00', bis: '07:00' } } };
pruefe('eine Dienstart: Vertrag wie bisher', VV.paketHtml(EIN, WERTE_NEU, VEREIN) === VV.paketHtml(FALL, WERTE, VEREIN), 'HTML weicht ab');
pruefe('eine Dienstart: KV wie bisher', VV.kvHtml(EIN, WERTE_NEU, VEREIN) === VV.kvHtml(FALL, WERTE, VEREIN), 'HTML weicht ab');
pruefe('alter Entwurf ohne Einsatzliste: 10 Nächte 12 h', VV.berechne(FALL, WERTE_NEU).dienste.nacht12 === 10 && VV.berechne(FALL, WERTE_NEU).summe_cents === 300000, '');

// 9b — Rechenprobe 2 × 275 + 5 × 200 = 1.550 (Abnahme)
const MIX = { ...FALL, einsatz: naechte('2026-11-28', 2, 'nacht12').concat(naechte('2026-11-30', 5, 'nacht8')),
  zeiten: { nacht12: { von: '19:00', bis: '07:00' }, nacht8: { von: '22:00', bis: '06:00' } },
  konditionen: { nacht12: 27500, nacht8: 20000, zusatzstunde: 2500 }, konditionenFrei: true };
const rMix = VV.berechne(MIX, WERTE_NEU);
pruefe('Rechenprobe 2 × 275 + 5 × 200 = 1.550', rMix.summe_cents === 155000 && rMix.naechte === 7 && rMix.gemischt, JSON.stringify(rMix.dienste) + ' ' + rMix.summe_cents);
const mixPaket = VV.paketHtml(MIX, WERTE_NEU, VEREIN);
pruefe('§ 5 Abs. 1 mit beiden Preisen', mixPaket.includes('pauschal <b>275,00 €</b> bei 12 Stunden und <b>200,00 €</b> bei 8 Stunden. Eine begonnene Nacht'), '');
pruefe('§ 5 Abs. 2 Rechnung', mixPaket.includes('Voraussichtliche Gesamtvergütung: 2 Nächte × 275,00 € + 5 Nächte × 200,00 € = <b>1.550,00 €</b>.'), '');
pruefe('§ 4 Abs. 1 a) und b) mit Nächten', mixPaket.includes('Einsatzzeiten: a) <b>12 Stunden je Nacht</b>') && mixPaket.includes('b) <b>8 Stunden je Nacht</b>')
  && mixPaket.includes('Nächte 28.11.–29.11.2026') && mixPaket.includes('Nächte 30.11.–04.12.2026'), '');
pruefe('§ 4 Abs. 2 Zeitraum aus der Liste', mixPaket.includes('erste Nacht <span class="vv-wert">28.11.2026</span>, letzte Nacht <span class="vv-wert">04.12.2026</span>, insgesamt <span class="vv-wert">7</span> Nächte.'), '');
const mixKv = VV.kvHtml(MIX, WERTE_NEU, VEREIN);
pruefe('KV: Umfang je Dienstart', mixKv.includes('2 Nächte mit 12 Stunden (28.11.–29.11.2026), 5 Nächte mit 8 Stunden (30.11.–04.12.2026)'), '');
pruefe('KV: Gesamtbetrag als Rechnung', mixKv.includes('2 × 275,00 € + 5 × 200,00 € = <b>1.550,00 €</b>'), '');
pruefe('KV: ohne Tagbegleitung "Preis je Nacht"', mixKv.includes('Preis je Nacht') && !mixKv.includes('Tagbegleitung'), '');
pruefe('KV: Erreichbarkeit rund um die Uhr', mixKv.includes('telefonische Erreichbarkeit des Vereins rund um die Uhr'), '');
pruefe('Konditionen an die Datenbank', JSON.stringify(VV.konditionen(MIX, WERTE_NEU)) === JSON.stringify({ nacht12: 27500, nacht8: 20000, zusatzstunde: 2500 }), JSON.stringify(VV.konditionen(MIX, WERTE_NEU)));

// 9c — Preise nur aus Werten bzw. Konditionen
const krummMix = { ...MIX, konditionen: undefined, konditionenFrei: undefined, zeiten: {}, tagAngebot: true };
const krummPaket = VV.paketHtml(krummMix, WERTE_NEU_KRUMM, VEREIN), krummKv = VV.kvHtml(krummMix, WERTE_NEU_KRUMM, VEREIN);
pruefe('Dienstarten: Preise aus den Werten', krummPaket.includes('277,77') && krummPaket.includes('191,91') && krummKv.includes('113,13') && krummKv.includes('39,99'), '');
pruefe('Dienstarten: Stunden und Regelzeit aus den Werten', krummPaket.includes('11 Stunden je Nacht') && krummPaket.includes('7 Stunden je Nacht') && krummPaket.includes('23:00') && krummKv.includes('Tagbegleitung, 3 Stunden'), '');
for (const fest of ['275,00', '200,00', '125,00', '300,00', '12 Stunden', '8 Stunden', '4 Stunden', '22:00']) {
  pruefe(`Dienstarten: kein fester Wert "${fest}"`, !krummPaket.includes(fest) && !krummKv.includes(fest), '');
}

// 9d — Gate je Dienstart und Preise je Auftrag
pruefe('Gate: alles frei', VV.gate(WERTE_NEU, 'vertrag', MIX).freigegeben, VV.gate(WERTE_NEU, 'vertrag', MIX).fehlt.join(' | '));
pruefe('Gate: abweichende Preise ohne Freigabe zu', VV.gate(WERTE_NEU, 'vertrag', { ...MIX, konditionenFrei: false }).fehlt.includes('Preise dieses Auftrags'), '');
pruefe('Gate: Standardpreise brauchen keine eigene Freigabe', VV.gate(WERTE_NEU, 'vertrag', { ...MIX, konditionen: { nacht12: 30000, nacht8: 20000, zusatzstunde: 2500 }, konditionenFrei: false }).freigegeben, '');
pruefe('Gate: nicht freigegebene Dienstart sperrt', VV.gate({ ...WERTE_NEU, freigabe: { ...WERTE_NEU.freigabe, dienste: { nacht12: true } } }, 'vertrag', MIX).fehlt.some((t) => /8 Stunden/.test(t)), '');
pruefe('Gate: unbenutzte Dienstart egal', VV.gate({ ...WERTE_NEU, freigabe: { ...WERTE_NEU.freigabe, dienste: { nacht12: true } } }, 'vertrag', EIN).freigegeben, '');
pruefe('Gate: Tagbegleitung im KV braucht ihre Freigabe', !VV.gate({ ...WERTE_NEU, freigabe: { ...WERTE_NEU.freigabe, dienste: { nacht12: true, nacht8: true } } }, 'kv', { ...MIX, tagAngebot: true }).freigegeben, '');

// 9e — Folgevertrag und angepasster KV
const FOLGE = { ...MIX, nummern: { vertrag: 'LPR-V-2026-901', kv: 'LPR-KV-2026-901', fall: 'LPR-F-2026-900' }, tagAngebot: true,
  folge: { vertrags_nr: 'LPR-V-2026-900', fall_nr: 'LPR-F-2026-900', kv_nr: 'LPR-KV-2026-900', kv_datum: '2026-11-25', letzte_nacht: '2026-11-27', alt_cents: 30000 },
  dankeschoen: { von: '2026-11-24', bis: '2026-11-27' }, konditionen: { nacht12: 27500, nacht8: 20000, tag4: 12500, zusatzstunde: 2500 } };
const folgePaket = VV.paketHtml(FOLGE, WERTE_NEU, VEREIN);
pruefe('Folge: Untertitel', folgePaket.includes('Privatauftrag · Folgevertrag zu Vertrags-Nr. <span style="white-space:nowrap"><span class="vv-wert">LPR-V-2026-900</span></span>'), '');
pruefe('Folge: § 4 Abs. 2 Anschluss', folgePaket.includes('Dieser Vertrag schließt an den Vertrag Nr. <span class="vv-wert">LPR-V-2026-900</span> an, der mit der Nacht vom <span class="vv-wert">27.11.2026</span> endet.'), '');
pruefe('Folge: Anlagenzeile', folgePaket.includes('3 Angepasster Kostenvoranschlag</p>'), '');
pruefe('Folge: gleiche Fall-Nr.', folgePaket.includes('Fall-Nr. LPR-F-2026-900'), '');
const folgeKv = VV.kvHtml(FOLGE, WERTE_NEU, VEREIN);
pruefe('angepasster KV: Titel', folgeKv.includes('<h1>Angepasster Kostenvoranschlag – Nacht- und Tagbegleitung in Ihrer Einrichtung</h1>'), '');
pruefe('angepasster KV: ersetzt', folgeKv.includes('ersetzt KV-Nr. LPR-KV-2026-900 vom 25.11.2026'), '');
pruefe('angepasster KV: Einleitung', folgeKv.includes('vielen Dank für Ihr Vertrauen in den vergangenen Tagen.') && folgeKv.includes('gilt für die Nächte ab dem <span class="vv-wert">28.11.2026</span> und ersetzt dafür den Kostenvoranschlag'), '');
pruefe('angepasster KV: Dankeschön mit Beträgen aus Daten', folgeKv.includes('berechnen wir als Dankeschön ebenfalls 275,00 € statt 300,00 € je Nacht.'), '');
pruefe('angepasster KV: Tagbegleitung', folgeKv.includes('Preis je Dienst') && folgeKv.includes('Tagbegleitung, 4 Stunden, für künftige kurze Einsätze, auf Abruf') && folgeKv.includes('Uhrzeit nach Absprache')
  && folgeKv.includes('125,00 €') && folgeKv.includes('Auf Wunsch kommen wir auch tagsüber für vier Stunden') && folgeKv.includes('Nächte und Tagdienste auf Grundlage'), '');
pruefe('Tagbegleitung nicht in der Summe', VV.berechne(FOLGE, WERTE_NEU).summe_cents === 155000, '');
pruefe('Folge-KV-Mail nennt ersetzten KV', VV.kvMail(FOLGE, VEREIN).text.includes('angepassten Kostenvoranschlag') && VV.kvMail(FOLGE, VEREIN).text.includes('LPR-KV-2026-900'), '');
pruefe('ohne Folge kein "Angepasst"', !mixKv.includes('Angepasster') && !mixPaket.includes('Folgevertrag'), '');

// 9f — Annahme per E-Mail (Notfall) und Unterschrift per Scan (Regelfall)
const EM = { ...MIX, abschluss: 'email', nameDruck: '', erkl: { emailPdf: true }, bestaetigtAm: '2026-11-30', nummern: FOLGE.nummern };
const emPaket = VV.paketHtml(EM, WERTE_NEU, VEREIN);
pruefe('E-Mail: Vertragsschluss in Textform', emPaket.includes('Er kommt zustande, sobald die Auftraggeberin / der Auftraggeber ihn in Textform annimmt (eine Antwort per E-Mail genügt). Einer Unterschrift bedarf es nicht.'), '');
pruefe('E-Mail: Unterschriftsbereich ohne Unterschrift', emPaket.includes('Annahme per E-Mail') && emPaket.includes('in Textform, ohne Unterschrift gültig') && !emPaket.includes('alt="Unterschrift"'), '');
pruefe('E-Mail: "diesem Vertrag"', emPaket.includes('die diesem Vertrag beiliegt.') && emPaket.includes('als Antwort auf die E-Mail mit diesem Vertrag') && emPaket.includes('Diesem Vertrag liegt außerdem'), '');
pruefe('E-Mail: keine Vertragsbestätigung', !emPaket.includes('§ 312f') && !emPaket.includes('Vertragsbestätigung'), '');
pruefe('E-Mail: Pflichtfelder wie mündlich', VV.pflichtfehlt(EM, 'vertrag', WERTE_NEU).length === 0, VV.pflichtfehlt(EM, 'vertrag', WERTE_NEU).join(' | '));
const emMail = VV.vertragMail(EM, VEREIN);
pruefe('E-Mail: drei Sätze mit Vertrags-Nr.', emMail.text.includes('„Ich nehme den Vertrag LPR-V-2026-901 an. Ich verlange ausdrücklich, dass der Verein vor Ablauf der Widerrufsfrist mit der Leistung beginnt. Die Widerrufsbelehrung, das Muster-Widerrufsformular und die Datenschutzinformation habe ich erhalten.“'), '');
const SC = { ...MIX, abschluss: 'scan', nameDruck: '', erkl: {}, unterschriften: { verein: 'data:image/png;base64,AAAA' } };
const scPaket = VV.paketHtml(SC, WERTE_NEU, VEREIN);
pruefe('Scan: Vertragsschluss mit Unterschrift und Rücksendung', scPaket.includes('unterschreibt und als Scan oder Foto per E-Mail an den Verein zurückschickt'), '');
pruefe('Scan: nur Unterschrift des Vereins', (scPaket.match(/alt="Unterschrift"/g) || []).length === 1, '');
pruefe('Scan: Kreuze bleiben für Papier frei', (scPaket.match(/class="vv-cb[^"]*\ban\b/g) || []).length === 1 && scPaket.includes('Empfangsbestätigungen'), '');
pruefe('Scan: Pflichtfelder ohne Erklärungen', VV.pflichtfehlt(SC, 'vertrag', WERTE_NEU).length === 0, VV.pflichtfehlt(SC, 'vertrag', WERTE_NEU).join(' | '));
pruefe('Scan: Mail bittet um Scan oder Foto', VV.vertragMail(SC, VEREIN).text.includes('Scan oder ein Foto'), '');
pruefe('Unterschriften: wer unterschreibt am Tablet', VV.kundinAmTablet({ abschluss: 'vorort' }) && !VV.kundinAmTablet(SC) && VV.vereinUnterschreibt(SC) && !VV.vereinUnterschreibt(EM), '');
for (const x of [EM, SC, FOLGE]) pruefe('Betreff passt (' + (x.abschluss || 'folge') + ')', BETREFF_RE.test(VV.vertragMail(x, VEREIN).betreff) && BETREFF_RE.test(VV.kvMail(x, VEREIN).betreff), '');

// 9g — Einsatzliste: Spannen und abweichende Uhrzeiten
pruefe('Nachtliste: Spannen', VV.nachtListe(['2026-12-01', '2026-12-02', '2026-12-05']) === '01.12.–02.12.2026 und 05.12.2026', VV.nachtListe(['2026-12-01', '2026-12-02', '2026-12-05']));
pruefe('Nachtliste: über den Jahreswechsel', VV.nachtListe(['2026-12-31', '2027-01-01']) === '31.12.2026–01.01.2027', VV.nachtListe(['2026-12-31', '2027-01-01']));
const ABW2 = { ...MIX, einsatz: MIX.einsatz.map((n, i) => i === 3 ? { ...n, von: '23:00', bis: '06:00' } : n) };
pruefe('abweichende Uhrzeit einer späteren Nacht', VV.paketHtml(ABW2, WERTE_NEU, VEREIN).includes('Abweichend davon: Nacht vom 01.12.2026 von 23:00 Uhr bis 06:00 Uhr.'), '');
pruefe('abweichende Uhrzeit: nur Beginn = Fehler', VV.pflichtfehlt({ ...MIX, einsatz: [{ datum: '2026-12-01', dienst: 'nacht8', von: '23:00' }] }, 'kv', WERTE_NEU).some((t) => /einer Nacht/.test(t)), '');

// 10 — Fassung 2026-12-13-1: Nachtbegleitung zu Hause (ortArt 'haus')
const HAUS = { ...MIX, abschluss: 'muendlich', ortArt: 'haus', erkl: { emailPdf: true },
  einrichtung: { anschrift: 'Musterweg 1, 10115 Berlin', ansprech: {} }, unterschriften: { verein: 'data:image/png;base64,AAAA' } };
const hausPaket = VV.paketHtml(HAUS, WERTE_NEU, VEREIN);
const hausKv = VV.kvHtml(HAUS, WERTE_NEU, VEREIN);
pruefe('Haus: Pflichtfelder ohne Einrichtung und Zustimmung', VV.pflichtfehlt(HAUS, 'vertrag', WERTE_NEU).length === 0, VV.pflichtfehlt(HAUS, 'vertrag', WERTE_NEU).join(' | '));
pruefe('Haus: ohne Anschrift fehlt Einsatzort', VV.pflichtfehlt({ ...HAUS, einrichtung: { ansprech: {} } }, 'vertrag', WERTE_NEU).includes('Anschrift des Einsatzorts'), '');
pruefe('Haus: Untertitel', hausPaket.includes('Nachtbegleitung zu Hause – Privatauftrag'), '');
pruefe('Haus: Einsatzort Wohnung', hausPaket.includes('Einsatzort: Wohnung der begleiteten Person, <b>Musterweg 1, 10115 Berlin</b>') || hausPaket.includes('Einsatzort: Wohnung der begleiteten Person'), '');
pruefe('Haus: Ansprechperson = Auftraggeberin', hausPaket.includes('Ansprechperson in der Nacht:') && hausPaket.includes('030 1234567'), '');
pruefe('Haus: KV-Titel', hausKv.includes('Nachtbegleitung zu Hause</h1>'), '');
for (const [name, html] of [['Haus-Paket', hausPaket], ['Haus-KV', hausKv]]) {
  for (const weg of ['Einrichtung', 'Pflegepersonal', 'Wohnbereich', 'Apartment', 'neuen Umgebung', 'Storno', 'Ausfall']) {
    pruefe(`${name}: kein "${weg}"`, !html.includes(weg), (html.match(new RegExp('.{60}' + weg + '.{60}')) || [''])[0]);
  }
}
const einrPaket = VV.paketHtml({ ...HAUS, ortArt: 'einrichtung', einrichtung: FALL.einrichtung }, WERTE_NEU, VEREIN);
pruefe('Einrichtung unverändert: Untertitel', einrPaket.includes('Nachtbegleitung in einer Pflege- oder Wohneinrichtung – Privatauftrag'), '');
pruefe('Einrichtung unverändert: Zustimmung', einrPaket.includes('Die Einrichtung wurde informiert und hat zugestimmt am'), '');
pruefe('ohne ortArt = Einrichtung', VV.paketHtml({ ...HAUS, ortArt: undefined, einrichtung: FALL.einrichtung }, WERTE_NEU, VEREIN) === einrPaket, '');

if (fehler.length) {
  console.error(`✗ ${fehler.length} Prüfung(en) fehlgeschlagen:\n  - ` + fehler.join('\n  - '));
  process.exit(1);
}
console.log('✓ Vertrag vor Ort: alle Prüfungen bestanden.');
