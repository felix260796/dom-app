'use strict';
/* DOM – Mängel, Änderungswünsche und „beim nächsten Mal ansprechen“ (v155, Runde 19 B7, B8, B9, B2).
 * Mängel: EIN Eintrag für alles (Rundgang auf der Baustelle, Abnahme, Gewährleistung), eine Liste je Vorgang:
 *   w.maengel = [{ id, text, bereichId, partnerId, frist, fotos: [bildId], quelle: 'baustelle'|'abnahme'|'gewaehr', t, wer,
 *                  erledigt: false | { t, wer, foto }, ansprechen, gesendet: [{ an: partnerId|'kunde', t, weg }] }]
 *   Ältere Abnahmen (w.abnahme.maengel mit erledigt: true/false) wandern beim ersten Lesen hierher (liste). Das Abnahmeprotokoll
 *   (baustelle.js) liest und schreibt dieselbe Liste: offene Mängel stehen dort von selbst.
 * Änderungswünsche: w.aenderungen = [{ id, text, bereichId, t, wer, fotos, status: 'offen'|'nachtrag'|'erledigt', nachtragId, ansprechen }]
 *   + To-do „Nachtrag anbieten: …“ (art nachtragAnbieten, an den Projekt-Ansprechpartner).
 * „Beim nächsten Mal ansprechen“: Haken ansprechen: true an Mangel, Änderungswunsch und Tagebuch-Eintrag (w.tagebuch, v156);
 *   ansprechenListe(w) sammelt alles, angesprochen(w, art, id) nimmt den Haken weg (angesprochen = { t, wer }).
 * Fotos über Bilder.fotosMachen/ausMediathek (mit ids, Bereich am Bild), gleiche Bilder-Ordner wie beim Kunden.
 * Leiste im Reiter Baustelle (leiste/leisteBind): Fotos, Fortschritt, Mängel, Änderungswünsche, Tagebuch.
 * Nichts geht von selbst raus: Mängelliste als PDF (Besuch.brief), an Kunde oder je Sub nur seine Punkte über Besuch.nachricht. */
