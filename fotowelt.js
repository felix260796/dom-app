'use strict';
/* DOM – Fotowelt je Projekt und Bereich (v159, Runde 19 B3) und Zwischenstand an den Kunden (B11).
 * Fotos bleiben, wo sie immer liegen (bilder.js: 'bilder:<kunde>:<objekt>', b.projektId, b.bereichId). Neu am Bild, alles optional:
 *   b.von = { art: 'team'|'sub'|'kunde'|'andere', id, name }  (Absender: wer hat das Foto gemacht oder geschickt)
 *   b.quelle = 'kamera' (in DOM aufgenommen) | 'geteilt' („An DOM teilen“, Kamera oben, am PC hineingezogen) | 'mail' (vorgesehen für eine
 *              eigene E-Mail-Adresse später; noch nicht gebaut)
 *   b.paar = 'vorher' | 'nachher' (von Hand gewähltes Vorher/Nachher-Bild des Bereichs; sonst wählt DOM selbst)
 * Geteilte Fotos: zuordnen(daten, opt) schlägt Projekt und Bereich vor (laufende Projekte zuerst, Datum, Text; mit KI-Schlüssel
 * zusätzlich die KI mit Vorgabe promptFotoZuordnen), Felix bestätigt in einem kleinen Fenster und wählt den Absender.
 * Zwischenstand: zwischenstand(w, list, zurueck): Text (KI-Vorschlag aus Fortschritt und Tagebuch, sonst Vorgabe), 3–5 Fotos,
 * Versand nur per Tipp über Besuch.nachricht (Mail mit Anhang, WhatsApp, PDF). Protokoll w.zwischenstaende, Zeitleiste beim Kunden. */
