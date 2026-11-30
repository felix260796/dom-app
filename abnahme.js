'use strict';
/* DOM – Abnahme und Gewährleistung (v161, Runde 19 C4–C9, A11, A12). iPhone und iPad gleich, am PC dieselben Abschnitte.
 * Das Abnahmeprotokoll selbst bleibt in baustelle.js (Baustelle.abnahme); hier die Teile drumherum:
 * - Teilabnahme je Bereich: w.teilabnahmen = [{ id, datum, anwesend, raeume: [Name], bereichIds, vorbehalt, referenzFotos, unterschriftKunde, unterschriftWir, t }]
 * - Subunternehmer bei der Kundenabnahme mit abnehmen (per Tipp, gleiches Datum): w.subAbnahmen = [{ partnerId, datum, t, wer }], Zeitleiste beim Partner
 * - Gewährleistung intern je Gewerk (Vorgabe gewaehrJahre, „Gewerk: Jahre“, Sonstige), Beginn = Datum der Abnahme (für Bereiche mit Teilabnahme deren Datum).
 *   Keine Erinnerung, nur Anzeige „Gewährleistung läuft bis …“ / „abgelaufen“ (längste Frist, je Gewerk beim Antippen). Kundentext bleibt 2 Jahre.
 * - Gewährleistungsmangel: Maengel mit quelle 'gewaehr', optional m.gewerk; mangelFrist zeigt, ob die Frist für sein Gewerk noch läuft.
 * - Abnahme verweigert: Vorlage „Frist zur Abnahme setzen“ (Vorgabe textAbnahmeFrist, Platzhalter zum rechtlichen Prüfen), w.abnahmeFrist = [{ t, frist, weg, wer }]
 * - Merkliste vor der Abnahme: offene Mängel, offene Änderungswünsche, Nachträge ohne Zusage, Probleme aus dem Tagebuch, „beim nächsten Mal ansprechen“
 * - v162: nach der Abnahme Vorher/Nachher an den Kunden (vorherNachher, w.vorherNachher), nach bezahlter Schlussrechnung intern bewerten
 *   (w.kundeBewertung = { sterne, notiz, t, wer }) und „Um Bewertung bitten“ (Vorgabe bewertungLink, w.bewertungAnfrage), ohne Review Gating.
 * - To-dos (still, aus Projekt.save über planen): „Abnahmetermin vereinbaren“ (alle Schritte abgehakt) und „Schlussrechnung schreiben“
 *   (abgenommen und alle Mängel aus Baustelle/Abnahme erledigt), beide an projektWer(w). Nichts geht von selbst raus. */
