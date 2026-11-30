'use strict';
/* DOM – Knopf „Baustelle“: aufnehmen und sortieren (v157, Runde 19 B1, B10). iPhone und iPad gleich, am PC dieselbe Seite.
 * Eine Aufnahme auf der Baustelle (art 'baustelle') oder bei der Baubegehung (art 'begehung', vorher Merkliste):
 *   Fotos (Bilder.fotosMachen mit ids, Bereich am Bild) + frei einsprechen (dieselbe Aufnahme wie Vor Ort: Rec aus voice.js mit
 *   eigener ID 'rg:<id>', Audioablage, Auswertung in der Cloud, sonst transcribeAudio) oder schreiben (Tastatur-Mikrofon).
 *   Nicht über Gespraech/auswertenAudio: das hängt am Angebot (Zuordnung in die Bereiche, Zusammenfassung, Was fehlt noch?).
 * „Fertig, sortieren“: KI (Vorgabe promptBaustelle) ordnet jede Aussage Fortschritt, Mangel, Änderungswunsch, Tagebuch oder Problem zu,
 *   dazu Anwesende. Fotos hängen an Mangel/Änderungswunsch nach Zeit (Zeitmarken der Aufnahme, Vorgabe rundgangFotoMinuten) oder Bereich.
 *   Ohne KI-Schlüssel: alles als ein Tagebuch-Punkt.
 * Prüfseite wie „Aufnahme prüfen“: Haken = bestätigen, Verschieben in eine andere Art, Kreuz = verwerfen. Nur Bestätigtes wird
 *   geschrieben: Maengel.anlegen, Maengel.aenderungAnlegen, Tagebuch.anlegen, Fortschritt (w.schritte[].fertig).
 * Daten: w.baustelleAufnahmen = [{ id, t, art, terminId, stand: 'aufnahme'|'pruefen'|'fertig', fotos: [bildId], teile: [{ t0, text, audio }],
 *   notiz, items: [{ id, kat, text, bereichId, partnerId, schrittId, fotos, zeit, ansprechen, ok, weg, uebernommen }], geprueft: { t, wer, n } }] */
