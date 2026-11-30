'use strict';
/* DOM – Bautagebuch und Sub-Zeiten (v156, Runde 19 B5, B6). Intern, PDF nur per Klick.
 * w.tagebuch = [{ id, datum, anwesend: [{ id, partnerId?, teamId?, name?, von, bis, stunden, posKey? }], text (was gemacht), probleme,
 *                 ansprechen, angesprochen, t, wer }]  – ein Eintrag je Tag (anlegen hängt an den Eintrag des Tages an).
 * Fotos des Tages kommen ohne Speichern aus den Bildern des Projekts (Bilder.laden, b.projektId = Vorgang, Aufnahmedatum = datum).
 * Sprechen: Tastatur-Mikrofon. Mit KI-Schlüssel ordnet „Mit KI ordnen“ ein Diktat in die Felder (Vorgabe promptTagebuch), man prüft im Formular.
 * Stunden (B6) nur, wenn das Angebot eine Position „Stundenlohn nach Aufwand“ hat (x.stunden === true, oder Preisliste-Gewerk „Stundenlohn“
 *   ohne x.stunden === false): stundenPositionen(w, list) → [{ key: '<raumId>|<nr>', text, raum, menge, einheit }], je Anwesenheit posKey + stunden
 *   (leer = bis − von). stundenSumme(w, list) → je Position erfasst, im Projekt › Geld „abrechenbar: n Std“ (stundenKarte). Rechnung unverändert. */