window.Maengel = (() => {
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const heute = () => iso(new Date());
  const plusTage = (n) => { const d = new Date(); d.setDate(d.getDate() + (+n || 0)); return iso(d); };
  const tag = (s) => (s ? new Date(s + 'T12:00').toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
  const tagT = (t) => (t ? new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
  const zahl = (k, std) => { const v = vorgabe(k); return v === '' || v === null || v === undefined || !isFinite(+v) ? std : +v; };
  const ich = () => window.Kalender?.wer?.() || '';
  const meinName = () => (window.Kalender?.team?.() || []).find((p) => p.id === ich())?.name || '';
  const werKurz = () => meinName().split(' ')[0] || '';
  const firmaName = () => String(window.PL?.einstellungen?.firma || 'Dom Projektmanagement GmbH').split('\n')[0];
  const textVon = (k, werte) => vorgabeText(k, { firma: firmaName(), name: meinName(), ...werte }).replace(/\n\s*\n/g, '\n').trim();
  const wegGilt = (weg) => weg && (weg !== 'kopie' || confirm('Nachricht verschickt? Dann vermerkt DOM sie.'));
  const kurz = (s, n = 60) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const pc = () => !!window.Tabelle?.istBuero?.();
  const raumName = (r) => r?.room || (typeof roomType === 'function' ? roomType(r?.roomType).name : '') || 'Bereich';
  const bereichName = (list, id) => (id ? raumName((list || []).find((r) => r.id === id)) : '');
  const subName = (id) => (id ? Partner.titel?.(Partner.byId(id)) || Partner.byId(id)?.firma || 'Subunternehmer' : '');
  const QUELLE = { baustelle: 'Baustelle', abnahme: 'Abnahme', gewaehr: 'Gewährleistung' };
  const STATUS_AE = [['offen', 'Offen', '#b7791f'], ['nachtrag', 'Nachtrag', '#3b6ea8'], ['erledigt', 'Erledigt', '#2f8a57']];

  // ---------- Daten: Mängel ----------
  function normM(m, t0 = Date.now()) {
    m.id ||= uid(); m.text = String(m.text || ''); m.bereichId = String(m.bereichId || ''); m.partnerId = String(m.partnerId || ''); m.frist = String(m.frist || '');
    m.fotos = Array.isArray(m.fotos) ? m.fotos.filter(Boolean) : [];
    if (!QUELLE[m.quelle]) m.quelle = 'baustelle';
    m.t = +m.t || t0; m.wer = String(m.wer || '');
    if (m.erledigt === true) m.erledigt = { t: t0, wer: '' };
    else if (!m.erledigt || typeof m.erledigt !== 'object') m.erledigt = false;
    m.ansprechen = !!m.ansprechen;
    m.gesendet = Array.isArray(m.gesendet) ? m.gesendet : [];
    return m;
  }
  /** Alle Mängel des Vorgangs (gleiche Objekte, also änderbar). Übernimmt einmal die alte Liste der Abnahme (w.abnahme.maengel). */
  function liste(w) {
    if (!w) return [];
    if (!Array.isArray(w.maengel)) w.maengel = [];
    if (Array.isArray(w.abnahme?.maengel)) {
      const t0 = +w.abnahme.t || Date.now();
      for (const m of w.abnahme.maengel) if (m && String(m.text || '').trim() && !w.maengel.some((x) => x.id === m.id)) w.maengel.push(normM({ ...m, quelle: 'abnahme' }, t0));
      delete w.abnahme.maengel;
    }
    for (const m of w.maengel) normM(m);
    return w.maengel;
  }
  const offen = (w) => liste(w).filter((m) => !m.erledigt);
  /** Woher kommt ein neuer Mangel? Nach der Abnahme (oder abgeschlossen) Gewährleistung, sonst Baustelle. */
  function quelleVon(w) {
    const st = window.Projekt?.norm?.(w.status) ?? w.status;
    return w.abnahme?.unterschriftKunde || ['rechnung', 'bezahlt'].includes(st) ? 'gewaehr' : 'baustelle';
  }
  const fristVorschlag = () => { const n = zahl('maengelFristTage', 14); return n > 0 ? plusTage(n) : ''; };
  /** Neuer Mangel (ohne Speichern, danach Projekt.save(w)). f = { text, bereichId, partnerId, frist, fotos, quelle, ansprechen } → Mangel */
  function anlegen(w, f = {}) {
    const m = normM({ id: uid(), t: Date.now(), wer: werKurz(), quelle: quelleVon(w), ...f });
    liste(w).push(m);
    return m;
  }
  /** Abhaken (foto = Bild-ID „danach“, optional). Ohne Speichern. */
  function erledigen(w, id, { foto = '' } = {}) {
    const m = liste(w).find((x) => x.id === id); if (!m) return null;
    m.erledigt = { t: Date.now(), wer: werKurz(), ...(foto ? { foto } : {}) };
    return m;
  }
  function wiederOeffnen(w, id) { const m = liste(w).find((x) => x.id === id); if (m) m.erledigt = false; return m; }

  // ---------- Daten: Änderungswünsche ----------
  function normA(a) {
    a.id ||= uid(); a.text = String(a.text || ''); a.bereichId = String(a.bereichId || ''); a.t = +a.t || Date.now(); a.wer = String(a.wer || '');
    a.fotos = Array.isArray(a.fotos) ? a.fotos.filter(Boolean) : [];
    if (!STATUS_AE.some(([v]) => v === a.status)) a.status = 'offen';
    a.nachtragId = String(a.nachtragId || ''); a.ansprechen = !!a.ansprechen;
    return a;
  }
  function aenderungen(w) { if (!w) return []; if (!Array.isArray(w.aenderungen)) w.aenderungen = []; for (const a of w.aenderungen) normA(a); return w.aenderungen; }
  const aeSchluessel = (w, a) => `nachtragAnbieten:${w.id}:${a.id}`;
  /** Neuer Änderungswunsch + To-do „Nachtrag anbieten: …“ beim Projekt-Ansprechpartner. Speichert das To-do, nicht den Vorgang. */
  async function aenderungAnlegen(w, f = {}) {
    const a = normA({ id: uid(), t: Date.now(), wer: werKurz(), status: 'offen', ...f });
    aenderungen(w).push(a);
    await aeTodo(w, a);
    return a;
  }
  async function aeTodo(w, a) {
    if (!window.Todos || a.status !== 'offen') return;
    try {
      await Todos.anlegen({ text: `Nachtrag anbieten: ${kurz(a.text)}${w.titel ? ` (${w.titel})` : ''}`, faellig: plusTage(zahl('aenderungTodoTage', 2)), prio: 'mittel',
        wer: window.Projekt?.projektWer?.(w) || '', bezug: { kundeId: w.kundeId || '', vorgangId: w.id }, art: 'nachtragAnbieten', schluessel: aeSchluessel(w, a) });
    } catch (e) { console.warn('To-do Nachtrag', e); }
  }
  async function aeTodoZu(w, a) {
    if (!window.Todos) return;
    try { await Todos.laden(); const t = Todos.liste().find((x) => x.schluessel === aeSchluessel(w, a) && !x.erledigt); if (t) await Todos.erledigen(t.id); } catch (e) { console.warn(e); }
  }
  /** Stand setzen ('offen' | 'nachtrag' | 'erledigt'); weg von „offen“ erledigt das To-do. Ohne Speichern des Vorgangs. */
  async function aenderungStatus(w, id, status, nachtragId = '') {
    const a = aenderungen(w).find((x) => x.id === id); if (!a) return null;
    a.status = status; if (nachtragId) a.nachtragId = nachtragId;
    if (status !== 'offen') await aeTodoZu(w, a);
    return a;
  }

  // ---------- „Beim nächsten Mal ansprechen“ ----------
  /** Alles mit Haken: [{ art: 'mangel'|'aenderung'|'tagebuch', id, text, t, bereichId }] (offene Mängel, nicht erledigte Wünsche, Tagebuch). */
  function ansprechenListe(w) {
    const out = [];
    for (const m of liste(w)) if (m.ansprechen && !m.erledigt) out.push({ art: 'mangel', id: m.id, text: m.text, t: m.t, bereichId: m.bereichId });
    for (const a of aenderungen(w)) if (a.ansprechen && a.status !== 'erledigt') out.push({ art: 'aenderung', id: a.id, text: a.text, t: a.t, bereichId: a.bereichId });
    for (const e of Array.isArray(w?.tagebuch) ? w.tagebuch : []) if (e?.ansprechen) out.push({ art: 'tagebuch', id: e.id, text: [e.probleme, e.text].filter(Boolean).join(' · ').replace(/\n+/g, '; '), t: e.t, bereichId: '' , datum: e.datum });
    return out.sort((a, b) => a.t - b.t);
  }
  const ART_NAME = { mangel: 'Mangel', aenderung: 'Änderungswunsch', tagebuch: 'Tagebuch' };
  function eintragVon(w, art, id) {
    const l = art === 'mangel' ? liste(w) : art === 'aenderung' ? aenderungen(w) : Array.isArray(w.tagebuch) ? w.tagebuch : [];
    return l.find((x) => x.id === id) || null;
  }
  /** Haken weg, angesprochen am … vermerkt. Ohne Speichern. */
  function angesprochen(w, art, id) { const x = eintragVon(w, art, id); if (x) { x.ansprechen = false; x.angesprochen = { t: Date.now(), wer: werKurz() }; } return x; }

  // ---------- Fotos ----------
  /** Fotos machen oder aus der Mediathek (am PC Dateiauswahl). → [bildId] */
  async function fotosHolen(w, list, { bereichId = '', ordner = 'ordnerMaengel', frage = true } = {}) {
    const k = Kunden.byId(w.kundeId);
    if (!k) { toast('Bitte zuerst einen Kunden zuordnen.'); return []; }
    let wie = 'mediathek';
    if (!pc() && frage) {
      wie = await sheet('Fotos', [{ label: 'Fotos machen', sub: 'Mehrere hintereinander', icon: icon('camera'), value: 'kamera' }, { label: 'Aus der Mediathek', icon: icon('image'), value: 'mediathek' }]);
      if (!wie) return [];
    } else if (!pc()) wie = 'kamera';
    const ids = [];
    const ordnerName = vorgabeText(ordner, { bereich: bereichName(list, bereichId) || 'Allgemein', datum: new Date().toLocaleDateString('de-DE') }) || 'Fotos';
    const opt = { kundeId: k.id, objektId: w.objektId || '', projektId: w.id, ordnerName, ...(bereichId ? { bereichId } : {}), ids };
    if (wie === 'kamera') await Bilder.fotosMachen(opt); else await Bilder.ausMediathek(opt);
    return ids;
  }
  async function thumbs(w) {
    const k = Kunden.byId(w.kundeId); const m = new Map(); if (!k) return m;
    try { for (const b of (await Bilder.laden(k.id, w.objektId)).bilder) m.set(b.id, b.thumb || ''); } catch (e) { console.warn(e); }
    return m;
  }
  const fotoHtml = (ids, th, attr = '') => ids.map((id, i) => `<span class="mg-foto">${th.get(id) ? `<img src="${th.get(id)}" alt="">` : icon('image')}${attr ? `<button type="button" class="icon-btn" ${attr}="${i}" aria-label="Foto entfernen">${icon('x')}</button>` : ''}</span>`).join('');

  // ---------- Leiste im Reiter Baustelle (B2) ----------
  /** Kacheln Fotos, Fortschritt, Mängel, Änderungswünsche, Tagebuch. Antippen springt zum Abschnitt. */
  function leiste(w, nFotos = 0) {
    const f = window.Fortschritt?.kurz(w), mo = offen(w).length, ao = aenderungen(w).filter((a) => a.status === 'offen').length;
    const tb = Array.isArray(w.tagebuch) ? w.tagebuch.length : 0;
    const k = [['wFotoSec', 'camera', 'Fotos', nFotos ? String(nFotos) : 'noch keine'],
      ['wFort', 'check', 'Fortschritt', f ? `${f.fertig}/${f.n}` : 'anlegen'],
      ['wMaengel', 'x', 'Mängel', mo ? `${mo} offen` : 'keine offen', mo ? 'rot' : ''],
      ['wAend', 'edit', 'Änderungs&shy;wünsche', ao ? `${ao} offen` : 'keine offen', ao ? 'gelb' : ''],
      ...(window.Tagebuch ? [['wTb', 'book', 'Tagebuch', tb ? `${tb} ${tb === 1 ? 'Tag' : 'Tage'}` : 'noch leer']] : [])];
    return `<div class="bs-leiste" id="wBsLeiste">${k.map(([z, ic, n, s, c]) => `<button type="button" class="bs-k ${c || ''}" data-bsk="${z}">${icon(ic)}<b>${n}</b><small>${esc(s)}</small></button>`).join('')}</div>`;
  }
  function leisteBind(root = document) {
    $$('[data-bsk]', root).forEach((b) => (b.onclick = () => {
      const z = document.getElementById(b.dataset.bsk); if (!z) return;
      window.scrollTo({ top: z.getBoundingClientRect().top + window.scrollY - 110, behavior: 'smooth' });
    }));
  }

  // ---------- Abschnitt Mängel ----------
  const fristHtml = (m) => (m.frist ? `<span class="${!m.erledigt && m.frist < heute() ? 'mg-rot' : ''}">Frist ${esc(tag(m.frist))}</span>` : '');
  function zeileM(m, list, th, gw = null) {
    const fr = gw && m.quelle === 'gewaehr' && !m.erledigt ? Abnahme.mangelFrist(gw, m) : null; // v161 (C8): läuft die Gewährleistung noch?
    const info = [fr ? Abnahme.fristText(fr) : '', bereichName(list, m.bereichId), m.partnerId ? subName(m.partnerId) : '', m.quelle !== 'baustelle' ? QUELLE[m.quelle] : '', m.fotos.length ? `${m.fotos.length} ${m.fotos.length === 1 ? 'Foto' : 'Fotos'}` : '', m.ansprechen ? 'ansprechen' : '', m.erledigt ? `erledigt ${tagT(m.erledigt.t)}` : '']
      .filter(Boolean).map((x) => esc(x));
    const f = fristHtml(m); if (f && !m.erledigt) info.push(f);
    const bild = m.erledigt?.foto || m.fotos[0];
    return `<button type="button" class="mg-z ${m.erledigt ? 'ok' : ''}" data-mg="${m.id}"><span class="mg-ph">${bild && th.get(bild) ? `<img src="${th.get(bild)}" alt="">` : icon(m.erledigt ? 'check' : 'x')}</span>
      <span class="mg-t"><b>${esc(m.text || 'Mangel')}</b><small>${info.join(' · ')}</small></span>${icon('chevron', 'pc-chev')}</button>`;
  }
  async function abschnitt(el, w, list, neu) {
    if (!el) return;
    const th = await thumbs(w);
    const gw = window.Abnahme && liste(w).some((m) => m.quelle === 'gewaehr') ? await Abnahme.gewaehr(w, list).catch(() => null) : null; // v161 (C8)
    const l = liste(w), o = l.filter((m) => !m.erledigt).sort((a, b) => (a.frist || '9999').localeCompare(b.frist || '9999') || a.t - b.t), e = l.filter((m) => m.erledigt);
    el.innerHTML = `<div class="sec-h"><h2>Mängel</h2>${l.length ? `<span class="count">${o.length} offen</span>` : ''}</div>
      <div class="card mg-karte">
        ${o.map((m) => zeileM(m, list, th, gw)).join('') || '<p class="hint" style="margin:0 0 8px">Keine offenen Mängel.</p>'}
        ${e.length ? `<details class="mg-erl"><summary>${e.length} erledigt</summary>${e.map((m) => zeileM(m, list, th)).join('')}</details>` : ''}
        <div class="mg-knoepfe"><button type="button" class="btn secondary small" id="mgNeu">${icon('plus')} Mangel hinzufügen</button>
          ${l.length ? `<button type="button" class="btn secondary small" id="mgListe">${icon('file')} Mängelliste</button>` : ''}</div>
      </div>`;
    const zurueck = () => (neu ? neu() : Projekt.view());
    $('#mgNeu', el).onclick = () => bearbeiten(w, list, null, zurueck);
    if ($('#mgListe', el)) $('#mgListe', el).onclick = () => schicken(w, list).catch((er) => { console.error(er); toast('Ging nicht: ' + er.message, 4000); });
    $$('[data-mg]', el).forEach((b) => (b.onclick = () => bearbeiten(w, list, l.find((m) => m.id === b.dataset.mg), zurueck)));
  }

  /** Partner für die Auswahl „Wer behebt?“: Beteiligte des Projekts zuerst, dann die übrigen (ohne Lieferanten). */
  function subOptionen(w, wahl) {
    let bet = new Set(); try { bet = window.Projekt?.subBeteiligt?.(w) || new Set(); } catch {}
    const alle = (window.Partner?.liste() || []).filter((p) => p.art !== 'lief' || bet.has(p.id));
    const n = (p) => Partner.titel?.(p) || p.firma || p.inhaber || 'Ohne Namen';
    const a = alle.filter((p) => bet.has(p.id)).sort((x, y) => n(x).localeCompare(n(y))), b = alle.filter((p) => !bet.has(p.id)).sort((x, y) => n(x).localeCompare(n(y)));
    const opt = (p) => `<option value="${p.id}" ${p.id === wahl ? 'selected' : ''}>${esc(n(p))}</option>`;
    return `<option value="">Wir selbst bzw. noch offen</option>${a.length ? `<optgroup label="Im Projekt">${a.map(opt).join('')}</optgroup>` : ''}${b.length ? `<optgroup label="Weitere Partner">${b.map(opt).join('')}</optgroup>` : ''}`;
  }
  const bereichOptionen = (list, wahl) => `<option value="">Allgemein</option>${(list || []).map((r) => `<option value="${r.id}" ${r.id === wahl ? 'selected' : ''}>${esc(raumName(r))}</option>`).join('')}`;

  /** Mangel anlegen oder bearbeiten (eigene Seite). Beim Anlegen „Speichern und nächster Mangel“ für den Rundgang. */
  async function bearbeiten(w, list, m0, fertig, vor = {}) {
    const neu = !m0;
    const m = neu ? normM({ id: uid(), t: Date.now(), wer: werKurz(), quelle: vor.quelle || quelleVon(w), frist: vor.frist ?? fristVorschlag(), bereichId: vor.bereichId || '', partnerId: vor.partnerId || '' }) : structuredClone(m0);
    const render = async () => {
      const th = await thumbs(w);
      const gw = m.quelle === 'gewaehr' && window.Abnahme ? await Abnahme.gewaehr(w, list).catch(() => null) : null; // v161 (C8)
      const gwF = gw ? Abnahme.mangelFrist(gw, m) : null;
      header(neu ? (vor.nr ? `Mangel ${vor.nr}` : 'Mangel') : 'Mangel', w.titel || '', { label: 'Zurück', fn: fertig });
      main().innerHTML = `<div class="card kform">
          <label style="margin-top:0">Was ist der Mangel?</label>
          <textarea id="mgText" data-frei rows="3" placeholder="z. B. Silikonfuge an der Wanne nacharbeiten. Tippen oder das Mikrofon der Tastatur nehmen.">${esc(m.text)}</textarea>
          <label>Fotos</label>
          <div class="mg-fotos">${fotoHtml(m.fotos, th, 'data-mgfweg')}<button type="button" class="btn secondary small" id="mgFoto">${icon('camera')} ${pc() ? 'Fotos hinzufügen' : 'Foto'}</button></div>
          <div class="row"><div><label>Bereich</label><select id="mgBer">${bereichOptionen(list, m.bereichId)}</select></div>
            <div><label>Frist</label><input type="date" id="mgFrist" value="${esc(m.frist)}"></div></div>
          <label>Wer behebt?</label><select id="mgSub">${subOptionen(w, m.partnerId)}</select>
          ${gw ? `<label>Gewerk (für die Gewährleistung)</label><select id="mgGew"><option value="">automatisch</option>${gw.gewerke.map((x) => `<option value="${esc(x.g || x.name)}" ${(x.g || x.name) === m.gewerk ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
          <p class="mg-gw ${gwF?.laeuft ? 'ok' : 'ab'}">${esc(Abnahme.fristText(gwF))}</p>` : ''}
          <label class="chk"><input type="checkbox" id="mgAnspr" ${m.ansprechen ? 'checked' : ''}> Beim nächsten Mal ansprechen</label>
          <p class="hint" style="margin:6px 0 0">${esc(QUELLE[m.quelle])}${neu ? '' : ` · angelegt am ${esc(tagT(m.t))}${m.wer ? ' von ' + esc(m.wer) : ''}`}${m.gesendet.length ? ` · geschickt: ${m.gesendet.map((g) => `${g.an === 'kunde' ? 'Kunde' : esc(subName(g.an))} ${esc(tagT(g.t))}`).join(', ')}` : ''}</p>
        </div>
        ${m.erledigt ? `<div class="card mg-erledigt">${icon('check')}<span>Erledigt am ${esc(tagT(m.erledigt.t))}${m.erledigt.wer ? ' von ' + esc(m.erledigt.wer) : ''}</span>${m.erledigt.foto ? `<span class="mg-foto">${th.get(m.erledigt.foto) ? `<img src="${th.get(m.erledigt.foto)}" alt="">` : ''}</span>` : ''}</div>` : ''}
        <button class="btn big block" id="mgOk">${icon('check')} Speichern</button>
        ${neu ? `<button class="btn secondary block" id="mgWeiter" style="margin-top:8px">${icon('plus')} Speichern und nächster Mangel</button>` : ''}
        ${!neu && !m.erledigt && m.partnerId && Partner.byId(m.partnerId) ? `<button class="btn secondary block" id="mgAnSub" style="margin-top:8px">${icon('share')} An ${esc(subName(m.partnerId))} schicken</button>` : ''}
        ${!neu && !m.erledigt ? `<button class="btn secondary block" id="mgErl" style="margin-top:8px">${icon('check')} Erledigt abhaken</button>` : ''}
        ${!neu && m.erledigt ? `<button class="btn secondary block" id="mgAuf" style="margin-top:8px">Wieder öffnen</button>` : ''}
        ${neu ? '' : `<button class="link-danger" id="mgDel">${icon('trash')} Mangel löschen</button>`}`;
      const lesen = () => { m.text = $('#mgText').value.trim(); m.bereichId = $('#mgBer').value; m.frist = $('#mgFrist').value; m.partnerId = $('#mgSub').value; m.ansprechen = $('#mgAnspr').checked; if ($('#mgGew')) m.gewerk = $('#mgGew').value; };
      const sichern = async () => {
        lesen();
        if (!m.text) { toast('Bitte kurz eintragen, was der Mangel ist.'); return false; }
        const l = liste(w), da = l.find((x) => x.id === m.id);
        if (da) Object.assign(da, m); else l.push(m);
        await Projekt.save(w); return true;
      };
      $('#mgFoto').onclick = async () => { lesen(); const ids = await fotosHolen(w, list, { bereichId: m.bereichId }); if (ids.length) { m.fotos.push(...ids); await render(); } };
      $$('[data-mgfweg]').forEach((b) => (b.onclick = async () => { lesen(); m.fotos.splice(+b.dataset.mgfweg, 1); await render(); }));
      $('#mgOk').onclick = async () => { if (await sichern()) { toast('Gespeichert'); fertig(); } };
      if ($('#mgGew')) $('#mgGew').onchange = async () => { lesen(); await render(); };
      if ($('#mgAnSub')) $('#mgAnSub').onclick = async () => { if (!(await sichern())) return; await senden(w, list, 'p:' + m.partnerId).catch((er) => { console.error(er); toast('Ging nicht: ' + er.message, 4000); }); await render(); }; // v161 (C8)
      if ($('#mgWeiter')) $('#mgWeiter').onclick = async () => { if (await sichern()) { toast('Gespeichert. Nächster Mangel.'); bearbeiten(w, list, null, fertig, { bereichId: m.bereichId, frist: m.frist, partnerId: m.partnerId, quelle: m.quelle, nr: (vor.nr || 1) + 1 }); } };
      if ($('#mgErl')) $('#mgErl').onclick = async () => {
        lesen();
        const wie = await sheet('Erledigt abhaken', [{ label: pc() ? 'Mit Foto danach (Datei wählen)' : 'Mit Foto danach', sub: 'Zeigt, dass es behoben ist', icon: icon('camera'), value: 'foto' }, { label: 'Ohne Foto abhaken', icon: icon('check'), value: 'ohne' }]);
        if (!wie) return;
        let foto = '';
        if (wie === 'foto') { const ids = await fotosHolen(w, list, { bereichId: m.bereichId, frage: false }); foto = ids[ids.length - 1] || ''; if (!foto) return; }
        m.erledigt = { t: Date.now(), wer: werKurz(), ...(foto ? { foto } : {}) };
        if (await sichern()) { toast('Abgehakt'); fertig(); }
      };
      if ($('#mgAuf')) $('#mgAuf').onclick = async () => { m.erledigt = false; if (await sichern()) await render(); };
      if ($('#mgDel')) $('#mgDel').onclick = async () => { if (!loeschFrage('Mangel löschen?')) return; w.maengel = liste(w).filter((x) => x.id !== m.id); await Projekt.save(w); fertig(); };
      window.scrollTo(0, 0);
    };
    await render();
  }

  // ---------- Mängelliste als PDF, schicken ----------
  /** Ein PDF mit den Punkten. opt.partnerId = nur seine offenen Punkte; opt.kunde = Text für den Kunden. → File */
  async function pdf(w, list, { partnerId = '', kunde = false, an = null, anschrift = [] } = {}) {
    const k = Kunden.byId(w.kundeId), o = k && w.objektId ? Kunden.objekt(k, w.objektId) : null;
    let punkte = liste(w).filter((m) => (partnerId ? m.partnerId === partnerId && !m.erledigt : true));
    punkte = [...punkte.filter((m) => !m.erledigt), ...punkte.filter((m) => m.erledigt)];
    const fr = punkte.filter((m) => !m.erledigt && m.frist).map((m) => m.frist).sort()[0] || '';
    const werte = { anrede: werteAnrede(an, kunde, k), projekt: w.titel || 'Projekt', objekt: Kunden.einzeilig(o?.adresse || w.address || ''), anzahl: String(punkte.filter((m) => !m.erledigt).length), frist: fr ? tag(fr) : 'bald' };
    const bilder = new Map();
    for (const m of punkte) for (const id of [...m.fotos.slice(0, 3), m.erledigt?.foto].filter(Boolean)) if (!bilder.has(id)) { try { const d = await kvGet('bild:' + id); if (d) bilder.set(id, d); } catch {} }
    return Besuch.brief({
      anschrift, betreff: textVon('textMaengelBetreff', werte), text: textVon(partnerId ? 'textMaengelSubEinleitung' : 'textMaengelEinleitung', werte),
      datei: `Maengelliste_${w.titel || 'Projekt'}${partnerId ? '_' + subName(partnerId) : ''}`,
      danach: async ({ doc, y, M, R, NAVY, platz }) => {
        let n = 0;
        for (const m of punkte) {
          n++;
          const kopf = doc.splitTextToSize(`${n}. ${m.text}`, R - M);
          const info = [bereichName(list, m.bereichId) && `Bereich: ${bereichName(list, m.bereichId)}`, !partnerId && m.partnerId && `Zuständig: ${subName(m.partnerId)}`, m.frist && !m.erledigt && `Beseitigung bis ${tag(m.frist)}`, m.erledigt ? `Erledigt am ${tagT(m.erledigt.t)}` : 'offen'].filter(Boolean).join(' · ');
          const fotos = [...m.fotos.slice(0, 3)].filter((id) => bilder.has(id)), danachF = m.erledigt?.foto && bilder.has(m.erledigt.foto) ? m.erledigt.foto : '';
          const h = 5 * kopf.length + 5 + (fotos.length || danachF ? 34 : 0) + 3;
          y = await platz(y, h);
          doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.setTextColor(30); doc.text(kopf, M, y); y += 5 * kopf.length;
          doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(m.erledigt ? 47 : 110, m.erledigt ? 138 : 110, m.erledigt ? 87 : 110); doc.text(info, M, y); y += 5;
          if (fotos.length || danachF) {
            let x = M;
            for (const id of fotos) { try { await addFit(doc, bilder.get(id), x, y, 42, 30, 'JPEG'); } catch (e) { console.warn(e); } x += 45; }
            if (danachF) { try { await addFit(doc, bilder.get(danachF), x, y, 42, 30, 'JPEG'); doc.setFontSize(7.5); doc.setTextColor(47, 138, 87); doc.text('danach', x, y + 32.5); } catch (e) { console.warn(e); } }
            y += 34;
          }
          y += 3; doc.setTextColor(30);
        }
        if (!punkte.length) { doc.setFontSize(10); doc.text('Keine Punkte.', M, y); }
        void NAVY;
      },
    });
  }
  function werteAnrede(an, kunde, k) {
    if (kunde) return Kunden.briefAnrede?.(k) || 'Guten Tag,';
    return String(an?.inhaber || '').trim() ? `Hallo ${String(an.inhaber).trim()},` : 'Guten Tag,';
  }
  /** Mängelliste: ganz ansehen (PDF), an den Kunden oder je Sub nur seine offenen Punkte, per Klick. */
  async function schicken(w, list) {
    const k = Kunden.byId(w.kundeId), l = liste(w);
    const subs = [...new Set(l.filter((m) => !m.erledigt && m.partnerId && Partner.byId(m.partnerId)).map((m) => m.partnerId))];
    const zuletzt = (an) => { const g = l.flatMap((m) => m.gesendet).filter((x) => x.an === an).sort((a, b) => b.t - a.t)[0]; return g ? `zuletzt geschickt am ${tagT(g.t)}` : ''; };
    const v = await sheet('Mängelliste', [
      { label: 'Ganze Liste als PDF ansehen', sub: `${l.filter((m) => !m.erledigt).length} offen, ${l.filter((m) => m.erledigt).length} erledigt · zum Drucken, Speichern oder Teilen`, icon: icon('file'), value: 'pdf' },
      ...(k ? [{ label: 'An den Kunden schicken', sub: zuletzt('kunde') || 'Alle Punkte mit Stand', icon: icon('user'), value: 'kunde' }] : []),
      ...subs.map((id) => { const n = l.filter((m) => !m.erledigt && m.partnerId === id).length; return { label: `An ${subName(id)}: nur seine Punkte`, sub: [`${n} ${n === 1 ? 'Punkt' : 'Punkte'} offen`, zuletzt(id)].filter(Boolean).join(' · '), icon: icon('users'), value: 'p:' + id }; }),
    ]);
    return senden(w, list, v);
  }
  /** Mängelliste an den Kunden ('kunde') oder einen Sub ('p:<id>', nur seine offenen Punkte) per Klick; 'pdf' = ansehen. */
  async function senden(w, list, v) {
    const k = Kunden.byId(w.kundeId), l = liste(w);
    if (!v) return;
    if (v === 'pdf') { const f = await pdf(w, list, { anschrift: k ? Kunden.postanschrift(k) || Besuch.anschriftVon(k) : [], kunde: true }); return pdfAnsicht(f, f.name); }
    const kunde = v === 'kunde', pid = kunde ? '' : v.slice(2), p = kunde ? null : Partner.byId(pid);
    const f = await pdf(w, list, { partnerId: pid, kunde, an: p, anschrift: kunde ? Kunden.postanschrift(k) || Besuch.anschriftVon(k) : Besuch.anschriftVon(p) });
    const o = k && w.objektId ? Kunden.objekt(k, w.objektId) : null;
    const offenSub = l.filter((m) => !m.erledigt && (kunde || m.partnerId === pid));
    const fr = offenSub.filter((m) => m.frist).map((m) => m.frist).sort()[0] || '';
    const werte = { anrede: werteAnrede(p, kunde, k), projekt: w.titel || 'Projekt', objekt: Kunden.einzeilig(o?.adresse || w.address || ''), anzahl: String(offenSub.length), frist: fr ? tag(fr) : 'bald' };
    const empf = kunde ? (window.Projekt?.nachfassEmpfaenger?.(k) || k) : p;
    const weg = await Besuch.nachricht(empf, kunde ? 'Mängelliste an den Kunden' : `Mängelliste an ${subName(pid)}`, textVon(kunde ? 'textMaengelKundeMail' : 'textMaengelSubMail', werte), textVon('textMaengelBetreff', werte),
      { anhang: f, datei: f.name.replace(/\.pdf$/i, ''), ...(kunde ? { mail: Kunden.angebotMail?.(k), mailLabel: 'für Angebote' } : {}) });
    if (!wegGilt(weg)) return;
    const an = kunde ? 'kunde' : pid;
    for (const m of offenSub) m.gesendet.push({ an, t: Date.now(), weg });
    await Projekt.save(w);
    const text = `Mängelliste geschickt per ${Besuch.WEG_NAME?.[weg] || weg}: Projekt „${w.titel || 'Projekt'}“, ${offenSub.length} ${offenSub.length === 1 ? 'Punkt' : 'Punkte'}`;
    try {
      if (kunde) { k.zeitleiste = [...(Array.isArray(k.zeitleiste) ? k.zeitleiste : []), { id: uid(), t: Date.now(), art: weg === 'mail' ? 'mail' : 'notiz', text, wer: werKurz() }]; await Kunden.speichern(k); }
      else await Projekt._intern.saZeitleiste(p, text, weg === 'mail' ? 'mail' : 'notiz');
    } catch (e) { console.warn(e); }
    toast('Vermerkt');
  }

  // ---------- Abschnitt Änderungswünsche (B8) ----------
  async function aenderungenAbschnitt(el, w, list, neu) {
    if (!el) return;
    const th = await thumbs(w);
    const l = aenderungen(w), o = l.filter((a) => a.status !== 'erledigt'), e = l.filter((a) => a.status === 'erledigt');
    const z = (a) => { const s = STATUS_AE.find(([v]) => v === a.status);
      return `<button type="button" class="mg-z ${a.status === 'erledigt' ? 'ok' : ''}" data-ae="${a.id}"><span class="mg-ph">${a.fotos[0] && th.get(a.fotos[0]) ? `<img src="${th.get(a.fotos[0])}" alt="">` : icon('edit')}</span>
        <span class="mg-t"><b>${esc(a.text || 'Änderungswunsch')}</b><small><span class="st-pill" style="--c:${s[2]}">${s[1]}</span> ${[bereichName(list, a.bereichId), tagT(a.t), a.ansprechen ? 'ansprechen' : ''].filter(Boolean).map((x) => esc(x)).join(' · ')}</small></span>${icon('chevron', 'pc-chev')}</button>`; };
    el.innerHTML = `<div class="sec-h"><h2>Änderungswünsche</h2>${l.length ? `<span class="count">${l.filter((a) => a.status === 'offen').length} offen</span>` : ''}</div>
      <div class="card mg-karte">
        ${o.map(z).join('') || '<p class="hint" style="margin:0 0 8px">Wünscht der Kunde etwas anders oder zusätzlich, hier festhalten. DOM legt ein To-do „Nachtrag anbieten“ an.</p>'}
        ${e.length ? `<details class="mg-erl"><summary>${e.length} erledigt</summary>${e.map(z).join('')}</details>` : ''}
        <div class="mg-knoepfe"><button type="button" class="btn secondary small" id="aeNeu">${icon('plus')} Änderungswunsch hinzufügen</button></div>
      </div>`;
    const zurueck = () => (neu ? neu() : Projekt.view());
    $('#aeNeu', el).onclick = () => aenderungBearbeiten(w, list, null, zurueck);
    $$('[data-ae]', el).forEach((b) => (b.onclick = () => aenderungBearbeiten(w, list, l.find((a) => a.id === b.dataset.ae), zurueck)));
  }
  async function aenderungBearbeiten(w, list, a0, fertig) {
    const neu = !a0;
    const a = neu ? normA({ id: uid(), t: Date.now(), wer: werKurz(), status: 'offen' }) : structuredClone(a0);
    const render = async () => {
      const th = await thumbs(w);
      const nt = a.nachtragId ? (w.nachtraege || []).find((n) => n.id === a.nachtragId) : null;
      const ntA = a.nachtragId && !nt && window.AngebotDaten?.nachtraege ? (await AngebotDaten.nachtraege(w)).find((n) => n.id === a.nachtragId) : null; // v160
      header('Änderungswunsch', w.titel || '', { label: 'Zurück', fn: fertig });
      main().innerHTML = `<div class="card kform">
          <label style="margin-top:0">Was wünscht der Kunde?</label>
          <textarea id="aeText" data-frei rows="3" placeholder="z. B. Zusätzliche Steckdose neben dem Spiegel. Tippen oder das Mikrofon der Tastatur nehmen.">${esc(a.text)}</textarea>
          <label>Fotos</label>
          <div class="mg-fotos">${fotoHtml(a.fotos, th, 'data-aefweg')}<button type="button" class="btn secondary small" id="aeFoto">${icon('camera')} ${pc() ? 'Fotos hinzufügen' : 'Foto'}</button></div>
          <label>Bereich</label><select id="aeBer">${bereichOptionen(list, a.bereichId)}</select>
          ${neu ? '' : `<label>Stand</label><div class="seg2 full">${STATUS_AE.map(([v, n, c]) => `<button type="button" data-aest="${v}" class="${a.status === v ? 'on' : ''}" style="--c:${c}">${n}</button>`).join('')}</div>`}
          <label class="chk"><input type="checkbox" id="aeAnspr" ${a.ansprechen ? 'checked' : ''}> Beim nächsten Mal ansprechen</label>
          ${nt ? `<p class="hint" style="margin:6px 0 0">Nachtrag: ${esc(nt.text || 'Nachtrag')}</p>` : ''}
          ${ntA ? `<button type="button" class="notice plain" id="aeNtOff" style="margin-top:8px">${icon('file')}<span><b>Nachtrag ${esc(AngebotDaten.nr(ntA, w))}</b> · ${esc(window.Nachtrag?.fehltText?.(ntA) || AngebotDaten.STAND[ntA.status] || '')}</span>${icon('chevron')}</button>` : ''}
          ${neu ? `<p class="hint" style="margin:6px 0 0">Beim Speichern legt DOM ein To-do „Nachtrag anbieten“ für den Ansprechpartner im Projekt an.</p>` : ''}
        </div>
        <button class="btn big block" id="aeOk">${icon('check')} Speichern</button>
        ${!neu && !a.nachtragId && window.Nachtrag ? `<button class="btn secondary block" id="aeNtA" style="margin-top:8px">${icon('file')} Nachtrag als Angebot</button>` : ''}
        ${!neu && !a.nachtragId && window.Rechnung?.nachtrag ? `<button class="btn secondary block" id="aeNt" style="margin-top:8px">${icon('plus')} Schnellen Nachtrag schreiben</button>` : ''}
        ${neu ? '' : `<button class="link-danger" id="aeDel">${icon('trash')} Änderungswunsch löschen</button>`}`;
      const lesen = () => { a.text = $('#aeText').value.trim(); a.bereichId = $('#aeBer').value; a.ansprechen = $('#aeAnspr').checked; };
      const sichern = async () => {
        lesen();
        if (!a.text) { toast('Bitte kurz eintragen, was der Kunde wünscht.'); return false; }
        const l = aenderungen(w), da = l.find((x) => x.id === a.id);
        if (da) { const vorher = da.status; Object.assign(da, a); if (vorher === 'offen' && a.status !== 'offen') await aeTodoZu(w, da); }
        else { l.push(a); await aeTodo(w, a); }
        await Projekt.save(w); return true;
      };
      $('#aeFoto').onclick = async () => { lesen(); const ids = await fotosHolen(w, list, { bereichId: a.bereichId, ordner: 'ordnerAenderungen' }); if (ids.length) { a.fotos.push(...ids); await render(); } };
      $$('[data-aefweg]').forEach((b) => (b.onclick = async () => { lesen(); a.fotos.splice(+b.dataset.aefweg, 1); await render(); }));
      $$('[data-aest]').forEach((b) => (b.onclick = () => { a.status = b.dataset.aest; $$('[data-aest]').forEach((x) => x.classList.toggle('on', x === b)); }));
      $('#aeOk').onclick = async () => { if (await sichern()) { toast(neu ? 'Gespeichert. To-do „Nachtrag anbieten“ angelegt.' : 'Gespeichert', neu ? 3500 : undefined); fertig(); } };
      if ($('#aeNtA')) $('#aeNtA').onclick = async () => { // v160: Nachtrag als Angebot aus dem Änderungswunsch
        if (!(await sichern())) return;
        const na = await Nachtrag.neu(w, { titel: a.text, aenderungId: a.id });
        await aenderungStatus(w, a.id, 'nachtrag', na.id); await Projekt.save(w);
        toast('Nachtrag angelegt und beim Änderungswunsch vermerkt');
        Nachtrag.view(w.id, na.id);
      };
      if ($('#aeNtOff')) $('#aeNtOff').onclick = () => Nachtrag.view(w.id, a.nachtragId);
      if ($('#aeNt')) $('#aeNt').onclick = async () => {
        if (!(await sichern())) return;
        const vorher = new Set((w.nachtraege || []).map((n) => n.id));
        Rechnung.nachtrag(w, null, async () => {
          const n = (w.nachtraege || []).find((x) => !vorher.has(x.id));
          if (n) { await aenderungStatus(w, a.id, 'nachtrag', n.id); await Projekt.save(w); toast('Nachtrag beim Änderungswunsch vermerkt'); }
          fertig();
        }, { text: a.text });
      };
      if ($('#aeDel')) $('#aeDel').onclick = async () => { if (!loeschFrage('Änderungswunsch löschen?')) return; await aeTodoZu(w, a); w.aenderungen = aenderungen(w).filter((x) => x.id !== a.id); await Projekt.save(w); fertig(); };
      window.scrollTo(0, 0);
    };
    await render();
  }

  // ---------- Karte „Beim nächsten Mal ansprechen“ ----------
  function ansprechenAbschnitt(el, w, list, neu) {
    if (!el) return;
    const l = ansprechenListe(w);
    if (!l.length) { el.innerHTML = ''; return; }
    el.innerHTML = `<div class="card an-karte"><b class="an-h">${icon('users')} Beim nächsten Mal ansprechen</b>
      ${l.map((x) => `<div class="an-z"><span><small>${esc(ART_NAME[x.art])}${x.bereichId ? ' · ' + esc(bereichName(list, x.bereichId)) : ''}${x.datum ? ' · ' + esc(tag(x.datum)) : ''}</small>${esc(x.text || '')}</span>
        <button type="button" class="btn secondary small" data-anspr="${x.art}:${x.id}">Angesprochen</button></div>`).join('')}</div>`;
    $$('[data-anspr]', el).forEach((b) => (b.onclick = async () => {
      const [art, id] = b.dataset.anspr.split(':'); angesprochen(w, art, id); await Projekt.save(w);
      if (neu) neu(); else ansprechenAbschnitt(el, w, list, neu);
    }));
  }

  return { liste, offen, anlegen, erledigen, wiederOeffnen, quelleVon, QUELLE, aenderungen, aenderungAnlegen, aenderungStatus, ansprechenListe, angesprochen,
    fotosHolen, leiste, leisteBind, abschnitt, bearbeiten, pdf, schicken, senden, aenderungenAbschnitt, aenderungBearbeiten, ansprechenAbschnitt };
})();