window.Rundgang = (() => {
  const KAT = [['fortschritt', 'Fortschritt'], ['mangel', 'Mangel'], ['aenderung', 'Änderungswunsch'], ['tagebuch', 'Tagebuch'], ['problem', 'Problem (Tagebuch)']];
  const katName = (k) => (KAT.find((x) => x[0] === k) || KAT[3])[1];
  const ART = { baustelle: 'Baustelle aufnehmen', begehung: 'Baubegehung' };
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const plusTage = (n) => { const d = new Date(); d.setDate(d.getDate() + (+n || 0)); return iso(d); };
  const tagT = (t) => new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const uhr = (t) => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const team = () => window.Kalender?.team?.() || [];
  const werKurz = () => (team().find((p) => p.id === window.Kalender?.wer?.())?.name || '').split(' ')[0] || '';
  const zahl = (k, std) => { const v = vorgabe(k); return v === '' || v === null || v === undefined || !isFinite(+v) ? std : +v; };
  const raumName = (r) => r?.room || (typeof roomType === 'function' ? roomType(r?.roomType).name : '') || 'Bereich';
  const subName = (id) => (id ? Partner.titel?.(Partner.byId(id)) || Partner.byId(id)?.firma || 'Subunternehmer' : '');
  const hatKi = () => !!state.settings.apiKey && typeof geminiText === 'function';
  const kannAudio = () => typeof Rec !== 'undefined' && (hatKi() || (!!window.Sync?.active?.() && vorgabe('auswertungCloud') !== 'nein'));
  const hhmm = (s) => { const m = /(\d{1,2})(?:[:.](\d{2}))?/.exec(String(s || '')); if (!m || +m[1] > 23 || +(m[2] || 0) > 59) return ''; return `${String(m[1]).padStart(2, '0')}:${m[2] || '00'}`; };
  const laufend = new Map(); // wid → Sitzung, die noch nicht gespeichert ist (noch nichts drin)
  const busy = new Map();    // Sitzungs-ID → Promise der Auswertung
  const cache = new Map();   // Sitzungs-ID → Sitzung (ein Objekt je Sitzung, solange die App offen ist)

  // ---------- Daten ----------
  const sitzungen = (w) => (Array.isArray(w?.baustelleAufnahmen) ? w.baustelleAufnahmen : []);
  const offeneItems = (s) => (s.items || []).filter((i) => !i.weg && !i.uebernommen);
  /** Aufnahmen mit offenen Punkten (für die Karte im Projekt). */
  const offen = (w) => sitzungen(w).filter((s) => s.stand === 'aufnahme' ? (s.fotos?.length || s.teile?.length || s.notiz) : s.stand === 'pruefen' && offeneItems(s).length);
  function neueSitzung(art, terminId) { return { id: uid(), t: Date.now(), art, terminId: terminId || '', stand: 'aufnahme', fotos: [], teile: [], notiz: '', items: [], geprueft: null }; }
  /** Sitzung in den frisch geladenen Vorgang schreiben und speichern (die Seite des Projekts kann einen älteren Stand halten). */
  async function sichern(wid, s) {
    const w = await kvGet('wohnung:' + wid); if (!w) return null;
    const l = (w.baustelleAufnahmen = sitzungen(w).filter((x) => x.id !== s.id));
    l.push(s); l.sort((a, b) => a.t - b.t);
    await Projekt.save(w);
    if (state.wohnung?.id === wid && state.wohnung !== w) state.wohnung.baustelleAufnahmen = w.baustelleAufnahmen;
    laufend.delete(wid);
    return w;
  }
  const textVon = (s) => [...(s.teile || []).map((x) => ohneZeit(x.text)), s.notiz].map((x) => String(x || '').trim()).filter(Boolean).join('\n\n');

  // ---------- Aufnahme ----------
  const recId = (s) => 'rg:' + s.id;
  async function aufnahmeStart(wid, s, neu) {
    const w = await kvGet('wohnung:' + wid);
    if (w && window.Besuch && !(await Besuch.einverstanden(w))) return;
    const ok = await Rec.start(recId(s), `${ART[s.art]}${w?.titel ? ' · ' + w.titel : ''}`, (blob) => teilFertig(wid, s, blob, voice.started, neu));
    if (ok) neu();
  }
  /** Ein Stück der Aufnahme ist fertig: ablegen, in der Cloud (sonst auf dem Gerät) zu Text machen, an die Sitzung hängen. */
  function teilFertig(wid, s, blob, t0, neu) {
    const vorher = busy.get(s.id) || Promise.resolve();
    const p = vorher.then(async () => {
      await audioStore(recId(s), blob);
      try {
        const w = await kvGet('wohnung:' + wid);
        const dabei = team().map((x) => x.name);
        voiceStatus('Aufnahme wird abgelegt …');
        const audio = await Audioablage.ablegen(wid, blob).catch(() => '');
        let t = await Audioablage.cloud(audio, blob, dabei).catch((e) => { if (/keine Sprache/.test(e.message)) throw e; return ''; });
        if (!t) { if (!hatKi()) throw new Error('Ohne KI-Schlüssel und ohne Auswertung in der Cloud wird die Aufnahme nicht zu Text.'); t = await transcribeAudio(blob, voiceStatus, dabei); }
        s.teile.push({ t0: t0 || Date.now(), text: t, audio });
        s.fehler = '';
        if (w) await sichern(wid, s);
        await audioStore(recId(s), null);
      } catch (e) { s.fehler = 'Aufnahme nicht ausgewertet: ' + (e?.message || 'unbekannter Fehler'); toast(s.fehler, 7000); }
    }).finally(() => { if (busy.get(s.id) === p) busy.delete(s.id); if (aktiv?.sid === s.id) neu(); });
    busy.set(s.id, p);
    return p;
  }

  // ---------- KI sortiert ----------
  /** Text mit Uhrzeit je Zeile (aus den Zeitmarken [mm:ss] und dem Beginn des Stücks). */
  function textMitZeit(s) {
    const out = [];
    for (const x of s.teile || []) for (const z of String(x.text || '').split('\n')) {
      const m = /^\[(?:(\d{1,2}):)?(\d{1,3}):(\d{2})\]\s*(.*)$/.exec(z.trim());
      if (m) out.push(`[${uhr(x.t0 + ((+m[1] || 0) * 3600 + +m[2] * 60 + +m[3]) * 1000)}] ${m[4]}`);
      else if (z.trim()) out.push(z.trim());
    }
    if (String(s.notiz || '').trim()) out.push('', 'Written note (no time):', s.notiz.trim());
    return out.join('\n');
  }
  async function sortieren(w, list, s, bilder) {
    const text = textVon(s);
    const offeneSchritte = (w.schritte || []).filter((x) => !x.fertig);
    if (!hatKi()) return { items: text ? [{ kat: 'tagebuch', text }] : [], anwesend: [] };
    const schema = { type: 'OBJECT', properties: {
      punkte: { type: 'ARRAY', items: { type: 'OBJECT', properties: { kat: { type: 'STRING', enum: KAT.map((k) => k[0]) }, text: { type: 'STRING' }, bereich: { type: 'STRING' }, schritt: { type: 'INTEGER' }, wer: { type: 'STRING' }, zeit: { type: 'STRING' }, ansprechen: { type: 'BOOLEAN' } }, required: ['kat', 'text'] } },
      anwesend: { type: 'ARRAY', items: { type: 'OBJECT', properties: { name: { type: 'STRING' }, von: { type: 'STRING' }, bis: { type: 'STRING' } }, required: ['name'] } } } };
    const merk = s.art === 'begehung' ? merkliste(w, list).map((m) => `- ${m.art}: ${m.text}`).join('\n') : '';
    const fotoZeilen = s.fotos.map((id) => bilder.get(id)).filter(Boolean).map((b, i) => `Photo ${i + 1}: ${uhr(b.t)}${b.bereichId ? `, area ${raumName(list.find((r) => r.id === b.bereichId))}` : ''}`).join('\n');
    const prompt = `${vorgabe('promptBaustelle')}

Kind of visit: ${s.art === 'begehung' ? 'site inspection (Baubegehung)' : 'site visit'}
Areas (Bereiche): ${list.map(raumName).join(', ') || 'none'}
Open progress steps (number: name): ${offeneSchritte.map((x) => `${(w.schritte || []).indexOf(x) + 1}: ${x.name}${x.raum ? ` (${x.raum})` : ''}`).join('; ') || 'none'}
Team: ${team().map((p) => p.name).join(', ')}
Subcontractors in this project: ${[...(Projekt.subBeteiligt?.(w) || [])].map(subName).join(', ') || 'none'}
${merk ? `Checklist brought to the inspection:\n${merk}\n` : ''}${fotoZeilen ? `Photos taken:\n${fotoZeilen}\n` : ''}
Recording (lines start with the clock time when said):
${textMitZeit(s)}`;
    const j = JSON.parse(await geminiText([{ text: prompt }], true, { responseSchema: schema }));
    const bereichAus = (n) => { n = String(n || '').trim().toLowerCase(); if (!n) return ''; const r = list.find((x) => raumName(x).toLowerCase() === n) || list.find((x) => raumName(x).toLowerCase().includes(n) || n.includes(raumName(x).toLowerCase())); return r?.id || ''; };
    const items = (j.punkte || []).filter((p) => String(p.text || '').trim()).map((p) => {
      const kat = KAT.some((k) => k[0] === p.kat) ? p.kat : 'tagebuch';
      const st = kat === 'fortschritt' && +p.schritt > 0 ? (w.schritte || [])[+p.schritt - 1] : null;
      return { kat, text: String(p.text).trim(), bereichId: bereichAus(p.bereich), partnerId: kat === 'mangel' && p.wer ? window.Tagebuch?.personAus(p.wer)?.partnerId || '' : '', schrittId: st && !st.fertig ? st.id : '', zeit: String(p.zeit || ''), ansprechen: !!p.ansprechen };
    });
    return { items, anwesend: (j.anwesend || []).filter((a) => String(a.name || '').trim()).map((a) => ({ name: String(a.name).trim(), von: hhmm(a.von), bis: hhmm(a.bis) })) };
  }
  /** Fotos der Sitzung an Mangel und Änderungswunsch hängen: zuerst nach Zeit (nächster Punkt, höchstens n Minuten), sonst nach Bereich (genau ein Punkt). */
  function fotosZuordnen(s, items, bilder) {
    const day = iso(new Date(s.t)), max = zahl('rundgangFotoMinuten', 2) * 60e3;
    const ziel = items.filter((i) => i.kat === 'mangel' || i.kat === 'aenderung');
    const zeitVon = (i) => { const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(i.zeit || '').trim()); return m ? new Date(`${day}T${m[1].padStart(2, '0')}:${m[2]}:${m[3] || '00'}`).getTime() : null; };
    for (const id of s.fotos) {
      const b = bilder.get(id); if (!b) continue;
      let best = null, d0 = Infinity;
      for (const i of ziel) { const t = zeitVon(i); if (t === null || (b.bereichId && i.bereichId && b.bereichId !== i.bereichId)) continue; const d = Math.abs(t - b.t); if (d <= max && d < d0) { d0 = d; best = i; } }
      if (!best && b.bereichId) { const l = ziel.filter((i) => i.bereichId === b.bereichId); if (l.length === 1) best = l[0]; }
      if (best) (best.fotos ||= []).push(id);
    }
  }

  // ---------- Merkliste (Baubegehung, B10) ----------
  /** Offene Mängel, „beim nächsten Mal ansprechen“ und offene Änderungswünsche. → [{ art, id, text, sub }] */
  function merkliste(w, list) {
    if (!window.Maengel) return [];
    const out = [], seen = new Set();
    const bn = (id) => (id ? raumName(list.find((r) => r.id === id)) : '');
    for (const m of Maengel.offen(w)) { seen.add('mangel:' + m.id); out.push({ art: 'Mangel', typ: 'mangel', id: m.id, text: m.text, sub: [bn(m.bereichId), m.partnerId ? subName(m.partnerId) : '', m.frist ? `Frist ${new Date(m.frist + 'T12:00').toLocaleDateString('de-DE')}` : '', m.ansprechen ? 'ansprechen' : ''].filter(Boolean).join(' · ') }); }
    for (const a of Maengel.aenderungen(w).filter((x) => x.status === 'offen')) { seen.add('aenderung:' + a.id); out.push({ art: 'Änderungswunsch', typ: 'aenderung', id: a.id, text: a.text, sub: [bn(a.bereichId), a.ansprechen ? 'ansprechen' : ''].filter(Boolean).join(' · ') }); }
    for (const x of Maengel.ansprechenListe(w)) if (!seen.has(x.art + ':' + x.id)) out.push({ art: x.art === 'tagebuch' ? 'Tagebuch' : x.art === 'mangel' ? 'Mangel' : 'Änderungswunsch', typ: x.art, id: x.id, text: x.text, sub: [x.datum ? new Date(x.datum + 'T12:00').toLocaleDateString('de-DE') : '', 'ansprechen'].filter(Boolean).join(' · ') });
    return out;
  }
  const ansprechenMoeglich = (w, m) => Maengel.ansprechenListe(w).some((x) => x.art === m.typ && x.id === m.id);

  // ---------- Seite ----------
  let aktiv = null; // { wid, sid }
  /** Seite öffnen. opt = { art: 'baustelle'|'begehung', terminId, sid (bestehende Sitzung), zurueck } */
  async function view(wid, opt = {}) {
    const w = await kvGet('wohnung:' + wid); if (!w) return toast('Projekt nicht gefunden.');
    const list = await Projekt.raeume(w);
    const k = w.kundeId ? Kunden.byId(w.kundeId) : null;
    const art = opt.art || 'baustelle';
    let s = opt.sid ? sitzungen(w).find((x) => x.id === opt.sid) : null;
    if (!s) s = laufend.get(wid)?.art === art ? laufend.get(wid) : sitzungen(w).find((x) => x.stand === 'aufnahme' && x.art === art && iso(new Date(x.t)) === iso(new Date()));
    if (!s) { s = neueSitzung(art, opt.terminId); laufend.set(wid, s); }
    if (cache.has(s.id)) s = cache.get(s.id); else cache.set(s.id, s); // dieselbe Sitzung, auch für die laufende Auswertung
    if (opt.terminId && !s.terminId) s.terminId = opt.terminId;
    aktiv = { wid, sid: s.id };
    const zurueck = opt.zurueck || (() => zumProjekt(wid));
    const neu = () => { if (aktiv?.sid !== s.id || !document.getElementById('rgSeite')) return; const y = window.scrollY; view(wid, { ...opt, sid: s.id, zurueck }).then(() => window.scrollTo(0, y)); };
    header(s.stand === 'aufnahme' ? ART[s.art] : `${ART[s.art]}: prüfen`, [k ? Kunden.name(k) : w.customer, w.titel].filter(Boolean).join(' · '), { label: 'Zurück', fn: zurueck });
    let bilder = new Map();
    try { if (k) for (const b of (await Bilder.laden(k.id, w.objektId || '')).bilder) bilder.set(b.id, b); } catch {}
    if (s.stand === 'aufnahme') aufnahmeSeite(w, list, s, bilder, neu, zurueck);
    else pruefSeite(w, list, s, bilder, neu, zurueck);
  }
  async function zumProjekt(wid) {
    const w = await kvGet('wohnung:' + wid); if (!w) return;
    w.mappe ??= {};
    Projekt._intern.reiterSetzen(w, 'baustelle');
    aktiv = null;
    switchTab('projekt', { wohnung: w });
  }

  function aufnahmeSeite(w, list, s, bilder, neu, zurueck) {
    const rid = recId(s), rec = !!voice.rec && voice.recId === rid, anderer = !!voice.rec && !rec, lauft = busy.has(s.id);
    const merk = merkliste(w, list);
    const bw = bereichWahl.get(w.id) || '';
    const fotos = s.fotos.map((id) => bilder.get(id)).filter(Boolean);
    const audio = kannAudio();
    main().innerHTML = `<div id="rgSeite" class="rg-seite">
      ${merk.length ? `<details class="card rg-merk" ${s.art === 'begehung' ? 'open' : ''}><summary><b>Merkliste</b> <span class="count">${merk.length}</span><small>Offene Mängel, Änderungswünsche, beim nächsten Mal ansprechen</small></summary>
        ${merk.map((m) => `<div class="rg-mz"><span><small>${esc(m.art)}</small>${esc(m.text)}${m.sub ? `<small>${esc(m.sub)}</small>` : ''}</span>${ansprechenMoeglich(w, m) ? `<button type="button" class="btn secondary small" data-rgan="${esc(m.typ)}:${esc(m.id)}">Angesprochen</button>` : ''}</div>`).join('')}</details>` : ''}
      <div class="card rg-auf">
        <p class="hint" style="margin-top:0">${s.art === 'begehung' ? 'Rundgang mit dem Kunden: Fotos machen und einfach sagen, was auffällt.' : 'Fotos machen und frei einsprechen, was gemacht wurde, was fehlt, wer da war.'} Danach sortiert ${hatKi() ? 'die KI in Fortschritt, Mängel, Änderungswünsche und Tagebuch. Du bestätigst jeden Punkt.' : 'DOM alles ins Bautagebuch (ohne KI-Schlüssel). Du bestätigst es.'}</p>
        <label>Bereich für die nächsten Fotos</label>
        <div class="chips rg-ber">${[{ id: '', t: 'Allgemein' }, ...list.map((r) => ({ id: r.id, t: raumName(r) }))].map((b) => `<button type="button" class="qchip ${b.id === bw ? 'on' : ''}" data-rgb="${esc(b.id)}">${esc(b.t)}</button>`).join('')}</div>
        <div class="row rg-knoepfe">
          ${window.Tabelle?.istBuero?.() ? '' : `<button type="button" class="btn secondary" id="rgFoto">${icon('camera')} Fotos machen</button>`}
          <button type="button" class="btn secondary" id="rgMed">${icon('image')} ${window.Tabelle?.istBuero?.() ? 'Fotos hinzufügen' : 'Aus der Mediathek'}</button>
        </div>
        ${fotos.length ? `<div class="rg-fotos">${fotos.map((b) => `<span class="mg-foto"><img src="${b.thumb}" alt=""></span>`).join('')}</div>` : ''}
        ${audio ? `<div class="row rg-knoepfe">
          ${rec && Rec.kannPause() ? `<button type="button" class="btn secondary" id="rgPause">${voice.paused ? 'Weiter' : 'Pause'}</button>` : ''}
          <button type="button" class="btn ${rec ? 'rec' : ''}" id="rgRec" ${anderer ? 'disabled' : ''}>${rec ? 'Aufnahme beenden' : `${icon('mic')} Einsprechen`}</button></div>` : ''}
        <p class="hint" id="vstatus">${rec ? 'Aufnahme läuft. Du kannst dabei fotografieren. „Aufnahme beenden“ macht daraus Text.' : lauft ? esc(voice.step || 'Aufnahme wird zu Text …') : anderer ? 'Es läuft schon eine andere Aufnahme.' : s.teile.length ? `${s.teile.length} ${s.teile.length === 1 ? 'Aufnahme' : 'Aufnahmen'} als Text da.` : ''}</p>
        ${s.fehler ? `<div class="voice-err"><span>${esc(s.fehler)}</span> <button type="button" class="btn secondary small" id="rgRetry">Nochmal auswerten</button></div>` : ''}
        ${s.teile.length ? `<details class="rg-text"><summary>Gesagt</summary><p>${esc(textVon({ teile: s.teile })).replace(/\n/g, '<br>')}</p></details>` : ''}
        <label>${audio ? 'Oder schreiben' : 'Was ist los auf der Baustelle?'} <span class="muted">(auch mit dem Mikrofon der Tastatur)</span></label>
        <textarea id="rgNotiz" data-frei rows="4" placeholder="z. B. Fliesen im Bad fertig, Silikonfuge an der Dusche fehlt, Kunde möchte zusätzliche Steckdose im Flur">${esc(s.notiz || '')}</textarea>
      </div>
      <button type="button" class="btn big block" id="rgFertig" ${rec || lauft ? 'disabled' : ''}>${icon('check')} Fertig, ${hatKi() ? 'sortieren lassen' : 'prüfen'}</button>
      ${s.fotos.length || s.teile.length || s.notiz ? `<button type="button" class="link-danger" id="rgWeg">${icon('trash')} Aufnahme verwerfen</button>` : ''}
    </div>`;
    const notizSichern = async () => { const v = $('#rgNotiz')?.value ?? s.notiz; if (v === s.notiz) return; s.notiz = v; await sichern(w.id, s); };
    $('#rgNotiz').oninput = debounce(notizSichern, 600);
    $$('[data-rgb]').forEach((b) => (b.onclick = () => { bereichWahl.set(w.id, b.dataset.rgb); $$('[data-rgb]').forEach((x) => x.classList.toggle('on', x === b)); }));
    const fotosHolen = async (wie) => {
      const k = Kunden.byId(w.kundeId); if (!k) return toast('Bitte zuerst einen Kunden zuordnen.');
      const b = bereichWahl.get(w.id) || '', ids = [];
      const ordnerName = vorgabeText('ordnerBereich', { bereich: b ? raumName(list.find((r) => r.id === b)) : 'Allgemein', datum: new Date().toLocaleDateString('de-DE') }) || vorgabe('ordnerFotos') || 'Fotos';
      const o = { kundeId: k.id, objektId: w.objektId || '', projektId: w.id, ordnerName, ...(b ? { bereichId: b } : {}), ids };
      await notizSichern();
      if (wie === 'kamera') await Bilder.fotosMachen(o); else await Bilder.ausMediathek(o);
      if (!ids.length) return;
      s.fotos.push(...ids); await sichern(w.id, s); neu();
    };
    if ($('#rgFoto')) $('#rgFoto').onclick = () => fotosHolen('kamera');
    $('#rgMed').onclick = () => fotosHolen('mediathek');
    if ($('#rgRec')) $('#rgRec').onclick = async () => { await notizSichern(); if (rec) { Rec.stop(); setTimeout(neu, 400); } else aufnahmeStart(w.id, s, neu); };
    if ($('#rgPause')) $('#rgPause').onclick = () => { voice.paused ? Rec.weiter() : Rec.pause(); neu(); };
    if ($('#rgRetry')) $('#rgRetry').onclick = async () => { const b = await audioLoad(recId(s)); if (!b) { s.fehler = ''; await sichern(w.id, s); return neu(); } teilFertig(w.id, s, b, s.t, neu); neu(); };
    $$('[data-rgan]').forEach((b) => (b.onclick = async () => {
      const [typ, id] = b.dataset.rgan.split(':');
      const w2 = await kvGet('wohnung:' + w.id); Maengel.angesprochen(w2, typ, id); await Projekt.save(w2);
      if (state.wohnung?.id === w.id) state.wohnung = w2;
      toast('Als angesprochen vermerkt'); neu();
    }));
    if ($('#rgWeg')) $('#rgWeg').onclick = async () => {
      if (!loeschFrage('Diese Aufnahme verwerfen? Fotos bleiben in den Bildern des Projekts.')) return;
      const w2 = await kvGet('wohnung:' + w.id); w2.baustelleAufnahmen = sitzungen(w2).filter((x) => x.id !== s.id); await Projekt.save(w2);
      laufend.delete(w.id); zurueck();
    };
    $('#rgFertig').onclick = async () => {
      await notizSichern();
      if (!textVon(s) && !s.fotos.length) return toast('Noch nichts aufgenommen. Einsprechen, schreiben oder Fotos machen.');
      const btn = $('#rgFertig'); btn.disabled = true; btn.textContent = hatKi() ? 'Wird sortiert …' : 'Einen Moment …';
      try {
        const w2 = await kvGet('wohnung:' + w.id);
        const r = await sortieren(w2, list, s, bilder);
        const items = r.items.map((i) => ({ id: uid(), fotos: [], ok: false, weg: false, ...i }));
        if (!items.length && s.fotos.length) items.push({ id: uid(), kat: 'tagebuch', text: `${s.fotos.length} ${s.fotos.length === 1 ? 'Foto' : 'Fotos'} gemacht`, fotos: [], ok: false, weg: false });
        fotosZuordnen(s, items, bilder);
        for (const a of r.anwesend) items.push({ id: uid(), kat: 'anwesend', text: a.name, von: a.von, bis: a.bis, ok: false, weg: false });
        s.items = items; s.stand = 'pruefen';
        await sichern(w.id, s);
        neu();
      } catch (e) { toast('Sortieren ging nicht: ' + (e?.message || e), 6000); btn.disabled = false; btn.textContent = 'Nochmal versuchen'; }
    };
  }
  const bereichWahl = new Map();

  function pruefSeite(w, list, s, bilder, neu, zurueck) {
    const items = s.items || [], offenL = items.filter((i) => !i.weg && !i.uebernommen);
    const bereiche = [['', 'Allgemein'], ...list.map((r) => [r.id, raumName(r)])];
    const offeneSchritte = (w.schritte || []).filter((x) => !x.fertig);
    const subs = [...new Set([...(Projekt.subBeteiligt?.(w) || []), ...items.map((i) => i.partnerId).filter(Boolean)])];
    const opt = (l, v) => l.map(([id, n]) => `<option value="${esc(id)}" ${id === v ? 'selected' : ''}>${esc(n)}</option>`).join('');
    const zeile = (i) => {
      const extra = i.kat === 'fortschritt'
        ? `<select data-rgf="schritt" aria-label="Schritt">${opt([['', offeneSchritte.length ? 'Kein Schritt: ins Tagebuch' : 'Ins Tagebuch'], ...offeneSchritte.map((x) => [x.id, `Abhaken: ${x.name}${x.raum ? ` (${x.raum})` : ''}`]), ['__neu', 'Neuer Schritt, gleich erledigt']], i.schrittId || '')}</select>`
        : i.kat === 'mangel' || i.kat === 'aenderung'
          ? `<select data-rgf="bereich" aria-label="Bereich">${opt(bereiche, i.bereichId || '')}</select>${i.kat === 'mangel' ? `<select data-rgf="partner" aria-label="Wer behebt?">${opt([['', 'Wer behebt? (offen)'], ...subs.map((id) => [id, subName(id)])], i.partnerId || '')}</select>` : ''}
            ${(i.fotos || []).length ? `<div class="rg-fotos">${i.fotos.map((id, n) => `<span class="mg-foto">${bilder.get(id)?.thumb ? `<img src="${bilder.get(id).thumb}" alt="">` : icon('image')}<button type="button" class="icon-btn" data-rgfx="${n}" aria-label="Foto entfernen">${icon('x')}</button></span>`).join('')}</div>` : ''}` : '';
      const info = i.kat === 'anwesend' ? [i.von && i.bis ? `${i.von}–${i.bis}` : i.von ? `ab ${i.von}` : '', 'war da'].filter(Boolean).join(' · ') : [i.zeit ? `gesagt um ${i.zeit.slice(0, 5)}` : ''].filter(Boolean).join('');
      return `<div class="pr-p rg-p ${i.ok ? 'ok' : ''}" data-rgi="${esc(i.id)}">
        <button type="button" class="pr-ok" data-rgok aria-label="Bestätigen">${icon('check')}</button>
        <span class="pr-t"><button type="button" class="rg-tx" data-rgtx>${esc(i.text)}</button>${info ? `<small>${esc(info)}</small>` : ''}</span>
        ${extra ? `<div class="rg-extra">${extra}</div>` : ''}
        ${i.kat === 'anwesend' ? '' : `<div class="rg-zeile2"><select data-rgf="kat" aria-label="Verschieben">${opt(KAT.map(([k, n]) => [k, k === i.kat ? n : 'Nach ' + n]), i.kat)}</select>
          ${['mangel', 'aenderung', 'tagebuch', 'problem'].includes(i.kat) ? `<label class="chk rg-an"><input type="checkbox" data-rgf="ansprechen" ${i.ansprechen ? 'checked' : ''}> beim nächsten Mal ansprechen</label>` : ''}</div>`}
        <button type="button" class="icon-btn pr-weg" data-rgweg aria-label="Verwerfen">${icon('x')}</button></div>`;
    };
    const ohneFoto = s.fotos.filter((id) => bilder.has(id) && !items.some((i) => (i.fotos || []).includes(id)));
    const gruppen = [...KAT, ['anwesend', 'Wer war da (Tagebuch)']].map(([k, n]) => ({ k, n, l: offenL.filter((i) => i.kat === k) })).filter((g) => g.l.length);
    const erledigt = items.filter((i) => i.uebernommen).length, verworfen = items.filter((i) => i.weg).length;
    main().innerHTML = `<div id="rgSeite" class="rg-seite">
      <div class="pr-kopf rg-kopf"><span class="pr-stand">${offenL.length} offen${erledigt ? ` · ${erledigt} übernommen` : ''}${verworfen ? ` · ${verworfen} verworfen` : ''} · Aufnahme vom ${esc(tagT(s.t))}</span>
        ${offenL.length ? `<button type="button" class="btn secondary small" id="rgAlle">${icon('check')} Alle bestätigen</button>` : ''}</div>
      ${!offenL.length ? '<p class="hint">Nichts mehr offen.</p>' : ''}
      <p class="hint">Haken = stimmt so. Falsch eingeordnet? Über „Nach …“ verschieben. Kreuz = weg. Text antippen = ändern. Geschrieben wird nur, was einen Haken hat.</p>
      ${gruppen.map((g) => `<b class="pr-sub">${esc(g.n)}</b>${g.l.map(zeile).join('')}`).join('')}
      ${ohneFoto.length ? `<b class="pr-sub">Fotos ohne Zuordnung</b><p class="hint" style="margin-top:0">Liegen in den Bildern des Projekts und im Tagebuch des Tages. Antippen, um sie einem Mangel oder Änderungswunsch zu geben.</p>
        <div class="rg-fotos">${ohneFoto.map((id) => `<button type="button" class="mg-foto" data-rgfz="${esc(id)}"><img src="${bilder.get(id).thumb}" alt=""></button>`).join('')}</div>` : ''}
      ${offenL.length ? `<button type="button" class="btn big block" id="rgUeb" style="margin-top:16px">${icon('check')} Bestätigte übernehmen (${offenL.filter((i) => i.ok).length})</button>` : `<button type="button" class="btn big block" id="rgZu" style="margin-top:16px">Zurück zur Baustelle</button>`}
      ${s.teile.length || s.notiz ? `<details class="rg-text"><summary>Gesagt und geschrieben</summary><p>${esc(textVon(s)).replace(/\n/g, '<br>')}</p></details>` : ''}
    </div>`;
    const speichern = async () => { await sichern(w.id, s); neu(); };
    $$('[data-rgi]').forEach((z) => {
      const i = items.find((x) => x.id === z.dataset.rgi); if (!i) return;
      $('[data-rgok]', z).onclick = () => { i.ok = !i.ok; speichern(); };
      $('[data-rgweg]', z).onclick = () => { i.weg = true; i.ok = false; speichern(); };
      $('[data-rgtx]', z).onclick = async () => { const v = await sheet(katName(i.kat), [], { text: 'Text ändern', value: i.text }); if (v && typeof v === 'object' && v.text?.trim()) { i.text = v.text.trim(); speichern(); } };
      $$('[data-rgf]', z).forEach((f) => (f.onchange = () => {
        const k = f.dataset.rgf;
        if (k === 'kat') { i.kat = f.value; if (i.kat !== 'fortschritt') i.schrittId = ''; }
        else if (k === 'schritt') i.schrittId = f.value;
        else if (k === 'bereich') i.bereichId = f.value;
        else if (k === 'partner') i.partnerId = f.value;
        else if (k === 'ansprechen') i.ansprechen = f.checked;
        speichern();
      }));
      $$('[data-rgfx]', z).forEach((b) => (b.onclick = () => { i.fotos.splice(+b.dataset.rgfx, 1); speichern(); }));
    });
    $$('[data-rgfz]').forEach((b) => (b.onclick = async () => {
      const ziele = offenL.filter((i) => i.kat === 'mangel' || i.kat === 'aenderung');
      if (!ziele.length) return toast('Es gibt hier keinen Mangel und keinen Änderungswunsch.');
      const v = await sheet('Foto zuordnen', ziele.map((i) => ({ label: i.text, sub: katName(i.kat), icon: icon(i.kat === 'mangel' ? 'x' : 'edit'), value: i.id })));
      const i = v && items.find((x) => x.id === v); if (!i) return;
      (i.fotos ||= []).push(b.dataset.rgfz); speichern();
    }));
    if ($('#rgAlle')) $('#rgAlle').onclick = () => { for (const i of offenL) i.ok = true; speichern(); };
    if ($('#rgZu')) $('#rgZu').onclick = zurueck;
    if ($('#rgUeb')) $('#rgUeb').onclick = async () => {
      const n = offenL.filter((i) => i.ok).length;
      if (!n) return toast('Noch nichts bestätigt. Haken setzen oder „Alle bestätigen“.');
      $('#rgUeb').disabled = true;
      try {
        const w2 = await kvGet('wohnung:' + w.id);
        const r = await uebernehmen(w2, list, s);
        toast(r.join(', ') + ' übernommen', 4500);
        if (state.wohnung?.id === w.id) state.wohnung = w2;
        if (!offeneItems(s).length) zurueck(); else neu();
      } catch (e) { toast('Übernehmen ging nicht: ' + (e?.message || e), 6000); $('#rgUeb').disabled = false; }
    };
  }

  /** Bestätigte Punkte schreiben (w frisch geladen). → kurze Zusammenfassung ['2 Mängel', …] */
  async function uebernehmen(w, list, s) {
    const l = offeneItems(s).filter((i) => i.ok), datum = iso(new Date(s.t));
    const n = { mangel: 0, aenderung: 0, fortschritt: 0, tagebuch: 0 };
    const tb = { text: [], probleme: [], anwesend: [], ansprechen: false };
    const fristN = zahl('maengelFristTage', 14);
    for (const i of l) {
      if (i.kat === 'mangel') { const m = Maengel.anlegen(w, { text: i.text, bereichId: i.bereichId, partnerId: i.partnerId, fotos: i.fotos || [], ansprechen: !!i.ansprechen, frist: fristN > 0 ? plusTage(fristN) : '' }); i.uebernommen = { art: 'mangel', id: m.id }; n.mangel++; }
      else if (i.kat === 'aenderung') { const a = await Maengel.aenderungAnlegen(w, { text: i.text, bereichId: i.bereichId, fotos: i.fotos || [], ansprechen: !!i.ansprechen }); i.uebernommen = { art: 'aenderung', id: a.id }; n.aenderung++; }
      else if (i.kat === 'fortschritt' && i.schrittId) {
        let x;
        if (i.schrittId === '__neu') { x = { id: uid(), name: i.text, raum: '', fertig: Date.now(), wer: werKurz(), notiz: '' }; (w.schritte ||= []).push(x); }
        else { x = (w.schritte || []).find((y) => y.id === i.schrittId); if (x && !x.fertig) { x.fertig = Date.now(); x.wer = werKurz(); } }
        if (x) { i.uebernommen = { art: 'fortschritt', id: x.id }; n.fortschritt++; } else { i.uebernommen = { art: 'tagebuch' }; n.tagebuch++; }
        tb.text.push(i.text); // was gemacht wurde, steht auch im Tagebuch des Tages
      }
      else if (i.kat === 'anwesend') { tb.anwesend.push({ ...(window.Tagebuch?.personAus(i.text) || { name: i.text }), von: i.von || '', bis: i.bis || '' }); i.uebernommen = { art: 'tagebuch' }; }
      else { (i.kat === 'problem' ? tb.probleme : tb.text).push(i.text); if (i.ansprechen) tb.ansprechen = true; i.uebernommen = { art: 'tagebuch' }; n.tagebuch++; }
    }
    if (window.Tagebuch && (tb.text.length || tb.probleme.length || tb.anwesend.length)) {
      const e = Tagebuch.anlegen(w, { datum, text: tb.text.join('\n'), probleme: tb.probleme.join('\n'), anwesend: tb.anwesend, ansprechen: tb.ansprechen });
      for (const i of l) if (i.uebernommen?.art === 'tagebuch') i.uebernommen.id = e.id;
    }
    if (!offeneItems(s).length) s.geprueft = { t: Date.now(), wer: werKurz(), n: (s.items || []).filter((i) => i.uebernommen).length };
    if (!offeneItems(s).length) s.stand = 'fertig';
    w.baustelleAufnahmen = sitzungen(w).filter((x) => x.id !== s.id).concat(s).sort((a, b) => a.t - b.t);
    await Projekt.save(w);
    const out = [];
    if (n.mangel) out.push(`${n.mangel} ${n.mangel === 1 ? 'Mangel' : 'Mängel'}`);
    if (n.aenderung) out.push(`${n.aenderung} ${n.aenderung === 1 ? 'Änderungswunsch' : 'Änderungswünsche'}`);
    if (n.fortschritt) out.push(`${n.fortschritt} ${n.fortschritt === 1 ? 'Schritt' : 'Schritte'} abgehakt`);
    if (n.tagebuch || tb.anwesend.length) out.push('Tagebuch');
    return out.length ? out : ['Nichts'];
  }

  // ---------- Karte im Projekt (Reiter Baustelle, oben) ----------
  function karte(w) {
    const o = offen(w);
    return `<div class="card rg-karte" id="wRundgang">
      <button type="button" class="cta slim rg-cta" data-rg="baustelle"><span class="cta-ico">${icon('mic')}</span><span class="cta-t"><b>Baustelle</b><span>Fotos und frei einsprechen, ${hatKi() ? 'die KI sortiert' : 'kommt ins Tagebuch'}</span></span>${icon('chevron', 'cta-chev')}</button>
      <button type="button" class="btn secondary small" data-rg="begehung">${icon('users')} Baubegehung mit Merkliste</button>
      ${o.map((s) => `<button type="button" class="notice plain rg-offen" data-rgs="${esc(s.id)}">${icon('clipboard')}<span><b>${esc(s.art === 'begehung' ? 'Baubegehung' : 'Aufnahme')} vom ${esc(tagT(s.t))}</b> · ${s.stand === 'aufnahme' ? 'noch nicht sortiert' : `${offeneItems(s).length} ${offeneItems(s).length === 1 ? 'Punkt' : 'Punkte'} noch nicht bestätigt`}</span>${icon('chevron')}</button>`).join('')}
    </div>`;
  }
  function binden(root, w, zurueck) {
    $$('[data-rg]', root).forEach((b) => (b.onclick = () => view(w.id, { art: b.dataset.rg, terminId: b.dataset.rg === 'begehung' ? terminHeute(w.id) : '', zurueck })));
    $$('[data-rgs]', root).forEach((b) => (b.onclick = () => { const s = sitzungen(w).find((x) => x.id === b.dataset.rgs); view(w.id, { art: s?.art, sid: b.dataset.rgs, zurueck }); }));
  }
  /** Baubegehung heute im Kalender zu diesem Projekt (für terminId). */
  function terminHeute(wid) {
    try { const h = iso(new Date()); return (window.Kalender?.eintraege(h, h, { filter: false }) || []).find((e) => e.art === 'begehung' && e.projektId === wid && e.id && !e.typ)?.id || ''; } catch { return ''; }
  }
  /** Von der Seite Baustellen: Baustelle wählen, dann aufnehmen. */
  async function waehlen(liste) {
    if (!liste.length) return toast('Gerade keine Baustelle.');
    const v = liste.length === 1 ? liste[0].w.id : await sheet('Welche Baustelle?', liste.map(({ w }) => ({ label: w.titel || 'Projekt', sub: Kunden.name(Kunden.byId(w.kundeId)) || w.customer || '', icon: icon('home'), value: w.id })));
    if (v) view(v, { art: 'baustelle' });
  }

  return { view, karte, binden, merkliste, offen, sortieren, fotosZuordnen, uebernehmen, waehlen, KAT, _intern: { textMitZeit, neueSitzung, sichern } };
})();