window.Tagebuch = (() => {
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const heute = () => iso(new Date());
  const tag = (s) => (s ? new Date(s + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
  const ich = () => window.Kalender?.wer?.() || '';
  const team = () => window.Kalender?.team?.() || [];
  const meinName = () => team().find((p) => p.id === ich())?.name || '';
  const werKurz = () => meinName().split(' ')[0] || '';
  const firmaName = () => String(window.PL?.einstellungen?.firma || 'Dom Projektmanagement GmbH').split('\n')[0];
  const textVon = (k, werte) => vorgabeText(k, { firma: firmaName(), name: meinName(), ...werte }).replace(/\n\s*\n/g, '\n').trim();
  const wegGilt = (weg) => weg && (weg !== 'kopie' || confirm('Nachricht verschickt? Dann vermerkt DOM sie.'));
  const zahl = (s) => { const n = parseFloat(String(s ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
  const fmt = (n) => String(Math.round((+n || 0) * 100) / 100).replace('.', ',');
  const kurz = (s, n = 90) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  /** '8', '8:00', '8.00', '08:00 Uhr' → '08:00' (für input type=time), sonst ''. */
  const hhmm = (s) => { const m = /(\d{1,2})(?:[:.](\d{2}))?/.exec(String(s || '')); if (!m || +m[1] > 23 || +(m[2] || 0) > 59) return ''; return `${String(m[1]).padStart(2, '0')}:${m[2] || '00'}`; };
  const zeit = (s) => { const m = /^(\d{1,2})[:.](\d{2})$/.exec(String(s || '').trim()); return m ? +m[1] * 60 + +m[2] : null; };

  // ---------- Daten ----------
  function normA(a) { a.id ||= uid(); for (const k of ['partnerId', 'teamId', 'name', 'von', 'bis', 'posKey']) a[k] = String(a[k] || ''); delete a._leer; a.stunden = a.stunden === '' || a.stunden === undefined || a.stunden === null ? '' : zahl(a.stunden); return a; }
  function normE(e) {
    e.id ||= uid(); e.datum = String(e.datum || heute()); e.anwesend = (Array.isArray(e.anwesend) ? e.anwesend : []).map(normA);
    e.text = String(e.text || ''); e.probleme = String(e.probleme || ''); e.ansprechen = !!e.ansprechen; e.t = +e.t || Date.now(); e.wer = String(e.wer || '');
    return e;
  }
  /** Alle Einträge (gleiche Objekte), neueste zuerst nicht sortiert: sortiert liefert sortiert(w). */
  function liste(w) { if (!w) return []; if (!Array.isArray(w.tagebuch)) w.tagebuch = []; for (const e of w.tagebuch) normE(e); return w.tagebuch; }
  const sortiert = (w) => liste(w).slice().sort((a, b) => b.datum.localeCompare(a.datum) || b.t - a.t);
  const eintragAm = (w, datum) => liste(w).find((e) => e.datum === datum) || null;
  /** Für spätere Versionen (v157): Eintrag anlegen oder an den Eintrag des Tages anhängen (Text, Probleme, Anwesende). Ohne Speichern. */
  function anlegen(w, f = {}) {
    const datum = f.datum || heute();
    const da = eintragAm(w, datum);
    if (!da) { const e = normE({ id: uid(), t: Date.now(), wer: werKurz(), ...f, datum }); liste(w).push(e); return e; }
    if (f.text) da.text = [da.text, f.text].filter(Boolean).join('\n');
    if (f.probleme) da.probleme = [da.probleme, f.probleme].filter(Boolean).join('\n');
    if (f.ansprechen) da.ansprechen = true;
    for (const a of f.anwesend || []) if (!da.anwesend.some((x) => personKey(x) === personKey(a))) da.anwesend.push(normA({ ...a }));
    return da;
  }
  const personKey = (a) => (a.partnerId ? 'p:' + a.partnerId : a.teamId ? 't:' + a.teamId : 'n:' + String(a.name || '').toLowerCase());
  const personName = (a) => (a.partnerId ? Partner.titel?.(Partner.byId(a.partnerId)) || Partner.byId(a.partnerId)?.firma || 'Subunternehmer' : a.teamId ? team().find((p) => p.id === a.teamId)?.name || a.teamId : a.name || 'Unbekannt');
  /** Stunden einer Anwesenheit: eingetragen, sonst bis − von. */
  function stundenVon(a) {
    if (a.stunden !== '' && +a.stunden > 0) return +a.stunden;
    const v = zeit(a.von), b = zeit(a.bis);
    return v !== null && b !== null && b > v ? Math.round(((b - v) / 60) * 100) / 100 : 0;
  }

  // ---------- Stundenlohn nach Aufwand (B6) ----------
  let PLpos = null;
  async function plLaden() { try { PLpos = (await Angebot._intern.preisliste()).positionen || []; } catch { PLpos = []; } }
  const istStunden = (x) => x?.stunden === true || (x?.stunden !== false && (PLpos || []).find((p) => p.nr === x?.nr)?.gewerk === 'Stundenlohn');
  /** Positionen „Stundenlohn nach Aufwand“ im aktiven bzw. zugesagten Angebot. Vorher einmal await plLaden(). */
  function stundenPositionen(w, list) {
    const out = [];
    for (const r of list || []) for (const x of r?.angebot?.positionen || []) {
      if (!istStunden(x) || ['alternativ'].includes(x.art)) continue;
      const it = (PLpos || []).find((p) => p.nr === x.nr);
      out.push({ key: `${r.id}|${x.nr}`, text: String(x.frei?.text || it?.text || 'Stundenlohn'), raum: r.room || '', menge: +x.menge || 0, einheit: String(x.frei?.einheit || it?.einheit || 'Std.') });
    }
    return out;
  }
  /** Erfasste Stunden je Position: [{ ...position, erfasst, tage }]; ohne Position eingetragene Stunden unter key ''. */
  function stundenSumme(w, list) {
    const pos = stundenPositionen(w, list), m = new Map(pos.map((p) => [p.key, { ...p, erfasst: 0, tage: 0 }]));
    for (const e of liste(w)) for (const a of e.anwesend) {
      if (!a.posKey) continue;
      const s = stundenVon(a); if (!s) continue;
      const z = m.get(a.posKey) || (m.set(a.posKey, { key: a.posKey, text: 'Position nicht mehr im Angebot', raum: '', menge: 0, einheit: 'Std.', erfasst: 0, tage: 0 }), m.get(a.posKey));
      z.erfasst = Math.round((z.erfasst + s) * 100) / 100; z.tage++;
    }
    return [...m.values()];
  }
  /** Karte im Projekt › Geld: „Stundenlohn nach Aufwand · Facharbeiter (Bad): abrechenbar: 12 Std (im Angebot 10 Std)“. */
  async function stundenKarte(el, w, list) {
    if (!el) return;
    await plLaden();
    const l = stundenSumme(w, list);
    if (!l.length) { el.innerHTML = ''; return; }
    el.innerHTML = `<div class="sec-h" style="margin-top:18px"><h2>Stundenlohn nach Aufwand</h2></div>
      <div class="card tb-std">${l.map((z) => `<div class="tb-stdz"><span><b>${esc(z.text)}</b>${z.raum ? `<small>${esc(z.raum)}</small>` : ''}</span>
        <span class="tb-stdw"><b>abrechenbar: ${fmt(z.erfasst)} Std</b><small>im Angebot ${fmt(z.menge)} ${esc(z.einheit)}${z.tage ? ` · aus ${z.tage} ${z.tage === 1 ? 'Eintrag' : 'Einträgen'}` : ''}</small></span></div>`).join('')}
        <p class="hint" style="margin:6px 0 0">Aus den Anwesenheiten im Bautagebuch. In die Rechnung übernimmst du die Stunden selbst.</p></div>`;
  }

  // ---------- Fotos des Tages ----------
  async function fotosAm(w, datum) {
    const k = Kunden.byId(w.kundeId); if (!k) return [];
    try { return (await Bilder.laden(k.id, w.objektId)).bilder.filter((b) => b.projektId === w.id && iso(new Date(b.t)) === datum); } catch { return []; }
  }

  // ---------- Abschnitt im Reiter Baustelle ----------
  async function abschnitt(el, w, list, neu) {
    if (!el) return;
    const l = sortiert(w);
    const k = Kunden.byId(w.kundeId);
    let bilder = []; try { if (k) bilder = (await Bilder.laden(k.id, w.objektId)).bilder.filter((b) => b.projektId === w.id); } catch {}
    const nF = (d) => bilder.filter((b) => iso(new Date(b.t)) === d).length;
    el.innerHTML = `<div class="sec-h"><h2>Bautagebuch</h2>${l.length ? `<span class="count">${l.length}</span>` : ''}</div>
      <div class="card mg-karte">
        ${l.slice(0, 5).map((e) => zeile(e, nF(e.datum))).join('') || '<p class="hint" style="margin:0 0 8px">Wer war da, was wurde gemacht, gab es Probleme. Intern, als PDF nur auf Wunsch.</p>'}
        ${l.length > 5 ? `<details class="mg-erl"><summary>${l.length - 5} ältere</summary>${l.slice(5).map((e) => zeile(e, nF(e.datum))).join('')}</details>` : ''}
        <div class="mg-knoepfe"><button type="button" class="btn secondary small" id="tbNeu">${icon('plus')} ${eintragAm(w, heute()) ? 'Eintrag von heute' : 'Eintrag für heute'}</button>
          ${l.length ? `<button type="button" class="btn secondary small" id="tbPdf">${icon('file')} Als PDF</button>` : ''}</div>
      </div>`;
    const zurueck = () => (neu ? neu() : Projekt.view());
    $('#tbNeu', el).onclick = () => bearbeiten(w, list, eintragAm(w, heute()), zurueck);
    if ($('#tbPdf', el)) $('#tbPdf', el).onclick = () => schicken(w, list).catch((er) => { console.error(er); toast('Ging nicht: ' + er.message, 4000); });
    $$('[data-tb]', el).forEach((b) => (b.onclick = () => bearbeiten(w, list, liste(w).find((e) => e.id === b.dataset.tb), zurueck)));
  }
  function zeile(e, nFotos) {
    const wer = e.anwesend.map(personName).join(', ');
    return `<button type="button" class="mg-z" data-tb="${e.id}"><span class="mg-ph">${icon('book')}</span>
      <span class="mg-t"><b>${esc(tag(e.datum))}${wer ? ' · ' + esc(kurz(wer, 50)) : ''}</b><small>${esc(kurz(e.text) || 'ohne Text')}</small>
      ${e.probleme ? `<small class="mg-rot">Probleme: ${esc(kurz(e.probleme, 70))}</small>` : ''}${nFotos || e.ansprechen ? `<small>${[nFotos ? `${nFotos} ${nFotos === 1 ? 'Foto' : 'Fotos'}` : '', e.ansprechen ? 'ansprechen' : ''].filter(Boolean).join(' · ')}</small>` : ''}</span>${icon('chevron', 'pc-chev')}</button>`;
  }

  // ---------- Eintrag bearbeiten ----------
  function personOptionen(w, a) {
    let bet = new Set(); try { bet = window.Projekt?.subBeteiligt?.(w) || new Set(); } catch {}
    for (const z of w.bauplan || []) if (z.partnerId) bet.add(z.partnerId);
    const wert = a.partnerId ? 'p:' + a.partnerId : a.teamId ? 't:' + a.teamId : a.name ? 'n:' : '';
    const pn = (p) => Partner.titel?.(p) || p.firma || p.inhaber || 'Ohne Namen';
    const ps = (window.Partner?.liste() || []).filter((p) => p.art !== 'lief' || bet.has(p.id));
    const a1 = ps.filter((p) => bet.has(p.id)).sort((x, y) => pn(x).localeCompare(pn(y))), a2 = ps.filter((p) => !bet.has(p.id)).sort((x, y) => pn(x).localeCompare(pn(y)));
    const o = (v, n) => `<option value="${esc(v)}" ${v === wert ? 'selected' : ''}>${esc(n)}</option>`;
    return `<option value="">Wer?</option>${team().length ? `<optgroup label="Wir">${team().map((p) => o('t:' + p.id, p.name)).join('')}</optgroup>` : ''}
      ${a1.length ? `<optgroup label="Im Projekt">${a1.map((p) => o('p:' + p.id, pn(p))).join('')}</optgroup>` : ''}
      ${a2.length ? `<optgroup label="Weitere Partner">${a2.map((p) => o('p:' + p.id, pn(p))).join('')}</optgroup>` : ''}
      ${o('n:', 'Andere Person (Name eintragen)')}`;
  }
  /** Name aus dem Diktat → Partner, Team oder freier Name. */
  function personAus(name) {
    const n = String(name || '').trim().toLowerCase(); if (!n) return {};
    const t = team().find((p) => String(p.name || '').toLowerCase().split(/\s+/).some((x) => x && n.includes(x)));
    if (t) return { teamId: t.id };
    const p = (window.Partner?.liste() || []).find((x) => [x.firma, x.inhaber, Partner.titel?.(x)].filter(Boolean).some((s) => { s = String(s).toLowerCase(); return s.includes(n) || n.includes(s) || s.split(/\s+/).some((y) => y.length > 2 && n.split(/\s+/).includes(y)); }));
    return p ? { partnerId: p.id } : { name: String(name).trim() };
  }
  async function kiOrdnen(text) {
    const schema = { type: 'OBJECT', properties: { anwesend: { type: 'ARRAY', items: { type: 'OBJECT', properties: { name: { type: 'STRING' }, von: { type: 'STRING' }, bis: { type: 'STRING' }, stunden: { type: 'NUMBER' } }, required: ['name'] } }, text: { type: 'STRING' }, probleme: { type: 'STRING' } } };
    const j = JSON.parse(await geminiText([{ text: `${vorgabe('promptTagebuch')}\n\nTeam: ${team().map((p) => p.name).join(', ')}\nSubcontractors: ${(window.Partner?.liste() || []).map((p) => Partner.titel?.(p) || p.firma).filter(Boolean).slice(0, 60).join(', ')}\n\nDictation:\n${text}` }], true, { responseSchema: schema }));
    return { anwesend: (j.anwesend || []).map((a) => normA({ ...personAus(a.name), von: hhmm(a.von), bis: hhmm(a.bis), stunden: a.stunden || '' })), text: String(j.text || '').trim(), probleme: String(j.probleme || '').trim() };
  }

  async function bearbeiten(w, list, e0, fertig) {
    await plLaden();
    const neu = !e0;
    const e = neu ? normE({ id: uid(), datum: heute(), t: Date.now(), wer: werKurz() }) : structuredClone(e0);
    const pos = stundenPositionen(w, list);
    const ki = !!state.settings.apiKey && typeof geminiText === 'function';
    const render = async () => {
      const fotos = await fotosAm(w, e.datum);
      header('Bautagebuch', w.titel || '', { label: 'Zurück', fn: fertig });
      main().innerHTML = `<div class="card kform">
          <label style="margin-top:0">Datum</label><input type="date" id="tbDat" value="${esc(e.datum)}">
          ${ki ? `<label>Einsprechen (optional)</label>
          <textarea id="tbDiktat" data-frei rows="3" placeholder="z. B. Heute waren Kaya von 7:30 bis 16 Uhr und Ali da, Fliesen im Bad verlegt, Problem: Abfluss sitzt zu hoch. Mikrofon der Tastatur nehmen."></textarea>
          <button type="button" class="btn secondary small" id="tbKi" style="margin-top:6px">${icon('sparkle')} Mit KI ordnen</button>
          <p class="hint" style="margin:4px 0 0">Die KI füllt die Felder unten. Du prüfst und speicherst.</p>` : ''}
          <label>Wer war da?</label>
          <div id="tbAnw">${e.anwesend.map((a, i) => anwZeile(w, a, i, pos)).join('')}</div>
          <button type="button" class="link-add" id="tbAnwNeu">${icon('plus')} Person hinzufügen</button>
          ${pos.length ? '<p class="hint" style="margin:4px 0 0">Stunden nur bei Arbeit im Stundenlohn: Position wählen, leer = bis minus von.</p>' : ''}
          <label>Was wurde gemacht?</label><textarea id="tbText" data-frei rows="4" placeholder="Tippen oder das Mikrofon der Tastatur nehmen.">${esc(e.text)}</textarea>
          <label>Probleme, Behinderungen</label><textarea id="tbProb" data-frei rows="2" placeholder="z. B. Material kam nicht, Kunde nicht da">${esc(e.probleme)}</textarea>
          <label class="chk"><input type="checkbox" id="tbAnspr" ${e.ansprechen ? 'checked' : ''}> Beim nächsten Mal ansprechen</label>
          <label>Fotos des Tages</label>
          <div class="mg-fotos">${fotos.map((b) => `<span class="mg-foto">${b.thumb ? `<img src="${b.thumb}" alt="">` : icon('image')}</span>`).join('')}${e.datum === heute() ? `<button type="button" class="btn secondary small" id="tbFoto">${icon('camera')} ${window.Tabelle?.istBuero?.() ? 'Fotos hinzufügen' : 'Foto'}</button>` : fotos.length ? '' : '<span class="muted">Keine Fotos an diesem Tag.</span>'}</div>
        </div>
        <button class="btn big block" id="tbOk">${icon('check')} Speichern</button>
        ${neu ? '' : `<button class="btn secondary block" id="tbPdf1" style="margin-top:8px">${icon('file')} Diesen Tag als PDF</button>
        <button class="link-danger" id="tbDel">${icon('trash')} Eintrag löschen</button>`}`;
      const lesen = () => {
        e.datum = $('#tbDat').value || heute(); e.text = $('#tbText').value.trim(); e.probleme = $('#tbProb').value.trim(); e.ansprechen = $('#tbAnspr').checked;
        e.anwesend = $$('[data-anw]').map((z) => {
          const v = $('[data-af="wer"]', z).value, a = { id: z.dataset.anw };
          if (v.startsWith('p:')) a.partnerId = v.slice(2); else if (v.startsWith('t:')) a.teamId = v.slice(2); else if (v === 'n:') a.name = $('[data-af="name"]', z)?.value.trim() || ' '; // ' ' = andere Person, Name fehlt noch
          a.von = $('[data-af="von"]', z).value; a.bis = $('[data-af="bis"]', z).value;
          a.posKey = $('[data-af="pos"]', z)?.value || ''; a.stunden = a.posKey ? $('[data-af="std"]', z)?.value || '' : '';
          return normA(a);
        });
      };
      const sichern = async () => {
        lesen();
        e.anwesend = e.anwesend.filter((a) => a.partnerId || a.teamId || a.name.trim()).map((a) => ({ ...a, name: a.name.trim() }));
        if (!e.text && !e.probleme && !e.anwesend.length) { toast('Bitte etwas eintragen.'); return false; }
        const l = liste(w), andere = l.find((x) => x.datum === e.datum && x.id !== e.id);
        if (andere) { toast('Für diesen Tag gibt es schon einen Eintrag. Bitte dort ergänzen.', 4000); return false; }
        const da = l.find((x) => x.id === e.id);
        if (da) Object.assign(da, e); else l.push(e);
        await Projekt.save(w); return true;
      };
      $('#tbAnw').onchange = (ev) => { if (ev.target.closest('[data-af="wer"], [data-af="pos"]')) { lesen(); render(); } };
      $('#tbAnw').onclick = (ev) => { const x = ev.target.closest('[data-anwweg]'); if (x) { lesen(); e.anwesend = e.anwesend.filter((a) => a.id !== x.dataset.anwweg); render(); } };
      $('#tbAnwNeu').onclick = () => { lesen(); e.anwesend.push(normA({})); render(); };
      if ($('#tbKi')) $('#tbKi').onclick = async () => {
        const t = $('#tbDiktat').value.trim(); if (!t) return toast('Bitte zuerst etwas einsprechen oder tippen.');
        lesen(); const b = $('#tbKi'); b.disabled = true; b.textContent = 'KI ordnet …';
        try {
          const r = await kiOrdnen(t);
          if (r.text) e.text = [e.text, r.text].filter(Boolean).join('\n');
          if (r.probleme) e.probleme = [e.probleme, r.probleme].filter(Boolean).join('\n');
          for (const a of r.anwesend) if (+a.stunden > 0 && pos.length === 1) a.posKey = pos[0].key; // nur eine Stundenlohn-Position: Stunden gleich dort
          for (const a of r.anwesend) { const da = e.anwesend.find((x) => personKey(x) === personKey(a)); if (da) Object.assign(da, { von: a.von || da.von, bis: a.bis || da.bis }); else e.anwesend.push(a); }
          await render(); toast('Bitte prüfen und speichern.');
        } catch (er) { console.warn(er); toast('KI ging nicht. Bitte die Felder selbst ausfüllen.', 4000); b.disabled = false; b.textContent = 'Mit KI ordnen'; }
      };
      if ($('#tbFoto')) $('#tbFoto').onclick = async () => { lesen(); const ids = await Maengel.fotosHolen(w, list, { ordner: 'ordnerFotos' }); if (ids.length) await render(); };
      $('#tbOk').onclick = async () => { if (await sichern()) { toast('Gespeichert'); fertig(); } };
      if ($('#tbPdf1')) $('#tbPdf1').onclick = async () => { if (await sichern()) schicken(w, list, { id: e.id }).catch((er) => toast('Ging nicht: ' + er.message, 4000)); };
      if ($('#tbDel')) $('#tbDel').onclick = async () => { if (!loeschFrage('Eintrag löschen?')) return; w.tagebuch = liste(w).filter((x) => x.id !== e.id); await Projekt.save(w); fertig(); };
      window.scrollTo(0, 0);
    };
    await render();
  }
  function anwZeile(w, a, i, pos) {
    const frei = !a.partnerId && !a.teamId && !!a.name;
    return `<div class="tb-anw" data-anw="${a.id}">
      <div class="tb-anw1"><select data-af="wer" aria-label="Wer">${personOptionen(w, a)}</select>
        <button type="button" class="icon-btn" data-anwweg="${a.id}" aria-label="Entfernen">${icon('x')}</button></div>
      ${frei ? `<input type="text" data-af="name" value="${esc(a.name.trim())}" placeholder="Name, z. B. Monteur Ali" autocomplete="off">` : ''}
      <div class="tb-anw2"><label>von<input type="time" data-af="von" value="${esc(a.von)}"></label><label>bis<input type="time" data-af="bis" value="${esc(a.bis)}"></label>
      ${pos.length ? `<label class="tb-pos">Stundenlohn<select data-af="pos"><option value="">keine Stunden</option>${pos.map((p) => `<option value="${esc(p.key)}" ${p.key === a.posKey ? 'selected' : ''}>${esc(kurz(p.text, 30))}${p.raum ? ' (' + esc(p.raum) + ')' : ''}</option>`).join('')}</select></label>
        ${a.posKey ? `<label>Std<input type="text" inputmode="decimal" data-af="std" value="${esc(a.stunden === '' ? '' : fmt(a.stunden))}" placeholder="${fmt(stundenVon({ ...a, stunden: '' })) || ''}"></label>` : ''}` : ''}</div>
    </div>`;
  }

  // ---------- PDF, nur per Klick ----------
  async function pdf(w, list, { id = '', anschrift = [] } = {}) {
    const l = sortiert(w).reverse().filter((e) => !id || e.id === id);
    const k = Kunden.byId(w.kundeId), o = k && w.objektId ? Kunden.objekt(k, w.objektId) : null;
    const werte = { projekt: w.titel || 'Projekt', objekt: Kunden.einzeilig(o?.adresse || w.address || ''), zeitraum: l.length ? (l.length === 1 ? tag(l[0].datum) : `${tag(l[0].datum)} bis ${tag(l[l.length - 1].datum)}`) : '' };
    const fotos = new Map();
    for (const e of l) { const f = await fotosAm(w, e.datum); const d = []; for (const b of f.slice(0, 3)) { try { const x = await kvGet('bild:' + b.id); if (x) d.push(x); } catch {} } fotos.set(e.id, d); }
    return Besuch.brief({
      anschrift, betreff: textVon('textTagebuchBetreff', werte), text: textVon('textTagebuchEinleitung', werte), datei: `Bautagebuch_${w.titel || 'Projekt'}${id && l[0] ? '_' + l[0].datum : ''}`,
      danach: async ({ doc, y, M, R, NAVY, platz }) => {
        for (const e of l) {
          y = await platz(y + 2, 20);
          doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(...NAVY); doc.text(tag(e.datum), M, y); y += 5.5;
          doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(30);
          const zeilen = [];
          if (e.anwesend.length) zeilen.push('Anwesend: ' + e.anwesend.map((a) => `${personName(a)}${a.von || a.bis ? ` ${a.von || '?'}–${a.bis || '?'}` : ''}${a.posKey && stundenVon(a) ? `, ${fmt(stundenVon(a))} Std` : ''}`).join('; '));
          if (e.text) zeilen.push('Gemacht: ' + e.text);
          if (e.probleme) zeilen.push('Probleme: ' + e.probleme);
          for (const z of zeilen) for (const s of String(z).split('\n')) { const ls = doc.splitTextToSize(s, R - M); y = await platz(y, 4.8 * ls.length); doc.text(ls, M, y); y += 4.8 * ls.length; }
          const f = fotos.get(e.id) || [];
          if (f.length) { y = await platz(y + 1, 33); let x = M; for (const d of f) { try { await addFit(doc, d, x, y, 42, 30, 'JPEG'); } catch (er) { console.warn(er); } x += 45; } y += 32; }
          y += 2;
        }
      },
    });
  }
  /** Als PDF: ansehen, oder an den Kunden schicken (nur per Tipp). */
  async function schicken(w, list, opt = {}) {
    const k = Kunden.byId(w.kundeId);
    const v = await sheet(opt.id ? 'Tag als PDF' : 'Bautagebuch als PDF', [{ label: 'PDF ansehen', sub: 'Zum Drucken, Speichern oder Teilen', icon: icon('file'), value: 'pdf' },
      ...(k ? [{ label: 'An den Kunden schicken', sub: 'Mail, WhatsApp oder PDF', icon: icon('user'), value: 'kunde' }] : [])]);
    if (!v) return;
    const anschrift = k ? Kunden.postanschrift(k) || Besuch.anschriftVon(k) : [];
    const f = await pdf(w, list, { id: opt.id || '', anschrift });
    if (v === 'pdf') return pdfAnsicht(f, f.name);
    const o = k && w.objektId ? Kunden.objekt(k, w.objektId) : null;
    const werte = { anrede: Kunden.briefAnrede?.(k) || 'Guten Tag,', projekt: w.titel || 'Projekt', objekt: Kunden.einzeilig(o?.adresse || w.address || '') };
    const weg = await Besuch.nachricht(window.Projekt?.nachfassEmpfaenger?.(k) || k, 'Bautagebuch an den Kunden', textVon('textTagebuchMail', werte), textVon('textTagebuchBetreff', werte), { anhang: f, datei: f.name.replace(/\.pdf$/i, ''), mail: Kunden.angebotMail?.(k), mailLabel: 'für Angebote' });
    if (!wegGilt(weg)) return;
    k.zeitleiste = [...(Array.isArray(k.zeitleiste) ? k.zeitleiste : []), { id: uid(), t: Date.now(), art: weg === 'mail' ? 'mail' : 'notiz', text: `Bautagebuch geschickt per ${Besuch.WEG_NAME?.[weg] || weg}: Projekt „${w.titel || 'Projekt'}“`, wer: werKurz() }];
    await Kunden.speichern(k); toast('Vermerkt');
  }

  return { liste, sortiert, eintragAm, anlegen, stundenVon, stundenPositionen, stundenSumme, stundenKarte, plLaden, istStunden, fotosAm, abschnitt, bearbeiten, pdf, schicken, kiOrdnen, personAus };
})();
