'use strict';
/* DOM – Baustelle vorbereiten (v153, Runde 19 A6/A7): Material „von uns“ bestellen und Subunternehmer an ihren Einsatz erinnern.
 * Material: Zeilen des gewählten Angebots mit unserem Material (z.kalk.mat > 0, nicht vom Sub), Bestellliste änderbar, Lieferant wählen,
 *   Bestellung per Klick über Besuch.nachricht (Mail, WhatsApp, PDF), danach ein Eintrag in w.bestellungen (wie „Bestellung eintragen“, baustelle.js)
 *   mit { positionen, material: true, weg }. To-do „Material bestellen: <Projekt>“ (schluessel material:<w>), sobald der Baustart steht.
 * Sub-Erinnerungen: je Einsatz (w.bauplan mit partnerId, sonst vergebene/beauftragte Subs zum Baustart) To-dos eine Woche vorher und am Vortag
 *   (schluessel subErin:<w>:<partner>:<einsatz>:woche|vortag). Gesendet: w.subErinnerungen [{ partnerId, einsatzId, art, von, t, weg, antwort }].
 *   Nach der Vortags-Erinnerung ohne Antwort → gelb (erinOffen).
 * Nichts geht von selbst raus. Baut auf core.js, app.js, projekt.js, todos.js, besuch.js, baustelle.js auf. */
