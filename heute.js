'use strict';
/* DOM – Startseite „Heute“: alles, was heute dran ist, auf einen Blick.
 * Termine heute und morgen, Anrufe und Treffen (Kontakt halten, pflege.js), Angebote zum Nachfassen, überfällige Rechnungen (Kunden und Eingang), Abzurechnen,
 * Lieferungen, Mängel mit Frist, bevorstehende Baustarts, laufende Baustellen.
 * Öffnet beim Start (einstellbar) und über das Menü (DOM-Logo). Eigener Zustand state.tab = 'heute' (kein Reiter unten).
 * Setzt die Zahl am App-Symbol (Push.badge). Vorlauf in Tagen und Start-Verhalten: Vorgaben 'heuteStart', 'heuteVorlauf' (vorgaben.js). */
window.Heute = (() => {
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const plus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
  const tag = (s) => new Date(s + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
  const eur = (x) => x.toLocaleString('de-DE', { maximumFractionDigits: 0 }) + ' €';

  // Oben unterteilt in Heute / Morgen / Diese Woche (seit v111, Runde 13). Unter Heute zuerst Überfälliges, dann Heutiges, nach Priorität.
  let ab = 'heute';
  const wochenEnde = () => { const d = new Date(); d.setDate(d.getDate() + ((7 - d.getDay()) % 7)); return iso(d); };
  async function view() {
    const h = plus(0), morgen = plus(1), vor = plus(+vorgabe('heuteVorlauf') || 3);
    try { await Projekt.automatik(); } catch (e) { console.warn('Baustart', e); } // v154: am Baustart-Tag „Läuft“, auch wenn die App über Nacht offen war
    await window.Todos?.laden();
    const T = window.Todos?.zeitraeume() || { heute: [], morgen: [], woche: [] };
    header('Heute', new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' }));
    const idx = await projectIndex();
    const name = (x) => [x.titel || x.room || 'Projekt', Kunden.name(Kunden.byId(x.kundeId)) || x.customer].filter(Boolean).join(' · ');
    const ws = (await Promise.all(idx.map((x) => kvGet('wohnung:' + x.id)))).filter(Boolean);
    await Promise.all([window.Rechnung?.laden(), window.Finanzen?.laden(), window.Unterlagen?.laden()]);
    if (state.tab !== 'heute') return;
    const bloecke = [];
    const zeile = (ziel, ic, titel, sub, farbe = '') => `<button class="pcard hz" data-hz="${esc(ziel)}"><span class="pc-ph" ${farbe ? `style="color:${farbe}"` : ''}>${icon(ic)}</span><span class="pc-t"><b>${esc(titel)}</b><span class="muted">${esc(sub)}</span></span>${icon('chevron', 'pc-chev')}</button>`;
    const block = (titel, zeilen) => { if (zeilen.length) bloecke.push(`<div class="sec-h"><h2>${esc(titel)}</h2><span class="count">${zeilen.length}</span></div><div class="plist">${zeilen.join('')}</div>`); };

    const seg = `<div class="seg2 full heute-seg">${[['heute', 'Heute', T.heute.length], ['morgen', 'Morgen', T.morgen.length], ['woche', 'Diese Woche', T.woche.length]].map(([id, l, n]) => `<button data-hab="${id}" class="${ab === id ? 'on' : ''}">${l}${n ? ` (${n})` : ''}</button>`).join('')}</div>`;
    const terminZeile = (t) => zeile(`kal:${t.datum}`, t.art?.startsWith('geb') ? 'cake' : 'calendar', t.titel || 'Termin', `${t.datum === h ? 'Heute' : t.datum === morgen ? 'Morgen' : tag(t.datum)}${t.ganztag || !t.von ? '' : `, ${t.von} Uhr`}${t.ort ? ' · ' + t.ort : ''}`);
    const nurTermine = (von, bis) => (window.Kalender?.eintraege(von, bis) || []).filter((t) => t.typ === 'termin' || t.art?.startsWith('geb')).sort((a, b) => (a.datum + (a.von || '')).localeCompare(b.datum + (b.von || '')));
    const todoBlock = (titel, xs) => { if (xs.length) bloecke.push(`<div class="sec-h"><h2>${esc(titel)}</h2><span class="count">${xs.length}</span></div><div class="card td-liste">${xs.map(Todos.zeile).join('')}</div>`); };
    if (ab !== 'heute') {
      // Morgen bzw. Rest der Woche: Termine und To-dos
      const bis = ab === 'morgen' ? morgen : (wochenEnde() < morgen ? morgen : wochenEnde());
      todoBlock('To-dos', ab === 'morgen' ? T.morgen : T.woche);
      block('Termine', nurTermine(morgen, bis).map(terminZeile));
      main().innerHTML = `<div class="heute-zu"><button type="button" class="icon-btn" id="hZu" aria-label="Heute schließen">${icon('x')}</button></div>${seg}` + (bloecke.join('') || `<div class="empty-state">${icon('check')}<b>${ab === 'morgen' ? 'Morgen' : 'Diese Woche'} steht noch nichts an</b><span>Termine und To-dos mit Datum erscheinen hier.</span></div>`);
      $('#hZu').onclick = () => switchTab(window.__vorHeute || 'kunden');
      $$('[data-hab]').forEach((b) => (b.onclick = () => { ab = b.dataset.hab; view(); }));
      $$('[data-hz]').forEach((b) => (b.onclick = () => oeffnen(b.dataset.hz)));
      Todos.binden(main(), () => { if (state.tab === 'heute') view(); });
      return;
    }
    // v154 (A9): Baustart heute: Karte mit Vor Ort, Schlüssel/Parken, Subs der Woche, Material
    const bsTermine = window.Kalender?.eintraege(h, wochenEnde() < morgen ? morgen : wochenEnde(), { filter: false }) || [];
    const bst = window.Baustellen?.baustartKarten(ws, bsTermine) || '';
    if (bst) bloecke.push(bst);
    // To-dos: Überfälliges und Heutiges, nach Priorität (todos.js)
    todoBlock('To-dos', T.heute);
    // Termine
    const termine = nurTermine(h, h);
    block('Termine heute', termine.map(terminZeile));
    // v154 (B12): Heute auf den Baustellen (wer ist wo), Tippen öffnet die Seite Baustellen
    const hbs = (await window.Baustellen?.heuteKarte(bsTermine)) || '';
    if (state.tab !== 'heute') return;
    if (hbs) bloecke.push(hbs);
    // Route für heute: noch anstehende Termine mit Ort in zeitlicher Reihenfolge (Vorgabe 'routeKarte')
    const jetzt = new Date().toTimeString().slice(0, 5);
    const stopps = termine.filter((t) => t.typ === 'termin' && t.datum === h && String(t.ort || '').trim() && (t.ganztag || !t.von || (t.bis || t.von) >= jetzt));
    if (stopps.length) bloecke.push(`<button class="btn secondary block" id="hRoute" style="margin-top:8px">${icon('map')} Route für heute (${stopps.length} ${stopps.length === 1 ? 'Termin' : 'Termine'})</button>`);
    // Kontakt halten: Anrufen und Treffen vereinbaren (pflege.js), kleines Telefon rechts ruft direkt an
    const pf = window.Pflege?.heute() || { html: '', anzahl: 0, binden() {} };
    if (pf.html) bloecke.push(pf.html);
    // Nachfassen
    // Frist je Angebot nach Größe (v141), nur die Angebote, die der Besitzer dieses Geräts verfasst hat; am längsten überfällig zuerst
    const nachf = idx.filter((x) => Projekt.norm(x.status) === 'angebot' && x.versendetAm && Projekt.nachfassUeber(x) >= 0 && Projekt.nachfassFuerMich(x))
      .sort((a, b) => Projekt.nachfassUeber(b) - Projekt.nachfassUeber(a));
    // Knopf „Nachgefasst“ rechts, darunter was der Kunde beim letzten Mal gesagt hat und der stille Vorschlag (v142)
    block('Angebote nachfassen', nachf
      .map((x) => { const u = Projekt.nachfassUeber(x), s = Projekt.nachfassStand(x);
        const sub = [`Seit ${Projekt.seitTagen(x.versendetAm)} Tagen beim Kunden${u > 0 ? ` · ${u} ${u === 1 ? 'Tag' : 'Tage'} über der Frist` : ''}`, s.zuletzt ? `Zuletzt ${s.zuletzt}` : '', Projekt.nachfassVorschlag(x) ? `${s.nicht} mal nicht erreicht: absagen?` : ''].filter(Boolean).join(' · ');
        return `<div class="hz-nf">${zeile('p:' + x.id, 'phone', name(x), sub, u > 0 ? '#c0392b' : '#b7791f')}<button type="button" class="btn secondary small hz-nfg" data-nfg="${esc(x.id)}">Nachgefasst</button></div>`; }));
    // Geld
    const geld = [];
    for (const r of window.Rechnung?.liste() || []) if (!r.bezahlt && r.faellig && r.faellig < h) { const x = idx.find((y) => y.id === r.projektId); geld.push(zeile('r:' + r.id, 'euro', `Kunde zahlt nicht: ${x ? name(x) : r.nr}`, `${r.nr} · ${eur(Rechnung.zahlbetrag(r))} · fällig seit ${tag(r.faellig)}`, '#c0392b')); }
    for (const b of window.Finanzen?.liste() || []) if (!b.bezahlt && b.faellig && b.faellig <= vor) geld.push(zeile('b:' + b.id, 'euro', `Wir zahlen: ${window.Partner?.byId(b.partnerId)?.firma || b.von || 'Rechnung'}`, `${eur(b.netto)} netto · fällig ${tag(b.faellig)}`, b.faellig < h ? '#c0392b' : '#d2691e'));
    for (const x of idx) if (Projekt.norm(x.status) === 'fertig') geld.push(zeile('p:' + x.id, 'file', `Abrechnen: ${name(x)}`, 'Baustelle abgeschlossen, Schlussrechnung fehlt'));
    block('Geld', geld);
    // Baustellen
    const bau = [];
    for (const w of ws) {
      for (const b of w.bestellungen || []) if (b.status !== 'geliefert' && b.liefertermin && b.liefertermin <= vor) bau.push(zeile('p:' + w.id, 'clipboard', `Lieferung: ${b.was}`, `${w.titel || w.customer || ''} · ${b.liefertermin < h ? 'überfällig seit ' : ''}${tag(b.liefertermin)}`, b.liefertermin < h ? '#c0392b' : ''));
      for (const { e, p } of window.Vorbereiten?.erinOffen(w) || []) bau.push(zeile('p:' + w.id, 'phone', `${Partner.titel(p) || 'Subunternehmer'} hat nicht geantwortet`, `${w.titel || w.customer || ''} · Einsatz ${tag(e.von)}, Erinnerung ohne Antwort`, '#b7791f'));
      for (const m of window.Maengel?.offen(w) || w.abnahme?.maengel || []) if (!m.erledigt && m.frist && m.frist <= vor) bau.push(zeile('p:' + w.id, 'x', `Mangel: ${m.text}`, `${w.titel || w.customer || ''} · Frist ${tag(m.frist)}`, m.frist < h ? '#c0392b' : '#d2691e'));
      if (Projekt.norm(w.status) === 'geplant' && w.baustart && w.baustart <= plus(7)) { const sg = Projekt.subGelb(idx.find((y) => y.id === w.id) || w); bau.push(zeile('p:' + w.id, 'calendar', `Baustart: ${w.titel || w.customer || 'Projekt'}`, tag(w.baustart) + (sg ? ` · ${sg === 1 ? 'Ein Subunternehmer hat' : sg + ' Subunternehmer haben'} noch nicht bestätigt` : ''), sg ? '#b7791f' : '')); }
    }
    block('Baustellen: zu erledigen', bau);
    // Firmendokumente, die bald ablaufen
    const fdok = (window.Unterlagen?.ablaufend() || []).map((x) => zeile('u:' + x.id, 'file', `Erneuern: ${x.name}`, `${x.gueltig < h ? 'abgelaufen seit ' : 'gültig bis '}${tag(x.gueltig)}`, x.gueltig < h ? '#c0392b' : '#d2691e'));
    block('Firmenordner', fdok);
    // Nachweise der Subunternehmer (z. B. Freistellungsbescheinigung § 48b), die abgelaufen sind oder bald ablaufen
    const nachw = (window.SubProfil?.ablaufend() || []).map(({ p, n, abgelaufen }) => zeile('pt:' + p.id, 'file', `Nachweis anfordern: ${Partner.titel(p) || 'Partner'}`, `${n.art} · ${abgelaufen ? 'abgelaufen seit ' : 'gültig bis '}${tag(n.bis)}`, abgelaufen ? '#c0392b' : '#d2691e'));
    block('Nachweise der Partner', nachw);
    // Excel-Sicherung fällig
    if (window.Backup?.excelFaellig()) block('Datensicherung', [zeile('xl:', 'download', 'Excel-Sicherung machen', 'Alle Daten als Excel, z. B. in den OneDrive-Ordner')]);
    // Laufende Baustellen
    block('Laufende Baustellen', idx.filter((x) => Projekt.norm(x.status) === '').map((x) => zeile('p:' + x.id, 'home', name(x), x.fort ? `${x.fort.fertig} von ${x.fort.n} Schritten${x.fort.naechster ? ' · als Nächstes: ' + x.fort.naechster : ''}` : 'Noch keine Arbeitsschritte')));

    // Zahl am App-Symbol: was heute zu tun ist (ohne morgen und ohne laufende Baustellen)
    window.Push?.badge(termine.filter((t) => t.datum === h && t.typ === 'termin').length + T.heute.length + pf.anzahl + nachf.length + geld.length + bau.length + fdok.length + nachw.length);
    main().innerHTML = `<div class="heute-zu"><button type="button" class="icon-btn" id="hZu" aria-label="Heute schließen">${icon('x')}</button></div>${seg}` + (bloecke.join('') || `<div class="empty-state">${icon('check')}<b>Heute ist nichts offen</b><span>Termine, Nachfassen, Rechnungen und Baustellen erscheinen hier, sobald etwas ansteht.</span></div>`);
    $('#hZu').onclick = () => switchTab(window.__vorHeute || 'kunden'); // X: zurück zum Reiter davor (beim Start: Kunden)
    $$('[data-hz]').forEach((b) => (b.onclick = () => oeffnen(b.dataset.hz)));
    $$('[data-hab]').forEach((b) => (b.onclick = () => { ab = b.dataset.hab; view(); }));
    Todos.binden(main(), () => { if (state.tab === 'heute') view(); });
    pf.binden(main(), () => { if (state.tab === 'heute') view(); });
    window.Baustellen?.heuteBinden(main());
    $$('[data-nfg]').forEach((b) => (b.onclick = () => Projekt.nachgefasst(b.dataset.nfg, () => { if (state.tab === 'heute') view(); })));
    if ($('#hRoute')) $('#hRoute').onclick = () => route(stopps.map((t) => String(t.ort).split(/\s*\n\s*/).join(', ').trim()));
  }

  /** Öffnet die Navigation: Google Maps mit allen Stopps (Start = eigener Standort) oder Apple Karten zum nächsten Termin. */
  function route(orte) {
    const e = encodeURIComponent;
    const url = vorgabe('routeKarte') === 'apple' || orte.length === 1
      ? routeLink(orte[0])
      : `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${e(orte[orte.length - 1])}${orte.length > 1 ? '&waypoints=' + e(orte.slice(0, -1).join('|')) : ''}`;
    window.open(url, '_blank');
  }

  async function oeffnen(z) {
    const [art, id] = [z.slice(0, z.indexOf(':')), z.slice(z.indexOf(':') + 1)];
    if (art === 'p') { switchTab('projekt', { wohnung: null }); return Projekt.oeffnen(id); }
    if (art === 'kal') { Kalender.view(); return; }
    if (art === 'u') return switchTab('unterlagen');
    if (art === 'pt') return Partner.oeffnen(id);
    if (art === 'xl') { await Backup.excel(); return view(); }
    if (art === 'r') { switchTab('rechnungen'); await Rechnung.laden(); return Rechnung.detail(Rechnung.liste().find((r) => r.id === id), () => switchTab('rechnungen')); }
    if (art === 'b') { switchTab('rechnungen'); await Finanzen.laden(); return Finanzen.erfassen(Finanzen.liste().find((b) => b.id === id), () => switchTab('rechnungen')); }
  }

  return { view };
})();