window.Abnahme = (() => {
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const heute = () => iso(new Date());
  const plusTage = (n) => { const d = new Date(); d.setDate(d.getDate() + (+n || 0)); return iso(d); };
  const plusJahre = (s, n) => { const d = new Date(s + 'T12:00'); d.setFullYear(d.getFullYear() + (+n || 0)); return iso(d); };
  const tag = (s) => (s ? new Date(s + 'T12:00').toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
  const tagT = (t) => (t ? new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
  const zahl = (k, std) => { const v = vorgabe(k); return v === '' || v === null || v === undefined || !isFinite(+v) ? std : +v; };
  const ich = () => window.Kalender?.wer?.() || '';
  const meinName = () => (window.Kalender?.team?.() || []).find((p) => p.id === ich())?.name || '';
  const werKurz = () => meinName().split(' ')[0] || '';
  const firmaName = () => String(window.PL?.einstellungen?.firma || 'Dom Projektmanagement GmbH').split('\n')[0];
  const textVon = (k, werte) => vorgabeText(k, { firma: firmaName(), name: meinName(), ...werte }).replace(/\n\s*\n/g, '\n').trim();
  const wegGilt = (weg) => weg && (weg !== 'kopie' || confirm('Nachricht verschickt? Dann vermerkt DOM sie.'));
  const subName = (id) => (id ? Partner.titel?.(Partner.byId(id)) || Partner.byId(id)?.firma || 'Subunternehmer' : '');
  const kurz = (s, n = 70) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const abgenommen = (w) => !!w?.abnahme?.unterschriftKunde;
  async function kZeitleiste(k, text, art = 'notiz') {
    if (!k) return;
    k.zeitleiste = [...(Array.isArray(k.zeitleiste) ? k.zeitleiste : []), { id: uid(), t: Date.now(), art, text, wer: werKurz() }];
    await Kunden.speichern(k);
  }

  // ---------- Teilabnahmen ----------
  const teile = (w) => (Array.isArray(w?.teilabnahmen) ? w.teilabnahmen : []);
  /** Beginn der Gewährleistung für einen Bereich: Teilabnahme mit Unterschrift, sonst die ganze Abnahme. '' = noch nicht abgenommen. */
  function startFuer(w, bereichId) {
    const t = teile(w).filter((x) => x.unterschriftKunde && x.datum && (x.bereichIds || []).includes(bereichId)).map((x) => x.datum).sort()[0];
    return t || (abgenommen(w) ? w.abnahme.datum || '' : '');
  }

  // ---------- Gewährleistung je Gewerk (C7) ----------
  /** Jahre für ein Gewerk aus der Vorgabe gewaehrJahre („Gewerk: Jahre“, „Sonstige“ für den Rest). Standard 2. */
  function jahreFuer(name) {
    const m = {};
    for (const z of [].concat(vorgabe('gewaehrJahre') || [])) { const t = String(z).match(/^\s*(.+?)\s*[:=]\s*([\d.,]+)/); if (t) m[t[1].toLowerCase()] = parseFloat(t[2].replace(',', '.')); }
    const n = m[String(name || '').toLowerCase()] ?? m.sonstige ?? m.sonstiges;
    return n > 0 ? n : 2;
  }
  /** Gewerke des gewählten Angebots (wie die Vergabe): [{ g, name, raeume, partnerIds }]. Ohne Angebot ein Eintrag „Sonstige“. */
  async function gewerke(w, list) {
    let l = [];
    try { await window.Angebot?._intern.preisliste(); l = window.Projekt?.vergabeGewerke?.(w, list) || []; } catch (e) { console.warn('Gewerke', e); }
    const out = l.map((e) => ({ g: e.g, name: e.name, raeume: e.raeume || [], partnerIds: [...new Set([e.v?.stand === 'vergeben' ? e.v.partnerId : '', ...e.zeilen.map((z) => z.sub?.partnerId)].filter(Boolean))] }));
    return out.length ? out : [{ g: '', name: 'Sonstige', raeume: (list || []).map((r) => r.id), partnerIds: [] }];
  }
  /** → null (noch nicht abgenommen) oder { start, bis, laeuft, gewerke: [{ g, name, jahre, start, bis, laeuft, partnerIds }] } */
  async function gewaehr(w, list) {
    if (!abgenommen(w) && !teile(w).some((x) => x.unterschriftKunde)) return null;
    const h = heute(), out = [];
    for (const e of await gewerke(w, list)) {
      const jahre = jahreFuer(e.name);
      const st = [...new Set((e.raeume.length ? e.raeume : [''] ).map((id) => startFuer(w, id)).filter(Boolean))].sort();
      if (!st.length) continue;
      const bis = st.map((s) => plusJahre(s, jahre)).sort().pop();
      out.push({ g: e.g, name: e.name, jahre, start: st[0], bis, laeuft: bis >= h, partnerIds: e.partnerIds, raeume: e.raeume });
    }
    if (!out.length) return null;
    const bis = out.map((x) => x.bis).sort().pop();
    return { start: out.map((x) => x.start).sort()[0], bis, laeuft: bis >= h, gewerke: out };
  }
  /** Frist für einen Mangel: Gewerk von Hand (m.gewerk), sonst das Gewerk seines Subs, sonst des Bereichs, sonst die längste. → { name, bis, laeuft } | null */
  function mangelFrist(gw, m) {
    if (!gw || !m) return null;
    const l = gw.gewerke;
    let kand = m.gewerk ? l.filter((x) => x.g === m.gewerk || x.name === m.gewerk) : [];
    if (!kand.length && m.partnerId) kand = l.filter((x) => x.partnerIds.includes(m.partnerId));
    if (!kand.length && m.bereichId) kand = l.filter((x) => x.raeume.includes(m.bereichId));
    if (!kand.length) kand = l;
    const x = [...kand].sort((a, b) => a.bis.localeCompare(b.bis)).pop();
    return { name: kand.length === 1 || m.gewerk ? x.name : '', bis: x.bis, laeuft: x.bis >= heute() };
  }
  const fristText = (f) => (f ? `Gewährleistung${f.name ? ' ' + f.name : ''} ${f.laeuft ? 'läuft bis' : 'abgelaufen am'} ${tag(f.bis)}` : '');

  /** Zeile in der Projekt-Übersicht (nach der Abnahme): läuft bis / abgelaufen, Antippen zeigt je Gewerk, „Gewährleistungsmangel“. */
  async function zeile(el, w, list) {
    if (!el) return;
    const gw = await gewaehr(w, list);
    if (!gw) { el.innerHTML = ''; return; }
    const offen = window.Maengel ? Maengel.offen(w).filter((m) => m.quelle === 'gewaehr').length : 0;
    el.innerHTML = `<div class="card gw-karte${gw.laeuft ? '' : ' ab'}">
      <button type="button" class="gw-z" id="gwZeile">${icon('check')}<span><b>${gw.laeuft ? `Gewährleistung läuft bis ${esc(tag(gw.bis))}` : `Gewährleistung abgelaufen am ${esc(tag(gw.bis))}`}</b>
        <small>${esc(`ab Abnahme am ${tag(gw.start)} · ${gw.gewerke.length === 1 ? `${gw.gewerke[0].jahre} Jahre` : 'je Gewerk antippen'}${offen ? ` · ${offen} ${offen === 1 ? 'Gewährleistungsmangel' : 'Gewährleistungsmängel'} offen` : ''}`)}</small></span>${icon('chevron', 'pc-chev')}</button>
      <button type="button" class="btn secondary small" id="gwMangel">${icon('plus')} Gewährleistungsmangel aufnehmen</button></div>`;
    $('#gwZeile', el).onclick = () => sheet('Gewährleistung je Gewerk (intern)', gw.gewerke.map((x) => ({
      label: `${x.name}: ${x.laeuft ? 'läuft bis' : 'abgelaufen am'} ${tag(x.bis)}`, sub: `${x.jahre} ${x.jahre === 1 ? 'Jahr' : 'Jahre'} ab ${tag(x.start)}${x.partnerIds.length ? ' · ' + x.partnerIds.map(subName).join(', ') : ''}`,
      icon: icon(x.laeuft ? 'check' : 'x'), color: x.laeuft ? '#2f8a57' : '#8a8f98', value: null })));
    $('#gwMangel', el).onclick = () => Maengel.bearbeiten(w, list, null, () => Projekt.view(), { quelle: 'gewaehr', frist: '' });
  }

  // ---------- Merkliste vor der Abnahme (A11) ----------
  /** → [{ art, text, sub }] */
  async function merkliste(w, list) {
    const out = [];
    const bn = (id) => (id ? (list || []).find((r) => r.id === id)?.room || '' : '');
    if (window.Maengel) {
      for (const m of Maengel.offen(w)) out.push({ art: 'Mangel', text: m.text, sub: [bn(m.bereichId), m.partnerId ? subName(m.partnerId) : '', m.frist ? `Frist ${tag(m.frist)}` : ''].filter(Boolean).join(' · ') });
      for (const a of Maengel.aenderungen(w).filter((x) => x.status === 'offen')) out.push({ art: 'Änderungswunsch', text: a.text, sub: [bn(a.bereichId), 'noch kein Nachtrag'].filter(Boolean).join(' · ') });
    }
    try {
      if (window.Nachtrag && window.AngebotDaten?.nachtraege) for (const a of await AngebotDaten.nachtraege(w)) {
        const f = Nachtrag.fehlt?.(a); if (!f || a.status === 'abgesagt') continue;
        out.push({ art: 'Nachtrag ohne Zusage', text: `${AngebotDaten.nr(a, w)} ${a.titel || ''}`.trim(), sub: Nachtrag.fehltText?.(a) || 'Zusage fehlt' });
      }
    } catch (e) { console.warn('Nachträge', e); }
    const tb = Array.isArray(w.tagebuch) ? w.tagebuch : [];
    for (const e of tb) if (String(e?.probleme || '').trim() && !e.angesprochen) out.push({ art: 'Problem aus dem Tagebuch', text: String(e.probleme).replace(/\n+/g, '; '), sub: tag(e.datum) });
    if (window.Maengel) for (const x of Maengel.ansprechenListe(w)) {
      if (x.art !== 'tagebuch' || out.some((y) => y.art === 'Problem aus dem Tagebuch' && y.sub === tag(x.datum))) continue;
      out.push({ art: 'Beim nächsten Mal ansprechen', text: x.text, sub: tag(x.datum) });
    }
    return out;
  }
  async function merkHtml(w, list, offen = false) {
    const l = await merkliste(w, list);
    if (!l.length) return '<p class="hint ab-merk-leer">Merkliste vor der Abnahme: nichts offen.</p>';
    return `<details class="card ab-merk" ${offen ? 'open' : ''}><summary><b>Merkliste vor der Abnahme</b><span class="count">${l.length}</span></summary>
      ${l.map((x) => `<div class="ab-mz"><small>${esc(x.art)}${x.sub ? ' · ' + esc(x.sub) : ''}</small><span>${esc(x.text || '')}</span></div>`).join('')}</details>`;
  }

  // ---------- Subunternehmer mit abnehmen (C6) ----------
  /** Fenster mit Haken je beteiligtem Sub (noch nicht abgenommen). Per Tipp, gleiches Datum wie die Kundenabnahme. */
  async function subsAnbieten(w, datum) {
    let ids = []; try { ids = [...(window.Projekt?.subBeteiligt?.(w) || [])]; } catch {}
    const schon = new Set((w.subAbnahmen || []).map((x) => x.partnerId));
    ids = ids.filter((id) => Partner.byId(id) && !schon.has(id));
    if (!ids.length) return false;
    const wahl = await new Promise((res) => {
      const bg = document.createElement('div'); bg.className = 'sheet-bg';
      bg.innerHTML = `<div class="sheet sa-ab" role="dialog" aria-label="Subunternehmer abnehmen"><div class="sheet-h"><b>Subunternehmer ebenfalls abnehmen?</b><button class="icon-btn" data-zu aria-label="Schließen">${icon('x')}</button></div>
        <div class="kform" style="padding:0 16px 16px"><p class="hint" style="margin-top:0">Gleiches Datum wie beim Kunden: ${esc(tag(datum))}. Wird beim Subunternehmer vermerkt, nichts wird verschickt.</p>
          ${ids.map((id) => `<label class="chk"><input type="checkbox" data-sab="${id}" checked> ${esc(subName(id))}</label>`).join('')}
          <button class="btn block" id="sabOk" style="margin-top:12px">${icon('check')} Abnehmen</button>
          <button class="btn secondary block" id="sabNein" style="margin-top:8px">Nicht jetzt</button></div></div>`;
      document.body.appendChild(bg); requestAnimationFrame(() => bg.classList.add('on'));
      const zu = (v) => { bg.remove(); res(v); };
      bg.onclick = (e) => { if (e.target === bg || e.target.closest('[data-zu]')) zu(null); };
      $('#sabNein', bg).onclick = () => zu(null);
      $('#sabOk', bg).onclick = () => zu($$('[data-sab]', bg).filter((x) => x.checked).map((x) => x.dataset.sab));
    });
    if (!wahl?.length) return false;
    w.subAbnahmen = [...(w.subAbnahmen || []).filter((x) => !wahl.includes(x.partnerId)), ...wahl.map((partnerId) => ({ partnerId, datum, t: Date.now(), wer: werKurz() }))];
    await Projekt.save(w);
    for (const id of wahl) { try { await Projekt._intern.saZeitleiste(Partner.byId(id), `Abnahme am ${tag(datum)}: Projekt „${w.titel || 'Projekt'}“ abgenommen`); } catch (e) { console.warn(e); } }
    toast(wahl.length === 1 ? `${subName(wahl[0])} abgenommen` : `${wahl.length} Subunternehmer abgenommen`);
    return true;
  }

  // ---------- Frist zur Abnahme setzen (C9) ----------
  function fristFrage() {
    return new Promise((res) => {
      const bg = document.createElement('div'); bg.className = 'sheet-bg';
      bg.innerHTML = `<div class="sheet" role="dialog" aria-label="Frist zur Abnahme"><div class="sheet-h"><b>Frist zur Abnahme setzen</b><button class="icon-btn" data-zu aria-label="Schließen">${icon('x')}</button></div>
        <div class="kform" style="padding:0 16px 16px"><p class="hint" style="margin-top:0">Für den Fall, dass der Kunde die Abnahme ohne Angabe von Mängeln verweigert. Der Text ist ein Platzhalter, bitte rechtlich prüfen lassen (Einstellungen › Abläufe & Listen).</p>
          <label for="afD">Abnahme bis</label><input type="date" id="afD" value="${plusTage(zahl('abnahmeFristTage', 14))}" min="${heute()}">
          <button class="btn block" id="afOk" style="margin-top:14px">${icon('check')} Weiter zum Text</button></div></div>`;
      document.body.appendChild(bg); requestAnimationFrame(() => bg.classList.add('on'));
      const zu = (v) => { bg.remove(); res(v); };
      bg.onclick = (e) => { if (e.target === bg || e.target.closest('[data-zu]')) zu(null); };
      $('#afOk', bg).onclick = () => zu($('#afD', bg).value || null);
    });
  }
  async function fristSetzen(w, list, fertig) {
    const k = Kunden.byId(w.kundeId); if (!k) return toast('Bitte zuerst einen Kunden zuordnen.');
    const frist = await fristFrage(); if (!frist) return;
    const o = w.objektId ? Kunden.objekt(k, w.objektId) : null;
    const f = window.Fortschritt?.kurz(w);
    const werte = { anrede: Kunden.briefAnrede?.(k) || 'Guten Tag,', projekt: w.titel || 'Projekt', objekt: Kunden.einzeilig(o?.adresse || w.address || ''), frist: tag(frist),
      fertig: tag((w.verlauf || []).filter((v) => v?.st === 'fertig').map((v) => iso(new Date(v.t))).pop() || heute()), leistungen: f ? `${f.fertig} von ${f.n} Leistungen` : '' };
    const weg = await Besuch.nachricht(window.Projekt?.nachfassEmpfaenger?.(k) || k, 'Frist zur Abnahme setzen', textVon('textAbnahmeFrist', werte), textVon('textAbnahmeFristBetreff', werte),
      { mail: Kunden.angebotMail?.(k), mailLabel: 'für Angebote', anschrift: Kunden.postanschrift?.(k) || Besuch.anschriftVon(k), datei: `Frist_zur_Abnahme_${w.titel || 'Projekt'}` });
    if (!wegGilt(weg)) return;
    w.abnahmeFrist = [...(Array.isArray(w.abnahmeFrist) ? w.abnahmeFrist : []), { t: Date.now(), frist, weg, wer: werKurz() }];
    await Projekt.save(w);
    try { await kZeitleiste(k, `Frist zur Abnahme gesetzt bis ${tag(frist)} per ${Besuch.WEG_NAME?.[weg] || weg}: Projekt „${w.titel || 'Projekt'}“`, weg === 'mail' ? 'mail' : 'notiz'); } catch (e) { console.warn(e); }
    toast('Vermerkt');
    if (fertig) fertig();
  }

  // ---------- Teil unter dem Abnahmeprotokoll im Projekt ----------
  /** Teilabnahmen, Subs, Frist zur Abnahme, Merkliste. el = Platz im Abschnitt Abnahme (baustelle.js). */
  async function extras(el, w, list, neu) {
    if (!el) return;
    const ab = abgenommen(w), mehr = (list || []).length > 1;
    const tl = teile(w);
    const subs = w.subAbnahmen || [];
    let bet = []; try { bet = [...(window.Projekt?.subBeteiligt?.(w) || [])].filter((id) => Partner.byId(id)); } catch {}
    const fehlen = bet.filter((id) => !subs.some((x) => x.partnerId === id));
    const af = (Array.isArray(w.abnahmeFrist) ? w.abnahmeFrist : []).slice(-1)[0];
    el.innerHTML = `
      ${tl.length ? `<div class="docs ab-teile">${tl.map((x) => `<button class="doc" data-teil="${x.id}"><span class="d-ico ${x.unterschriftKunde ? 'navy' : 'grey'}">${icon('check')}</span><span class="d-t"><b>Teilabnahme ${esc((x.raeume || []).join(', ') || '')}</b><span>${x.unterschriftKunde ? `Abgenommen am ${esc(tag(x.datum))}` : 'noch nicht unterschrieben'}</span></span>${icon('chevron', 'pc-chev')}</button>`).join('')}</div>` : ''}
      ${mehr && !ab ? `<button type="button" class="link-add" id="abTeil">${icon('plus')} Teilabnahme (nur einzelne Bereiche)</button>` : ''}
      ${ab && subs.length ? `<p class="hint ab-subs">Subunternehmer abgenommen: ${subs.map((x) => `${esc(subName(x.partnerId))} (${esc(tag(x.datum))})`).join(', ')}</p>` : ''}
      ${ab && fehlen.length ? `<button type="button" class="link-add" id="abSubs">${icon('users')} Subunternehmer ebenfalls abnehmen (${fehlen.length})</button>` : ''}
      ${!ab ? `${af ? `<p class="hint ab-frist">Frist zur Abnahme gesetzt bis ${esc(tag(af.frist))} (per ${esc(Besuch.WEG_NAME?.[af.weg] || af.weg)}, ${esc(tagT(af.t))})</p>` : ''}
        <button type="button" class="link-add" id="abFrist">${icon('calendar')} Kunde nimmt nicht ab? Frist zur Abnahme setzen</button>
        <div id="abMerk"></div>` : ''}
      <div id="abNach"></div>`;
    const zur = () => (neu ? neu() : Projekt.view());
    $$('[data-teil]', el).forEach((b) => (b.onclick = () => Baustelle.abnahme(w, list, zur, { teilId: b.dataset.teil })));
    if ($('#abTeil', el)) $('#abTeil', el).onclick = () => Baustelle.abnahme(w, list, zur, { teil: true });
    if ($('#abSubs', el)) $('#abSubs', el).onclick = async () => { if (await subsAnbieten(w, w.abnahme.datum || heute())) zur(); };
    if ($('#abFrist', el)) $('#abFrist', el).onclick = () => fristSetzen(w, list, zur).catch((e) => { console.error(e); toast('Ging nicht: ' + e.message, 4000); });
    if ($('#abMerk', el)) $('#abMerk', el).innerHTML = await merkHtml(w, list);
    if (window.Abnahme.nachAbnahme) await Abnahme.nachAbnahme($('#abNach', el), w, list, zur); // v162
  }

  // ---------- To-dos (aus Projekt.save) ----------
  const geprueft = new Set();
  async function todoZu(schluessel) {
    if (!window.Todos) return;
    try { await Todos.laden(); for (const t of Todos.liste()) if (!t.erledigt && t.schluessel === schluessel) await Todos.erledigen(t.id); } catch (e) { console.warn('To-do', e); }
  }
  /** A11: alle Schritte abgehakt → „Abnahmetermin vereinbaren“. A12: abgenommen und alle Mängel aus Baustelle/Abnahme erledigt → „Schlussrechnung schreiben“. */
  async function planen(w) {
    if (!window.Todos || !w?.id) return;
    const st = window.Projekt?.norm?.(w.status) ?? w.status;
    const kName = Kunden.name?.(Kunden.byId(w.kundeId)) || w.customer || '';
    const was = [w.titel, kName].filter(Boolean).join(', ');
    const wer = window.Projekt?.projektWer?.(w) || '';
    const bezug = { kundeId: w.kundeId || '', vorgangId: w.id };
    const sA = `abnahmeTermin:${w.id}`, sS = `schlussrechnung:${w.id}`;
    const f = window.Fortschritt?.kurz(w);
    if (['', 'fertig'].includes(st) && f && f.n && f.fertig === f.n && !abgenommen(w) && !geprueft.has(sA)) {
      geprueft.add(sA);
      await Todos.anlegen({ text: `Abnahmetermin vereinbaren${was ? ': ' + was : ''}`, prio: 'mittel', faellig: plusTage(zahl('abnahmeTerminTage', 2)), wer, bezug, art: 'abnahmeTermin', schluessel: sA });
    }
    if (abgenommen(w) && !geprueft.has('zu:' + sA)) { geprueft.add('zu:' + sA); await todoZu(sA); }
    const mOffen = window.Maengel ? Maengel.offen(w).filter((m) => m.quelle !== 'gewaehr').length : 0;
    if (['', 'fertig'].includes(st) && abgenommen(w) && !mOffen && !geprueft.has(sS)) {
      geprueft.add(sS);
      await Todos.anlegen({ text: `Schlussrechnung schreiben${was ? ': ' + was : ''}`, prio: 'hoch', faellig: heute(), wer, bezug, art: 'schlussrechnung', schluessel: sS });
    }
    if (['rechnung', 'bezahlt'].includes(st) && !geprueft.has('zu:' + sS)) { geprueft.add('zu:' + sS); await todoZu(sS); }
  }

  // ---------- v162: nach der Abnahme Vorher/Nachher an den Kunden (C10) ----------
  /** Paare je Bereich (Fotowelt, v159), nur mit Vorher UND Nachher. → [{ name, vorher, nachher }] */
  async function paare(w, list) {
    if (!window.Fotowelt) return [];
    const { bilder } = await Fotowelt.laden(w);
    return Fotowelt.gruppen(w, list, bilder || []).filter((g) => g.vorher && g.nachher).map((g) => ({ name: g.name, vorher: g.vorher, nachher: g.nachher }));
  }
  async function vorherNachher(w, list, fertig) {
    const k = Kunden.byId(w.kundeId); if (!k) return toast('Bitte zuerst einen Kunden zuordnen.');
    const pp = await paare(w, list);
    if (!pp.length) return toast('Noch kein Vorher/Nachher-Paar. Im Reiter Baustelle unter Fotos ein Vorher- und ein Nachher-Foto festlegen.', 5000);
    const werte = { anrede: Kunden.briefAnrede?.(k) || 'Guten Tag,', projekt: w.titel || 'Projekt', anzahl: String(pp.length) };
    const text = textVon('textVorherNachher', werte), betreff = textVon('textVorherNachherBetreff', werte) || 'Vorher und nachher';
    const daten = new Map();
    for (const p of pp) for (const b of [p.vorher, p.nachher]) if (!daten.has(b.id)) daten.set(b.id, (await kvGet('bild:' + b.id)) || b.thumb || '');
    const datei = `Vorher_Nachher_${(w.titel || 'Projekt').replace(/[^\wäöüÄÖÜß-]+/g, '_').slice(0, 40)}`;
    let pdf;
    try {
      pdf = await Besuch.brief({ anschrift: Kunden.postanschrift?.(k) || Besuch.anschriftVon(k), betreff, text, datei, danach: async ({ doc, y, M, platz }) => {
        const bw = 82, bh = 61;
        for (const p of pp) {
          y = await platz(y + 2, bh + 14);
          doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(30); doc.text(String(p.name), M, y); y += 5;
          doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(110); doc.text('Vorher', M, y); doc.text('Nachher', M + bw + 6, y); y += 2;
          for (const [i, b] of [p.vorher, p.nachher].entries()) { const d = daten.get(b.id); if (d) { try { await addFit(doc, d, M + i * (bw + 6), y, bw, bh, 'JPEG'); } catch (e) { console.warn(e); } } }
          y += bh + 6;
        }
      } });
    } catch (e) { console.error(e); return toast('PDF ging nicht: ' + (e.message || e), 5000); }
    const jpgs = [];
    for (const [i, p] of pp.entries()) for (const [art, b] of [['vorher', p.vorher], ['nachher', p.nachher]]) {
      const d = daten.get(b.id); if (!d) continue;
      try { const bl = await (await fetch(d)).blob(); jpgs.push(new File([bl], `${i + 1}_${String(p.name).replace(/[^\wäöüÄÖÜß-]+/g, '_')}_${art}.jpg`, { type: bl.type || 'image/jpeg' })); } catch {}
    }
    const weg = await Besuch.nachricht(window.Projekt?.nachfassEmpfaenger?.(k) || k, 'Vorher/Nachher an den Kunden', text, betreff, { anhang: pdf, zusatz: jpgs, datei, mail: Kunden.angebotMail?.(k), mailLabel: 'für Angebote' });
    if (!wegGilt(weg)) return;
    w.vorherNachher = [...(Array.isArray(w.vorherNachher) ? w.vorherNachher : []), { t: Date.now(), weg, wer: werKurz(), paare: pp.length }];
    await Projekt.save(w);
    try { await kZeitleiste(k, `Vorher/Nachher geschickt per ${Besuch.WEG_NAME?.[weg] || weg}: Projekt „${w.titel || 'Projekt'}“, ${pp.length} ${pp.length === 1 ? 'Bereich' : 'Bereiche'}`, weg === 'mail' ? 'mail' : 'notiz'); } catch (e) { console.warn(e); }
    toast('Vermerkt');
    if (fertig) fertig();
  }
  /** Unter dem Abnahmeprotokoll, sobald abgenommen: „Vorher/Nachher an den Kunden“ (nur per Tipp). */
  async function nachAbnahme(el, w, list, zur) {
    if (!el) return;
    if (!abgenommen(w)) { el.innerHTML = ''; return; }
    const n = (await paare(w, list).catch(() => [])).length, z = (w.vorherNachher || []).slice(-1)[0];
    el.innerHTML = `<button type="button" class="btn secondary small" id="abVn" style="margin-top:8px">${icon('image')} Vorher/Nachher an den Kunden</button>
      <p class="hint ab-vn">${n ? `${n} ${n === 1 ? 'Paar' : 'Paare'} aus den Fotos` : 'Noch kein Paar: unter Fotos ein Vorher- und ein Nachher-Foto festlegen'}${z ? ` · zuletzt geschickt am ${esc(tagT(z.t))} per ${esc(Besuch.WEG_NAME?.[z.weg] || z.weg)}` : ''}</p>`;
    $('#abVn', el).onclick = () => vorherNachher(w, list, zur).catch((e) => { console.error(e); toast('Ging nicht: ' + e.message, 4000); });
  }

  // ---------- v162: Bewertung (C11), KEIN Review Gating ----------
  /** Schlussrechnung gültig und bezahlt? */
  async function schlussBezahlt(w) {
    if (!window.Rechnung) return false;
    await Rechnung.laden();
    return Rechnung.fuerProjekt(w.id).some((r) => r.art === 'schluss' && Rechnung.gilt(r) && r.bezahlt && !r.storniert);
  }
  /** Karte in der Projekt-Übersicht nach Zahlungseingang der Schlussrechnung: erst intern bewerten, dann „Um Bewertung bitten“.
   *  Die interne Bewertung entscheidet NICHT, ob der Knopf erscheint (kein Review Gating): er steht immer da, sobald ein Link eingetragen ist. */
  async function bewertungKarte(el, w) {
    if (!el) return;
    const st = window.Projekt?.norm?.(w.status) ?? w.status;
    if (!['fertig', 'rechnung', 'bezahlt'].includes(st) || !(await schlussBezahlt(w))) { el.innerHTML = ''; return; }
    const kb = w.kundeBewertung || {}, link = String(vorgabe('bewertungLink') || '').trim(), z = (w.bewertungAnfrage || []).slice(-1)[0];
    el.innerHTML = `<div class="card kform kb-karte">
      <b class="kb-h">Wie lief das Projekt? (intern)</b>
      <span class="sp-sterne gross kb-sterne">${[1, 2, 3, 4, 5].map((i) => `<i class="${i <= (+kb.sterne || 0) ? 'an' : ''}" data-kbs="${i}">★</i>`).join('')}</span>
      <input type="text" id="kbNotiz" value="${esc(kb.notiz || '')}" placeholder="Notiz (optional, nur intern)" autocomplete="off">
      <p class="hint" style="margin:4px 0 8px">Nur für euch. Ob du den Kunden um eine Bewertung bittest, entscheidest du selbst, unabhängig von den Sternen.</p>
      ${link ? `<button type="button" class="btn block" id="kbBitte">${icon('sparkle')} Um Bewertung bitten</button>`
        : `<p class="hint kb-fehlt">Für „Um Bewertung bitten“ fehlt der Google-Bewertungslink: Einstellungen › Abläufe & Listen › Abnahme und Gewährleistung › Google-Bewertungslink.</p>`}
      ${z ? `<p class="hint kb-zul" style="margin:6px 0 0">Gebeten am ${esc(tagT(z.t))} per ${esc(Besuch.WEG_NAME?.[z.weg] || z.weg)}</p>` : ''}</div>`;
    const sichern = async () => { w.kundeBewertung = { sterne: +kb.sterne || 0, notiz: $('#kbNotiz', el).value.trim(), t: Date.now(), wer: werKurz() }; await Projekt.save(w); };
    $$('[data-kbs]', el).forEach((i) => (i.onclick = async () => { kb.sterne = +i.dataset.kbs; await sichern(); bewertungKarte(el, w); }));
    $('#kbNotiz', el).onchange = () => sichern();
    if ($('#kbBitte', el)) $('#kbBitte', el).onclick = () => bewertungBitten(w, () => bewertungKarte(el, w)).catch((e) => { console.error(e); toast('Ging nicht: ' + e.message, 4000); });
  }
  async function bewertungBitten(w, fertig) {
    const k = Kunden.byId(w.kundeId); if (!k) return toast('Bitte zuerst einen Kunden zuordnen.');
    const link = String(vorgabe('bewertungLink') || '').trim(); if (!link) return toast('Bitte zuerst den Google-Bewertungslink in den Einstellungen eintragen.', 4000);
    const werte = { anrede: Kunden.briefAnrede?.(k) || 'Guten Tag,', projekt: w.titel || 'Projekt', link };
    const weg = await Besuch.nachricht(window.Projekt?.nachfassEmpfaenger?.(k) || k, 'Um Bewertung bitten', textVon('textBewertungBitte', werte), textVon('textBewertungBetreff', werte),
      { mail: Kunden.angebotMail?.(k), mailLabel: 'für Angebote', anschrift: Kunden.postanschrift?.(k) || Besuch.anschriftVon(k), datei: `Bewertung_${w.titel || 'Projekt'}` });
    if (!wegGilt(weg)) return;
    w.bewertungAnfrage = [...(Array.isArray(w.bewertungAnfrage) ? w.bewertungAnfrage : []), { t: Date.now(), weg, wer: werKurz() }];
    await Projekt.save(w);
    try { await kZeitleiste(k, `Um Bewertung gebeten per ${Besuch.WEG_NAME?.[weg] || weg}: Projekt „${w.titel || 'Projekt'}“`, weg === 'mail' ? 'mail' : 'notiz'); } catch (e) { console.warn(e); }
    toast('Vermerkt');
    if (fertig) fertig();
  }

  return { teile, startFuer, jahreFuer, gewerke, gewaehr, mangelFrist, fristText, zeile, merkliste, merkHtml, subsAnbieten, fristSetzen, extras, planen, abgenommen, paare, vorherNachher, nachAbnahme, schlussBezahlt, bewertungKarte, bewertungBitten };
})();
