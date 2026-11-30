'use strict';
/* DOM – Kunden: Kundenkarte mit Kontaktdaten, Objekten (Anschriften) und Projekten.
 * Speicher: 'kunde:<id>' { id, kind:'kunde', anrede, vorname, name, telefon, email, geburtstag (JJJJ-MM-TT),
 *   privat (Privatanschrift, eine Zeile mit Kommas), weitere:[{ art:'tel'|'mail', label, wert }],
 *   hv:{ firma, ansprech, telefon, email, anschrift } (nur bei Anrede „Hausverwaltung“: Eigentümer, vertreten durch …),
 *   objekte:[{ id, name, adresse, notiz, schluessel, kontakte:[{ id, name, telefon, email }] }], notiz, nr, created, updated }
 * Ein Projekt ('wohnung:<id>') gehört zu einem Kunden (kundeId) und einem seiner Objekte (objektId).
 * Nummern: Kundennummer fortlaufend ab 1001, Projektnummer = Kundennummer-laufende Nummer (1001-01, 1001-02).
 * So sieht man an jeder Projektnummer sofort, zu welchem Kunden sie gehört.
 * w.customer und w.address bleiben als Anzeige-Kopie erhalten (Angebot, Mappen, Baumappe, Cloud-Abgleich).
 * Alle Kunden liegen beim Start im Speicher (sind klein), dadurch ist die Suche sofort da.
 * Baut auf core.js/app.js/projekt.js auf (state, kvGet/kvSet/kvDel, db, header, icon, sheet, …). */
