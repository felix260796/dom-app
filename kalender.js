'use strict';
/* DOM – Kalender: Termine mit Kunden (Objekt, Ort), Baustelle, Büro, Privat, dazu automatisch die Geburtstage
 * von Kunden und Subunternehmern. Arten lassen sich ein- und ausblenden (merkt sich das Gerät).
 * Speicher: 'termin:<id>' { id, kind:'termin', datum:'JJJJ-MM-TT', von:'HH:MM', bis:'HH:MM', ganztag,
 *   titel, art, wer:[personId], kundeId, objektId, projektId, partnerId, ort, notiz, created, updated }
 * Personen (Felix, Deniel …) stehen in den Einstellungen unter „Team“ (state.settings.team); oben im Kalender
 * lässt sich einer oder alle anzeigen. Termine ohne Person gelten für alle.
 * Immer erreichbar über das Menü (DOM-Logo oben), dazu die Kachel im Reiter Kunden
 * und „Termine“ in Kundenkarte, Objekt und Projekt. */
window.Kalender = (() => {
  const ARTEN = [
    ['kunde', 'Kundentermine', '#1e3550'],
    ['baustelle', 'Baustelle', '#b8862f'],
    ['begehung', 'Baubegehung', '#8a5a2b'], // v157: Rundgang mit Merkliste und Aufnahme (rundgang.js), braucht ein Projekt
    ['buero', 'Büro / Intern', '#5b7a99'],
    ['privat', 'Privat', '#237a4b'],
    ['gebK', 'Kundengeburtstage', '#c0567a'],
    ['gebP', 'Geburtstage Partner', '#8a5cc2'],
    ['pflegeAnruf', 'Anrufen', '#2f7d8c'],
    ['pflegeTreffen', 'Treffen vereinbaren', '#3f9d8a'],
  ];
  // Namen von Anrufen und Treffen aus den Vorgaben (pflegeNameAnruf, pflegeNameTreffen)
  const artName = (a) => (a[0] === 'pflegeAnruf' ? window.Pflege?.ARTEN.anruf.titel : a[0] === 'pflegeTreffen' ? window.Pflege?.ARTEN.essen.titel : '') || a[1];
  const art = (id) => ARTEN.find((a) => a[0] === id) || ARTEN[0];
  const WT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const ausIso = (s) => { const [j, m, t] = s.split('-').map(Number); return new Date(j, m - 1, t); };
  const heute = () => iso(new Date());
  const tagLang = (s) => ausIso(s).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
  /** Kalenderwoche nach ISO 8601 (Woche mit dem ersten Donnerstag ist KW 1). */
  const kw = (d) => { const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const wt = x.getUTCDay() || 7; x.setUTCDate(x.getUTCDate() + 4 - wt); return Math.ceil(((x - Date.UTC(x.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7); };
  const tagKurz = (s) => ausIso(s).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });

  // ---------- Daten ----------
  const alle = new Map();
  async function laden() {
    const d = await db();
    // Schreibweise im Team korrigiert (6.11.2026): Deniel Kovacic
    if (Array.isArray(state.settings.team) && state.settings.team.some((p) => p.name === 'Daniel Kovacic')) {
      state.settings.team.forEach((p) => { if (p.name === 'Daniel Kovacic') p.name = 'Deniel Kovacic'; });
      try { await saveSettings(); } catch {}
    }
    const list = await new Promise((res, rej) => {
      const q = d.transaction('kv').objectStore('kv').getAll(IDBKeyRange.bound('termin:', 'termin:￿'));
      q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
    });
    alle.clear();
    for (const t of list) if (t?.id) alle.set(t.id, t);
    try { projIdx = await projectIndex(); } catch {}
  }
  let projIdx = [];
  let aus;
  const ausgeblendet = () => {
    if (!aus) { try { aus = new Set(JSON.parse(localStorage.getItem('dom.kal.aus') || '[]')); } catch { aus = new Set(); } }
    return aus;
  };
  const merken = () => { try { localStorage.setItem('dom.kal.aus', JSON.stringify([...aus])); } catch {} };
  // Personen
  const STANDARD_TEAM = [{ id: 'felix', name: 'Felix Brenzinger', email: '' }, { id: 'daniel', name: 'Deniel Kovacic', email: '' }];
  const team = () => (Array.isArray(state.settings.team) && state.settings.team.length ? state.settings.team : STANDARD_TEAM);
  const vorname = (p) => String(p?.name || '').trim().split(/\s+/)[0] || 'Ohne Namen';
  let werFilter;
  const wer = () => { if (werFilter === undefined) { try { werFilter = localStorage.getItem('dom.kal.wer') || ''; } catch { werFilter = ''; } } return team().some((p) => p.id === werFilter) ? werFilter : ''; };
  const werSetzen = (v) => { werFilter = v; try { localStorage.setItem('dom.kal.wer', v); } catch {} };
  const werText = (t) => (Array.isArray(t.wer) && t.wer.length && t.wer.length < team().length ? t.wer.map((id) => vorname(team().find((p) => p.id === id))).join(' und ') : '');

  /** Alle Einträge zwischen von und bis (ISO, einschließlich), sortiert; Geburtstage jährlich. */
  function eintraege(von, bis, { filter = true } = {}) {
    const out = [];
    const w = filter ? wer() : '';
    for (const t of alle.values()) if (t.datum >= von && t.datum <= bis && (!w || !t.wer?.length || t.wer.includes(w))) out.push({ ...t, typ: 'termin' });
    const geb = [];
    for (const k of Kunden.liste()) if (k.geburtstag) geb.push({ art: 'gebK', datum: k.geburtstag, wer: Kunden.name(k) || 'Kunde', gebArt: k.gebArt, titel: `Geburtstag ${Kunden.name(k) || 'Kunde'}`, kundeId: k.id });
    // Personen beim Kunden (Partner, Kinder, Ansprechpartner) mit eigenem Geburtstag
    for (const k of Kunden.liste()) for (const p of k.personen || []) if (p.geburtstag) { const n = Kunden.personName(p) || p.vorname || 'Person'; geb.push({ art: 'gebK', datum: p.geburtstag, wer: n, gebArt: p.gebArt, titel: `Geburtstag ${n}`, sub: [p.rolle, Kunden.name(k)].filter(Boolean).join(' · '), kundeId: k.id }); }
    for (const g of window.Partner?.geburtstage() || []) geb.push({ art: 'gebP', ...g });
    // Geburtstage: am Tag gratulieren; „Mit Geschenk“ zusätzlich Erinnerungen vorher (Tage in den Einstellungen)
    const j0 = +von.slice(0, 4), j1 = +bis.slice(0, 4) + 1;
    const vorher = [[+vorgabe('gebGeschenkTage'), 'Geschenk besorgen für {wer}'], [+vorgabe('gebPruefTage'), 'Geschenk für {wer} wirklich besorgt?']].filter(([n]) => n > 0);
    for (const g of geb) {
      const geschenk = Kontakt.gebArt(g.gebArt) === 'geschenk';
      for (let j = j0; j <= j1; j++) {
        let d = `${j}${g.datum.slice(4)}`;
        if (d.endsWith('-02-29') && new Date(j, 1, 29).getMonth() !== 1) d = `${j}-02-28`;
        const a = j - +g.datum.slice(0, 4);
        const basis = `${g.art}-${g.kundeId || g.partnerId}-${g.titel}-${j}`;
        if (d >= von && d <= bis) out.push({ ...g, typ: 'geb', id: basis, datum: d, ganztag: true, titel: `${g.titel}: gratulieren`, sub: [g.sub, a > 0 && a < 130 ? `wird ${a}` : '', geschenk ? 'Geschenk mitnehmen' : ''].filter(Boolean).join(' · ') });
        if (geschenk) for (const [n, was] of vorher) {
          const r = new Date(ausIso(d)); r.setDate(r.getDate() - n);
          const rs = iso(r);
          if (rs >= von && rs <= bis) out.push({ ...g, typ: 'geb', id: `${basis}-v${n}`, datum: rs, ganztag: true, titel: was.replace('{wer}', g.wer), sub: [`Geburtstag am ${tagKurz(d)}`, g.sub].filter(Boolean).join(' · ') });
        }
      }
    }
    // Nachfassen: verschickte Angebote erscheinen am Tag, an dem nachgefasst werden soll (Tage: Abläufe & Listen)
    if (vorgabe('nachfassenKalender') !== 'nein') {
      for (const x of projIdx) {
        if (window.Projekt?.norm(x.status) !== 'angebot' || !x.versendetAm) continue;
        // Nur beim Verfasser (v142; Gerät für beide oder Verfasser unbekannt: zeigen). Tag: nach „Nachgefasst“ der eingetragene, sonst Frist nach Größe (v141)
        if (window.Projekt?.nachfassFuerMich && !Projekt.nachfassFuerMich(x)) continue;
        let ds = window.Projekt?.nachfassFaellig?.(x);
        if (!ds) { const d = new Date(ausIso(x.versendetAm)); d.setDate(d.getDate() + (+vorgabe('nachfassenTage') || 7)); ds = iso(d); }
        if (ds < heute()) ds = heute(); // überfällig: bleibt auf heute stehen, bis Zusage oder Absage
        if (ds < von || ds > bis) continue;
        if (w && !team().some((p) => p.id === w)) continue;
        out.push({ typ: 'nachf', art: 'kunde', id: 'nf-' + x.id, projektId: x.id, kundeId: x.kundeId, datum: ds, ganztag: true,
          titel: `Nachfassen: ${Kunden.name(Kunden.byId(x.kundeId)) || x.customer || 'Angebot'}`, sub: `Angebot ${x.nr || ''} seit ${tagKurz(x.versendetAm)} beim Kunden` });
      }
    }
    // Kontakt halten: Anrufe und Treffen nach Rhythmus, mit Tagesgrenze vorausgerechnet (pflege.js)
    if (window.Pflege) out.push(...Pflege.eintraege(von, bis, w));
    // Bauzeitenplan (v149): Einsätze je Werktag, aus projectIndex vorausgerechnet
    if (window.Projekt?.bpKalender) out.push(...Projekt.bpKalender(projIdx, von, bis));
    const h = ausgeblendet();
    return out.filter((e) => !filter || !h.has(e.art)).sort((a, b) => a.datum.localeCompare(b.datum) || (a.ganztag ? -1 : b.ganztag ? 1 : (a.von || '').localeCompare(b.von || '')));
  }
  const zuKunde = (e) => {
    const k = Kunden.byId(e.kundeId), o = k && Kunden.objekt(k, e.objektId);
    return [k && Kunden.name(k), o && Kunden.objLabel(o)].filter(Boolean).join(' · ');
  };
  const zeile = (e) => `<button class="tz" data-e="${esc(e.id)}" style="--c:${art(e.art)[2]}">
      <span class="tz-z">${e.ganztag ? (e.typ === 'geb' ? icon('cake') : e.typ === 'nachf' ? icon('phone') : e.typ === 'pflege' ? icon(e.pflegeArt === 'essen' ? 'users' : 'phone') : 'ganztags') : `${esc(e.von || '')}${e.bis ? `<small>${esc(e.bis)}</small>` : ''}`}</span>
      <span class="tz-t"><b>${esc(e.titel || art(e.art)[1])}</b><span>${esc(e.typ === 'geb' || e.typ === 'nachf' || e.typ === 'pflege' || e.typ === 'bauplan' ? e.sub || '' : [werText(e), zuKunde(e), e.ort].filter(Boolean).join(' · ') || art(e.art)[1])}</span></span>
      ${e.typ === 'pflege' ? `<span class="tz-tel" data-ktel role="button" aria-label="Anrufen">${icon('phone')}</span>` : icon('chevron', 'pc-chev')}</button>`;
  /** Klick auf einen Eintrag: Termin bearbeiten bzw. Kunde/Subunternehmer öffnen. */
  function bindZeilen(el, list, zurueck) {
    $$('[data-e]', el).forEach((b) => (b.onclick = (ev) => {
      const e = list.find((x) => x.id === b.dataset.e); if (!e) return;
      if (e.typ === 'pflege' && ev?.target?.closest?.('[data-ktel]')) return Pflege.anrufenEintrag(e, () => (zurueck ? zurueck() : view())); // kleines Telefon: direkt anrufen
      if (e.typ === 'termin') return bearbeiten(alle.get(e.id), zurueck);
      if (e.typ === 'bauplan') { state.kalender = false; return Projekt.oeffnen(e.projektId); }
      if (e.typ === 'nachf') { state.kalender = false; return kvGet('wohnung:' + e.projektId).then((w) => { if (w) { w.mappe ??= {}; switchTab('angebote', { wohnung: w }); } }); }
      if (e.typ === 'pflege' && e.datum === heute()) { const c = window.Pflege?.heuteListe(e.pflegeArt).find((y) => y.x.id === (e.kundeId || e.partnerId)); if (c) return Pflege.nachfrage(c, () => (zurueck ? zurueck() : view()), `${Pflege.ARTEN[c.art].titel}: ${c.name}`); }
      if (e.kundeId) return Kunden.oeffnen(e.kundeId);
      if (e.partnerId) window.Partner?.oeffnen(e.partnerId);
    }));
  }

  // ---------- Kachel (Reiter Kunden) ----------
  async function kachel(el) {
    if (!el) return;
    await laden();
    const h = heute(), bis = iso(new Date(Date.now() + 7 * 864e5));
    const list = eintraege(h, bis);
    const heuteN = list.filter((e) => e.datum === h).length;
    el.innerHTML = `<button class="doc kal-k" id="kalOpen"><span class="d-ico navy">${icon('calendar')}</span>
      <span class="d-t"><b>Kalender</b><span>${heuteN ? `Heute ${heuteN} ${heuteN === 1 ? 'Eintrag' : 'Einträge'}` : 'Heute nichts eingetragen'}${list.length > heuteN ? ` · diese Woche noch ${list.length - heuteN}` : ''}</span>
      ${list.slice(0, 3).map((e) => `<span class="kal-l" style="--c:${art(e.art)[2]}"><i></i>${esc(e.datum === h ? 'Heute' : tagKurz(e.datum))}${e.von && !e.ganztag ? ' ' + esc(e.von) : ''} · ${esc(e.titel)}</span>`).join('')}</span>
      ${icon('chevron', 'pc-chev')}</button>`;
    $('#kalOpen').onclick = () => { view(); window.scrollTo(0, 0); };
  }

  // ---------- Abschnitt „Termine“ in Kundenkarte und Objekt ----------
  async function abschnitt(el, { kundeId, objektId = '', projektId = '', zurueck: zu = null }) {
    if (!el) return;
    await laden();
    const list = [...alle.values()].filter((t) => t.kundeId === kundeId && (!objektId || t.objektId === objektId) && (!projektId || t.projektId === projektId) && t.datum >= heute())
      .sort((a, b) => a.datum.localeCompare(b.datum) || (a.von || '').localeCompare(b.von || '')).map((t) => ({ ...t, typ: 'termin' }));
    if (!el.isConnected) return;
    const zurueck = () => { (zu || Kunden.start)(); window.scrollTo(0, 0); };
    el.innerHTML = `<div class="sec-h"><h2>Termine</h2>${list.length ? `<span class="count">${list.length}</span>` : ''}</div>
      ${list.length ? `<div class="tlist">${list.slice(0, 6).map((e) => zeile({ ...e, titel: `${tagKurz(e.datum)} · ${e.titel || art(e.art)[1]}` })).join('')}</div>` : ''}
      <button class="add-room" data-tneu style="margin-top:${list.length ? 10 : 0}px">${icon('calendar')} Termin anlegen</button>`;
    bindZeilen(el, list, zurueck);
    $('[data-tneu]', el).onclick = () => bearbeiten({ art: projektId ? 'baustelle' : 'kunde', kundeId, objektId, projektId, datum: heute() }, zurueck);
  }

  // ---------- Monatsansicht ----------
  // Der Kalender legt sich über den aktuellen Reiter; „Zurück“ führt genau dorthin, wo man war.
  let monat = null, tag = null, vorher = null;
  async function view() {
    if (!state.kalender) vorher = { tab: state.tab, s: { project: state.project, wohnung: state.wohnung, kunde: state.kunde, objekt: state.objekt, partner: state.partner } };
    state.kalender = true;
    await laden();
    if (!state.kalender) return;
    const h = heute();
    monat ??= new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    tag ??= h;
    const zurueck = () => { state.kalender = false; const v = vorher || { tab: state.tab, s: {} }; vorher = null; switchTab(v.tab, v.s); };
    header('Kalender', monat.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' }), { label: 'Zurück', fn: zurueck });
    const start = new Date(monat); start.setDate(1 - ((monat.getDay() + 6) % 7));
    const tage = Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
    const sichtbar = tage[35].getMonth() === monat.getMonth() ? tage : tage.slice(0, 35);
    const list = eintraege(iso(sichtbar[0]), iso(sichtbar[sichtbar.length - 1]));
    const amTag = (s) => list.filter((e) => e.datum === s);
    const naechste = eintraege(h, iso(new Date(Date.now() + 60 * 864e5))).filter((e) => e.datum !== tag).slice(0, 8);
    const h2 = ausgeblendet();
    const tw = team(), w = wer();
    const mitKw = vorgabe('kalKW') !== 'nein';
    const pc = !!window.Tabelle?.istBuero();
    const zelle = (e) => pc ? `<i class="kal-pc">${e.slice(0, 4).map((x) => `<em style="--c:${art(x.art)[2]}">${esc(`${x.von && !x.ganztag ? x.von + ' ' : ''}${x.titel || artName(art(x.art))}`)}</em>`).join('')}${e.length > 4 ? `<small>+${e.length - 4} weitere</small>` : ''}</i>` : `<i>${[...new Set(e.map((x) => x.art))].slice(0, 3).map((a) => `<em style="--c:${art(a)[2]}"></em>`).join('')}</i>`;
    main().innerHTML = `
      <div class="seg2 full kal-wer">${[{ id: '', name: tw.length === 2 ? 'Beide' : 'Alle' }, ...tw].map((p) => `<button data-wer="${p.id}" class="${w === p.id ? 'on' : ''}">${esc(p.id ? p.name : p.name)}</button>`).join('')}</div>
      <div class="card kal">
        <div class="kal-nav"><button class="icon-btn" id="kPrev" aria-label="Voriger Monat">${icon('back')}</button>
          <b>${esc(monat.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' }))}</b>
          <button class="btn secondary small" id="kHeute">Heute</button>
          <button class="icon-btn" id="kNext" aria-label="Nächster Monat">${icon('chevron')}</button></div>
        <div class="kal-g ${mitKw ? 'kw' : ''} ${pc ? 'pc' : ''}">${mitKw ? '<span class="kal-wt kal-kw">KW</span>' : ''}${WT.map((w) => `<span class="kal-wt">${w}</span>`).join('')}
          ${sichtbar.map((d, i) => { const s = iso(d), e = amTag(s); return `${mitKw && i % 7 === 0 ? `<span class="kal-kw">${kw(d)}</span>` : ''}<button class="kal-d ${d.getMonth() !== monat.getMonth() ? 'aus' : ''} ${s === h ? 'heute' : ''} ${s === tag ? 'sel' : ''}" data-d="${s}">
            <span>${d.getDate()}</span>${zelle(e)}</button>`; }).join('')}
        </div>
        <div class="kal-f">${ARTEN.map((a) => { const [id, , c] = a; return `<button class="${h2.has(id) ? '' : 'on'}" data-art="${id}" style="--c:${c}" aria-pressed="${!h2.has(id)}"><i></i>${esc(artName(a))}</button>`; }).join('')}</div>
      </div>
      <div class="kal-tag-h"><h2>${esc(tag === h ? 'Heute' : tagLang(tag))}${mitKw ? ` <small class="muted">KW ${kw(ausIso(tag))}</small>` : ''}</h2><button class="kal-neu" id="kNeu">${icon('plus')} Termin</button></div>
      <div class="tlist" id="kTag">${eintraege(tag, tag).map(zeile).join('') || '<p class="hint" style="margin:0">Nichts eingetragen.</p>'}</div>
      ${naechste.length ? `<div class="sec-h"><h2>Demnächst</h2></div><div class="tlist" id="kNaechste">${naechste.map((e) => zeile({ ...e, titel: `${tagKurz(e.datum)} · ${e.titel}` })).join('')}</div>` : ''}`;
    const neu = () => { view(); };
    bindZeilen($('#kTag'), eintraege(tag, tag), neu);
    if ($('#kNaechste')) bindZeilen($('#kNaechste'), naechste, neu);
    $('#kPrev').onclick = () => { monat = new Date(monat.getFullYear(), monat.getMonth() - 1, 1); view(); };
    $('#kNext').onclick = () => { monat = new Date(monat.getFullYear(), monat.getMonth() + 1, 1); view(); };
    $('#kHeute').onclick = () => { monat = null; tag = null; view(); };
    // Am Computer: Doppelklick auf einen Tag legt dort einen Termin an (der erste Klick zeichnet neu, darum über e.detail)
    let klickWarte = 0;
    const tagWaehlen = (s) => { tag = s; const d = ausIso(tag); if (d.getMonth() !== monat.getMonth()) monat = new Date(d.getFullYear(), d.getMonth(), 1); view(); };
    $$('[data-d]').forEach((b) => (b.onclick = (e) => {
      if (!pc) return tagWaehlen(b.dataset.d);
      clearTimeout(klickWarte);
      if (e.detail >= 2) return bearbeiten({ art: 'kunde', datum: b.dataset.d }, neu);
      klickWarte = setTimeout(() => tagWaehlen(b.dataset.d), 230);
    }));
    $$('[data-wer]').forEach((b) => (b.onclick = () => { werSetzen(b.dataset.wer); view(); }));
    $$('[data-art]').forEach((b) => (b.onclick = () => { const s = ausgeblendet(); s.has(b.dataset.art) ? s.delete(b.dataset.art) : s.add(b.dataset.art); merken(); view(); }));
    $('#kNeu').onclick = () => bearbeiten({ art: 'kunde', datum: tag }, neu);    // Wischen: Monat vor/zurück
    let x0 = null; const g = $('.kal-g');
    g.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    g.addEventListener('touchend', (e) => { if (x0 === null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null; if (Math.abs(dx) > 60) (dx < 0 ? $('#kNext') : $('#kPrev')).click(); });
  }

  // ---------- Termin bearbeiten ----------
  function bearbeiten(vorlage, zurueck) {
    const isNeu = !vorlage.id;
    const subsVon = (x) => [...new Set([...(Array.isArray(x.partnerIds) ? x.partnerIds : []), x.partnerId].filter(Boolean))];
    const t = { id: uid(), kind: 'termin', titel: '', art: 'kunde', datum: heute(), von: '09:00', bis: '10:00', ganztag: false, wer: wer() ? [wer()] : team().map((p) => p.id), kundeId: '', objektId: '', projektId: '', partnerId: '', ort: '', notiz: '', created: Date.now(), ...vorlage };
    if (!Array.isArray(t.wer)) t.wer = [];
    t.erinnerung ??= state.settings.erinnerungAuto === false ? 0 : state.settings.erinnerungTage ?? 1;
    if (isNeu && t.mailKunde === undefined) t.mailKunde = state.settings.mailKundeAuto !== false;
    t.partnerIds = subsVon(t); t.partnerId = t.partnerIds[0] || '';
    const subsSetzen = (l) => { t.partnerIds = [...new Set(l)]; t.partnerId = t.partnerIds[0] || ''; };
    const sperrOk = new Set(); // gesperrte Kunden/Subs, für die in diesem Termin schon eine Ausnahme gilt
    // Erinnerung an Kunde, Subs und Vor-Ort nur mit Häkchen (E-Mail-Adressen); das Team bekommt sie immer
    const erinAn = new Set(Array.isArray(t.erinnerungAn) ? t.erinnerungAn : (t.mailAn || []).filter((x) => x.erinnerung === true && x.rolle !== 'team').map((x) => x.email));
    const erinStd = vorgabe('erinnerungExtern') === 'ja';
    if (isNeu && erinStd && !Array.isArray(vorlage.erinnerungAn)) for (const x of empfaenger(t)) if (x.rolle !== 'team') erinAn.add(x.email);
    if (isNeu && t.kundeId && !t.objektId) { const k = Kunden.byId(t.kundeId); if (k?.objekte.length === 1) t.objektId = k.objekte[0].id; }
    if (isNeu && t.kundeId && !t.ort) { const k = Kunden.byId(t.kundeId), o = k && Kunden.objekt(k, t.objektId); t.ort = o ? Kunden.einzeilig(o.adresse) : ''; }
    // Ort vorschlagen: Büro → Büroanschrift (Firmendaten), sonst Anschrift des Kunden bzw. Objekts. Eigene Eingaben bleiben.
    let ortVon = t.ort ? 'hand' : '';
    window.Angebot?._intern.preisliste().then((PL) => { firmaE = PL.einstellungen; }).catch(() => {});
    const ortVorschlag = (immer = false) => {
      if (ortVon === 'hand' && !immer) return;
      const k = Kunden.byId(t.kundeId), o = k && Kunden.objekt(k, t.objektId);
      const neu = t.art === 'buero' ? bueroAnschrift() : o ? Kunden.einzeilig(o.adresse) : k?.privat ? Kunden.einzeilig(k.privat) : '';
      if (!neu) return;
      t.ort = neu; ortVon = 'auto'; const el = $('#tOrt'); if (el) el.value = neu;
    };
    const render = () => {
      const k = Kunden.byId(t.kundeId), subs = t.partnerIds.map((id) => window.Partner?.byId(id)).filter(Boolean);
      header(isNeu ? 'Neuer Termin' : t.titel || 'Termin', tagLang(t.datum), { label: 'Zurück', fn: zurueck });
      const vorOrt = !isNeu && k && t.art === 'kunde';
      main().innerHTML = `
        ${!isNeu && t.art === 'begehung' && t.projektId && window.Rundgang ? `<button class="cta slim" id="tBegehung" style="margin-bottom:12px"><span class="cta-ico">${icon('mic')}</span><span class="cta-t"><b>Baubegehung starten</b><span>Merkliste, Fotos, einsprechen, danach sortiert die KI</span></span>${icon('chevron', 'cta-chev')}</button>` : ''}
        ${vorOrt ? `<button class="cta slim" id="tVorOrt" style="margin-bottom:12px"><span class="cta-ico">${icon('camera')}</span><span class="cta-t"><b>Angebot vor Ort</b><span>${t.projektId ? 'Weitermachen: Gespräch, Fotos, Mappe' : 'Starten: Gespräch, Fotos, Mappe'}</span></span>${icon('chevron', 'cta-chev')}</button>` : ''}
        <div class="card kform">
          <label style="margin-top:0">Was?</label><input type="text" id="tTitel" value="${esc(t.titel)}" autocomplete="off" placeholder="z. B. Aufmaß Bad, Besprechung Fliesen">
          ${isNeu ? `<div class="tvorl">${vorlagen().map((v, i) => `<button type="button" data-tvl="${i}">${esc(v.titel)}</button>`).join('')}</div>` : ''}
          <div class="chips tart">${ARTEN.filter((a) => !a[0].startsWith('geb') && !a[0].startsWith('pflege')).map(([id, n, c]) => `<button type="button" class="qchip ${t.art === id ? 'on' : ''}" data-ta="${id}" style="--c:${c}"><i></i>${esc(n.replace('termine', 'termin'))}</button>`).join('')}</div>
          <label>Wer?</label><div class="chips twer">${team().map((p) => `<button type="button" class="qchip ${t.wer.includes(p.id) ? 'on' : ''}" data-tw="${p.id}">${icon('user')}${esc(p.name)}</button>`).join('')}</div>
          <div class="row"><div><label>Datum</label>${Kontakt.datumInput('tDatum', t.datum)}</div>
            <div class="tg"><label class="chk"><input type="checkbox" id="tGanz" ${t.ganztag ? 'checked' : ''}> ganztags</label></div></div>
          <div class="row" id="tZeit" ${t.ganztag ? 'hidden' : ''}><div><label>von</label><input type="time" id="tVon" value="${esc(t.von)}"></div><div><label>bis</label><input type="time" id="tBis" value="${esc(t.bis)}"></div></div>
          <label>Kunde</label>
          <button type="button" class="kline pick" id="tKunde">${k ? `<span class="av sm">${esc(Kunden.initialen(k))}</span>` : icon('user')}<span class="kl-t"><b>${esc(k ? Kunden.name(k) : 'Kunde wählen (optional)')}</b>${k?.nr ? `<small>Kunden-Nr. ${esc(k.nr)}</small>` : ''}</span>${k ? `<span class="icon-btn" data-kx aria-label="Kunde entfernen">${icon('x')}</span>` : icon('chevron', 'pc-chev')}</button>
          ${k && k.objekte.length ? `<label>Objekt</label><select id="tObjekt"><option value="">–</option>${k.objekte.map((o) => `<option value="${o.id}" ${o.id === t.objektId ? 'selected' : ''}>${esc(Kunden.objLabel(o))}</option>`).join('')}</select>` : ''}
          ${t.art === 'begehung' ? (() => { const l = (window.__projIdx || []).filter((x) => k && x.kundeId === k.id && window.Projekt?.phase?.(x) !== 'angebot'); return k ? `<label>Projekt</label><select id="tProjekt"><option value="">${l.length ? 'Projekt wählen …' : 'Kein zugesagtes Projekt bei diesem Kunden'}</option>${l.map((x) => `<option value="${esc(x.id)}" ${x.id === t.projektId ? 'selected' : ''}>${esc([x.titel || 'Projekt', x.nr].filter(Boolean).join(' · '))}</option>`).join('')}</select>` : '<p class="hint">Für eine Baubegehung zuerst den Kunden wählen, dann das Projekt.</p>'; })() : ''}
          ${k && !t.projektId && t.art === 'kunde' ? `<label class="chk" style="margin-top:10px"><input type="checkbox" id="tBesicht" ${t._besicht ? 'checked' : ''}> Besichtigung: gleich ein Projekt anlegen</label>` : ''}
          ${window.Partner ? `<label>Subunternehmer <span class="muted">(mehrere möglich)</span></label>
          ${subs.map((p) => `<div class="kline" data-tsub="${p.id}">${icon('users')}<span class="kl-t"><b>${esc(p.firma || p.inhaber || 'Ohne Namen')}</b>${p.gewerk ? `<small>${esc(p.gewerk)}</small>` : ''}</span><button type="button" class="icon-btn" data-px="${p.id}" aria-label="Entfernen">${icon('x')}</button></div>`).join('')}
          <button type="button" class="link-add" id="tPartner">${icon('plus')} ${subs.length ? 'Weiteren Subunternehmer' : 'Subunternehmer wählen (optional)'}</button>` : ''}
          <label>Ort</label><div class="adr"><input type="text" id="tOrt" value="${esc(t.ort)}" autocomplete="off" placeholder="Anschrift oder z. B. Büro"></div>
          <label>Notiz</label><textarea id="tNotiz" placeholder="z. B. Fliesenmuster mitbringen">${esc(t.notiz)}</textarea>
        </div>
        <div class="card kform tmail" id="tMail"></div>
        ${state.settings.mailAktiv && window.Sync?.active()
          ? `<button class="btn big block" id="tSaveSend">${icon('mail')} Speichern und senden</button>
        <button class="btn secondary block" id="tSave" style="margin-top:10px">${icon('check')} Nur speichern</button>`
          : `<button class="btn big block" id="tSave">${icon('check')} Speichern</button>`}
        <button class="btn secondary block" id="tIcs" style="margin-top:10px">${icon('calendar')} In den iPhone-Kalender übernehmen</button>
        ${isNeu ? '' : `<button class="link-danger" id="tDel">${icon('trash')} Termin löschen</button>`}`;
      const f = (id, key) => ($('#' + id).oninput = (e) => { t[key] = e.target.value; });
      f('tTitel', 'titel'); f('tVon', 'von'); f('tBis', 'bis'); f('tNotiz', 'notiz');
      $('#tOrt').oninput = (e) => { t.ort = e.target.value; ortVon = 'hand'; };
      $('#tVon').onchange = (e) => { // Ende eine Stunde später vorschlagen
        const [hh, mm] = e.target.value.split(':').map(Number);
        if (!isNaN(hh) && (!t.bis || t.bis <= e.target.value)) { t.bis = `${String(Math.min(23, hh + 1)).padStart(2, '0')}:${String(mm).padStart(2, '0')}`; $('#tBis').value = t.bis; }
      };
      Kontakt.datumFeld($('#tDatum'), (v) => { if (v) { t.datum = v; $('#subtitle').textContent = tagLang(v); } });
      $('#tGanz').onchange = (e) => { t.ganztag = e.target.checked; $('#tZeit').hidden = t.ganztag; };
      $$('[data-tw]').forEach((b) => (b.onclick = () => {
        const id = b.dataset.tw; t.wer = t.wer.includes(id) ? t.wer.filter((x) => x !== id) : [...t.wer, id];
        b.classList.toggle('on', t.wer.includes(id));
      }));
      $$('[data-ta]').forEach((b) => (b.onclick = async () => {
        const war = t.art; t.art = b.dataset.ta; $$('[data-ta]').forEach((x) => x.classList.toggle('on', x === b)); ortVorschlag();
        if ((war === 'begehung') !== (t.art === 'begehung')) { if (t.art === 'begehung') { try { window.__projIdx = await projectIndex(); } catch {} if (!t.titel) t.titel = 'Baubegehung'; } render(); }
      }));
      if ($('#tProjekt')) $('#tProjekt').onchange = (e) => { t.projektId = e.target.value; const x = (window.__projIdx || []).find((y) => y.id === t.projektId); if (x?.objektId && !t.objektId) t.objektId = x.objektId; };
      if ($('#tBegehung')) $('#tBegehung').onclick = () => { state.kalender = false; Rundgang.view(t.projektId, { art: 'begehung', terminId: t.id, zurueck: () => bearbeiten(t, zurueck) }); };
      // Vorlagen: Titel, Art und Notiz vorausfüllen (einstellbar unter Einstellungen › Abläufe & Listen)
      $$('[data-tvl]').forEach((b) => (b.onclick = () => {
        const v = vorlagen()[+b.dataset.tvl];
        t.titel = v.titel; if (v.notiz) t.notiz = v.notiz; if (v.art) t.art = v.art;
        ortVorschlag(true); render();
      }));
      $('#tKunde').onclick = async (e) => {
        if (e.target.closest('[data-kx]')) { t.kundeId = ''; t.objektId = ''; return render(); }
        const nk = await Kunden.waehlen('Termin mit welchem Kunden?'); if (!nk) return;
        if (window.Sperre && !(await Sperre.pruefen(nk, 'Termin', (x) => Kunden.speichern(x)))) return;
        sperrOk.add(nk.id);
        t.kundeId = nk.id; t.objektId = nk.objekte.length === 1 ? nk.objekte[0].id : '';
        if (t.art !== 'buero') ortVorschlag(true);
        render();
      };
      if ($('#tObjekt')) $('#tObjekt').onchange = (e) => { t.objektId = e.target.value; const o = Kunden.objekt(Kunden.byId(t.kundeId), t.objektId); if (o) { t.ort = Kunden.einzeilig(o.adresse); $('#tOrt').value = t.ort; } };
      if ($('#tPartner')) $('#tPartner').onclick = async () => {
        const pid = await window.Partner.waehlen(); if (pid) { sperrOk.add(pid); subsSetzen([...t.partnerIds, pid]); render(); }
      };
      $$('[data-px]').forEach((b) => (b.onclick = () => { subsSetzen(t.partnerIds.filter((x) => x !== b.dataset.px)); render(); }));
      Kunden.adressVorschlaege($('#tOrt'));
      // ---- E-Mail an die Beteiligten ----
      const mailBox = () => {
        const el = $('#tMail'); if (!el) return;
        const an = empfaenger(t);
        const bereit = state.settings.mailAktiv && window.Sync?.active();
        const artM = isNeu || !t.mailGesendet ? 'Terminbestätigung' : 'Änderung';
        const extern = (x) => x.rolle !== 'team';
        const angehakt = (x) => (x.vorOrt ? (t.mailVorOrt || []).includes(x.email) : x.rolle === 'kunde' ? t.mailKunde : !(t.mailOhne || []).includes(x.email));
        const erin = +t.erinnerung > 0;
        el.innerHTML = `<div class="hv-h" style="margin-top:0">${icon('mail')}<span>E-Mail an die Beteiligten</span></div>
          ${bereit ? `
          <p class="hint" style="margin:8px 0 0">Es geht nur etwas raus, wenn du unten „Speichern und senden“ tippst: die ${artM} an alle mit Haken.</p>
          <label style="margin-top:12px">Wer bekommt die E-Mail?</label>
          <div class="tempf">${beteiligte({ ...t, mailKunde: true }).map((x) => x.email
            ? `<div class="temp-z"><label class="chk"><input type="checkbox" data-empf="${esc(x.email)}" data-rolle="${x.vorOrt ? 'vorort' : x.rolle}" ${angehakt(x) ? 'checked' : ''}> <span><b>${esc(x.name)}</b> <small>${esc(x.vorOrt ? 'Vor Ort, ' + x.rolleText : { team: 'Team', kunde: 'Kunde', partner: 'Subunternehmer' }[x.rolle])} · ${esc(x.email)}</small></span></label>
              ${erin && angehakt(x) ? (extern(x) ? `<label class="chk temp-erin"><input type="checkbox" data-erin="${esc(x.email)}" ${erinAn.has(x.email) ? 'checked' : ''}> Erinnerung senden</label>` : '<small class="temp-erin muted">Erinnerung kommt automatisch</small>') : ''}</div>`
            : `<p class="hint" style="margin:4px 0">${esc(x.name)}: keine E-Mail-Adresse hinterlegt</p>`).join('')}</div>
          <p class="hint" style="margin-bottom:0" id="tAnZahl">${an.length ? `Geht an ${an.length} ${an.length === 1 ? 'Person' : 'Personen'}.` : 'Niemand ausgewählt.'}</p>
          <label>Erinnerung</label>
          <select id="tErin">${[[0, 'keine'], [1, '1 Tag vorher'], [2, '2 Tage vorher'], [3, '3 Tage vorher'], [7, '1 Woche vorher']].map(([v, n]) => `<option value="${v}" ${+t.erinnerung === v ? 'selected' : ''}>${n}</option>`).join('')}</select>
          <p class="hint" style="margin:4px 0 0">Das Team bekommt die Erinnerung automatisch, Kunde und Subunternehmer nur mit Haken „Erinnerung senden“.</p>`
          : `<p class="hint" style="margin:8px 0 0">Bestätigung und Erinnerung per E-Mail sind noch nicht eingerichtet. Unter Einstellungen → Team steht, wie es geht.</p>`}
          <span class="tvor-l">Vorschau: So sieht die E-Mail aus</span>
          <div class="tvor">${beteiligte({ ...t, mailKunde: true }).map((x, i) => `<button type="button" class="qchip" data-tvor="${i}">${icon('eye')} ${esc(x.rolle === 'team' ? x.name : x.rolle === 'kunde' ? 'Kunde' : 'Subunternehmer')}</button>`).join('')}</div>`;
        $$('[data-tvor]', el).forEach((b) => (b.onclick = () => {
          const x = beteiligte({ ...t, mailKunde: true })[+b.dataset.tvor];
          mailVorschau({ ...t, kontext: kontext(t) }, x, isNeu || !t.mailGesendet ? 'bestaetigung' : 'aenderung');
        }));
        if ($('#tErin')) $('#tErin').onchange = (e) => { t.erinnerung = +e.target.value; mailBox(); };
        $$('[data-erin]', el).forEach((c) => (c.onchange = () => { c.checked ? erinAn.add(c.dataset.erin) : erinAn.delete(c.dataset.erin); }));
        $$('[data-empf]', el).forEach((c) => (c.onchange = () => {
          if (c.checked && c.dataset.rolle !== 'team' && erinStd) erinAn.add(c.dataset.empf);
          if (c.dataset.rolle === 'kunde') t.mailKunde = c.checked;
          else if (c.dataset.rolle === 'vorort') { const s = new Set(t.mailVorOrt || []); c.checked ? s.add(c.dataset.empf) : s.delete(c.dataset.empf); t.mailVorOrt = [...s]; }
          else { const s = new Set(t.mailOhne || []); c.checked ? s.delete(c.dataset.empf) : s.add(c.dataset.empf); t.mailOhne = [...s]; }
          mailBox();
        }));
      };
      mailBox();
      $$('[data-tw]').forEach((b) => b.addEventListener('click', mailBox));
      // Grundregel: nichts geht automatisch raus. „Speichern und senden“ schickt die Mail an die Angehakten, „Nur speichern“ schickt nichts.
      const speichern = async (senden) => {
        // Neuer Termin mit gesperrtem Kunden oder Sub (z. B. aus der Akte vorbelegt): nur mit Begründung
        if (isNeu && window.Sperre) for (const [x, sp] of [[Kunden.byId(t.kundeId), (y) => Kunden.speichern(y)], ...t.partnerIds.map((id) => [window.Partner?.byId(id), (y) => Partner.speichern(y)])]) {
          if (x && Sperre.ist(x) && !sperrOk.has(x.id)) { if (!(await Sperre.pruefen(x, 'Termin', sp))) return; sperrOk.add(x.id); }
        }
        if (!t.titel.trim()) t.titel = zuKunde(t) ? `${art(t.art)[1].replace('termine', 'termin')} ${Kunden.name(Kunden.byId(t.kundeId)) || ''}`.trim() : art(t.art)[1].replace('termine', 'termin');
        t.updated = Date.now();
        const bereit = state.settings.mailAktiv && window.Sync?.active();
        const sendJetzt = bereit && senden;
        if (bereit) {
          t.mailAn = mitErinnerung(t, erinAn);
          t.erinnerungAn = t.mailAn.filter((x) => x.rolle !== 'team' && x.erinnerung).map((x) => x.email);
        }
        if (sendJetzt && !t.mailAn.length) { toast('Niemand ausgewählt. Bitte einen Haken setzen oder „Nur speichern“.', 4000); return; }
        if ($('#tBesicht')?.checked && t.kundeId && !t.projektId) {
          t.projektId = await Projekt.anlegen(t.kundeId, t.objektId, /^Kundentermin\b/.test(t.titel) ? '' : t.titel);
          toast('Projekt angelegt (Besichtigung)');
        }
        try { window.__projIdx = await projectIndex(); } catch {}
        t.kontext = kontext(t);
        await kvSet('termin:' + t.id, t); alle.set(t.id, t); punkt(); window.Geraet?.kalenderAbgleich();
        tag = t.datum; monat = new Date(ausIso(t.datum).getFullYear(), ausIso(t.datum).getMonth(), 1);
        if (sendJetzt && t.mailAn.length) {
          $('#tSave').disabled = true; if ($('#tSaveSend')) $('#tSaveSend').disabled = true;
          try {
            window.Sync.run?.(); // damit die Erinnerung den neuen Stand in der Cloud findet
            const r = await window.Sync.funktion('termin-mail', { aktion: t.mailGesendet ? 'aenderung' : 'bestaetigung', termin: t });
            t.mailGesendet = Date.now(); await kvSet('termin:' + t.id, t);
            toast(`Termin gespeichert, E-Mail an ${r.gesendet} ${r.gesendet === 1 ? 'Person' : 'Personen'} verschickt`, 3500);
          } catch (e) { toast('Termin gespeichert, aber die E-Mail ging nicht raus: ' + e.message, 6000); }
        } else toast(bereit ? 'Termin gespeichert, keine E-Mail verschickt' : 'Termin gespeichert');
        zurueck();
      };
      $('#tSave').onclick = () => speichern(false);
      if ($('#tSaveSend')) $('#tSaveSend').onclick = () => speichern(true);
      $('#tIcs').onclick = () => ics(t);
      if ($('#tVorOrt')) $('#tVorOrt').onclick = async () => {
        if (!t.projektId || !(await kvGet('wohnung:' + t.projektId))) {
          if (!t.objektId) { const oid = await Kunden.objektWaehlen(k, 'Wo ist die Baustelle?'); if (oid === null) return; t.objektId = oid; }
          t.projektId = await Projekt.anlegen(t.kundeId, t.objektId, /^Kundentermin\b/.test(t.titel) ? '' : t.titel);
          t.kontext = kontext(t); await kvSet('termin:' + t.id, t); alle.set(t.id, t);
        }
        const w = await kvGet('wohnung:' + t.projektId); w.mappe ??= {};
        switchTab('angebote', { wohnung: w });
      };
      if ($('#tDel')) $('#tDel').onclick = async () => {
        if (!loeschFrage('Termin löschen?')) return;
        if (t.mailGesendet && t.mailAn?.length && window.Sync?.active() && confirm('Absage per E-Mail an die Beteiligten senden?')) {
          try { await window.Sync.funktion('termin-mail', { aktion: 'absage', termin: t }); toast('Absage verschickt'); } catch (e) { toast('Absage ging nicht raus: ' + e.message, 5000); }
        }
        await kvDel('termin:' + t.id); alle.delete(t.id); punkt(); window.Geraet?.kalenderAbgleich(); zurueck();
      };
    };
    render(); window.scrollTo(0, 0);
    if (t.art === 'begehung' && !window.__projIdx) projectIndex().then((l) => { window.__projIdx = l; render(); }).catch(() => {}); // v157: Projektauswahl der Baubegehung
    if (isNeu) setTimeout(() => $('#tTitel')?.focus(), 50);
  }

  /** Wer dabei ist: Team-Personen des Termins, Subunternehmer, auf Wunsch der Kunde (mit E-Mail oder ohne). */
  // Jede Person bekommt ihre eigene Mail (rolle): team = alle Angaben, kunde = Zeit, Ort, Anlass (ohne Subunternehmer),
  // partner = Adresse, Projekt, Kunde und dass der Termin mit uns ist.
  function beteiligte(t) {
    const out = team().filter((p) => !t.wer?.length || t.wer.includes(p.id)).map((p) => ({ name: p.name, email: (p.email || '').trim(), rolle: 'team', anrede: `Hallo ${vorname(p)},` }));
    for (const id of [...new Set([...(t.partnerIds || []), t.partnerId].filter(Boolean))]) {
      const p = window.Partner?.byId(id);
      if (p) out.push({ name: [p.inhaber, p.firma].filter(Boolean).join(', ') || 'Subunternehmer', email: p.email.trim(), rolle: 'partner', anrede: p.inhaber?.trim() ? `Hallo ${p.inhaber.trim()},` : 'Hallo,' });
    }
    const k = Kunden.byId(t.kundeId);
    if (k && t.mailKunde) out.push({ name: Kunden.name(k), email: (window.Kunden?.angebotMail?.(k) || k.email).trim(), rolle: 'kunde', anrede: Kunden.briefAnrede(k) });
    // Ansprechpartner vor Ort am Objekt (Mieter, Hausmeister …): bekommen die Kunden-Mail ohne Preise, nur wenn angekreuzt
    const o = k && Kunden.objekt(k, t.objektId);
    for (const c of o?.kontakte || []) if (c.name || c.email) out.push({ name: c.name || 'Ansprechpartner vor Ort', email: String(c.email || '').trim(), rolle: 'kunde', vorOrt: true, anrede: `Guten Tag${c.name ? ' ' + c.name : ''},`, rolleText: c.rolle || 'vor Ort' });
    return out;
  }
  const empfaenger = (t) => beteiligte({ ...t, mailKunde: t.mailKunde }).filter((x) => /.+@.+\..+/.test(x.email) && (x.vorOrt ? (t.mailVorOrt || []).includes(x.email) : !(t.mailOhne || []).includes(x.email)));
  /** Empfänger mit Kennzeichen für die Erinnerung (Cron in termin-mail): Team immer, alle anderen nur mit Häkchen. */
  const mitErinnerung = (t, erinAn) => empfaenger(t).map((x) => ({ ...x, erinnerung: x.rolle === 'team' || erinAn.has(x.email) }));
  /** Termin-Vorlagen aus den Einstellungen: je Zeile „Titel | Art | Notiz“ (Art: kunde, baustelle, buero, privat). */
  const vorlagen = () => (vorgabe('terminVorlagen') || []).map((z) => { const [titel, art, ...n] = String(z).split('|').map((s) => s.trim()); return { titel, art: ARTEN.some((a) => a[0] === art) ? art : '', notiz: n.join(' | ') }; }).filter((v) => v.titel);
  /** Büroanschrift aus den Firmendaten (Einstellungen › Firma). */
  let firmaE = null; // Firmendaten (aus der Preisliste), beim Öffnen eines Termins geladen
  const bueroAnschrift = () => [firmaE?.strasse, firmaE?.ort].filter(Boolean).join(', ');
  /** Angaben für den Text der E-Mail (die Cloud kennt Kunden und Subunternehmer nicht einzeln). */
  function kontext(t) {
    const k = Kunden.byId(t.kundeId), o = k && Kunden.objekt(k, t.objektId);
    const ps = [...new Set([...(t.partnerIds || []), t.partnerId].filter(Boolean))].map((id) => window.Partner?.byId(id)).filter(Boolean);
    const w = t.projektId && (state.wohnung?.id === t.projektId ? state.wohnung : null);
    const pi = t.projektId ? (window.__projIdx || []).find((x) => x.id === t.projektId) : null;
    const pr = w || pi;
    const dabei = team().filter((x) => !t.wer?.length || t.wer.includes(x.id));
    return { firma: state.settings.company || 'DOM Projektmanagement', kontakt: state.settings.contact || '', kunde: k ? Kunden.name(k) : '', kundeTel: k?.telefon || '', objekt: o ? Kunden.objLabel(o) : '',
      projekt: pr ? [pr.titel, pr.nr && `Nr. ${pr.nr}`].filter(Boolean).join(' · ') : '',
      partner: ps.map((p) => [p.firma, p.inhaber, p.telefon].filter(Boolean).join(' · ')).join('; '), wer: dabei.map((x) => x.name).join(', '),
      werKontakt: dabei.map((x) => [x.name, x.email].filter(Boolean).join(', ')).join(' · '), texte: Kalender.mailTexte() };
  }

  // ---------- Vorschau der Termin-Mail (Wunsch Felix) ----------
  // Baut die Mail so nach, wie sie die Cloud verschickt (supabase/functions/termin-mail, mailHtml und betreff).
  // Wer dort etwas am Aufbau ändert, ändert es hier mit.
  const wannText = (t) => `${ausIso(t.datum).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}${t.ganztag ? ' (ganztags)' : `, ${t.von || ''} Uhr${t.bis ? ` bis ${t.bis} Uhr` : ''}`}`;
  function mailNachbau(t, p, artM = 'bestaetigung') {
    const k = t.kontext || {}, rolle = p.rolle === 'kunde' || p.rolle === 'partner' ? p.rolle : 'team', firma = k.firma || 'DOM Projektmanagement';
    const KOPF = { bestaetigung: 'Terminbestätigung', aenderung: 'Termin geändert' };
    const satz = artM === 'aenderung' ? (rolle === 'kunde' ? 'unser Termin bei Ihnen hat sich geändert. Hier der neue Stand.' : 'der Termin hat sich geändert, hier der neue Stand.') : (k.texte?.[rolle]?.bestaetigung || MAILTEXTE[rolle].bestaetigung);
    const zeile = (l, v) => (v ? `<tr><td style="padding:6px 14px 6px 0;color:#6b7380;vertical-align:top">${esc(l)}</td><td style="padding:6px 0;font-weight:600">${esc(v)}</td></tr>` : '');
    const anlass = zeile('Anlass', t.titel || 'Termin'), zeit = zeile('Wann', wannText(t));
    const zeilen = rolle === 'team'
      ? anlass + zeit + zeile('Wo', t.ort) + zeile('Kunde', [k.kunde, k.kundeTel].filter(Boolean).join(' · ')) + zeile('Objekt', k.objekt) + zeile('Projekt', k.projekt) + zeile('Subunternehmer', k.partner) + zeile('Dabei', k.wer) + zeile('Notiz', t.notiz)
      : rolle === 'kunde' ? anlass + zeit + zeile('Wo', t.ort) + zeile('Von uns kommt', k.wer)
        : anlass + zeit + zeile('Adresse', t.ort) + zeile('Projekt', k.projekt) + zeile('Kunde', k.kunde) + zeile('Termin mit', [firma, k.werKontakt || k.wer].filter(Boolean).join(' · '));
    const vor = String(p.name || '').trim();
    const anrede = String(p.anrede || '').trim() || (rolle === 'team' ? 'Hallo,' : rolle === 'kunde' ? `Guten Tag${vor ? ' ' + vor : ''},` : `Hallo${vor ? ' ' + vor.split(',')[0] : ''},`);
    const gruss = rolle === 'team' ? '' : `<p style="margin:18px 0 0">Viele Grüße<br>${esc(firma)}${k.kontakt ? `<br><span style="font-size:13px;color:#6b7380">${esc(k.kontakt)}</span>` : ''}</p>`;
    const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f3f1ec;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1b2533">
  <div style="max-width:560px;margin:0 auto;padding:16px 10px">
    <div style="background:#1e3550;color:#fff;border-radius:16px 16px 0 0;padding:18px 20px"><div style="font-size:13px;opacity:.75">${esc(firma)}</div><div style="font-size:21px;font-weight:700;margin-top:4px">${esc(KOPF[artM])}</div></div>
    <div style="background:#fff;border-radius:0 0 16px 16px;padding:18px 20px">
      <p style="margin:0 0 4px">${esc(anrede)}</p><p style="margin:0 0 14px">${esc(satz)}</p>
      <table style="border-collapse:collapse;font-size:15px">${zeilen}</table>${gruss}
      <p style="margin:18px 0 0;font-size:13px;color:#6b7380">Im Anhang ist der Termin zum Übernehmen in den Kalender.</p>
    </div></div></body></html>`;
    const mit = rolle === 'partner' ? ` mit ${firma}` : rolle === 'kunde' ? ` – ${firma}` : '';
    const betreff = `${artM === 'aenderung' ? 'Termin geändert' : 'Terminbestätigung'}: ${t.titel || 'Termin'}${mit}, ${wannText(t)}`;
    return { html, betreff };
  }
  function mailVorschau(t, p, artM) {
    const { html, betreff } = mailNachbau(t, p, artM);
    const bg = document.createElement('div');
    bg.className = 'sheet-bg on';
    bg.innerHTML = `<div class="sheet"><div class="sheet-h"><b>Vorschau für ${esc(p.name)}</b><button class="icon-btn" data-x aria-label="Schließen">${icon('x')}</button></div>
      <p class="tvor-b">An: <b>${esc(p.email || 'keine E-Mail-Adresse hinterlegt')}</b><br>Betreff: <b>${esc(betreff)}</b></p>
      <iframe class="tvor-f" title="Vorschau"></iframe></div>`;
    document.body.appendChild(bg);
    $('iframe', bg).srcdoc = html;
    bg.onclick = (e) => { if (e.target === bg || e.target.closest('[data-x]')) bg.remove(); };
  }

  // Einleitungssätze der Mails, je Empfänger und Art; in Einstellungen → E-Mail-Automatisierung änderbar
  const MAILTEXTE = {
    team: { bestaetigung: 'Neuer Termin im Kalender, hier alle Angaben.', erinnerung: 'Erinnerung an den folgenden Termin.' },
    kunde: { bestaetigung: 'vielen Dank für Ihr Vertrauen. Hiermit bestätigen wir unseren Termin bei Ihnen.', erinnerung: 'wir möchten Sie an unseren Termin bei Ihnen erinnern. Wir freuen uns auf Sie.' },
    partner: { bestaetigung: 'hiermit bestätigen wir den folgenden Termin mit uns.', erinnerung: 'kurze Erinnerung an unseren gemeinsamen Termin.' },
  };
  function mailTexte() {
    const s = state.settings.mailTexte || {};
    return Object.fromEntries(Object.entries(MAILTEXTE).map(([r, v]) => [r, { bestaetigung: s[r]?.bestaetigung?.trim() || v.bestaetigung, erinnerung: s[r]?.erinnerung?.trim() || v.erinnerung }]));
  }

  /** .ics-Datei: das iPhone bietet „Zum Kalender hinzufügen“ an (mit Erinnerung). */
  async function ics(t) {
    const d = t.datum.replace(/-/g, ''), z = (s) => String(s || '').replace(/:/g, '') + '00';
    const tx = (s) => String(s || '').replace(/[\\;,]/g, (c) => '\\' + c).replace(/\n/g, '\\n');
    const nd = iso(new Date(ausIso(t.datum).getTime() + 864e5)).replace(/-/g, '');
    const k = Kunden.byId(t.kundeId);
    const body = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//DOM Projektmanagement//App//DE', 'BEGIN:VEVENT', `UID:${t.id}@dom-app`,
      `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`,
      ...(t.ganztag ? [`DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${nd}`] : [`DTSTART:${d}T${z(t.von)}`, `DTEND:${d}T${z(t.bis || t.von)}`]),
      `SUMMARY:${tx(t.titel)}`, t.ort && `LOCATION:${tx(t.ort)}`,
      `DESCRIPTION:${tx([k && `${Kunden.name(k)}${k.telefon ? ' · ' + k.telefon : ''}`, t.notiz].filter(Boolean).join('\n'))}`,
      'BEGIN:VALARM', 'TRIGGER:-PT1H', 'ACTION:DISPLAY', 'DESCRIPTION:Erinnerung', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].filter(Boolean).join('\r\n');
    const file = new File([body], `Termin_${t.datum}.ics`, { type: 'text/calendar' });
    if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  /** Punkt am Kalender-Symbol, wenn heute etwas ansteht. */
  function punkt() { const d = $('#calDot'); if (d) d.hidden = !eintraege(heute(), heute()).length; }

  return { _heute: heute, team, wer, werSetzen, laden, view, kachel, abschnitt, bearbeiten, eintraege, punkt, team, ARTEN, MAILTEXTE, mailTexte };
})();
