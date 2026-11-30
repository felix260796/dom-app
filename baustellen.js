'use strict';
/* DOM – Baustellen auf einen Blick (v154, Runde 19 A8/A9/B12).
 * Seite „Baustellen“ (Menü und Seitenleiste, state.tab = 'baustellen'): laufende Baustellen und eingeplante mit Baustart in den nächsten
 *   Vorgabe baustellenVorlaufTage Tagen. Je Baustelle: wer heute und morgen da ist (Bauzeitenplan, Sub zum Baustart, Termine des Projekts),
 *   Fortschritt (Fortschritt.kurz), Dringlichkeit (Sub-Bestätigung, Unterschrift, Vergabe, Sub ohne Antwort, Lieferung überfällig, offene Mängel aus Maengel.offen).
 *   iPhone/iPad Karten, PC Tabelle (Tabelle.liste). „Auf der Karte“ nutzt die vorhandene Karte (Karte.baustellen).
 * Heute: Karte „Baustart …“ am Baustart-Tag (baustartKarte) und „Heute auf den Baustellen“ (heuteKarte).
 * Baut auf app.js, core.js, projekt.js, kunden.js, partner.js, kalender.js, fortschritt.js, vorbereiten.js auf. */
window.Baustellen = (() => {
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const plus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
  const tag = (s) => (s ? new Date(s + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' }) : '');
  const tageBis = (s) => Math.round((new Date(s + 'T12:00') - new Date(plus(0) + 'T12:00')) / 864e5);
  const werktag = (s) => new Date(s + 'T12:00').getDay() % 6 !== 0;
  const wochenEnde = () => { const d = new Date(); d.setDate(d.getDate() + ((7 - d.getDay()) % 7)); return iso(d); };
  const kundeVon = (w) => Kunden.byId(w.kundeId);
  const objektVon = (w) => { const k = kundeVon(w); return k && w.objektId ? Kunden.objekt(k, w.objektId) : null; };
  const kurzName = (w) => { const k = kundeVon(w); return k ? (k.art === 'firma' || k.art === 'weg' ? Kunden.name(k) : String(k.name || '').trim() || Kunden.name(k)) : w.customer || ''; };
  const titel = (w) => [w.titel || 'Projekt', Kunden.name(kundeVon(w)) || w.customer].filter(Boolean).join(' · ');
  const ort = (w) => Kunden.einzeilig(objektVon(w)?.adresse || w.address || '');

  /** Welche Baustellen? Läuft, oder eingeplant mit Baustart bis Vorgabe baustellenVorlaufTage. → [{ x (Index), w }] */
  async function laden() {
    const idx = await projectIndex(), bis = plus(+vorgabe('baustellenVorlaufTage') || 14);
    const l = idx.filter((x) => { const st = Projekt.norm(x.status); return st === '' || (st === 'geplant' && x.baustart && x.baustart <= bis); });
    const ws = await Promise.all(l.map((x) => kvGet('wohnung:' + x.id)));
    return l.map((x, i) => ({ x, w: ws[i] })).filter((e) => e.w)
      .sort((a, b) => (Projekt.norm(a.x.status) === '' ? '0' : a.x.baustart || '9').localeCompare(Projekt.norm(b.x.status) === '' ? '0' : b.x.baustart || '9'));
  }
  /** Wer ist an einem Tag da? Subs aus dem Bauzeitenplan (Werktage), Sub zum Baustart ohne Plan, Termine des Projekts. → [{ name, art, tel }] */
  function daAm(w, t, termine) {
    const out = [], P = window.Partner;
    for (const z of Array.isArray(w.bauplan) ? w.bauplan : []) {
      if (!z.von || z.von > t || (z.bis || z.von) < t || !werktag(t)) continue;
      const p = z.partnerId ? P?.byId(z.partnerId) : null;
      if (p) out.push({ name: Partner.titel(p) || 'Subunternehmer', art: 'sub', tel: p.telefon || '', was: z.text || '' });
      else if (String(z.text || '').trim()) out.push({ name: String(z.text).trim(), art: 'eigen' });
    }
    for (const e of window.Vorbereiten?.einsaetze(w) || []) if (e.eid === 'start' && e.von === t) { const p = P?.byId(e.partnerId); if (p && !out.some((o) => o.name === Partner.titel(p))) out.push({ name: Partner.titel(p) || 'Subunternehmer', art: 'sub', tel: p.telefon || '', was: 'Baustart' }); }
    for (const x of (termine || []).filter((x) => x.projektId === w.id && x.datum === t && !String(x.id || '').startsWith('bau-'))) out.push({ name: `${x.titel || 'Termin'}${x.von && !x.ganztag ? ', ' + x.von + ' Uhr' : ''}`, art: 'termin' });
    return out;
  }
  const daText = (l) => l.map((o) => o.name + (o.was && o.art === 'sub' && o.was !== 'Baustart' ? ` (${o.was})` : '')).join(', ');
  /** Gründe für gelb/rot: [{ text, rot }] */
  function dringend(x, w) {
    const out = [], h = plus(0);
    const sg = Projekt.subGelb(x); if (sg) out.push({ text: sg === 1 ? 'Sub-Bestätigung fehlt' : `${sg} Sub-Bestätigungen fehlen` });
    if (x.ua) out.push({ text: 'Unterschrift fehlt' });
    if (+x.vgOffen) out.push({ text: +x.vgOffen === 1 ? '1 Gewerk nicht vergeben' : `${x.vgOffen} Gewerke nicht vergeben` });
    const eo = window.Vorbereiten?.erinOffen(w) || []; if (eo.length) out.push({ text: eo.length === 1 ? 'Sub hat nicht geantwortet' : `${eo.length} Subs ohne Antwort` });
    const lu = (w.bestellungen || []).filter((b) => b.status !== 'geliefert' && b.liefertermin && b.liefertermin < h).length; if (lu) out.push({ text: lu === 1 ? 'Lieferung überfällig' : `${lu} Lieferungen überfällig`, rot: true });
    const m = (window.Maengel ? Maengel.offen(w) : (w.abnahme?.maengel || []).filter((y) => !y.erledigt)).length; if (m) out.push({ text: m === 1 ? '1 Mangel offen' : `${m} Mängel offen`, rot: true });
    return out;
  }
  const fortVon = (w) => window.Fortschritt?.kurz(w) || null;
  const standText = (x) => (Projekt.norm(x.status) === '' ? '' : (() => { const t = tageBis(x.baustart); return t <= 0 ? 'Baustart heute' : t === 1 ? 'Baustart morgen' : `Baustart ${tag(x.baustart)}`; })());
  const chips = (d) => d.map((g) => `<span class="pc-gelb${g.rot ? ' rot' : ''}">${esc(g.text)}</span>`).join(' ');

  async function view() {
    header('Baustellen', 'Laufend und bald startend');
    const l = await laden();
    if (state.tab !== 'baustellen') return;
    const h = plus(0), m = plus(1);
    const termine = window.Kalender?.eintraege(h, m, { filter: false }) || [];
    const daten = l.map(({ x, w }) => ({ x, w, heute: daAm(w, h, termine), morgen: daAm(w, m, termine), f: fortVon(w), d: dringend(x, w) }));
    const pc = window.Tabelle?.istBuero();
    main().innerHTML = `<div class="bsl-kopf"><span class="muted">${l.length ? `${daten.filter((e) => Projekt.norm(e.x.status) === '').length} laufend · ${daten.filter((e) => Projekt.norm(e.x.status) === 'geplant').length} starten bald` : ''}</span>
        <span class="bsl-kn">${l.length && window.Rundgang ? `<button type="button" class="btn small" id="bslAuf">${icon('mic')} Baustelle aufnehmen</button>` : ''}<button type="button" class="btn secondary small" id="bslKarte">${icon('map')} Auf der Karte</button></span></div>
      ${!l.length ? `<div class="empty-state">${icon('home')}<b>Gerade keine Baustelle</b><span>Hier stehen laufende Baustellen und alle, deren Baustart in den nächsten ${esc(String(+vorgabe('baustellenVorlaufTage') || 14))} Tagen ist.</span></div>`
        : pc ? '<div id="bslTab"></div>'
        : `<div class="plist bsl-l">${daten.map(({ x, w, heute, morgen, f, d }) => `<button class="pcard bsl-k${d.length ? ' gelb' : ''}" data-bsl="${esc(w.id)}">
            <span class="pc-t"><b>${esc(titel(w))}</b>
              <span class="pills">${Projekt.pill(x.status)}<span class="muted">${esc(standText(x))}</span></span>
              ${ort(w) ? `<span class="muted pc-wo">${icon('map')}${esc(ort(w))}</span>` : ''}
              <span class="bsl-da"><b>Heute:</b> ${esc(daText(heute) || 'niemand eingetragen')}</span>
              <span class="bsl-da"><b>Morgen:</b> ${esc(daText(morgen) || 'niemand eingetragen')}</span>
              ${f ? `<span class="bf-mini">${Fortschritt.balken(f)}</span>` : ''}
              ${d.length ? `<span class="bsl-dr">${chips(d)}</span>` : ''}</span>${icon('chevron', 'pc-chev')}</button>`).join('')}</div>`}`;
    $('#bslKarte').onclick = () => window.Karte?.baustellen();
    if ($('#bslAuf')) $('#bslAuf').onclick = () => Rundgang.waehlen(l); // v157
    $$('[data-bsl]').forEach((b) => (b.onclick = () => oeffnen(b.dataset.bsl)));
    if ($('#bslTab')) window.Tabelle.liste($('#bslTab'), { id: 'baustellen', oeffnen,
      spalten: [{ k: 'titel', t: 'Baustelle' }, { k: 'ort', t: 'Ort' }, { k: 'st', t: 'Stand', b: 150 }, { k: 'heute', t: 'Heute da' }, { k: 'morgen', t: 'Morgen da' }, { k: 'fort', t: 'Fortschritt', b: 140 }, { k: 'dr', t: 'Dringend', b: 220 }],
      zeilen: daten.map(({ x, w, heute, morgen, f, d }) => ({ id: w.id, klasse: d.length ? 'gelb' : '', werte: {
        titel: { text: titel(w), html: `<b>${esc(w.titel || 'Projekt')}</b><br><small class="muted">${esc(Kunden.name(kundeVon(w)) || w.customer || '')}</small>` }, ort: ort(w),
        st: { text: standText(x), sort: Projekt.norm(x.status) === '' ? '0' : x.baustart || '', html: `${Projekt.pill(x.status)} <small class="muted">${esc(standText(x))}</small>` },
        heute: daText(heute), morgen: daText(morgen),
        fort: { text: '', sort: f?.n ? f.fertig / f.n : -1, html: f ? `<span class="bf-mini">${Fortschritt.balken(f)}</span>` : '' },
        dr: { text: d.map((g) => g.text).join(', '), sort: -d.length, html: chips(d) } } })) });
  }
  const oeffnen = (id) => { switchTab('projekt', { wohnung: null }); return Projekt.oeffnen(id); };

  // ---------- Heute ----------
  /** Karte „Baustart <Kunde>“ für jedes Projekt mit Baustart heute (A9). → HTML */
  function baustartKarten(ws, termine) {
    const h = plus(0), we = wochenEnde() < plus(1) ? plus(1) : wochenEnde();
    return ws.filter((w) => w.baustart === h && ['', 'geplant'].includes(Projekt.norm(w.status))).map((w) => {
      const o = objektVon(w) || {}, k = kundeVon(w);
      const vorOrt = (o.kontakte || []).filter((c) => c.name || c.telefon);
      const anspr = vorOrt.length ? vorOrt : k ? [{ name: Kunden.name(k), telefon: k.telefon || '' }] : [];
      const subs = [];
      for (let d = new Date(h + 'T12:00'); iso(d) <= we; d.setDate(d.getDate() + 1)) for (const a of daAm(w, iso(d), termine)) if (a.art !== 'termin' && !subs.some((s) => s.name === a.name)) subs.push({ ...a, tag: iso(d) });
      const best = w.bestellungen || [];
      const mat = !best.length ? 'Noch nichts bestellt' : best.map((b) => `${String(b.was || 'Bestellung').split('\n')[0]}: ${b.status === 'geliefert' ? 'geliefert' : b.liefertermin ? `noch nicht geliefert (Liefertermin ${tag(b.liefertermin)})` : 'noch nicht geliefert'}`).join(' · ');
      const matOk = best.length && best.every((b) => b.status === 'geliefert');
      const zeile = (l, v) => (String(v || '').trim() ? `<div class="bst-z"><span>${esc(l)}</span><b>${esc(v)}</b></div>` : '');
      return `<div class="card bst-karte" data-bst="${esc(w.id)}">
        <div class="bst-h"><small>Heute</small><b>Baustart ${esc(kurzName(w))}</b><span class="muted">${esc([w.titel, ort(w)].filter(Boolean).join(' · '))}</span></div>
        ${anspr.map((c) => `<div class="bst-z"><span>Vor Ort</span><b>${esc([c.name, c.rolle].filter(Boolean).join(', ') || 'Ansprechpartner')}</b>${c.telefon ? `<a class="btn secondary small" href="${esc(telLink(c.telefon))}">${icon('phone')} Anrufen</a>` : ''}</div>`).join('')}
        ${zeile('Klingel', o.klingel)}${zeile('Schlüssel', o.schluessel)}${zeile('Parken', o.parken)}${zeile('Etage', [o.etage, o.aufzug ? 'Aufzug: ' + o.aufzug : ''].filter(Boolean).join(', '))}${zeile('Hinweise', w.hinweise)}
        <div class="bst-z"><span>Subunternehmer</span><b>${esc(subs.map((s) => `${s.name} ${s.tag === h ? 'heute' : tag(s.tag)}`).join(', ') || 'diese Woche keiner eingetragen')}</b></div>
        <div class="bst-z${matOk ? '' : ' warn'}"><span>Material</span><b>${esc(mat)}</b></div>
        ${window.Rundgang ? `<button type="button" class="btn block" data-bstrg="${esc(w.id)}">${icon('mic')} Baustelle aufnehmen</button>` : ''}
        <button type="button" class="btn ${window.Rundgang ? 'secondary ' : ''}block" data-bstauf="${esc(w.id)}" style="margin-top:8px">${icon('home')} Zum Projekt</button></div>`;
    }).join('');
  }
  /** Kleine Karte „Heute auf den Baustellen“ (B12): wer ist wo. Tippen öffnet die Seite Baustellen. → HTML */
  async function heuteKarte(termine) {
    const l = (await laden()).filter(({ x }) => Projekt.norm(x.status) === '' || x.baustart <= plus(0));
    if (!l.length) return '';
    const h = plus(0);
    const zeilen = l.map(({ w }) => ({ w, da: daAm(w, h, termine) })).filter((e) => e.da.length);
    return `<button type="button" class="card hbs-karte" data-hbs><span class="hbs-h"><b>Heute auf den Baustellen</b>${icon('chevron', 'pc-chev')}</span>
      ${zeilen.length ? zeilen.map(({ w, da }) => `<span class="hbs-z"><b>${esc(w.titel || 'Projekt')} ${esc(kurzName(w))}</b><span>${esc(daText(da))}</span></span>`).join('')
        : `<span class="hbs-z muted">${l.length === 1 ? 'Eine Baustelle' : l.length + ' Baustellen'}, heute ist niemand eingetragen</span>`}</button>`;
  }
  function heuteBinden(el) {
    $$('[data-hbs]', el).forEach((b) => (b.onclick = () => switchTab('baustellen')));
    $$('[data-bstauf]', el).forEach((b) => (b.onclick = () => oeffnen(b.dataset.bstauf)));
    $$('[data-bstrg]', el).forEach((b) => (b.onclick = () => Rundgang.view(b.dataset.bstrg, { art: 'baustelle', zurueck: () => switchTab('heute') })));
  }

  return { view, laden, daAm, dringend, baustartKarten, heuteKarte, heuteBinden };
})();
