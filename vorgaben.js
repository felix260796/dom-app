'use strict';
/* DOM – Vorgaben: alle Annahmen der App an einer Stelle, in den Einstellungen änderbar.
 * Jede Vorgabe hat einen Standardwert. Geänderte Werte liegen in state.settings.vorgaben (wird per Cloud abgeglichen).
 * vorgabe(k) liefert den Wert, vorgabeText(k, { nr, betrag, … }) setzt Platzhalter wie {nr} ein.
 * Seiten: 'rechnungen' (Rechnungen & Mahnungen), 'ablauf' (Abläufe & Listen) und in 'preise' Aufschläge, Angebotstexte,
 * Firmendaten und die Preisliste selbst (gespeichert in 'preisliste').
 * Wird vor allen Bereichen geladen; nutzt app.js-Helfer erst zur Laufzeit. */
const VORGABEN = {
  rechnungen: [
    ['Zahlung', [
      { k: 'zahlungsziel', l: 'Zahlungsziel in Tagen', t: 'zahl', d: 14 },
      { k: 'abschlagPlan', l: 'Abschläge in % (der letzte Teil kommt mit der Schlussrechnung)', t: 'plan', d: [30, 40, 30], h: 'Je Angebot bzw. Projekt änderbar (Karte „Zahlungsplan“ beim Angebot und im Projekt unter Geld).' },
      { k: 'abschlagVorauszahlung', l: 'Vorauszahlung vor Baustart (eigene Art, ankreuzen)', t: 'vz', d: 0, h: 'Nicht automatisch der erste Abschlag: nur der angekreuzte Teil gilt als Vorauszahlung. Dann steht im Zahlungsplan „als Vorauszahlung vor Baustart“ und im eingeplanten Projekt der Hinweis „Vorauszahlung vor Baustart fällig“, bis die Abschlagsrechnung dieses Teils bezahlt ist. Je Angebot bzw. Projekt änderbar.' },
      { k: 'rechnungQr', l: 'QR-Code zum Bezahlen auf Rechnung und Mahnung (GiroCode, IBAN in den Firmendaten)', t: 'janein', d: 'ja' },
      { k: 'abschlagFortschritt', l: 'Beim Abschlag den Baufortschritt anzeigen (z. B. „60 % fertig“)', t: 'janein', d: 'ja' },
      { k: 'mahnFrist', l: 'Neue Frist bei Erinnerung und Mahnung in Tagen', t: 'zahl', d: 7 },
    ]],
    ['Texte auf der Rechnung', [
      { k: 'textRechnungAbschlag', l: 'Einleitung Abschlagsrechnung', t: 'text', d: 'vielen Dank für Ihren Auftrag. Vereinbarungsgemäß berechnen wir Ihnen eine Abschlagszahlung von {prozent} % der Auftragssumme.' },
      { k: 'textRechnungSchluss', l: 'Einleitung Schlussrechnung', t: 'text', d: 'vielen Dank für Ihren Auftrag. Für die ausgeführten Leistungen berechnen wir Ihnen:' },
      { k: 'textStorno', l: 'Einleitung Stornorechnung', t: 'text', d: 'hiermit stornieren wir unsere {art} Nr. {nr} vom {datum}. Sie wird mit dieser Stornorechnung vollständig aufgehoben.' },
      { k: 'textZahlung', l: 'Zahlungsaufforderung', t: 'text', d: 'Bitte überweisen Sie den Betrag von {betrag} bis zum {faellig} unter Angabe der Rechnungsnummer {nr}.' },
      { k: 'textAufbewahrung', l: 'Hinweis zur Aufbewahrung (auf jeder Rechnung an Privatkunden)', t: 'text', d: 'Bitte bewahren Sie diese Rechnung zwei Jahre auf (§ 14b UStG).' },
      { k: 'textGruss', l: 'Grußformel', t: 'zeile', d: 'Mit freundlichen Grüßen' },
    ]],
    ['Zahlungserinnerung und Mahnungen', [
      { k: 'textErinnerung', l: 'Zahlungserinnerung', t: 'text', d: 'sicher ist es Ihrer Aufmerksamkeit entgangen: Für unsere {art} Nr. {nr} vom {datum}, fällig am {faellig}, konnten wir bisher keinen Zahlungseingang feststellen.' },
      { k: 'textMahnung1', l: '1. Mahnung', t: 'text', d: 'trotz unserer Zahlungserinnerung vom {vorher} ist der Betrag für unsere {art} Nr. {nr} vom {datum} noch offen.' },
      { k: 'textMahnung2', l: '2. Mahnung', t: 'text', d: 'trotz unserer 1. Mahnung vom {vorher} ist der Betrag für unsere {art} Nr. {nr} vom {datum} weiterhin offen. Wir bitten Sie dringend um Zahlung.' },
      { k: 'textMahnFrist', l: 'Zahlungsaufforderung in Erinnerung und Mahnung', t: 'text', d: 'Bitte überweisen Sie den offenen Betrag von {betrag} bis zum {frist}.' },
      { k: 'textMahnSchluss', l: 'Schlusssatz', t: 'text', d: 'Sollte sich Ihre Zahlung mit diesem Schreiben überschnitten haben, betrachten Sie es bitte als gegenstandslos.' },
    ]],
    ['Begleittext beim Senden (Mail, WhatsApp)', [
      { k: 'mailAngebotBetreff', l: 'Angebot: Betreff der Mail ({nr}, {betreff} = Projektname, {kunde})', t: 'zeile', d: 'Angebot {nr} – {betreff}', h: 'Am iPhone und iPad steht der Betreff auch als erste Zeile im Text, damit die Nummer bei WhatsApp oben steht.' },
      { k: 'mailAngebot', l: 'Angebot', t: 'text', d: '{anrede}\n\nvielen Dank für das angenehme Gespräch. Anbei erhalten Sie unser Angebot Nr. {nr}. Bei Fragen melden Sie sich gerne.\n\nFreundliche Grüße\n{firma}' },
      { k: 'mailRechnung', l: 'Rechnung', t: 'text', d: '{anrede}\n\nanbei erhalten Sie unsere {art} Nr. {nr} über {betrag}. Bitte überweisen Sie den Betrag bis zum {faellig}.\n\nVielen Dank und freundliche Grüße\n{firma}' },
      { k: 'mailMahnung', l: 'Erinnerung und Mahnung', t: 'text', d: '{anrede}\n\nzu unserer Rechnung Nr. {nr} vom {datum} konnten wir noch keinen Zahlungseingang feststellen. Anbei unsere {stufe}.\n\nFreundliche Grüße\n{firma}' },
    ]],
  ],
  iphone: [
    ['Für alle Geräte', [
      { k: 'faceIdNach', l: 'Face ID wieder verlangen nach so vielen Minuten außerhalb der App (0 = jedes Mal)', t: 'zahl', d: 5, h: 'Gilt nur auf Geräten, auf denen Face ID oben eingeschaltet ist.' },
      { k: 'kalenderErinnerung', l: 'Erinnerung im iPhone-Kalender so viele Minuten vor dem Termin (0 = keine)', t: 'zahl', d: 0, h: 'Die Mitteilung von DOM vor Terminen stellst du unter „Mitteilungen aufs iPhone“ ein. Meist reicht eine der beiden.' },
      { k: 'routeKarte', l: 'Routen öffnen in', t: 'wahl', d: 'google', o: [['google', 'Google Maps'], ['apple', 'Apple Karten']], h: 'Gilt für das Routen-Zeichen neben jeder Anschrift (Kunde, Partner, Termin) und für „Route für heute“. Die Route startet an deinem Standort. Bei „Route für heute“ nimmt Google Maps alle Termine als Stopps, Apple Karten nur den nächsten.' },
    ]],
  ],
  push: [
    ['Morgenübersicht', [
      { k: 'pushMorgen', l: 'Uhrzeit der Morgenübersicht (leer = aus)', t: 'zeile', d: '07:00', h: 'Zum Beispiel 07:00. Die Mitteilung zeigt, was heute ansteht, wie die Seite „Heute“.' },
      { k: 'pushNachfassen', l: 'Angebote zum Nachfassen erwähnen', t: 'janein', d: 'ja' },
      { k: 'pushGeld', l: 'Überfällige und fällige Rechnungen erwähnen', t: 'janein', d: 'ja' },
      { k: 'pushBaustelle', l: 'Lieferungen, Mängel und Baustarts erwähnen', t: 'janein', d: 'ja' },
    ]],
    ['Kontakt halten (Anrufen und Treffen)', [
      { k: 'pushPflege', l: 'An fällige Anrufe und Treffen per Mitteilung erinnern, bis erledigt', t: 'janein', d: 'ja', h: 'Ab wann, bis wann und wie oft: Einstellungen › Abläufe & Listen › Kontakt halten.' },
    ]],
    ['Termine', [
      { k: 'pushTermin', l: 'Erinnerung so viele Minuten vor jedem Termin (0 = aus)', t: 'zahl', d: 60, h: 'Es zählen die Termine der Person, der dieses Gerät gehört (unten im Menü einstellbar).' },
    ]],
    ['App-Symbol', [
      { k: 'appBadge', l: 'Zahl der offenen Punkte am App-Symbol zeigen', t: 'janein', d: 'ja' },
    ]],
  ],
  ablauf: [
    ['Vor-Ort-Termin', [
      { k: 'aufnahmeEinverstaendnis', l: 'Vor der Gesprächsaufnahme fragen, ob der Kunde einverstanden ist', t: 'janein', d: 'ja', h: 'Einmal je Vorgang. „Ja“ wird mit Uhrzeit und Namen vermerkt, ohne „Ja“ startet keine Aufnahme.' },
      { k: 'audioAblage', l: 'Gesprächsaufnahmen in der Cloud ablegen (zum Nachhören auf jedem Gerät)', t: 'janein', d: 'ja', h: 'Nur mit Cloud-Abgleich. Auf der Seite „Aufnahme prüfen“ gibt es dann an jeder Zeile „Ab hier anhören“.' },
      { k: 'audioBehaltenMonate', l: 'Abgelegte Aufnahmen nach so vielen Monaten löschen', t: 'zahl', d: 6 },
      { k: 'auswertungCloud', l: 'Gespräch in der Cloud auswerten (Supabase-Funktion „auswertung“)', t: 'janein', d: 'ja', h: 'Braucht den Gemini-Schlüssel als Secret GEMINI_API_KEY in Supabase (Anleitung AUSWERTUNG_EINRICHTEN.md). Klappt es nicht, wertet das Gerät wie bisher selbst aus.' },
      { k: 'aufnahmeTeilMin', l: 'Lange Aufnahmen in Stücke teilen, alle so viele Minuten', t: 'zahl', d: 30, h: 'Die Aufnahme läuft ohne Grenze weiter. Jedes Stück wird gleich ausgewertet und hinten ans Gespräch gehängt.' },
      { k: 'spaeterMinuten', l: '„Ich komme später“: Auswahl in Minuten (eine Zeile je Wert)', t: 'liste', d: ['10', '15', '20', '30'] },
      { k: 'textSpaeter', l: 'Nachricht „Ich komme später“', t: 'text', d: '{anrede}\nich bin etwas später bei Ihnen, in etwa {minuten} Minuten. Bitte entschuldigen Sie.\nViele Grüße\n{name}', h: '{anrede} = Briefanrede des Kunden, {minuten}, {name} = wer das Gerät hat, {firma}. Geht per SMS, WhatsApp oder Mail, du tippst nur noch „Senden“.' },
      { k: 'ordnerBereich', l: 'Bilder-Ordner, wenn vor Ort ein Bereich gewählt ist', t: 'zeile', d: '{bereich}', h: '{bereich} = Name des Bereichs (z. B. Bad), {datum} = heute. Ohne gewählten Bereich gilt der Ordner für „Fotos machen“.' },
      { k: 'briefingTempo', l: 'Briefing: Sprechtempo (1 = normal, 0,8 langsamer, 1,2 schneller)', t: 'zahl', d: 1 },
      { k: 'verkaufFelder', l: 'Verkaufsinfos (intern) im Vor-Ort-Termin (eine Zeile je Feld)', t: 'liste', d: ['Wer entscheidet?', 'Budget', 'Zeitrahmen', 'Holt noch andere Angebote ein?', 'Zuschuss oder Förderung möglich?', 'Weitere Wünsche für später'], h: 'Nur für euch, steht nie im Angebot. Das Briefing liest sie mit vor.' },
      { k: 'angebotDarstellung', l: 'Angebot: Preise im PDF (Standard, je Angebot und je Titel änderbar)', t: 'wahl', d: 'einzel', o: [['einzel', 'Einzelpreise'], ['inhalt', 'Paketpreis mit Inhalt'], ['paket', 'Nur Paketpreis']], h: 'Bedarfs- und Alternativpositionen stehen immer mit eigenem Preis im Angebot.' },
      { k: 'angebotUntertitel', l: 'Angebot: Untertitel je Gewerk (z. B. „1.1 Fliesen“) mit Summe', t: 'wahl', d: 'mehrere', o: [['mehrere', 'Nur wenn ein Titel mehrere Gewerke hat'], ['immer', 'Immer'], ['nie', 'Nie']], h: 'Der Untertitel kommt aus dem Gewerk der Position und ist je Position änderbar (Details). Quelle, Sub und Material stehen nur intern in der Tabelle.' },
      { k: 'untertitelSonstige', l: 'Angebot: Untertitel für Positionen ohne Gewerk', t: 'text', d: 'Weitere Leistungen' },
      { k: 'allgemeinVerteilen', l: 'Angebot: „Allgemeines“ (Baustelleneinrichtung, Schutz, Reinigung) auf die Positionen verteilen', t: 'janein', d: 'nein', h: 'Standard für neue Angebote, je Angebot umschaltbar. Verteilt: Die Positionen stehen nicht im PDF, ihr Betrag steckt anteilig in den Einzelpreisen, darunter steht der Satz unten.' },
      { k: 'textAllgemeinVerteilt', l: 'Angebot: Satz, wenn „Allgemeines“ verteilt ist ({leistungen})', t: 'zeile', d: 'Die Einzelpreise enthalten anteilig: {leistungen}.' },
      { k: 'vorlageLernenAb', l: 'Lernende Vorlagen: Vorschlag, wenn eine Position so oft von Hand ergänzt oder gelöscht wurde …', t: 'zahl', d: 3 },
      { k: 'vorlageLernenAus', l: '… in den letzten so vielen Angeboten mit gleichem Paket und gleicher Raumgruppe', t: 'zahl', d: 5, h: 'Ein abgelehnter Vorschlag kommt erst nach so vielen weiteren Angeboten wieder.' },
      { k: 'plausiMin', l: 'Preis-Plausibilität: ab so vielen vergleichbaren Bereichen (verschickte Angebote)', t: 'zahl', d: 5, h: 'Darunter vergleicht DOM mit der Paket-Vorlage.' },
      { k: 'plausiMonate', l: 'Preis-Plausibilität: nur Angebote der letzten Monate', t: 'zahl', d: 24 },
      { k: 'angebotZusammenstellung', l: 'Angebot mit mehreren Titeln: Zusammenstellung (Summe je Titel) vor der Gesamtsumme', t: 'janein', d: 'ja' },
      { k: 'preisAbweichung', l: 'Angebot: Hinweis, wenn ein eigener Preis so viel % von der Preisliste abweicht (0 = aus)', t: 'zahl', d: 30, h: 'Nur ein Hinweis an der Position, nichts wird geändert.' },
      { k: 'anrufArt', l: 'Bezeichnung für notierte Anrufe im Gespräch', t: 'zeile', d: 'Telefonat' },
      { k: 'subFristTage', l: 'An Sub schicken: Angebot erbitten in so vielen Werktagen', t: 'zahl', d: 7 },
      { k: 'subFotosMax', l: 'An Sub schicken: höchstens so viele Fotos je Bereich', t: 'zahl', d: 6 },
      { k: 'subAnfrageText', l: 'An Sub schicken: Bitte um Angebot (im Blatt)', t: 'text', d: 'Wir bitten um Ihr Angebot für die beschriebenen Arbeiten bis {frist}.', h: '{frist} = Datum.' },
      { k: 'subLohnMaterial', l: 'An Sub schicken: fester Satz zu Lohn und Material', t: 'zeile', d: 'Bitte Lohn und Material getrennt ausweisen.' },
      { k: 'textSubAnfrage', l: 'Mail an den Sub mit Bitte um Angebot', t: 'text', d: '{anrede}\nanbei die Unterlagen zum Projekt {projekt}. Wir bitten um Ihr Angebot bis {frist}. Bitte Lohn und Material getrennt ausweisen.\nViele Grüße\n{name}', h: '{anrede}, {projekt}, {frist}, {name}' },
      { k: 'textSubAuftragBetreff', l: 'Auftrag an Subunternehmer: Betreff (PDF und Mail)', t: 'zeile', d: 'Auftrag: {projekt}, {objekt}', h: '{projekt}, {objekt}, {nr} = Vorgangsnummer, {sub} = Firma des Subs' },
      { k: 'textSubAuftragEinleitung', l: 'Auftrag an Subunternehmer: Text oben im PDF', t: 'text', d: '{anrede}\nhiermit beauftragen wir Sie mit den folgenden Leistungen zu den genannten Preisen.', h: '{anrede}, {projekt}, {objekt}, {termin}, {sub}' },
      { k: 'textSubAuftrag', l: 'Auftrag an Subunternehmer: Schlusstext im PDF', t: 'text', d: 'Bitte bestätigen Sie den Auftrag und den Termin kurz per Mail oder WhatsApp. Abgerechnet wird nach tatsächlich erbrachter Leistung. Bei Fragen erreichen Sie uns unter den oben genannten Nummern.', h: 'Platzhalter wie oben. Danach folgen Gruß und Unterschrift.' },
      { k: 'textSubAuftragMail', l: 'Auftrag an Subunternehmer: Nachricht zum PDF (Mail, WhatsApp)', t: 'text', d: '{anrede}\nanbei unser Auftrag zum Projekt {projekt} ({objekt}). Termin: {termin}. Bitte kurz bestätigen.\nViele Grüße\n{name}\n{firma}', h: '{anrede}, {projekt}, {objekt}, {termin} (Baustart oder „nach Absprache“), {name}, {firma}. Geschickt wird nur per Tipp.' },
      { k: 'subBestaetigungTage', l: 'Sub hat den Auftrag nicht bestätigt: To-do „… nachhaken“ nach so vielen Tagen', t: 'zahl', d: 2, h: 'Zählt ab dem Tag, an dem der Auftrag an den Sub ging. Kurz vor dem Baustart wird das Projekt außerdem gelb (siehe unten).' },
      { k: 'subBestaetigungVorBaustart', l: 'Gelber Hinweis, wenn ein Subunternehmer so viele Tage vor dem Baustart noch nicht bestätigt hat', t: 'zahl', d: 5, h: 'Steht dann in „Jetzt dran“, in der Statuskarte, in der Projektliste, im Dashboard und auf „Heute“.' },
      { k: 'textBaustartBetreff', l: 'Baustart mitteilen: Betreff', t: 'zeile', d: 'Baustart {projekt}: {datum}', h: '{projekt}, {objekt}, {datum} = Wochentag und Datum' },
      { k: 'textBaustartKunde', l: 'Baustart mitteilen: Nachricht an den Kunden', t: 'text', d: '{anrede}\nwir freuen uns auf Ihr Projekt {projekt}. Wir beginnen am {datum}.\nIhr Ansprechpartner während der Bauzeit: {ansprechpartner}.\nViele Grüße\n{name}\n{firma}', h: '{anrede}, {datum} (Wochentag und Datum), {projekt}, {objekt}, {ansprechpartner} (Projekt-Ansprechpartner mit Telefon), {name}, {firma}. Geschickt wird nur per Tipp.' },
      { k: 'textBaustartSub', l: 'Baustart mitteilen: Nachricht an den Subunternehmer (kurze Terminmitteilung)', t: 'text', d: '{anrede}\nkurze Info zum Projekt {projekt} ({objekt}): Baustart ist am {datum}.\n{einsatz}\nAnsprechpartner bei uns: {ansprechpartner}.\nViele Grüße\n{name}\n{firma}', h: 'Platzhalter wie oben, dazu {einsatz} = sein Einsatz aus dem Bauzeitenplan (ohne Plan leer, die Zeile fällt weg). Ersetzt kein Auftrags-PDF.' },
      { k: 'textBaustartVerschobenBetreff', l: 'Baustart verschoben: Betreff', t: 'zeile', d: 'Neuer Baustart {projekt}: {neu}', h: '{projekt}, {objekt}, {alt}, {neu}' },
      { k: 'textBaustartVerschobenKunde', l: 'Baustart verschoben: Nachricht an den Kunden', t: 'text', d: '{anrede}\nbeim Projekt {projekt} verschiebt sich der Baustart: statt am {alt} beginnen wir am {neu}.\nBei Fragen erreichen Sie {ansprechpartner}.\nViele Grüße\n{name}\n{firma}', h: '{anrede}, {alt} = bisheriger Termin, {neu} = neuer Termin (Wochentag und Datum), {projekt}, {objekt}, {ansprechpartner}, {name}, {firma}' },
      { k: 'textBaustartVerschobenSub', l: 'Baustart verschoben: Nachricht an den Subunternehmer', t: 'text', d: '{anrede}\nbeim Projekt {projekt} ({objekt}) verschiebt sich der Baustart vom {alt} auf den {neu}.\n{einsatz}\nViele Grüße\n{name}\n{firma}', h: 'Platzhalter wie oben, dazu {einsatz} (Bauzeitenplan, sonst leer).' },
      { k: 'textEinsatz', l: 'Bauzeitenplan: Satz für {einsatz} in der Nachricht an den Subunternehmer', t: 'zeile', d: 'Ihr Einsatz laut Bauzeitenplan: {zeitraum}.', h: '{zeitraum} = z. B. „Mo., 03.12. bis Fr., 07.12.“. Ohne Einsatz im Plan bleibt {einsatz} leer.' },
      { k: 'bauplanKalender', l: 'Bauzeitenplan: Einsätze als Einträge in den Kalender', t: 'janein', d: 'ja', h: 'Je Werktag eines Einsatzes ein Eintrag (Art Baustelle), nur solange das Projekt eingeplant ist oder läuft.' },
      { k: 'textBauplanBetreff', l: 'Bauzeitenplan als PDF: Betreff', t: 'zeile', d: 'Bauzeitenplan {projekt}', h: '{projekt}, {objekt}, {baustart}, {bauende}' },
      { k: 'textBauplanEinleitung', l: 'Bauzeitenplan als PDF: Text über der Tabelle', t: 'text', d: '{anrede}\nhier der geplante Ablauf für das Projekt {projekt} ({objekt}). Kleine Verschiebungen sind möglich, wir halten Sie auf dem Laufenden.', h: '{anrede}, {projekt}, {objekt}, {baustart}, {bauende}, {ansprechpartner}, {name}, {firma}' },
      { k: 'textBauplanMail', l: 'Bauzeitenplan als PDF: Nachricht dazu (Mail, WhatsApp)', t: 'text', d: '{anrede}\nanbei der Bauzeitenplan für das Projekt {projekt}.\nViele Grüße\n{name}\n{firma}', h: 'Platzhalter wie oben. Geschickt wird nur per Tipp.' },
      { k: 'baustellenVorlaufTage', l: 'Seite „Baustellen“: eingeplante Projekte zeigen, wenn der Baustart in so vielen Tagen ist', t: 'zahl', d: 14, h: 'Laufende Baustellen stehen immer dort.' },
      { k: 'baustartAutoLaeuft', l: 'Am Baustart-Tag springt der Status von selbst auf „Läuft“', t: 'janein', d: 'ja', h: 'Beim Öffnen der App und auf „Heute“. Nur der Status, es geht nichts raus. Steht im Verlauf des Projekts.' },
      { k: 'materialVorlaufTage', l: 'Material bestellen: Liefertermin so viele Tage vor dem Baustart (Vorschlag)', t: 'zahl', d: 3, h: 'Fällt der Tag aufs Wochenende, nimmt DOM den Freitag davor. In der Bestellliste änderbar.' },
      { k: 'materialKnappTage', l: 'Material bestellen: knapp, wenn der Baustart in so vielen Tagen ist und noch nichts mit Liefertermin bestellt ist', t: 'zahl', d: 7, h: 'Dann stiller Hinweis im Projekt, To-do mit hoher Priorität und gelb in „Jetzt dran“.' },
      { k: 'textBestellungBetreff', l: 'Bestellung beim Lieferanten: Betreff', t: 'zeile', d: 'Bestellung {projekt}, Lieferung {lieferdatum}', h: '{projekt}, {objekt}, {lieferdatum}, {lieferadresse}, {lieferant}' },
      { k: 'textBestellungEinleitung', l: 'Bestellung beim Lieferanten: Text über der Liste im PDF', t: 'text', d: '{anrede}\nwir bestellen die folgenden Positionen für das Projekt {projekt}.\nLiefertermin: {lieferdatum}\nLieferanschrift: {lieferadresse}', h: '{anrede}, {projekt}, {objekt}, {lieferdatum}, {lieferadresse}, {lieferant}' },
      { k: 'textBestellungMail', l: 'Bestellung beim Lieferanten: Nachricht zum PDF (Mail, WhatsApp)', t: 'text', d: '{anrede}\nanbei unsere Bestellung für das Projekt {projekt}. Bitte liefern Sie am {lieferdatum} an: {lieferadresse}. Bitte kurz bestätigen.\nViele Grüße\n{name}\n{firma}', h: 'Platzhalter wie oben. Geschickt wird nur per Tipp.' },
      { k: 'subErinnerung', l: 'Subunternehmer an ihren Einsatz erinnern: To-dos eine Woche vorher und am Vortag', t: 'janein', d: 'ja', h: 'Je Einsatz im Bauzeitenplan, ohne Plan zum Baustart. Das To-do hat einen Knopf „Erinnern“ (WhatsApp, Mail, SMS). Nichts geht von selbst raus.' },
      { k: 'subErinnerungTage', l: 'Sub-Erinnerung: erstes To-do so viele Tage vor dem Einsatz', t: 'zahl', d: 7, h: 'Das zweite kommt am Werktag vor dem Einsatz. 0 = nur am Vortag.' },
      { k: 'baustelleUhrzeit', l: 'Übliche Uhrzeit für den Beginn auf der Baustelle (für {uhrzeit})', t: 'zeile', d: '7:30' },
      { k: 'textSubErinnerung', l: 'Sub-Erinnerung: Nachricht (WhatsApp, Mail, SMS)', t: 'text', d: 'Kurze Erinnerung: {wann} {uhrzeit} Uhr, {projekt} {kunde}, {adresse}. Bitte kurz bestätigen. Danke!\n{name}', h: '{wann} = heute/morgen/übermorgen/am Mo., 07.12., {datum}, {uhrzeit}, {projekt}, {kunde} (Nachname), {adresse} (Straße), {ort}, {objekt} (ganze Anschrift), {einsatz}, {anrede}, {name}, {firma}' },
      { k: 'textSubErinnerungBetreff', l: 'Sub-Erinnerung: Betreff (nur Mail)', t: 'zeile', d: 'Erinnerung: {projekt} {kunde} am {datum}', h: 'Platzhalter wie oben.' },
      { k: 'rundgangFotoMinuten', l: 'Knopf „Baustelle“: Foto gehört zu einem Mangel oder Änderungswunsch, wenn es höchstens so viele Minuten vorher oder nachher gemacht wurde', t: 'zahl', d: 2, h: 'Nach den Zeitmarken der Aufnahme. Sonst zählt der Bereich. Auf der Prüfseite änderbar.' },
      { k: 'maengelFristTage', l: 'Mängel: Frist für einen neuen Mangel (Vorschlag, Tage ab heute)', t: 'zahl', d: 14, h: '0 = ohne Frist. Je Mangel änderbar.' },
      { k: 'ordnerMaengel', l: 'Bilder-Ordner für Fotos von Mängeln', t: 'zeile', d: 'Mängel', h: '{bereich} = Bereich des Mangels, {datum} = heute.' },
      { k: 'ordnerAenderungen', l: 'Bilder-Ordner für Fotos von Änderungswünschen', t: 'zeile', d: 'Änderungswünsche', h: '{bereich}, {datum}' },
      { k: 'aenderungTodoTage', l: 'Änderungswunsch: To-do „Nachtrag anbieten“ fällig nach so vielen Tagen', t: 'zahl', d: 2, h: 'Geht an den Ansprechpartner im Projekt.' },
      { k: 'textMaengelBetreff', l: 'Mängelliste: Betreff', t: 'zeile', d: 'Mängelliste {projekt}', h: '{projekt}, {objekt}, {anzahl} (offene Punkte), {frist} (früheste Frist)' },
      { k: 'textMaengelEinleitung', l: 'Mängelliste (ganze Liste, an den Kunden): Text über der Liste im PDF', t: 'text', d: '{anrede}\nhier der aktuelle Stand der Punkte beim Projekt {projekt} ({objekt}). Um die offenen kümmern wir uns und melden uns, sobald sie erledigt sind.', h: '{anrede}, {projekt}, {objekt}, {anzahl}, {frist}, {name}, {firma}' },
      { k: 'textMaengelKundeMail', l: 'Mängelliste an den Kunden: Nachricht zum PDF', t: 'text', d: '{anrede}\nanbei die Liste der Punkte zum Projekt {projekt} mit dem aktuellen Stand.\nViele Grüße\n{name}\n{firma}', h: 'Platzhalter wie oben.' },
      { k: 'textMaengelSubEinleitung', l: 'Mängelliste an einen Subunternehmer (nur seine Punkte): Text über der Liste im PDF', t: 'text', d: '{anrede}\nbeim Projekt {projekt} ({objekt}) sind die folgenden Punkte aus Ihrem Gewerk offen. Bitte beheben Sie sie bis {frist} und geben Sie uns kurz Bescheid.', h: 'Platzhalter wie oben, {anrede} = „Hallo <Inhaber>,“' },
      { k: 'textMaengelSubMail', l: 'Mängelliste an einen Subunternehmer: Nachricht zum PDF', t: 'text', d: '{anrede}\nanbei die offenen Punkte zum Projekt {projekt} ({objekt}), {anzahl} insgesamt. Bitte bis {frist} beheben und kurz Bescheid geben.\nViele Grüße\n{name}\n{firma}', h: 'Platzhalter wie oben.' },
      { k: 'textTagebuchBetreff', l: 'Bautagebuch als PDF: Betreff', t: 'zeile', d: 'Bautagebuch {projekt}', h: '{projekt}, {objekt}, {zeitraum}' },
      { k: 'textTagebuchEinleitung', l: 'Bautagebuch als PDF: Text über den Einträgen', t: 'text', d: 'Bautagebuch zum Projekt {projekt} ({objekt}), {zeitraum}.', h: '{projekt}, {objekt}, {zeitraum}' },
      { k: 'zwischenstandTage', l: 'Zwischenstand an Kunden: Zeitraum für den Text (Tage zurück)', t: 'zahl', d: 7, h: 'Aus Baufortschritt und Bautagebuch dieser Tage schlägt DOM (bzw. die KI) den Text vor.' },
      { k: 'zwischenstandFotos', l: 'Zwischenstand an Kunden: so viele neueste Fotos sind vorausgewählt', t: 'zahl', d: 4, h: 'Felix wählt selbst, am besten 3 bis 5.' },
      { k: 'textZwischenstandBetreff', l: 'Zwischenstand an Kunden: Betreff', t: 'zeile', d: 'Zwischenstand {projekt}', h: '{projekt}, {datum}' },
      { k: 'textZwischenstand', l: 'Zwischenstand an Kunden: Text ohne KI', t: 'text', d: '{anrede}\nhier ein kurzer Zwischenstand zu Ihrem Projekt {projekt}: In den letzten Tagen erledigt: {erledigt}. {fortschritt}\nAls Nächstes: {als_naechstes}\nEin paar Fotos liegen bei.\nViele Grüße\n{name}\n{firma}', h: '{anrede}, {projekt}, {erledigt} (erledigte Schritte), {fortschritt} („3 von 8 Arbeitsschritten erledigt“), {als_naechstes}, {tage}, {name}, {firma}' },
      { k: 'textTagebuchMail', l: 'Bautagebuch an den Kunden: Nachricht zum PDF', t: 'text', d: '{anrede}\nanbei das Bautagebuch zum Projekt {projekt}.\nViele Grüße\n{name}\n{firma}', h: '{anrede}, {projekt}, {objekt}, {name}, {firma}' },
      { k: 'textBaustartOffenBetreff', l: 'Baustart wieder offen: Betreff', t: 'zeile', d: 'Baustart {projekt}: neuer Termin folgt', h: '{projekt}, {objekt}, {alt}' },
      { k: 'textBaustartOffenKunde', l: 'Baustart wieder offen: Nachricht an den Kunden', t: 'text', d: '{anrede}\nbeim Projekt {projekt} können wir den Baustart am {alt} leider nicht halten. Wir melden uns mit einem neuen Termin.\nViele Grüße\n{name}\n{firma}', h: '{anrede}, {alt} = bisheriger Termin, {projekt}, {objekt}, {ansprechpartner}, {name}, {firma}' },
      { k: 'textBaustartOffenSub', l: 'Baustart wieder offen: Nachricht an den Subunternehmer', t: 'text', d: '{anrede}\nbeim Projekt {projekt} ({objekt}) entfällt der Baustart am {alt}. Den neuen Termin geben wir durch.\nViele Grüße\n{name}\n{firma}', h: 'Platzhalter wie oben.' },
      { k: 'nachweis48b', l: 'Name des Nachweises Freistellungsbescheinigung (§ 48b) in den Pflichtnachweisen', t: 'zeile', d: 'Freistellungsbescheinigung § 48b', h: 'Fehlt er beim Sub oder ist er abgelaufen, zeigt DOM beim Auftrag einen deutlichen Hinweis (blockiert nichts).' },
      { k: 'textSubAbsageBetreff', l: 'Absage an Subunternehmer: Betreff', t: 'zeile', d: 'Ihr Angebot zum Projekt {projekt}', h: '{projekt}, {objekt}' },
      { k: 'textSubAbsageZusage', l: 'Absage an Subunternehmer, wenn der Kunde zugesagt hat (anderer oder kein Sub gewählt)', t: 'text', d: '{anrede}\nvielen Dank für Ihr Angebot zum Projekt {projekt} ({objekt}). Diesmal kam es leider nicht zum Zug, wir melden uns gerne beim nächsten passenden Projekt.\nViele Grüße\n{name}\n{firma}', h: '{anrede}, {projekt} = Projektname, {objekt} = Anschrift, {name} = wer das Gerät hat, {firma}. Wird nach der Zusage angeboten, geschickt wird nur per Tipp.' },
      { k: 'textSubAbsageKunde', l: 'Nachricht an Subunternehmer, wenn der Kunde abgesagt hat', t: 'text', d: '{anrede}\nder Kunde hat sich beim Projekt {projekt} ({objekt}) leider gegen die Ausführung entschieden. Danke für Ihr Angebot.\nViele Grüße\n{name}\n{firma}', h: 'Platzhalter wie oben.' },
      { k: 'textSubInfo', l: 'Mail an den Sub nur zur Info', t: 'text', d: '{anrede}\nanbei zur Info die Unterlagen zum Projekt {projekt}.\nViele Grüße\n{name}', h: '{anrede}, {projekt}, {name}' },
      { k: 'angebotFristTage', l: 'Termin abschließen: Angebot kommt in so vielen Werktagen', t: 'zahl', d: 5, h: 'Vorschlag beim Abschließen, änderbar. Daraus wird ein To-do „Angebot an … schicken“.' },
      { k: 'dankeFragen', l: 'Nach dem Abschließen gleich die Danke-Nachricht anbieten', t: 'janein', d: 'ja' },
      { k: 'textDanke', l: 'Danke-Nachricht nach dem Termin', t: 'text', d: '{anrede}\nvielen Dank für Ihre Zeit heute und das gute Gespräch. Ihr Angebot bekommen Sie bis {frist}. Bei Fragen melden Sie sich gerne jederzeit.\nViele Grüße\n{name}\n{firma}', h: '{anrede}, {frist} = Datum, bis wann das Angebot kommt, {name}, {firma}.' },
      { k: 'soArbeitenWir', l: 'Seite „So arbeiten wir“ zum Zeigen beim Kunden', t: 'text', d: 'Ein Ansprechpartner\nSie haben vom ersten Termin bis zur Abnahme einen festen Ansprechpartner bei uns.\n\nFestes Angebot\nSie bekommen ein klares Angebot mit allen Positionen. Was nicht drinsteht, wird nicht ohne Ihr Okay gemacht.\n\nGeprüfte Fachbetriebe\nAlle Gewerke führen ausgewählte Fachbetriebe aus, die wir selbst prüfen.\n\nSaubere Baustelle\nWir schützen Laufwege und Möbel und räumen jeden Tag auf.\n\nKlare Termine\nSie wissen immer, was als Nächstes passiert und wann wir kommen.\n\nAbnahme gemeinsam\nAm Ende gehen wir alles mit Ihnen durch. Danach gilt die Gewährleistung.', h: 'Absätze durch eine Leerzeile trennen, die erste Zeile eines Absatzes ist die Überschrift. Leer = Knopf ausgeblendet.' },
    ]],
    ['Angebote', [
      { k: 'vorortAuto', l: 'Nach jeder Aufnahme gleich prüfen, was fürs Angebot noch fehlt', t: 'janein', d: 'ja', h: 'Im Projekt unter „Was fehlt noch?“. Von Hand geht es dort immer.' },
      { k: 'vorortFragenMax', l: 'Wie viele Rückfragen höchstens auf einmal?', t: 'zahl', d: 8 },
      { k: 'vorortPruefliste', l: 'Daran soll die App vor Ort immer denken (eine Zeile je Arbeit)', t: 'text', d: 'Bad: Länge, Breite, Deckenhöhe, Fenster und Türen, Lage der Anschlüsse, Dusche oder Wanne, Fliesenhöhe\nWand entfernen oder Durchbruch: Wanddicke, tragend oder nicht, Leitungen in der Wand\nBoden: Fläche, alter Belag, Untergrund, Sockelleisten\nFenster und Rollläden: Anzahl, Maße, Antrieb (Gurt oder Motor), Fabrikat\nElektro: Anzahl Steckdosen und Schalter, Schalterprogramm, Zustand Sicherungskasten\nTüren und Beschläge: Anzahl, Maße, Fabrikat, Foto vom Teil\nImmer: Etage, Aufzug, Parken und Platz für Container, Strom und Wasser, Wunschtermin', h: 'Nur eine Ergänzung. Die KI denkt bei jeder Arbeit selbst mit, auch wenn sie hier nicht steht.' },
      { k: 'vorortFotos', l: 'Wie viele Fotos schaut sich die KI vor Ort an?', t: 'zahl', d: 8, h: 'Mehr Fotos sind genauer, dauern aber länger.' },
      { k: 'entwurfFotos', l: 'Wie viele Fotos schaut sich die KI an, wenn sie Positionen vorschlägt?', t: 'zahl', d: 12 },
      { k: 'entwurfHinweise', l: 'Das gilt immer, wenn die KI Positionen vorschlägt', t: 'text', d: 'Baustelleneinrichtung, Schutz der Laufwege, Entsorgung und Endreinigung mit anbieten, wenn es mehr als eine Kleinigkeit ist.\nBei Kleinigkeiten nur die Arbeit selbst und die Anfahrt.' },
      { k: 'raeumeWohnung', l: 'Räume zum Anhaken bei „Ganze Wohnung“ (eine Zeile je Raum)', t: 'liste', d: ['Badezimmer', 'Gäste-WC', 'Küche', 'Wohnzimmer', 'Schlafzimmer', 'Kinderzimmer', 'Flur / Diele'] },
      { k: 'raeumeHaus', l: 'Räume zum Anhaken bei „Ganzes Haus“ (eine Zeile je Raum)', t: 'liste', d: ['Badezimmer', 'Gäste-WC', 'Küche', 'Wohnzimmer', 'Schlafzimmer', 'Kinderzimmer', 'Flur / Diele', 'Treppenhaus', 'Keller', 'Dachgeschoss', 'Heizraum', 'Fassade / Außen', 'Garten'] },
      { k: 'kleinName', l: 'So heißt eine Kleinigkeit im Angebot', t: 'zeile', d: 'Leistungen', h: 'Einzelne Arbeiten ohne Raum, z. B. Türgriffe oder Steckdosen.' },
      { k: 'ansprechAngebot', l: 'Verfasser im Angebot (Standard, eine Person)', t: 'zeile', d: 'Felix Brenzinger', h: 'Steht oben im Angebot als Ansprechpartner und unterschreibt beim Gruß. In jedem Angebot änderbar.' },
      { k: 'angebotGueltigTage', l: 'Angebot gültig (Tage ab Datum)', t: 'zahl', d: 28, h: 'Steht im Angebot oben als „Gültig bis“ und im Baustein „Preisbindung“ ({gueltig}). Standard 4 Wochen.' },
      { k: 'abschlagNamen', l: 'Zahlungsplan im Angebot: Bezeichnung des ersten, der mittleren und des letzten Abschlags', t: 'liste', d: ['bei Auftrag', 'nach Baufortschritt', 'nach Abnahme'], h: 'Daraus und aus dem Abschlagsplan des Projekts entsteht der Satz {zahlungsplan}, z. B. „30 % bei Auftrag, 40 % nach Baufortschritt, 30 % nach Abnahme“.' },
      { k: 'vorauszahlungName', l: 'Zahlungsplan im Angebot: Bezeichnung einer Vorauszahlung', t: 'zeile', d: 'als Vorauszahlung vor Baustart', h: 'Steht im Satz {zahlungsplan} statt der Bezeichnung des Abschlags, z. B. „30 % als Vorauszahlung vor Baustart, 40 % nach Baufortschritt, 30 % nach Abnahme“.' },
      { k: 'textAuftragWiderruf', l: 'Sätze zum Widerruf in der Auftragserteilung (nur Privatkunden und WEG)', t: 'text', d: '', h: 'Rechtstext, bitte vom Anwalt oder Verband prüfen lassen und dann hier eintragen. Leer = nichts.' },
      { k: 'textWiderrufAnlage', l: 'Anlage zum Angebot: Widerrufsbelehrung und Muster-Widerrufsformular (nur Privatkunden und WEG)', t: 'text', d: '', h: 'Rechtstext, bitte prüfen lassen und dann hier eintragen. Steht als eigene Seite hinter dem Angebot. Platzhalter: {firma}, {anschrift}, {email}, {telefon}. Leer = keine Anlage.' },
      { k: 'kiSatzAuto', l: 'Angebot: persönlichen Satz für die Einleitung von selbst vorschlagen (KI, einmal je Angebot)', t: 'janein', d: 'ja', h: 'Steht als „KI-Vorschlag“ unter dem Anfangstext, erst „Übernehmen“ schreibt ihn ins Angebot.' },
      { k: 'skontoProzent', l: 'Skonto im Angebot in % (0 = kein Skonto)', t: 'zahl', d: 2, h: 'Steht unter der Gesamtsumme mit Betrag und Zahlbetrag, berechnet vom Zahlbetrag brutto (ohne Bedarfs- und Alternativpositionen). Je Angebot änderbar. Platzhalter in Texten: {skonto}, {skontobetrag}, {zahlbetrag}.' },
      { k: 'skontoTage', l: 'Skonto bei Zahlung innerhalb von … Tagen', t: 'zahl', d: 7 },
      { k: 'textVorzeitig', l: 'Kästchen „vorzeitiger Beginn“ über der Unterschrift des Kunden (nur Privatkunden und WEG)', t: 'text', d: '', h: 'Rechtstext, bitte vom Anwalt oder Verband prüfen lassen und dann hier eintragen. Leer = kein Kästchen im Angebot.' },
      { k: 'widerrufTage', l: 'Widerrufsfrist in Tagen ab Zusage (für den Hinweis beim Einplanen)', t: 'zahl', d: 14, h: 'Liegt der Baustart in dieser Frist und hat der Kunde den vorzeitigen Beginn nicht angekreuzt, zeigt das Projekt einen Hinweis. Nichts wird gesperrt.' },
      { k: 'textNachtragEinleitung', l: 'Nachtrag als Angebot: Einleitung', t: 'text', d: 'wie besprochen bieten wir Ihnen zusätzlich zum Auftrag {hauptnr} folgende Leistungen an:', h: '{hauptnr} = Nummer des zugesagten Angebots, {projekt}. Gilt für neue Nachträge, danach je Nachtrag änderbar.' },
      { k: 'textNachtragBetreff', l: 'Nachtrag als Angebot: Betreff der Nachricht', t: 'zeile', d: 'Nachtrag {nr} zu Ihrem Projekt {projekt}', h: '{nr}, {hauptnr}, {projekt}, {betreff}' },
      { k: 'textNachtragMail', l: 'Nachtrag als Angebot: Text der Nachricht', t: 'text', d: '{anrede}\nanbei erhalten Sie den Nachtrag {nr} zu unserem Auftrag {hauptnr} ({betreff}). Bitte unterschreiben Sie ihn oder bestätigen Sie ihn kurz per Mail, dann führen wir die Arbeiten aus.\nViele Grüße\n{name}\n{firma}', h: '{anrede}, {nr}, {hauptnr}, {projekt}, {betreff} (Betreff des Nachtrags), {name}, {firma}' },
      { k: 'textZusageTelefon', l: 'Zusage ohne Unterschrift: Vermerk „telefonisch zugesagt“', t: 'zeile', d: 'Telefonisch zugesagt am {datum}', h: '{datum} = gewählter Tag. Eine kurze Notiz wird angehängt.' },
      { k: 'textZusageMuendlich', l: 'Zusage mündlich: Vermerk (Projekt steht dann auf „Unterschrift ausstehend“)', t: 'zeile', d: 'Mündlich zugesagt am {datum}', h: '{datum} = gewählter Tag. Eine kurze Notiz wird angehängt.' },
      { k: 'unterschriftErinnerungTage', l: 'Zusage mündlich: To-do „Unterschrift holen“ fällig nach Tagen', t: 'zahl', d: 3 },
      { k: 'textAuftragserteilungBetreff', l: 'Zusage mündlich: Betreff beim Schicken der Auftragserteilung', t: 'zeile', d: 'Auftragserteilung zu Angebot {nr}: {betreff}', h: '{nr}, {betreff} = Projektname, {kunde}' },
      { k: 'textAuftragserteilungMail', l: 'Zusage mündlich: Nachricht zum Angebot mit Auftragserteilung (Mail, WhatsApp)', t: 'text', d: '{anrede}\nvielen Dank für Ihre Zusage. Anbei unser Angebot {nr} ({betreff}) mit der Auftragserteilung. Bitte unterschreiben Sie die Auftragserteilung und schicken Sie sie uns zurück, gern als Foto oder Scan.\nViele Grüße\n{name}\n{firma}', h: '{anrede}, {nr}, {betreff}, {datum} = Versanddatum des Angebots, {name}, {firma}. Geschickt wird nur per Tipp.' },
      { k: 'angebotBindung', l: 'Angebot: Standard „Kalkulation sicher“ (bindend) oder „unsicher“ (freibleibend)', t: 'wahl', d: 'bindend', o: [['bindend', 'sicher: Angebot bindend'], ['freibleibend', 'unsicher: freibleibend']], h: 'Je Angebot in der Prüfung vor dem Versand und rechts am Angebot wählbar. Bindend nimmt den Baustein „Preisbindung“, freibleibend den Baustein „Freibleibendes Angebot“ (Einstellungen › Textbausteine, Platzhalter-Texte, bitte prüfen lassen). Freibleibend: das To-do zur Auftragsbestätigung kommt erst nach der Vergabe.' },
      { k: 'unsicherAbPositionen', l: 'Prüfung vor dem Versand: „unsicher“ vorschlagen ab so vielen Positionen mit nur angefragtem Sub-Preis oder ohne Einkaufspreis', t: 'zahl', d: 1 },
      { k: 'textVorzeitigNotiz', l: 'Vorzeitiger Beginn: Vermerk, wenn der Kunde mündlich bestätigt hat', t: 'zeile', d: 'Vorzeitigen Beginn bestätigt am {datum}', h: '{datum} = gewählter Tag.' },
      { k: 'textVorzeitigBetreff', l: 'Vorzeitiger Beginn: Betreff der Bitte um Bestätigung', t: 'zeile', d: 'Ihr Auftrag {projekt}: Beginn vor Ende der Widerrufsfrist', h: '{projekt}' },
      { k: 'textVorzeitigBitte', l: 'Vorzeitiger Beginn: Bitte um Bestätigung an den Kunden (Platzhalter-Text, bitte rechtlich prüfen lassen)', t: 'text', d: '{anrede}\nvielen Dank für Ihren Auftrag {projekt}. Damit wir schon vor Ende der Widerrufsfrist ({bis}) mit den Arbeiten beginnen dürfen, bitten wir Sie um eine kurze Bestätigung, am einfachsten als Antwort auf diese Nachricht mit dem folgenden Satz:\n„{vorzeitig}“\nViele Grüße\n{name}\n{firma}', h: 'PLATZHALTER, bitte vom Anwalt oder Verband prüfen lassen. {anrede}, {projekt}, {bis} = Ende der Widerrufsfrist, {vorzeitig} = Text des Kästchens „vorzeitiger Beginn“ (sonst der Satz darunter), {name}, {firma}. Geschickt wird nur per Tipp.' },
      { k: 'textVorzeitigSatz', l: 'Vorzeitiger Beginn: Satz zum Bestätigen, wenn kein Kästchen-Text eingetragen ist (Platzhalter, bitte prüfen lassen)', t: 'text', d: 'Ich wünsche ausdrücklich, dass Sie vor Ende der Widerrufsfrist mit den Arbeiten beginnen. Mir ist bekannt, dass ich mein Widerrufsrecht bei vollständiger Vertragserfüllung verliere.', h: 'PLATZHALTER, bitte rechtlich prüfen lassen.' },
      { k: 'ansprechProjekt', l: 'Ansprechpartner im Projekt nach der Zusage (Standard: eine Person oder „beide“)', t: 'zeile', d: 'Deniel Kovacic', h: 'Bekommt die To-dos der Einplanung. „beide“ = ein To-do für beide, wer es erledigt, hakt es für beide ab. Je Projekt änderbar.' },
      { k: 'angebotGruss', l: 'Angebot hat nach den Schlusstexten den Gruß mit Unterschrift und Stempel', t: 'janein', d: 'ja', h: 'Text und Abwählen: Schlusstexte im Angebot bzw. Einstellungen › Textbausteine.' },
      { k: 'angebotAuftragsfeld', l: 'Angebot hat am Ende ein Feld, in dem der Kunde unterschreibt (Auftragserteilung)', t: 'janein', d: 'ja', h: 'Text und Abwählen: Schlusstexte im Angebot bzw. Einstellungen › Textbausteine.' },
      { k: 'abEinleitung', l: 'Auftragsbestätigung: Text vor den Positionen', t: 'text', d: 'vielen Dank für Ihren Auftrag. Hiermit bestätigen wir Ihnen die folgenden Leistungen gemäß unserem Angebot Nr. {nr}:', h: 'Platzhalter: {nr} Angebotsnummer, {kunde} Kunde, {datum} heute.' },
      { k: 'abSchluss', l: 'Auftragsbestätigung: Satz vor dem Gruß', t: 'zeile', d: 'Wir freuen uns auf die Zusammenarbeit.' },
      { k: 'nachfassKleinBis', l: 'Nachfassen: kleines Angebot bis unter … € netto', t: 'zahl', d: 5000, h: 'Netto nach Nachlass. Je Angebot lässt sich eine eigene Zahl von Tagen eintragen (beim verschickten Angebot).' },
      { k: 'nachfassKleinTage', l: 'Nachfassen bei kleinen Angeboten nach … Tagen', t: 'zahl', d: 3 },
      { k: 'nachfassMittelBis', l: 'Nachfassen: mittleres Angebot bis … € netto', t: 'zahl', d: 20000 },
      { k: 'nachfassenTage', l: 'Nachfassen bei mittleren Angeboten nach … Tagen (auch für Angebote ohne bekannte Größe)', t: 'zahl', d: 7 },
      { k: 'nachfassGrossTage', l: 'Nachfassen bei großen Angeboten (darüber) nach … Tagen', t: 'zahl', d: 10 },
      { k: 'nachfassAbsageNach', l: 'Vorschlag „Absagen, keine Rückmeldung“ nach … mal hintereinander nicht erreicht', t: 'zahl', d: 2, h: 'Nur ein stiller Vorschlag beim Angebot. Weiter nachfassen geht immer. Zählt je Fassung neu.' },
      { k: 'nachfassAbsageGrund', l: 'Grund, der beim Vorschlag vorausgewählt ist', t: 'zeile', d: 'Keine Rückmeldung' },
      { k: 'textNachfassBetreff', l: 'Nachfass-Nachricht: Betreff der Mail', t: 'zeile', d: 'Unser Angebot {nr}: {betreff}', h: '{nr} = Angebotsnummer, {betreff} = Projektname.' },
      { k: 'textNachfassMail', l: 'Nachfass-Nachricht per Mail oder Brief', t: 'text', d: '{anrede}\nhaben Sie unser Angebot {nr} vom {datum} erhalten? Gerne gehen wir es mit Ihnen gemeinsam durch und beantworten Ihre Fragen. Melden Sie sich einfach kurz, auch wenn Sie noch etwas Zeit brauchen.\nViele Grüße\n{verfasser}\n{firma}', h: '{anrede} = Briefanrede (bei Firma und WEG der Ansprechpartner), {nr}, {betreff} = Projektname, {datum} = verschickt am, {verfasser}, {firma}. Knopf „Nachricht schicken“ beim Nachfassen, geschickt wird nur per Tipp.' },
      { k: 'textNachfassWhatsapp', l: 'Nachfass-Nachricht per WhatsApp oder SMS', t: 'text', d: '{anrede}\nhaben Sie unser Angebot {nr} für „{betreff}“ erhalten? Bei Fragen melden Sie sich gerne jederzeit.\nViele Grüße\n{verfasser}', h: 'Platzhalter wie bei der Mail.' },
      { k: 'absageGruende', l: 'Gründe für eine Absage (eine Zeile je Grund)', t: 'liste', d: ['Zu teuer', 'Anderer Anbieter', 'Macht es selbst', 'Kein Bedarf mehr', 'Zeitpunkt passt nicht', 'Keine Rückmeldung', 'Sonstiges'] },
      { k: 'absagePreisGruende', l: 'Absage: bei diesen Gründen nach einem Preis fragen (optional, netto, nur intern)', t: 'liste', d: ['Zu teuer', 'Anderer Anbieter'], h: 'Grund mit „Anbieter“ fragt nach dem Preis des Mitbewerbers, sonst nach dem Wunschpreis des Kunden (im Fenster umschaltbar). Auswertung: „Wir lagen im Schnitt … % darüber“.' },
      { k: 'absageWiedervorlageMonate', l: 'Absage: nach … Monaten erinnern „Nochmal melden?“ (0 = aus)', t: 'zahl', d: 6, h: 'Legt ein To-do für den Verfasser an. Im Fenster „Warum abgesagt?“ für jede Absage abwählbar. Es wird nichts verschickt.' },
      { k: 'absageWiedervorlageGruende', l: 'Absage: Erinnerung vorausgewählt bei diesen Gründen', t: 'liste', d: ['Zeitpunkt passt nicht', 'Keine Rückmeldung'] },
      { k: 'textAbsageWiedervorlage', l: 'Absage: Text der Erinnerung (To-do)', t: 'zeile', d: '{kunde} hat im {monat} abgesagt ({grund}): „{projekt}“. Nochmal melden?', h: '{kunde}, {monat} = Monat der Absage, {grund}, {projekt} = Projektname.' },
    ]],
    ['Kontakt halten (Anrufen und Treffen)', [
      { k: 'pflegeNameAnruf', l: 'So heißt das Anrufen (auf „Heute“, im Kalender, in der Mitteilung)', t: 'zeile', d: 'Anrufen' },
      { k: 'pflegeNameTreffen', l: 'So heißt das Treffen (auf „Heute“, im Kalender, in der Mitteilung)', t: 'zeile', d: 'Treffen vereinbaren' },
      { k: 'pflegeAnrufeMax', l: 'Höchstens so viele Anrufe pro Tag', t: 'zahl', d: 3, h: 'Sind mehr fällig, kommen die ältesten zuerst, der Rest rutscht auf die nächsten Tage.' },
      { k: 'pflegeEssenMax', l: 'Höchstens so viele Treffen zum Vereinbaren pro Tag', t: 'zahl', d: 1 },
      { k: 'pflegeAb', l: 'Erinnerung per Mitteilung ab Uhrzeit', t: 'zeile', d: '09:00' },
      { k: 'pflegeBis', l: 'Erinnerung per Mitteilung bis Uhrzeit', t: 'zeile', d: '18:00', h: 'Danach keine Mitteilungen mehr, was offen ist, kommt am nächsten Tag wieder.' },
      { k: 'pflegeAlle', l: 'Erinnerung wiederholen alle so viele Minuten, bis erledigt', t: 'zahl', d: 60, h: 'Mindestens 15 Minuten (so oft schaut der Zeitplan in Supabase nach).' },
      { k: 'pflegeSpaeter', l: '„Später erinnern“ heißt in so vielen Minuten', t: 'zahl', d: 120 },
      { k: 'pflegeWochenende', l: 'Auch am Wochenende erinnern', t: 'janein', d: 'nein', h: 'Bei „Nein“ rutscht, was am Samstag oder Sonntag fällig wäre, auf Montag.' },
    ]],
    ['Unterlagen (Menü): Firmenordner und Vorlagen', [
      { k: 'firmaDokArten', l: 'Arten von Firmendokumenten (eine Zeile je Art)', t: 'liste', d: ['Gewerbeanmeldung', 'Handelsregisterauszug', 'Betriebshaftpflicht', 'Freistellungsbescheinigung (§ 48b)', 'Unbedenklichkeitsbescheinigung Finanzamt', 'Unbedenklichkeitsbescheinigung Krankenkasse', 'Berufsgenossenschaft', 'Gesellschaftsvertrag', 'Sonstiges'] },
      { k: 'vorlageArten', l: 'Arten von Vorlagen (eine Zeile je Art)', t: 'liste', d: ['Abnahmeprotokoll', 'Regiebericht', 'Mängelanzeige', 'Bauzeitenplan', 'Checkliste Baustelle', 'Auftragsbestätigung', 'Sonstiges'] },
      { k: 'firmaDokWarnTage', l: 'Auf „Heute“ warnen, so viele Tage bevor ein Dokument abläuft', t: 'zahl', d: 30 },
    ]],
    ['Kalkulation', [
      { k: 'mindestMarge', l: 'Mindestmarge in % vom Verkaufspreis netto', t: 'zahl', d: 15, h: 'Liegt ein Angebot oder ein Gewerk darunter, zeigt DOM einen stillen Hinweis. Es wird nichts gesperrt.' },
      { k: 'ampelGut', l: 'Soll/Ist: Marge grün ab %', t: 'zahl', d: 20 },
      { k: 'lohnSchaetzung', l: 'Geschätzter Lohnanteil je Gewerk in % (eine Zeile je Gewerk, „Gewerk: %“)', t: 'liste', d: ['Fliesen: 60', 'Maler: 80', 'Sonstige: 50'], h: 'Gilt nur für Positionen ohne Preisliste und ohne bekannten Lohn (z. B. Sub-Angebot pauschal). Sie sind als „geschätzt“ markiert und stehen in der Prüfung vor dem Versand, bis du den Anteil in der Position bestätigst.' },
      { k: 'ampelKnapp', l: 'Soll/Ist: Marge gelb („knapp“) ab %, darunter rot', t: 'zahl', d: 15, h: 'Standard wie die Mindestmarge.' },
    ]],
    ['Kalender und Geburtstage', [
      { k: 'kalKW', l: 'Kalenderwoche (KW) im Kalender links anzeigen', t: 'janein', d: 'ja' },
      { k: 'erinnerungExtern', l: 'Terminerinnerung an Kunde und Subunternehmer anfangs angehakt', t: 'janein', d: 'nein', h: 'Das Team (Felix, Deniel) bekommt die Erinnerung immer. Kunde, Subunternehmer und Ansprechpartner vor Ort nur, wenn beim Termin „Erinnerung senden“ angehakt ist.' },
      { k: 'terminVorlagen', l: 'Termin-Vorlagen (eine Zeile je Vorlage: Titel | Art | Notiz)', t: 'liste', d: [
        'Erstgespräch | kunde | Wünsche und Budget klären, Fotos machen, Termin für Vor-Ort-Besichtigung vereinbaren',
        'Vor-Ort-Termin | kunde | Gespräch aufnehmen, alle Räume fotografieren, Maße nehmen, Anschriften prüfen',
        'Bauabnahme | baustelle | Abnahmeprotokoll mit Unterschrift, Mängel mit Frist festhalten, Fotos machen',
        'Begehung | baustelle | Baufortschritt prüfen, Fotos machen, offene Punkte mit Subunternehmer klären',
      ], h: 'Art: kunde, baustelle, buero oder privat. Die Vorlagen stehen beim neuen Termin klein unter dem Titel.' },
    ]],
    ['Zugang im Browser (Link für fremde Rechner)', [
      { k: 'browserAbmeldenMin', l: 'Im Browser automatisch abmelden nach so vielen Minuten ohne Bedienung (0 = nie)', t: 'zahl', d: 30, h: 'Gilt nur für den Link im Browser, nicht für das Windows-Programm und die App. Beim Abmelden werden alle Daten im Browser gelöscht.' },
    ]],
    ['Datensicherung', [
      { k: 'excelSicherungTage', l: 'An die Excel-Sicherung erinnern nach so vielen Tagen (0 = nie)', t: 'zahl', d: 7, h: 'Die Erinnerung steht auf „Heute“. Die Sicherung selbst: Einstellungen › Datensicherung.' },
    ]],
    ['Startseite „Heute“', [
      { k: 'heuteStart', l: 'Beim Öffnen der App mit „Heute“ starten', t: 'janein', d: 'ja', h: 'Sonst startet die App bei den Kunden. „Heute“ erreichst du immer über das Menü (DOM-Logo oben).' },
      { k: 'heuteVorlauf', l: 'Fälliges so viele Tage vorher zeigen', t: 'zahl', d: 3 },
    ]],
    ['Per Sprache anlegen (Mikrofon oben)', [
      { k: 'spracheDauer', l: 'Termin dauert so viele Minuten, wenn keine Endzeit gesagt wird', t: 'zahl', d: 60 },
      { k: 'spracheAdresse', l: 'Anschrift automatisch vervollständigen (Postleitzahl und Ort)', t: 'janein', d: 'ja', h: 'Sagst du nur Straße, Hausnummer und Ort, sucht die App die Postleitzahl dazu. Bei mehreren Treffern wählst du auf der Prüfseite aus.' },
      { k: 'spracheProjekt', l: 'Bei Kundenterminen gleich ein Projekt „Besichtigung“ vorschlagen', t: 'janein', d: 'ja' },
    ]],
    ['Windows-Programm', [
      { k: 'ablageAuto', l: 'Jedes PDF zusätzlich in den Kundenordner legen (z. B. OneDrive)', t: 'janein', d: 'ja', h: 'Den Ordner wählst du einmal je Computer: Einstellungen › Gerät einrichten. Gilt nur im Windows-Programm.' },
      { k: 'ablageMuster', l: 'Unterordner in der Kundenablage', t: 'zeile', d: '{kunde}/{projekt}', h: 'Platzhalter: {kunde} (Nummer und Name), {projekt} (Nummer und Projektname). Schrägstrich = weiterer Unterordner.' },
      { k: 'zuletztAnzahl', l: 'So viele zuletzt geöffnete Einträge in der Seitenleiste', t: 'zahl', d: 5 },
      { k: 'rundmailBetreff', l: 'Rundmail: Betreff vorbelegt', t: 'zeile', d: '' },
      { k: 'rundmailText', l: 'Rundmail: Text vorbelegt', t: 'text', d: 'Hallo,\n\n\n\nViele Grüße\n{absender}\n{firma}', h: 'Platzhalter: {absender} (wem das Gerät gehört), {firma}. Die Mail geht an alle in BCC, darum ohne persönlichen Namen.' },
    ]],
    ['Abnahme und Gewährleistung', [
      { k: 'textReferenzFotos', l: 'Abnahmeprotokoll: Satz, wenn „Fotos als Referenz erlaubt“ angehakt ist (Platzhalter, bitte rechtlich prüfen lassen)', t: 'text', d: 'Der Auftraggeber ist einverstanden, dass {firma} Fotos der ausgeführten Leistungen ohne Namen und Anschrift als Referenz zeigt (z. B. auf der Internetseite). Das Einverständnis kann jederzeit widerrufen werden.', h: '{firma}. Ohne Haken steht im Protokoll „Nicht erlaubt.“' },
      { k: 'gewaehrJahre', l: 'Gewährleistung intern je Gewerk in Jahren (eine Zeile je Gewerk, „Gewerk: Jahre“)', t: 'liste', d: ['Sonstige: 2'], h: 'Nur intern, keine Erinnerung. Der Text im Angebot bleibt bei 2 Jahren. Gewerk wie der Untertitel im Angebot, z. B. „Dach: 5“. Nicht genannte Gewerke nehmen „Sonstige“.' },
      { k: 'bewertungLink', l: 'Google-Bewertungslink (für „Um Bewertung bitten“)', t: 'zeile', d: '', h: 'Leer = kein Knopf. Den Link gibt es im Google-Unternehmensprofil unter „Rezensionen erhalten“. Der Knopf erscheint im Projekt erst, wenn die Schlussrechnung bezahlt ist, unabhängig von der internen Bewertung.' },
      { k: 'textBewertungBetreff', l: 'Um Bewertung bitten: Betreff', t: 'zeile', d: 'Ihre Meinung zu unserem Projekt {projekt}', h: '{projekt}' },
      { k: 'textBewertungBitte', l: 'Um Bewertung bitten: Text', t: 'text', d: '{anrede}\nvielen Dank für Ihren Auftrag. Wenn Sie mit uns zufrieden waren, freuen wir uns über eine kurze Bewertung bei Google:\n{link}\nViele Grüße\n{name}\n{firma}', h: '{anrede}, {projekt}, {link}, {name}, {firma}. Geschickt wird nur per Tipp.' },
      { k: 'textVorherNachherBetreff', l: 'Vorher/Nachher an den Kunden: Betreff', t: 'zeile', d: 'Vorher und nachher: {projekt}', h: '{projekt}, {anzahl}' },
      { k: 'textVorherNachher', l: 'Vorher/Nachher an den Kunden: Text', t: 'text', d: '{anrede}\nanbei ein paar Bilder von vorher und nachher zu Ihrem Projekt {projekt}. Vielen Dank, dass wir das für Sie machen durften.\nViele Grüße\n{name}\n{firma}', h: '{anrede}, {projekt}, {anzahl} (Bereiche), {name}, {firma}. Die Bilder gehen als PDF und einzeln mit.' },
      { k: 'abnahmeTerminTage', l: 'Alle Schritte abgehakt: To-do „Abnahmetermin vereinbaren“ fällig nach so vielen Tagen', t: 'zahl', d: 2, h: 'Geht an den Ansprechpartner im Projekt.' },
      { k: 'abnahmeFristTage', l: 'Frist zur Abnahme: Vorschlag in Tagen ab heute', t: 'zahl', d: 14, h: 'Beim Setzen änderbar.' },
      { k: 'textAbnahmeFristBetreff', l: 'Frist zur Abnahme: Betreff', t: 'zeile', d: 'Abnahme der Leistungen: {projekt}', h: '{projekt}, {objekt}, {frist}' },
      { k: 'textAbnahmeFrist', l: 'Frist zur Abnahme setzen: Text (Platzhalter, bitte rechtlich prüfen lassen)', t: 'text', d: '{anrede}\ndie Arbeiten beim Projekt {projekt} ({objekt}) sind fertiggestellt. Die Abnahme ist bisher nicht erfolgt, Mängel wurden uns nicht genannt.\nWir bitten Sie, die Leistungen bis zum {frist} abzunehmen. Für einen gemeinsamen Termin melden Sie sich gern bei uns.\nViele Grüße\n{name}\n{firma}', h: 'PLATZHALTER, rechtlich prüfen lassen. {anrede}, {projekt}, {objekt}, {frist}, {fertig} (Datum fertig), {leistungen}, {name}, {firma}. Weg wählbar: Mail, WhatsApp, Brief (PDF).' },
    ]],
    ['Baustelle', [
      { k: 'textAbnahme', l: 'Text im Abnahmeprotokoll', t: 'text', d: 'Die oben genannten Leistungen wurden am {datum} gemeinsam begangen und {ergebnis} abgenommen. Mit der Abnahme beginnt die Gewährleistungsfrist. Aufgeführte Mängel beseitigt der Auftragnehmer innerhalb der genannten Fristen.' },
    ]],
  ],
  // Bereichs-Einstellungen (Schnellzugriff: Tipp auf den Titel der Übersichtsseite)
  kundenEinst: [
    ['Kunden', [
      { k: 'telVorwahl', l: 'Ländervorwahl beim Anrufen', t: 'zeile', d: '+49', h: 'Beim Tippen auf „Anrufen“ wird aus 0711 123456 automatisch +49 711 123456.' },
      { k: 'telArten', l: 'Bezeichnungen für weitere Telefonnummern (eine Zeile je Bezeichnung)', t: 'liste', d: ['Handy', 'Zuhause', 'Geschäftlich'], h: 'Bei Kunde und Partner auf „Telefon“ tippen, um die Bezeichnung zu wählen; das kleine Plus daneben fügt eine weitere Nummer an.' },
      { k: 'mailArten', l: 'Bezeichnungen für weitere E-Mail-Adressen (eine Zeile je Bezeichnung)', t: 'liste', d: ['Privat', 'Geschäftlich'] },
      { k: 'sperrGruende', l: 'Gründe für eine Sperre (Kunden und Subunternehmer)', t: 'liste', d: ['Zahlt nicht oder sehr spät', 'Unzuverlässig', 'Schlechte Qualität', 'Unangenehmer Umgang', 'Rechtsstreit', 'Sonstiges'], h: 'Auswahl beim Sperren. Eigener Grund geht immer. Gesperrt ist nur intern sichtbar.' },
      { k: 'personRollen', l: 'Rollen für Personen beim Kunden (eine Zeile je Rolle)', t: 'liste', d: ['Ehefrau', 'Ehemann', 'Partnerin', 'Partner', 'Sohn', 'Tochter', 'Mutter', 'Vater', 'Geschäftsführer', 'Buchhaltung', 'Bauleitung', 'Assistenz', 'Verwalterin', 'Verwalter'], h: 'Vorschläge beim Feld „Rolle“ in der Personen-Liste. Eigene Rollen kann man immer eintippen.' },
      { k: 'objektRollen', l: 'Rollen für Ansprechpartner vor Ort (eine Zeile je Rolle)', t: 'liste', d: ['Eigentümer', 'Mieter', 'Hausmeister', 'Hausverwaltung', 'Person des Kunden', 'Nachbar'] },
      { k: 'kundenQuellen', l: 'Wie kommen Kunden zu uns? (eine Zeile je Quelle)', t: 'liste', d: ['Empfehlung', 'Google / Internet', 'Bauschild', 'Hausverwaltung', 'Stammkunde', 'Flyer / Anzeige', 'Sonstiges'] },
    ]],
    ['Geburtstage', [
      { k: 'gebArtStandard', l: 'Geburtstag: Standard für Kontakte, bei denen nichts gewählt ist', t: 'wahl', o: [['gratulieren', 'Nur gratulieren'], ['geschenk', 'Mit Geschenk']], d: 'gratulieren', h: 'Beim einzelnen Kunden oder Subunternehmer kannst du es jederzeit umstellen.' },
      { k: 'gebGeschenkTage', l: '„Geschenk besorgen“ so viele Tage vorher', t: 'zahl', d: 14 },
      { k: 'gebPruefTage', l: '„Geschenk wirklich besorgt?“ so viele Tage vorher', t: 'zahl', d: 3 },
    ]],
  ],
  partnerEinst: [
    ['Partner (Subunternehmer, Lieferanten, Außendienst)', [
      { k: 'partnerStufen', l: 'Stufen der Subunternehmer (eine Zeile je Stufe)', t: 'liste', d: ['Bronze', 'Silber', 'Gold'], h: 'Je Gewerk eines Subs ankreuzbar, mit eigener Preisliste je Stufe. Früher Basic, Standard, Premium (wird umbenannt).' },
      { k: 'preislisteMonate', l: 'Preislisten der Subs gelten als alt nach (Monaten)', t: 'zahl', d: 12, h: 'Ältere Preise werden still markiert („bitte prüfen“).' },
      { k: 'nachweisArten', l: 'Pflichtnachweise der Subunternehmer (eine Zeile je Art)', t: 'liste', d: ['Freistellungsbescheinigung § 48b', 'Betriebshaftpflicht', 'Gewerbeanmeldung', 'Handwerkskarte', 'Unbedenklichkeitsbescheinigung Berufsgenossenschaft', 'Unbedenklichkeitsbescheinigung Finanzamt', 'Mindestlohnerklärung'] },
      { k: 'nachweisWarnTage', l: 'Warnung vor Ablauf eines Nachweises (Tage vorher)', t: 'zahl', d: 30 },
      { k: 'gewerkeExtra', l: 'Zusätzliche Gewerke für Eingangsrechnungen (neben denen der Preisliste)', t: 'liste', d: ['Elektro', 'Material', 'Entsorgung', 'Sonstiges'] },
    ]],
  ],
  projektEinst: [
    ['Projektnummer', [
      { k: 'projektNrFormat', l: 'Aufbau der Vorgangsnummer', t: 'zeile', d: '{kunde}-{nr}', h: '{kunde} = Kundennummer (muss vorkommen), {nr} = laufende Nummer je Kunde zweistellig (01, 02 …), {jahr} = Jahr. Standard 1001-01. Das Angebot hängt daran an: 1001-01-01A. Die Nummer wird beim Anlegen einmal vergeben und ändert sich danach nicht mehr.' },
    ]],
    ['Gespräche und Nachfassen', [
      { k: 'gespraechArten', l: 'Arten der Gesprächsaufnahme (eine Zeile je Art)', t: 'liste', d: ['Vor-Ort-Besichtigung', 'Abnahmegespräch', 'Krisengespräch', 'Baubesprechung'] },
      { k: 'gespraechDabei', l: 'Weitere Personen, die bei Gesprächen oft dabei sind (eine Zeile je Person)', t: 'liste', d: ['Ehepartner', 'Architekt', 'Hausverwaltung', 'Subunternehmer'], h: 'Vor der Aufnahme tippst du an, wer dabei ist. Felix, Deniel und der Kunde stehen immer zur Wahl. Die KI schreibt dann im Transkript vor jede Aussage, wer spricht.' },
      { k: 'gespraechZusammenfassung', l: 'Zusammenfassung und Aufgaben nach jeder Aufnahme automatisch erstellen', t: 'janein', d: 'ja', h: 'Steht danach als Text im Projekt unter „Gespräch vor Ort“, zum Ausklappen.' },
      { k: 'ordnerFotos', l: 'Bilder-Ordner für „Fotos machen“', t: 'zeile', d: 'Fotos ({datum})', h: 'In diesen Ordner kommen die Fotos, wenn du unter „Bilder & Dokumentation“ auf „Fotos machen“ tippst. {datum} = heutiges Datum, so entsteht je Tag ein Ordner.' },
      { k: 'bilderPdfJeSeite', l: 'PDF aus Bildern: wie viele Bilder je Seite (1, 2, 4 oder 6)', t: 'zahl', d: 2 },
      { k: 'ordnerVisitenkarte', l: 'Bilder-Ordner für fotografierte Visitenkarten', t: 'zeile', d: 'Dokumente', h: 'Die Kamera oben erkennt Visitenkarten und legt Kunde oder Partner an. Beim Kunden kommt das Foto der Karte in diesen Ordner unter „Bilder & Dokumentation“, beim Partner zu seinen Dokumenten.' },
      { k: 'ordnerSkizzen', l: 'Bilder-Ordner für freie Skizzen', t: 'zeile', d: 'Skizzen', h: 'Hier landet, was du unter „Bilder & Dokumentation“ mit „Skizze zeichnen“ zeichnest.' },
      { k: 'zeichnenFarben', l: 'Zeichnen: Farben (eine Zeile je Farbe)', t: 'liste', d: ['Rot', 'Gelb', 'Blau', 'Schwarz', 'Weiß'], h: 'Möglich: Rot, Orange, Gelb, Grün, Blau, Schwarz, Weiß. Die erste Farbe ist am Anfang gewählt.' },
      { k: 'zeichnenStaerke', l: 'Zeichnen: Strichstärke (1 dünn bis 10 dick)', t: 'zahl', d: 4 },
      { k: 'ordnerPlaene', l: 'Bilder-Ordner für gescannte Pläne', t: 'zeile', d: 'Pläne', h: 'Pläne, die du unter „Gespräch vor Ort“ scannst oder fotografierst, landen in diesem Ordner beim Projekt.' },
      { k: 'nachfassenKalender', l: 'Nachfassen als Eintrag in den Kalender', t: 'janein', d: 'ja', h: 'Am Tag, an dem nachgefasst werden soll (Tage siehe Abläufe & Listen), steht ein Eintrag im Kalender.' },
    ]],
    ['Raumscan und Grundriss', [
      { k: 'raumscanRaumAnlegen', l: 'Nach dem Scan fragen, ob der Raum im Projekt angelegt werden soll', t: 'janein', d: 'ja', h: 'Gibt es im Projekt noch keinen Raum mit dem Namen des Scans, fragt die App nach dem Scan, ob sie ihn anlegt. Die Maße stehen dann gleich im Aufmaß.' },
      { k: 'grundrissHinweis', l: 'Hinweis unten auf dem Grundriss-PDF', t: 'zeile', d: 'Maße aus dem Raumscan, ohne Gewähr. Vor der Ausführung nachmessen.' },
    ]],
  ],
  // KI-Anweisungen (Prompts). Englisch, weil die Bild-KI Englisch am genauesten umsetzt. Deutsche Erklärung jeweils darunter.
  prompts: [
    ['Mitdenken vor Ort und Positionen vorschlagen (die KI antwortet auf Deutsch)', [
      { k: 'promptNotiz', l: 'Kurz notieren: Kontakt, Info und Erinnerung erkennen', t: 'text', d: 'You read a short internal note (typed or dictated in German) by a renovation company owner about one of his customers or subcontractors. Find which contact from the list it is about (use the id exactly as given, empty string if unclear). Extract the information worth keeping in the contact history as one short German sentence (info), and, only if the note asks to do something later, a reminder (erinnerung) with a short German imperative text and a date (YYYY-MM-DD; resolve words like "next week", "Friday", "in May" from today, empty if no date). Answer only JSON: {"kontakt": "", "info": "", "erinnerung": {"text": "", "datum": ""} or null}.' },
      { k: 'promptNachgefasst', l: 'Nachgefasst: Notiz zum Gespräch aufräumen', t: 'text', d: 'You read a short internal note (typed or dictated in German) about a follow-up call with a customer about a renovation offer. Rewrite it as one or two short, clear German sentences in plain words: what the customer said and what happens next. Keep names, dates and amounts exactly. Do not add anything that was not said. Answer with the sentences only.' },
      { k: 'promptFortschritt', l: 'Baufortschritt: Arbeitsschritte aus den Angebotspositionen', t: 'text', d: 'You get the numbered positions of a German renovation offer (text, area, trade, quantity). Group them into work steps in the order they are done on site, so a site manager can tick them off: one step = one piece of work in one area by one trade (for example Demontage Bad, Estrich Flur, Fliesen Wand Bad). Every position belongs to exactly one step; small related positions of the same area and trade go together, large ones may stay alone. name = short German step name (max 6 words, no numbers); raum = the area exactly as given (empty for Allgemein); positionen = the numbers of the positions in this step. Do not invent work that is not in the positions. Answer as JSON.' },
      { k: 'promptBaustelle', l: 'Knopf „Baustelle“ und Baubegehung: Aufnahme sortieren', t: 'text', d: 'You read what a German renovation company owner said (and wrote) while walking through one of his construction sites, possibly with the customer (site inspection). Split it into separate points, one fact or wish per point, and sort each point into exactly one kat: fortschritt = a work step that is now finished (if it matches one of the open progress steps listed below, give its number in schritt, else 0); mangel = a defect, damage or something done wrong that has to be fixed (wer = the subcontractor or person who should fix it, if said); aenderung = the customer wants something different or additional that is not in the order (a change request, possibly a paid extra); problem = a hindrance, delay or problem on site today; tagebuch = everything else worth keeping in the site diary (what was done today, deliveries, agreements). For each point: text = one short plain German sentence, without filler; bereich = the area name exactly as in the list below if the point belongs to one, else empty; zeit = the clock time HH:MM:SS of the line where it was said (empty for the written note); ansprechen = true only if it was said to bring this up next time. anwesend = every person or company that was on site today, name as said (use team and subcontractor names below), von and bis as HH:MM if said. Do not invent anything that was not said, do not repeat the same point twice. Answer as JSON.' },
      { k: 'promptFotoZuordnen', l: 'Geteilte Fotos: Projekt und Bereich vorschlagen', t: 'text', d: 'A German renovation company receives a photo from a subcontractor or customer. Below is the list of its projects (id: title, customer, address, status, start date, areas). Choose the project this photo most likely belongs to: running construction sites first, then planned ones; use what is visible (room type, work stage, materials) and any text in the photo. bereich = the area name exactly as listed for that project if the photo clearly shows it, else empty. projektId = the id exactly as listed. Answer as JSON.' },
      { k: 'promptZwischenstand', l: 'Zwischenstand an Kunden: Text vorschlagen', t: 'text', d: 'Write a short, friendly progress update in German (formal "Sie") from a renovation company to its customer, based only on the facts below. Start with the given salutation line, then 2 to 4 short sentences: what was done in the last days, what comes next. No prices, no internal problems, no blame on subcontractors, no promises of dates that are not given. Mention that some photos are attached. End with "Viele Grüße" and the given signature on separate lines. Answer with the text only.' },
      { k: 'promptTagebuch', l: 'Bautagebuch: Diktat in Felder ordnen', t: 'text', d: 'You read a short German dictation for a construction site diary of a renovation company. Extract: anwesend = every person or company that was on site today, with name exactly as said (use the team and subcontractor names given below when they match), von and bis as HH:MM if said, stunden as a number only if hours were said explicitly; text = what was done today, as short plain German sentences; probleme = problems, delays or hindrances, empty if none. Do not invent anything that was not said. Answer as JSON.' },
      { k: 'promptKiSatz', l: 'Angebot: persönlicher Satz für die Einleitung', t: 'text', d: 'You write ONE short, warm, personal sentence in German (formal "Sie") for the introduction of a renovation offer from a German company to a private or business customer. It refers concretely to one or two of the customer\'s confirmed wishes listed below (e.g. "Besonders freut uns, dass wir Ihr neues Bad mit bodengleicher Dusche in warmer Holzoptik planen dürfen."). No prices, no dates, no promises or guarantees, no greeting, no exclamation marks, at most 30 words. Answer with the sentence only.' },
      { k: 'promptMasse', l: 'Vor Ort: Maße aus Sprache lesen', t: 'text', d: 'You read a short German dictation from a renovation site visit with room measurements, e.g. "Bad zwei vierzig mal eins achtzig, Höhe zwei fünfzig". Return every area (room or topic) with its length, width and height in metres as numbers (2,40 = 2.4; "zwei vierzig" = 2.4; centimetres convert to metres). Use the German area name as spoken; if it clearly matches one of the existing areas, use that exact name. Leave out numbers that were not said (0). Answer only JSON: {"bereiche": [{"name": "", "laenge": 0, "breite": 0, "hoehe": 0}]}.' },
      { k: 'promptVorOrt', l: 'Vor Ort: Was fehlt noch?', t: 'text', h: 'Platzhalter: {max} Anzahl Fragen, {pruefliste} deine Prüfliste aus „Abläufe“.', d: 'You are the experienced site manager of a German renovation company (small jobs, single rooms, whole flats, whole houses; ANY trade: tiles, plumbing, electrics, painting, floors, doors, windows, roller shutters, fittings, repairs). Your colleague is still on site with the customer, sometimes together with a subcontractor. Below is everything recorded so far. Think along like a professional estimator: for every piece of work that was discussed, what must be known to write a binding offer? Typical gaps: dimensions (length, width, ceiling height, wall thickness), quantities (how many door handles, sockets, shutters), make and model (ask for a photo of the type plate or the part), material and quality the customer wants, condition of the existing substrate, access (floor, lift, parking), who supplies material, which subcontractor gives a price, dates. Ask ONLY for what is really missing and really needed for the offer. Do not ask for anything already contained in the material or already answered. Most important first. At most {max} questions. Each question short, in German, informal (du), so that it can be answered in a few words or with one photo. bereich = room or area the question belongs to (German). art = "mass" (take a measurement), "foto" (take a photo), "kunde" (ask the customer), "info" (anything else). If nothing is missing, return an empty list.\n\nThe company always wants to remember:\n{pruefliste}' },
      { k: 'promptEntwurf', l: 'Im Büro: Positionen vorschlagen', t: 'text', h: 'Platzhalter: {hinweise} deine Hinweise aus „Abläufe“, {raumtypen} die Raumtypen der App.', d: 'You are the estimator of a German renovation company. From the site material below (conversation, notes, answers given on site, photos, measurements) write the draft of the offer. The job can be anything: a small repair (door handles, sockets, silicone joints), one room, a whole flat or a whole house. Do not limit yourself to bathrooms; use your trade knowledge to conclude which work steps are needed for what was discussed, but do not invent work the customer did not ask for.\n\nStructure: bereiche = the rooms or areas. Use the names of the areas that already exist exactly as written. A small job without a room gets ONE area called "Leistungen". Work that concerns the whole job (site setup, protection, disposal, cleaning, travel) goes into an area called "Allgemein". raumtyp = one of: {raumtypen}.\n\nPositions: take a position from the PRICE LIST whenever one fits (set nr exactly as in the list, text may stay empty). Only if nothing fits, write your own position: nr empty, text = short complete German description of the work, einheit = unit (Stück, m², lfm, Std., psch). Never state prices.\n\nQuantities: if the quantity equals a measurement of the area, set mengeAus to one of boden, decke, wand, umfang, sockel, tueren, fenster and the app will take the measured value. Otherwise set menge to the number that was said or that you can count or estimate from the photos. If you cannot know the quantity, set menge to 0. Never guess dimensions that nobody measured.\n\npartner = true if this work is done by a subcontractor who was on site or who was named, so that the price comes from his offer. grund = a few German words: which wish or finding this position comes from.\n\noffen = short German list of what is still missing for a binding offer (missing measurements, decisions of the customer, prices of subcontractors, things to check on site).\n\nRules of the company:\n{hinweise}' },
    ]],
    ['Welche Anweisung?', [
      { k: 'kiPromptVersion', l: 'Prompt-Version für die Bilder', t: 'wahl', o: [['neu', 'Neu (Englisch, gegliedert)'], ['alt', 'Alt (Deutsch, bis Version 67)']], d: 'neu', h: 'Zum Vergleichen: dasselbe Bad-Foto einmal mit „Neu“ und einmal mit „Alt“ berechnen. Danach die bessere Version stehen lassen.' },
      { k: 'kiDeko', l: 'Kleine Deko ins Bild (Handtücher, kleine Pflanze)', t: 'janein', d: 'nein', h: 'Nur kleine, lose Accessoires, nie Möbel. Standard ist aus.' },
    ]],
    ['Hauptbild innen', [
      { k: 'promptBild', l: 'Anweisung für das Nachher-Bild (Innenraum)', t: 'text', rows: 14, d: `Edit Image 1.
Image 1 is a photo of an existing {space}. Show the SAME {space} after a renovation in the "{package}" line. This is a renovation of a real room, NOT a new design and not a catalogue scene. Output exactly one image: the renovated version of Image 1.

KEEP EXACTLY (more important than anything else):
- Keep the original framing: same camera position, height, direction and crop. Correct only vertical lines like a tilt-shift lens. Do not widen, do not zoom out, do not invent anything outside the frame.
- Room geometry: walls, corners, ceiling, sloped ceilings and projections stay in place, same size, same vanishing lines. The room must not look larger, wider or deeper.
- Windows and doors: same position, size and shape.
- Perspective of Image 1.
- Radiators, pipes and visible installations stay where they are (they may be renewed in the new style).
{keep}
- Every fixture and piece of furniture stays in its place and size and is only renewed. ADD NOTHING that is not in the photo (no extra toilet, shower, bathtub, second washbasin, extra furniture or built-ins) unless it is explicitly listed under RENOVATE.

{facts}

RENOVATE (apply the moodboard materials to each surface):
{renovate}

LOOK:
- Photorealistic, like a photo in an architecture magazine.
- Daylight comes from the real window(s) of Image 1, from the same direction as in the photo.
- Realistic reflections on tiles, glass and fittings.
- Clean, straight, even grout lines. Tiles true to scale for the real room size (a door is about 2 m high).
- {deko}
- No people, no text, no watermarks, no construction mess. Before and after must overlay exactly.`,
        h: 'Aufbau: „Edit Image 1“ (bearbeite Bild 1), dann KEEP EXACTLY (genau so lassen: Bildausschnitt, Raumform, Fenster, Türen, Perspektive, Dachschrägen, Heizkörper, Leitungen), RENOVATE (Moodboard-Materialien je Fläche) und LOOK (Architekturmagazin-Foto, Tageslicht aus dem echten Fenster, echte Spiegelungen, saubere Fugen, Fliesen im richtigen Maßstab). Platzhalter: {space} Raumart, {package} Ausstattungslinie, {keep} was je Raumtyp bleibt, {facts} Maße und Bestand, {renovate} Plan bzw. Moodboard, {deko} Deko-Satz.' },
    ]],
    ['Hauptbild außen (Fassade, Garten)', [
      { k: 'promptBildAussen', l: 'Anweisung für das Nachher-Bild (außen)', t: 'text', rows: 12, d: `Edit Image 1.
Image 1 is a photo of an existing {space} (outdoor view). Show the SAME {space} after a renovation in the "{package}" line. This is a renovation of a real place, NOT a new design. Output exactly one image: the renovated version of Image 1.

KEEP EXACTLY (more important than anything else):
- Keep the original framing: same camera position, height, direction and crop. Correct only vertical lines like a tilt-shift lens. Do not widen, do not zoom out, do not invent anything outside the frame.
{keep}
- Sky, weather, neighbouring buildings, cars, trees and street stay as they are unless listed under RENOVATE.

{facts}

RENOVATE (apply the moodboard materials to each surface):
{renovate}

LOOK:
- Photorealistic, like a photo in an architecture magazine.
- Same daylight and sun direction as in the photo, realistic shadows and reflections on glass.
- Clean edges and joints, materials true to scale.
- No people, no text, no watermarks, no scaffolding. Before and after must overlay exactly.`,
        h: 'Wie innen, nur für Fassade und Garten: Bildausschnitt, Gebäudeform, Fenster, Umgebung bleiben, das Moodboard wird auf die Flächen gelegt.' },
    ]],
    ['Draufsicht', [
      { k: 'promptDraufsicht', l: 'Anweisung für die Draufsicht', t: 'text', rows: 10, d: `The photos show a real {space} BEFORE renovation, from different angles.
Create ONE new image: a photorealistic 3D dollhouse cutaway of the fully renovated {space} in the "{package}" line. Camera looks down from above at about 60 degrees, the ceiling is removed, all walls, windows and doors are visible, the whole room at one glance. Output exactly one image.

KEEP EXACTLY:
- Floor plan, room shape, proportions and size exactly like the real room (from the photos and measurements). A small room stays small.
- Windows, doors, sloped ceilings, projections and every fixture in the same place as in the photos, at realistic size.
- ADD NOTHING that does not exist in the room unless it is explicitly listed under RENOVATE.
- What no photo shows is completed plainly in the same style (wall, floor), without new objects.

{facts}

RENOVATE:
{renovate}

LOOK: photorealistic, bright natural light, clean and tidy. {deko} No people, no text, no dimensions, no watermarks.`,
        h: 'Puppenhaus-Schnitt von schräg oben (ca. 60 Grad), Decke weg, ganzer Raum auf einen Blick, Grundriss wie echt.' },
    ]],
    ['Abendstimmung', [
      { k: 'promptAbend', l: 'Abend innen', t: 'text', rows: 8, d: `Edit Image 1. Image 1 is a finished photorealistic visualisation ("{package}" line) in daylight. Recreate EXACTLY THIS IMAGE in an evening mood. Output exactly one image.

KEEP IDENTICAL: camera position, perspective, crop, all materials, tiles, colours, furniture, fittings, lights and objects in the same place. Add nothing, remove nothing. Only light fittings that already exist may glow.

CHANGE ONLY THE LIGHT:
- After sunset, blue hour: only deep blue dusk light through the windows, no sunlight.
- All existing lights are on and DIMMED: recessed spots, ceiling lights, wall lights, LED mirror, indirect lighting and lit niches glow in warm white light (2700 K).
- Cosy, high-end hotel atmosphere: soft light cones, gentle shadows, warm reflections on surfaces.

LOOK: photorealistic evening interior photography, correctly exposed (not too dark, details clearly visible), no people, no text, no watermarks.`,
        h: 'Gleiches Bild, nur Abendlicht: blaue Stunde draußen, alle vorhandenen Leuchten gedimmt an, warmweiß 2700 K.' },
      { k: 'promptAbendAussen', l: 'Abend außen', t: 'text', rows: 7, d: `Edit Image 1. Image 1 is a finished photorealistic visualisation ("{package}" line) in daylight. Recreate EXACTLY THIS IMAGE in an evening mood. Output exactly one image.

KEEP IDENTICAL: camera position, perspective, crop, all materials, colours and objects in the same place. Add nothing, remove nothing.

CHANGE ONLY THE LIGHT:
- Blue hour: sky deep blue to dark orange, no direct sunlight.
- Windows glow warm white from inside, facade, path and entrance lights are on (warm white, 2700 K).

LOOK: photorealistic architectural photography at dusk, correctly exposed, no people, no text, no watermarks.`,
        h: 'Für Fassade und Garten: blaue Stunde, Fenster leuchten warm, Außenlicht an.' },
    ]],
    ['Bestand und Plan (die KI antwortet weiter auf Deutsch)', [
      { k: 'promptBestand', l: 'Bestand erkennen', t: 'text', rows: 12, d: `You are an experienced building surveyor. {photos} (room type: {roomtype}) BEFORE renovation.{measures}

Describe the EXISTING STATE soberly so that an image AI does not change the room and does not invent anything. Answer in GERMAN, briefly, exactly in this format (keep the German headings):

RAUM: size (sehr klein / klein / mittel / groß), dimensions length × width × height in m ({measurehint}), shape (e.g. narrow, square, L-shape), sloped ceiling ja/nein
FENSTER UND TÜREN: number, position, approximate size
VORHANDEN: one line per item „- item – position in the room – approximate size“ (e.g. „- Badewanne – an der Stirnwand unter dem Fenster – ca. 170 × 75 cm“). All sanitary fixtures, furniture, radiators, appliances, lights.
NICHT VORHANDEN: what is usual for this room type but missing here (e.g. WC, Dusche, Badewanne, zweites Waschbecken, Heizkörper, Küchenzeile)
ANSCHLÜSSE: where water, drain, power and heating are visible or can safely be assumed
PLATZ: what realistically fits and what does not (e.g. „nur Einzelwaschtisch bis ca. 60 cm, kein Doppelwaschtisch, keine freistehende Wanne“)
{perphoto}

Only what is actually visible or measured. Invent nothing. If something is uncertain, write „unklar“.`,
        h: 'Die KI schaut sich die Fotos an und beschreibt auf Deutsch, was heute im Raum ist. Platzhalter: {photos} Satz zu den Fotos, {roomtype} Raumtyp, {measures} gemessene Maße, {measurehint} gemessen oder geschätzt, {perphoto} je Foto Blickrichtung.' },
      { k: 'promptPlan', l: 'Moodboard auf den Raum zuschneiden', t: 'text', rows: 14, d: `As an interior designer you plan the renovation of an existing {space} ({roomtype}) in the "{package}" line. An image AI will then apply your plan to the photo.

EXISTING STATE (this is how the room is today, binding):
{bestand}

MOODBOARD "{package}" (written generally for all rooms, not for this one):
{spec}
{extras}
Tailor the moodboard to EXACTLY THIS room. Rules:
1. Every existing item stays in its place and size. It is only renewed in the style of the line.
2. What does NOT exist today is NOT added, even if the moodboard mentions it (e.g. no toilet if there is none today). Exception: a customer wish or note explicitly asks for it AND it fits.
3. What does not fit is reduced to the fitting variant (e.g. single vanity in today's width instead of a double vanity, bathtub stays a bathtub in today's size, no kitchen island without space).
4. Surfaces (walls, floor, ceiling, tiles, colours, light, fittings) are fully taken from the moodboard, tile formats to scale with the real room size.
5. Customer wishes override the moodboard, but only within what is physically possible. Later statements override earlier ones.

Answer in GERMAN, briefly, exactly in this format (keep the German headings):
ERNEUERN:
- item (position, size as today): new version
OBERFLÄCHEN:
- area: finish
ÄNDERUNGEN LAUT KUNDENWUNSCH: (only if explicitly requested, otherwise „keine“)
NICHT EINBAUEN:
- moodboard item or object: short reason`,
        h: 'Die KI schneidet das Moodboard auf genau diesen Raum zu (nichts dazu, was es nicht gibt) und antwortet auf Deutsch. Platzhalter: {space}, {roomtype}, {package}, {bestand}, {spec} Moodboard, {extras} Produkte, Kundenwünsche, Hinweis.' },
    ]],
    ['Deko-Sätze', [
      { k: 'promptDekoAn', l: 'Satz, wenn Deko an ist', t: 'text', d: 'Styling: only a few small loose accessories are allowed (e.g. neatly folded towels, one small plant). No furniture, no rugs, no large objects.' },
      { k: 'promptDekoAus', l: 'Satz, wenn Deko aus ist', t: 'text', d: 'No decoration: no towels, plants, accessories or styling props.' },
    ]],
  ],
};
const VORGABE_FELDER = Object.fromEntries(Object.values(VORGABEN).flatMap((g) => g.flatMap(([, f]) => f)).map((f) => [f.k, f]));
function vorgabe(k) {
  const v = state.settings.vorgaben?.[k];
  if (v !== undefined && v !== null && v !== '') return v;
  // ältere Speicherorte (vor den Vorgaben)
  if (k === 'zahlungsziel' && state.settings.zahlungsziel) return +state.settings.zahlungsziel;
  if (k === 'abschlagPlan' && state.settings.abschlagPlan?.length) return state.settings.abschlagPlan;
  return VORGABE_FELDER[k]?.d;
}
function vorgabeText(k, vars = {}) {
  return String(vorgabe(k) ?? '').replace(/\{(\w+)\}/g, (m, n) => (vars[n] !== undefined && vars[n] !== null ? String(vars[n]) : m));
}
/** v148: Kästchen „als Vorauszahlung vor Baustart“ je Teil des Abschlagsplans (der letzte Teil kommt mit der Schlussrechnung).
 *  teil = 1, 2 … oder 0 (keine). attr = Datenattribut für die Bindung. */