window.Kunden = (() => {
  const alle = new Map();
  const key = (id) => 'kunde:' + id;
  // Kundenart (seit v112, Runde 13): Privat (Herr, Frau, Herr und Frau, Familie), Firma (Ansprechpartner aus der Personen-Liste,
  // Rechnungs-Mail, USt-IdNr., § 13b), WEG (Hausverwaltung = Kunde der Art Firma, Ansprechpartnerin aus deren Personen).
  // k.anrede bleibt dazu passend ('Firma' bzw. 'Hausverwaltung'), damit ältere Stellen weiterlaufen. Regel: Kunde ist, wer bezahlt.
  const ARTEN = [['privat', 'Privat'], ['firma', 'Firma'], ['weg', 'WEG']];
  const ANREDEN = [['', '–'], ['Herr', 'Herr'], ['Frau', 'Frau'], ['Herr und Frau', 'Herr und Frau'], ['Familie', 'Familie']];
  const PANREDEN = [['', '–'], ['Herr', 'Herr'], ['Frau', 'Frau']];
  const istHv = (k) => k?.anrede === 'Hausverwaltung';
  const PFELDER = ['anrede', 'vorname', 'name', 'rolle', 'telefon', 'telArt', 'email', 'mailArt', 'geburtstag', 'gebArt', 'notiz'];
  const normPerson = (p) => { for (const f of PFELDER) p[f] = String(p[f] ?? ''); p.id ||= uid(); p.weitere = Kontakt.norm(p.weitere); return p; };
  /** Name einer Person aus der Personen-Liste: „Frau Anna Schmid“. */
  const personName = (p) => (p ? [['Herr', 'Frau'].includes(p.anrede) ? p.anrede : '', p.vorname, p.name].map((x) => String(x || '').trim()).filter(Boolean).join(' ') : '');
  const person = (k, id) => (id && k?.personen?.find((p) => p.id === id)) || null;
  /** Hausverwaltung einer WEG (ein Kunde der Art Firma) oder null. */
  const hvVon = (k) => (k?.art === 'weg' && k.hvId ? byId(k.hvId) : null);
  const anredeFuer = (p) => (p?.anrede === 'Herr' && p.name.trim() ? `Sehr geehrter Herr ${p.name.trim()},` : p?.anrede === 'Frau' && p.name.trim() ? `Sehr geehrte Frau ${p.name.trim()},` : 'Sehr geehrte Damen und Herren,');

  // ---------- Daten ----------
  const norm = (k) => {
    for (const f of ['anrede', 'vorname', 'name', 'telefon', 'telArt', 'email', 'mailArt', 'geburtstag', 'gebArt', 'privat', 'notiz', 'nr', 'quelle']) k[f] = String(k[f] ?? '');
    k.weitere = Kontakt.norm(k.weitere);
    k.hv = k.hv && typeof k.hv === 'object' ? k.hv : {};
    for (const f of ['firma', 'ansprech', 'telefon', 'email', 'anschrift']) k.hv[f] = String(k.hv[f] ?? '');
    k.art = ['privat', 'firma', 'weg'].includes(k.art) ? k.art : k.anrede === 'Firma' ? 'firma' : k.anrede === 'Hausverwaltung' ? 'weg' : 'privat';
    if (k.art === 'firma') k.anrede = 'Firma'; else if (k.art === 'weg') k.anrede = 'Hausverwaltung'; else if (['Firma', 'Hausverwaltung'].includes(k.anrede)) k.anrede = '';
    for (const f of ['ansprechId', 'rechnungMail', 'ustid', 'hvId', 'hvPersonId', 'empfohlenVon']) k[f] = String(k[f] ?? '');
    k.p13b = !!k.p13b;
    k.personen = (Array.isArray(k.personen) ? k.personen : []).filter((p) => p && typeof p === 'object').map(normPerson);
    k.objekte = Array.isArray(k.objekte) ? k.objekte.filter(Boolean) : [];
    for (const o of k.objekte) {
      o.id ??= uid();
      // Am Objekt (Runde 13): Schlüssel, Klingel, Etage, Aufzug, Parken
      for (const f of ['name', 'adresse', 'notiz', 'schluessel', 'klingel', 'etage', 'aufzug', 'parken']) o[f] = String(o[f] ?? '');
      // Ansprechpartner vor Ort: Liste (früher ein Name + Telefon)
      if (!Array.isArray(o.kontakte)) o.kontakte = [];
      if ((o.ansprech || o.ansprechTel) && !o.kontakte.length) o.kontakte.push({ id: 'a-' + o.id, name: String(o.ansprech || ''), telefon: String(o.ansprechTel || ''), email: '' });
      delete o.ansprech; delete o.ansprechTel;
      // Ansprechpartner vor Ort mit Rolle (Mieter, Hausmeister, Hausverwaltung oder eine Person des Kunden: personId)
      for (const x of o.kontakte) { x.id ||= uid(); for (const f of ['name', 'telefon', 'email', 'rolle', 'personId']) x[f] = String(x[f] ?? ''); }
    }
    return k;
  };
  const neu = (f = {}) => norm({ id: uid(), kind: 'kunde', created: Date.now(), ...f });
  async function laden() {
    const d = await db();
    const list = await new Promise((res, rej) => {
      const q = d.transaction('kv').objectStore('kv').getAll(IDBKeyRange.bound('kunde:', 'kunde:\uffff'));
      q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
    });
    const offen = state.kunde, tippt = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '');
    alle.clear();
    for (const k of list) if (k?.id) { alle.set(k.id, norm(k)); if (!(tippt && offen?.id === k.id)) stand.set(k.id, { telefon: k.telefon, email: k.email }); }
    // Offene Kundenkarte: während getippt wird, bleibt das bearbeitete Objekt maßgeblich
    if (offen && !offen.isNew) {
      if (!alle.has(offen.id)) state.kunde = null;
      else if (tippt) alle.set(offen.id, offen);
      else state.kunde = alle.get(offen.id);
    }
  }
  const byId = (id) => (id ? alle.get(id) : null) || null;
  const liste = () => [...alle.values()].sort((a, b) => sortName(a).localeCompare(sortName(b), 'de'));
  const sortName = (k) => `${k.name} ${k.vorname}`.trim().toLowerCase() || '~';

  /** Anzeigename: „Familie Müller“, „Herr Max Müller“, „Müller GmbH“. */
  function name(k) {
    if (!k) return '';
    if (k.art === 'firma' || k.art === 'weg') return k.name.trim();
    const n = [k.vorname, k.name].map((s) => s.trim()).filter(Boolean).join(' ');
    if (k.anrede === 'Familie') return `Familie ${k.name.trim() || k.vorname.trim()}`.trim();
    if (k.anrede === 'Herr' || k.anrede === 'Frau' || k.anrede === 'Herr und Frau') return n ? `${k.anrede} ${n}` : '';
    return n;
  }
  /** Briefanschrift (Zeilen): bei Hausverwaltung „Eigentümer, vertreten durch …“, sonst Name und Privatanschrift; null = keine eigene. */
  function postanschrift(k) {
    if (!k) return null;
    // WEG: „WEG Hauptstraße 5, vertreten durch …, z. Hd. …“, Anschrift der Hausverwaltung
    const H = hvVon(k);
    if (H) { const P = person(H, k.hvPersonId); return [k.name.trim(), 'vertreten durch ' + name(H), P && 'z. Hd. ' + personName(P), ...zeilen(H.privat)].filter(Boolean); }
    if (k.art === 'firma' && k.privat.trim()) { const P = person(k, k.ansprechId); return [k.name.trim(), P && 'z. Hd. ' + personName(P), ...zeilen(k.privat)].filter(Boolean); }
    if (istHv(k) && (k.hv.firma.trim() || k.hv.anschrift.trim()))
      return [name(k), k.hv.firma.trim() && 'vertreten durch ' + k.hv.firma.trim(), k.hv.ansprech.trim() && 'z. Hd. ' + k.hv.ansprech.trim(), ...zeilen(k.hv.anschrift)].filter(Boolean);
    return k.privat.trim() ? [name(k), ...zeilen(k.privat)] : null;
  }
  /** Anrede im Brief. */
  function briefAnrede(k) {
    const nn = k?.name.trim();
    const H = hvVon(k);
    if (H) return anredeFuer(person(H, k.hvPersonId));
    if (k?.art === 'firma') return anredeFuer(person(k, k.ansprechId));
    if (istHv(k)) {
      const m = /^(Herr|Frau)\s+(.+)$/.exec(k.hv.ansprech.trim());
      return m ? `Sehr geehrte${m[1] === 'Herr' ? 'r' : ''} ${m[1]} ${m[2].trim().split(/\s+/).pop()},` : 'Sehr geehrte Damen und Herren,';
    }
    if (!k || !(nn || k.vorname.trim())) return 'Sehr geehrte Damen und Herren,';
    if (k.anrede === 'Herr und Frau' && nn) return `Sehr geehrte Frau ${nn}, sehr geehrter Herr ${nn},`;
    if (k.anrede === 'Herr' && nn) return `Sehr geehrter Herr ${nn},`;
    if (k.anrede === 'Frau' && nn) return `Sehr geehrte Frau ${nn},`;
    if (k.anrede === 'Familie') return `Sehr geehrte Familie ${nn || k.vorname.trim()},`;
    if (k.anrede === 'Firma') return 'Sehr geehrte Damen und Herren,';
    return `Guten Tag ${name(k)},`;
  }
  const zeilen = (s) => String(s || '').split(/\s*,\s*|\n/).map((x) => x.trim()).filter(Boolean);
  const einzeilig = (s) => zeilen(s).join(', ');
  const objekt = (k, oid) => k?.objekte.find((o) => o.id === oid) || null;
  const objektText = (o) => (o ? [o.name.trim(), einzeilig(o.adresse)].filter(Boolean).join(' · ') : '');
  /** Kurze Ortsangabe für die Liste: erstes Objekt, sonst Privatanschrift. */
  const ort = (k) => einzeilig(k.objekte.find((o) => o.adresse.trim())?.adresse || k.privat);
  const initialen = (k) => (((k.anrede === 'Familie' || !k.vorname.trim() ? '' : k.vorname.trim()[0]) + (k.name.trim()[0] || '')) || name(k)[0] || '?').toUpperCase();

  /** Aus einem freien Namen („Familie Müller“, „Max Müller“) eine Kundenkarte machen. */
  function ausName(text) {
    let t = String(text || '').trim(), anrede = '';
    const m = t.match(/^(familie|herr|frau|firma)\s+/i);
    if (m) { anrede = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase(); t = t.slice(m[0].length).trim(); }
    if (/\b(gmbh|ag|kg|ug|e\.?\s?k\.?|gbr|ohg|verwaltung|hausverwaltung|weg)\b/i.test(t)) return { anrede: anrede || 'Firma', vorname: '', name: t };
    if (anrede === 'Familie' || anrede === 'Firma') return { anrede, vorname: '', name: t };
    const teile = t.split(/\s+/).filter(Boolean);
    if (teile.length < 2) return { anrede, vorname: '', name: t };
    return { anrede, vorname: teile.slice(0, -1).join(' '), name: teile[teile.length - 1] };
  }

  // ---------- Nummern ----------
  const ERSTE = 1001;
  // Nummern werden nie neu vergeben, auch nicht nach dem Löschen (höchste je vergebene steht in den Einstellungen)
  const naechsteNr = () => {
    const n = Math.max(ERSTE - 1, +state.settings.kundenNrBis || 0, ...[...alle.values()].map((k) => parseInt(k.nr, 10) || 0)) + 1;
    state.settings.kundenNrBis = n; saveSettings();
    return String(n);
  };
  /** Vorgangsnummer (seit v110): Kundennummer + laufende Nummer je Kunde, z. B. 1001-01. Einmal vergeben, nie wieder neu
   *  (höchste je Kunde in den Einstellungen, auch nach dem Löschen). Aufbau in Einstellungen › Abläufe (muss {kunde} enthalten).
   *  Ohne Kunde mit Nummer bleibt die Nummer leer, bis einer zugeordnet ist. Ältere Nummern (P2026-001) werden ersetzt. */
  const vgFmt = () => { const f = String(vorgabe('projektNrFormat') || ''); return f.includes('{kunde}') && f.includes('{nr}') ? f : '{kunde}-{nr}'; };
  const vgNr = (kn, n, jahr = new Date().getFullYear()) => vgFmt().replace('{kunde}', kn).replace('{jahr}', jahr).replace('{nr}', String(n).padStart(2, '0'));
  const vgMuster = (kn) => new RegExp('^' + vgFmt().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace('\\{kunde\\}', kn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).replace('\\{jahr\\}', '\\d{4}').replace('\\{nr\\}', '(\\d{2,})') + '$');
  async function projektNr(w, idx) {
    const k = w.kundeId ? byId(w.kundeId) : null;
    if (!k?.nr) return w.nr || '';
    const m = vgMuster(k.nr);
    if (w.nr && m.test(w.nr)) return w.nr;
    const vorhanden = (idx || (await projectIndex())).filter((x) => x.id !== w.id).map((x) => (m.exec(String(x.nr || '')) || [])[1]).filter(Boolean).map(Number);
    const bis = state.settings.vorgangNrBis || {};
    const n = Math.max(0, +bis[k.nr] || 0, ...vorhanden) + 1;
    state.settings.vorgangNrBis = { ...bis, [k.nr]: n }; saveSettings();
    return vgNr(k.nr, n, new Date(w.created || Date.now()).getFullYear());
  }
  /** Fehlende Nummern nachtragen: Kunden in der Reihenfolge, in der sie angelegt wurden, danach ihre Projekte. */
  // Haben zwei Geräte gleichzeitig (ohne Abgleich dazwischen) dieselbe Nummer vergeben, bekommt der später angelegte die nächste freie.
  const reihenfolge = (a, b) => (a.created || 0) - (b.created || 0) || a.id.localeCompare(b.id);
  async function nummern() {
    const vergeben = new Set();
    for (const k of [...alle.values()].sort(reihenfolge)) {
      if (k.nr && !vergeben.has(k.nr)) { vergeben.add(k.nr); continue; }
      if (k.nr) k.nr = '';
    }
    for (const k of [...alle.values()].filter((k) => !k.nr).sort(reihenfolge)) {
      k.nr = naechsteNr(); await speichern(k, true);
    }
    const idx = await projectIndex();
    let changed = false;
    const pv = new Set();
    for (const x of [...idx].sort(reihenfolge)) {
      if (x.kind !== 'wohnung' || !x.kundeId) continue;
      const k = byId(x.kundeId);
      const alt = x.nr && k?.nr && !vgMuster(k.nr).test(x.nr); // Nummer im alten Aufbau (P2026-001): einmal neu vergeben
      const doppelt = x.nr && pv.has(x.nr);
      if (x.nr && !doppelt && !alt) pv.add(x.nr);
      if (!k?.nr || (x.nr && !doppelt && !alt)) continue; // vergebene Nummern bleiben fest
      if (doppelt || alt) x.nr = '';
      const w = await kvGet('wohnung:' + x.id);
      if (!w) continue;
      if (doppelt || alt) w.nr = '';
      w.nr = await projektNr(w, idx);
      await kvSet('wohnung:' + w.id, w);
      x.nr = w.nr; pv.add(w.nr); changed = true;
    }
    if (changed) await kvSet('projectIndex', idx);
  }

  // Alte Telefonnummern und E-Mails merken (k.alt = { tel: [], mail: [] }), damit die Dublettenprüfung sie weiter findet
  const stand = new Map();
  function altMerken(k) {
    const v = stand.get(k.id);
    if (v) for (const [f, a] of [['telefon', 'tel'], ['email', 'mail']]) {
      const alt = String(v[f] || '').trim();
      if (alt && alt !== String(k[f] || '').trim()) { k.alt ??= {}; k.alt[a] = [...new Set([...(k.alt[a] || []), alt])].slice(-10); }
    }
    stand.set(k.id, { telefon: k.telefon, email: k.email });
  }
  async function speichern(k, still) {
    norm(k);
    altMerken(k);
    if (k.angelegtVon === undefined && Date.now() - (+k.created || 0) < 36e5) k.angelegtVon = window.Kalender?.wer() || ''; // „Wer wird erinnert?“
    if (!k.nr) k.nr = naechsteNr();
    if (still) { alle.set(k.id, k); return kvSet(key(k.id), k); }
    delete k.isNew;
    k.updated = Date.now();
    alle.set(k.id, k);
    await kvSet(key(k.id), k);
  }
  /** Name/Anschrift in alle Projekte des Kunden übernehmen (verzögert, während getippt wird). */
  const weitergeben = debounce(async (k) => {
    const idx = await projectIndex();
    for (const x of idx.filter((x) => x.kundeId === k.id)) await window.Projekt?.kundeUebernehmen(x.id);
  }, 700);

  // ---------- Dubletten (v113): gleiche Telefonnummer, E-Mail (auch weitere und alte) oder gleicher Name ----------
  const nrNorm = (x) => { const z = String(x || '').replace(/\D/g, '').replace(/^(00)?49/, '').replace(/^0+/, ''); return z.length >= 6 ? z : ''; };
  const mlNorm = (x) => String(x || '').trim().toLowerCase();
  const nmNorm = (x) => String(x || '').toLowerCase().replace(/\b(gmbh|ug|ag|kg|ohg|gbr|mbh|co|e\.?\s?k\.?|inh\.?|haftungsbeschränkt|herr|frau|familie|firma|weg)\b/g, ' ').replace(/[^a-z0-9äöüß]+/g, ' ').trim();
  const telsVon = (k) => [k.telefon, ...(k.weitere || []).filter((y) => y.art === 'tel').map((y) => y.wert), ...(k.alt?.tel || [])].map(nrNorm).filter(Boolean);
  const mailsVon = (k) => [k.email, k.rechnungMail, ...(k.weitere || []).filter((y) => y.art === 'mail').map((y) => y.wert), ...(k.alt?.mail || [])].map(mlNorm).filter(Boolean);
  const namenVon = (k) => [`${k.vorname || ''} ${k.name || ''}`, k.art && k.art !== 'privat' ? k.name : ''].map(nmNorm).filter((x) => x.length > 3);
  /** Andere Kunden, die zu k passen: [{ k, grund }]. k kann auch ein halber Datensatz sein (Sprache, Visitenkarte). */
  function dubletten(k) {
    const t = telsVon(k), m = mailsVon(k), n = namenVon(k);
    if (!t.length && !m.length && !n.length) return [];
    return liste().filter((x) => x.id !== k.id).map((x) => {
      const g = telsVon(x).some((y) => t.includes(y)) ? 'gleiche Telefonnummer' : mailsVon(x).some((y) => m.includes(y)) ? 'gleiche E-Mail' : namenVon(x).some((y) => n.includes(y)) ? 'gleicher Name' : '';
      return g ? { k: x, grund: g } : null;
    }).filter(Boolean);
  }
  /** Hinweis in der Kundenkarte: „Gibt es schon?“ mit Öffnen und Zusammenführen. */
  function dublHinweis(el, k) {
    if (!el) return;
    const l = dubletten(k);
    el.innerHTML = l.length ? `<div class="k-dubl">${icon('users')}<div><b>${l.length === 1 ? 'Gibt es diesen Kunden schon?' : `Gibt es diesen Kunden schon? (${l.length} ähnliche)`}</b>
      ${l.map(({ k: x, grund }) => `<div class="k-dubl-z${window.Sperre?.ist(x) ? ' gesperrt' : ''}"><span>${esc(name(x) || 'Ohne Namen')}${x.nr ? ` · Nr. ${esc(x.nr)}` : ''} · ${esc(grund)}${window.Sperre?.ist(x) ? ` · <b class="rot">gesperrt${x.sperre.grund ? ': ' + esc(x.sperre.grund) : ''}</b>` : ''}</span>
        <span><button type="button" class="btn secondary small" data-dk="${x.id}">Öffnen</button>${k.isNew ? '' : ` <button type="button" class="btn secondary small" data-dz="${x.id}">Zusammenführen</button>`}</span></div>`).join('')}</div></div>` : '';
    $$('[data-dk]', el).forEach((b) => (b.onclick = () => { detail(byId(b.dataset.dk)); window.scrollTo(0, 0); }));
    $$('[data-dz]', el).forEach((b) => (b.onclick = () => zusammenFragen(k, byId(b.dataset.dz))));
  }
  async function zusammenFragen(a, b) {
    if (!a || !b) return;
    const v = await sheet('Welcher Kunde bleibt?', [
      { label: `${name(a) || 'Ohne Namen'}${a.nr ? ' · Nr. ' + a.nr : ''}`, sub: 'Der andere wird hier hineingeführt und danach gelöscht', icon: icon('user'), value: 'a' },
      { label: `${name(b) || 'Ohne Namen'}${b.nr ? ' · Nr. ' + b.nr : ''}`, sub: 'Der andere wird hier hineingeführt und danach gelöscht', icon: icon('user'), value: 'b' },
    ], { suche: '' });
    if (!v) return;
    const [ziel, quelle] = v === 'a' ? [a, b] : [b, a];
    if (!confirm(`„${name(quelle) || 'Ohne Namen'}“ (Nr. ${quelle.nr}) in „${name(ziel) || 'Ohne Namen'}“ (Nr. ${ziel.nr}) zusammenführen?\n\nObjekte, Personen, Angebote, Projekte, Rechnungen, Termine, Bilder und To-dos wandern mit. Schon verschickte Nummern bleiben und werden mit „aus Kunde ${quelle.nr} übernommen“ gekennzeichnet.`)) return;
    await zusammenfuehren(ziel, quelle);
    toast('Zusammengeführt');
    detail(ziel); window.scrollTo(0, 0);
  }
  /** Alle Einträge mit Präfix aus dem Speicher: [[schlüssel, wert]]. */
  async function alleMit(pre) {
    const d = await db();
    return new Promise((res) => {
      const out = [], q = d.transaction('kv').objectStore('kv').openCursor(IDBKeyRange.bound(pre, pre + '\uffff'));
      q.onsuccess = () => { const c = q.result; if (!c) return res(out); out.push([c.key, c.value]); c.continue(); };
      q.onerror = () => res(out);
    });
  }
  /** Quelle in Ziel zusammenführen. Nummern bleiben, alles mit Bezug auf die Quelle zeigt danach auf das Ziel. */
  async function zusammenfuehren(ziel, quelle) {
    const zid = ziel.id, qid = quelle.id, von = `aus Kunde ${quelle.nr} übernommen`;
    // Stammdaten: Leeres im Ziel füllen, Listen anhängen, abweichende Nummern und Mails als weitere
    for (const f of ['anrede', 'vorname', 'telefon', 'email', 'geburtstag', 'gebArt', 'privat', 'quelle', 'empfohlenVon', 'rechnungMail', 'ustid', 'hvId', 'hvPersonId', 'ansprechId'])
      if (!String(ziel[f] || '').trim() && String(quelle[f] || '').trim()) ziel[f] = quelle[f];
    const tz = telsVon(ziel), mz = mailsVon(ziel);
    if (nrNorm(quelle.telefon) && !tz.includes(nrNorm(quelle.telefon))) ziel.weitere.push({ id: uid(), art: 'tel', label: quelle.telArt || 'Telefon', wert: quelle.telefon });
    if (mlNorm(quelle.email) && !mz.includes(mlNorm(quelle.email))) ziel.weitere.push({ id: uid(), art: 'mail', label: quelle.mailArt || 'E-Mail', wert: quelle.email });
    ziel.weitere.push(...quelle.weitere.filter((y) => !(y.art === 'tel' ? tz.includes(nrNorm(y.wert)) : mz.includes(mlNorm(y.wert)))));
    ziel.alt = { tel: [...new Set([...(ziel.alt?.tel || []), ...(quelle.alt?.tel || [])])], mail: [...new Set([...(ziel.alt?.mail || []), ...(quelle.alt?.mail || [])])] };
    ziel.personen.push(...quelle.personen);
    ziel.objekte.push(...quelle.objekte.filter((o) => !ziel.objekte.some((z) => z.id === o.id)));
    if (quelle.notiz.trim()) ziel.notiz = [ziel.notiz, `${von}: ${quelle.notiz}`].filter((x) => x.trim()).join('\n');
    for (const f of ['zeitleiste', 'schnell']) if (Array.isArray(quelle[f])) ziel[f] = [...(ziel[f] || []), ...quelle[f]];
    if (!ziel.pflege && quelle.pflege) ziel.pflege = quelle.pflege;
    if (window.Sperre?.ist(quelle) && !window.Sperre.ist(ziel)) ziel.sperre = quelle.sperre;
    ziel.alteNr = [...new Set([...(ziel.alteNr || []), quelle.nr, ...(quelle.alteNr || [])].filter(Boolean))];
    (ziel.zeitleiste ??= []).push({ id: uid(), t: Date.now(), art: 'notiz', text: `Kunde ${quelle.nr} (${name(quelle) || 'ohne Namen'}) hier zusammengeführt`, wer: window.Kalender?.wer() || '' });
    await speichern(ziel);
    // Vorgänge, Räume, Angebote, Termine, Rechnungen, Belege, To-dos
    for (const pre of ['wohnung:', 'project:', 'angebot:', 'termin:', 'rechnung:', 'beleg:', 'todo:']) {
      for (const [key, v] of await alleMit(pre)) {
        if (!v || typeof v !== 'object') continue;
        let neu = false;
        if (v.kundeId === qid) { v.kundeId = zid; neu = true; if (pre === 'wohnung:' || pre === 'rechnung:') v.ausKunde = quelle.nr; }
        if (v.bezug?.kundeId === qid) { v.bezug.kundeId = zid; neu = true; }
        if (neu) await kvSet(key, v);
      }
    }
    const idx = await projectIndex();
    if (idx.some((x) => x.kundeId === qid)) { idx.forEach((x) => { if (x.kundeId === qid) { x.kundeId = zid; x.ausKunde = quelle.nr; } }); await kvSet('projectIndex', idx); }
    // Bilder: Listen je Objekt umhängen (die alte Liste wird geleert, nicht gelöscht, damit der Abgleich sie nicht zurückholt)
    for (const [key, v] of await alleMit(`bilder:${qid}:`)) {
      const nk = `bilder:${zid}:${key.split(':').slice(2).join(':')}`;
      const da = await kvGet(nk);
      const l = (x) => (Array.isArray(x) ? { bilder: x } : x || {});
      const a = l(da), b = l(v);
      await kvSet(nk, { ordner: [...(a.ordner || []), ...(b.ordner || []).filter((o) => !(a.ordner || []).some((y) => y.id === o.id))], bilder: [...(a.bilder || []), ...(b.bilder || []).map((x) => ({ ...x, kundeId: zid }))] });
      await kvSet(key, { ordner: [], bilder: [] });
    }
    // Verweise anderer Kunden (Hausverwaltung, Empfehlung)
    for (const x of liste()) {
      let neu = false;
      if (x.hvId === qid) { x.hvId = zid; neu = true; }
      if (x.empfohlenVon === 'kunde:' + qid) { x.empfohlenVon = 'kunde:' + zid; neu = true; }
      if (neu && x.id !== qid) await speichern(x, true);
    }
    alle.delete(qid); stand.delete(qid); await kvDel(key(qid));
    await window.Kalender?.laden?.(); await window.Todos?.laden?.();
  }

  /** E-Mail für Rechnungen: Firma eigene Rechnungs-Mail, WEG die der Hausverwaltung, sonst die E-Mail des Kunden. */
  /** E-Mail für Angebote: WEG die Ansprechpartnerin der Hausverwaltung, Firma der Ansprechpartner, sonst der Kunde. */
  const angebotMail = (k) => { const H = hvVon(k); if (H) return person(H, k.hvPersonId)?.email || H.email || ''; if (k?.art === 'firma') return person(k, k.ansprechId)?.email || k.email || ''; return k?.email || ''; };
  const rechnungMail = (k) => { const H = hvVon(k); return (H ? H.rechnungMail || H.email : '') || (k?.art === 'firma' ? k.rechnungMail : '') || k?.email || ''; };
  // ---------- Empfehlung: „Empfohlen von“ (Kunde oder Partner) und Dank als To-do ----------
  const empfVon = (k) => {
    const v = k?.empfohlenVon || '';
    if (v.startsWith('kunde:')) { const x = byId(v.slice(6)); return x ? { text: name(x), bezug: { kundeId: x.id } } : null; }
    if (v.startsWith('partner:')) { const x = window.Partner?.byId?.(v.slice(8)); return x ? { text: x.firma || x.inhaber || 'Partner', bezug: { partnerId: x.id } } : null; }
    return v.trim() ? { text: v.trim(), bezug: {} } : null;
  };
  const heuteIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  /** To-do „Bei X bedanken“ (Anruf, Mail oder kleines Geschenk). Einmal je Kunde. */
  async function dankTodo(k) {
    const e = empfVon(k); if (!e || !window.Todos) return;
    await Todos.anlegen({ text: `Bei ${e.text} für die Empfehlung bedanken (${name(k) || 'neuer Kunde'}): anrufen, Mail oder kleines Geschenk`, art: 'dank', prio: 'mittel', faellig: heuteIso(), bezug: e.bezug, schluessel: 'dank:' + k.id });
  }
  /** Zweite Erinnerung, wenn der empfohlene Kunde beauftragt (aus projekt.js bei der Zusage). */
  async function dankAuftrag(w) {
    const k = byId(w?.kundeId), e = empfVon(k); if (!e || !window.Todos) return;
    await Todos.anlegen({ text: `Bei ${e.text} bedanken: ${name(k)} hat den Auftrag erteilt`, art: 'dank', prio: 'mittel', faellig: heuteIso(), bezug: e.bezug, schluessel: 'dank2:' + w.id });
  }

  /** Kommender Geburtstag: Tage bis dahin (0 = heute) oder null. */
  const bisGeburtstag = (k) => Kontakt.bisTag(k.geburtstag);
  const gebText = (n) => (n === 0 ? 'Geburtstag heute' : n === 1 ? 'Geburtstag morgen' : `Geburtstag in ${n} Tagen`);
  const alter = (k) => Kontakt.alter(k.geburtstag);

  // ---------- Umstellung: bestehende Projekte bekommen einen Kunden ----------
  const slug = (s) => String(s).toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  const gleich = (a, b) => einzeilig(a).toLowerCase() === einzeilig(b).toLowerCase();
  /** Einfacher Kunde: höchstens ein Objekt, und das ist die Kundenanschrift (kein Name, keine abweichende Adresse).
   *  Dann gibt es keinen Objekt-Bereich; erst „Weiteres Objekt“ macht daraus mehrere Objekte mit gemeinsamer Rechnungsanschrift. */
  const einObjekt = (k) => k.objekte.length === 0 || (k.objekte.length === 1 && !k.objekte[0].name.trim() && (!k.objekte[0].adresse.trim() || !k.privat.trim() || gleich(k.objekte[0].adresse, k.privat)));
  const privatLabel = (k) => (istHv(k) ? 'Anschrift des Eigentümers (optional)' : einObjekt(k) ? 'Anschrift' : 'Rechnungsanschrift');
  /** Angebote (bis zur Zusage, auch abgesagte) und Projekte (nach der Zusage) getrennt. */
  const angebotePrj = (list, wo = () => '') => {
    const ang = list.filter((x) => (window.Projekt?.phase(x) ?? 'angebot') === 'angebot'), prj = list.filter((x) => !ang.includes(x));
    const teil = (t, l) => `<div class="sec-h"><h2>${t}</h2><span class="count">${l.length}</span></div><div class="plist">${l.map((x) => pcard(x, wo(x))).join('')}</div>`;
    return (ang.length ? teil('Angebote', ang) : '') + (prj.length ? teil('Projekte', prj) : '') + (list.length ? '' : '<p class="hint">Noch keine Angebote oder Projekte.</p>');
  };
  /** Schnellübersicht beim Kunden (Wunsch Felix): Angebotshistorie, Projekthistorie, Rechnungshistorie.
   * Jede Zeile mit Datum, Stand und Betrag. Abgesagte Angebote bleiben mit Grund und PDF stehen.
   * Füllt #kHist (dort steht bis zum Laden die einfache Liste). idx = Projekte des Kunden aus projectIndex. */
  async function historie(k, idx) {
    const box = $('#kHist');
    if (!box || !window.Projekt) return;
    const P = window.Projekt;
    const eur = (x) => Math.round(x).toLocaleString('de-DE') + ' €';
    const tagK = (t) => (t ? new Date(typeof t === 'number' ? t : t + 'T12:00').toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
    const daten = (await Promise.all(idx.map(async (x) => { const w = await kvGet('wohnung:' + x.id); if (!w) return null; let netto = 0; try { netto = (await window.Finanzen.kalkulation(w)).soll.netto || 0; } catch {} return { x, w, netto }; }))).filter(Boolean);
    try { await window.Rechnung?.laden(); } catch {}
    if (state.kunde !== k || !box.isConnected) return;
    const wann = (w, sts) => (w.verlauf || []).find((v) => sts.includes(v.st))?.t || 0;
    const ZU = ['geplant', '', 'fertig', 'rechnung', 'bezahlt'];
    const wo = (x) => (einObjekt(k) ? '' : objLabel(objekt(k, x.objektId)));
    // Angebot: PDF = das verschickte (angpdf), sonst das zuletzt gespeicherte Angebots-PDF unter „Dokumente“
    const pdfVon = (w) => (w.angebotPdf ? { key: 'angpdf:' + w.id, name: w.angebotPdf.name || 'Angebot.pdf' } : [...(w.dokumente || [])].reverse().find((d) => /^Angebot/i.test(d.name)) || null);
    // Auftragsbestätigung (Version 100): Stand und PDF in der Projekthistorie
    const abPdf = (w) => { const ab = w.auftragsbestaetigung; const d = ab && ((w.dokumente || []).find((x) => x.key === ab.dokId) || (w.dokumente || []).find((x) => x.art === 'auftragsbestaetigung')); return d ? { key: d.key, name: d.name } : null; };
    const abText = (w) => (w.auftragsbestaetigung ? `Auftragsbestätigung ${w.auftragsbestaetigung.gesendetAm ? 'gesendet am ' + tagK(w.auftragsbestaetigung.gesendetAm) : 'erstellt, noch nicht gesendet'}` : '');
    const ang = daten.filter((e) => !e.w.ohneAngebot).sort((a, b) => (b.w.created || 0) - (a.w.created || 0));
    const prj = daten.filter((e) => P.zugesagt(e.x.status)).sort((a, b) => (wann(b.w, ZU) || b.w.created || 0) - (wann(a.w, ZU) || a.w.created || 0));
    const ids = new Set(daten.map((e) => e.x.id));
    const rStand = (r) => (r.art === 'storno' ? ['Stornorechnung', '#6b7380'] : r.storniert ? ['storniert', '#6b7380'] : r.bezahlt ? ['bezahlt am ' + tagK(r.bezahlt), '#1b5e3a'] : Rechnung.ueberfaellig(r) ? ['überfällig seit ' + tagK(r.faellig), '#c0392b'] : ['offen, fällig ' + tagK(r.faellig), '#d2691e']);
    const rech = (window.Rechnung?.liste() || []).filter((r) => ids.has(r.projektId)).sort((a, b) => String(b.datum || '').localeCompare(String(a.datum || '')));
    const standAng = (e) => {
      const st = P.norm(e.x.status);
      if (st === 'abgesagt') return [`Abgesagt${e.w.absage?.t ? ' am ' + tagK(e.w.absage.t) : ''}${e.w.absage?.grund ? ' · Grund: ' + e.w.absage.grund : ''}`, '#c0392b'];
      if (P.zugesagt(st)) return [`Zugesagt${wann(e.w, ZU) ? ' am ' + tagK(wann(e.w, ZU)) : ''}`, '#1b5e3a'];
      if (st === 'angebot') return [`Verschickt${e.w.versendetAm ? ' am ' + tagK(e.w.versendetAm) : ''}, noch offen`, '#b7791f'];
      return ['In Arbeit, noch nicht verschickt', '#6b7380'];
    };
    const zeile = (art, id, titel, unter, farbe, betrag, pdf) => `<div class="hi-z">
        <button type="button" class="hi-t" data-hi="${art}:${esc(id)}"><b>${esc(titel)}</b><span style="--c:${farbe}"><i></i>${esc(unter)}</span></button>
        ${betrag ? `<span class="hi-b">${esc(betrag)}</span>` : ''}
        ${pdf ? `<button type="button" class="icon-btn hi-pdf" data-hipdf="${esc(pdf.key)}" data-hiname="${esc(pdf.name)}" aria-label="PDF ansehen">${icon('file')}</button>` : ''}</div>`;
    const teil = (titel, n, inhalt, leer, offen) => `<details class="more card hi" ${offen && n ? 'open' : ''}><summary>${icon('list')}<span>${titel}<small>${n ? `${n} ${n === 1 ? 'Eintrag' : 'Einträge'}` : leer}</small></span>${icon('chevron', 'more-chev')}</summary>${inhalt}</details>`;
    const phasen = Object.fromEntries(P.PHASEN.map(([id, n]) => [id, n.replace(/­/g, '')]));
    box.innerHTML = `<div class="sec-h"><h2>Schnellübersicht</h2></div>`
      + teil('Angebotshistorie', ang.length, ang.map((e) => { const [t, f] = standAng(e); return zeile('a', e.x.id, e.x.titel || e.x.room || 'Angebot', [tagK(e.w.created), wo(e.x), t].filter(Boolean).join(' · '), f, e.netto ? eur(e.netto) + ' netto' : '', pdfVon(e.w)); }).join(''), 'Noch kein Angebot', true)
      + teil('Projekthistorie', prj.length, prj.map((e) => zeile('p', e.x.id, e.x.titel || e.x.room || 'Projekt', [e.x.nr, wo(e.x), phasen[P.phase(e.x)] || P.statusName(e.x.status), e.w.baustart ? 'Baustart ' + tagK(e.w.baustart) : '', abText(e.w)].filter(Boolean).join(' · '), P.farbe(e.x.status), e.netto ? eur(e.netto) + ' netto' : '', abPdf(e.w))).join(''), 'Noch kein Projekt', false)
      + teil('Rechnungshistorie', rech.length, rech.map((r) => zeile('r', r.id, [r.nr || 'Rechnung', r.art === 'schluss' ? 'Schlussrechnung' : r.art === 'storno' ? 'Storno' : `${r.stufe || ''}. Abschlag`].join(' · '), [tagK(r.datum), rStand(r)[0]].filter(Boolean).join(' · '), rStand(r)[1], eur(Rechnung.zahlbetrag(r)), null)).join(''), 'Noch keine Rechnung', false);
    const hier = () => { window.openTab('kunden', { kunde: k }); };
    $$('[data-hi]', box).forEach((b) => (b.onclick = async () => {
      const [art, id] = [b.dataset.hi[0], b.dataset.hi.slice(2)];
      if (art === 'r') { const r = Rechnung.liste().find((y) => y.id === id); if (r) { Rechnung.detail(r, hier); window.scrollTo(0, 0); } return; }
      // Angebot und Projekt: über die normale Projektkarte öffnen (führt mit „Zurück“ wieder zum Kunden)
      const w = await kvGet('wohnung:' + id);
      if (!w) return toast('Nicht gefunden.');
      w.mappe ??= {}; state.project = null; state.wohnung = w;
      P.view(); window.scrollTo(0, 0);
    }));
    $$('[data-hipdf]', box).forEach((b) => (b.onclick = async () => {
      const data = await kvGet(b.dataset.hipdf);
      if (!data) return toast('Das PDF ist auf diesem Gerät noch nicht da. Bitte kurz warten (Cloud-Abgleich).', 4000);
      pdfAnsicht(new File([await (await fetch(data)).blob()], b.dataset.hiname, { type: 'application/pdf' }), b.dataset.hiname);
    }));
  }
  /** Gleicher Name = gleicher Kunde, die Projektadresse wird sein Objekt.
   * Die IDs werden aus Name und Adresse abgeleitet, damit zwei Geräte (Cloud-Abgleich) dasselbe Ergebnis erzeugen. */
  async function migrate() {
    const idx = await projectIndex();
    let changed = false;
    for (const x of idx) {
      if (x.kind !== 'wohnung') continue;
      const w = await kvGet('wohnung:' + x.id);
      if (!w) continue;
      if (w.kundeId) { if (x.kundeId !== w.kundeId || (x.objektId || '') !== (w.objektId || '')) { x.kundeId = w.kundeId; x.objektId = w.objektId || ''; changed = true; } continue; }
      const nm = String(w.customer || '').trim();
      const kid = nm ? 'k-' + slug(nm) : 'k' + w.id;
      let k = byId(kid) || (await kvGet(key(kid)));
      k = k ? norm(k) : neu({ ...ausName(nm), id: kid, created: w.created || Date.now() });
      let o = null;
      if (String(w.address || '').trim()) {
        o = k.objekte.find((y) => gleich(y.adresse, w.address));
        if (!o) { o = { id: 'o-' + slug(w.address), name: '', adresse: String(w.address).trim() }; k.objekte.push(o); }
      }
      await speichern(k);
      w.kundeId = k.id; w.objektId = o?.id || '';
      await kvSet('wohnung:' + w.id, w);
      for (const rid of w.rooms || []) {
        const r = await kvGet('project:' + rid);
        if (r && r.kundeId !== k.id) { r.kundeId = k.id; await kvSet('project:' + rid, r); }
      }
      x.kundeId = k.id; x.objektId = w.objektId; changed = true;
    }
    if (changed) await kvSet('projectIndex', idx);
  }

  // ---------- Auswahl (Kunde / Objekt) ----------
  /** Kunde wählen oder neu anlegen → Kunde | null. */
  async function waehlen(title = 'Für welchen Kunden?') {
    const items = liste().map((k) => ({ label: name(k) || 'Ohne Namen', sub: window.Sperre?.ist(k) ? `Gesperrt${k.sperre.grund ? ': ' + k.sperre.grund : ''}${ort(k) ? ' · ' + ort(k) : ''}` : ort(k), such: `${k.nr || ''} ${k.telefon || ''} ${k.email || ''} ${k.privat || ''} ${k.objekte.map((o) => `${o.name} ${o.adresse}`).join(' ')}`, icon: `<span class="av sm">${esc(initialen(k))}</span>`, value: k.id }));
    // Suchfeld immer (auch bei wenigen Kunden), darunter das Feld für einen neuen Kunden
    const v = await sheet(title, items, { suche: items.length ? 'Kunde suchen: Name, Ort oder Nummer' : '', text: 'Neuer Kunde, z. B. Familie Müller' });
    if (!v) return null;
    if (v.text) {
      const k = neu(ausName(v.text));
      const d = dubletten(k);
      if (d.length) {
        const w = await sheet(`Schon angelegt: ${name(d[0].k)}?`, [
          ...d.map(({ k: x, grund }) => ({ label: name(x) || 'Ohne Namen', sub: [x.nr && 'Nr. ' + x.nr, grund, window.Sperre?.ist(x) && 'gesperrt'].filter(Boolean).join(' · '), icon: icon('user'), value: x.id })),
          { label: `Trotzdem neu anlegen: ${v.text}`, icon: icon('plus'), value: '__neu' },
        ], { suche: '' });
        if (!w) return null;
        if (w !== '__neu') return byId(w);
      }
      await speichern(k); return k;
    }
    return byId(v);
  }
  /** Objekt des Kunden wählen oder neue Anschrift eingeben → Objekt-ID | '' (ohne) | null (abgebrochen). */
  async function objektWaehlen(k, title = 'Für welches Objekt?') {
    // Nur ein Objekt (= Kundenanschrift): nicht nachfragen
    if (einObjekt(k) && (k.objekte.length || k.privat.trim())) return k.objekte[0]?.id || objektNeu(k, k.privat, '');
    const items = k.objekte.map((o) => ({ label: o.name.trim() || einzeilig(o.adresse) || 'Objekt ohne Anschrift', sub: o.name.trim() ? einzeilig(o.adresse) : '', icon: icon('home'), value: o.id }));
    if (k.privat.trim() && !k.objekte.some((o) => gleich(o.adresse, k.privat))) items.push({ label: einzeilig(k.privat), sub: 'Privatanschrift', icon: icon('user'), value: '__privat' });
    if (!items.length) {
      const v = await sheet('Anschrift des Objekts', [{ label: 'Später eintragen', value: '__ohne' }], { text: 'Straße Nr., PLZ Ort' });
      if (!v) return null;
      if (v === '__ohne') return '';
      return objektNeu(k, v.text);
    }
    const v = await sheet(title, items, { text: 'Neue Anschrift: Straße Nr., PLZ Ort' });
    if (!v) return null;
    if (v.text) return objektNeu(k, v.text);
    if (v === '__privat') return objektNeu(k, k.privat, 'Privat');
    return v;
  }
  async function objektNeu(k, adresse, nm = '') {
    const o = { id: uid(), name: nm, adresse: String(adresse || '').trim() };
    k.objekte.push(o); await speichern(k);
    return o.id;
  }
  /** Neues Projekt für einen Kunden (Objekt wird abgefragt). */
  async function projektAnlegen(k) {
    const oid = await objektWaehlen(k);
    if (oid === null) return;
    window.Projekt.neuFuer(k, oid);
  }

  // ---------- Ansicht: Kundenliste ----------
  let filter = '';
  function treffer(k, idx, q) {
    if (!q) return true;
    const proj = idx.filter((x) => x.kundeId === k.id).map((x) => `${x.address || ''} ${x.room || ''} ${x.titel || ''} ${x.nr || ''}`).join(' ');
    const hay = `${k.nr} ${name(k)} ${k.vorname} ${k.name} ${k.telefon} ${k.email} ${k.privat} ${k.notiz} ${k.weitere.map((x) => x.wert).join(' ')} ${Object.values(k.hv).join(' ')} ${k.objekte.map((o) => `${o.name} ${o.adresse} ${o.notiz} ${o.kontakte.map((x) => `${x.name} ${x.telefon} ${x.email}`).join(' ')}`).join(' ')} ${proj}`.toLowerCase();
    return q.split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
  }
  async function start() {
    const o = state.kunde && objekt(state.kunde, state.objekt);
    return o ? objektView(state.kunde, o) : state.kunde ? detail(state.kunde) : listeView();
  }
  async function listeView() {
    state.kunde = null; state.objekt = null;
    header('Kunden', state.settings.company || '');
    const idx = await projectIndex();
    const all = liste();
    main().innerHTML = `
      <label class="search big">${icon('search')}<input type="search" id="kq" value="${esc(filter)}" placeholder="Name, Straße, Ort, Telefon oder Nummer" autocomplete="off"></label>
      <button class="cta slim" id="kNew">
        <span class="cta-ico">${icon('plus')}</span>
        <span class="cta-t"><b>Neuer Kunde</b></span>
        ${icon('chevron', 'cta-chev')}
      </button>
      <button class="notice plain" id="kAnfrage" style="margin-top:8px">${icon('mail')}<span><b>Aus Anfrage</b> · Mail, WhatsApp oder Screenshot, DOM füllt den Kunden vor</span>${icon('chevron')}</button>
      ${state.settings.apiKey || (window.Sync?.fest() && !window.Sync.active()) ? '' : `<button class="notice" id="toSet">${icon('gear')}<span><b>KI noch nicht eingerichtet.</b> Einmalig den Google-Schlüssel in den Einstellungen eintragen.</span>${icon('chevron')}</button>`}
      <div id="backupHint"></div>
      ${all.length ? `<div class="sec-h"><h2>Deine Kunden</h2><span class="count" id="kCount">${all.length}</span></div><div class="plist" id="klist"></div>`
        : `<div class="empty-state">${icon('user')}<b>Noch keine Kunden</b><span>Tippe auf „Neuer Kunde“ und trage Name, Telefon und Anschrift ein. Danach legst du beim Kunden seine Projekte an.</span></div>`}`;
    const render = () => {
      const el = $('#klist'); if (!el) return;
      const q = filter.trim().toLowerCase();
      const shown = all.filter((k) => treffer(k, idx, q));
      $('#kCount').textContent = q ? `${shown.length} von ${all.length}` : all.length;
      if (window.Tabelle?.istBuero()) { // Am Computer: Tabelle mit Spalten
        return window.Tabelle.liste(el, { id: 'kunden', leer: 'Kein Kunde gefunden.', oeffnen: (id) => { filter = ''; detail(byId(id)); window.scrollTo(0, 0); },
          spalten: [{ k: 'nr', t: 'Nr.', b: 80 }, { k: 'name', t: 'Name' }, { k: 'ort', t: 'Ort' }, { k: 'tel', t: 'Telefon', b: 170 }, { k: 'mail', t: 'E-Mail' }, { k: 'pf', t: 'Nächster Kontakt', b: 190 }, { k: 'proj', t: 'Projekte', b: 230 }],
          zeilen: shown.map((k) => { const pk = idx.filter((x) => x.kundeId === k.id), g = bisGeburtstag(k); return { id: k.id, klasse: window.Sperre?.ist(k) ? 'gesperrt' : '', werte: {
            nr: { text: k.nr || '', sort: +k.nr || 0 }, name: { text: name(k) || 'Ohne Namen', html: `<b>${esc(name(k) || 'Ohne Namen')}</b>${g !== null && g <= 14 ? ` <span class="geb">${gebText(g)}</span>` : ''}` },
            ort: ort(k) || '', tel: k.telefon || '', mail: k.email || '', pf: window.Pflege ? Pflege.zelle(k) : '', proj: { text: String(pk.length), sort: pk.length, html: pk.length ? pills(pk) : '<span class="muted">noch keins</span>' } } }; }) });
      }
      el.innerHTML = shown.map((k) => {
        const pk = idx.filter((x) => x.kundeId === k.id), n = pk.length, g = bisGeburtstag(k);
        // Suche nach Straße: passende Objekte mit ihren Projekten zeigen („da war ich schon mal“)
        const objTreffer = q ? k.objekte.filter((o) => q.split(/\s+/).filter(Boolean).every((w) => `${o.name} ${o.adresse}`.toLowerCase().includes(w))) : [];
        return `<button class="pcard kcard${window.Sperre?.ist(k) ? ' gesperrt' : ''}" data-k="${k.id}">
          <span class="av">${esc(initialen(k))}</span>
          <span class="pc-t"><b>${esc(name(k) || 'Ohne Namen')}</b>
            ${ort(k) ? `<span class="muted">${esc(ort(k))}</span>` : ''}
            <span class="pc-meta">${k.nr ? `Nr. ${esc(k.nr)} · ` : ''}${n ? `${n} ${n === 1 ? 'Projekt' : 'Projekte'}` : 'noch kein Projekt'}${g !== null && g <= 14 ? ` · <span class="geb">${gebText(g)}</span>` : ''}</span>
            ${objTreffer.length ? objTreffer.map((o) => { const op = pk.filter((x) => x.objektId === o.id); return `<span class="otreff">${icon('map')}<span>${esc(objLabel(o))}${op.length ? '' : ' · noch kein Projekt'}</span>${pills(op)}</span>`; }).join('') : pills(pk)}</span>
          ${icon('chevron', 'pc-chev')}
        </button>`;
      }).join('') || '<p class="empty">Kein Kunde gefunden.</p>';
      $$('[data-k]', el).forEach((b) => (b.onclick = () => { filter = ''; detail(byId(b.dataset.k)); window.scrollTo(0, 0); }));
    };
    render();
    $('#kq').oninput = (e) => { filter = e.target.value; render(); };
    $('#kAnfrage').onclick = () => window.Kamera?.anfrageStart();
    $('#kNew').onclick = () => { filter = ''; detail(neu({ isNew: true })); window.scrollTo(0, 0); };
    if ($('#toSet')) $('#toSet').onclick = () => { switchTab('einstellungen'); einstellungSeite('ki'); };
    window.Backup?.hinweis($('#backupHint'));
  }

  // ---------- Adress-Vorschläge (OpenStreetMap über Photon, kostenlos, ohne Schlüssel) ----------
  // Beim Tippen von „Silberburgstraße 66“ erscheinen passende Anschriften mit PLZ und Ort.
  // Gesucht wird in Deutschland, Treffer rund um Stuttgart zuerst. Ohne Internet passiert einfach nichts.
  const cacheAdr = new Map();
  async function sucheAdresse(q) {
    if (cacheAdr.has(q)) return cacheAdr.get(q);
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&lang=de&limit=6&lat=48.78&lon=9.18&bbox=5.8,47.2,15.1,55.1`;
    const r = await fetch(url);
    if (!r.ok) throw new Error('Adresssuche ' + r.status);
    const j = await r.json();
    const seen = new Set(), out = [];
    for (const f of j.features || []) {
      const p = f.properties || {};
      if (p.countrycode && p.countrycode !== 'DE') continue;
      const strasse = p.street || (p.type === 'street' ? p.name : '');
      if (!strasse || !p.postcode || !(p.city || p.town || p.village || p.locality)) continue;
      const ort = p.city || p.town || p.village || p.locality;
      const nr = p.housenumber || (q.match(/\b(\d+\s?[a-zA-Z]?)\b/) || [])[1] || '';
      const zeile = `${strasse}${nr ? ' ' + nr : ''}, ${p.postcode} ${ort}`;
      if (seen.has(zeile)) continue; seen.add(zeile);
      out.push({ zeile, zusatz: p.district && p.district !== ort ? p.district : '' });
    }
    cacheAdr.set(q, out);
    return out;
  }
  function adressVorschlaege(inp) {
    const box = document.createElement('div');
    box.className = 'adr-list'; box.hidden = true;
    inp.after(box);
    let nr = 0;
    const zu = () => { box.hidden = true; box.innerHTML = ''; };
    const los = debounce(async () => {
      const q = inp.value.trim();
      // erst suchen, wenn Straße und Hausnummer da sind und noch keine PLZ eingetragen ist
      if (q.length < 5 || !/\d/.test(q) || /\b\d{5}\b/.test(q)) return zu();
      const mein = ++nr;
      let list = [];
      try { list = await sucheAdresse(q); } catch { return zu(); }
      if (mein !== nr || document.activeElement !== inp) return;
      if (!list.length) return zu();
      box.innerHTML = list.map((x, i) => `<button type="button" data-a="${i}">${icon('map')}<span><b>${esc(x.zeile)}</b>${x.zusatz ? `<small>${esc(x.zusatz)}</small>` : ''}</span></button>`).join('');
      box.hidden = false;
      $$('[data-a]', box).forEach((b) => b.addEventListener('pointerdown', (e) => {
        e.preventDefault(); // Fokus bleibt, damit die Liste nicht vorher verschwindet
        inp.value = list[+b.dataset.a].zeile;
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        nr++; zu();
      }));
    }, 350);
    inp.addEventListener('input', (e) => { if (e.isTrusted) los(); });
    inp.addEventListener('blur', () => setTimeout(zu, 150));
  }

  // ---------- Ansicht: Kundenkarte ----------
  const mapLink = (a) => 'https://maps.apple.com/?q=' + encodeURIComponent(einzeilig(a));
  async function detail(k) {
    if (!k) return listeView();
    state.kunde = k; state.objekt = null; state.wohnung = null; state.project = null;
    const idx = (await projectIndex()).filter((x) => x.kundeId === k.id);
    if (state.kunde !== k) return;
    const back = () => { state.kunde = null; listeView(); window.scrollTo(0, 0); };
    header(name(k) || 'Neuer Kunde', untertitel(k) || (k.isNew ? 'Kontaktdaten eintragen' : ''), { label: 'Kunden', fn: back });
    const a = alter(k);
    const einfach = einObjekt(k);
    if (einfach && k.objekte[0] && !k.privat.trim() && k.objekte[0].adresse.trim()) k.privat = k.objekte[0].adresse;
    const nBilder = Object.fromEntries(await Promise.all(k.objekte.map(async (o) => [o.id, await Bilder.anzahl(k.id, o.id)])));
    if (state.kunde !== k) return;
    main().innerHTML = `${window.Sperre?.banner(k) || ''}
      <div class="kd-actions" id="kAct"></div>
      ${window.Geraet?.kann('kontakte') && !name(k).trim() ? `<button type="button" class="link-add" id="kAusKontakt" style="margin:0 0 8px">${icon('user')} Aus iPhone-Kontakten übernehmen</button>` : ''}
      <div class="card kform">
        <div id="kDubl"></div>
        <div class="seg2 full k-art" id="kArt" style="margin-bottom:4px">${ARTEN.map(([v, l]) => `<button type="button" data-kart="${v}" class="${k.art === v ? 'on' : ''}">${l}</button>`).join('')}</div>
        ${k.art === 'privat' ? `<div class="row"><div style="flex:1"><label>Anrede</label><select id="kAnrede">${ANREDEN.map(([v, l]) => `<option value="${v}" ${v === k.anrede ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div style="flex:1"><label>Kunden-Nr.</label><div class="k-nr">${esc(k.nr || 'wird vergeben')}</div></div></div>
        <label>Vorname</label><input type="text" id="kVorname" value="${esc(k.vorname)}" autocomplete="off" placeholder="z. B. Max">
        <label>Nachname</label><input type="text" id="kName" value="${esc(k.name)}" autocomplete="off" placeholder="z. B. Müller">` : ''}
        ${k.art === 'firma' ? `<label>Kunden-Nr.</label><div class="k-nr">${esc(k.nr || 'wird vergeben')}</div>
        <label>Firmenname</label><input type="text" id="kName" value="${esc(k.name)}" autocomplete="off" placeholder="z. B. Immobilien Schmid GmbH">
        <label>Ansprechpartner</label><select id="kAnsprech"><option value="">Keiner (Sehr geehrte Damen und Herren)</option>${k.personen.map((p) => `<option value="${p.id}" ${p.id === k.ansprechId ? 'selected' : ''}>${esc(personName(p) || 'Person ohne Namen')}${p.rolle ? ' · ' + esc(p.rolle) : ''}</option>`).join('')}</select>
        <p class="hint" style="margin:4px 0 0">Ansprechpartner kommen aus der Personen-Liste unten.</p>
        <label>E-Mail für Rechnungen</label><input type="email" id="kRechMail" value="${esc(k.rechnungMail)}" autocomplete="off" inputmode="email" placeholder="z. B. rechnung@firma.de">
        <label>USt-IdNr. (optional)</label><input type="text" id="kUstid" value="${esc(k.ustid)}" autocomplete="off" placeholder="DE123456789">
        <label class="chk"><input type="checkbox" id="k13b" ${k.p13b ? 'checked' : ''}> § 13b: Bauleistung an Bauunternehmer (netto, Steuerschuldnerschaft des Empfängers)</label>` : ''}
        ${k.art === 'weg' ? `<label>Kunden-Nr.</label><div class="k-nr">${esc(k.nr || 'wird vergeben')}</div>
        <label>Bezeichnung der WEG</label><input type="text" id="kName" value="${esc(k.name)}" autocomplete="off" placeholder="z. B. WEG Hauptstraße 5">
        <label>Hausverwaltung</label><button type="button" class="k-wahl" id="kHvWahl">${hvVon(k) ? `${icon('users')}<span>${esc(name(hvVon(k)))}</span>` : `${icon('plus')}<span>Hausverwaltung wählen oder anlegen</span>`}</button>
        ${hvVon(k) ? `<label>Ansprechpartnerin bei der Hausverwaltung</label><select id="kHvPerson"><option value="">Keine (Sehr geehrte Damen und Herren)</option>${hvVon(k).personen.map((p) => `<option value="${p.id}" ${p.id === k.hvPersonId ? 'selected' : ''}>${esc(personName(p) || 'Person ohne Namen')}${p.rolle ? ' · ' + esc(p.rolle) : ''}</option>`).join('')}</select>
          <p class="hint" style="margin:4px 0 0">Rechnungsanschrift ist die der Hausverwaltung. Im PDF: „${esc(k.name || 'WEG …')}, vertreten durch ${esc(name(hvVon(k)))}“.</p>` : ''}
        <div class="hvbox" id="kHv" ${hvVon(k) || !(k.hv.firma.trim() || k.hv.anschrift.trim()) ? 'hidden' : ''}>
          <div class="hv-h">${icon('users')}<span>Hausverwaltung von früher (von Hand eingetragen)</span></div>
          <label>Hausverwaltung</label><input type="text" data-hv="firma" value="${esc(k.hv.firma)}" autocomplete="off">
          <label>Ansprechpartner</label><input type="text" data-hv="ansprech" value="${esc(k.hv.ansprech)}" autocomplete="off">
          <div class="row"><div><label>Telefon</label><input type="tel" data-hv="telefon" value="${esc(k.hv.telefon)}" autocomplete="off"></div>
            <div><label>E-Mail</label><input type="email" data-hv="email" value="${esc(k.hv.email)}" autocomplete="off" inputmode="email"></div></div>
          <label>Anschrift der Hausverwaltung</label><div class="adr"><input type="text" data-hv="anschrift" value="${esc(k.hv.anschrift)}" autocomplete="off"></div>
        </div>` : ''}
        ${Kontakt.mehrLabel('Telefon', 'tel', k.telArt)}${Kontakt.telInput('kTel', k.telefon)}
        <div id="kTelMehr"></div>
        <div ${k.art === 'privat' ? '' : 'hidden'}><label>Geburtstag${a !== null ? ` <span class="muted" id="kAlter">(${a} Jahre)</span>` : ` <span class="muted" id="kAlter"></span>`}</label>${Kontakt.datumInput('kGeb', k.geburtstag)}
        <div id="kGebArtBox" ${k.geburtstag ? '' : 'hidden'}><label>Am Geburtstag</label>${Kontakt.gebArtSelect(k.gebArt, 'kGebArt')}</div></div>
        ${Kontakt.mehrLabel('E-Mail', 'mail', k.mailArt)}<input type="email" id="kMail" value="${esc(k.email)}" autocomplete="off" inputmode="email" placeholder="name@beispiel.de">
        <div id="kMailMehr"></div>
        <div ${hvVon(k) ? 'hidden' : ''}><label id="kPrivatL">${privatLabel(k)}</label><div class="adr"><input type="text" id="kPrivat" value="${esc(k.privat)}" autocomplete="off" placeholder="Straße Nr., der Ort wird ergänzt"></div></div>
        <label>Wie ist der Kunde auf uns gekommen?</label><select id="kQuelle"><option value="">Bitte wählen</option>${[...new Set([...vorgabe('kundenQuellen'), ...(k.quelle ? [k.quelle] : [])])].map((q) => `<option ${q === k.quelle ? 'selected' : ''}>${esc(q)}</option>`).join('')}</select>
        <div id="kEmpfBox" ${/empfehl/i.test(k.quelle) || k.empfohlenVon ? '' : 'hidden'}><label>Empfohlen von</label>
          <button type="button" class="k-wahl" id="kEmpf">${empfVon(k) ? `${icon('user')}<span>${esc(empfVon(k).text)}</span>` : `${icon('plus')}<span>Kunde oder Partner wählen</span>`}</button>
          <p class="hint" style="margin:4px 0 0">DOM legt dann das To-do „Bei … bedanken“ an, und noch einmal, wenn der Kunde beauftragt.</p></div>
        <label>Notiz</label><textarea id="kNotiz" placeholder="z. B. erreichbar ab 17 Uhr, Schlüssel beim Nachbarn">${esc(k.notiz)}</textarea>
      </div>
      <div class="sec-h k-pers"><h2>Personen</h2><span class="count">${k.personen.length}</span></div>
      <p class="hint k-pers" style="margin-top:-4px">${k.art === 'privat' ? 'Partner, Kinder, Eltern: mit Rolle, Geburtstag, Nummern und Notiz.' : 'Ansprechpartner, Buchhaltung, Bauleitung: mit Rolle, Nummern und Notiz.'}</p>
      <div id="kPersonen" class="k-pers"></div>
      <button type="button" class="link-add k-pers" id="kPAdd">${icon('plus')} Person hinzufügen</button>
      <div id="kPflege"></div>

      ${einfach ? `<div class="docs" style="margin-top:12px"><button class="doc" id="oVorOrt"><span class="d-ico brass">${icon('camera')}</span>
        <span class="d-t"><b>Vor Ort</b><span>${k.objekte[0] && nBilder[k.objekte[0].id] ? `${nBilder[k.objekte[0].id]} ${nBilder[k.objekte[0].id] === 1 ? 'Bild' : 'Bilder'} · ` : ''}Bilder, Schlüssel, Ansprechpartner, Notiz</span></span>${icon('chevron', 'pc-chev')}</button></div>
      <button type="button" class="link-add" id="oAdd" style="margin-top:6px">${icon('plus')} Weiteres Objekt hinzufügen</button>` : `
      <div class="sec-h"><h2>Objekte</h2><span class="count">${k.objekte.length}</span></div>
      <p class="hint" style="margin-top:-4px">Häuser und Wohnungen des Kunden, z. B. Miethaus 1, Elternhaus. Die Rechnungsanschrift oben gilt für alle. Antippen zeigt Anschrift, Notiz, Bilder und die Angebote und Projekte dort.</p>
      <div class="olist">${k.objekte.map((o) => { const n = idx.filter((x) => x.objektId === o.id).length; return `
        <button class="pcard ocard" data-obj="${o.id}">
          <span class="o-ico">${icon('home')}</span>
          <span class="pc-t"><b>${esc(objLabel(o))}</b>${o.name.trim() && o.adresse.trim() ? `<span class="muted">${esc(einzeilig(o.adresse))}</span>` : ''}
            <span class="pc-meta">${n ? `${n} ${n === 1 ? 'Projekt' : 'Projekte'}` : 'noch kein Projekt'}${nBilder[o.id] ? ` · ${nBilder[o.id]} ${nBilder[o.id] === 1 ? 'Bild' : 'Bilder'}` : ''}${o.notiz.trim() ? ' · Notiz' : ''}</span>
            ${pills(idx.filter((x) => x.objektId === o.id))}</span>
          ${icon('chevron', 'pc-chev')}
        </button>`; }).join('')}
        <div class="row">
          <button class="add-room" id="oAdd">${icon('plus')} Objekt hinzufügen</button>
          ${k.privat.trim() && !k.objekte.some((o) => gleich(o.adresse, k.privat)) ? `<button class="add-room" id="oPrivat">${icon('user')} Rechnungsanschrift als Objekt</button>` : ''}
        </div>
      </div>`}

      ${Array.isArray(k.schnell) && k.schnell.length ? `<div class="sec-h"><h2>Am Telefon genannt</h2><span class="count">${k.schnell.length}</span></div>
      <div class="card">${k.schnell.slice().reverse().map((s) => `<div class="tot"><span>${esc(new Date(s.t).toLocaleDateString('de-DE'))}${s.text ? ` · ${esc(s.text)}` : ''}</span><b>ca. ${Math.round(s.von).toLocaleString('de-DE')} – ${Math.round(s.bis).toLocaleString('de-DE')} €</b></div>`).join('')}</div>` : ''}
      <div id="kHist">${angebotePrj(idx, einfach ? () => '' : (x) => objLabel(objekt(k, x.objektId)) || 'Ohne Objekt')}</div>
      <button class="btn big block" id="kTermin" style="margin-top:12px">${icon('calendar')} Termin anlegen</button>
      <button class="btn secondary block" id="kProj" style="margin-top:8px">${icon('plus')} Neues Angebot für ${esc(name(k) || 'diesen Kunden')}</button>
      ${!k.isNew && window.Geraet?.kann('kontakte') ? `<button type="button" class="link-add" id="kInKontakte" style="margin-top:10px">${icon('user')} In iPhone-Kontakten speichern</button>` : ''}
      ${k.isNew ? '' : `<button class="notice plain" id="kRech" style="margin-top:12px">${icon('euro')}<span><b>Rechnungen dieses Kunden</b> · zu den Rechnungen springen</span>${icon('chevron')}</button>`}
      ${k.isNew ? '' : '<div id="kSperre"></div>'}
      ${k.isNew ? '' : `<button class="link-danger" id="kDel">${icon('trash')} Kunde löschen</button>`}`;

    const actions = () => {
      const el = $('#kAct'); if (!el) return;
      const g = bisGeburtstag(k);
      const hv = istHv(k);
      const A = Kontakt.aktionen({
        tels: [...Kontakt.nummernVon(k, 'tel'), ...(hv ? [{ label: 'Hausverwaltung', wert: k.hv.telefon }] : [])],
        mails: [...Kontakt.nummernVon(k, 'mail'), ...(hv ? [{ label: 'Hausverwaltung', wert: k.hv.email }] : [])],
        adresse: hv ? k.hv.anschrift || k.privat : k.privat,
      });
      el.innerHTML = (g !== null && g <= 14 ? `<div class="notice" style="margin:0 0 10px">${icon('cake')}<span><b>${gebText(g)}</b>${alter(k) !== null ? ` · wird ${alter(k) + (g === 0 ? 0 : 1)}` : ''}</span></div>` : '') + A.html;
      A.binden(el);
    };
    actions();
    const persist = debounce(async () => { await speichern(k); weitergeben(k); }, 400);
    const titel = () => { $('#title').textContent = name(k) || 'Neuer Kunde'; const s = $('#subtitle'); s.textContent = untertitel(k); s.hidden = !untertitel(k); };
    Kontakt.telBinden($('#kTel'), (v) => { k.telefon = v; persist(); actions(); });
    const felder = { kAnrede: 'anrede', kVorname: 'vorname', kName: 'name', kMail: 'email', kPrivat: 'privat', kNotiz: 'notiz', kQuelle: 'quelle', kGebArt: 'gebArt', kAnsprech: 'ansprechId', kRechMail: 'rechnungMail', kUstid: 'ustid', kHvPerson: 'hvPersonId' };
    for (const [id, f] of Object.entries(felder)) {
      const el = $('#' + id);
      if (!el) continue;
      el[el.tagName === 'SELECT' ? 'onchange' : 'oninput'] = (e) => {
        if (f === 'quelle') $('#kEmpfBox').hidden = !/empfehl/i.test(e.target.value) && !k.empfohlenVon;
        k[f] = e.target.value; persist(); titel(); actions();
        if (f === 'privat' && einfach && k.objekte[0]) k.objekte[0].adresse = k.privat; // ein Objekt = Kundenanschrift
        if (f === 'name' || f === 'vorname' || f === 'anrede') $('#kProj').innerHTML = `${icon('plus')} Neues Angebot für ${esc(name(k) || 'diesen Kunden')}`;
      };
    }
    // Kundenart umschalten: Karte neu aufbauen (andere Felder)
    $$('[data-kart]').forEach((b) => (b.onclick = async () => {
      if (b.dataset.kart === k.art) return;
      k.art = b.dataset.kart; k.anrede = k.art === 'firma' ? 'Firma' : k.art === 'weg' ? 'Hausverwaltung' : '';
      if (k.art !== 'privat' && k.vorname.trim() && !k.personen.length) { // bisherige Person nicht verlieren
        const p = normPerson({ vorname: k.vorname, name: k.name });
        k.personen.push(p); if (k.art === 'firma') k.ansprechId = p.id; k.vorname = '';
      }
      if (!k.isNew) await speichern(k); else norm(k);
      const y = window.scrollY; await detail(k); window.scrollTo(0, y);
    }));
    if ($('#k13b')) $('#k13b').onchange = (e) => { k.p13b = e.target.checked; persist(); };
    // WEG: Hausverwaltung = Kunde der Art Firma (einmal angelegt, überall derselbe Datensatz)
    if ($('#kHvWahl')) $('#kHvWahl').onclick = async () => {
      const hvs = liste().filter((x) => x.art === 'firma' && x.id !== k.id);
      const v = await sheet('Welche Hausverwaltung?', [
        { label: 'Neue Hausverwaltung anlegen', icon: icon('plus'), value: '__neu' },
        ...(k.hvId ? [{ label: 'Keine', icon: icon('x'), value: '__keine' }] : []),
        ...hvs.map((x) => ({ label: name(x), sub: [x.nr && 'Kunden-Nr. ' + x.nr, einzeilig(x.privat)].filter(Boolean).join(' · '), icon: icon('users'), value: x.id, such: name(x) })),
      ], { suche: '' });
      if (!v) return;
      if (v === '__keine') { k.hvId = ''; k.hvPersonId = ''; }
      else if (v === '__neu') {
        const nm = prompt('Name der Hausverwaltung (Firma):', k.hv.firma || '');
        if (!nm?.trim()) return;
        const H = neu({ art: 'firma', anrede: 'Firma', name: nm.trim(), privat: k.hv.anschrift || '', email: k.hv.email || '', telefon: k.hv.telefon || '', quelle: 'Hausverwaltung' });
        if (k.hv.ansprech.trim()) { const p = normPerson({ ...ausName(k.hv.ansprech), rolle: 'Verwalterin' }); H.personen.push(p); H.ansprechId = p.id; k.hvPersonId = p.id; }
        await speichern(H);
        k.hvId = H.id;
      } else { k.hvId = v; k.hvPersonId = ''; }
      if (k.isNew) await speichern(k); else persist();
      const y = window.scrollY; await detail(k); window.scrollTo(0, y);
    };
    if ($('#kEmpf')) $('#kEmpf').onclick = async () => {
      const ks = liste().filter((x) => x.id !== k.id), ps = window.Partner?.liste?.() || [];
      const v = await sheet('Empfohlen von', [
        ...(k.empfohlenVon ? [{ label: 'Niemand', icon: icon('x'), value: '__keine' }] : []),
        ...ks.map((x) => ({ label: name(x) || 'Ohne Namen', sub: ['Kunde', x.nr].filter(Boolean).join(' '), icon: icon('user'), value: 'kunde:' + x.id, such: name(x) })),
        ...ps.map((x) => ({ label: x.firma || x.inhaber || 'Partner', sub: 'Partner', icon: icon('wrench'), value: 'partner:' + x.id, such: [x.firma, x.inhaber].join(' ') })),
      ], { suche: '', text: 'Oder Name eintragen, z. B. Nachbar Herr Kaya' });
      if (v === null || v === undefined) return;
      const neuWert = typeof v === 'object' ? String(v.text || '').trim() : v === '__keine' ? '' : v;
      if (!neuWert && v !== '__keine') return;
      k.empfohlenVon = neuWert;
      if (k.isNew) await speichern(k); else await speichern(k);
      if (k.empfohlenVon) dankTodo(k);
      const y = window.scrollY; await detail(k); window.scrollTo(0, y);
    };
    personenZeichnen(k, persist, () => { const y = window.scrollY; detail(k).then(() => window.scrollTo(0, y)); });
    Kontakt.datumFeld($('#kGeb'), (v) => {
      if (v === k.geburtstag) return;
      k.geburtstag = v; persist(); actions(); $('#kGebArtBox').hidden = !v;
      $('#kAlter').textContent = alter(k) !== null ? `(${alter(k)} Jahre)` : '';
    });
    $$('[data-hv]').forEach((inp) => (inp.oninput = () => { k.hv[inp.dataset.hv] = inp.value; persist(); actions(); }));
    Kontakt.mehrBinden($('#kTelMehr'), $('[data-mehr="tel"]'), k.weitere, 'tel', () => { persist(); actions(); }, { haupt: { get: () => k.telArt, set: (v) => (k.telArt = v) }, hauptFeld: $('#kTel') });
    Kontakt.mehrBinden($('#kMailMehr'), $('[data-mehr="mail"]'), k.weitere, 'mail', () => { persist(); actions(); }, { haupt: { get: () => k.mailArt, set: (v) => (k.mailArt = v) } });
    historie(k, idx);
    window.Pflege?.abschnitt($('#kPflege'), k, persist, { klein: true }); // Kontakt halten: regelmäßig anrufen, treffen
    // Dublettenprüfung: sofort und beim Tippen von Name, Telefon, E-Mail
    dublHinweis($('#kDubl'), k);
    const dublNeu = debounce(() => dublHinweis($('#kDubl'), k), 500);
    for (const id of ['kVorname', 'kName', 'kTel', 'kMail']) $('#' + id)?.addEventListener('input', dublNeu);
    window.Sperre?.abschnitt($('#kSperre'), k, (x) => speichern(x), async () => { const y = window.scrollY; await detail(k); window.scrollTo(0, y); });
    if (k.isNew) setTimeout(() => $('#kName')?.focus(), 50);
    $$('.adr input').forEach(adressVorschlaege);
    $$('[data-obj]').forEach((b) => (b.onclick = () => { objektView(k, objekt(k, b.dataset.obj)); window.scrollTo(0, 0); }));
    if ($('#oVorOrt')) $('#oVorOrt').onclick = async () => {
      if (k.isNew) await speichern(k);
      const oid = k.objekte[0]?.id || (await objektNeu(k, k.privat, ''));
      await objektView(k, objekt(k, oid)); window.scrollTo(0, 0);
    };
    $('#oAdd').onclick = async () => {
      if (k.isNew) await speichern(k);
      // Bisher ein Objekt = Kundenanschrift: das wird zum ersten Objekt, die Anschrift oben zur gemeinsamen Rechnungsanschrift
      if (einfach && !k.objekte.length) await objektNeu(k, k.privat, '');
      const oid = await objektNeu(k, '', '');
      await objektView(k, objekt(k, oid), true); window.scrollTo(0, 0);
    };
    if ($('#oPrivat')) $('#oPrivat').onclick = async () => { await objektNeu(k, k.privat, 'Privat'); const y = window.scrollY; await detail(k); window.scrollTo(0, y); };
    $$('[data-open]').forEach((b) => (b.onclick = () => window.Projekt.oeffnen(b.dataset.open)));
    $('#kProj').onclick = async () => {
      if (!name(k)) { toast('Bitte zuerst den Namen eintragen.'); $('#kName').focus(); return; }
      if (k.isNew) await speichern(k);
      projektAnlegen(k);
    };
    // iPhone-Kontakte (geraet.js, je Gerät einschaltbar)
    if ($('#kAusKontakt')) $('#kAusKontakt').onclick = async () => {
      const c = await Geraet.kontaktWaehlen().catch((e) => { toast('' + e.message, 5000); return null; });
      if (!c) return;
      if (!c.vorname && !c.name && c.firma) Object.assign(k, { anrede: 'Firma', vorname: '', name: c.firma });
      else Object.assign(k, { vorname: c.vorname || '', name: c.name || '' });
      if (c.telefon) k.telefon = c.telefon;
      if (c.email) k.email = c.email;
      if (c.geburtstag && !k.geburtstag) k.geburtstag = c.geburtstag;
      if (c.adresse) { k.privat = c.adresse; if (einfach && k.objekte[0]) k.objekte[0].adresse = c.adresse; }
      await speichern(k); weitergeben(k);
      const y = window.scrollY; await detail(k); window.scrollTo(0, y);
    };
    if ($('#kInKontakte')) $('#kInKontakte').onclick = async () => {
      const firma = ['Firma', 'Hausverwaltung'].includes(k.anrede);
      const r = await Geraet.kontaktSpeichern({ vorname: firma ? '' : k.vorname, name: firma ? '' : k.name || name(k), firma: firma ? k.name : '',
        telefon: k.telefon, email: k.email, adresse: einzeilig(k.privat || k.objekte[0]?.adresse || ''), notiz: k.nr ? `DOM-Kunde ${k.nr}` : '' }).catch((e) => { toast('' + e.message, 5000); return null; });
      if (r?.gespeichert) toast('In den Kontakten gespeichert');
    };
    // Termin anlegen (Runde 13 P3): Kunde und Objekt vorbelegt, Sperre prüft der Termin beim Speichern
    if ($('#kTermin')) $('#kTermin').onclick = async () => {
      if (k.isNew) { if (!name(k).trim()) return toast('Bitte zuerst einen Namen eintragen.'); await speichern(k); }
      const oid = k.objekte.length > 1 ? await objektWaehlen(k, 'Termin an welchem Objekt?') : k.objekte[0]?.id || '';
      if (oid === null) return;
      Kalender.bearbeiten({ kundeId: k.id, objektId: oid, art: 'kunde', titel: `Besichtigung ${name(k) || ''}`.trim() }, () => detail(k));
      window.scrollTo(0, 0);
    };
    if ($('#kRech')) $('#kRech').onclick = async () => {
      switchTab('rechnungen');
      // Suche auf der Rechnungen-Seite mit dem Kundennamen füllen, sobald sie da ist
      for (let i = 0; i < 40; i++) { const q = $('#fq'); if (q) { q.value = k.name || name(k); q.dispatchEvent(new Event('input')); break; } await new Promise((r) => setTimeout(r, 100)); }
    };
    if ($('#kDel')) $('#kDel').onclick = async () => {
      const zu = idx.filter((x) => Projekt.zugesagt(x.status));
      if (zu.length) return toast(`${name(k) || 'Der Kunde'} hat ${zu.length === 1 ? 'ein zugesagtes Projekt' : `${zu.length} zugesagte Projekte`}. Das kann nicht gelöscht werden.`, 5000);
      if (!loeschFrage(`Kunde „${name(k) || 'ohne Namen'}“ löschen?${idx.length ? `\n\nDabei werden auch ${idx.length === 1 ? 'sein Angebot' : `seine ${idx.length} Angebote`} mit Fotos gelöscht.` : ''}\n\nDie Kundennummer ${k.nr || ''} wird nicht neu vergeben.`)) return;
      for (const x of idx) {
        const w = await kvGet('wohnung:' + x.id);
        for (const rid of w?.rooms || []) { await kvDel('project:' + rid); Projekt.forget(rid); }
        for (const id of [...(w?.angebote || []), ...(w?.nachtragAngebote || [])]) await kvDel('angebot:' + id);
        await kvDel('wohnung:' + x.id);
      }
      if (idx.length) await kvSet('projectIndex', (await projectIndex()).filter((x) => x.kundeId !== k.id));
      alle.delete(k.id); await kvDel(key(k.id)); toast('Kunde gelöscht'); back();
    };
  }

  /** Status der Projekte als farbige Schilder (höchstens 3, Rest als „+n“), z. B. für Kunden- und Objektkarten. */
  // Kein Status in der Kundendatei (Wunsch Felix): der Status steht bei Angeboten und Projekten
  const pills = () => '';
  const monatJahr = (t) => (t ? new Date(t).toLocaleDateString('de-DE', { month: 'short', year: 'numeric' }) : '');
  const objLabel = (o) => (o ? o.name.trim() || einzeilig(o.adresse) || 'Objekt ohne Anschrift' : '');
  const untertitel = (k) => [k.nr && `Kunden-Nr. ${k.nr}`, ort(k)].filter(Boolean).join(' · ');
  /** Projektkarte; zweite Zeile z. B. „1001-02 · Miethaus 1“. */
  const pcard = (x, wo = '') => `<button class="pcard${window.Projekt?.norm(x.status) === 'abgesagt' ? ' abg' : ''}" data-open="${x.id}">
      ${x.thumb ? `<img src="${x.thumb}" alt="">` : `<span class="pc-ph">${icon('home')}</span>`}
      <span class="pc-t"><b>${esc(x.titel || x.room || 'Projekt')}</b>
        <span class="muted">${esc([x.nr, x.ausKunde && `aus Kunde ${x.ausKunde} übernommen`, wo, x.titel && x.room].filter(Boolean).join(' · '))}</span>
        <span class="muted">${esc(monatJahr(x.created || x.updated))}</span>${window.Projekt?.norm(x.status) === 'abgesagt' ? `<span class="muted">Abgesagt${x.absage ? ` · Grund: ${esc(x.absage)}` : ''}</span>` : x.absage ? `<span class="muted">Grund: ${esc(x.absage)}</span>` : ''}</span>
      ${icon('chevron', 'pc-chev')}</button>`;

  // ---------- Ansicht: ein Objekt (Anschrift, Notiz, Bilder, Projekte dort) ----------
  /** Personen-Liste beim Kunden (Runde 13): Name, Rolle, Geburtstag, Notiz, mehrere Nummern und Mails mit Bezeichnung. */
  const offenP = new Set(); // aufgeklappte Personen (nur solange die App offen ist)
  function personenZeichnen(k, persist, neuZeichnen) {
    const box = $('#kPersonen'); if (!box) return;
    const rollen = vorgabe('personRollen') || [];
    box.innerHTML = k.personen.map((p) => `<details class="card kform pers" data-pid="${p.id}" ${offenP.has(p.id) ? 'open' : ''}>
      <summary><span class="pers-t"><b>${esc(personName(p) || 'Neue Person')}</b><span class="muted">${esc([p.rolle, p.id === k.ansprechId && 'Ansprechpartner', p.telefon, p.geburtstag && 'Geburtstag ' + Kontakt.de(p.geburtstag)].filter(Boolean).join(' · '))}</span></span>${icon('chevron', 'more-chev')}</summary>
      <div class="row"><div style="flex:1"><label>Anrede</label><select data-pf="anrede">${PANREDEN.map(([v, l]) => `<option value="${v}" ${v === p.anrede ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div style="flex:2"><label>Rolle</label><input type="text" data-pf="rolle" value="${esc(p.rolle)}" list="pRollen" autocomplete="off" placeholder="z. B. Ehefrau, Sohn, Buchhaltung"></div></div>
      <div class="row"><div><label>Vorname</label><input type="text" data-pf="vorname" value="${esc(p.vorname)}" autocomplete="off"></div>
        <div><label>Nachname</label><input type="text" data-pf="name" value="${esc(p.name)}" autocomplete="off"></div></div>
      ${Kontakt.mehrLabel('Telefon', 'tel', p.telArt)}${Kontakt.telInput('pTel-' + p.id, p.telefon)}<div data-ptmehr></div>
      ${Kontakt.mehrLabel('E-Mail', 'mail', p.mailArt)}<input type="email" data-pf="email" value="${esc(p.email)}" autocomplete="off" inputmode="email" placeholder="name@beispiel.de"><div data-pmmehr></div>
      <label>Geburtstag</label>${Kontakt.datumInput('pGeb-' + p.id, p.geburtstag)}
      <label>Notiz</label><textarea data-pf="notiz" data-frei placeholder="z. B. entscheidet mit, mag Fußball">${esc(p.notiz)}</textarea>
      <button type="button" class="link-danger" data-pdel>${icon('trash')} Person entfernen</button>
    </details>`).join('') + `<datalist id="pRollen">${rollen.map((r) => `<option value="${esc(r)}">`).join('')}</datalist>`;
    $$('[data-pid]', box).forEach((el) => {
      const p = person(k, el.dataset.pid);
      el.ontoggle = () => { if (el.open) offenP.add(p.id); else offenP.delete(p.id); };
      const kopf = () => { $('.pers-t b', el).textContent = personName(p) || 'Neue Person'; };
      $$('[data-pf]', el).forEach((inp) => (inp[inp.tagName === 'SELECT' ? 'onchange' : 'oninput'] = () => { p[inp.dataset.pf] = inp.value; kopf(); persist(); }));
      Kontakt.telBinden($('#pTel-' + p.id), (v) => { p.telefon = v; persist(); });
      Kontakt.datumFeld($('#pGeb-' + p.id), (v) => { if (v !== p.geburtstag) { p.geburtstag = v; persist(); } });
      const pl = $$('[data-mehr]', el);
      Kontakt.mehrBinden($('[data-ptmehr]', el), pl[0], p.weitere, 'tel', persist, { haupt: { get: () => p.telArt, set: (v) => (p.telArt = v) }, hauptFeld: $('#pTel-' + p.id) });
      Kontakt.mehrBinden($('[data-pmmehr]', el), pl[1], p.weitere, 'mail', persist, { haupt: { get: () => p.mailArt, set: (v) => (p.mailArt = v) } });
      $('[data-pdel]', el).onclick = () => {
        if ((personName(p) || p.telefon) && !confirm(`${personName(p) || 'Diese Person'} entfernen?`)) return;
        k.personen = k.personen.filter((x) => x !== p);
        if (k.ansprechId === p.id) k.ansprechId = '';
        persist(); neuZeichnen();
      };
    });
    $('#kPAdd').onclick = async () => {
      const p = normPerson({ name: k.art === 'privat' ? k.name : '' });
      offenP.add(p.id);
      k.personen.push(p);
      if (k.art === 'firma' && !k.ansprechId) k.ansprechId = p.id;
      if (k.isNew) await speichern(k); else persist();
      neuZeichnen();
      setTimeout(() => $(`[data-pid="${p.id}"] [data-pf="vorname"]`)?.focus(), 80);
    };
  }

  async function objektView(k, o, neuAngelegt = false) {
    if (!o) return detail(k);
    state.kunde = k; state.objekt = o.id; state.wohnung = null; state.project = null;
    const idx = (await projectIndex()).filter((x) => x.kundeId === k.id && x.objektId === o.id);
    const nB = await Bilder.anzahl(k.id, o.id);
    if (state.kunde !== k || state.objekt !== o.id) return;
    const einfach = einObjekt(k); // Objekt = Kundenanschrift: kein Name, keine eigene Anschrift
    const zurueck = () => { detail(k); window.scrollTo(0, 0); };
    header(einfach ? 'Vor Ort' : objLabel(o), [name(k), einfach ? einzeilig(o.adresse) : k.nr && `Kunden-Nr. ${k.nr}`].filter(Boolean).join(' · '), { label: 'Kunde', fn: zurueck });
    main().innerHTML = `
      <div class="card kform">
        <div ${einfach ? 'hidden' : ''}>
        <label style="margin-top:0">Bezeichnung</label><input type="text" id="oName" value="${esc(o.name)}" autocomplete="off" placeholder="z. B. Miethaus 1, Elternhaus">
        <label>Anschrift</label><div class="adr"><input type="text" id="oAdr" value="${esc(o.adresse)}" autocomplete="off" placeholder="Straße Nr., der Ort wird ergänzt"></div>
        ${k.privat.trim() || k.telefon.trim() || k.email.trim() ? `<button type="button" class="link-add" id="oVomKunden">${icon('user')} Daten vom Kunden übernehmen</button>` : ''}
        </div>
        <label ${einfach ? 'style="margin-top:0"' : ''}>Ansprechpartner vor Ort</label>
        <div id="oKontakte"></div>
        <button type="button" class="link-add" id="oKAdd" style="padding-top:4px">${icon('plus')} Weiteren Ansprechpartner hinzufügen</button>
        ${name(k) && !o.kontakte.some((x) => x.name.trim() === name(k)) ? `<button type="button" class="link-add" id="oEigen" style="padding-top:4px">${icon('user')} Eigentümer als Ansprechpartner übernehmen</button>` : ''}
        ${k.personen.length ? `<button type="button" class="link-add" id="oPerson" style="padding-top:4px">${icon('users')} Person des Kunden als Ansprechpartner</button>` : ''}
        <label>Schlüssel</label><input type="text" id="oSchl" value="${esc(o.schluessel)}" autocomplete="off" placeholder="z. B. beim Hausmeister, Schlüsselsafe 1234">
        <div class="row"><div><label>Klingel</label><input type="text" id="oKlingel" value="${esc(o.klingel)}" autocomplete="off" placeholder="z. B. Müller/Kaya"></div>
          <div><label>Etage</label><input type="text" id="oEtage" value="${esc(o.etage)}" autocomplete="off" placeholder="z. B. 2. OG links"></div></div>
        <div class="row"><div><label>Aufzug</label><select id="oAufzug">${[['', 'Unbekannt'], ['ja', 'Ja'], ['nein', 'Nein']].map(([v, l]) => `<option value="${v}" ${o.aufzug === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div><label>Parken</label><input type="text" id="oParken" value="${esc(o.parken)}" autocomplete="off" placeholder="z. B. im Hof, Parkausweis nötig"></div></div>
        <label>Notiz</label><textarea id="oNotiz" placeholder="z. B. Parken im Hof, Wasser-Haupthahn im Keller links">${esc(o.notiz)}</textarea>
      </div>
      <div class="kd-actions" id="oAct"></div>
      <div class="docs" style="margin-top:12px"><button class="doc" id="oBilder"><span class="d-ico brass">${icon('camera')}</span>
        <span class="d-t"><b>Bilder & Dokumentation</b><span>${nB ? `${nB} ${nB === 1 ? 'Bild' : 'Bilder'}, nach Ordnern und Projekten sortiert` : 'Bestand, Baufortschritt, Abnahme, eigene Ordner'}</span></span>${icon('chevron', 'pc-chev')}</button></div>
      ${einfach ? '' : `${angebotePrj(idx)}
      <button class="btn big block" id="oProj" style="margin-top:12px">${icon('plus')} Neues Angebot in diesem Objekt</button>`}
      <div id="oTermine"></div>
      ${idx.length || einfach ? '' : `<button class="link-danger" id="oDel">${icon('trash')} Objekt entfernen</button>`}`;
    window.Kalender?.abschnitt($('#oTermine'), { kundeId: k.id, objektId: o.id });
    const aktionen = () => {
      const A = Kontakt.aktionen({ tels: o.kontakte.map((x) => ({ label: x.name, wert: x.telefon })), mails: o.kontakte.map((x) => ({ label: x.name, wert: x.email })), adresse: o.adresse });
      $('#oAct').innerHTML = A.html ? `<div style="margin-top:12px">${A.html}</div>` : '';
      A.binden($('#oAct'));
    };
    aktionen();
    const persist = debounce(async () => { await speichern(k); weitergeben(k); }, 400);
    for (const [id, f] of [['oName', 'name'], ['oAdr', 'adresse'], ['oNotiz', 'notiz'], ['oSchl', 'schluessel'], ['oKlingel', 'klingel'], ['oEtage', 'etage'], ['oAufzug', 'aufzug'], ['oParken', 'parken']]) {
      $('#' + id)[$('#' + id).tagName === 'SELECT' ? 'onchange' : 'oninput'] = (e) => { o[f] = e.target.value; persist(); $('#title').textContent = objLabel(o); if (f === 'adresse') aktionen(); };
    }
    // Ansprechpartner: Name über die ganze Breite, darunter Telefon und E-Mail. Ohne Eintrag steht ein leeres Feld da.
    const kontakte = () => {
      const list = o.kontakte.length ? o.kontakte : [{ id: '_neu', name: '', telefon: '', email: '' }];
      const rollen = vorgabe('objektRollen') || [];
      $('#oKontakte').innerHTML = list.map((x) => `<div class="akon" data-ak="${x.id}">
        <select data-akf="rolle" aria-label="Rolle">${[...new Set(['', ...rollen, ...(x.rolle ? [x.rolle] : [])])].map((r) => `<option value="${esc(r)}" ${r === x.rolle ? 'selected' : ''}>${esc(r || 'Rolle wählen')}</option>`).join('')}</select>
        <input type="text" data-akf="name" value="${esc(x.name)}" autocomplete="off" placeholder="Name, z. B. Herr Kaya">
        <input type="tel" data-akf="telefon" value="${esc(x.telefon)}" autocomplete="off" placeholder="Telefon">
        <input type="email" data-akf="email" value="${esc(x.email)}" autocomplete="off" inputmode="email" placeholder="E-Mail">
        ${x.id === '_neu' ? '' : `<button type="button" class="icon-btn" data-akdel aria-label="Entfernen">${icon('x')}</button>`}</div>`).join('');
      $$('[data-ak]').forEach((row) => {
        $$('[data-akf]', row).forEach((inp) => (inp[inp.tagName === 'SELECT' ? 'onchange' : 'oninput'] = () => {
          let x = o.kontakte.find((y) => y.id === row.dataset.ak);
          if (!x) { x = { id: uid(), name: '', telefon: '', email: '' }; o.kontakte.push(x); row.dataset.ak = x.id; }
          x[inp.dataset.akf] = inp.value; persist(); aktionen();
        }));
        if ($('[data-akdel]', row)) $('[data-akdel]', row).onclick = () => { o.kontakte = o.kontakte.filter((y) => y.id !== row.dataset.ak); persist(); kontakte(); aktionen(); };
      });
    };
    kontakte();
    $('#oKAdd').onclick = () => {
      if (!o.kontakte.length) o.kontakte.push({ id: uid(), name: '', telefon: '', email: '' }); // das leere Feld zählt als erster
      o.kontakte.push({ id: uid(), name: '', telefon: '', email: '' }); persist(); kontakte();
      $$('#oKontakte [data-akf="name"]').pop()?.focus();
    };
    if ($('#oEigen')) $('#oEigen').onclick = () => {
      const leer = o.kontakte.find((x) => !x.name.trim() && !x.telefon.trim() && !x.email.trim());
      const x = leer || { id: uid() };
      Object.assign(x, { name: name(k), telefon: k.telefon, email: k.email });
      if (!leer) o.kontakte.unshift(x);
      persist(); kontakte(); aktionen(); $('#oEigen').remove();
      toast('Eigentümer als Ansprechpartner übernommen');
    };
    if ($('#oPerson')) $('#oPerson').onclick = async () => {
      const id = await sheet('Welche Person?', k.personen.map((p) => ({ label: personName(p) || 'Ohne Namen', sub: p.rolle, icon: icon('user'), value: p.id })));
      const p = person(k, id); if (!p) return;
      const leer = o.kontakte.find((x) => !x.name.trim() && !x.telefon.trim() && !x.email.trim());
      const x = leer || { id: uid() };
      Object.assign(x, { name: personName(p), telefon: p.telefon, email: p.email, rolle: p.rolle || 'Person des Kunden', personId: p.id });
      if (!leer) o.kontakte.push(x);
      persist(); kontakte(); aktionen();
    };
    if ($('#oVomKunden')) $('#oVomKunden').onclick = () => {
      if (k.privat.trim()) { o.adresse = k.privat.trim(); $('#oAdr').value = o.adresse; }
      if (name(k) && !o.kontakte.some((x) => x.name.trim() === name(k))) {
        const leer = o.kontakte.find((x) => !x.name.trim() && !x.telefon.trim() && !x.email.trim());
        const x = leer || { id: uid() };
        Object.assign(x, { name: name(k), telefon: k.telefon, email: k.email });
        if (!leer) o.kontakte.unshift(x);
      }
      persist(); kontakte(); aktionen(); $('#title').textContent = objLabel(o);
      toast('Anschrift und Kontakt vom Kunden übernommen');
    };
    adressVorschlaege($('#oAdr'));
    if (neuAngelegt && !einfach) setTimeout(() => $('#oName')?.focus(), 50);
    $('#oBilder').onclick = () => {
      Bilder.view({ kundeId: k.id, objektId: o.id, titel: [name(k), objektText(o)].filter(Boolean).join(' · '), zurueck: { label: 'Objekt', fn: () => { objektView(k, o); window.scrollTo(0, 0); } } });
      window.scrollTo(0, 0);
    };
    $$('[data-open]').forEach((b) => (b.onclick = () => window.Projekt.oeffnen(b.dataset.open)));
    if ($('#oProj')) $('#oProj').onclick = async () => {
      if (!name(k)) { toast('Bitte zuerst den Namen des Kunden eintragen.'); return zurueck(); }
      window.Projekt.neuFuer(k, o.id);
    };
    if ($('#oDel')) $('#oDel').onclick = async () => {
      if ((o.adresse.trim() || o.name.trim() || o.notiz.trim() || nB) && !loeschFrage(`Objekt „${objLabel(o)}“ entfernen?${nB ? `\n\nDie ${nB} Bilder dort werden nicht mehr angezeigt.` : ''}`)) return;
      k.objekte = k.objekte.filter((x) => x !== o); await speichern(k); zurueck();
    };
  }

  /** Kundenkarte öffnen (z. B. aus einem Projekt): wechselt zum Reiter „Kunden“. */
  function oeffnen(id) {
    const k = byId(id);
    if (!k) { toast('Kunde nicht gefunden.'); return; }
    window.openTab('kunden', { kunde: k });
  }

  /** Kundendaten zu einem Raum oder Projekt (für Angebot und Mappen). */
  function zu(x) {
    const id = x?.kundeId || (state.wohnung && (state.wohnung.id === x?.wohnungId || state.wohnung === x) ? state.wohnung.kundeId : '');
    return byId(id);
  }

  return { ARTEN, dubletten, zusammenfuehren, personName, person, hvVon, rechnungMail, angebotMail, dankAuftrag, empfVon, adressVorschlaege, sucheAdresse, laden, migrate, nummern, projektNr, byId, liste, name, briefAnrede, postanschrift, istHv, zeilen, einzeilig, objekt, objektText, ort, initialen, ausName, speichern, waehlen, objektWaehlen, projektAnlegen, start, listeView, detail, objektView, objLabel, oeffnen, zu, bisGeburtstag };
})();