window.Fotowelt = (() => {
  const team = () => window.Kalender?.team?.() || [];
  const ich = () => window.Kalender?.wer?.() || '';
  const meinName = () => team().find((p) => p.id === ich())?.name || '';
  const werKurz = () => meinName().split(' ')[0] || '';
  const firmaName = () => String(window.PL?.einstellungen?.firma || 'Dom Projektmanagement GmbH').split('\n')[0];
  const textVon = (k, werte) => vorgabeText(k, { firma: firmaName(), name: meinName(), ...werte }).replace(/\n{3,}/g, '\n\n').trim();
  const tagKurz = (t) => new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
  const tagLang = (t) => new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const isoVon = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const raumName = (r) => r?.room || (typeof roomType === 'function' ? roomType(r?.roomType).name : '') || 'Bereich';
  const wegGilt = (weg) => weg && (weg !== 'kopie' || confirm('Nachricht verschickt? Dann vermerkt DOM sie.'));
  const woerter = (s) => String(s || '').toLowerCase().split(/[^a-zäöüß0-9]+/).filter((x) => x.length > 2);

  // ---------- Absender ----------
  /** Absender für Fotos, die auf diesem Gerät gemacht werden (Besitzer des Geräts), sonst null. */
  function vonIch() { const p = team().find((x) => x.id === ich()); return p ? { art: 'team', id: p.id, name: String(p.name || '').split(' ')[0] } : null; }
  function absenderText(b) {
    const v = b?.von;
    if (v?.name) return v.name;
    if (v?.art === 'kunde') return 'Kunde';
    return b?.quelle === 'kamera' ? 'eigenes Foto' : '';
  }
  /** Auswahl der Absender für ein Projekt: Team, Subs im Projekt, Kunde, weitere Partner, andere Person. */
  function absenderOptionen(w) {
    const k = w ? Kunden.byId(w.kundeId) : null;
    const subs = w && window.Projekt?.subBeteiligt ? [...Projekt.subBeteiligt(w)] : [];
    const alle = window.Partner?.liste?.() || [];
    const name = (p) => window.Partner?.titel?.(p) || p.firma || p.inhaber || 'Partner';
    const opt = (v, l, sel) => `<option value="${esc(v)}" ${sel ? 'selected' : ''}>${esc(l)}</option>`;
    return {
      html: (wert = '') => `${opt('', 'nicht angegeben', !wert)}
        <optgroup label="Team">${team().map((p) => opt('team:' + p.id, p.name, wert === 'team:' + p.id)).join('')}</optgroup>
        ${subs.length ? `<optgroup label="Subunternehmer im Projekt">${subs.map((id) => alle.find((p) => p.id === id)).filter(Boolean).map((p) => opt('sub:' + p.id, name(p), wert === 'sub:' + p.id)).join('')}</optgroup>` : ''}
        ${k ? `<optgroup label="Kunde">${opt('kunde', Kunden.name(k) || 'Kunde', wert === 'kunde')}</optgroup>` : ''}
        <optgroup label="Weitere Partner">${alle.filter((p) => !subs.includes(p.id)).map((p) => opt('sub:' + p.id, name(p), wert === 'sub:' + p.id)).join('')}</optgroup>
        ${opt('andere', 'Andere Person …', false)}`,
      von: (v, andereName = '') => {
        if (!v) return null;
        if (v === 'andere') return andereName ? { art: 'andere', id: '', name: andereName } : null;
        if (v === 'kunde') return { art: 'kunde', id: k?.id || '', name: Kunden.name(k) || 'Kunde' };
        const [art, id] = v.split(':');
        if (art === 'team') { const p = team().find((x) => x.id === id); return p ? { art: 'team', id, name: String(p.name || '').split(' ')[0] } : null; }
        const p = alle.find((x) => x.id === id); return p ? { art: 'sub', id, name: name(p) } : null;
      },
      wert: (von) => (!von ? '' : von.art === 'kunde' ? 'kunde' : von.art === 'team' || von.art === 'sub' ? `${von.art}:${von.id}` : ''),
    };
  }

  // ---------- Daten ----------
  async function laden(w) {
    const k = Kunden.byId(w?.kundeId);
    if (!k) return { k: null, d: null, bilder: [] };
    const d = await Bilder.laden(k.id, w.objektId || '');
    return { k, d, bilder: d.bilder.filter((b) => b.projektId === w.id).sort((a, b) => a.t - b.t) };
  }
  /** Ein Bild ändern und speichern. */
  async function bildAendern(w, id, f) {
    const { k, d } = await laden(w); if (!d) return;
    const b = d.bilder.find((x) => x.id === id); if (!b) return;
    f(b, d); await Bilder.speichern(k.id, w.objektId || '', d);
  }
  /** Baustart als Zeitpunkt (Datum, sonst erster Wechsel auf „läuft“), 0 = keiner. */
  function grenze(w) {
    if (w?.baustart) return new Date(w.baustart + 'T00:00').getTime();
    const v = (w?.verlauf || []).find((x) => x && x.st === '');
    return v?.t || 0;
  }
  const echtesFoto = (b) => !b.zeichnung && !b.masstab;
  /** Vorher/Nachher eines Bereichs: von Hand markiert (b.paar), sonst Vorher = frühestes Foto (vor dem Baustart),
   *  Nachher = spätestes Foto nach dem Baustart. bilder aufsteigend nach Zeit. → { vorher, nachher } (Bild oder null) */
  function paar(w, bilder) {
    const g = grenze(w), f = bilder.filter(echtesFoto);
    let vorher = bilder.find((b) => b.paar === 'vorher') || null;
    if (!vorher && f.length && (!g || f[0].t < g)) vorher = f[0];
    let nachher = [...bilder].reverse().find((b) => b.paar === 'nachher') || null;
    if (!nachher && g) nachher = [...f].reverse().find((b) => b.t >= g && b.paar !== 'vorher') || null;
    if (nachher && vorher && nachher.id === vorher.id) nachher = null;
    return { vorher, nachher };
  }
  /** Gruppen je Bereich: [{ id, name, bilder (aufsteigend), vorher, nachher }]; '' = Allgemein (ohne oder unbekannter Bereich) zuletzt. */
  function gruppen(w, list, bilder) {
    const ids = new Set(list.map((r) => r.id)), out = [];
    for (const r of list) {
      const bb = bilder.filter((b) => b.bereichId === r.id);
      if (bb.length) out.push({ id: r.id, name: raumName(r), bilder: bb, ...paar(w, bb) });
    }
    const rest = bilder.filter((b) => !b.bereichId || !ids.has(b.bereichId));
    if (rest.length) out.push({ id: '', name: out.length ? 'Allgemein' : 'Alle Fotos', bilder: rest, ...paar(w, rest) });
    return out;
  }

  // ---------- Abschnitt im Reiter Baustelle ----------
  const offen = new Set(); // aufgeklappte Bereiche (nur solange die App offen ist)
  const MAX = 8;
  const kachel = (b, extra = '') => `<button type="button" class="fw-t${extra}" data-fwb="${esc(b.id)}">${b.thumb ? `<img src="${b.thumb}" alt="">` : icon('image')}
      <span class="fw-c">${esc([absenderText(b), tagKurz(b.t)].filter(Boolean).join(' · '))}</span>${b.paar ? `<i class="fw-m">${b.paar === 'vorher' ? 'Vorher' : 'Nachher'}</i>` : ''}</button>`;
  async function abschnitt(el, w, list, neu) {
    if (!el) return;
    const { k, bilder } = await laden(w);
    if (!k) { el.innerHTML = ''; return; }
    const gr = gruppen(w, list, bilder);
    const zs = (w.zwischenstaende || []).slice(-1)[0];
    el.innerHTML = `${gr.length ? gr.map((g) => {
        const key = w.id + '|' + g.id, alle = [...g.bilder].reverse(), zeig = offen.has(key) ? alle : alle.slice(0, MAX);
        return `<div class="card fw-g">
          <div class="fw-h"><b>${esc(g.name)}</b><span class="muted">${g.bilder.length} ${g.bilder.length === 1 ? 'Foto' : 'Fotos'}</span></div>
          ${g.vorher || g.nachher ? `<div class="fw-paar">${[['vorher', 'Vorher', g.vorher], ['nachher', 'Nachher', g.nachher]].map(([a, l, b]) => b
            ? `<button type="button" class="fw-pb" data-fwb="${esc(b.id)}"><img src="${b.thumb || ''}" alt=""><span><b>${l}</b> · ${esc(tagLang(b.t))}${b.paar ? '' : ' <small>(automatisch)</small>'}</span></button>`
            : `<div class="fw-pb leer"><span><b>${l}</b><br><small>${a === 'nachher' ? 'kommt nach dem Baustart' : 'kein Foto'}</small></span></div>`).join('')}</div>` : ''}
          <div class="fw-r">${zeig.map((b) => kachel(b)).join('')}${alle.length > zeig.length ? `<button type="button" class="fw-t mehr" data-fwmehr="${esc(key)}">+${alle.length - zeig.length}</button>` : ''}</div>
        </div>`;
      }).join('') : '<p class="muted" style="margin:6px 2px">Noch keine Fotos im Projekt.</p>'}
      <p class="hint" style="margin:4px 2px 0">Foto antippen: groß ansehen, als Vorher oder Nachher nehmen, Absender oder Bereich ändern.</p>
      ${k && bilder.length ? `<button type="button" class="btn secondary small" id="fwZs" style="margin-top:8px">${icon('share')} Zwischenstand an Kunden</button>
        ${zs ? `<p class="hint" style="margin:4px 2px 0">Zuletzt geschickt am ${esc(tagLang(zs.t))}${zs.weg ? ` per ${esc(Besuch.WEG_NAME?.[zs.weg] || zs.weg)}` : ''}.</p>` : ''}` : ''}`;
    const byId = new Map(bilder.map((b) => [b.id, b]));
    $$('[data-fwmehr]', el).forEach((x) => (x.onclick = () => { offen.add(x.dataset.fwmehr); abschnitt(el, w, list, neu); }));
    $$('[data-fwb]', el).forEach((x) => (x.onclick = async () => { const b = byId.get(x.dataset.fwb); if (b && (await bildMenue(w, list, b, gr))) abschnitt(el, w, list, neu); }));
    if ($('#fwZs', el)) $('#fwZs', el).onclick = () => zwischenstand(w, list, neu);
  }
  /** Antippen eines Fotos. → true, wenn sich etwas geändert hat. */
  async function bildMenue(w, list, b, gr) {
    const g = gr.find((x) => x.bilder.some((y) => y.id === b.id));
    const v = await sheet([absenderText(b), tagLang(b.t)].filter(Boolean).join(' · ') || 'Foto', [
      { label: 'Groß ansehen', icon: icon('search'), value: 'gross' },
      ...(b.paar !== 'vorher' ? [{ label: 'Als Vorher-Bild nehmen', sub: g ? `für ${g.name}` : '', icon: icon('image'), value: 'vorher' }] : []),
      ...(b.paar !== 'nachher' ? [{ label: 'Als Nachher-Bild nehmen', sub: g ? `für ${g.name}` : '', icon: icon('image'), value: 'nachher' }] : []),
      ...(b.paar ? [{ label: 'Markierung entfernen', sub: 'DOM wählt Vorher/Nachher wieder selbst', icon: icon('x'), value: 'ohne' }] : []),
      { label: 'Absender ändern', sub: absenderText(b) || 'nicht angegeben', icon: icon('user'), value: 'von' },
      { label: 'Bereich ändern', sub: g?.name || '', icon: icon('home'), value: 'bereich' },
    ]);
    if (!v) return false;
    if (v === 'gross') { const data = (await kvGet('bild:' + b.id)) || b.thumb; await pdfAnsicht(data, [absenderText(b), tagLang(b.t)].filter(Boolean).join(' · ') || 'Foto'); return false; }
    if (v === 'vorher' || v === 'nachher' || v === 'ohne') {
      const bereich = b.bereichId && list.some((r) => r.id === b.bereichId) ? b.bereichId : '';
      await bildAendern(w, b.id, (x, d) => {
        if (v !== 'ohne') for (const y of d.bilder) if (y.projektId === w.id && y.paar === v && (list.some((r) => r.id === y.bereichId) ? y.bereichId : '') === bereich) delete y.paar;
        if (v === 'ohne') delete x.paar; else x.paar = v;
      });
      return true;
    }
    if (v === 'von') {
      const o = absenderOptionen(w), k = Kunden.byId(w.kundeId), subs = [...(Projekt.subBeteiligt?.(w) || [])];
      const items = [...team().map((p) => ({ label: p.name, icon: icon('user'), value: 'team:' + p.id })),
        ...subs.map((id) => Partner.byId?.(id)).filter(Boolean).map((p) => ({ label: Partner.titel?.(p) || p.firma, sub: 'Subunternehmer im Projekt', icon: icon('wrench'), value: 'sub:' + p.id })),
        ...(k ? [{ label: Kunden.name(k) || 'Kunde', sub: 'Kunde', icon: icon('home'), value: 'kunde' }] : []),
        { label: 'Anderer Subunternehmer …', icon: icon('users'), value: 'partner' }, { label: 'Andere Person …', icon: icon('edit'), value: 'andere' }, { label: 'Nicht angegeben', icon: icon('x'), value: 'leer' }];
      let a = await sheet('Wer hat das Foto gemacht oder geschickt?', items);
      if (!a) return false;
      let von = null;
      if (a === 'partner') { const p = await Partner.waehlen?.('Welcher Subunternehmer?'); if (!p) return false; von = { art: 'sub', id: p.id, name: Partner.titel?.(p) || p.firma }; }
      else if (a === 'andere') { const n = prompt('Name'); if (!n?.trim()) return false; von = { art: 'andere', id: '', name: n.trim() }; }
      else if (a !== 'leer') von = o.von(a);
      await bildAendern(w, b.id, (x) => { if (von) x.von = von; else delete x.von; });
      return true;
    }
    if (v === 'bereich') {
      const r = await sheet('Welcher Bereich?', [{ label: 'Allgemein', sub: 'kein Bereich', icon: icon('home'), value: '__' }, ...list.map((x) => ({ label: raumName(x), icon: typeof roomIcon === 'function' ? roomIcon(x.roomType) : icon('home'), value: x.id }))]);
      if (!r) return false;
      await bildAendern(w, b.id, (x) => { if (r === '__') delete x.bereichId; else x.bereichId = r; delete x.paar; });
      return true;
    }
    return false;
  }

  // ---------- Geteilte Fotos zuordnen ----------
  /** Projekte als Ziel, die passendsten zuerst: laufende, dann eingeplante, Foto-Datum im Bauzeitraum, Text passt zu Kunde/Projekt/Anschrift. */
  async function kandidaten({ t = Date.now(), text = '' } = {}) {
    const tw = woerter(text);
    const idx = (await projectIndex()).filter((x) => x.kind === 'wohnung' && !['abgesagt', 'bezahlt'].includes(Projekt.norm(x.status)));
    return idx.map((x) => {
      const st = Projekt.norm(x.status), grund = [];
      let s = { '': 40, geplant: 30, fertig: 12, rechnung: 8 }[st] ?? 4;
      if (st === '') grund.push('Baustelle läuft'); else if (st === 'geplant') grund.push('eingeplant');
      const bs = x.baustart ? new Date(x.baustart + 'T00:00').getTime() : 0;
      if (bs && t >= bs - 864e5 && ['', 'geplant'].includes(st)) { s += 10; grund.push('Foto nach dem Baustart'); }
      if (tw.length) {
        const hay = woerter([x.titel, x.customer, x.address, x.room].join(' '));
        const n = tw.filter((a) => hay.some((h) => h.startsWith(a) || a.startsWith(h))).length;
        if (n) { s += 15 * n; grund.push('passt zum Text'); }
      }
      return { x, s, grund };
    }).sort((a, b) => b.s - a.s || (b.x.updated || 0) - (a.x.updated || 0));
  }
  /** Mit KI-Schlüssel: Projekt und Bereich aus dem Bild und den Kandidaten. → { projektId, bereich } oder null */
  async function kiVorschlag(data, kand) {
    if (!state.settings.apiKey || typeof geminiText !== 'function' || !kand.length) return null;
    try {
      const zeilen = [];
      for (const { x } of kand.slice(0, 10)) {
        const w = await kvGet('wohnung:' + x.id); const rs = w ? (await Projekt.raeume(w)).map(raumName) : [];
        zeilen.push(`${x.id}: ${[x.titel, x.customer, x.address].filter(Boolean).join(' · ')} · status ${Projekt.statusKurz?.(x.status) || x.status || 'läuft'}${x.baustart ? ` · start ${x.baustart}` : ''} · areas: ${rs.join(', ') || '-'}`);
      }
      const txt = await geminiText([{ text: `${vorgabe('promptFotoZuordnen')}\n\nToday: ${isoVon(Date.now())}\nProjects:\n${zeilen.join('\n')}` }, { inline_data: { mime_type: 'image/jpeg', data: String(data).split(',')[1] } }], true,
        { responseSchema: { type: 'OBJECT', properties: { projektId: { type: 'STRING' }, bereich: { type: 'STRING' } } } });
      const j = JSON.parse(txt);
      return kand.some((c) => c.x.id === j.projektId) ? j : null;
    } catch (e) { console.warn('Foto zuordnen (KI)', e); return null; }
  }
  /** Fotos (DataURLs, schon verkleinert) einem Projekt und Bereich zuordnen. Fenster: Projekt, Bereich, Absender, Notiz.
   *  opt = { quelle ('geteilt'), text (Dateiname oder Beschriftung), t (Aufnahmezeit, sonst jetzt), wid (vorgewähltes Projekt) }
   *  → { wid, n } oder null (abgebrochen). Nichts geht raus. */
  async function zuordnen(daten, { quelle = 'geteilt', text = '', t = 0, wid = '' } = {}) {
    daten = (daten || []).filter(Boolean);
    if (!daten.length) return null;
    const kand = await kandidaten({ t: t || Date.now(), text });
    if (wid && !kand.some((c) => c.x.id === wid)) { const x = (await projectIndex()).find((y) => y.id === wid); if (x) kand.unshift({ x, s: 999, grund: ['geöffnet'] }); }
    if (!kand.length) { toast('Es gibt noch kein Projekt. Fotos bitte über den Kunden ablegen.', 5000); return null; }
    let ki = null;
    if (!wid) { toast('DOM sucht das passende Projekt …', 15000); ki = await kiVorschlag(daten[0], kand); $('#toast').hidden = true; }
    const start = wid || ki?.projektId || kand[0].x.id;
    const wCache = new Map();
    const wLaden = async (id) => { if (!wCache.has(id)) { const w = await kvGet('wohnung:' + id); wCache.set(id, w ? { w, list: await Projekt.raeume(w) } : null); } return wCache.get(id); };
    const bereichVorschlag = (list, pid) => {
      if (ki?.bereich && pid === ki.projektId) { const r = list.find((x) => raumName(x).toLowerCase() === String(ki.bereich).toLowerCase()); if (r) return r.id; }
      const tw = woerter(text); const r = tw.length ? list.find((x) => woerter(raumName(x)).some((h) => tw.includes(h))) : null;
      return r?.id || '';
    };
    return new Promise((res) => {
      const el = document.createElement('div'); el.className = 'sheet-bg fest';
      el.innerHTML = `<div class="sheet nf-sheet fw-sheet" role="dialog" aria-label="Fotos zuordnen"><div class="sheet-h"><b>${daten.length === 1 ? 'Foto zuordnen' : `${daten.length} Fotos zuordnen`}</b><button class="icon-btn" data-x aria-label="Schließen">${icon('x')}</button></div>
        <div class="nf-body">
          <div class="fw-vor">${daten.slice(0, 6).map((d) => `<img src="${d}" alt="">`).join('')}${daten.length > 6 ? `<span class="muted">+${daten.length - 6}</span>` : ''}</div>
          <label for="fwP">Projekt</label>
          <select id="fwP">${kand.slice(0, 30).map((c) => `<option value="${esc(c.x.id)}" ${c.x.id === start ? 'selected' : ''}>${esc([c.x.titel || 'Projekt', c.x.customer].filter(Boolean).join(' · '))}</option>`).join('')}</select>
          <p class="hint" id="fwPh" style="margin:0"></p>
          <label for="fwB">Bereich</label><select id="fwB"></select>
          <label for="fwV">Absender</label><select id="fwV"></select>
          <input type="text" id="fwVn" placeholder="Name der Person" hidden>
          <label for="fwT">Notiz (optional)</label><input type="text" id="fwT" value="${esc(/\.(jpe?g|png|heic|webp)$/i.test(text) ? '' : text)}" placeholder="z. B. Fliesen Wand fertig">
          <button type="button" class="btn block" id="fwOk">${icon('check')} Ablegen</button>
        </div></div>`;
      let wahl = null;
      const close = (v) => { el.classList.remove('on'); setTimeout(() => el.remove(), 180); res(v); };
      const projektSetzen = async (id) => {
        const p = await wLaden(id); wahl = p;
        const c = kand.find((x) => x.x.id === id);
        $('#fwPh', el).textContent = [ki?.projektId === id ? 'Vorschlag der KI' : '', ...(c?.grund || [])].filter(Boolean).join(', ');
        const list = p?.list || [], b0 = bereichVorschlag(list, id);
        $('#fwB', el).innerHTML = `<option value="">Allgemein</option>${list.map((r) => `<option value="${esc(r.id)}" ${r.id === b0 ? 'selected' : ''}>${esc(raumName(r))}</option>`).join('')}`;
        const o = absenderOptionen(p?.w), alt = $('#fwV', el).value;
        $('#fwV', el).innerHTML = o.html(alt && alt !== 'andere' ? alt : '');
        $('#fwVn', el).hidden = $('#fwV', el).value !== 'andere';
      };
      el.onclick = (e) => { if (e.target === el || e.target.closest('[data-x]')) close(null); };
      $('#fwP', el).onchange = (e) => projektSetzen(e.target.value);
      $('#fwV', el).onchange = (e) => { $('#fwVn', el).hidden = e.target.value !== 'andere'; if (e.target.value === 'andere') $('#fwVn', el).focus(); };
      $('#fwOk', el).onclick = async () => {
        const w = wahl?.w; if (!w) return;
        const k = Kunden.byId(w.kundeId); if (!k) return toast('Das Projekt hat keinen Kunden.');
        $('#fwOk', el).disabled = true;
        const bid = $('#fwB', el).value, br = wahl.list.find((r) => r.id === bid);
        const von = absenderOptionen(w).von($('#fwV', el).value, $('#fwVn', el).value.trim());
        const notiz = $('#fwT', el).value.trim();
        const ordner = br ? (vorgabeText('ordnerBereich', { bereich: raumName(br), datum: new Date().toLocaleDateString('de-DE') }) || raumName(br)) : (vorgabeText('ordnerFotos', { datum: tagLang(Date.now()) }).trim() || 'Fotos');
        try {
          for (const d of daten) await Bilder.ablegen(k.id, w.objektId || '', d, ordner, w.id, { text: notiz, extra: { ...(bid ? { bereichId: bid } : {}), ...(von ? { von } : {}), quelle, ...(t && t < Date.now() ? { t } : {}) } });
        } catch (e) { $('#fwOk', el).disabled = false; return toast('Ablegen ging nicht: ' + (e.message || e), 5000); }
        toast(`${daten.length === 1 ? 'Foto' : `${daten.length} Fotos`} bei „${w.titel || w.customer || 'Projekt'}“${br ? ` · ${raumName(br)}` : ''} abgelegt`, 4000);
        close({ wid: w.id, n: daten.length });
      };
      document.body.appendChild(el);
      projektSetzen(start);
      requestAnimationFrame(() => el.classList.add('on'));
    });
  }

  // ---------- Zwischenstand an den Kunden (B11) ----------
  /** Was in den letzten Tagen passiert ist: erledigte Schritte, Tagebuch, Stand. */
  function stoff(w) {
    const tage = Math.max(1, +vorgabe('zwischenstandTage') || 7), seit = Date.now() - tage * 864e5, seitIso = isoVon(seit);
    const s = Array.isArray(w.schritte) ? w.schritte : [];
    const fertig = s.filter((x) => x.fertig && x.fertig >= seit).map((x) => x.name).filter(Boolean);
    const tb = (window.Tagebuch?.sortiert?.(w) || []).filter((e) => e.datum >= seitIso).reverse();
    return { tage, fertig, n: s.length, nFertig: s.filter((x) => x.fertig).length, offen: s.filter((x) => !x.fertig).slice(0, 4).map((x) => x.name), tb };
  }
  function standardText(w, k) {
    const st = stoff(w);
    return textVon('textZwischenstand', { anrede: Kunden.briefAnrede?.(k) || 'Guten Tag,', projekt: w.titel || 'Projekt', erledigt: st.fertig.length ? st.fertig.join(', ') : 'die Arbeiten laufen nach Plan',
      fortschritt: st.n ? `${st.nFertig} von ${st.n} Arbeitsschritten erledigt` : '', als_naechstes: st.offen.join(', '), tage: String(st.tage) });
  }
  async function kiText(w, k) {
    const st = stoff(w);
    const zeilen = [`Project: ${w.titel || ''}`, `Customer salutation line to start with: ${Kunden.briefAnrede?.(k) || 'Guten Tag,'}`, `Signature: ${meinName()}, ${firmaName()}`,
      `Steps finished in the last ${st.tage} days: ${st.fertig.join('; ') || '-'}`, `Progress: ${st.nFertig} of ${st.n} steps`, `Next steps: ${st.offen.join('; ') || '-'}`,
      ...st.tb.map((e) => `Diary ${e.datum}: ${e.text || '-'}${e.probleme ? ` | problems (internal): ${e.probleme}` : ''}`)];
    return String(await geminiText([{ text: `${vorgabe('promptZwischenstand')}\n\n${zeilen.join('\n')}` }])).trim();
  }
  /** Seite „Zwischenstand an Kunden“: Text, Fotos wählen, senden (nur per Tipp). */
  async function zwischenstand(w, list, zurueck) {
    const k = Kunden.byId(w.kundeId); if (!k) return toast('Bitte zuerst einen Kunden zuordnen.');
    const { bilder } = await laden(w);
    const fotos = [...bilder].reverse().filter(echtesFoto).slice(0, 30);
    const nVor = Math.max(0, +vorgabe('zwischenstandFotos') || 4);
    const gewaehlt = new Set(fotos.slice(0, nVor).map((b) => b.id));
    const ki = !!state.settings.apiKey && typeof geminiText === 'function';
    let text = standardText(w, k);
    const zur = () => (zurueck ? zurueck() : Projekt.oeffnen(w.id));
    const render = () => {
      header('Zwischenstand an Kunden', [w.titel, Kunden.name(k)].filter(Boolean).join(' · '), { label: 'Zurück', fn: zur });
      main().innerHTML = `<div class="card kform">
          <label style="margin-top:0" for="zsText">Text</label>
          <textarea id="zsText" data-frei rows="8">${esc(text)}</textarea>
          ${ki ? `<button type="button" class="btn secondary small" id="zsKi" style="margin-top:6px">${icon('sparkle')} Vorschlag der KI</button>
          <p class="hint" style="margin:4px 0 0">Aus Baufortschritt und Bautagebuch der letzten ${esc(String(stoff(w).tage))} Tage. Bitte lesen und anpassen.</p>` : ''}
        </div>
        <div class="sec-h"><h2>Fotos</h2><span class="count" id="zsN">${gewaehlt.size}</span></div>
        <p class="hint" style="margin:0 2px 6px">Antippen wählt aus oder ab. Am besten 3 bis 5 Fotos.</p>
        <div class="fw-r zs-r">${fotos.map((b) => kachel(b, gewaehlt.has(b.id) ? ' on' : '')).join('') || '<p class="muted">Keine Fotos im Projekt.</p>'}</div>
        <button class="btn big block" id="zsSend" style="margin-top:14px">${icon('share')} Senden …</button>
        <p class="hint" style="margin:6px 2px 0">Nichts geht von selbst raus: Weg wählen (E-Mail, WhatsApp oder PDF).</p>`;
      $('#zsText').oninput = (e) => { text = e.target.value; };
      $$('[data-fwb]').forEach((x) => (x.onclick = () => { const id = x.dataset.fwb; if (gewaehlt.has(id)) gewaehlt.delete(id); else gewaehlt.add(id); x.classList.toggle('on', gewaehlt.has(id)); $('#zsN').textContent = gewaehlt.size; }));
      if ($('#zsKi')) $('#zsKi').onclick = async () => {
        const b = $('#zsKi'); b.disabled = true; b.textContent = 'KI schreibt …';
        try { const t = await kiText(w, k); if (t) { text = t; $('#zsText').value = t; } } catch (e) { toast('KI ging nicht: ' + (e.message || e), 5000); }
        b.disabled = false; b.innerHTML = `${icon('sparkle')} Vorschlag der KI`;
      };
      $('#zsSend').onclick = () => senden();
    };
    const senden = async () => {
      const ids = fotos.filter((b) => gewaehlt.has(b.id)).map((b) => b.id);
      const daten = []; for (const id of ids) daten.push((await kvGet('bild:' + id)) || fotos.find((b) => b.id === id)?.thumb);
      const werte = { projekt: w.titel || 'Projekt', datum: tagLang(Date.now()) };
      const betreff = textVon('textZwischenstandBetreff', werte) || 'Zwischenstand';
      const anschrift = Kunden.postanschrift?.(k) || Besuch.anschriftVon?.(k) || [];
      const datei = `Zwischenstand_${(w.titel || 'Projekt').replace(/[^\wäöüÄÖÜß-]+/g, '_').slice(0, 40)}_${isoVon(Date.now())}`;
      let pdf;
      try {
        pdf = await Besuch.brief({ anschrift, betreff, text, datei, danach: async ({ doc, y, M, platz }) => {
          let x = M; const bw = 82, bh = 61;
          y = await platz(y + 2, bh);
          for (const [i, d] of daten.entries()) {
            if (!d) continue;
            try { await addFit(doc, d, x, y, bw, bh, 'JPEG'); } catch (e) { console.warn(e); }
            if (i % 2 === 0) x = M + bw + 6; else { x = M; y = await platz(y + bh + 5, bh); }
          }
        } });
      } catch (e) { console.error(e); return toast('PDF ging nicht: ' + (e.message || e), 5000); }
      const jpgs = [];
      for (const [i, d] of daten.entries()) { if (!d) continue; try { const bl = await (await fetch(d)).blob(); jpgs.push(new File([bl], `Foto_${i + 1}.jpg`, { type: bl.type || 'image/jpeg' })); } catch {} }
      const empf = window.Projekt?.nachfassEmpfaenger?.(k) || k;
      const weg = await Besuch.nachricht(empf, 'Zwischenstand an den Kunden', text, betreff, { anhang: pdf, zusatz: jpgs, datei, mail: Kunden.angebotMail?.(k), mailLabel: 'für Angebote' });
      if (!wegGilt(weg)) return;
      const w2 = (await kvGet('wohnung:' + w.id)) || w;
      (w2.zwischenstaende ||= []).push({ id: uid(), t: Date.now(), wer: werKurz(), weg, text, fotos: ids });
      await Projekt.save(w2); w.zwischenstaende = w2.zwischenstaende;
      k.zeitleiste = [...(Array.isArray(k.zeitleiste) ? k.zeitleiste : []), { id: uid(), t: Date.now(), art: weg === 'mail' ? 'mail' : 'notiz', text: `Zwischenstand geschickt per ${Besuch.WEG_NAME?.[weg] || weg}: Projekt „${w.titel || 'Projekt'}“, ${ids.length} ${ids.length === 1 ? 'Foto' : 'Fotos'}`, wer: werKurz() }];
      await Kunden.speichern(k);
      toast('Zwischenstand vermerkt');
      zur();
    };
    render(); window.scrollTo(0, 0);
  }

  return { vonIch, absenderText, laden, gruppen, paar, grenze, abschnitt, kandidaten, kiVorschlag, zuordnen, zwischenstand, stoff, standardText };
})();