function vzFelder(plan, teil, attr) {
  const P = (plan || []).slice(0, -1);
  if (!P.length) return '<p class="hint" style="margin:4px 0 0">Der Plan hat nur einen Teil, eine Vorauszahlung geht erst mit mindestens zwei Teilen.</p>';
  return `<div class="vz-teile">${P.map((p, i) => `<label class="vz-teil"><input type="checkbox" ${attr}="${i + 1}" ${teil === i + 1 ? 'checked' : ''}> ${i + 1}. Teil (${String(p).replace('.', ',')} %) als Vorauszahlung vor Baustart</label>`).join('')}</div>`;
}
/** „30 / 40 / 30“ → [30, 40, 30]; null, wenn es nicht 100 % ergibt. */
function planLesen(s) {
  const p = String(s).split(/[^\d,.]+/).map((x) => parseFloat(x.replace(',', '.'))).filter((x) => x > 0);
  return p.length && Math.round(p.reduce((a, b) => a + b, 0)) === 100 ? p : null;
}

window.Vorgaben = (() => {
  const PLATZHALTER = {
    rechnungen: '{nr} Nummer, {art} Art der Rechnung, {betrag} Betrag, {datum} Rechnungsdatum, {faellig} fällig am, {frist} neue Frist, {prozent} Abschlag in %, {vorher} Datum der letzten Mahnung, {stufe} Erinnerung/Mahnung, {anrede} Briefanrede, {firma} Firmenname',
    ablauf: 'im Abnahmetext: {datum} Datum der Abnahme, {ergebnis} „ohne Mängel“ oder „mit den aufgeführten Mängeln“',
  };
  /** Einstellungsseite für eine Gruppe von Vorgaben. */
  // Zusätzlicher Bereich oben auf einer Seite (z. B. Mitteilungen: Gerät anmelden)
  const seiteKopf = {
    push: (el) => window.Push?.karte(el),
    iphone: (el) => window.Geraet?.karte(el),
    projektEinst: (el) => { el.innerHTML = `<div class="docs" style="margin-bottom:8px"><button class="doc" id="zuBau"><span class="d-ico grey">${icon('check')}</span><span class="d-t"><b>Vorlagen für den Baufortschritt</b><span>Arbeitsschritte je Raumtyp</span></span>${icon('chevron', 'pc-chev')}</button></div>`; $('#zuBau', el).onclick = () => { einstellungSeite('bau'); window.scrollTo(0, 0); }; },
    prompts: (el) => { el.innerHTML = '<p class="hint" style="margin-top:0">Das sind die Anweisungen, die die App an die Bild-KI schickt. Sie sind auf Englisch, weil die KI Englisch am genauesten umsetzt. Unter jedem Feld steht auf Deutsch, was es bewirkt. Wörter in geschweiften Klammern füllt die App selbst aus, die bitte stehen lassen. „Standard“ holt den ursprünglichen Text zurück.</p>'; },
  };
  function seite(id, kopf = seiteKopf[id]) {
    const S = state.settings;
    S.vorgaben ??= {};
    const wert = (f) => { const v = vorgabe(f.k); return f.t === 'plan' ? v.join(' / ') : f.t === 'liste' ? v.join('\n') : v; };
    const feld = (f) => {
      const geaendert = S.vorgaben[f.k] !== undefined && S.vorgaben[f.k] !== '';
      // Listen: „(eine Zeile je …)“ braucht es nicht mehr, jeder Eintrag hat ein eigenes Feld
      const label = f.t === 'liste' ? f.l.replace(/\s*\(eine Zeile je [^):]*(?::\s*([^)]*))?\)/, (m, fmt) => (fmt ? ` (${fmt})` : '')) : f.l;
      const kopf = `<div class="vg-l"><label>${esc(label)}</label>${geaendert ? `<button type="button" class="vg-std" data-std="${f.k}">Standard</button>` : ''}</div>`;
      const inp = f.t === 'vz' ? vzFelder(vorgabe('abschlagPlan') || [], +vorgabe(f.k) || 0, 'data-vgvz')
        : f.t === 'liste' ? listenFeld(f.k, vorgabe(f.k))
        : f.t === 'janein' ? `<select data-vg="${f.k}"><option value="ja" ${wert(f) === 'ja' ? 'selected' : ''}>Ja</option><option value="nein" ${wert(f) === 'nein' ? 'selected' : ''}>Nein</option></select>`
        : f.t === 'wahl' ? `<select data-vg="${f.k}">${f.o.map(([v, n]) => `<option value="${esc(v)}" ${wert(f) === v ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`
        : f.t === 'text' ? `<textarea data-vg="${f.k}" rows="${f.rows || 4}">${esc(wert(f))}</textarea>`
        : `<input type="text" data-vg="${f.k}" ${f.t === 'zahl' ? 'inputmode="decimal"' : ''} value="${esc(wert(f))}">`;
      return kopf + inp + (f.h ? `<p class="hint" style="margin:4px 0 0">${esc(f.h)}</p>` : '');
    };
    main().innerHTML = (kopf ? '<div id="vgKopf"></div>' : '') + VORGABEN[id].map(([titel, felder]) => `<div class="sec-h"><h2>${esc(titel)}</h2></div><div class="card kform vg">${felder.map(feld).join('')}</div>`).join('')
      + (PLATZHALTER[id] ? `<p class="hint">Platzhalter in Texten: ${esc(PLATZHALTER[id])}</p>` : '');
    if (kopf) kopf($('#vgKopf'));
    $$('[data-lf]').forEach((box) => listenBinden(box, vorgabe(box.dataset.lf), async (l) => {
      S.vorgaben[box.dataset.lf] = l;
      await saveSettings(); toast('Gespeichert'); window.Push?.abgleich();
      const y = window.scrollY; seite(id); window.scrollTo(0, y);
    }));
    $$('[data-vg]').forEach((el) => (el.onchange = async () => {
      const f = VORGABE_FELDER[el.dataset.vg];
      let v = el.value;
      if (f.t === 'zahl') { v = parseFloat(v.replace(',', '.')); if (!Number.isFinite(v) || v < 0) return toast('Bitte eine Zahl eintragen.'); }
      if (f.t === 'plan') { v = planLesen(v); if (!v) return toast('Die Anteile müssen zusammen 100 % ergeben.', 4000); }
      if (f.t === 'liste') v = v.split('\n').map((x) => x.trim()).filter(Boolean);
      if (f.t === 'text' || f.t === 'zeile') v = v.trim();
      S.vorgaben[f.k] = v;
      await saveSettings(); toast('Gespeichert');
      window.Push?.abgleich();
      const y = window.scrollY; seite(id); window.scrollTo(0, y);
    }));
    $$('[data-vgvz]').forEach((el) => (el.onchange = async () => {
      S.vorgaben.abschlagVorauszahlung = el.checked ? +el.dataset.vgvz : 0;
      await saveSettings(); toast(el.checked ? 'Gespeichert: Vorauszahlung vor Baustart' : 'Gespeichert: keine Vorauszahlung');
      const y = window.scrollY; seite(id); window.scrollTo(0, y);
    }));
    $$('[data-std]').forEach((b) => (b.onclick = async () => {
      delete S.vorgaben[b.dataset.std];
      if (b.dataset.std === 'zahlungsziel') delete S.zahlungsziel;
      if (b.dataset.std === 'abschlagPlan') delete S.abschlagPlan;
      await saveSettings(); toast('Standard wiederhergestellt'); window.Push?.abgleich();
      const y = window.scrollY; seite(id); window.scrollTo(0, y);
    }));
  }

  // ---------- Preisliste & Angebot: Aufschläge, Texte, Firmendaten, Positionen ----------
  // P8: eigene Einstellung state.settings.kalk (Angebot._intern.kalkSetzen), nicht mehr Teil der Preisliste. Kein Wagnis mehr.
  const PL_ZAHLEN = [['aufLohn', 'Zuschlag Lohn in %', true], ['aufMat', 'Zuschlag Material in %', true], ['aufPausch', 'Zuschlag Pauschal und Sub-Angebote in %', true], ['mwst', 'Mehrwertsteuer in %', true], ['spanne', 'Spanne der Preisrichtung vor Ort ± %', true]];
  // Die Textfelder vor und nach den Positionen haben seit Version 75 eine eigene Seite (Angebot._intern.texteEinstellungen).
  // Seit Version 100 sind auch Schlusssatz (Gruß) und Auftragserteilung Textfelder dort (feste Bausteine am Schluss).
  const PL_TEXTE = [];
  const PL_FIRMA = [['firma', 'Firmenname'], ['strasse', 'Straße'], ['ort', 'PLZ und Ort'], ['telefon', 'Telefon'], ['email', 'E-Mail'], ['ustid', 'USt-IdNr.'], ['sitz', 'Sitz'], ['hrb', 'Handelsregister'], ['gf', 'Geschäftsführer'], ['bank', 'Bankverbindung (Text in der Fußzeile)'], ['iban', 'IBAN (für den QR-Code zum Bezahlen)'], ['bic', 'BIC (freiwillig)']];
  async function preisKarten(box) {
    const PL = await window.Angebot._intern.preisliste();
    const E = PL.einstellungen;
    const sichern = async () => { await kvSet('preisliste', PL); toast('Gespeichert'); };
    box.innerHTML = `
      <div class="sec-h"><h2>Aufschläge</h2></div>
      <div class="card kform vg">${PL_ZAHLEN.map(([k, l, pr]) => `<label>${esc(l)}</label><input type="text" inputmode="decimal" data-ple="${k}" data-pr="${pr ? 1 : 0}" value="${esc(String(pr ? Math.round((E[k] || 0) * 10000) / 100 : E[k] ?? '').replace('.', ','))}">`).join('')}
        <p class="hint" style="margin:6px 0 0">Gilt für alle Angebote ohne eigene Werte. Im einzelnen Angebot kannst du unter „Aufschläge“ abweichen. Ein Wagnis gibt es nicht mehr, es steckt seit Version 125 in den Zuschlägen auf Lohn und Material (die Preise sind dadurch gleich geblieben). Das Einlesen einer Excel-Preisliste ändert die Zuschläge nicht.</p></div>
      <div class="sec-h"><h2>Texte im Angebot</h2></div>
      <div class="docs" style="margin-bottom:10px"><button class="doc" id="plTexte"><span class="d-ico navy">${icon('edit')}</span><span class="d-t"><b>Textbausteine (eigene Seite)</b><span>${(window.Angebot._intern.bausteine() || []).length} Textfelder, z. B. ${esc((window.Angebot._intern.bausteine() || []).map((b) => b.titel).filter(Boolean).slice(0, 3).join(', '))}</span></span>${icon('chevron', 'pc-chev')}</button></div>
      `;
    $('#plTexte', box).onclick = () => { const zur = { y: window.scrollY, h: $('#title').textContent }; window.Angebot._intern.texteEinstellungen(() => { einstellungSeite(window.__plSeite || 'kalkulation'); setTimeout(() => window.scrollTo(0, zur.y), 50); }); };
    $$('[data-ple]', box).forEach((el) => (el.onchange = async () => { const v = parseFloat(el.value.replace(',', '.')); if (!Number.isFinite(v)) return toast('Bitte eine Zahl eintragen.'); await window.Angebot._intern.kalkSetzen(el.dataset.ple, el.dataset.pr === '1' ? v / 100 : v); toast('Gespeichert'); }));
    $$('[data-plt]', box).forEach((el) => (el.onchange = async () => { const k = el.dataset.plt; E[k] = k === 'hinweise' ? el.value.split('\n').map((x) => x.trim()).filter(Boolean) : el.value.trim(); await sichern(); }));
  }
  /** Firmendaten, die auf Angeboten, Rechnungen und Protokollen stehen (seit P7 eigene Einstellung state.settings.firma). */
  async function firmaKarte(box) {
    const PL = await window.Angebot._intern.preisliste();
    const E = PL.einstellungen;
    box.innerHTML = `<div class="sec-h"><h2>Auf Angebot, Rechnung und Protokoll</h2></div>
      <div class="card kform vg">${PL_FIRMA.map(([k, l]) => `<label>${esc(l)}</label><input type="text" data-plf="${k}" value="${esc(E[k] || '')}">`).join('')}</div>
      <div id="sigBox"></div>`;
    window.Unterschrift?.karte($('#sigBox', box));
    $$('[data-plf]', box).forEach((el) => (el.onchange = async () => {
      let v = el.value.trim();
      if (el.dataset.plf === 'iban') { v = v.replace(/\s+/g, '').toUpperCase(); if (v && window.QR && !QR.ibanOk(v)) return toast('Die IBAN stimmt nicht (Prüfziffer). Bitte noch einmal prüfen.', 4500); }
      await window.Angebot._intern.firmaSetzen(el.dataset.plf, v); toast('Gespeichert');
    }));
  }
  async function preisliste(filter) {
    const PL = await window.Angebot._intern.preisliste();
    const I = window.Angebot._intern;
    header('Preisliste', `${PL.positionen.length} Positionen`, { label: 'Einstellungen', fn: () => { viewEinstellungen(); window.scrollTo(0, 0); } });
    const q = filter.toLowerCase();
    const liste = PL.positionen.filter((x) => !q || `${x.nr} ${x.text} ${x.gewerk}`.toLowerCase().includes(q));
    const gew = [...new Set(liste.map((x) => x.gewerk))];
    main().innerHTML = `<input type="search" id="plQ" value="${esc(filter)}" placeholder="Suchen, z. B. Fliesen oder FL-02" style="margin-bottom:10px">
      ${gew.map((g) => `<div class="sec-h"><h2>${esc(g)}</h2></div><div class="plist">${liste.filter((x) => x.gewerk === g).map((x) => `<button class="pcard" data-pl="${esc(x.nr)}"><span class="pc-t"><b>${esc(x.text)}</b><span class="muted">${esc(x.nr)} · Lohn ${esc(String(x.lohn).replace('.', ','))} € · Material ${esc(String(x.mat).replace('.', ','))} €${x.auf !== null && x.auf !== undefined ? ` · eigener Aufschlag ${Math.round(x.auf * 100)} %` : ''}</span><span class="ang-sum">${I.ep(x).toLocaleString('de-DE', { minimumFractionDigits: 2 })} € / ${esc(x.einheit)}</span></span>${icon('chevron', 'pc-chev')}</button>`).join('')}</div>`).join('')}
      <button class="add-room" id="plNeu" style="width:100%;margin-top:12px">${icon('plus')} Neue Position</button>`;
    $('#plQ').oninput = debounce((e) => { preisliste(e.target.value); setTimeout(() => { const i = $('#plQ'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 0); }, 400);
    $$('[data-pl]').forEach((b) => (b.onclick = () => position(PL.positionen.find((x) => x.nr === b.dataset.pl), filter)));
    $('#plNeu').onclick = () => position(null, filter);
    window.scrollTo(0, 0);
  }
  async function position(x, filter) {
    const PL = await window.Angebot._intern.preisliste();
    const neu = !x;
    const p = x ? { ...x } : { nr: '', gewerk: PL.positionen[0]?.gewerk || '', text: '', einheit: 'Stück', lohn: 0, mat: 0, auf: null };
    const gew = [...new Set(PL.positionen.map((y) => y.gewerk))];
    header(neu ? 'Neue Position' : p.nr, p.gewerk, { label: 'Preisliste', fn: () => preisliste(filter) });
    const z = (v) => String(v ?? '').replace('.', ',');
    main().innerHTML = `<div class="card kform">
        <div class="row"><div><label style="margin-top:0">Nummer</label><input type="text" id="poNr" value="${esc(p.nr)}" ${neu ? '' : 'disabled'} placeholder="z. B. FL-30"></div>
          <div><label style="margin-top:0">Einheit</label><input type="text" id="poEinh" value="${esc(p.einheit)}"></div></div>
        <label>Gewerk</label><select id="poGew">${gew.map((g) => `<option ${g === p.gewerk ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select>
        <label>Leistung</label><textarea id="poText">${esc(p.text)}</textarea>
        <div class="row"><div><label>Lohn netto je Einheit</label><input type="text" inputmode="decimal" id="poLohn" value="${z(p.lohn)}"></div>
          <div><label>Material netto je Einheit</label><input type="text" inputmode="decimal" id="poMat" value="${z(p.mat)}"></div></div>
        <label>Eigener Aufschlag in % (leer = Standard)</label><input type="text" inputmode="decimal" id="poAuf" value="${p.auf !== null && p.auf !== undefined ? z(Math.round(p.auf * 1000) / 10) : ''}">
        <p class="hint" id="poEp" style="margin:6px 0 0"></p>
      </div>
      <button class="btn big block" id="poOk">${icon('check')} Speichern</button>
      ${neu ? '' : `<button class="link-danger" id="poDel">${icon('trash')} Position löschen</button>`}`;
    const num = (v) => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) ? n : 0; };
    const lesen = () => { p.nr = $('#poNr').value.trim(); p.einheit = $('#poEinh').value.trim(); p.gewerk = $('#poGew').value; p.text = $('#poText').value.trim(); p.lohn = num($('#poLohn').value); p.mat = num($('#poMat').value); p.auf = $('#poAuf').value.trim() === '' ? null : num($('#poAuf').value) / 100; };
    const zeig = () => { lesen(); $('#poEp').textContent = `Preis für den Kunden: ${window.Angebot._intern.ep(p).toLocaleString('de-DE', { minimumFractionDigits: 2 })} € netto je ${p.einheit}`; };
    ['#poLohn', '#poMat', '#poAuf'].forEach((s) => ($(s).oninput = zeig)); zeig();
    $('#poOk').onclick = async () => {
      lesen();
      if (!p.nr || !p.text) return toast('Nummer und Leistung eintragen.');
      if (neu && PL.positionen.some((y) => y.nr === p.nr)) return toast('Diese Nummer gibt es schon.');
      const i = PL.positionen.findIndex((y) => y.nr === p.nr);
      if (i >= 0) PL.positionen[i] = { ...PL.positionen[i], ...p }; else PL.positionen.push({ ...p, status: 'eigen' });
      await kvSet('preisliste', PL); toast('Gespeichert'); preisliste(filter);
    };
    if ($('#poDel')) $('#poDel').onclick = async () => {
      if (!loeschFrage(`Position ${p.nr} löschen? Bestehende Angebote mit dieser Position verlieren die Zeile.`)) return;
      PL.positionen = PL.positionen.filter((y) => y.nr !== p.nr); await kvSet('preisliste', PL); preisliste(filter);
    };
    window.scrollTo(0, 0);
  }

  /** Suchindex über alle Einstellungen: [seite, Feldname, Stichworte, Feld-Kennung]. */
  function index() {
    const out = [];
    for (const [seiteId, gruppen] of Object.entries(VORGABEN)) for (const [g, felder] of gruppen) for (const f of felder) out.push([seiteId, f.l, g, 'vg:' + f.k]);
    for (const [k, l] of PL_ZAHLEN) out.push(['kalkulation', l, 'Aufschlag Kalkulation Preis', 'ple:' + k]);
    for (const [k, l] of PL_TEXTE) out.push(['kalkulation', 'Angebotstext: ' + l, 'Angebot Text', 'plt:' + k]);
    for (const [k, l] of PL_FIRMA) out.push(['firma', l, 'Firmendaten Briefkopf Fußzeile Angebot Rechnung', 'plf:' + k]);
    const fest = [
      ['firma', 'Firmenname und Logo', 'Logo Briefkopf'],
      ['firma', 'Unterschrift', 'Unterschrift Gruß Name Angebot Rechnung zeichnen'],
      ['preisliste', 'Preise einzelner Positionen', 'Lohn Material Einheitspreis Position neu löschen'],
      ['pakete', 'Excel-Angebotstool laden', 'Import Excel Preisliste zurücksetzen'],
      ['pakete', 'Was gehört in welches Paket?', 'Paket Vorlagen Einfach Komfort Exklusiv Basic Standard Premium Positionen'],
      ['moodboards', 'Moodboards Einfach, Komfort, Exklusiv', 'Bilder Produkte Ausstattung'],
      ['team', 'Texte der Terminmails', 'Mail Termin Bestätigung Kunde Subunternehmer Team'],
      ['team', 'Erinnerungen und Bestätigung an den Kunden', 'Erinnerung automatisch Schalter'],
      ['team', 'Team: Personen im Kalender', 'Felix Deniel Mitarbeiter'],
      ['bau', 'Vorlagen für den Baufortschritt', 'Arbeitsschritte abhaken Bad Küche'],
      ['ki', 'KI-Schlüssel und Modell', 'Gemini API Schlüssel'],
      ['cloud', 'Cloud-Abgleich anmelden', 'Supabase Konto Kollege'],
      ['sicherung', 'Datensicherung als Datei', 'Export Import Backup OneDrive'],
    ];
    for (const [s, l, w] of fest) out.push([s, l, w, '']);
    return out;
  }

  return { seite, preisKarten, firmaKarte, preisliste, index };
})();