window.Vorbereiten = (() => {
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const heute = () => iso(new Date());
  const plus = (s, n) => { const d = new Date(s + 'T12:00'); d.setDate(d.getDate() + n); return iso(d); };
  const tageBis = (s) => (s ? Math.round((new Date(s + 'T12:00') - new Date(heute() + 'T12:00')) / 864e5) : null);
  /** Werktag davor (Sa/So fallen weg). */
  const werktagVor = (s) => { const d = new Date(s + 'T12:00'); do d.setDate(d.getDate() - 1); while (!(d.getDay() % 6)); return iso(d); };
  const tag = (s) => (s ? new Date(s + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' }) : '');
  const datum = (s) => (s ? new Date(s + 'T12:00').toLocaleDateString('de-DE') : '');
  const zahl = (k, std) => { const v = vorgabe(k); return v === '' || v === null || v === undefined || !isFinite(+v) ? std : +v; };
  const firmaName = () => String(window.PL?.einstellungen?.firma || 'Dom Projektmanagement GmbH').split('\n')[0];
  const meinName = () => (window.Kalender?.team?.() || []).find((p) => p.id === window.Kalender?.wer?.())?.name || '';
  const textVon = (k, werte) => vorgabeText(k, { firma: firmaName(), name: meinName(), ...werte }).replace(/\n\s*\n/g, '\n').trim();
  const wegGilt = (weg) => weg && (weg !== 'kopie' || confirm('Nachricht verschickt? Dann vermerkt DOM sie.'));
  const hallo = (p) => (String(p?.inhaber || '').trim() ? `Hallo ${String(p.inhaber).trim()},` : 'Guten Tag,');
  const objektVon = (w) => { const k = Kunden.byId(w.kundeId); return k && w.objektId ? Kunden.objekt(k, w.objektId) : null; };
  const adresseVon = (w) => Kunden.einzeilig(objektVon(w)?.adresse || w.address || '');
  const laufend = (w) => ['geplant', ''].includes(Projekt.norm(w?.status));

  // ---------- A6: Material „von uns“ ----------
  /** Zeilen des Angebots mit unserem Material: { text, menge, einheit, g, raum }. Bedarf und Alternative zählen nicht,
   *  Material vom Sub (z.kalk.matSub) und Gewerke, die ohne unser Material an einen Sub vergeben sind, fallen weg. */
  function matZeilen(w, list) {
    const A = window.Angebot?._intern; if (!A?.summen) return [];
    const out = [];
    for (const r of (list || []).filter((x) => x?.angebot?.positionen?.length)) {
      let zs = []; try { zs = A.summen(r.angebot.positionen, r.angebot.kalk).zeilen; } catch { continue; }
      for (const z of zs) {
        if (['bedarf', 'alternativ'].includes(z.art)) continue;
        const K = z.kalk || {};
        if (!(+K.mat > 0) || K.matSub) continue;
        const g = A.untertitelVon ? A.untertitelVon(z) : '', v = w?.vergabe?.[g];
        if (v && Projekt.vergabeStand?.(v) === 'vergeben' && !v.selbst && v.partnerId && !(+v.mat > 0)) continue;
        out.push({ text: String(z.it?.text || z.frei?.text || 'Material'), menge: +z.menge || 0, einheit: String(z.it?.einheit || z.frei?.einheit || ''), g, raum: r.room || '' });
      }
    }
    return out;
  }
  const bestellt = (w) => (w?.bestellungen || []).length > 0;
  const mitLiefertermin = (w) => (w?.bestellungen || []).some((b) => b.liefertermin);
  /** Lieferdatum: Baustart minus Vorgabe materialVorlaufTage, auf den Werktag davor, nie vor heute. */
  function lieferVorschlag(w) {
    if (!w.baustart) return '';
    let d = plus(w.baustart, -zahl('materialVorlaufTage', 3));
    if (!(new Date(d + 'T12:00').getDay() % 6)) d = werktagVor(d);
    return d < heute() ? heute() : d;
  }
  /** Knapp: Baustart in höchstens Vorgabe materialKnappTage Tagen, Material von uns nötig, keine Bestellung mit Liefertermin. */
  function matKnapp(w, list) {
    if (!laufend(w) || !w.baustart || mitLiefertermin(w)) return false;
    const t = tageBis(w.baustart);
    return t <= zahl('materialKnappTage', 7) && t >= 0 && matZeilen(w, list).length > 0;
  }

  /** Seite „Material bestellen“: Bestellliste aus dem Angebot (änderbar), Lieferant, Liefertermin, Senden per Klick. */
  async function bestellliste(w, zurueck) {
    if (typeof w === 'string') w = state.wohnung?.id === w ? state.wohnung : await kvGet('wohnung:' + w);
    if (!w) return toast('Projekt nicht gefunden.');
    await window.Angebot?._intern.preisliste();
    const list = await Projekt.raeume(w);
    zurueck ||= async () => { await Projekt.oeffnen(w.id); };
    // gleiche Zeilen zusammenfassen
    const rows = [];
    for (const z of matZeilen(w, list)) {
      const da = rows.find((r) => r.text === z.text && r.einheit === z.einheit);
      if (da) da.menge = Math.round((da.menge + z.menge) * 100) / 100; else rows.push({ text: z.text, menge: z.menge, einheit: z.einheit });
    }
    if (!rows.length) rows.push({ text: '', menge: 1, einheit: 'Stück' });
    const alle = (window.Partner?.liste() || []).slice().sort((x, y) => (Partner.titel(x) || '').localeCompare(Partner.titel(y) || ''));
    const lief = alle.filter((p) => p.art === 'lief');
    const f = { partnerId: lief.length === 1 ? lief[0].id : '', von: '', liefertermin: lieferVorschlag(w), adresse: adresseVon(w), notiz: '' };
    const zahlText = (n) => String(Math.round((+n || 0) * 100) / 100).replace('.', ',');
    const lesen = () => {
      $$('.ml-z').forEach((el) => { const r = rows[+el.dataset.ml]; if (!r) return; r.text = $('[data-mlf="text"]', el).value.trim(); r.menge = parseFloat(String($('[data-mlf="menge"]', el).value).replace(',', '.')) || 0; r.einheit = $('[data-mlf="einheit"]', el).value.trim(); });
      f.partnerId = $('#mlLief').value; f.von = $('#mlVon').value.trim(); f.liefertermin = $('#mlDat').value; f.adresse = $('#mlAdr').value.trim(); f.notiz = $('#mlNot').value.trim();
    };
    const render = () => {
      header('Material bestellen', w.titel || Kunden.name(Kunden.byId(w.kundeId)) || '', { label: 'Zurück', fn: zurueck });
      const opt = (p) => `<option value="${p.id}" ${p.id === f.partnerId ? 'selected' : ''}>${esc(Partner.titel(p) || 'Ohne Namen')}</option>`;
      main().innerHTML = `<div class="card kform ml-karte">
          <p class="hint" style="margin-top:0">Material „von uns“ aus dem Angebot${w.baustart ? `, Baustart am ${esc(tag(w.baustart))}` : ''}. Texte und Mengen sind änderbar.</p>
          <div class="ml-l">${rows.map((r, i) => `<div class="ml-z" data-ml="${i}">
            <input type="text" data-mlf="text" value="${esc(r.text)}" placeholder="Was?" aria-label="Was">
            <input type="text" inputmode="decimal" data-mlf="menge" value="${esc(zahlText(r.menge))}" aria-label="Menge">
            <input type="text" data-mlf="einheit" value="${esc(r.einheit)}" placeholder="Einheit" aria-label="Einheit">
            <button type="button" class="icon-btn" data-mlweg="${i}" aria-label="Zeile löschen">${icon('x')}</button></div>`).join('')}</div>
          <button type="button" class="link-add" id="mlNeu">${icon('plus')} Zeile hinzufügen</button>
          <label>Lieferant</label>
          <select id="mlLief">${lief.map(opt).join('')}<option value="" ${f.partnerId ? '' : 'selected'}>Anderer Lieferant, Name eintragen</option>
            ${alle.filter((p) => p.art !== 'lief').length ? `<optgroup label="Andere Partner">${alle.filter((p) => p.art !== 'lief').map(opt).join('')}</optgroup>` : ''}</select>
          <input type="text" id="mlVon" value="${esc(f.von)}" placeholder="z. B. Baustoffhandel Müller" ${f.partnerId ? 'hidden' : ''} style="margin-top:6px">
          <label>Liefertermin</label><input type="date" id="mlDat" value="${esc(f.liefertermin)}">
          ${w.baustart ? `<p class="hint" style="margin:4px 0 0">Vorschlag: ${esc(String(zahl('materialVorlaufTage', 3)))} Tage vor dem Baustart (Einstellungen › Abläufe).</p>` : ''}
          <label>Lieferanschrift</label><input type="text" id="mlAdr" value="${esc(f.adresse)}">
          <label>Notiz an den Lieferanten (optional)</label><textarea id="mlNot" data-frei placeholder="z. B. bitte vorher anrufen">${esc(f.notiz)}</textarea>
        </div>
        <button class="btn big block" id="mlSenden">${icon('mail')} Bestellung senden</button>
        <button class="btn secondary block" id="mlNur" style="margin-top:8px">${icon('check')} Nur eintragen (schon bestellt)</button>
        <p class="hint">Senden öffnet die Auswahl Mail, WhatsApp oder PDF. DOM schickt nichts von selbst. Die Bestellung steht danach im Projekt unter Baustelle › Bestellungen.</p>`;
      $('#mlLief').onchange = (e) => { $('#mlVon').hidden = !!e.target.value; };
      $('#mlNeu').onclick = () => { lesen(); rows.push({ text: '', menge: 1, einheit: 'Stück' }); render(); };
      $$('[data-mlweg]').forEach((b) => (b.onclick = () => { lesen(); rows.splice(+b.dataset.mlweg, 1); render(); }));
      $('#mlSenden').onclick = () => fertig(true).catch((e) => { console.error(e); toast('Ging nicht: ' + e.message, 5000); });
      $('#mlNur').onclick = () => fertig(false).catch((e) => { console.error(e); toast('Ging nicht: ' + e.message, 5000); });
    };
    const fertig = async (senden) => {
      lesen();
      const pos = rows.filter((r) => r.text);
      if (!pos.length) return toast('Bitte mindestens eine Zeile eintragen.');
      const p = f.partnerId ? Partner.byId(f.partnerId) : null;
      if (!p && !f.von) return toast('Bitte den Lieferanten wählen oder eintragen.');
      const name = p ? Partner.titel(p) || 'Lieferant' : f.von;
      let weg = 'eingetragen';
      if (senden) {
        const werte = { anrede: hallo(p), projekt: w.titel || 'Projekt', objekt: adresseVon(w), lieferdatum: f.liefertermin ? tag(f.liefertermin) : 'nach Absprache', lieferadresse: f.adresse || adresseVon(w), lieferant: name };
        const betreff = textVon('textBestellungBetreff', werte);
        const datei = await Besuch.brief({
          anschrift: p ? Besuch.anschriftVon(p) : [name], betreff, text: textVon('textBestellungEinleitung', werte) + (f.notiz ? '\n' + f.notiz : ''), datei: `Bestellung_${w.titel || 'Projekt'}_${name}`,
          danach: async ({ doc, y, M, R, platz }) => {
            y = await platz(y + 2, 12);
            doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(110);
            doc.text('Menge', M, y); doc.text('Einheit', M + 22, y); doc.text('Was', M + 46, y);
            doc.setDrawColor(200); doc.line(M, y + 1.5, R, y + 1.5); y += 6;
            doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(30);
            for (const r of pos) {
              const t = doc.splitTextToSize(r.text, R - M - 46), hz = 4.6 * t.length + 1.5;
              y = await platz(y, hz);
              doc.text(zahlText(r.menge), M, y); doc.text(String(r.einheit || ''), M + 22, y); doc.text(t, M + 46, y);
              y += hz;
            }
          },
        });
        weg = await Besuch.nachricht(p, 'Bestellung an ' + name, textVon('textBestellungMail', werte), betreff, { anhang: datei, datei: datei.name.replace(/\.pdf$/i, '') });
        if (!wegGilt(weg)) return;
      }
      const b = { id: uid(), partnerId: p ? p.id : '', von: p ? '' : f.von, was: pos.map((r) => `${zahlText(r.menge)} ${r.einheit} ${r.text}`.replace(/\s+/g, ' ').trim()).join('\n'),
        positionen: pos, datum: heute(), liefertermin: f.liefertermin, status: 'bestellt', notiz: [f.notiz, f.adresse && f.adresse !== adresseVon(w) ? 'Lieferung an: ' + f.adresse : ''].filter(Boolean).join('\n'), material: true, weg };
      const ww = state.wohnung?.id === w.id ? state.wohnung : w;
      ww.bestellungen = [...(ww.bestellungen || []), b];
      delete ww.isNew;
      await Projekt.save(ww);
      toast(senden ? 'Bestellung vermerkt' : 'Bestellung eingetragen');
      await zurueck();
    };
    render();
    window.scrollTo(0, 0);
  }

  // ---------- A7: Subunternehmer erinnern ----------
  /** Einsätze: Zeilen im Bauzeitenplan mit Sub, dazu vergebene oder beauftragte Subs ohne eigene Zeile zum Baustart (einsatzId 'start'). */
  function einsaetze(w) {
    const P = window.Partner; if (!P || !w) return [];
    const out = (Array.isArray(w.bauplan) ? w.bauplan : []).filter((z) => z.partnerId && z.von && P.byId(z.partnerId))
      .map((z) => ({ eid: z.id, partnerId: z.partnerId, von: z.von, bis: z.bis || z.von, text: z.text || '' }));
    if (w.baustart) {
      const ids = new Set();
      for (const v of Object.values(w.vergabe || {})) if (v?.stand === 'vergeben' && v.partnerId) ids.add(v.partnerId);
      for (const e of w.subAuftraege || []) if (e?.partnerId && ['beauftragt', 'bestaetigt'].includes(e.stand)) ids.add(e.partnerId);
      for (const id of ids) if (P.byId(id) && !out.some((e) => e.partnerId === id)) out.push({ eid: 'start', partnerId: id, von: w.baustart, bis: '', text: '' });
    }
    return out.sort((a, b) => a.von.localeCompare(b.von));
  }
  const gesendet = (w, e, art) => (w.subErinnerungen || []).filter((x) => x.partnerId === e.partnerId && x.einsatzId === e.eid && x.von === e.von && (!art || x.art === art));
  /** Fälligkeit je Art: Woche = Einsatz minus Vorgabe subErinnerungTage, Vortag = Werktag davor; null = entfällt. */
  function faellig(e, art) {
    const h = heute();
    if (!(e.von > h)) return null;
    const vt = werktagVor(e.von), vtf = vt < h ? h : vt;
    if (art === 'vortag') return vtf;
    const n = zahl('subErinnerungTage', 7); if (!(n > 1)) return null;
    let wo = plus(e.von, -n); if (wo < h) wo = h;
    return wo < vtf ? wo : null;
  }
  /** Gelb: Vortags-Erinnerung geschickt, keine Antwort, Einsatz heute oder später. → [{ e, p }] */
  function erinOffen(w) {
    if (!w || !laufend(w)) return [];
    const h = heute();
    return einsaetze(w).filter((e) => e.von >= h && gesendet(w, e, 'vortag').length && !gesendet(w, e).some((x) => x.antwort)).map((e) => ({ e, p: Partner.byId(e.partnerId) }));
  }
  const wannText = (von) => { const t = tageBis(von); return t === 0 ? 'heute' : t === 1 ? 'morgen' : t === 2 ? 'übermorgen' : 'am ' + tag(von); };
  /** Nachricht vorbereiten und per Klick schicken (Besuch.nachricht: WhatsApp, Mail, SMS, PDF, kopieren). */
  async function erinnern(wid, pid, eid, art) {
    const w = state.wohnung?.id === wid ? state.wohnung : await kvGet('wohnung:' + wid);
    if (!w) return toast('Projekt nicht gefunden.');
    const e = einsaetze(w).find((x) => x.partnerId === pid && x.eid === eid);
    const p = Partner.byId(pid);
    if (!e || !p) return toast('Den Einsatz gibt es nicht mehr.');
    art ||= werktagVor(e.von) <= heute() ? 'vortag' : 'woche';
    const k = Kunden.byId(w.kundeId), o = objektVon(w);
    const adr = Kunden.zeilen(o?.adresse || w.address || '');
    const werte = { anrede: hallo(p), wann: wannText(e.von), datum: tag(e.von), uhrzeit: String(vorgabe('baustelleUhrzeit') || '7:30'), projekt: w.titel || 'Projekt', kunde: k ? (k.art === 'privat' || !k.art ? String(k.name || '').trim() || Kunden.name(k) : Kunden.name(k)) : w.customer || '',
      objekt: Kunden.einzeilig(o?.adresse || w.address || ''), adresse: adr[0] || '', ort: adr.slice(1).join(', '), einsatz: e.bis && e.bis !== e.von ? `${tag(e.von)} bis ${tag(e.bis)}` : tag(e.von) };
    const text = textVon('textSubErinnerung', werte);
    const weg = await Besuch.nachricht(p, `Erinnerung an ${Partner.titel(p) || 'Subunternehmer'}`, text, textVon('textSubErinnerungBetreff', werte), { datei: `Erinnerung_${w.titel || 'Projekt'}` });
    if (!wegGilt(weg)) return false;
    const ww = state.wohnung?.id === w.id ? state.wohnung : w;
    ww.subErinnerungen = [...(ww.subErinnerungen || []), { partnerId: pid, einsatzId: eid, art, von: e.von, t: Date.now(), weg }];
    await Projekt.save(ww);
    try { await Projekt._intern.saZeitleiste?.(p, `Erinnerung an den Einsatz am ${datum(e.von)} geschickt per ${Besuch.WEG_NAME[weg] || weg}: Projekt „${w.titel || 'Projekt'}“`, weg === 'mail' ? 'mail' : 'notiz'); } catch (x) { console.warn(x); }
    toast('Vermerkt. Wenn er antwortet: „Antwort erhalten“ tippen.', 4000);
    return true;
  }
  async function antwort(wid, pid, eid) {
    const w = state.wohnung?.id === wid ? state.wohnung : await kvGet('wohnung:' + wid);
    if (!w) return;
    const t = Date.now();
    for (const x of w.subErinnerungen || []) if (x.partnerId === pid && x.einsatzId === eid && !x.antwort) x.antwort = t;
    await Projekt.save(w);
    toast('Antwort vermerkt');
  }
  /** Zeile unter dem Sub (Abschnitt „Subunternehmer“): nächster Einsatz, Stand der Erinnerungen, Knöpfe. */
  function subZeile(w, pid) {
    const e = einsaetze(w).find((x) => x.partnerId === pid && x.von >= heute());
    if (!e) return '';
    const l = gesendet(w, e), ant = l.some((x) => x.antwort), letzt = l[l.length - 1];
    const stand = letzt ? `Erinnert am ${new Date(letzt.t).toLocaleDateString('de-DE')} per ${Besuch.WEG_NAME[letzt.weg] || letzt.weg}${ant ? ' · hat geantwortet' : ' · Antwort fehlt'}` : 'noch nicht erinnert';
    const gelb = !ant && l.some((x) => x.art === 'vortag');
    return `<div class="se-z${gelb ? ' gelb' : ''}" data-se="${esc(pid)}"><small>Einsatz ${esc(wannText(e.von))}${e.eid === 'start' ? ' (Baustart)' : ''} · ${esc(stand)}</small>
      <span class="se-k"><button type="button" class="btn secondary small" data-serin="${esc(pid)}|${esc(e.eid)}">${icon('phone')} Erinnern</button>
      ${letzt && !ant ? `<button type="button" class="btn secondary small" data-santw="${esc(pid)}|${esc(e.eid)}">${icon('check')} Antwort erhalten</button>` : ''}</span></div>`;
  }
  /** Knöpfe [data-serin] und [data-santw] in el binden. */
  function binden(el, w, neu) {
    $$('[data-serin]', el).forEach((b) => (b.onclick = async () => { const [pid, eid] = b.dataset.serin.split('|'); if (await erinnern(w.id, pid, eid).catch((x) => { console.error(x); toast('Ging nicht: ' + x.message, 5000); })) neu?.(); }));
    $$('[data-santw]', el).forEach((b) => (b.onclick = async () => { const [pid, eid] = b.dataset.santw.split('|'); await antwort(w.id, pid, eid); neu?.(); }));
  }

  // ---------- To-dos (still, gleicher Schlüssel = nie doppelt) ----------
  /** Nach jedem Speichern eines eingeplanten oder laufenden Projekts: To-dos anlegen, verschieben oder erledigen. */
  async function planen(w, list) {
    if (!window.Todos || !w?.id || w.isNew) return;
    const st = Projekt.norm(w.status);
    await Todos.laden();
    const T = Todos.liste(), find = (s) => T.find((t) => t.schluessel === s);
    const bezug = { kundeId: w.kundeId || '', vorgangId: w.id }, wer = Projekt.projektWer(w), titel = w.titel || 'Projekt', h = heute();
    // Material
    const ms = 'material:' + w.id, mt = find(ms);
    if (mt && !mt.erledigt && bestellt(w)) await Todos.erledigen(mt.id);
    else if (st === 'geplant' && w.baustart && !bestellt(w) && matZeilen(w, list).length) {
      const t = tageBis(w.baustart), knapp = t <= zahl('materialKnappTage', 7);
      const f = { text: `Material bestellen: ${titel}${knapp ? ` (knapp, Baustart ${t <= 0 ? 'heute' : t === 1 ? 'morgen' : 'in ' + t + ' Tagen'})` : ''}`, prio: knapp ? 'hoch' : 'mittel' };
      if (!mt) await Todos.anlegen({ ...f, faellig: h, wer, bezug, art: 'material', schluessel: ms, aktion: { typ: 'material', wid: w.id } });
      else if (!mt.erledigt && (mt.text !== f.text || mt.prio !== f.prio)) await Todos.aendern(mt.id, { ...f, ...(knapp && mt.faellig > h ? { faellig: h } : {}) });
    }
    // Sub-Erinnerungen
    if (!laufend(w) || vorgabe('subErinnerung') === 'nein') return;
    const soll = new Set();
    for (const e of einsaetze(w)) for (const art of ['woche', 'vortag']) {
      const f = faellig(e, art); if (!f) continue;
      const s = `subErin:${w.id}:${e.partnerId}:${e.eid}:${art}`; soll.add(s);
      const p = Partner.byId(e.partnerId), t = find(s), sent = gesendet(w, e, art).length > 0;
      const felder = { text: `${Partner.titel(p) || 'Subunternehmer'} an den Einsatz am ${tag(e.von)} erinnern (${titel})`, faellig: f, aktion: { typ: 'subErin', wid: w.id, pid: e.partnerId, eid: e.eid, art, von: e.von } };
      if (!t) { if (!sent) await Todos.anlegen({ ...felder, prio: art === 'vortag' ? 'hoch' : 'mittel', wer, bezug: { ...bezug, partnerId: e.partnerId }, art: 'subErinnerung', schluessel: s }); }
      else if (t.aktion?.von !== e.von) await Todos.aendern(t.id, { ...felder, erledigt: sent ? t.erledigt : 0 }); // Termin verschoben
      else if (!t.erledigt && sent) await Todos.erledigen(t.id);
    }
    for (const t of T) if (!t.erledigt && String(t.schluessel || '').startsWith(`subErin:${w.id}:`) && !soll.has(t.schluessel)) await Todos.erledigen(t.id); // Einsatz weg oder vorbei
  }

  // ---------- Hinweise im Projekt ----------
  /** Stiller Hinweis unter der Statuskarte: Material knapp, Sub hat nicht geantwortet. */
  function hinweise(el, w, list, neu) {
    if (!el) return;
    const out = [];
    if (matKnapp(w, list)) { const t = tageBis(w.baustart); out.push(`<p class="stk-tipp warn mat-knapp" style="margin:0 0 6px">Material noch nicht bestellt<small class="muted">Baustart ${t <= 0 ? 'heute' : t === 1 ? 'morgen' : `in ${t} Tagen`}, noch keine Bestellung mit Liefertermin</small><button type="button" class="link-add" data-matbest>${icon('clipboard')} Bestellliste öffnen</button></p>`); }
    for (const { e, p } of erinOffen(w)) out.push(`<p class="stk-tipp warn erin-offen" style="margin:0 0 6px">${esc(Partner.titel(p) || 'Subunternehmer')} hat auf die Erinnerung nicht geantwortet<small class="muted">Einsatz ${esc(wannText(e.von))}</small><button type="button" class="link-add" data-santw="${esc(e.partnerId)}|${esc(e.eid)}">${icon('check')} Antwort erhalten</button></p>`);
    el.innerHTML = out.join('');
    $$('[data-matbest]', el).forEach((b) => (b.onclick = () => bestellliste(w)));
    binden(el, w, neu);
  }

  // To-do-Knöpfe (todos.js): „Bestellliste“ und „Erinnerung schicken“
  window.Todos?.aktion?.('material', { label: 'Bestellliste', icon: 'clipboard', fn: (t) => bestellliste(t.aktion.wid) });
  window.Todos?.aktion?.('subErin', { label: 'Erinnern', icon: 'phone', fn: async (t) => { if (await erinnern(t.aktion.wid, t.aktion.pid, t.aktion.eid, t.aktion.art)) return true; } });

  return { matZeilen, matKnapp, lieferVorschlag, bestellliste, einsaetze, erinOffen, erinnern, antwort, subZeile, binden, planen, hinweise, faellig, werktagVor };
})();
