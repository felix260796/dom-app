'use strict';
/* DOM – Projekte: ein Projekt = Kunde + Adresse + ein oder mehrere Räume.
 * Speicher: 'wohnung:<id>' { id, kind:'wohnung', customer, address, rooms:[raumIds], mappe:{raumId: 'alle'|pkgId|''}, ... }
 * (der Schlüssel heißt aus Kompatibilitätsgründen weiter „wohnung“). Jeder Raum ist ein normales
 * 'project:<id>' mit wohnungId. In der Projektliste (projectIndex) steht nur das Projekt (kind:'wohnung').
 * Ältere Einzelprojekte (ein Raum ohne Projekt) werden beim Start automatisch in ein Projekt gepackt.
 * Baut auf core.js/app.js auf (state, kvGet/kvSet/kvDel, saveProject, packagesFor, header, icon, …). */
window.Projekt = (() => {
  const PKG_IDS = Object.keys(PKG_META); // basic, standard, premium
  // Ablauf eines Projekts, ein Status nach dem anderen ('' = Baustelle läuft, auch für alte Projekte ohne Status).
  // [id, Name, Farbe, kurzer Name für Listen]
  const ALLE = [
    ['besichtigung', 'In Arbeit · vor Ort', '#8a8f98', 'Vor Ort'],
    ['entwurf', 'In Arbeit · im Büro', '#c99a2e', 'Im Büro'],
    ['angebot', 'Verschickt · Nachverfolgung', '#3b6ea8', 'Verschickt'],
    ['abgesagt', 'Abgesagt', '#c0392b', 'Abgesagt'],
    ['geplant', 'Zugesagt, noch einzuplanen', '#2f8a57', 'Zugesagt'],
    ['', 'Baustelle läuft', '#17808a', 'Läuft'],
    ['fertig', 'Abgeschlossen', '#1e3550', 'Abgeschlossen'],
    ['rechnung', 'Rechnung gestellt', '#d2691e', 'Rechnung'],
    ['bezahlt', 'Bezahlt', '#1b5e3a', 'Bezahlt'],
  ];
  // Die vier Bereiche im Reiter „Projekte“ (nur zugesagte Aufträge; Offenes und Abgesagtes steht unter „Angebote“,
  // Rechnungen unter „Rechnungen“). „Einzuplanen“ = zugesagt ohne Baustart, „Eingeplant“ = mit Baustart.
  const PHASEN = [
    ['einplanen', 'Einzu\u00adplanen'],
    ['eingeplant', 'Eingeplant'],
    ['laufend', 'In Durch\u00adführung'],
    ['abgeschlossen', 'Abge\u00adschlossen'],
  ];
  // Der nächste Schritt als großer Knopf im Projekt
  const WEITER = {
    besichtigung: ['entwurf', 'Angebot erstellen'],
    entwurf: ['angebot', 'Angebot ist verschickt'],
    geplant: ['', 'Baustelle hat begonnen'],
    '': ['fertig', 'Baustelle ist fertig'],
    fertig: ['rechnung', 'Schlussrechnung schreiben'],
    rechnung: ['bezahlt', 'Zahlung ist eingegangen'],
  };
  const PFAD = ['besichtigung', 'entwurf', 'angebot', 'geplant', '', 'fertig', 'rechnung', 'bezahlt'];
  const norm = (st) => (ALLE.some((s) => s[0] === st) ? st : '');
  const info = (st) => ALLE.find((s) => s[0] === norm(st));
  const statusName = (st) => info(st)[1];
  const statusKurz = (st) => info(st)[3];
  const farbe = (st) => info(st)[2];
  /** Bereich eines Projekts (Eintrag aus projectIndex oder Projekt): 'angebot' für alles vor der Zusage und Abgesagtes. */
  const phase = (x) => {
    const st = norm(typeof x === 'object' ? x?.status : x);
    if (st === 'geplant') return typeof x === 'object' && x.baustart ? 'eingeplant' : 'einplanen';
    if (st === '') return 'laufend';
    if (['fertig', 'rechnung', 'bezahlt'].includes(st)) return 'abgeschlossen';
    return 'angebot';
  };
  const zugesagt = (st) => ['geplant', '', 'fertig', 'rechnung', 'bezahlt'].includes(norm(st));
  const pill = (st) => `<span class="st-pill" style="--c:${farbe(st)}">${esc(statusKurz(st))}</span>`;
  // Für ältere Teile der App
  const ANGEBOT = ALLE.filter((s) => ['angebot', 'abgesagt'].includes(s[0]));
  const STATUS = ALLE.filter((s) => ['geplant', '', 'fertig'].includes(s[0]));
  const rooms = new Map(); // geladene Räume (dasselbe Objekt für Ansicht und laufende KI-Aufträge)
  let running = null; // Projekt-ID, während „Alle Räume visualisieren“ läuft

  const key = (id) => 'wohnung:' + id;
  const pkgOf = (r, id) => roomPackages(r).find((x) => x.id === id);
  const done = (r, id) => !!firstResult(r, id);
  async function raum(id, w) {
    if (!rooms.has(id)) { const r = normalizeProject(await kvGet('project:' + id)); if (r) rooms.set(id, r); }
    const r = rooms.get(id);
    if (r?.wohnungId) await AngebotDaten.anhaengen(r, w?.id === r.wohnungId ? w : null); // r.angebot = Teil des aktiven Angebots am Vorgang
    return r;
  }
  async function raeume(w) {
    if (w.rooms?.length && !w.isNew) await AngebotDaten.aktiv(w);
    const out = [];
    for (const id of w.rooms || []) { const r = await raum(id, w); if (r) out.push(r); }
    return out;
  }
  const summary = (list) => (list.length === 1 ? list[0].room || roomType(list[0].roomType).name
    : list.length <= 3 ? list.map((r) => r.room || roomType(r.roomType).name).join(', ') : `${list.length} Räume`);

  async function save(w) {
    w.updated = Date.now();
    w.nr = await Kunden.projektNr(w);
    await kvSet(key(w.id), w);
    const list = await raeume(w);
    if (nachfassMerken(w, list)) await kvSet(key(w.id), w); // Größe fürs Nachfassen (v141)
    const vf = norm(w.status) === 'angebot' ? verfasserVon(w, list) : '';
    let subOffen = 0, vgOffen = 0;
    const imNt = AngebotDaten.aktivSync(w)?.art === 'nachtrag'; // v160: Nachtrag offen, Räume zeigen auf ihn: Vergabe-Stand vom letzten Mal behalten
    if (imNt) vgOffen = (await projectIndex()).find((x) => x.id === w.id)?.vgOffen || 0;
    else if (['geplant', ''].includes(norm(w.status))) { try { await window.Angebot?._intern.preisliste(); vgOffen = vergabeGewerke(w, list).filter((e) => vgStand(e.v) !== 'vergeben').length; } catch (e) { console.warn('Vergabe', e); } } // v152
    if (norm(w.status) === 'geplant') { try { await AngebotDaten.liste(w); subOffen = subOffenIds(w).length; } catch (e) { console.warn('Sub offen', e); } } // v148
    const idx = (await projectIndex()).filter((x) => x.id !== w.id);
    idx.unshift({ id: w.id, kind: 'wohnung', nr: w.nr || '', titel: w.titel || '', status: w.status || '', baustart: w.baustart || '', versendetAm: w.versendetAm || '', nachfTage: norm(w.status) === 'angebot' ? nachfassTage(w) : '', verfasser: vf, verfasserId: teamIdVon(vf), ...nachfassIndex(w), absage: w.absage?.grund || '', subOffen, vgOffen, ua: uaOffen(w) ? 1 : 0, erinOffen: (window.Vorbereiten?.erinOffen(w) || []).length, einsatz: bpIndex(w), kundeId: w.kundeId || '', objektId: w.objektId || '', customer: w.customer, address: w.address, room: list.length ? summary(list) : 'noch kein Raum', rooms: list.length, fort: window.Fortschritt?.kurz(w) || null, created: w.created, updated: w.updated, thumb: list.find((r) => r?.thumb)?.thumb || '' });
    await kvSet('projectIndex', idx);
    if (['geplant', ''].includes(norm(w.status)) && window.Vorbereiten) { try { await Vorbereiten.planen(w, list); } catch (e) { console.warn('Vorbereiten', e); } } // v153: Material, Sub-Erinnerungen
    if (norm(w.status) !== 'angebot' && w.nachfass?.log?.length) nachfassTodosZu(w.id); // zugesagt oder abgesagt: Nachfassen ist erledigt
    if (['', 'fertig', 'rechnung', 'bezahlt'].includes(norm(w.status)) && window.Abnahme) { try { await Abnahme.planen(w); } catch (e) { console.warn('Abnahme', e); } } // v161: To-dos Abnahmetermin, Schlussrechnung
  }
  const neuesProjekt = () => ({ id: uid(), kind: 'wohnung', created: Date.now(), customer: '', address: '', rooms: [], mappe: {}, pdfProducts: true, pdfPrices: false, pdfEvening: true });

  // ---------- Umstellung alter Einzelprojekte ----------
  /** Jedes Einzelprojekt der Liste wird zu einem Projekt mit genau diesem einen Raum.
   * Die Projekt-ID wird aus der Raum-ID abgeleitet, damit zwei Geräte (Cloud-Abgleich) dasselbe Ergebnis erzeugen. */
  async function migrate() {
    const idx = await projectIndex();
    let changed = false;
    const out = [];
    for (const x of idx) {
      if (x.kind === 'wohnung') {
        // Einträge aus der ersten Wohnungs-Version: Raumnamen und Vorschaubild nachtragen
        if (typeof x.rooms !== 'number') {
          const w = await kvGet(key(x.id));
          if (w) {
            const list = await raeume(w);
            Object.assign(x, { address: w.address || '', room: list.length ? summary(list) : 'noch kein Raum', rooms: list.length, thumb: x.thumb || list.find((r) => r?.thumb)?.thumb || '' });
            changed = true;
          }
        }
        out.push(x); continue;
      }
      const p = normalizeProject(await kvGet('project:' + x.id));
      if (!p) { changed = true; continue; } // Eintrag ohne Daten
      if (p.wohnungId) { changed = true; continue; } // gehört schon zu einem Projekt (z. B. vom anderen Gerät umgestellt)
      const wid = 'p' + p.id;
      let w = await kvGet(key(wid));
      if (!w) {
        w = { ...neuesProjekt(), id: wid, created: p.created || Date.now(), customer: p.customer || '', address: p.address || '', rooms: [p.id], pdfProducts: p.pdfProducts ?? true, pdfPrices: !!p.pdfPrices, pdfEvening: p.pdfEvening ?? true };
        await kvSet(key(wid), w);
      }
      p.wohnungId = wid;
      await kvSet('project:' + p.id, p);
      out.push({ id: wid, kind: 'wohnung', customer: w.customer, address: w.address, room: p.room || roomType(p.roomType || roomTypeIdFromName(p.room)).name, rooms: 1, created: w.created, updated: x.updated || w.created, thumb: p.thumb || '' });
      changed = true;
    }
    if (changed) {
      const seen = new Set();
      await kvSet('projectIndex', out.filter((x) => !seen.has(x.id) && seen.add(x.id)));
    }
  }

  // ---------- Aufrufe aus app.js ----------
  /** „Neues Projekt“ im Reiter Projekte: zuerst Kunde und Objekt wählen. */
  async function neu() {
    const k = await Kunden.waehlen();
    if (k) Kunden.projektAnlegen(k);
  }
  /** „Neues Projekt“ im Reiter Projekte: Auftrag ohne Angebot in der App (z. B. mündlich zugesagt). Startet als „Einzuplanen“. */
  async function neuDirekt() {
    const k = await Kunden.waehlen('Projekt für welchen Kunden?');
    if (!k) return;
    if (window.Sperre && !(await Sperre.pruefen(k, 'Neues Projekt', (x) => Kunden.speichern(x)))) return;
    const oid = await Kunden.objektWaehlen(k, 'Wo wird gebaut?');
    if (oid === null) return;
    const w = neuesProjekt();
    w.status = 'geplant'; w.kundeId = k.id; w.objektId = oid || ''; w.ohneAngebot = true;
    w.customer = Kunden.name(k); w.address = Kunden.einzeilig(Kunden.objekt(k, oid)?.adresse || '');
    w.verlauf = [{ st: 'geplant', t: Date.now() }];
    await save(w);
    await oeffnen(w.id);
    setTimeout(() => $('#wTitel')?.focus(), 80);
  }
  /** Neues Projekt für Kunde k am Objekt oid. Gespeichert wird es mit dem ersten Raum. */
  /** Projekt direkt speichern (z. B. aus einem Besichtigungstermin). Gibt die ID zurück. */
  async function anlegen(kundeId, oid, titel = '') {
    const k = Kunden.byId(kundeId);
    const w = neuesProjekt();
    w.status = 'besichtigung'; w.kundeId = kundeId; w.objektId = oid || ''; w.titel = titel;
    w.customer = Kunden.name(k); w.address = Kunden.einzeilig(Kunden.objekt(k, oid)?.adresse || '');
    w.verlauf = [{ st: 'besichtigung', t: Date.now() }];
    await save(w);
    return w.id;
  }
  async function neuFuer(k, oid) {
    if (window.Sperre && !(await Sperre.pruefen(k, 'Neues Angebot', (x) => Kunden.speichern(x)))) return;
    const w = neuesProjekt();
    w.isNew = true; w.status = 'besichtigung';
    w.kundeId = k.id; w.objektId = oid || '';
    w.customer = Kunden.name(k); w.address = Kunden.einzeilig(Kunden.objekt(k, oid)?.adresse || '');
    state.project = null; state.wohnung = w; view(); window.scrollTo(0, 0);
  }
  /** Name und Objektanschrift vom Kunden ins Projekt und in seine Räume übernehmen. */
  async function kundeUebernehmen(wid) {
    const w = state.wohnung?.id === wid ? state.wohnung : await kvGet(key(wid));
    const k = w && Kunden.byId(w.kundeId);
    if (!k) return;
    const customer = Kunden.name(k), o = Kunden.objekt(k, w.objektId);
    const address = o ? Kunden.einzeilig(o.adresse) : w.address || '';
    if (w.customer === customer && w.address === address) return;
    Object.assign(w, { customer, address });
    if (w.isNew) return;
    await save(w);
    for (const id of w.rooms) {
      const r = await raum(id);
      if (r) { Object.assign(r, { customer, address, kundeId: k.id }); const { status, ...data } = r; await kvSet('project:' + id, data); }
    }
  }
  async function oeffnen(id, opt = {}) {
    AngebotDaten.fokus?.(null); // v160
    schrittWahl.delete(id);
    if (opt.pc) pcWahl.set(id, opt.pc); // am PC: 'vorort' (Vor-Ort-Aufnahme) oder 'angebot'
    const w = await kvGet(key(id));
    if (!w) { toast('Projekt nicht gefunden.'); return; }
    w.mappe ??= {};
    reiterWahl.delete(w.id); // ein verschicktes Angebot öffnet immer bei „Angebote“
    state.project = null; state.wohnung = w; view(); window.scrollTo(0, 0);
  }
  /** Von saveProject aufgerufen, wenn ein Raum gespeichert wurde (Vorschaubild, Liste). */
  async function raumGespeichert(p) {
    rooms.set(p.id, p);
    const w = state.wohnung?.id === p.wohnungId ? state.wohnung : await kvGet(key(p.wohnungId));
    if (w && !w.isNew) await save(w);
  }
  async function raumEntfernt(p) {
    rooms.delete(p.id);
    const w = state.wohnung?.id === p.wohnungId ? state.wohnung : await kvGet(key(p.wohnungId));
    if (!w) return;
    w.rooms = w.rooms.filter((x) => x !== p.id);
    delete w.mappe?.[p.id];
    await save(w);
  }
  function raumOeffnen(r, w) {
    r.customer = w.customer; r.address = w.address; r.kundeId = w.kundeId; r.projektNr = w.nr || ''; // Kunde und Adresse kommen immer vom Projekt
    state.project = r; viewProjekt(); window.scrollTo(0, 0);
  }
  /** Titel für einen neuen Raum: Raumtyp, bei Dopplung durchnummeriert (Bad, Bad 2, …). */
  function titel(list, rt) {
    const base = roomType(rt).name;
    const taken = new Set(list.map((r) => (r.room || '').trim().toLowerCase()));
    if (!taken.has(base.toLowerCase())) return base;
    let n = 2; while (taken.has(`${base} ${n}`.toLowerCase())) n++;
    return `${base} ${n}`;
  }
  async function addRoom(w, rt, extra = {}) {
    raumOeffnen(await raumAnlegen(w, rt, extra), w);
  }
  /** Raum aus einem Raumscan anlegen (ohne ihn zu öffnen): Name und Typ vom Scan, Maße gleich im Aufmaß. */
  async function raumAusScan(w, scan) {
    const list = await raeume(w);
    const rt = window.Raumscan?.typFuer(scan) || 'sonstiges';
    const name = (scan.name || '').trim();
    const frei = name && !list.some((r) => (r.room || '').trim().toLowerCase() === name.toLowerCase());
    const r = { id: uid(), created: Date.now(), wohnungId: w.id, kundeId: w.kundeId || '', customer: w.customer, address: w.address, roomType: rt, room: frei ? name : titel(list, rt), note: '', photos: [], thumb: '', results: {}, selected: packagesFor(rt).map((x) => x.id), pdfProducts: true, pdfPrices: false };
    window.Raumscan?.masseIn(r, scan);
    rooms.set(r.id, r); w.rooms.push(r.id); delete w.isNew;
    await kvSet('project:' + r.id, r); await save(w);
    return AngebotDaten.anhaengen(normalizeProject(r), w);
  }
  async function pickRoomType(w) {
    const rt = await sheet('Welcher Raum?', ROOM_TYPES.map((r) => ({ label: r.name, icon: roomIcon(r.id), value: r.id })));
    if (rt) addRoom(w, rt);
  }

  // ---------- Ansicht: Projekt ----------
  async function view() {
    AngebotDaten.fokus?.(null); state.angebotZurueck = null; // v160: Nachtrag als Angebot nicht mehr in Bearbeitung
    const w = state.wohnung;
    if (!w) return viewProjekt();
    const list = await raeume(w);
    if (state.wohnung !== w || state.project) return; // inzwischen woanders hin gewechselt
    const leave = () => { state.wohnung = null; viewProjekt(); window.scrollTo(0, 0); };
    const k = Kunden.byId(w.kundeId);
    const nFotos = k ? await Bilder.anzahl(w.kundeId, w.objektId, w.id) : 0;
    if (state.wohnung !== w || state.project) return;
    const zurueckLabel = state.tab === 'kunden' && state.kunde ? (state.objekt ? 'Objekt' : 'Kunde') : state.tab === 'angebote' ? 'Angebote' : state.tab === 'rechnungen' ? 'Rechnungen' : 'Projekte';
    header(w.customer || 'Neues Projekt', [w.nr && `Projekt-Nr. ${w.nr}`, w.address || (w.isNew ? 'Räume anlegen' : '')].filter(Boolean).join(' · '), { label: zurueckLabel, fn: leave });
    const anyResult = list.some(hasAnyResult);
    const withPhotos = list.filter((r) => r.photos.length);
    const nBilder = withPhotos.reduce((n, r) => n + viewCount(r) * r.selected.length, 0);
    const stand = (r) => {
      const fertig = PKG_IDS.filter((id) => done(r, id));
      if (!r.photos.length) return '<span class="st todo">Fotos fehlen</span>';
      if (!fertig.length) return `<span class="st">${r.photos.length} ${r.photos.length === 1 ? 'Foto' : 'Fotos'} · noch nicht visualisiert</span>`;
      return `<span class="dots">${fertig.map((id) => `<i style="--c:${pkgOf(r, id)?.color || PKG_META[id][1]}" title="${esc(pkgOf(r, id)?.name || '')}"></i>`).join('')}</span><span class="st">${fertig.map((id) => esc(pkgOf(r, id)?.name || PKG_META[id][0])).join(', ')}</span>`;
    };
    let summe = 0;
    if (phase(w) === 'angebot') { try { await window.Angebot._intern.preisliste(); await kopfAnwenden(w, list); summe = summeVon(list, w); } catch (e) { console.warn(e); } if (state.wohnung !== w || state.project) return; }
    const pc = !!window.Tabelle?.istBuero();
    main().innerHTML = phase(w) === 'angebot' ? (pc ? angebotPc : angebotSeite)({ w, list, k, nFotos, anyResult, withPhotos, nBilder, stand, summe }) : auftragSeite({ w, list, k, nFotos, stand });
    if ($('#wKosten')) window.Finanzen?.projektAbschnitt($('#wKosten'), w);
    if ($('#wRech')) window.Rechnung?.projektAbschnitt($('#wRech'), w, $('#wNt') || phase(w) !== 'angebot' ? 'rechnungen' : '');
    if ($('#wNt')) window.Rechnung?.projektAbschnitt($('#wNt'), w, 'nachtraege');
    if (window.Abnahme && $('#wBewertung')) Abnahme.bewertungKarte($('#wBewertung'), w).catch((e) => console.warn('Bewertung', e)); // v162 (C11)
    if (window.Abnahme && $('#wGewaehr')) Abnahme.zeile($('#wGewaehr'), w, list).catch((e) => console.warn('Gewährleistung', e)); // v161 (C7)
    if (window.Nachtrag && $('#wNtZus')) Nachtrag.hinweis($('#wNtZus'), w).catch((e) => console.warn('Nachtrag', e)); // v160: Zusage fehlt
    if ($('#wStd')) window.Tagebuch?.stundenKarte($('#wStd'), w, list).catch((e) => console.warn('Stunden', e)); // v156: abrechenbare Stunden aus dem Bautagebuch
    if ($('#wHinweis')) $('#wHinweis').oninput = debounce(async (e) => { w.hinweise = e.target.value.trim(); await save(w); }, 500);
    // „Jetzt dran“: führt zum richtigen Reiter und zur richtigen Stelle
    $$('[data-jetzt]').forEach((b) => (b.onclick = () => jetztGehen(w, b.dataset.jetzt)));
    if ($('#wBau')) window.Baustelle?.abschnitt($('#wBau'), w, list, $('#wAbn') ? 'bestellungen' : '');
    if ($('#wAbn')) window.Baustelle?.abschnitt($('#wAbn'), w, list, 'abnahme');
    if ($('#wSterne')) window.SubProfil?.sterneAbschnitt($('#wSterne'), w, () => save(w)); // Sterne je Sub und Projekt
    if ($('#wTodo')) todoFuellen(w);
    if ($('#dAb')) $('#dAb').onclick = () => abMenue(w, list);
    if ($('#wAnspr')) $('#wAnspr').onclick = async () => {
      const A = window.Angebot._intern; await A.preisliste();
      const team = (window.Kalender?.team?.() || []).map((p) => String(p.name || '').split(/\s+/)[0]).filter(Boolean);
      const v = await sheet('Ansprechpartner im Projekt', [...A.ansprechpartner().map((n) => ({ label: n, icon: icon('user'), value: n })),
        { label: 'Beide', sub: `${team.join(' und ')} bekommen die To-dos des Projekts, wer erledigt, hakt für beide ab`, icon: icon('users'), value: BEIDE }]);
      if (!v) return;
      w.ansprechpartner = v; if (!w.isNew) { await save(w); await einplanTodosWer(w); }
      const y = window.scrollY; await view(); window.scrollTo(0, y);
    };
    if ($('#wFort')) window.Fortschritt?.abschnitt($('#wFort'), w, list, () => save(w));
    // v155: Mängel, Änderungswünsche, „beim nächsten Mal ansprechen“, Leiste
    if (window.Maengel && $('#wMaengel')) {
      const zurueckBs = () => view();
      Maengel.leisteBind();
      Maengel.ansprechenAbschnitt($('#wAnsprechen'), w, list, async () => { const y = window.scrollY; await view(); window.scrollTo(0, y); });
      Maengel.abschnitt($('#wMaengel'), w, list, zurueckBs).catch((e) => console.warn('Mängel', e));
      Maengel.aenderungenAbschnitt($('#wAend'), w, list, zurueckBs).catch((e) => console.warn('Änderungswünsche', e));
      if (window.Tagebuch && $('#wTb')) Tagebuch.abschnitt($('#wTb'), w, list, zurueckBs).catch((e) => console.warn('Bautagebuch', e)); // v156
      if ($('#wBsFoto')) $('#wBsFoto').onclick = async () => { const ids = await Maengel.fotosHolen(w, list, { ordner: 'ordnerFotos' }); if (ids.length) { const y = window.scrollY; await view(); window.scrollTo(0, y); } };
    }
    if (window.Fotowelt && $('#wFotowelt')) Fotowelt.abschnitt($('#wFotowelt'), w, list, async () => { await view(); const e = $('#wFotoSec'); if (e) e.scrollIntoView(); }).catch((e) => console.warn('Fotowelt', e)); // v159
    if (window.Rundgang && $('#wRundgang')) Rundgang.binden($('#wRundgang'), w); // v157: Knopf „Baustelle“, Baubegehung
    if (k && $('#wTermine')) window.Kalender?.abschnitt($('#wTermine'), { kundeId: k.id, objektId: w.objektId, projektId: w.id, zurueck: () => view() });
    const setzen = async (v, opt = {}) => {
      // Absage: Grund festhalten (für später: „da war ich schon, abgesagt wegen …“). opt.grund = Vorschlag oben (v142, keine Rückmeldung)
      // v145: Gründe als Knopfzeile in einem Fenster, bei „Zu teuer“/„Anderer Anbieter“ optional Preis (netto, intern), Wiedervorlage
      let abs = null;
      if (v === 'abgesagt') {
        const unser = await unserNettoVon(w, list);
        abs = await absageFragen(w, { vorschlag: opt.grund || '', unser });
        if (!abs) return;
        w.absage = { grund: abs.grund, t: Date.now(), ...(abs.preis > 0 ? { preis: abs.preis, preisArt: abs.preisArt } : {}), ...(unser > 0 ? { unserNetto: unser } : {}), ...(abs.erinnern ? { wv: plusMonate(+vorgabe('absageWiedervorlageMonate') || 0) } : {}) };
        await pdfInDokumente(w); // das abgesagte Angebot bleibt als PDF beim Kunden
      } else if (norm(w.status) === 'abgesagt' && norm(v) !== 'abgesagt') todoZu('absageWv:' + w.id); // Absage zurückgenommen: Erinnerung erledigt
      if (v === 'angebot' && norm(w.status) !== 'angebot') { w.versendetAm = heuteIso(); if (w.nachfass) delete w.nachfass.am; }
      if (norm(v) !== norm(w.status)) (w.verlauf ??= []).push({ st: v, t: Date.now() });
      w.status = v;
      if (!w.isNew) { await save(w); await AngebotDaten.standVomVorgang(w); }
      if (abs?.erinnern && !w.isNew) await absageWiedervorlage(w, list);
      if (zugesagt(v)) Kunden.dankAuftrag(w); // Empfehlung: zweites „Bei … bedanken“, wenn der Kunde beauftragt
      let subHinweis = 0;
      if (v === 'abgesagt' || v === 'geplant') { try { subHinweis = (await subAbsageListe(w)).subs.filter((s) => !s.erledigt).length; } catch (e) { console.warn(e); } }
      toast(subHinweis ? `${statusName(v)}. ${subHinweis === 1 ? 'Ein Subunternehmer bekommt' : subHinweis + ' Subunternehmer bekommen'} auf Wunsch eine Absage, siehe Karte im ${v === 'geplant' ? 'Projekt' : 'Angebot'}.` : statusName(v), subHinweis ? 5000 : undefined);
      const y = window.scrollY; await view(); window.scrollTo(0, y);
    };
    $$('[data-nfg]').forEach((b) => (b.onclick = () => nachgefasst(w.id, async () => { const y = window.scrollY; await view(); window.scrollTo(0, y); })));
    $$('[data-nfmsg]').forEach((b) => (b.onclick = () => nachfassNachricht(w.id)));
    if ($('#wSubAbs')) subAbsageKarte($('#wSubAbs'), w).catch((e) => console.warn('Absage an Subs', e));
    if ($('#wVergabe')) vergabeKarte($('#wVergabe'), w, list).catch((e) => console.warn('Vergabe', e));
    if ($('#wSubAuf')) subAuftragKarte($('#wSubAuf'), w).catch((e) => console.warn('Auftrag an Subs', e));
    if ($('#wBsInfo')) bsInfoKarte($('#wBsInfo'), w).catch((e) => console.warn('Baustart mitteilen', e));
    if ($('#wVzHin')) vzHinweis($('#wVzHin'), w).catch((e) => console.warn('Vorauszahlung', e));
    if ($('#wVorb')) window.Vorbereiten?.hinweise($('#wVorb'), w, list, () => neuZeichnen(w)); // v153: Material knapp, Sub ohne Antwort
    if ($('#wBauplan')) bauplanKarte($('#wBauplan'), w).catch((e) => console.warn('Bauzeitenplan', e));
    $$('[data-bsinfo]').forEach((b) => (b.onclick = async () => { w.baustartFrage = { t: Date.now(), alt: '', neu: w.baustart || '' }; await save(w); await neuZeichnen(w); setTimeout(() => $('#wBsInfo')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 250); }));
    zahlplanBind(w);
    $$('[data-nfabs]').forEach((b) => (b.onclick = () => setzen('abgesagt', { grund: vorgabe('nachfassAbsageGrund') || 'Keine Rückmeldung' })));
    $$('[data-vorlage]').forEach((b) => (b.onclick = () => alsVorlageKopieren(w)));
    $$('[data-nachf]').forEach((i) => (i.onchange = async () => {
      const v = Math.round(+i.value);
      w.nachfass = { ...(w.nachfass || {}), tage: v > 0 ? v : '' };
      if (!w.isNew) await save(w);
      toast(v > 0 ? `Nachfassen nach ${v} Tagen` : 'Nachfassen nach Größe des Angebots');
      const y = window.scrollY; await view(); window.scrollTo(0, y);
    }));
    $$('[data-st]').forEach((b) => (b.onclick = async () => {
      const v = b.dataset.st;
      if (v === 'geplant' && phase(w) === 'angebot') return zusage(w, list, setzen);
      // „Angebot erstellen“ öffnet gleich das Angebot
      if (norm(w.status) === 'besichtigung' && v === 'entwurf' && list.length) { w.status = v; if (!w.isNew) await save(w); return $('#dAngebot')?.click(); }
      setzen(v);
    }));
    if ($('#wAuftrag')) $('#wAuftrag').onclick = async () => {
      if (w.auftrag) {
        const v = await sheet('Unterschriebenes Angebot', [{ label: 'Ansehen', icon: icon('file'), value: 'zeigen' }, { label: 'Andere Datei ablegen', icon: icon('upload'), value: 'neu' }, { label: 'Entfernen', icon: icon('trash'), value: 'weg' }]);
        if (v === 'zeigen') return dateiZeigen(await kvGet('auftrag:' + w.id), w.auftrag);
        if (v === 'weg') { await kvDel('auftrag:' + w.id); delete w.auftrag; await save(w); return view(); }
        if (v !== 'neu') return;
      }
      const [f] = await pickFiles({ accept: 'application/pdf,image/*' });
      if (!f) return;
      if (!(await auftragDateiAblegen(w, f))) return;
      if (!w.isNew) await save(w);
      if (uaOffen0(w)) await unterschriftDa(w, list, 'datei'); else toast('Unterschriebenes Angebot abgelegt');
      const y = window.scrollY; await view(); window.scrollTo(0, y);
    };
    $$('[data-nwdazu]').forEach((b) => (b.onclick = () => nachweisTippen(w)));
    // v151: Zusage mündlich, Unterschrift ausstehend
    $$('[data-zmuendlich]').forEach((b) => (b.onclick = () => zusageMuendlich(w, list, setzen).catch((e) => { console.error(e); toast('Ging nicht: ' + e.message, 5000); })));
    $$('[data-uaschick]').forEach((b) => (b.onclick = () => auftragserteilungSchicken(w, list).catch((e) => { console.error(e); $('#toast').hidden = true; toast('Ging nicht: ' + e.message, 5000); })));
    $$('[data-uaipad]').forEach((b) => (b.onclick = () => kundeUnterschreibt(w, list).catch((e) => { console.error(e); toast('Ging nicht: ' + e.message, 5000); })));
    $$('[data-uadok]').forEach((b) => (b.onclick = () => unterschriftAnhaengen(w, list).catch((e) => { console.error(e); toast('Ging nicht: ' + e.message, 5000); })));
    $$('[data-bind]').forEach((s) => (s.onchange = async () => { await window.Angebot._intern.bindungSetzen(w, s.value); toast(s.value === 'freibleibend' ? 'Angebot freibleibend (Kalkulation unsicher)' : 'Angebot bindend (Kalkulation sicher)'); }));
    $$('[data-vzbitte]').forEach((b) => (b.onclick = () => vorzeitigBitte(w)));
    $$('[data-vzbest]').forEach((b) => (b.onclick = () => vorzeitigBestaetigung(w)));
    if ($('#wVorzeitig')) $('#wVorzeitig').onchange = async (e) => {
      if (e.target.checked) w.vorzeitig = { t: Date.now(), wer: window.Kalender?.wer?.() || '' }; else delete w.vorzeitig;
      if (!w.isNew) await save(w);
      const y = window.scrollY; await view(); window.scrollTo(0, y);
    };
    if ($('#wBaustart')) $('#wBaustart').onchange = async (e) => {
      const vorher = w.baustart || '';
      w.baustart = e.target.value;
      // v148 (B4/B5): Kunde und Subs informieren? Karte bleibt, bis „Fertig“ bzw. „Nicht nötig“. Nichts geht von selbst raus.
      if (w.baustart !== vorher && (w.baustart || (w.baustartInfo || []).length)) w.baustartFrage = { t: Date.now(), alt: vorher, neu: w.baustart || '' };
      await baustartTermin(w);
      if (w.baustart && w.baustart <= heuteIso()) return setzen('');
      if (!w.isNew) await save(w);
      toast(w.baustart ? 'Eingeplant, der Baustart steht im Kalender' : 'Baustart entfernt');
      const y = window.scrollY; await view(); window.scrollTo(0, y);
    };
    if ($('#stRech')) $('#stRech').onclick = () => window.Rechnung?.neu(w, () => { view(); window.scrollTo(0, 0); });
    if ($('#stAlle')) $('#stAlle').onclick = async () => {
      const v = await sheet('Status ändern', ALLE.map(([id, n, c]) => ({ label: n, icon: '<i class="si-dot"></i>', color: c, value: id || '__laeuft' })));
      if (v === 'geplant' && phase(w) === 'angebot') return zusage(w, list, setzen); // v144: Nachweis und To-dos wie beim Knopf
      if (v !== null) setzen(v === '__laeuft' ? '' : v);
    };

    if ($('#wKunde')) $('#wKunde').onclick = () => Kunden.oeffnen(k.id);
    if ($('#wTitel')) $('#wTitel').oninput = debounce(async (e) => { w.titel = e.target.value.trim(); if (!w.isNew) await save(w); }, 500);
    if ($('#wBilder')) $('#wBilder').onclick = async () => {
      if (w.isNew) { delete w.isNew; await save(w); } // damit die Bilder dem Projekt zugeordnet werden können
      Bilder.view({ kundeId: k.id, objektId: w.objektId, projektId: w.id, titel: [w.titel || w.customer, w.address].filter(Boolean).join(' · '), zurueck: { label: 'Projekt', fn: () => { view(); window.scrollTo(0, 0); } } }); window.scrollTo(0, 0); };
    if ($('#wObjekt')) $('#wObjekt').onchange = async (e) => {
      let oid = e.target.value;
      if (oid === '__neu') { oid = await Kunden.objektWaehlen(k, 'Welches Objekt?'); if (oid === null) return view(); }
      w.objektId = oid; w.address = Kunden.einzeilig(Kunden.objekt(k, oid)?.adresse || w.address);
      w.customer = ''; // erzwingt die Übernahme in Projekt und Räume
      await kundeUebernehmen(w.id); view();
    };
    if ($('#wKundeWahl')) $('#wKundeWahl').onclick = async () => {
      const nk = await Kunden.waehlen('Zu welchem Kunden gehört das Projekt?'); if (!nk) return;
      const oid = await Kunden.objektWaehlen(nk); if (oid === null) return;
      w.kundeId = nk.id; w.objektId = oid; w.customer = '';
      await kundeUebernehmen(w.id); view();
    };
    window.Gespraech?.bind(w, list);
    window.VorOrt?.bind(w, list, () => view());
    window.Besuch?.bind(w, async () => { const y = window.scrollY; await view(); window.scrollTo(0, y); });
    $$('[data-pruefen]').forEach((b) => (b.onclick = async () => { if (w.isNew) { delete w.isNew; await save(w); } window.Pruefen?.view(w.id); window.scrollTo(0, 0); }));
    // Bereichsleiste vor Ort
    const neuZeichnen = async () => { const y = window.scrollY; await view(); window.scrollTo(0, y); };
    $$('[data-bereich]').forEach((b) => (b.onclick = () => { bereichWahl.set(w.id, b.dataset.bereich); neuZeichnen(); }));
    if ($('[data-bereichneu]')) $('[data-bereichneu]').onclick = async () => {
      const v = await sheet('Neuer Bereich', ROOM_TYPES.filter((r) => r.id !== 'sonstiges').map((r) => ({ label: r.name, icon: roomIcon(r.id), value: r.id })), { text: 'Eigener Name, z. B. Reinigung, Fenster, Garten', suche: '' });
      if (!v) return;
      const da = await raeume(w), eigen = typeof v === 'object' ? String(v.text || '').trim() : '';
      if (typeof v === 'object' && !eigen) return;
      const rt = eigen ? roomTypeIdFromName(eigen) : v;
      const r = await raumAnlegen(w, rt, eigen ? { room: titelFrei(da, eigen), ...(rt === 'sonstiges' ? { nurAngebot: true } : {}) } : {});
      bereichWahl.set(w.id, r.id); neuZeichnen();
    };
    if ($('#beMasseGo')) $('#beMasseGo').onclick = async () => {
      const t = $('#beMasse').value.trim(); if (!t) return $('#beMasse').focus();
      if (w.isNew) { delete w.isNew; await save(w); }
      if (await masseEintragen(w, t)) neuZeichnen();
    };
    window.VorOrt?.bueroBind(w, list);
    if ($('#wVis')) $('#wVis').ontoggle = (e) => { e.target.open ? visOffen.add(w.id) : visOffen.delete(w.id); };
    // Angebotsablauf: weitere Knöpfe
    $$('[data-bilder]').forEach((b) => (b.onclick = () => $('#wBilder')?.click()));
    $$('[data-reiter]').forEach((b) => (b.onclick = () => { reiterSetzen(w, b.dataset.reiter); pcWahl.set(w.id, b.dataset.reiter === 'vorort' ? 'vorort' : 'angebot'); view(); window.scrollTo(0, 0); }));
    $$('[data-pcs]').forEach((b) => (b.onclick = () => { pcWahl.set(w.id, b.dataset.pcs); view(); window.scrollTo(0, 0); }));
    if ($('#wMediathek')) $('#wMediathek').onclick = async () => {
      if (!k) return toast('Bitte zuerst einen Kunden zuordnen.');
      if (w.isNew) { delete w.isNew; await save(w); }
      const br = bereichVon(w, list);
      const n = await Bilder.ausMediathek({ kundeId: k.id, objektId: w.objektId, projektId: w.id, ...(br ? { ordnerName: vorgabeText('ordnerBereich', { bereich: raumTitel(br), datum: new Date().toLocaleDateString('de-DE') }) || raumTitel(br), bereichId: br.id } : {}) });
      if (n) { const y = window.scrollY; await view(); window.scrollTo(0, y); }
    };
    if ($('#wFotos')) $('#wFotos').onclick = async () => {
      if (!k) return toast('Bitte zuerst einen Kunden zuordnen.');
      if (w.isNew) { delete w.isNew; await save(w); }
      const br = bereichVon(w, list);
      const n = await Bilder.fotosMachen({ kundeId: k.id, objektId: w.objektId, projektId: w.id, ...(br ? { ordnerName: vorgabeText('ordnerBereich', { bereich: raumTitel(br), datum: new Date().toLocaleDateString('de-DE') }) || raumTitel(br), bereichId: br.id } : {}) });
      if (n) { const y = window.scrollY; await view(); window.scrollTo(0, y); }
    };
    // Was wird angeboten: nach links wischen zeigt „Löschen“
    $$('[data-wl]').forEach(wischen);
    $$('[data-wldel]').forEach((b) => (b.onclick = async () => { if (await raumLoeschen(w, rooms.get(b.dataset.wldel))) { const y = window.scrollY; await view(); window.scrollTo(0, y); } else b.closest('.wl')?.classList.remove('auf'); }));
    $$('[data-arch]').forEach((b) => (b.onclick = async () => {
      const x = (w.angebotArchiv || []).slice().reverse()[+b.dataset.arch];
      const d = (w.dokumente || []).find((y) => (x.name && y.name === x.name) || (x.nr && y.name.startsWith(`Angebot_${x.nr}_`)));
      if (!d) return toast('Das PDF dieser Fassung ist nicht mehr gespeichert.', 4000);
      dateiZeigen(await kvGet(d.key), { name: d.name, typ: 'application/pdf' });
    }));
    bueroFelder(w, list);
    if ($('#xtAng')) window.Tabelle.angebot($('#xtAng'), w, list, () => view(), $('.ape') ? {
      // Angebots-Editor am PC: Titel direkt in der Tabelle anlegen, umbenennen, löschen
      titelNeu: async (name, { klein } = {}) => {
        if (gesperrt(w)) { gesperrtFrage(w); return null; }
        if (norm(w.status) === 'besichtigung') { w.status = 'entwurf'; (w.verlauf ??= []).push({ st: 'entwurf', t: Date.now() }); }
        const da = await raeume(w), rt = klein ? 'sonstiges' : roomTypeIdFromName(name);
        const r = await raumAnlegen(w, rt, { room: titelFrei(da, name), ...(rt === 'sonstiges' ? { nurAngebot: true } : {}) });
        await kopfAnwenden(w, await raeume(w));
        return r;
      },
      titelLoeschen: (r) => raumLoeschen(w, r),
      mehrere: () => angebotsRaum(w),
        geaendert: (mit) => $$('#wSpeichern, #wSenden, #wAlsVersendet').forEach((b) => { b.disabled = !mit; }),
    } : undefined).catch((e) => { console.error(e); toast('Tabelle: ' + e.message, 5000); });
    if ($('.ape-seite')) window.Buero?.angebotSeite($('.ape-seite'), w, list, $('#xtAng'));
    if ($('#wNeuAng')) $('#wNeuAng').onclick = () => angebotsRaum(w);
    if ($('#wRechAdr')) $('#wRechAdr').onclick = () => Kunden.oeffnen(k.id);
    if ($('#wAlsVersendet')) $('#wAlsVersendet').onclick = async () => { const b = $('#wAlsVersendet'); b.disabled = true; try { await alsVersendet(w, list); } catch (e) { console.error(e); toast('PDF-Fehler: ' + e.message, 6000); } if (b.isConnected) b.disabled = false; };
    if ($('#wNochmal')) $('#wNochmal').onclick = () => angebotNochmal(w);
    $$('[data-dar]').forEach((s) => (s.onchange = () => window.Angebot._intern.darstSetzen(w, s.value)));
    $$('[data-allg]').forEach((c) => (c.onchange = async () => { const a = window.AngebotDaten.aktivSync(w); if (!a) return; a.allgemeinVerteilt = c.checked; await window.AngebotDaten.speichern(a); toast(c.checked ? 'Allgemeines steckt jetzt anteilig in den Einzelpreisen (nur im PDF).' : 'Allgemeines steht wieder als eigener Titel im PDF.', 3500); }));
    if ($('#wSenden')) $('#wSenden').onclick = async () => { const b = $('#wSenden'); b.disabled = true; try { await sendenMitMappe(w, list); } catch (e) { console.error(e); toast('PDF-Fehler: ' + e.message, 6000); } b.disabled = false; };
    if ($('#wSpeichern')) $('#wSpeichern').onclick = async () => { const b = $('#wSpeichern'); b.disabled = true; try { await angebotSpeichern(w, list); } catch (e) { console.error(e); toast('PDF-Fehler: ' + e.message, 6000); } if (b.isConnected) b.disabled = false; };
    if ($('#wUnterschrift')) $('#wUnterschrift').onclick = () => kundeUnterschreibt(w, list).catch((e) => { console.error(e); toast('Ging nicht: ' + e.message, 5000); });
    if ($('#wAnpassen')) $('#wAnpassen').onclick = () => { if (gesperrt(w) || norm(w.status) === 'abgesagt') return angebotKopieren(w); reiterSetzen(w, 'buero'); view(); window.scrollTo(0, 0); };
    if ($('#wKopie')) $('#wKopie').onclick = () => angebotKopieren(w);
    if ($('#wTexte')) $('#wTexte').onclick = () => {
      if (gesperrt(w)) return gesperrtFrage(w);
      window.Angebot._intern.texteAuftrag(w, () => { view(); window.scrollTo(0, 0); });
    };
    if ($('#dAngPdf')) $('#dAngPdf').onclick = async () => dateiZeigen(await kvGet('angpdf:' + w.id), w.angebotPdf);
    if ($('#wAngAnsehen')) $('#wAngAnsehen').onclick = async () => dateiZeigen(await kvGet('angpdf:' + w.id), w.angebotPdf);
    // Gespeicherte Dokumente: Tipp = ansehen, Pfeil = senden
    $$('[data-dok]').forEach((b) => (b.onclick = async () => { const d = (w.dokumente || []).find((x) => x.key === b.dataset.dok); if (d) dateiZeigen(await kvGet(d.key), { name: d.name, typ: d.typ || 'application/pdf' }); }));
    $$('[data-doksend]').forEach((b) => (b.onclick = async () => {
      const d = (w.dokumente || []).find((x) => x.key === b.dataset.doksend); if (d?.art === 'auftragsbestaetigung') return abSenden(w);
      // Abgelegter Entwurf des aktuellen Angebots: frisch ohne Wasserzeichen bauen und senden
      if (d && /^Angebot_/.test(d.name) && AngebotDaten.aktivSync(w)?.status === 'entwurf' && angNr(w) && d.name.includes(angNr(w))) return sendenMitMappe(w, list);
      const data = d && (await kvGet(d.key));
      if (!data) return toast('Die Datei ist auf diesem Gerät noch nicht da. Bitte kurz warten (Cloud-Abgleich).', 4000);
      const f = new File([await (await fetch(data)).blob()], d.name, { type: 'application/pdf' });
      try { await navigator.share({ files: [f], title: d.name, ohneDialog: true }); if (/^Angebot_/.test(d.name) && !(w.angebotArchiv || []).some((a) => a.nr && d.name.includes(a.nr))) { await angebotMerken(w.id, { output: () => data }, d.name); await angebotVersendet(w.id); } neuZeichnen(w); } catch (e) { if (e.name !== 'AbortError') toast('Senden nicht möglich: ' + e.message, 4000); }
    }));
    $$('[data-dokdel]').forEach((b) => (b.onclick = async () => {
      const d = (w.dokumente || []).find((x) => x.key === b.dataset.dokdel); if (!d || !loeschFrage(`„${d.name}“ löschen?`)) return;
      await kvDel(d.key); w.dokumente = w.dokumente.filter((x) => x !== d); await save(w); view();
    }));
    // Angebot außerhalb der App erstellt (z. B. Excel): PDF ablegen; auf Wunsch gleich als verschickt markieren (Nachfassen läuft)
    if ($('#wAngUpload')) $('#wAngUpload').onclick = async () => {
      const [f] = await pickFiles({ accept: 'application/pdf' });
      if (!f) return;
      if (f.size > 12e6) return toast('Die Datei ist zu groß (höchstens 12 MB).', 4000);
      await kvSet('angpdf:' + w.id, await fileToDataUrl(f));
      w.angebotPdf = { name: f.name || 'Angebot.pdf', typ: 'application/pdf', t: Date.now(), extern: true };
      if (w.isNew) delete w.isNew;
      await save(w);
      if (norm(w.status) !== 'angebot' && confirm('Angebot abgelegt. Ist es schon beim Kunden? Dann markiere ich es als verschickt, und das Nachfassen läuft.')) await angebotVersendet(w.id);
      else toast('Angebot-PDF abgelegt');
      const y = window.scrollY; await view(); window.scrollTo(0, y);
    };
    $$('[data-angraum]').forEach((b) => (b.onclick = () => raumAngebot(rooms.get(b.dataset.angraum), w)));
    if ($('#wZeigen')) $('#wZeigen').onclick = () => (anyResult ? mappeView(w) : toast('Zuerst einen Raum visualisieren, dann gibt es die Mappe.', 4000));
    $$('[data-room]').forEach((el) => (el.onclick = (e) => { if (e.target.closest('[data-griff]')) return; raumOeffnen(rooms.get(el.dataset.room), w); }));
    // Räume ordnen: am Griff ziehen (wie überall in der App, keine Pfeile)
    $$('.rlist').forEach((box) => ziehbar(box, '.rcard', async (von, nach) => {
      const ids = list.map((r) => r.id), [x] = ids.splice(von, 1); ids.splice(nach, 0, x);
      w.rooms = [...ids, ...w.rooms.filter((id) => !ids.includes(id))]; await save(w); view();
    }));
    $$('[data-rt]').forEach((b) => (b.onclick = () => addRoom(w, b.dataset.rt)));
    $$('[data-board]').forEach((b) => (b.onclick = () => moodboardView(w, b.dataset.board)));
    if ($('#wAdd')) $('#wAdd').onclick = () => pickRoomType(w);
    if ($('#wRun')) $('#wRun').onclick = () => runAll(w);
    if ($('#dMappe')) {
      $('#dMappe').onclick = () => mappeView(w);
      $('#dBau').onclick = () => window.Baumappe?.view(w);
      $('#dAngebot').onclick = async () => {
        if (list.length === 1) return raumAngebot(list[0], w);
        const mitPos = list.filter((r) => r.angebot?.positionen?.length);
        const id = await sheet('Angebot', [
          ...(mitPos.length > 1 ? [{ label: 'Gesamtangebot senden', sub: `Alle ${mitPos.length} Räume in einem PDF${w.gesamtAngebot?.nr ? ` · Nr. ${w.gesamtAngebot.nr}` : ''}`, icon: icon('file'), value: '__gesamt' }] : []),
          ...list.map((r) => ({ label: r.room || roomType(r.roomType).name, sub: r.angebot?.nr ? `Angebot Nr. ${r.angebot.nr}` : 'Positionen bearbeiten', icon: roomIcon(r.roomType), value: r.id }))]);
        if (id === '__gesamt') return gesamtAngebot(w, mitPos).catch((e) => toast('PDF-Fehler: ' + e.message, 5000));
        if (id) raumAngebot(rooms.get(id), w);
      };
      $('#wDel').onclick = async () => {
        if (!(await loeschenFragen(w, list))) return;
        for (const id of w.rooms) { await kvDel('project:' + id); rooms.delete(id); }
        for (const id of [...(w.angebote || []), ...(w.nachtragAngebote || [])]) await kvDel('angebot:' + id);
        await kvDel(key(w.id));
        await kvSet('projectIndex', (await projectIndex()).filter((x) => x.id !== w.id));
        state.wohnung = null; viewProjekt(); window.scrollTo(0, 0);
      };
    }
  }
  // ---------- Zugesagtes Projekt: Projektdetails → Projektfortschritt → Abnahme → Abrechnen (Wunsch Felix) ----------
  // Gleicher Aufbau wie der Angebotsablauf: Schritte oben, Kacheln für das Häufigste, darunter je Schritt ein Abschnitt, dann die Unterlagen.
  // ---------- Projekt nach der Zusage (Wunsch Felix, 12.11.): oben immer Kunde, Objekt, Projekt, Ansprechpartner und „Jetzt dran“,
  // darunter drei Reiter Übersicht · Baustelle · Geld. Keine Kacheln mehr. Geöffnet wird der Reiter, in dem gerade etwas zu tun ist.
  const PJ_REITER = [['uebersicht', 'Übersicht'], ['baustelle', 'Baustelle'], ['geld', 'Geld']];
  function bauSchritt(w) {
    const st = norm(w.status);
    return st === 'geplant' ? 0 : st === '' ? 1 : st === 'fertig' ? (w.abnahme?.unterschriftKunde ? 3 : 2) : st === 'rechnung' ? 3 : 4;
  }
  function pjReiterVon(w) {
    const g = reiterWahl.get(w.id);
    if (g && g.st === norm(w.status) && PJ_REITER.some(([id]) => id === g.tab)) return g.tab;
    const s = bauSchritt(w);
    return s === 0 ? 'uebersicht' : s <= 2 ? 'baustelle' : 'geld';
  }
  /** Was ist als Nächstes dran? { text, sub, knopf, ziel } – ziel wird in view() ausgeführt. */
  function jetztDran(w, list) {
    const st = norm(w.status), f = window.Fortschritt?.kurz(w);
    if (st === 'geplant' && uaOffen(w)) return { text: 'Unterschrift des Kunden fehlt noch', sub: `${w.zusageMuendlich.notiz || 'Mündlich zugesagt'}${w.zusageMuendlich.geschickt ? ` · Auftragserteilung geschickt am ${datumText(new Date(w.zusageMuendlich.geschickt.t).toISOString().slice(0, 10))}` : ''}`, knopf: 'Zur Unterschrift', ziel: 'unterschrift', gelb: true };
    const eo = window.Vorbereiten?.erinOffen(w) || []; // v153: Sub hat auf die Vortags-Erinnerung nicht geantwortet
    if (eo.length) return { text: eo.length === 1 ? `${Partner.titel(eo[0].p) || 'Subunternehmer'} hat auf die Erinnerung nicht geantwortet` : `${eo.length} Subunternehmer haben auf die Erinnerung nicht geantwortet`, sub: eo.map(({ e, p }) => `${Partner.titel(p) || 'Sub'}: Einsatz am ${datumText(e.von)}`).join(' · '), knopf: 'Zu den Subunternehmern', ziel: 'subs', gelb: true };
    if (['geplant', ''].includes(st) && list) { // v152: Vergabe je Gewerk
      let o = []; try { o = vergabeGewerke(w, list).filter((e) => vgStand(e.v) !== 'vergeben'); } catch {}
      if (o.length) { const N = +vorgabe('subBestaetigungVorBaustart') || 5; return { text: o.length === 1 ? `Gewerk ${o[0].name} noch nicht vergeben` : `${o.length} Gewerke noch nicht vergeben`, sub: o.map((e) => e.name).join(', '), knopf: 'Zur Vergabe', ziel: 'vergabe', gelb: !!w.baustart && -seitTagen(w.baustart) <= N }; }
    }
    if (st === 'geplant' && !w.baustart) return { text: 'Baustart festlegen', sub: 'Dann steht er im Kalender und das Projekt ist eingeplant.', knopf: 'Baustart eintragen', ziel: 'baustart' };
    if (st === 'geplant') {
      const sg = subGelb(w); // v148: Sub-Bestätigung fehlt kurz vor Baustart → gelb
      if (sg) return { text: sg === 1 ? 'Ein Subunternehmer hat noch nicht bestätigt' : `${sg} Subunternehmer haben noch nicht bestätigt`, sub: `Baustart am ${datumText(w.baustart)} · ${subOffenNamen(w)}`, knopf: 'Zu den Subunternehmern', ziel: 'subs', gelb: true };
      const mz = list && window.Vorbereiten ? Vorbereiten.matZeilen(w, list) : []; // v153: Material „von uns“
      const matJd = () => ({ text: 'Material bestellen', sub: `Baustart am ${datumText(w.baustart)} · ${mz.length} ${mz.length === 1 ? 'Position' : 'Positionen'} mit Material von uns`, knopf: 'Bestellliste öffnen', ziel: 'material', gelb: Vorbereiten.matKnapp(w, list) });
      if (mz.length && !w.bestellungen?.length && Vorbereiten.matKnapp(w, list)) return matJd();
      if (w.auftragsbestaetigung && !w.auftragsbestaetigung.gesendetAm) return { text: 'Auftragsbestätigung an den Kunden', sub: `Baustart am ${datumText(w.baustart)}`, knopf: 'Ansehen und senden', ziel: 'ab' };
      if (!w.schritte?.length) return { text: 'Leistungen für die Baustelle festlegen', sub: `Baustart am ${datumText(w.baustart)}`, knopf: 'Zur Baustelle', ziel: 'fortschritt' };
      if (!w.bestellungen?.length && mz.length) return matJd();
      if (!w.bestellungen?.length) return { text: 'Material bestellen', sub: `Baustart am ${datumText(w.baustart)}`, knopf: 'Bestellung eintragen', ziel: 'bestellung' };
      return { text: `Baustart am ${datumText(w.baustart)}`, sub: 'Alles vorbereitet.', knopf: 'Zur Baustelle', ziel: 'fortschritt' };
    }
    if (st === '') return f && f.fertig === f.n
      ? { text: 'Alles abgehakt: Abnahme mit dem Kunden', sub: 'Danach die Schlussrechnung.', knopf: 'Zur Abnahme', ziel: 'abnahme' }
      : { text: f?.naechster ? `Als Nächstes: ${f.naechster}` : 'Baustelle läuft', sub: f ? `${f.fertig} von ${f.n} Leistungen erledigt` : 'Leistungen abhaken, Fotos machen', knopf: 'Zur Baustelle', ziel: 'fortschritt' };
    if (st === 'fertig' && !w.abnahme?.unterschriftKunde) return { text: 'Abnahme mit dem Kunden', sub: 'Durchgehen, Mängel notieren, unterschreiben lassen.', knopf: 'Zur Abnahme', ziel: 'abnahme' };
    if (st === 'fertig') return { text: 'Schlussrechnung schreiben', sub: 'Die Nachträge sind schon drin.', knopf: 'Schlussrechnung', ziel: 'schluss' };
    if (st === 'rechnung') return { text: 'Zahlung abwarten', sub: 'Die Schlussrechnung ist geschrieben.', knopf: 'Rechnungen ansehen', ziel: 'geld' };
    return { text: 'Alles erledigt', sub: 'Das Projekt ist bezahlt.', knopf: '', ziel: '' };
  }
  function auftragSeite({ w, list, k, nFotos, stand }) {
    const tab = pjReiterVon(w), jd = jetztDran(w, list);
    const ab = w.auftragsbestaetigung;
    const vorOrt = window.Gespraech?.karte(w, list) || '';
    // Ansprechpartner im Projekt (Version 100): eine Person, Standard aus Vorgabe ansprechProjekt, je Projekt wählbar (w.ansprechpartner)
    // v147: auch „Beide“ (w.ansprechpartner = 'beide'), siehe ansprechName
    const anspr = ansprechText(w);
    const kopf = `
      <div class="card kunde">
        ${k ? `<button class="kline" id="wKunde"><span class="av sm">${esc(Kunden.initialen(k))}</span><span class="kl-t"><b>${esc(Kunden.name(k) || 'Ohne Namen')}</b><small>${esc([k.telefon, k.email].filter(Boolean).join(' · ') || 'Kundenkarte öffnen')}</small></span>${icon('chevron', 'pc-chev')}</button>
        <label class="ic-field">${icon('map')}<select id="wObjekt" aria-label="Objekt">
          ${w.objektId && Kunden.objekt(k, w.objektId) ? '' : `<option value="" selected>${esc(w.address || 'Objekt wählen …')}</option>`}
          ${k.objekte.map((o) => `<option value="${o.id}" ${o.id === w.objektId ? 'selected' : ''}>${esc(Kunden.objektText(o) || 'Objekt ohne Anschrift')}</option>`).join('')}
          <option value="__neu">Anderes Objekt …</option></select></label>
        <label class="ic-field">${icon('edit')}<input type="text" id="wTitel" value="${esc(w.titel || '')}" placeholder="Projektname, z. B. Badumbau" autocomplete="off" aria-label="Projektname"></label>
        <button type="button" class="pj-anspr" id="wAnspr">${icon('user')}<span>Ansprechpartner: <b>${esc(anspr || 'wählen')}</b></span></button>`
        : `<button class="kline" id="wKundeWahl">${icon('user')}<span class="kl-t"><b>${esc(w.customer || 'Kunde zuordnen')}</b><small>Kunde auswählen oder neu anlegen</small></span>${icon('chevron', 'pc-chev')}</button>`}
      </div>
      <div class="card pj-jetzt${jd.gelb ? ' gelb' : ''}">
        <small>Jetzt dran</small><b>${esc(jd.text)}</b>${jd.sub ? `<span>${esc(jd.sub)}</span>` : ''}
        ${jd.knopf ? `<button class="btn block" data-jetzt="${jd.ziel}">${esc(jd.knopf)}</button>` : ''}
      </div>
      <div class="seg ab-reiter">${PJ_REITER.map(([id, n]) => `<button type="button" data-reiter="${id}" class="${tab === id ? 'on' : ''}">${n}</button>`).join('')}</div>`;
    const raeumeHtml = `<div class="rlist">${list.map((r) => `
        <div class="rcard" data-room="${r.id}" role="button" tabindex="0">
          ${r.thumb ? `<img src="${r.thumb}" alt="">` : `<span class="rc-ph">${roomIcon(r.roomType)}</span>`}
          <span class="rc-t"><b>${esc(r.room || roomType(r.roomType).name)}</b><span class="rc-s">${stand(r)}</span></span>
          ${list.length > 1 ? griffHtml() : ''}
          ${icon('chevron', 'pc-chev')}
        </div>`).join('')}
        <button class="add-room" id="wAdd">${icon('plus')} Raum hinzufügen</button>
      </div>`;
    const uebersicht = `
      ${statusKarte(w)}
      <div id="wGewaehr"></div>
      <div id="wBewertung"></div>
      <div id="wNtZus"></div>
      <div id="wVorb"></div>
      <div id="wBsInfo"></div>
      <div id="wSubAbs"></div>
      ${norm(w.status) === 'geplant' ? '<div class="card pj-todo" id="wTodo"></div>' : ''}
      <div id="wVergabe"></div>
      <div id="wSubAuf"></div>
      <div id="wBauplan"></div>
      <div id="wTermine"></div>
      <div class="sec-h"><h2>Hinweise zur Baustelle</h2></div>
      <div class="card kform"><textarea id="wHinweis" rows="3" placeholder="z. B. Schlüssel beim Nachbarn, Parken im Hof, Hund im Haus">${esc(w.hinweise || '')}</textarea></div>
      <div class="sec-h"><h2>Unterlagen</h2></div>
      <div class="docs">
        <button class="doc" id="dAngPdf" ${w.angebotPdf ? '' : 'disabled'}>
          <span class="d-ico navy">${icon('file')}</span>
          <span class="d-t"><b>Angebot, wie verschickt</b><span>${w.angebotPdf ? `PDF vom ${esc(new Date(w.angebotPdf.t).toLocaleDateString('de-DE'))}, nur zum Lesen` : 'Kein verschicktes Angebot gespeichert'}</span></span>${icon('chevron', 'pc-chev')}</button>
        <button class="doc" id="dAb"><span class="d-ico ${ab ? 'navy' : 'grey'}">${icon('check')}</span><span class="d-t"><b>Auftragsbestätigung</b><span>${ab ? `${ab.nr ? `Nr. ${esc(ab.nr)} · ` : ''}${ab.gesendetAm ? `gesendet am ${esc(datumText(ab.gesendetAm))}` : 'erstellt, noch nicht gesendet'}` : 'Noch nicht erstellt, tippen zum Erstellen'}</span></span>${icon('chevron', 'pc-chev')}</button>
        <button class="doc" id="wAuftrag"><span class="d-ico ${w.auftrag ? 'navy' : 'grey'}">${icon('check')}</span><span class="d-t"><b>Unterschriebenes Angebot</b><span>${w.auftrag ? `Abgelegt am ${esc(new Date(w.auftrag.t).toLocaleDateString('de-DE'))}` : 'Noch nicht abgelegt, tippen zum Ablegen'}</span></span>${icon('chevron', 'pc-chev')}</button>
        <button class="doc" id="dBau">
          <span class="d-ico brass">${icon('clipboard')}</span>
          <span class="d-t"><b>Baumappe für den Projektleiter</b><span>Was beauftragt ist, ohne Preise</span></span>${icon('chevron', 'pc-chev')}</button>
        <button class="doc" id="dMappe" hidden></button>
        <button class="doc" id="dAngebot" hidden></button>
      </div>
      ${dokListe(w)}
      ${vorOrt ? `<details class="more card" style="margin-top:12px"><summary>${icon('mic')}<span>Vor Ort<small>${[w.gespraech ? 'Gespräch' : '', 'Fotos', 'Pläne', w.vorOrt?.scans?.length ? `${w.vorOrt.scans.length} Raumscans` : ''].filter(Boolean).join(', ')}</small></span>${icon('chevron', 'more-chev')}</summary>${vorOrt}</details>` : ''}
      <details class="more card" style="margin-top:12px"><summary>${icon('home')}<span>Weiteres<small>Räume, Projekt löschen</small></span>${icon('chevron', 'more-chev')}</summary>
      ${raeumeHtml}
      <button class="link-danger" id="wDel">${icon('trash')} Projekt löschen</button></details>`;
    // v155 (Runde 19 B2): oben immer die Leiste Fotos, Fortschritt, Mängel, Änderungswünsche, Tagebuch (maengel.js), darunter die Abschnitte
    const baustelle = `
      ${window.Rundgang ? Rundgang.karte(w) : ''}
      ${window.Maengel ? Maengel.leiste(w, nFotos) : ''}
      <div id="wAnsprechen"></div>
      <div id="wFort"></div>
      <div id="wMaengel"></div>
      <div id="wAend"></div>
      <div id="wTb"></div>
      ${k ? `<div id="wFotoSec"><div class="sec-h"><h2>Fotos</h2>${nFotos ? `<span class="count">${nFotos}</span>` : ''}</div>
        <button class="notice plain" data-bilder>${icon('camera')}<span><b>Fotos und Dokumente</b> · ${nFotos ? `${nFotos} ${nFotos === 1 ? 'Bild' : 'Bilder'}` : 'Baustelle fotografieren'}, gleicher Ordner wie beim Kunden</span>${icon('chevron')}</button>
        <div id="wFotowelt"></div>
        <button type="button" class="btn secondary small" id="wBsFoto" style="margin-top:8px">${icon('camera')} ${window.Tabelle?.istBuero?.() ? 'Fotos hinzufügen' : 'Fotos machen'}</button></div>` : ''}
      <div id="wBau"></div>
      <div id="wNt"></div>
      <div class="sec-h" style="margin-top:18px"><h2>Abnahme</h2></div>
      <div id="wAbn"></div>
      <div id="wSterne"></div>`;
    const geld = `<div id="wRech"></div><div id="wStd"></div>${zahlplanKarte(w)}<div id="wKosten"></div>`;
    return `${kopf}
      ${tab === 'uebersicht' ? uebersicht : tab === 'baustelle' ? baustelle : geld}
      ${k ? `<button id="wBilder" hidden></button>` : ''}
      ${tab === 'uebersicht' ? '' : '<button id="dMappe" hidden></button><button id="dBau" hidden></button><button id="dAngebot" hidden></button><button id="wDel" hidden></button>'}`;
  }
  /** Zu einer Stelle im Projekt springen, auch in einen anderen Reiter. */
  async function jetztGehen(w, ziel) {
    const reiter = { baustart: 'uebersicht', ab: 'uebersicht', subs: 'uebersicht', unterschrift: 'uebersicht', vergabe: 'uebersicht', fortschritt: 'baustelle', bestellung: 'baustelle', abnahme: 'baustelle', geld: 'geld' }[ziel];
    if (ziel === 'schluss') return window.Rechnung?.neu(w, () => { view(); window.scrollTo(0, 0); });
    if (reiter && pjReiterVon(w) !== reiter) { reiterSetzen(w, reiter); await view(); window.scrollTo(0, 0); }
    const springe = (sel) => { const z = $(sel); if (z) window.scrollTo({ top: z.getBoundingClientRect().top + window.scrollY - 110, behavior: 'smooth' }); };
    if (ziel === 'baustart') { const f = $('#wBaustart'); springe('.stk'); if (f) setTimeout(() => { try { f.showPicker(); } catch { f.focus(); } }, 350); }
    else if (ziel === 'ab') $('#dAb')?.click();
    else if (ziel === 'subs') setTimeout(() => springe('#wSubAuf'), 350);
    else if (ziel === 'unterschrift') setTimeout(() => springe('.ua-karte'), 150);
    else if (ziel === 'vergabe') setTimeout(() => springe('#wVergabe'), 350);
    else if (ziel === 'fortschritt') springe('#wFort');
    else if (ziel === 'bestellung') setTimeout(() => springe('#wBau'), 150);
    else if (ziel === 'material') window.Vorbereiten?.bestellliste(w, async () => { await view(); window.scrollTo(0, 0); });
    else if (ziel === 'abnahme') setTimeout(() => springe('#wAbn'), 300);
  }
  /** „Was ist zu tun“ im Schritt Einplanen: abhaken ergibt sich aus den Daten, Tippen führt zur Stelle. */
  async function todoFuellen(w) {
    const el = $('#wTodo');
    if (!el) return;
    const punkte = [
      ['baustart', !!w.baustart, w.baustart ? `Baustart am ${datumText(w.baustart)}` : 'Baustart festlegen'],
      ...(w.auftragsbestaetigung ? [['ab', !!w.auftragsbestaetigung.gesendetAm, 'Auftragsbestätigung an den Kunden']] : []),
      ['auftrag', !!w.auftrag, 'Unterschriebenes Angebot ablegen'],
      ...(w.zusageNachweis ? [['nachweis', zusageNachweisOk(w), zusageNachweisOk(w) ? nachweisText(w) : 'Nachweis der Zusage anhängen']] : []),
      ['bestellung', !!w.bestellungen?.length, w.bestellungen?.length ? `${w.bestellungen.length} ${w.bestellungen.length === 1 ? 'Bestellung' : 'Bestellungen'} eingetragen` : 'Material bestellen'],
      ['fortschritt', !!w.schritte?.length, w.schritte?.length ? 'Leistungen stehen' : 'Leistungen für die Baustelle festlegen'],
    ];
    el.innerHTML = `<b class="pj-todo-h">Vorbereiten</b>${punkte.map(([id, ok, t]) => `<button type="button" class="pj-tp ${ok ? 'ok' : ''}" data-todo="${id}"><i>${ok ? icon('check') : ''}</i><span>${esc(t)}</span>${icon('chevron', 'pc-chev')}</button>`).join('')}`;
    $$('[data-todo]', el).forEach((b) => (b.onclick = () => {
      const id = b.dataset.todo;
      if (id === 'auftrag') $('#wAuftrag')?.click();
      else if (id === 'nachweis') nachweisTippen(w);
      else jetztGehen(w, id);
    }));
  }
  /** Löschen: Ein Angebot (noch nicht zugesagt) nach einer Nachfrage. Ein Projekt (zugesagt) nach zwei Nachfragen,
   * und gar nicht, solange es Rechnungen hat (die müssen aufbewahrt werden). */
  async function loeschenFragen(w, list) {
    const name = w.titel || w.customer || 'ohne Namen';
    if (!zugesagt(w.status)) return confirm(`Angebot „${name}“ mit ${list.length === 1 ? 'dem Raum' : list.length ? `allen ${list.length} Räumen` : 'allem'}, Fotos und Visualisierungen löschen?`);
    await window.Rechnung?.laden();
    const re = window.Rechnung?.fuerProjekt(w.id) || [];
    if (re.length) { alert(`Das Projekt „${name}“ hat ${re.length} ${re.length === 1 ? 'Rechnung' : 'Rechnungen'}. Rechnungen müssen aufbewahrt werden, darum lässt sich das Projekt nicht löschen.`); return false; }
    if (!confirm(`Projekt „${name}“ löschen?\n\nDas Projekt ist zugesagt. Gelöscht werden Räume, Angebot, Baufortschritt, Bestellungen, Abnahme und Dokumente.`)) return false;
    const v = await sheet('Wirklich löschen?', [], { text: 'Zum Bestätigen „löschen“ eintippen' });
    if (v?.text?.trim().toLowerCase() !== 'löschen') { if (v) toast('Nicht gelöscht.'); return false; }
    return true;
  }

  // ---------- Angebotsablauf (bis zur Zusage): drei Reiter Vor Ort · Büro · Angebote (Wunsch Felix, Version 86) ----------
  // Jeder Reiter ist eine eigene Seite und zeigt nur, was dorthin gehört.
  // Gleiche Daten wie das Projekt. Element-IDs wie in der Projektansicht, damit die Knöpfe gleich funktionieren.
  const REITER = [['vorort', 'Vor Ort'], ['buero', 'Büro'], ['angebote', 'Angebote']];
  const reiterWahl = new Map(); // je Projekt: { tab, st }. Ändert sich der Status, gilt wieder der passende Reiter.
  function reiterVon(w) {
    const st = norm(w.status), g = reiterWahl.get(w.id);
    if (g && g.st === st) return g.tab;
    return st === 'besichtigung' ? 'vorort' : st === 'entwurf' ? 'buero' : 'angebote';
  }
  const reiterSetzen = (w, tab) => reiterWahl.set(w.id, { tab, st: norm(w.status) });
  const eurRund = (x) => (+x || 0).toLocaleString('de-DE', { maximumFractionDigits: 0 }) + ' €';
  const eur2 = (x) => (+x || 0).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
  /** Letztes Schnellangebot des Kunden (z. B. am Telefon genannt). */
  const schnellVon = (k) => (Array.isArray(k?.schnell) && k.schnell.length ? k.schnell[k.schnell.length - 1] : null);
  const visOffen = new Set(); // Visualisieren aufgeklappt (je Projekt, solange die App offen ist)
  // Bereichsleiste vor Ort (v118): gewählter Bereich je Vorgang, solange die App offen ist ('' = Allgemein)
  const bereichWahl = new Map();
  const bereichVon = (w, list) => { const id = bereichWahl.get(w.id) || ''; return list.find((r) => r.id === id) || null; };
  /** Maße per Sprache oder Text: „Bad zwei vierzig mal eins achtzig, Höhe zwei fünfzig“ → [{ name, l, b, h }]. KI, ohne Schlüssel einfache Erkennung. */
  async function masseLesen(text, list) {
    const n = (x) => { const v = parseFloat(String(x ?? '').replace(',', '.')); return Number.isFinite(v) && v > 0 ? String(Math.round(v * 100) / 100).replace('.', ',') : ''; };
    if (state.settings.apiKey && typeof geminiText === 'function') {
      const p = `${vorgabe('promptMasse')}\nExisting areas: ${list.map(raumTitel).join(', ') || 'none'}\n\nText:\n${text}`;
      const j = JSON.parse(await geminiText([{ text: p }], true, { responseSchema: { type: 'OBJECT', properties: { bereiche: { type: 'ARRAY', items: { type: 'OBJECT', properties: { name: { type: 'STRING' }, laenge: { type: 'NUMBER' }, breite: { type: 'NUMBER' }, hoehe: { type: 'NUMBER' } }, required: ['name'] } } } } }));
      return (j.bereiche || []).map((x) => ({ name: String(x.name || '').trim(), l: n(x.laenge), b: n(x.breite), h: n(x.hoehe) })).filter((x) => x.name && (x.l || x.b || x.h));
    }
    // Ohne KI: „Bad 2,40 x 1,80 Höhe 2,50; Flur 4 mal 1,2“
    return String(text).split(/[;\n]+|\.\s+/).map((t) => {
      const m = t.match(/^\s*([^\d]+?)\s+(\d+(?:[.,]\d+)?)\s*(?:m\s*)?(?:x|×|mal)\s*(\d+(?:[.,]\d+)?)(?:.*?(?:höhe|hoch)\s*(\d+(?:[.,]\d+)?))?/i);
      return m ? { name: m[1].replace(/[,:]$/, '').trim(), l: n(m[2]), b: n(m[3]), h: n(m[4]) } : null;
    }).filter(Boolean);
  }
  async function masseEintragen(w, text) {
    let list = await raeume(w);
    let gefunden;
    try { gefunden = await masseLesen(text, list); } catch (e) { toast('Konnte die Maße nicht lesen: ' + (e.message || e), 5000); return false; }
    if (!gefunden.length) { toast('Keine Maße erkannt. Beispiel: „Bad 2,40 mal 1,80, Höhe 2,50“', 5000); return false; }
    const passt = (x) => list.find((r) => raumTitel(r).toLowerCase() === x.name.toLowerCase()) || list.find((r) => { const a = raumTitel(r).toLowerCase(), b = x.name.toLowerCase(); return a.includes(b) || b.includes(a); }) || null;
    const zeilen = gefunden.map((x) => ({ ...x, r: passt(x) }));
    const v = await sheet('Maße übernehmen?', [
      ...zeilen.map((x, i) => ({ label: `${x.r ? raumTitel(x.r) : x.name}: ${[x.l, x.b].filter(Boolean).join(' × ')} m${x.h ? `, Höhe ${x.h} m` : ''}`, sub: x.r ? 'in den vorhandenen Bereich' : 'neuer Bereich', icon: icon('ruler'), value: 'z' + i })),
      { label: 'Übernehmen', icon: icon('check'), value: 'ok' },
    ]);
    if (v !== 'ok') return false;
    const A = window.Angebot._intern;
    for (const x of zeilen) {
      let r = x.r;
      if (!r) { list = await raeume(w); const rt = roomTypeIdFromName(x.name); r = await raumAnlegen(w, rt, { room: titelFrei(list, x.name.charAt(0).toUpperCase() + x.name.slice(1)) }); }
      A.init(r);
      const q = r.aufmass.raeume[0]; q.teile ??= [{ l: '', b: '' }]; q.teile[0] ??= { l: '', b: '' };
      if (x.l) q.teile[0].l = x.l; if (x.b) q.teile[0].b = x.b; if (x.h) q.h = x.h;
      r.masse = { l: q.teile[0].l, b: q.teile[0].b, h: q.h, von: 'sprache' };
      await saveProject(r);
    }
    toast(`Maße für ${zeilen.length} ${zeilen.length === 1 ? 'Bereich' : 'Bereiche'} eingetragen`);
    return true;
  }
  const raumTitel = (r) => r.room || roomType(r.roomType).name;
  const mitPosVon = (list) => list.filter((r) => r.angebot?.positionen?.length);
  /** Nummer des Angebots, an dem gerade gearbeitet wird (ein Raum: dessen Nummer, mehrere: die des Gesamtangebots). */
  /** Nummer des Angebots, an dem gerade gearbeitet wird (1001-01-01A, seit v110 am Angebot im Vorgang). */
  const angNr = (w) => AngebotDaten.nr(AngebotDaten.aktivSync(w), w);
  const aktNr = (w, list) => { const m = mitPosVon(list); return angNr(w) || (m.length > 1 ? w.gesamtAngebot?.nr : m[0]?.angebot?.nr) || ''; };
  /** Texte dieses Angebots: eigene Fassung oder der Standard aus den Einstellungen (als Kopie, wird erst beim Ändern gespeichert). */
  // Auftragserteilung und Gruß mit Unterschrift sind seit Version 100 Bausteine am Schluss (b.fest, angebot.js texteFuer).
  const texteVon = (w) => window.Angebot._intern.texteFuer(w);
  /** Summe brutto über alle Räume (für die Anzeige). */
  function summeVon(list, w = null) {
    const A = window.Angebot._intern;
    let s = 0;
    for (const r of mitPosVon(list)) { try { s += A.summen(r.angebot.positionen, r.angebot.kalk).brutto || 0; } catch {} }
    if (w && window.Kalk) { try { return Kalk.gesamt(w, list).brutto; } catch {} } // mit Nachlass (P8)
    return s;
  }

  function angebotSeite(ctx) {
    const { w } = ctx, tab = reiterVon(w), st = norm(w.status);
    return `
      <div class="seg ab-reiter">${REITER.map(([id, n]) => `<button type="button" data-reiter="${id}" class="${tab === id ? 'on' : ''}">${n}</button>`).join('')}</div>
      ${st === 'abgesagt' && tab !== 'angebote' ? `<p class="notice" style="margin:0 0 10px">${icon('x')}<span><b>Abgesagt</b>${w.absage?.grund ? ` · ${esc(w.absage.grund)}` : ''}</span></p>` : ''}
      ${tab === 'vorort' ? vorOrtTab(ctx) : tab === 'buero' ? bueroTab(ctx) : angeboteTab(ctx)}
      <button id="dMappe" hidden></button><button id="dBau" hidden></button><button id="dAngebot" hidden></button>${tab === 'angebote' ? '' : '<button id="wDel" hidden></button>'}`;
  }
  /** Angebot am Computer (Wunsch Felix 14.11.: „99 % meiner Angebote mache ich am Computer, es soll einfach, schnell und übersichtlich sein“).
   *  Eine Seite in der Reihenfolge des Papiers wie in Handwerker-Programmen: Kopf → Anfangstext → Positionen (Titel = Bereiche,
   *  direkt in der Tabelle) → Schlusstext. Rechts daneben, was man damit tut: Ansehen, Senden, KI-Vorschlag, Aufschläge.
   *  Kein Schritt setzt etwas voraus: Kunde gewählt, erste Position eintippen, fertig. iPhone und iPad behalten Reiter und Schritte. */
  const pcWahl = new Map(); // je Projekt: 'angebot' | 'vorort'
  function angebotPc(ctx) {
    const { w, list, k } = ctx, st = norm(w.status), seite = pcWahl.get(w.id) || 'angebot';
    const zu = gesperrt(w) || st === 'angebot' || st === 'abgesagt';
    const nVo = (w.vorOrt?.scans?.length || 0) + (w.gespraech?.zus || w.gespraech?.text ? 1 : 0) + (ctx.nFotos || 0);
    const stand = st === 'abgesagt' ? ['ab', 'Abgesagt'] : zu ? ['raus', 'Versendet'] : ['entw', 'Entwurf'];
    const nr = zu ? sperrInfo(w).nr : aktNr(w, list);
    const kopf = `<div class="ape-top">
        <div class="ape-tt"><span class="ang-st ${stand[0]}">${stand[1]}</span><b>Angebot${nr ? ` Nr. ${esc(nr)}` : ''}</b>${w.titel ? `<span class="muted">· ${esc(w.titel)}</span>` : ''}</div>
        <div class="seg ape-seg">${[['angebot', 'Angebot'], ['vorort', `Vor-Ort-Aufnahme${nVo ? ` (${nVo})` : ''}`]].map(([id, n]) => `<button type="button" data-pcs="${id}" class="${seite === id ? 'on' : ''}">${n}</button>`).join('')}</div>
      </div>`;
    const versteckt = `<button id="dMappe" hidden></button><button id="dBau" hidden></button><button id="dAngebot" hidden></button>`;
    // Roter Faden am PC: Aufnahme ansehen → „Weiter zum Angebot“ (Rückmeldung Felix 15.11.)
    if (seite === 'vorort') return `${kopf}<div class="ape-weiter"><span>${nVo ? 'Das wurde vor Ort aufgenommen. Daraus entsteht das Angebot.' : 'Noch nichts vor Ort aufgenommen. Das Angebot geht auch ohne.'}</span>
        <button type="button" class="btn secondary small" data-pruefen>${icon('check')} Aufnahme prüfen${w.pruefung?.geprueft ? ' (geprüft)' : ''}</button>
        <button type="button" class="btn small" data-pcs="angebot">${zu ? 'Zum Angebot' : 'Weiter zum Angebot'} ${icon('chevron')}</button></div><div class="ape-vo">${vorOrtTab(ctx)}</div>${versteckt}<button id="wDel" hidden></button>`;
    if (zu) return `${kopf}<div class="ape ape-zu"><div class="ape-main">${angeboteTab(ctx)}</div></div>${versteckt}`;
    const A = window.Angebot._intern, texte = texteVon(w), anspr = A.ansprechpartner(), E = A.einstellungen();
    const KX = A.kontextFuer(w, list), passtV = (b) => A.passt(b, KX);
    const K = kopfVon(w, list), erst = K.erst, a = K.a, mitPos = mitPosVon(list), sq = schnellVon(k);
    const proz = (x) => String(Math.round((+x || 0) * 10000) / 100).replace('.', ',');
    const offen = window.VorOrt?.offenListe(w, list) || [];
    return `${kopf}
      <div class="ape">
        <div class="ape-main">
          <section class="card ape-kopf">
            <div class="ape-f ape-kunde"><label>Kunde</label>${k ? `<button type="button" class="ape-k" id="wKunde"><b>${esc(Kunden.name(k) || 'Ohne Namen')}</b><span>${esc(k.privat.trim() ? Kunden.einzeilig(k.privat) : 'Rechnungsanschrift fehlt noch')}</span></button>`
              : `<button type="button" class="ape-k leer" id="wKundeWahl"><b>${esc(w.customer || 'Kunde wählen')}</b><span>Kunde auswählen oder neu anlegen</span></button>`}</div>
            ${k ? `<div class="ape-f"><label for="wObjekt">Objekt (Baustelle)</label><select id="wObjekt">
              ${w.objektId && Kunden.objekt(k, w.objektId) ? '' : `<option value="" selected>${esc(w.address || 'Objekt wählen …')}</option>`}
              ${k.objekte.map((o) => `<option value="${o.id}" ${o.id === w.objektId ? 'selected' : ''}>${esc(Kunden.objektText(o) || 'Objekt ohne Anschrift')}</option>`).join('')}
              <option value="__neu">Andere Anschrift …</option></select></div>` : ''}
            <div class="ape-f ape-betr"><label for="wTitel">Betreff (Projektname)</label><input type="text" id="wTitel" value="${esc(w.titel || '')}" placeholder="z. B. Badsanierung, Türgriffe tauschen" autocomplete="off"></div>
            <div class="ape-f"><label for="bNr">Angebotsnummer</label><input type="text" id="bNr" value="${esc(K.nr)}" placeholder="kommt beim Speichern" autocomplete="off"${angNr(w) ? ' readonly title="Wird beim Anlegen vergeben: Kunde, Vorgang, Angebot"' : ''}></div>
            <div class="ape-f"><label for="bAnspr" title="Steht im Angebot als Ansprechpartner und unterschreibt">Verfasser</label><select id="bAnspr">${anspr.map((x) => `<option ${x === (A.einePerson(K.anspr) || anspr[0]) ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></div>
            <div class="ape-f"><label for="bAnrede">Anrede</label><input type="text" id="bAnrede" value="${esc(K.anrede)}" placeholder="${esc(erst ? A.anredeDefault(erst) : 'Sehr geehrte Damen und Herren,')}" autocomplete="off"></div>
            ${sq ? `<p class="ab-schnell ape-voll">${icon('phone')}<span>Am Telefon genannt: <b>ca. ${eurRund(sq.von)} – ${eurRund(sq.bis)}</b>${sq.text ? ` · ${esc(sq.text)}` : ''}</span></p>` : ''}
          </section>
          ${window.Bausteine.block({ wo: 'vor', titel: 'Anfangstext', leer: 'Kein Text vor den Positionen', liste: texte, passt: passtV })}
          ${kiSatzHtml(w)}
          <div class="ape-h"><h2>Positionen</h2><span class="muted">Titel = Bereich (Bad, Küche, Elektro …). Positionen eintippen oder aus der Preisliste wählen.</span></div>
          <div id="xtAng" class="xt-box"></div>
          ${list.length ? `<div class="xt-raeume"><span>Einzeln bearbeiten (Paket, Partnerangebot übernehmen):</span>${list.map((r) => `<button type="button" class="qchip" data-angraum="${r.id}">${esc(raumTitel(r))}</button>`).join('')}</div>` : ''}
          ${window.Bausteine.block({ wo: 'nach', titel: 'Schlusstext', leer: 'Kein Text nach den Positionen', liste: texte, passt: passtV })}
          ${planHtml(w, list, texte)}
          <p class="hint">Am Schluss stehen „${esc(vorgabeText('textGruss'))}“ mit ${esc(A.einePerson(K.anspr) || anspr[0] || 'Name')}, Unterschrift und Stempel, danach die Auftragserteilung für den Kunden.</p>
        </div>
        <aside class="ape-seite">
          <div class="ape-tabs">${[['akt', 'Angebot'], ['bild', 'Bilder'], ['pl', 'Preislisten']].map(([id, n]) => `<button type="button" data-apt="${id}">${n}</button>`).join('')}</div>
          <div class="ape-pane" data-apc="bild" hidden></div>
          <div class="ape-pane" data-apc="pl" hidden></div>
          <div class="ape-pane" data-apc="akt">
          <div class="card ape-akt">
            <label class="ape-allg"><input type="checkbox" data-allg ${window.AngebotDaten.aktivSync(w)?.allgemeinVerteilt ?? vorgabe('allgemeinVerteilen') === 'ja' ? 'checked' : ''} ${gesperrt(w) ? 'disabled' : ''}> Allgemeines auf die Positionen verteilen</label>
            <label class="ape-dar">Preise im PDF<select data-dar ${gesperrt(w) ? 'disabled' : ''}>${window.Angebot._intern.darstOptionen(window.Angebot._intern.darstAngebot(w))}</select></label>
            <label class="ape-dar">Kalkulation<select data-bind ${gesperrt(w) ? 'disabled' : ''}>${window.Angebot._intern.bindungOptionen(window.Angebot._intern.bindungVon(w))}</select></label>
            <button class="btn block" id="wSpeichern" ${mitPos.length ? '' : 'disabled'}>${icon('eye')} Ansehen (PDF)</button>
            <button class="btn block" id="wSenden" ${mitPos.length ? '' : 'disabled'}>${icon('mail')} Senden</button>
            <button class="btn secondary block" id="wAlsVersendet" ${mitPos.length ? '' : 'disabled'}>${icon('check')} Als versendet markieren</button>
            <p class="hint">${mitPos.length ? '„Ansehen“ speichert das PDF beim Projekt. Nach dem Senden ist das Angebot fest, Ändern geht dann über eine Kopie mit neuer Nummer.' : 'Sobald die erste Position steht, kannst du ansehen und senden.'}</p>
          </div>
          ${offen.length ? `<div class="card wf-offen"><b>Noch offen (${offen.length})</b><ul class="wf-o">${offen.map((o) => `<li>${esc(o.text)}</li>`).join('')}</ul></div>` : ''}
          ${(w.subAnfragen || []).length ? `<div class="card ape-subs"><b>Bei Subunternehmern angefragt</b><ul class="wf-o">${w.subAnfragen.map((q) => { const p = window.Partner?.byId(q.partnerId); const ueber = q.frist && q.frist < new Date().toISOString().slice(0, 10); return `<li>${esc(p ? Partner.titel(p) : 'Partner')} · ${q.art === 'angebot' ? `Angebot bis ${esc(new Date(q.frist + 'T12:00').toLocaleDateString('de-DE'))}${ueber ? ' <b class="warn">überfällig</b>' : ''}` : 'nur Info'}</li>`; }).join('')}</ul>
            <p class="hint" style="margin:6px 0 0">Preise dieser Gewerke sind vorläufig, bis das Angebot da ist. Übernehmen über „Partnerangebot übernehmen“ im Bereich.</p></div>` : ''}
          <details class="more card ape-ki" ${list.length ? '' : 'open'}><summary>${icon('sparkle')}<span>Positionen vorschlagen lassen<small>Die KI schlägt aus Notizen, Gespräch und Fotos Positionen vor</small></span>${icon('chevron', 'more-chev')}</summary>
            ${window.VorOrt?.bueroKarte(w, list) || ''}</details>
          ${window.Kalk?.karte(w, list, { offen: true, gesperrt: gesperrt(w) }) || ''}
          ${skontoKarte(w)}
          ${zahlplanKarte(w)}
          ${dokListe(w)}
          <div class="ape-links">
            <button class="link-add" id="wAngUpload">${icon('upload')} Fertiges PDF hochladen (z. B. aus Excel)</button>
            <button class="link-add" id="stAlle">${icon('sliders')} Status von Hand ändern</button>
            <button class="link-danger" id="wDel">${icon('trash')} Angebot löschen</button>
          </div>
          ${w.angebotKopieVon ? `<p class="hint">Kopie von Angebot Nr. ${esc(w.angebotKopieVon)}</p>` : ''}
          </div>
        </aside>
      </div>${versteckt}`;
  }
  const punkt = (attr, ico, farbe, titel, sub) => `<button type="button" class="doc" ${attr}><span class="d-ico ${farbe}">${icon(ico)}</span><span class="d-t"><b>${titel}</b><span>${sub}</span></span>${icon('chevron', 'pc-chev')}</button>`;

  /** Kunde, Rechnungsanschrift, Objekt und Projektname. Steht oben in „Vor Ort“ und im Büro in Schritt 1. */
  function kundeKarte(w, k) {
    const sq = schnellVon(k);
    return `
      <div class="card kunde">
        ${k ? `<button class="kline" id="wKunde"><span class="av sm">${esc(Kunden.initialen(k))}</span><span class="kl-t"><b>${esc(Kunden.name(k) || 'Ohne Namen')}</b><small>${esc([k.telefon, k.email].filter(Boolean).join(' · ') || 'Kundenkarte öffnen')}</small></span>${icon('chevron', 'pc-chev')}</button>
        <button class="ic-field ab-adr" id="wRechAdr">${icon('file')}<span><small>Rechnungsanschrift</small>${k.privat.trim() ? esc(Kunden.einzeilig(k.privat)) : '<span class="warn">fehlt noch, tippen zum Eintragen</span>'}</span></button>
        <label class="ic-field">${icon('map')}<span class="ab-l">Objekt</span><select id="wObjekt" aria-label="Objektanschrift">
          ${w.objektId && Kunden.objekt(k, w.objektId) ? '' : `<option value="" selected>${esc(w.address || 'Objekt wählen …')}</option>`}
          ${k.objekte.map((o) => `<option value="${o.id}" ${o.id === w.objektId ? 'selected' : ''}>${esc(Kunden.objektText(o) || 'Objekt ohne Anschrift')}</option>`).join('')}
          <option value="__neu">Andere Anschrift …</option></select></label>
        <label class="ic-field">${icon('edit')}<input type="text" id="wTitel" value="${esc(w.titel || '')}" placeholder="Projektname (= Betreff im Angebot), z. B. Badumbau" autocomplete="off" aria-label="Projektname"></label>
        ${sq ? `<p class="ab-schnell">${icon('phone')}<span>Am Telefon genannt: <b>ca. ${eurRund(sq.von)} – ${eurRund(sq.bis)}</b> · ${esc(new Date(sq.t).toLocaleDateString('de-DE'))}${sq.text ? ` · ${esc(sq.text)}` : ''}</span></p>` : ''}`
        : `<button class="kline" id="wKundeWahl">${icon('user')}<span class="kl-t"><b>${esc(w.customer || 'Kunde zuordnen')}</b><small>Kunde auswählen oder neu anlegen</small></span>${icon('chevron', 'pc-chev')}</button>`}
      </div>`;
  }

  /** Reiter 1: alles, was beim Kunden aufgenommen wird. Jeder Punkt für sich. */
  function vorOrtTab({ w, list, k, nFotos, anyResult, withPhotos, nBilder, stand }) {
    const scans = w.vorOrt?.scans || [], lidar = !!window.Geraet?.kann('lidar');
    const zahl = (x) => (+x || 0).toLocaleString('de-DE', { maximumFractionDigits: 2 });
    return `
      ${kundeKarte(w, k)}
      ${window.Besuch?.leiste(w) || ''}
      ${k && !gesperrt(w) ? `<div class="sec-h"><h2>Bereiche</h2>${list.length ? `<span class="count">${list.length}</span>` : ''}</div>
      <div class="chips be-bereiche">${[{ id: '', t: 'Allgemein' }, ...list.map((r) => ({ id: r.id, t: raumTitel(r) }))].map((x) => `<button type="button" class="qchip ${(bereichVon(w, list)?.id || '') === x.id ? 'on' : ''}" data-bereich="${x.id}">${esc(x.t)}</button>`).join('')}<button type="button" class="qchip" data-bereichneu>${icon('plus')} Bereich</button></div>
      <p class="hint" style="margin:6px 0 0">${bereichVon(w, list) ? `Fotos landen jetzt bei „${esc(raumTitel(bereichVon(w, list)))}“.` : 'Bereich antippen, dann landen die Fotos dort. Ein Bereich kann ein Raum oder ein Thema sein (z. B. Reinigung).'}</p>
      <details class="more card be-masse"><summary>${icon('ruler')}<span>Maße sagen<small>z. B. „Bad 2,40 mal 1,80, Höhe 2,50“, mit dem Mikrofon der Tastatur</small></span>${icon('chevron', 'more-chev')}</summary>
        <textarea id="beMasse" rows="2" data-frei placeholder="Bad 2,40 mal 1,80, Höhe 2,50. Flur 4 mal 1,20."></textarea>
        <button type="button" class="btn small" id="beMasseGo">${icon('check')} Eintragen</button></details>` : ''}
      ${norm(w.status) === 'besichtigung' ? `<button type="button" class="link-add ab-ohne" data-reiter="buero">${icon('edit')} Nicht vor Ort gewesen? Angebot gleich im Büro anlegen</button>` : ''}

      <div class="sec-h"><h2>Gespräch aufnehmen</h2></div>
      ${window.Gespraech?.karte(w, list, { einzeln: true }) || ''}

      <div class="sec-h"><h2>Fotos</h2>${nFotos ? `<span class="count">${nFotos}</span>` : ''}</div>
      <div class="docs">
        ${punkt('id="wFotos"', 'camera', 'brass', 'Fotos machen', 'Mehrere hintereinander, sie liegen danach beim Projekt')}
        ${punkt('id="wMediathek"', 'image', 'brass', 'Aus der Mediathek', 'Fotos, die schon auf dem Gerät sind')}
        ${nFotos ? punkt('data-bilder', 'image', 'grey', 'Fotos ansehen', `${nFotos} ${nFotos === 1 ? 'Bild' : 'Bilder'} in diesem Projekt`) : ''}
      </div>

      <div class="sec-h"><h2>Pläne</h2>${w.vorOrt?.plaene ? `<span class="count">${w.vorOrt.plaene}</span>` : ''}</div>
      <div class="docs">${punkt('id="vPlan"', 'file', 'brass', 'Plan scannen', w.vorOrt?.plaene ? `${w.vorOrt.plaene} gescannt, liegen bei den Fotos im Ordner „${esc(String(vorgabe('ordnerPlaene') || 'Pläne'))}“` : 'Grundriss oder Zeichnung abfotografieren')}</div>

      ${lidar || scans.length ? `<div class="sec-h"><h2>Raum scannen</h2>${scans.length ? `<span class="count">${scans.length}</span>` : ''}</div>
      <div class="docs">${lidar ? punkt('id="vScan"', 'ruler', 'brass', 'Raum scannen', 'Das iPhone misst Länge, Breite und Höhe') : ''}</div>
      ${scans.length ? `<div class="card vo-scans" style="margin-top:8px">${scans.map((x) => `<div class="vo-scan"><button type="button" class="vo-scan-o" data-scanauf="${x.id}"><canvas class="vo-scan-c" data-scanbild="${x.id}"></canvas><span><b>${esc(x.name)}</b> ${zahl(x.laenge)} × ${zahl(x.breite)} m${x.hoehe > 0 ? `, ${zahl(x.hoehe)} m hoch` : ''}${x.flaeche > 0 ? ` · ${zahl(x.flaeche)} m²` : ''}<small>${x.ganz ? `Ganze Wohnung, ${(x.raeume || []).length} Räume · ` : ''}${x.abgelegt ? 'Grundriss und 3D beim Objekt abgelegt' : 'Grundriss, 3D-Modell'}</small></span></button><button type="button" class="icon-btn" data-scandel="${x.id}" aria-label="Scan löschen">${icon('x')}</button></div>`).join('')}
        <p class="hint" style="margin:4px 0 0">Im Büro kannst du einen gescannten Raum mit seinen Maßen direkt ins Angebot nehmen.</p></div>` : ''}` : ''}

      ${gesperrt(w) ? '' : window.VorOrt?.karte(w, list) || ''}
      ${k ? `<button id="wBilder" hidden></button>` : ''}
      ${window.Besuch?.verkaufHtml(w) || ''}
      ${window.Pruefen && !window.Tabelle?.istBuero() && (w.gespraech?.transcript || list.length) ? `<div class="docs" style="margin-top:12px">${punkt('data-pruefen', 'check', w.pruefung?.geprueft ? 'navy' : 'grey', 'Aufnahme prüfen', w.pruefung?.geprueft ? 'Geprüft. Punkte, Maße und Fotos je Bereich, Offenes, An Sub schicken' : 'Punkte je Bereich übernehmen oder verwerfen, Maße, Offenes, An Sub schicken')}</div>` : ''}
      ${gesperrt(w) || zugesagt(w.status) ? '' : window.Besuch?.abschlussHtml(w) || ''}

      <div class="sec-h" style="margin-top:26px"><h2>Zusatz</h2></div>
      <details class="more card vis-zusatz" id="wVis" ${visOffen.has(w.id) ? 'open' : ''}><summary>${icon('sparkle')}<span>Visualisieren<small>${anyResult ? `${list.filter(hasAnyResult).length} von ${list.length} Räumen fertig` : 'So könnte es aussehen. Hat mit dem Angebot nichts zu tun.'}</small></span>${icon('chevron', 'more-chev')}</summary>
      <div class="rlist" style="margin-top:10px">${list.map((r, i) => `
        <div class="rcard" data-room="${r.id}" role="button" tabindex="0">
          ${r.thumb ? `<img src="${r.thumb}" alt="">` : `<span class="rc-ph">${roomIcon(r.roomType)}</span>`}
          <span class="rc-t"><b>${esc(raumTitel(r))}</b><span class="rc-s">${stand(r)}</span></span>
          ${list.length > 1 ? griffHtml() : ''}
          ${icon('chevron', 'pc-chev')}
        </div>`).join('')}
        ${list.length ? `<button class="add-room" id="wAdd">${icon('plus')} Raum hinzufügen</button>` : ''}
      </div>
      ${list.length ? '' : `
        <p class="hint">Welchen Raum willst du visualisieren?</p>
        <div class="rtgrid">${ROOM_TYPES.map((r) => `<button class="rt" data-rt="${r.id}">${roomIcon(r.id)}<span>${esc(r.name)}</span></button>`).join('')}</div>`}
      ${list.length > 1 && withPhotos.length ? `
        <button class="btn secondary block" id="wRun" ${running ? 'disabled' : ''}>${icon('sparkle')} ${running === w.id ? 'KI arbeitet …' : 'Alle Räume visualisieren'}</button>
        <p class="hint center" id="wRunInfo">${running === w.id ? '' : `${nBilder} Bilder in ${withPhotos.length} Räumen`}</p>` : ''}
      ${anyResult ? `<button class="btn block" id="wZeigen" style="margin-top:12px">${icon('book')} Bilder dem Kunden zeigen</button>` : ''}
      ${list.length ? `<div class="docs" style="margin-top:12px">${[...new Set(list.map((r) => r.roomType))].map((rt) => `<button class="doc" data-board="${rt}"><span class="d-ico ${eigenes(w, rt) ? 'brass' : 'grey'}">${icon('palette')}</span>
          <span class="d-t"><b>Moodboard ${esc(roomType(rt).name)}</b><span>${eigenes(w, rt) ? 'Für diesen Kunden angepasst' : 'Standard, tippen zum Anpassen'}</span></span>${icon('chevron', 'pc-chev')}</button>`).join('')}</div>` : ''}
      </details>
      <div id="wTermine"></div>`;
  }

  /** Reiter 2: das Angebot anlegen, Schritt für Schritt in der Reihenfolge, in der es später auf dem Papier steht (Wunsch Felix, Version 95).
   *  1 Davor (Anschriften, Nummer, Betreff, Anrede, Anfangstexte) · 2 Maße (was wird angeboten, wie groß) · 3 Positionen · 4 Danach (Schlusstexte) · 5 Ansicht.
   *  Geht auch ganz ohne Vor-Ort-Termin: Kein Schritt setzt Aufnahme, Plan oder Scan voraus. */
  const SCHRITTE = [['davor', 'Davor'], ['masse', 'Maße'], ['pos', 'Positionen'], ['danach', 'Danach'], ['ansicht', 'Ansicht']];
  const schrittWahl = new Map(); // je Projekt, solange die App offen ist
  const schrittVon = (w) => schrittWahl.get(w.id) || 'davor';
  /** Kopf des Angebots (Nummer, Ansprechpartner, Betreff, Anrede). Liegt in den Räumen; solange es noch keinen Raum gibt, in w.angebotKopf. */
  function kopfVon(w, list) {
    const mitPos = mitPosVon(list), erst = mitPos[0] || list.find((r) => r.angebot), a = erst?.angebot || {}, K = w.angebotKopf || {};
    return { nr: aktNr(w, list) || K.nr || '', anspr: a.anspr || K.anspr || '', titel: (mitPos.length > 1 ? w.gesamtAngebot?.titel : a.titel) || K.titel || '', anrede: a.anrede || K.anrede || '', erst, a };
  }
  /** Was in Schritt 1 eingetragen wurde, bevor es Räume gab, in die Räume übernehmen. */
  async function kopfAnwenden(w, list) {
    const K = w.angebotKopf; if (!K) return;
    const alle = list.filter((r) => r.angebot), mehrere = mitPosVon(list).length > 1;
    for (const r of alle) {
      const a = r.angebot; let neu = false;
      if (K.anrede && !a.anrede) { a.anrede = K.anrede; neu = true; }
      if (K.anspr && !a.anspr) { a.anspr = K.anspr; neu = true; }
      if (!mehrere && K.nr && !a.nr) { a.nr = K.nr; neu = true; }
      if (!mehrere && K.titel && !a.titel) { a.titel = K.titel; neu = true; }
      if (neu) await saveProject(r);
    }
    if (mehrere && ((K.nr && !w.gesamtAngebot?.nr) || (K.titel && !w.gesamtAngebot?.titel))) {
      w.gesamtAngebot = { ...(w.gesamtAngebot || {}), nr: w.gesamtAngebot?.nr || K.nr || '', titel: w.gesamtAngebot?.titel || K.titel || '' };
      if (!w.isNew) await save(w);
    }
  }
  /** Maße eines Raums für die Anzeige. */
  const massVon = (r) => { const q = r.aufmass?.raeume?.[0]; return { l: q?.teile?.[0]?.l || '', b: q?.teile?.[0]?.b || '', h: q?.h || '' }; };
  const ohneMasse = (r) => !!r.nurAngebot && r.roomType === 'sonstiges'; // Kleinigkeit: einzelne Arbeiten ohne Raum
  const flaecheText = (r) => { const m = massVon(r), n = (x) => parseFloat(String(x).replace(',', '.')) || 0; return n(m.l) && n(m.b) ? `${(n(m.l) * n(m.b)).toLocaleString('de-DE', { maximumFractionDigits: 2 })} m² Boden` : ''; };

  function bueroTab({ w, list, k, summe }) {
    if (gesperrt(w)) return `<div class="card ab-sperre"><p>${icon('check')}<span><b>Angebot${sperrInfo(w).nr ? ` Nr. ${esc(sperrInfo(w).nr)}` : ''} ist verschickt</b> und bleibt so, wie es der Kunde bekommen hat.</span></p>
        <button class="btn block" id="wKopie">${icon('edit')} Angebot ändern (Kopie mit neuer Nummer)</button>
        <button class="btn secondary block" data-reiter="angebote" style="margin-top:8px">Zu den Angeboten</button></div>`;
    const A = window.Angebot._intern, mitPos = mitPosVon(list), texte = texteVon(w), anspr = A.ansprechpartner(), E = A.einstellungen();
    const KX = A.kontextFuer(w, list), passtV = (b) => A.passt(b, KX);
    const K = kopfVon(w, list), erst = K.erst, a = K.a, mehrere = mitPos.length > 1;
    const s = schrittVon(w), i = SCHRITTE.findIndex((x) => x[0] === s);
    const ok = { davor: !!(k && k.privat.trim()), masse: list.length > 0, pos: mitPos.length > 0, danach: mitPos.length > 0, ansicht: !!w.angebotPdf };
    const proz = (x) => String(Math.round((+x || 0) * 10000) / 100).replace('.', ',');
    const nPos = mitPos.reduce((n, r) => n + r.angebot.positionen.length, 0);
    const offen = window.VorOrt?.offenListe(w, list) || [];
    const seite = {
      davor: () => `
        <div class="sec-h"><h2>Für wen und wo?</h2></div>
        ${kundeKarte(w, k)}
        <div class="sec-h"><h2>So steht es oben im Angebot</h2></div>
        <div class="card kform">
          <div class="row"><div><label style="margin-top:0">Angebotsnummer</label><input type="text" id="bNr" value="${esc(K.nr)}" placeholder="kommt beim Speichern" autocomplete="off"${angNr(w) ? ' readonly title="Wird beim Anlegen vergeben: Kunde, Vorgang, Angebot"' : ''}></div>
            <div><label style="margin-top:0">Verfasser</label><select id="bAnspr">${anspr.map((x) => `<option ${x === (A.einePerson(K.anspr) || anspr[0]) ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></div></div>
          ${k ? '<p class="hint" style="margin:8px 0 0">Betreff ist der Projektname (oben beim Kunden).</p>' : `<label>Projektname (= Betreff)</label><input type="text" id="wTitel" value="${esc(w.titel || '')}" placeholder="z. B. Badumbau" autocomplete="off">`}
          <label>Anrede</label><input type="text" id="bAnrede" value="${esc(K.anrede)}" placeholder="${esc(erst ? A.anredeDefault(erst) : 'Sehr geehrte Damen und Herren,')}" autocomplete="off">
        </div>
        ${window.Bausteine.block({ wo: 'vor', titel: 'Anfangstexte', leer: 'Kein Text vor den Positionen', liste: texte, passt: passtV })}
        ${kiSatzHtml(w)}`,
      masse: () => `
        <div class="sec-h"><h2>Was wird angeboten?</h2>${list.length ? `<span class="count">${list.length}</span>` : ''}</div>
        <div class="docs" id="wWas">${list.map((r) => { const m = massVon(r); return `<div class="wl" data-wl="${r.id}"><div class="card bm">
            <div class="bm-k"><span class="d-ico ${r.angebot?.positionen?.length ? 'navy' : 'grey'}">${roomIcon(r.roomType)}</span><span class="bm-t"><b>${esc(raumTitel(r))}</b><small data-bminfo="${r.id}">${esc(ohneMasse(r) ? 'Ohne Maße' : [r.scanId ? 'Maße aus dem Raumscan' : '', flaecheText(r)].filter(Boolean).join(' · '))}</small></span></div>
            ${ohneMasse(r) ? '' : `<div class="row bm-m">${[['l', 'Länge m', 'z. B. 3'], ['b', 'Breite m', 'z. B. 2'], ['h', 'Höhe m', '2,50']].map(([f, l, ph]) => `<div><label>${l}</label><input type="text" inputmode="decimal" data-bm="${f}" data-bmr="${r.id}" value="${esc(m[f])}" placeholder="${ph}" autocomplete="off"></div>`).join('')}</div>`}
          </div><button type="button" class="wl-del" data-wldel="${r.id}">${icon('trash')}<span>Löschen</span></button></div>`; }).join('')}
          <button type="button" class="doc" id="wNeuAng"><span class="d-ico grey">${icon('plus')}</span><span class="d-t"><b>Neu</b><span>Kleinigkeit, einzelner Raum, ganze Wohnung oder ganzes Haus</span></span>${icon('chevron', 'pc-chev')}</button>
        </div>
        <p class="hint">${list.length ? 'Keine Maße zur Hand? Felder leer lassen und weiter, die Mengen kannst du bei den Positionen auch direkt eintragen. Falsch angelegt? Zeile nach links wischen, dann „Löschen“.' : 'Lege an, worum es geht. Maße aus einem Raumscan werden übernommen, sonst trägst du sie hier ein oder lässt sie weg.'}</p>`,
      pos: () => `
        ${list.length && window.Tabelle?.istBuero() ? `<div class="sec-h"><h2>Alle Positionen</h2><span class="count">${nPos || ''}</span></div><div id="xtAng" class="xt-box"></div>
          <div class="xt-raeume"><span>Bereich einzeln öffnen (Paket, Partnerangebot übernehmen, Vorschläge):</span>${list.map((r) => `<button type="button" class="qchip" data-angraum="${r.id}">${esc(raumTitel(r))}</button>`).join('')}</div>` : ''}
        ${list.length && !window.Tabelle?.istBuero() ? `<div class="sec-h"><h2>Positionen je Bereich</h2></div>
        <div class="docs">${list.map((r) => `<button type="button" class="doc" data-angraum="${r.id}"><span class="d-ico ${r.angebot?.positionen?.length ? 'navy' : 'grey'}">${roomIcon(r.roomType)}</span>
          <span class="d-t"><b>${esc(raumTitel(r))}</b><span>${r.angebot?.positionen?.length ? `${r.angebot.positionen.length} ${r.angebot.positionen.length === 1 ? 'Position' : 'Positionen'}` : 'Noch keine Positionen, tippen zum Eintragen'}</span></span>${icon('chevron', 'pc-chev')}</button>`).join('')}</div>
        ${mitPos.length ? `<div class="card" style="margin-top:12px">${mitPos.map((r) => `<div class="tot"><span>${esc(raumTitel(r))}</span><span>${r.angebot.positionen.length} Pos.</span></div>`).join('')}<div class="tot big"><span>Gesamt brutto</span><b>${eur2(summe)}</b></div></div>` : ''}` : ''}
        ${list.length ? `<div class="sec-h"><h2>Vorschlag der KI</h2></div>
        ${window.VorOrt?.bueroKarte(w, list) || ''}
        ${window.Kalk?.karte(w, list, { gesperrt: gesperrt(w) }) || ''}` : `<div class="card"><p class="hint" style="margin-top:0">Noch nichts angelegt. In Schritt 2 trägst du ein, was angeboten wird.</p><button class="btn block" data-schritt="masse">Zu Schritt 2</button></div>`}`,
      danach: () => `
        <div class="sec-h"><h2>Was steht nach den Positionen?</h2></div>
        ${window.Bausteine.block({ wo: 'nach', titel: 'Schlusstexte', leer: 'Kein Text nach den Positionen', liste: texte, offen: true, passt: passtV })}
        ${planHtml(w, list, texte)}
        <p class="hint">Am Schluss stehen immer „${esc(vorgabeText('textGruss'))}“ mit ${esc(A.einePerson(K.anspr) || anspr[0] || 'Name')}, Unterschrift und Stempel und ganz zuletzt die Auftragserteilung für den Kunden. Abwählen oder Text ändern geht hier.</p>
        ${skontoKarte(w)}
        ${zahlplanKarte(w)}`,
      ansicht: () => `
        <div class="sec-h"><h2>Alles beisammen?</h2></div>
        <div class="card bs-ueb">
          ${[['davor', 'Kunde', k ? Kunden.name(k) || w.customer : 'Noch kein Kunde zugeordnet', !!k],
            ['davor', 'Rechnungsanschrift', k?.privat.trim() ? Kunden.einzeilig(k.privat) : 'fehlt noch', !!k?.privat.trim()],
            ['davor', 'Objekt', w.address || 'fehlt noch', !!w.address],
            ['davor', 'Betreff (Projektname)', w.titel || 'fehlt noch, wird sonst vorgeschlagen', !!w.titel],
            ['davor', 'Verfasser', A.einePerson(K.anspr) || anspr[0] || '', true],
            ['masse', 'Angeboten wird', list.length ? list.map(raumTitel).join(', ') : 'noch nichts angelegt', list.length > 0],
            ['pos', 'Positionen', nPos ? `${nPos} ${nPos === 1 ? 'Position' : 'Positionen'} · ${eur2(summe)} brutto` : 'noch keine', nPos > 0],
            ['danach', 'Schlusstexte', window.Bausteine.teil(texte, 'nach').filter((b) => !b.aus).map((b) => b.titel || 'Text').join(', ') || 'keine', true],
          ].map(([zu, l, v, gut]) => `<button type="button" class="bs-uz ${gut ? '' : 'fehlt'}" data-schritt="${zu}"><small>${l}</small><span>${esc(v)}</span>${icon('chevron', 'pc-chev')}</button>`).join('')}
        </div>
        ${offen.length ? `<div class="card wf-offen"><b>Noch offen (${offen.length})</b><ul class="wf-o">${offen.map((o) => `<li>${esc(o.text)}</li>`).join('')}</ul></div>` : ''}
        <button class="btn big block" id="wSpeichern" style="margin-top:16px" ${mitPos.length ? '' : 'disabled'}>${icon('eye')} Angebot ansehen</button>
        <p class="hint center">${mitPos.length ? 'Das Angebot wird als PDF gespeichert und liegt danach im Reiter „Angebote“. Dort wird es verschickt.' : 'Zuerst in Schritt 3 die Positionen eintragen.'}</p>
        ${w.angebotKopieVon ? `<p class="hint center">Kopie von Angebot Nr. ${esc(w.angebotKopieVon)}</p>` : ''}`,
    };
    return `
      <div class="ab-schritte">${SCHRITTE.map(([id, n], j) => `<button type="button" data-schritt="${id}" class="${id === s ? 'on' : ''} ${ok[id] ? 'ok' : ''}"><i>${j + 1}</i><span>${n}</span></button>`).join('')}</div>
      ${seite[s]()}
      <div class="ab-nav">${i > 0 ? `<button type="button" class="btn secondary" data-schritt="${SCHRITTE[i - 1][0]}">Zurück</button>` : '<span></span>'}
        ${i < SCHRITTE.length - 1 ? `<button type="button" class="btn" data-schritt="${SCHRITTE[i + 1][0]}">Weiter: ${SCHRITTE[i + 1][1]}</button>` : ''}</div>`;
  }

  /** Reiter 3: alle Fassungen des Angebots mit Stand, Senden, Nachfassen und die Rückmeldung des Kunden. */
  function angeboteTab({ w, list, summe, anyResult }) {
    const st = norm(w.status), mitPos = mitPosVon(list), zu = gesperrt(w), tage = seitTagen(w.versendetAm);
    const nr = zu ? sperrInfo(w).nr : aktNr(w, list);
    const gibt = zu || mitPos.length || w.angebotPdf;
    const stand = st === 'abgesagt' ? ['ab', 'Abgesagt'] : st === 'angebot' ? ['raus', 'Versendet'] : ['entw', 'Entwurf'];
    const archiv = (w.angebotArchiv || []).slice().reverse();
    return `
      ${gibt ? `<div class="card ang-v ${stand[0]}">
        <div class="ang-k"><span class="ang-st">${stand[1]}</span><b>Angebot${nr ? ` Nr. ${esc(nr)}` : ''}</b></div>
        <p class="ang-i">${[summe ? `${eur2(summe)} brutto` : '', st === 'angebot' && w.versendetAm ? `verschickt am ${esc(datumText(w.versendetAm))}` : '', st === 'abgesagt' && w.absage?.t ? `abgesagt am ${esc(new Date(w.absage.t).toLocaleDateString('de-DE'))}` : '', w.angebotKopieVon ? `ersetzt Nr. ${esc(w.angebotKopieVon)}` : '', w.vorlageVon?.nr ? `kopiert aus Vorgang ${esc(w.vorlageVon.nr)}` : ''].filter(Boolean).join(' · ') || 'Noch nicht gespeichert'}</p>
        ${st === 'abgesagt' && w.absage?.grund ? `<p class="ang-grund">${icon('x')}<span>Grund: <b>${esc(w.absage.grund)}</b></span></p>` : ''}
        ${st === 'abgesagt' ? absageInfoHtml(w) : ''}
        ${st === 'angebot' && w.versendetAm ? nachfassBlock(w) + nachfassFeld(w) : ''}
        ${st === 'angebot' || st === 'abgesagt' ? `
          ${w.angebotPdf ? `<div class="stk-2"><button class="btn secondary" id="wAngAnsehen">${icon('eye')} Ansehen</button><button class="btn secondary" id="wNochmal">${icon('mail')} Nochmal senden</button></div>` : ''}
          ${st === 'angebot' ? `<div class="stk-2" style="margin-top:10px"><button class="btn" data-st="geplant" style="--c:#2f8a57">${icon('check')} Zugesagt</button><button class="btn" data-st="abgesagt" style="--c:#c0392b">${icon('x')} Abgesagt</button></div>
          <button class="btn secondary block" data-zmuendlich style="margin-top:8px">${icon('phone')} Zusage mündlich</button>
          <p class="hint center" style="margin:4px 0 0">Mündlich: Das Projekt steht dann auf „Unterschrift ausstehend“, bis die unterschriebene Auftragserteilung da ist.</p>` : ''}
          ${st === 'angebot' && !window.Tabelle?.istBuero() ? `<button class="btn block" id="wUnterschrift" style="margin-top:8px">${icon('edit')} Vom Kunden unterschreiben lassen</button>` : ''}
          <button class="btn secondary block" id="wAnpassen" style="margin-top:8px">${icon('edit')} Angebot ändern</button>
          <p class="hint center" style="margin-bottom:0">„Angebot ändern“ legt eine Kopie mit neuer Nummer und neuem Datum an. Dieses Angebot bleibt unverändert.</p>
          ${st === 'abgesagt' ? `<button class="btn secondary block" data-vorlage style="margin-top:10px">${icon('file')} Als Vorlage kopieren</button>
          <p class="hint center" style="margin-bottom:0">Neuer Vorgang beim selben Kunden und Objekt mit neuer Nummer: Bereiche und Positionen dieses Angebots als neuer Entwurf. Dieser Vorgang bleibt abgesagt im Archiv.</p>` : ''}`
        : `
          <label class="ape-allg" style="margin-top:0"><input type="checkbox" data-allg ${window.AngebotDaten.aktivSync(w)?.allgemeinVerteilt ?? vorgabe('allgemeinVerteilen') === 'ja' ? 'checked' : ''}> Allgemeines auf die Positionen verteilen</label>
          <label>Preise im Angebot</label><select data-dar>${window.Angebot._intern.darstOptionen(window.Angebot._intern.darstAngebot(w))}</select>
          <label>Kalkulation</label><select data-bind>${window.Angebot._intern.bindungOptionen(window.Angebot._intern.bindungVon(w))}</select>
          <button class="btn secondary block" id="wSpeichern" style="margin-top:12px" ${mitPos.length ? '' : 'disabled'}>${icon('download')} Speichern und ansehen</button>
          <button class="btn big block" id="wSenden" style="margin-top:8px" ${mitPos.length ? '' : 'disabled'}>${icon('mail')} ${anyResult ? 'Senden mit Mappe' : 'Angebot senden'}</button>
          <button class="btn secondary block" id="wAlsVersendet" style="margin-top:8px" ${mitPos.length ? '' : 'disabled'}>${icon('check')} Als versendet markieren</button>
          <p class="hint center" style="margin-bottom:0">${mitPos.length ? '„Als versendet markieren“, wenn der Kunde das Angebot anders bekommen hat, z. B. ausgedruckt. Danach ist es gesperrt (Ändern über eine Kopie mit neuer Nummer), und das Nachfassen läuft.' : 'Zuerst im Reiter „Büro“ ausarbeiten.'}</p>`}
      </div>` : `<div class="card"><p class="hint" style="margin-top:0">Es gibt noch kein Angebot. Im Reiter „Büro“ arbeitest du es aus.</p>
        <button class="btn block" data-reiter="buero">Zum Büro</button></div>`}
      ${st === 'abgesagt' ? '<div id="wSubAbs"></div>' : ''}
      ${archiv.length ? `<div class="sec-h"><h2>Frühere Fassungen</h2><span class="count">${archiv.length}</span></div>
        <div class="docs">${archiv.map((x, i) => `<button type="button" class="doc" data-arch="${i}"><span class="d-ico grey">${icon('file')}</span><span class="d-t"><b>Angebot${x.nr ? ` Nr. ${esc(x.nr)}` : ''}</b><span>überarbeitet · ${esc(new Date(x.t).toLocaleDateString('de-DE'))}</span></span>${icon('chevron', 'pc-chev')}</button>`).join('')}</div>` : ''}
      ${dokListe(w)}
      ${zu || st === 'angebot' || st === 'abgesagt' ? '' : `<button class="link-add" id="wAngUpload" style="margin-top:14px">${icon('upload')} Angebot als PDF hochladen (z. B. aus Excel)</button>`}
      <div class="ang-fuss"><button class="link-add" id="stAlle">${icon('sliders')} Status von Hand ändern</button>
        <button class="link-danger" id="wDel">${icon('trash')} Angebot löschen</button></div>`;
  }

  // ---------- Persönlicher Satz in der Einleitung (P7, Runde 12) ----------
  // Ein KI-Aufruf beim Anlegen des Angebots: ein Satz aus den Wünschen des Kunden. Steht als „KI-Vorschlag“ unter dem Anfangstext,
  // „Übernehmen“ hängt ihn an die Einleitung (danach normaler Text, wird nie wieder überschrieben), „Löschen“ verwirft ihn.
  // w.kiSatz = { status: 'vorschlag' | 'uebernommen' | 'geloescht', text, t }. Vorgaben kiSatzAuto, promptKiSatz.
  const kiSatzLaeuft = new Set();
  function kiSatzStoff(w, list) {
    const z = [];
    for (const r of list) for (const l of String(r.wishes || '').split('\n')) { const t = l.replace(/^[-•*]\s*/, '').trim(); if (t) z.push(`${raumTitel(r)}: ${t}`); }
    for (const x of w.gespraech?.allgemein?.bild || []) z.push(String(x));
    if (String(w.vorOrt?.notiz || '').trim()) z.push(String(w.vorOrt.notiz).trim());
    return z.slice(0, 30);
  }
  function kiSatzHtml(w) {
    const s = w.kiSatz;
    if (s?.status === 'uebernommen' || s?.status === 'geloescht') return '';
    if (kiSatzLaeuft.has(w.id)) return `<div class="card ki-satz" id="kiSatz"><span class="ki-m">KI-Vorschlag</span><p class="hint" style="margin:6px 0 0">Persönlicher Satz für die Einleitung wird vorgeschlagen …</p></div>`;
    if (s?.status === 'vorschlag' && s.text) return `<div class="card ki-satz" id="kiSatz"><span class="ki-m">KI-Vorschlag</span><p class="ki-t">${esc(s.text)}</p>
      <div class="ki-k"><button type="button" class="btn small" data-kisatz="ja">${icon('check')} Übernehmen</button><button type="button" class="btn secondary small" data-kisatz="neu">${icon('refresh')} Neu vorschlagen</button><button type="button" class="link-danger" data-kisatz="weg">${icon('trash')} Löschen</button></div></div>`;
    if (!state.settings.apiKey) return '';
    return `<button type="button" class="link-add" id="kiSatz" data-kisatz="neu">${icon('sparkle')} Persönlichen Satz für die Einleitung vorschlagen lassen</button>`;
  }
  async function kiSatzHolen(w, list) {
    if (kiSatzLaeuft.has(w.id) || typeof geminiText !== 'function' || !state.settings.apiKey) return;
    const stoff = kiSatzStoff(w, list);
    if (!stoff.length) return toast('Noch keine Wünsche des Kunden aufgenommen. Der Satz entsteht aus der Vor-Ort-Aufnahme.');
    kiSatzLaeuft.add(w.id);
    const ersetzen = () => { const el = $('#kiSatz'); if (el) el.outerHTML = kiSatzHtml(w); kiSatzBind(w, list); };
    ersetzen();
    try {
      const k = w.kundeId ? Kunden.byId(w.kundeId) : null;
      const txt = await geminiText([{ text: vorgabeText('promptKiSatz') + `\n\nPROJECT: ${w.titel || ''}\nCUSTOMER: ${(k && Kunden.name(k)) || w.customer || ''}\nWISHES (confirmed on site):\n- ${stoff.join('\n- ')}` }]);
      const satz = String(txt || '').replace(/^["„“\s]+|["“”\s]+$/g, '').split('\n')[0].trim();
      if (satz) { w.kiSatz = { status: 'vorschlag', text: satz, t: Date.now() }; delete w.isNew; await save(w); }
      else toast('Die KI hat keinen Satz geliefert.');
    } catch (e) { toast('Vorschlag ging nicht: ' + (e.message || e), 4500); }
    kiSatzLaeuft.delete(w.id);
    ersetzen();
  }
  function kiSatzBind(w, list) {
    $$('[data-kisatz]').forEach((b) => (b.onclick = async () => {
      const was = b.dataset.kisatz;
      if (was === 'neu') return kiSatzHolen(w, list);
      if (was === 'weg') { w.kiSatz = { ...(w.kiSatz || {}), status: 'geloescht' }; await save(w); const el = $('#kiSatz'); if (el) el.remove(); return; }
      // Übernehmen: als eigener Absatz hinter die Einleitung, danach normaler Text
      const satz = w.kiSatz?.text; if (!satz) return;
      const l = window.Angebot._intern.texteEigen(w) || texteVon(w).map((x) => ({ ...x }));
      const e = l.find((x) => x.id === 'einl' && x.wo === 'vor') || l.find((x) => x.wo === 'vor' && !x.fest);
      if (e) { e.text = [String(e.text || '').trim(), satz].filter(Boolean).join('\n\n'); delete e.aus; } else l.unshift({ id: uid(), wo: 'vor', titel: '', text: satz });
      await window.Angebot._intern.texteSpeichern(w, l); w.kiSatz = { ...w.kiSatz, status: 'uebernommen', uebernommen: Date.now() };
      await save(w); toast('Satz steht jetzt in der Einleitung.');
      const y = window.scrollY; await view(); window.scrollTo(0, y);
    }));
  }
  // ---------- Baustein „Planung und Statik“ vorschlagen (Nachtrag P7, Runde 14) ----------
  // Standard aus. Steht in der Aufnahme etwas wie Wanddurchbruch oder tragende Wand, schlägt DOM vor, ihn einzuschalten.
  // Ohne KI-Aufruf: Suche nach Stichworten (geht offline). w.planHinweis = 'nein' = Vorschlag verworfen.
  const PLAN_WORT = /(wand|decken)\s*-?\s*durchbr(uch|üche|echen)|durchbruch|tragend\w*\s+w(and|ände)|statik|statiker|stahlträger|träger\s+einziehen|wand\s+(entfernen|rausnehmen|herausnehmen|abreißen|einreißen|versetzen)|wände\s+(entfernen|rausnehmen|abreißen)/i;
  function planStoff(w, list) {
    const g = w.gespraech || {};
    return [g.transcript, ...(g.allgemein?.bild || []), ...(g.allgemein?.sonstiges || []), w.vorOrt?.notiz, ...(w.vorOrt?.fragen || []).map((f) => f?.text || f),
      ...list.flatMap((r) => [r.wishes, r.otherNotes])].filter(Boolean).map(String).join('\n');
  }
  function planHtml(w, list, texte) {
    if (w.planHinweis === 'nein' || gesperrt(w)) return '';
    const b = texte.find((x) => x.id === 'plan');
    if (b && !b.aus) return '';
    const m = planStoff(w, list).match(PLAN_WORT);
    if (!m) return '';
    return `<div class="card ki-satz" id="planHinw"><span class="ki-m">Vorschlag</span><p class="ki-t">In der Aufnahme steht „${esc(m[0])}“. Soll der Satz „Planungs- und Statikleistungen sowie Genehmigungen sind nicht enthalten.“ ins Angebot?</p>
      <div class="ki-k"><button type="button" class="btn small" data-plan="ja">${icon('check')} Aufnehmen</button><button type="button" class="link-danger" data-plan="nein">Nicht nötig</button></div></div>`;
  }
  function planBind(w) {
    $$('[data-plan]').forEach((b) => (b.onclick = async () => {
      if (b.dataset.plan === 'nein') { w.planHinweis = 'nein'; await save(w); $('#planHinw')?.remove(); return; }
      const l = window.Angebot._intern.texteEigen(w) || texteVon(w).map((x) => ({ ...x }));
      window.Angebot._intern.planEinfuegen(l, false);
      await window.Angebot._intern.texteSpeichern(w, l); toast('Steht jetzt bei den Schlusstexten.');
      const y = window.scrollY; await view(); window.scrollTo(0, y);
    }));
  }
  /** Skonto für dieses Angebot (v122): leer = Standard aus den Einstellungen, 0 = kein Skonto. Betrag vom Zahlbetrag brutto. */
  function skontoKarte(w) {
    const o = w.skonto || {}, wert = (v) => (v === undefined || v === null || v === '' ? '' : String(v).replace('.', ','));
    return `<details class="more card bs"><summary>${icon('euro')}<span>Skonto<small>Nur für dieses Angebot, leer = Standard${+vorgabe('skontoProzent') > 0 ? ` (${wert(vorgabe('skontoProzent'))} % in ${vorgabe('skontoTage')} Tagen)` : ' (aus)'}</small></span>${icon('chevron', 'more-chev')}</summary>
      <div class="row"><div><label>Skonto %</label><input type="text" inputmode="decimal" data-sko="p" value="${esc(wert(o.p))}" placeholder="${esc(wert(vorgabe('skontoProzent')))}"></div>
        <div><label>innerhalb von Tagen</label><input type="text" inputmode="numeric" data-sko="tage" value="${esc(wert(o.tage))}" placeholder="${esc(wert(vorgabe('skontoTage')))}"></div></div>
      <p class="hint" style="margin:6px 0 0">Im Angebot steht unter der Gesamtsumme der Skonto-Betrag und der Zahlbetrag. Bedarfs- und Alternativpositionen zählen nicht mit. 0 = kein Skonto.</p></details>`;
  }
  /** Büro: Nummer, Betreff, Anrede, Verfasser, Aufschläge und Texte gelten für das ganze Angebot (alle Räume). */
  function bueroFelder(w, list) {
    if (!$('.ab-schritte, .ape')) return;
    const A = window.Angebot._intern, mitPos = mitPosVon(list), mehrere = mitPos.length > 1;
    const alle = list.filter((r) => r.angebot), erst = mitPos[0] || alle[0];
    const sichern = debounce(async () => { for (const r of alle) await saveProject(r); delete w.isNew; await save(w); }, 500);
    const K = (w.angebotKopf ??= {});
    $$('[data-schritt]').forEach((b) => (b.onclick = () => { schrittWahl.set(w.id, b.dataset.schritt); view(); window.scrollTo(0, 0); }));
    if ($('#bNr')) {
      $('#bNr').oninput = (e) => { const v = e.target.value.trim(); K.nr = v; if (mehrere) (w.gesamtAngebot ??= {}).nr = v; else if (erst) erst.angebot.nr = v; sichern(); };
      $('#bAnrede').oninput = (e) => { K.anrede = e.target.value; for (const r of alle) r.angebot.anrede = e.target.value; sichern(); };
      $('#bAnspr').onchange = (e) => { K.anspr = e.target.value; for (const r of alle) r.angebot.anspr = e.target.value; sichern(); };
    }
    // Schritt 2: Maße gleich in der Zeile. Leer lassen ist erlaubt.
    $$('[data-bm]').forEach((inp) => (inp.onchange = async () => {
      const r = rooms.get(inp.dataset.bmr); if (!r) return;
      A.init(r);
      const q = r.aufmass.raeume[0]; q.teile ??= [{ l: '', b: '' }]; q.teile[0] ??= { l: '', b: '' };
      if (inp.dataset.bm === 'h') q.h = inp.value.trim(); else q.teile[0][inp.dataset.bm] = inp.value.trim();
      r.masse = { l: q.teile[0].l, b: q.teile[0].b, h: q.h };
      await saveProject(r);
      const info = $(`[data-bminfo="${r.id}"]`); if (info) info.textContent = [r.scanId ? 'Maße aus dem Raumscan' : '', flaecheText(r)].filter(Boolean).join(' · ');
    }));
    $$('[data-bnk]').forEach((el) => (el.onchange = async () => {
      const v = el.value.trim(), n = parseFloat(v.replace(',', '.'));
      if (v !== '' && !Number.isFinite(n)) return toast('Bitte eine Zahl eintragen.');
      for (const r of alle) { r.angebot.kalk = window.Angebot._intern.kalkWert(r.angebot.kalk, el.dataset.bnk, v === '' ? null : n / 100); await saveProject(r); }
      toast(v === '' ? 'Wieder der Standard aus den Einstellungen' : 'Aufschlag gilt für dieses Angebot');
      if ($('#xtAng')) { const y = window.scrollY; await view(); window.scrollTo(0, y); } // Preise in der Tabelle neu
    }));
    kiSatzBind(w, list); planBind(w);
    window.Kalk?.binden(w, list, view);
    window.Kalk?.abgleichen(w, list).then((ch) => { if (ch) { const y = window.scrollY; view().then(() => window.scrollTo(0, y)); } }).catch(() => {}); // €-Zuschläge an neue Mengen anpassen
    if (!w.kiSatz && !w.isNew && $('#kiSatz') && vorgabe('kiSatzAuto') !== 'nein' && state.settings.apiKey && !gesperrt(w) && kiSatzStoff(w, list).length) kiSatzHolen(w, list);
    $$('[data-sko]').forEach((el) => (el.onchange = async () => {
      const v = el.value.trim().replace(',', '.'), n = parseFloat(v);
      if (v !== '' && !(Number.isFinite(n) && n >= 0)) return toast('Bitte eine Zahl eintragen.');
      w.skonto ??= {}; if (v === '') delete w.skonto[el.dataset.sko]; else w.skonto[el.dataset.sko] = n;
      if (!Object.keys(w.skonto).length) delete w.skonto;
      delete w.isNew; await save(w);
      toast(v === '' ? 'Wieder der Standard aus den Einstellungen' : n === 0 && el.dataset.sko === 'p' ? 'Kein Skonto in diesem Angebot' : 'Skonto gilt für dieses Angebot');
    }));
    // Texte: anhaken, was im Angebot steht. Erst beim ersten Ändern bekommt das Angebot eine eigene Fassung.
    const texte = texteVon(w);
    window.Bausteine.bind(main(), { liste: texte,
      speichern: async () => { await window.Angebot._intern.texteSpeichern(w, texte); },
      bearbeiten: () => A.texteAuftrag(w, () => { view(); window.scrollTo(0, 0); }) });
  }
  /** Raum ohne Fotos und Visualisierung anlegen (fürs Angebot). Öffnet nichts. */
  async function raumAnlegen(w, rt, extra = {}) {
    const list = await raeume(w);
    const r = { id: uid(), created: Date.now(), wohnungId: w.id, kundeId: w.kundeId || '', customer: w.customer, address: w.address, roomType: rt, room: titel(list, rt), note: '', photos: [], thumb: '', results: {}, selected: packagesFor(rt).map((x) => x.id), pdfProducts: true, pdfPrices: false, ...extra };
    rooms.set(r.id, r); w.rooms.push(r.id); delete w.isNew;
    await kvSet('project:' + r.id, r); await save(w);
    return AngebotDaten.anhaengen(normalizeProject(r), w);
  }
  /** Mehrere Räume anhaken (ganze Wohnung, ganzes Haus). Gibt die Namen zurück oder null. */
  function raeumeWaehlen(ueberschrift, namen) {
    return new Promise((res) => {
      const l = namen.map((n) => ({ n, an: false }));
      const bg = document.createElement('div');
      bg.className = 'sheet-bg';
      const zeichne = () => {
        const n = l.filter((x) => x.an).length;
        bg.innerHTML = `<div class="sheet sub-sheet"><div class="sheet-h"><b>${esc(ueberschrift)}</b><button class="icon-btn" data-zu aria-label="Schließen">${icon('x')}</button></div>
          <p class="hint" style="margin-top:0">Alle Räume anhaken, die ins Angebot kommen. Sie werden auf einmal angelegt.</p>
          <div class="rw-l">${l.map((x, i) => `<label class="check"><input type="checkbox" data-rw="${i}" ${x.an ? 'checked' : ''}>${esc(x.n)}</label>`).join('')}</div>
          <div class="sheet-text" style="margin:4px 0 12px"><input type="text" id="rwNeu" placeholder="Weiterer Raum, z. B. Bad Dachgeschoss" autocomplete="off" enterkeyhint="done"><button type="button" class="btn secondary" id="rwAdd">${icon('plus')}</button></div>
          <button class="btn block" data-ok ${n ? '' : 'disabled'}>${n ? `${n} ${n === 1 ? 'Raum' : 'Räume'} anlegen` : 'Bitte Räume anhaken'}</button></div>`;
        $$('[data-rw]', bg).forEach((c) => (c.onchange = () => { l[+c.dataset.rw].an = c.checked; const y = $('.sheet', bg).scrollTop; zeichne(); $('.sheet', bg).scrollTop = y; }));
        const dazu = () => { const v = $('#rwNeu', bg).value.trim(); if (!v) return; l.push({ n: v, an: true }); zeichne(); };
        $('#rwAdd', bg).onclick = dazu;
        $('#rwNeu', bg).onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); dazu(); } };
        $('[data-ok]', bg).onclick = () => { bg.remove(); res(l.filter((x) => x.an).map((x) => x.n)); };
      };
      zeichne();
      bg.onclick = (e) => { if (e.target === bg || e.target.closest('[data-zu]')) { bg.remove(); res(null); } };
      document.body.appendChild(bg);
      requestAnimationFrame(() => bg.classList.add('on'));
    });
  }
  /** „Was wird angeboten?“ → Neu: Kleinigkeit, einzelner Raum, ganze Wohnung, ganzes Haus. Gescannte Räume stehen oben. */
  async function angebotsRaum(w) {
    if (gesperrt(w)) return gesperrtFrage(w);
    const list = await raeume(w);
    const zahl = (x) => (+x || 0).toLocaleString('de-DE', { maximumFractionDigits: 2 });
    const scans = (w.vorOrt?.scans || []).filter((s) => !s.ganz && !list.some((r) => r.scanId === s.id));
    const v = await sheet('Was wird angeboten?', [
      ...scans.map((s) => ({ label: s.name, sub: `Gescannt vor Ort: ${zahl(s.laenge)} × ${zahl(s.breite)} m, Maße werden übernommen`, icon: icon('ruler'), value: 'scan:' + s.id })),
      { label: 'Kleinigkeit', sub: 'Einzelne Arbeiten ohne Raum, z. B. Türgriffe, Steckdosen, Rollladen', icon: icon('wrench'), value: 'klein' },
      { label: 'Einzelner Raum', sub: 'z. B. Bad, Küche, Flur', icon: icon('home'), value: 'raum' },
      { label: 'Ganze Wohnung', sub: 'Räume anhaken, alle werden auf einmal angelegt', icon: icon('list'), value: 'wohnung' },
      { label: 'Ganzes Haus', sub: 'Räume anhaken, dazu Keller, Fassade, Garten', icon: icon('list'), value: 'haus' },
    ], { suche: '' });
    if (!v) return;
    if (norm(w.status) === 'besichtigung') { w.status = 'entwurf'; (w.verlauf ??= []).push({ st: 'entwurf', t: Date.now() }); }
    const fertig = async () => { reiterSetzen(w, 'buero'); schrittWahl.set(w.id, 'masse'); const y = window.scrollY; await view(); window.scrollTo(0, y); };
    if (v.startsWith('scan:')) {
      const s = scans.find((x) => 'scan:' + x.id === v);
      const r = await raumAusScan(w, s); // Name, Raumtyp und Maße kommen vom Scan (raumscan.js)
      r.scanId = s.id; window.Angebot._intern.init(r); await kvSet('project:' + r.id, r);
      toast('Angelegt, die Maße kommen aus dem Raumscan.', 3500);
      return fertig();
    }
    if (v === 'klein') { await raumAnlegen(w, 'sonstiges', { room: titelFrei(list, String(vorgabe('kleinName') || 'Leistungen')), nurAngebot: true }); return fertig(); }
    if (v === 'raum') {
      const rt = await sheet('Welcher Raum?', ROOM_TYPES.map((r) => ({ label: r.name, icon: roomIcon(r.id), value: r.id })), { suche: '' });
      if (!rt) return;
      await raumAnlegen(w, rt); return fertig();
    }
    const namen = await raeumeWaehlen(v === 'haus' ? 'Ganzes Haus' : 'Ganze Wohnung', vorgabe(v === 'haus' ? 'raeumeHaus' : 'raeumeWohnung'));
    if (!namen?.length) return;
    for (const n of namen) {
      const da = await raeume(w);
      const rt = ROOM_TYPES.find((r) => r.name.toLowerCase() === n.toLowerCase())?.id || roomTypeIdFromName(n);
      await raumAnlegen(w, rt, { room: titelFrei(da, n) });
    }
    toast(`${namen.length} ${namen.length === 1 ? 'Raum' : 'Räume'} angelegt.`, 3000);
    return fertig();
  }
  /** Freier Raumname, bei Dopplung durchnummeriert. */
  function titelFrei(list, base) {
    const taken = new Set(list.map((r) => (r.room || '').trim().toLowerCase()));
    if (!taken.has(base.toLowerCase())) return base;
    let n = 2; while (taken.has(`${base} ${n}`.toLowerCase())) n++;
    return `${base} ${n}`;
  }
  /** Eintrag aus „Was wird angeboten?“ löschen (nach links wischen). */
  async function raumLoeschen(w, r) {
    const n = r.angebot?.positionen?.length || 0, f = r.photos?.length || 0;
    if (!confirm(`„${raumTitel(r)}“ löschen?${n || f ? `\n\nDabei gehen ${[n ? `${n} ${n === 1 ? 'Position' : 'Positionen'}` : '', f ? `${f} ${f === 1 ? 'Foto' : 'Fotos'} dieses Raums` : ''].filter(Boolean).join(' und ')} verloren.` : ''}`)) return false;
    await kvDel('project:' + r.id); rooms.delete(r.id);
    w.rooms = w.rooms.filter((x) => x !== r.id); delete w.mappe?.[r.id];
    await save(w);
    return true;
  }
  /** Zeile nach links wischen zeigt „Löschen“, nach rechts oder ein Tipp daneben schließt wieder. */
  function wischen(zeile) {
    let x0 = 0, y0 = 0, aktiv = false;
    zeile.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; aktiv = true; }, { passive: true });
    zeile.addEventListener('touchmove', (e) => {
      if (!aktiv) return;
      const dx = e.touches[0].clientX - x0, dy = e.touches[0].clientY - y0;
      if (Math.abs(dy) > 30) { aktiv = false; return; }
      if (dx < -45) { $$('.wl.auf').forEach((z) => z !== zeile && z.classList.remove('auf')); zeile.classList.add('auf'); aktiv = false; }
      else if (dx > 45) { zeile.classList.remove('auf'); aktiv = false; }
    }, { passive: true });
    zeile.addEventListener('touchend', () => { aktiv = false; }, { passive: true });
  }
  /** Das verschickte PDF bleibt in den Dokumenten (falls es dort noch nicht liegt, z. B. bei älteren Aufträgen). */
  async function pdfInDokumente(w) {
    const data = await kvGet('angpdf:' + w.id);
    if (!data || !w.angebotPdf) return;
    const k = 'wdok:' + w.id + ':' + w.angebotPdf.name.replace(/[^\wäöüÄÖÜß.-]+/g, '_');
    if (!(w.dokumente || []).some((d) => d.key === k)) { await kvSet(k, data); w.dokumente = [...(w.dokumente || []), { key: k, name: w.angebotPdf.name, t: w.angebotPdf.t || Date.now() }]; }
  }
  /** Zugesagt: auf Wunsch gleich die Auftragsbestätigung als PDF (wie das Angebot, andere Überschrift), dann wird aus dem Angebot ein Projekt. */
  async function zusage(w, list, setzen) {
    const hat = mitPosVon(list).length > 0 && bindungVon(w) !== 'freibleibend'; // v151: freibleibend → Auftragsbestätigung erst nach der Vergabe
    const v = hat ? await sheet('Der Kunde hat zugesagt', [
      { label: 'Auftragsbestätigung erstellen', sub: 'PDF wie das Angebot, mit der Überschrift „Auftragsbestätigung“. Liegt danach beim Kunden, zum Ansehen und Senden.', icon: icon('file'), value: 'ab' },
      { label: 'Nur zusagen', sub: 'Ohne Auftragsbestätigung', icon: icon('check'), value: 'ohne' }], { suche: '' }) : 'ohne';
    if (!v) return;
    let datei = null;
    if (v === 'ab') { try { datei = await auftragsbestaetigung(w, list); } catch (e) { console.error(e); $('#toast').hidden = true; toast('Die Auftragsbestätigung ging nicht: ' + e.message, 6000); } }
    await pdfInDokumente(w);
    await setzen('geplant');
    if (zugesagt(w.status)) { try { await nachZusage(w, list); } catch (e) { console.warn('Nach der Zusage', e); } }
    if (datei) { toast('Auftragsbestätigung liegt im Projekt unter „Unterlagen“. Dort senden oder als versendet markieren.', 5000); pdfAnsicht(datei, datei.name); }
  }
  /** Auftragsbestätigung bauen und beim Auftrag ablegen: Eintrag in w.dokumente (art 'auftragsbestaetigung') und w.auftragsbestaetigung. */
  async function auftragsbestaetigung(w, list) {
    const A = window.Angebot._intern;
    await A.preisliste();
    const mitPos = mitPosVon(list);
    if (!mitPos.length) return null;
    toast('Auftragsbestätigung wird erstellt …', 15000);
    let doc, nr;
    if (mitPos.length > 1) { doc = (await gesamtDoc(w, mitPos, { art: 'ab' })).doc; nr = w.gesamtAngebot.nr; }
    else {
      const r = mitPos[0];
      Object.assign(r, { customer: w.customer, address: w.address, kundeId: w.kundeId, projektNr: w.nr || '' });
      A.init(r);
      doc = await A.baueAngebotPdf(r, { art: 'ab' }); nr = r.angebot.nr;
    }
    $('#toast').hidden = true;
    const name = `Auftragsbestaetigung_${nr}_${(w.customer || 'Kunde').replace(/[^\wäöüÄÖÜß-]+/g, '_')}.pdf`;
    const file = new File([doc.output('blob')], name, { type: 'application/pdf' });
    if (w.isNew) delete w.isNew;
    state.wohnung = w;
    const key = 'wdok:' + w.id + ':' + name.replace(/[^\wäöüÄÖÜß.-]+/g, '_');
    await kvSet(key, doc.output('datauristring'));
    w.dokumente = [...(w.dokumente || []).filter((x) => x.key !== key), { key, name, t: Date.now(), art: 'auftragsbestaetigung' }];
    w.auftragsbestaetigung = { t: Date.now(), nr, dokId: key, gesendetAm: '' };
    window.Buero?.ablage(w, name, file);
    await save(w);
    return file;
  }
  /** Angebot (ein Raum oder Gesamtangebot) und Kundenmappe zusammen teilen. Danach Status „versendet“. */
  async function sendenMitMappe(w, list) {
    if (gesperrt(w)) return gesperrtFrage(w);
    if (!(await versandPruefen(w, list))) return;
    const A = window.Angebot._intern;
    const r = await angebotDateien(w, list, { final: true }); // ohne Wasserzeichen „Entwurf“
    if (!r) return;
    const { ang, files } = r;
    // „Wie verschickt“ wird erst gemerkt, wenn wirklich gesendet wird
    if (navigator.canShare?.({ files })) {
      const VM = A.versandMeta(ang.syn, w);
      try { const erg = await navigator.share({ files, title: VM.betreff, text: VM.text, an: Kunden.angebotMail(Kunden.byId(w.kundeId)) }); const weg = await wegFragen(erg); await angebotMerken(w.id, ang.doc, ang.name); await angebotVersendet(w.id, '', weg); return neuZeichnen(w); }
      catch (e) { if (e.name === 'AbortError') return neuZeichnen(w); }
    }
    for (const f of files) { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
    await angebotMerken(w.id, ang.doc, ang.name);
    await angebotVersendet(w.id); neuZeichnen(w);
  }
  /** Nach Speichern oder Senden den Auftrag neu zeichnen (neue Dokumente, Status, Sperre), Stelle beibehalten. */
  async function neuZeichnen(w) {
    if (state.wohnung?.id !== w.id || state.project) return;
    const frisch = await kvGet(key(w.id));
    if (frisch) { frisch.mappe ??= {}; state.wohnung = frisch; }
    const y = window.scrollY; await view(); window.scrollTo(0, y);
  }

  /** Alle erstellten PDFs des Auftrags (Angebot, Mappe, Rechnung, Nachtrag, Protokoll …): ansehen, senden, löschen. */
  function dokListe(w) {
    const l = (w.dokumente || []).slice().sort((a, b) => b.t - a.t);
    if (!l.length) return '';
    return `<div class="sec-h"><h2>Dokumente</h2><span class="count">${l.length}</span></div>
      <div class="docs">${l.map((d) => `<div class="drow"><button type="button" class="drow-b" data-dok="${esc(d.key)}"><span class="d-ico ${d.intern ? 'grey' : 'navy'}">${icon('file')}</span>
        <span class="d-t"><b>${esc(d.name.replace(/\.(pdf|jpe?g|png)$/i, '').replace(/_/g, ' '))}</b><span>${esc([new Date(d.t).toLocaleDateString('de-DE'), d.intern ? 'nur intern, geht nicht an den Kunden' : '', d.art === 'auftragsbestaetigung' && d.key === w.auftragsbestaetigung?.dokId ? (w.auftragsbestaetigung.gesendetAm ? 'gesendet am ' + datumText(w.auftragsbestaetigung.gesendetAm) : 'noch nicht gesendet') : '', 'antippen zum Ansehen'].filter(Boolean).join(' · '))}</span></span></button>
        ${d.intern ? '' : `<button type="button" class="icon-btn" data-doksend="${esc(d.key)}" aria-label="Senden">${icon('mail')}</button>`}
        <button type="button" class="icon-btn" data-dokdel="${esc(d.key)}" aria-label="Löschen">${icon('trash')}</button></div>`).join('')}</div>`;
  }
  /** Das verschickte Angebot als PDF im Projekt merken (Projektmappe zeigt es später nur zum Lesen). */
  async function angebotMerken(wid, doc, name) {
    if (!wid) return;
    try {
      const uri = doc.output('datauristring');
      await kvSet('angpdf:' + wid, uri);
      const w = state.wohnung?.id === wid ? state.wohnung : await kvGet(key(wid));
      if (!w) return;
      w.angebotPdf = { name, typ: 'application/pdf', t: Date.now() };
      // Runde 15: die verschickte Fassung (ohne „ENTWURF“) auch unter „Dokumente“ und im Kundenordner ablegen,
      // gleich wie bei „Als versendet markieren“; ersetzt dort das Entwurfs-PDF mit gleichem Namen.
      const dk = 'wdok:' + w.id + ':' + name.replace(/[^\wäöüÄÖÜß.-]+/g, '_');
      await kvSet(dk, uri);
      w.dokumente = [...(w.dokumente || []).filter((x) => x.key !== dk), { key: dk, name, t: Date.now() }];
      await save(w);
      window.Buero?.ablage(w, name, doc.output('blob'));
    } catch (e) { console.warn('Angebot-PDF nicht gespeichert', e); }
  }
  /** Baustart als ganztägiger Baustellen-Termin im Kalender (ein Termin je Projekt, wird angepasst oder entfernt). */
  /** Vorzeitiger Beginn (Runde 12/13): Hat der Privatkunde das Kästchen angekreuzt? w.vorzeitig = { t, wer }.
   *  Stiller Hinweis, wenn der Baustart in der Widerrufsfrist liegt und kein Kreuz gemerkt ist. Keine Sperre. */
  function widerrufBis(w) {
    const z = [...(w.verlauf || [])].reverse().find((v) => norm(v.st) === 'geplant')?.t || w.auftragsbestaetigung?.t;
    if (!z) return '';
    const d = new Date(z); d.setDate(d.getDate() + (+vorgabe('widerrufTage') || 14));
    return d.toISOString().slice(0, 10);
  }
  /** Hinweis „Vorzeitiger Beginn fehlt“ (v144): nur Privat/WEG, nur solange kein Baustart steht oder er in der Widerrufsfrist liegt
   *  (und die Frist noch läuft), und solange w.vorzeitig fehlt. Knöpfe: Erklärung zur Bestätigung schicken, Bestätigung anhängen. */
  function vorzeitigFehlt(w) {
    if (w.vorzeitig) return false;
    const bis = widerrufBis(w);
    if (bis && heuteIso() > bis) return false; // Frist ist vorbei, ein vorzeitiger Beginn ist kein Thema mehr
    return !w.baustart || !bis || w.baustart <= bis;
  }
  function vorzeitigHtml(w) {
    const k = window.Kunden?.byId?.(w.kundeId);
    if (!window.Angebot._intern.privatArt(k)) return '';
    const bis = widerrufBis(w), frueh = w.baustart && bis && w.baustart <= bis && !w.vorzeitig;
    const vz = w.vorzeitig, na = w.vorzeitigAnfrage;
    const nwT = vz?.nachweis ? (String(vz.nachweis).startsWith('wdok:') ? 'Bestätigung abgelegt' : String(vz.nachweis)) : '';
    return `<label class="stk-vz"><input type="checkbox" id="wVorzeitig" ${vz ? 'checked' : ''}><span>Kunde hat den vorzeitigen Beginn angekreuzt${vz?.t ? ` <small>(${esc(new Date(vz.t).toLocaleDateString('de-DE'))}${nwT ? ' · ' + esc(nwT) : ''})</small>` : ''}</span></label>
      ${vorzeitigFehlt(w) ? `<div class="vz-fehlt"><p class="stk-tipp warn" style="margin:0 0 4px">Vorzeitiger Beginn fehlt</p>
        <p class="hint" style="margin:0 0 6px">${bis ? `Widerrufsfrist bis ${esc(datumText(bis))}. ` : ''}${frueh ? 'Der Baustart liegt in der Frist. ' : ''}Ohne Bestätigung des Kunden erst nach der Frist anfangen.${na?.t ? ` Erklärung geschickt am ${esc(new Date(na.t).toLocaleDateString('de-DE'))}${na.weg ? ' per ' + esc(Besuch.WEG_NAME[na.weg] || na.weg) : ''}.` : ''}</p>
        <div class="stk-2"><button type="button" class="btn secondary small" data-vzbitte>${icon('mail')} Erklärung zur Bestätigung schicken</button><button type="button" class="btn secondary small" data-vzbest>${icon('upload')} Bestätigung anhängen</button></div></div>` : ''}`;
  }
  async function baustartTermin(w) {
    const id = 'bau-' + w.id;
    if (!w.baustart) { await kvDel('termin:' + id); return; }
    const alt = (await kvGet('termin:' + id)) || {};
    await kvSet('termin:' + id, { ...alt, id, kind: 'termin', art: 'baustelle', datum: w.baustart, ganztag: true, von: '', bis: '',
      titel: `Baustart ${w.titel || w.customer || 'Projekt'}`, kundeId: w.kundeId || '', objektId: w.objektId || '', projektId: w.id, ort: w.address || '',
      wer: alt.wer || [], notiz: alt.notiz || '', created: alt.created || Date.now(), updated: Date.now() });
  }

  /** Statuskarte im Projekt: wo steht es, was kommt als Nächstes (ein großer Knopf). */
  function statusKarte(w) {
    const st = norm(w.status), i = PFAD.indexOf(st), nx = WEITER[st];
    const f = window.Fortschritt?.kurz(w);
    const allesErledigt = st === '' && f && f.fertig === f.n;
    const tage = seitTagen(w.versendetAm);
    // Zugesagt: Der Status springt am Baustart von selbst auf „Baustelle läuft“. Vorher nur ein kleiner Knopf, falls früher begonnen wurde.
    // Abgeschlossen: Der nächste Schritt ist die Schlussrechnung (Status „Rechnung gestellt“ setzt die Rechnung selbst).
    const knoepfe = st === 'geplant'
      ? `<button type="button" class="link-add" data-st="" style="margin:2px 0 0">${icon('check')} Baustelle hat schon begonnen</button>`
      : st === 'fertig' ? `<button class="btn block" id="stRech" style="--c:${farbe('rechnung')}">${icon('euro')} Schlussrechnung schreiben</button>`
      : st === 'angebot'
      ? `<div class="stk-2"><button class="btn" data-st="geplant" style="--c:#2f8a57">${icon('check')} Zugesagt</button><button class="btn" data-st="abgesagt" style="--c:#c0392b">${icon('x')} Abgesagt</button></div>
        <button class="btn secondary block" data-zmuendlich style="margin-top:8px">${icon('phone')} Zusage mündlich</button>`
      : nx ? `<button class="btn block" data-st="${nx[0]}" style="--c:${farbe(nx[0])}">${esc(nx[1])}</button>` : '';
    return `<div class="card stk" style="--c:${farbe(st)}">
      <div class="stk-top"><span class="stk-dot"></span><span class="stk-t"><small>Status</small><b>${esc((st === 'geplant' && w.baustart ? `Eingeplant · Baustart ${datumText(w.baustart)}` : statusName(st)) + (zugesagt(st) && uaOffen(w) ? ' · Unterschrift ausstehend' : ''))}</b></span><button class="stk-alle" id="stAlle">Ändern</button></div>
      <div class="stk-pfad" aria-hidden="true">${PFAD.map((id, j) => `<i class="${st === 'abgesagt' ? (j <= 2 ? 'ab' : '') : j < i ? 'ok' : j === i ? 'jetzt' : ''}" style="--c:${farbe(id)}"></i>`).join('')}</div>
      ${st === 'geplant' ? `<label class="stk-feld">${icon('calendar')}<span>Baustart</span><input type="date" id="wBaustart" value="${esc(w.baustart || '')}"></label>
        <p class="hint" style="margin:0 0 6px">${w.baustart ? 'Am Tag des Baustarts springt der Status von selbst auf „Baustelle läuft“.' : 'Noch kein Baustart. Trag ihn ein, dann steht er im Kalender und das Projekt ist eingeplant.'}</p>
        ${bsInfoZeile(w)}
        ${subGelbHtml(w)}
        ${window.Angebot?._intern.vzTeil(w) ? '<div id="wVzHin"></div>' : ''}
        ${vorzeitigHtml(w)}` : ''}
      ${st === 'geplant' || st === '' ? `<div id="wBpEnde">${bpEndeHtml(w)}</div>` : ''}
      ${st === 'angebot' && w.versendetAm && nachfassUeber(w) < 0 ? `<p class="hint" style="margin:0 0 10px">Versendet am ${esc(datumText(w.versendetAm))}</p>` : ''}
      ${st === 'angebot' && w.versendetAm ? nachfassBlock(w) + nachfassFeld(w) : ''}
      ${st === 'abgesagt' && w.absage?.grund ? `<p class="hint" style="margin:0 0 10px">Grund: ${esc(w.absage.grund)} · ${esc(new Date(w.absage.t).toLocaleDateString('de-DE'))}</p>${absageInfoHtml(w)}` : ''}
      ${zugesagt(st) && uaOffen(w) ? uaHtml(w) : ''}
      ${zugesagt(st) && w.zusageNachweis?.art === 'fehlt' && !zusageUnterschrieben(w) ? `<div class="stk-tipp warn nf-vor nw-fehlt"><span>Nachweis der Zusage fehlt</span><button type="button" class="btn secondary small" data-nwdazu>Nachweis anhängen</button></div>` : ''}
      ${allesErledigt ? `<p class="stk-tipp">${icon('check')} Alle Schritte sind abgehakt. Jetzt abschließen?</p>` : ''}
      ${knoepfe}</div>`;
  }
  /** Angebot wurde gesendet (B6): Status auf „versendet“, Datum fürs Nachfassen merken. */
  async function angebotVersendet(wid, datum, weg = '') {
    const w = wid && (await kvGet(key(wid)));
    if (!w || !['besichtigung', 'entwurf', 'angebot'].includes(norm(w.status))) return;
    // Auch beim erneuten Senden (angepasstes Angebot) beginnt das Nachfassen von vorn
    if (norm(w.status) !== 'angebot') (w.verlauf ??= []).push({ st: 'angebot', t: Date.now(), ...(weg ? { weg } : {}) });
    w.status = 'angebot'; w.versendetAm = datum || heuteIso();
    if (w.nachfass) delete w.nachfass.am; // Größe beim Speichern neu merken (v141)
    // Ab jetzt gesperrt (Wunsch Felix): Ändern geht nur noch über eine Kopie mit neuer Nummer
    w.angebotGesperrt = { t: Date.now(), nr: nrAusPdf(w) }; delete w.angebotFrei;
    await save(w);
    await AngebotDaten.versendet(w, { datum: w.versendetAm, name: w.angebotPdf?.name || '', weg });
    try { await window.Angebot._intern.vorlageMerken(await raeume(w)); } catch (e) { console.warn('Vorlage lernen', e); } // Runde 15 (B5)
    if (state.wohnung?.id === w.id) Object.assign(state.wohnung, { status: w.status, versendetAm: w.versendetAm, verlauf: w.verlauf, angebotGesperrt: w.angebotGesperrt, angebotFrei: undefined });
    toast(datum ? `Als versendet markiert (${datumText(w.versendetAm)}${weg ? ', ' + wegText(weg) : ''}). Es ist jetzt gesperrt, das Nachfassen läuft.` : 'Angebot versendet. Es ist jetzt gesperrt, Änderungen gehen über eine Kopie.', 4500);
  }
  // ---------- Als versendet markieren und Nochmal senden (Wunsch Felix, Version 100) ----------
  /** Datum abfragen (Standard heute). Gibt 'JJJJ-MM-TT' oder null zurück. */
  function datumFrage(titel, text, knopf = 'Als versendet markieren', mitWeg = false) {
    return new Promise((res) => {
      const bg = document.createElement('div');
      bg.className = 'sheet-bg';
      bg.innerHTML = `<div class="sheet" role="dialog" aria-label="${esc(titel)}"><div class="sheet-h"><b>${esc(titel)}</b><button class="icon-btn" data-zu aria-label="Schließen">${icon('x')}</button></div>
        <div class="kform" style="padding:0 16px 16px"><p class="hint" style="margin-top:0">${esc(text)}</p>
          <label>Datum</label><input type="date" id="dfD" value="${heuteIso()}" max="${heuteIso()}">
          ${mitWeg ? `<label>Wie hat der Kunde es bekommen?</label><select id="dfW">${WEGE.map(([k, n]) => `<option value="${k}" ${k === 'druck' ? 'selected' : ''}>${n.replace(/^per /, '')}</option>`).join('')}</select>` : ''}
          <button class="btn block" id="dfOk" style="margin-top:14px">${icon('check')} ${esc(knopf)}</button></div></div>`;
      document.body.appendChild(bg);
      requestAnimationFrame(() => bg.classList.add('on'));
      const zu = (v) => { bg.remove(); res(v); };
      bg.onclick = (e) => { if (e.target === bg || e.target.closest('[data-zu]')) zu(null); };
      $('#dfOk', bg).onclick = () => { const d = $('#dfD', bg).value || heuteIso(); zu(mitWeg ? { datum: d, weg: $('#dfW', bg).value } : d); };
    });
  }
  // ---------- Kundenunterschrift am iPad für die Auftragserteilung (Runde 15, B3) ----------
  // Vollbild mit Auftragserteilung, Kästchen „vorzeitiger Beginn“ (nur Privat/WEG und wenn der Text eingetragen ist),
  // Ort, Datum und Unterschriftsfeld wie im Abnahmeprotokoll (stiftLinien). Ergebnis: das Angebot mit Unterschrift als
  // eigenes PDF in den Dokumenten und als „unterschriebenes Angebot“ (auftrag:<id>), an der Fassung vermerkt (fassung.unterschrieben).
  async function kundeUnterschreibt(w, list) {
    const A = window.Angebot._intern, kd = w.kundeId ? Kunden.byId(w.kundeId) : null;
    await A.preisliste();
    const a0 = AngebotDaten.aktivSync(w), ntA = a0?.art === 'nachtrag'; // v160: Nachtrag als Angebot (Fokus)
    const fa = A.texteFuer(w).find((b) => b.fest === 'auftrag'), vzText = String(vorgabe('textVorzeitig') || '').trim(), mitVz = !ntA && !!vzText && A.privatArt(kd);
    const brutto = window.Kalk ? Kalk.gesamt(w, list).brutto : 0, ort = String((kd && Kunden.ort?.(kd)) || '').match(/\b\d{5}\s+([^,]+)/)?.[1]?.trim() || '';
    const bg = document.createElement('div'); bg.className = 'sheet-bg ku-voll';
    bg.innerHTML = `<div class="sheet ku-sheet" role="dialog" aria-label="Auftragserteilung"><div class="sheet-h"><b>${esc(String(fa?.titel || '').trim() || 'Auftragserteilung')}</b><button class="icon-btn" data-zu aria-label="Schließen">${icon('x')}</button></div>
      <div class="ku-in"><p>${esc(String(fa?.text || '').replace(/\{\w+\}/g, '').trim())}</p>
      <p class="ku-sum">${ntA ? 'Nachtrag' : 'Angebot'} Nr. ${esc(AngebotDaten.aktivSync(w) ? AngebotDaten.nr(AngebotDaten.aktivSync(w), w) : '')}${brutto ? ` · ${brutto.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} € brutto` : ''}</p>
      ${mitVz ? `<label class="ku-vz"><input type="checkbox" id="kuVz"> ${esc(vzText.replace(/\{\w+\}/g, ''))}</label>` : ''}
      <label>Ort, Datum</label><input type="text" id="kuOrt" value="${esc([ort, new Date().toLocaleDateString('de-DE')].filter(Boolean).join(', '))}">
      <label>Unterschrift Auftraggeber${kd ? ` (${esc(Kunden.name(kd))})` : ''}</label><canvas class="sig ku-sig" id="kuSig"></canvas>
      <button type="button" class="link-add" id="kuNeu">Neu unterschreiben</button>
      <button class="btn big block" id="kuOk" style="margin-top:12px">${icon('check')} Unterschrieben, ablegen</button></div></div>`;
    document.body.appendChild(bg); requestAnimationFrame(() => bg.classList.add('on'));
    const cv = $('#kuSig', bg), ctx = cv.getContext('2d');
    const fit = () => { const r = cv.getBoundingClientRect(); cv.width = r.width * 2; cv.height = r.height * 2; ctx.scale(2, 2); ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#1e3550'; };
    requestAnimationFrame(fit);
    let leer = true; stiftLinien(cv, ctx, () => { leer = false; });
    $('#kuNeu', bg).onclick = () => { ctx.clearRect(0, 0, cv.width, cv.height); leer = true; };
    const ergebnis = await new Promise((res) => {
      bg.onclick = (e) => { if (e.target.closest('[data-zu]')) { bg.remove(); res(null); } };
      $('#kuOk', bg).onclick = () => { if (leer) return toast('Bitte unterschreiben lassen.', 3000); const r = { bild: cv.toDataURL('image/png'), ortDatum: $('#kuOrt', bg).value.trim(), vorzeitig: !!$('#kuVz', bg)?.checked }; bg.remove(); res(r); };
    });
    if (!ergebnis) return;
    toast('Unterschriebenes Angebot wird erstellt …', 10000);
    const r = await angebotDateien(w, list, { final: true, unterschrift: ergebnis, datum: (ntA ? a0.versendetAm : w.versendetAm) || '' });
    if (!r) return;
    const name = r.ang.name.replace(/^Angebot_/, ntA ? 'Nachtrag_unterschrieben_' : 'Angebot_unterschrieben_'), uri = r.ang.doc.output('datauristring');
    const dk = 'wdok:' + w.id + ':' + name.replace(/[^\wäöüÄÖÜß.-]+/g, '_');
    await kvSet(dk, uri); if (!ntA) await kvSet('auftrag:' + w.id, uri);
    w.dokumente = [...(w.dokumente || []).filter((x) => x.key !== dk), { key: dk, name, t: Date.now(), art: ntA ? 'nachtrag-unterschrieben' : 'angebot-unterschrieben' }];
    if (!ntA) w.auftrag = { name, typ: 'application/pdf', t: Date.now() };
    if (ergebnis.vorzeitig) w.vorzeitig = { t: Date.now(), wer: window.Kalender?.wer?.() || '' };
    const a = AngebotDaten.aktivSync(w), f = a?.fassungen?.find((x) => x.buchstabe === a.buchstabe);
    if (f) { f.unterschrieben = { t: Date.now(), vorzeitig: ergebnis.vorzeitig, dokKey: dk }; await AngebotDaten.speichern(a); }
    await save(w);
    window.Buero?.ablage(w, name, r.ang.doc.output('blob'));
    $('#toast').hidden = true;
    if (ntA) return true; // v160: Nachtrag, weiter in nachtrag.js
    if (zugesagt(w.status) && uaOffen0(w)) await unterschriftDa(w, list, 'ipad'); // v151: Zusage mündlich, jetzt unterschrieben
    await neuZeichnen(w);
    if (norm(w.status) === 'angebot') {
      const v = await sheet('Auftrag ist unterschrieben', [{ label: 'Jetzt als zugesagt markieren', sub: 'Weiter mit Auftragsbestätigung und Einplanen', icon: icon('check'), value: 'ja' }, { label: 'Später', icon: icon('x'), value: '' }]);
      if (v === 'ja') $('[data-st="geplant"]')?.click();
    }
  }
  // ---------- Versandweg (Runde 15, A5): an der Fassung (fassung.weg) und im Verlauf, für die Zeitleiste ----------
  const WEGE = [['mail', 'per Mail'], ['whatsapp', 'per WhatsApp'], ['druck', 'ausgedruckt'], ['persoenlich', 'persönlich oder mündlich']];
  const wegText = (v) => WEGE.find(([k]) => k === v)?.[1] || '';
  /** Nach dem Teilen: Am PC ist der Weg bekannt (Mail), sonst einmal fragen. '' = nicht angegeben. */
  async function wegFragen(erg) {
    if (erg?.weg === 'mail') return 'mail';
    const v = await sheet('Wie hat der Kunde das Angebot bekommen?', WEGE.map(([value, label]) => ({ label: label.replace(/^per /, ''), value, icon: icon({ mail: 'mail', whatsapp: 'phone', druck: 'file', persoenlich: 'user' }[value]) })));
    return v || '';
  }
  // ---------- Prüfung vor dem Versand (Runde 15, A1) ----------
  // Harte Sperre nur, solange eine zählende Position 0 € hat (Bedarf, Alternative und kostenlos ausgenommen).
  // Alles andere ist eine stille Liste mit „Trotzdem senden“.
  function versandStand(w, list, { mail = true } = {}) {
    const A = window.Angebot._intern, kd = w.kundeId ? Kunden.byId(w.kundeId) : null;
    const fmtNum = (x, d) => (+x || 0).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
    const sperre = [], hinweise = [];
    let geschaetzt = 0;
    for (const r of list.filter((x) => x.angebot?.positionen?.length)) {
      for (const z of A.summen(r.angebot.positionen, r.angebot.kalk).zeilen) {
        if (z.zaehlt !== false && z.art !== 'kostenlos' && !(z.ep > 0)) sperre.push(`${raumTitel(r)}: ${z.it?.text || 'Position'}`);
        if (z.lohnG) geschaetzt++;
      }
    }
    const post = kd ? Kunden.postanschrift(kd) : null;
    const adr = post || [w.customer, ...String(w.address || '').split(/\s*,\s*|\n/)];
    if (!adr.some((l) => /\b\d{4,5}\b/.test(String(l || '')))) hinweise.push('Anschrift des Kunden fehlt (keine Postleitzahl).');
    if (mail && !(kd && Kunden.angebotMail(kd))) hinweise.push('E-Mail-Adresse für das Angebot fehlt.');
    if (window.Kalk) {
      const K = Kalk.kennzahlen(w, list);
      if (K.unter) hinweise.push(`Marge ${fmtNum(K.marge, 1)} % liegt unter der Mindestmarge von ${fmtNum(K.min, 0)} %.`);
      for (const [g, o] of Object.entries(K.gewerke || {})) if (o.unter && !K.unter) hinweise.push(`${g}: Marge unter der Mindestmarge.`);
      if (K.vorl > 0) hinweise.push(`${K.vorl} ${K.vorl === 1 ? 'Position hat' : 'Positionen haben'} nur einen vorläufigen Preis (Sub angefragt).`);
      const zs = Kalk.zielStand(w, list);
      if (zs && Math.abs(zs.diff) >= 0.05) hinweise.push(`Zielpreis nicht mehr erreicht (${zs.diff > 0 ? '+' : '-'}${fmtNum(Math.abs(zs.diff), 2)} €).`);
    }
    for (const h of window.Kalk?.plausi?.(w, list) || []) hinweise.push(h);
    if (geschaetzt && A.privatArt(kd)) hinweise.push(`Lohnanteil bei ${geschaetzt} ${geschaetzt === 1 ? 'Position' : 'Positionen'} nur geschätzt (in der Position bestätigen).`);
    let ku = { n: 0, angefragt: 0, ohneEk: 0, vorschlag: 'bindend' }; try { ku = kalkUnsicher(w, list); } catch (e) { console.warn('Kalkulation sicher/unsicher', e); }
    return { sperre, hinweise, ku };
  }
  /** Vor Senden, „Als versendet markieren“ und Gesamtangebot: true = weiter. */
  function versandPruefen(w, list, opt = {}) {
    const { sperre, hinweise, ku } = versandStand(w, list, opt);
    // v151 (A2): Zeile „Kalkulation: sicher / unsicher“ wählt bindend oder freibleibend. Fenster auch ohne Hinweise, wenn DOM „unsicher“ vorschlägt und noch nichts gewählt ist.
    const aA = window.AngebotDaten?.aktivSync?.(w), gesetzt = aA?.bindung === 'bindend' || aA?.bindung === 'freibleibend' ? aA.bindung : '';
    if (!sperre.length && !hinweise.length && !(ku.vorschlag === 'freibleibend' && !gesetzt)) return Promise.resolve(true);
    let bwahl = gesetzt || (ku.vorschlag === 'freibleibend' ? 'freibleibend' : window.Angebot._intern.bindungVon(w));
    const kuText = ku.n ? `DOM schlägt „unsicher“ vor: ${[ku.angefragt ? `${ku.angefragt} ${ku.angefragt === 1 ? 'Position' : 'Positionen'} mit nur angefragtem Sub-Preis` : '', ku.ohneEk ? `${ku.ohneEk} ${ku.ohneEk === 1 ? 'Position' : 'Positionen'} ohne Einkaufspreis` : ''].filter(Boolean).join(', ')}.` : '';
    return new Promise((res) => {
      const bg = document.createElement('div');
      bg.className = 'sheet-bg';
      bg.innerHTML = `<div class="sheet vp-sheet" role="dialog" aria-label="Vor dem Versand"><div class="sheet-h"><b>${sperre.length ? 'Noch nicht versandbereit' : 'Vor dem Versand'}</b><button class="icon-btn" data-zu aria-label="Schließen">${icon('x')}</button></div>
        <div style="padding:0 16px 16px">
        ${sperre.length ? `<p class="hint" style="margin-top:0">Diese Positionen haben noch keinen Preis. Bitte Preis eintragen oder als Bedarf, Alternative oder kostenlos kennzeichnen:</p><ul class="wf-o vp-sperre">${sperre.slice(0, 12).map((s) => `<li>${esc(s)}</li>`).join('')}${sperre.length > 12 ? `<li>und ${sperre.length - 12} weitere</li>` : ''}</ul>` : ''}
        ${hinweise.length ? `<p class="hint" ${sperre.length ? '' : 'style="margin-top:0"'}>${sperre.length ? 'Außerdem:' : 'Bitte kurz prüfen:'}</p><ul class="wf-o vp-hinweise">${hinweise.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
        ${sperre.length ? '' : `<div class="vp-bind"><span>Kalkulation</span><div class="seg">${[['bindend', 'sicher'], ['freibleibend', 'unsicher']].map(([k, n]) => `<button type="button" data-vpb="${k}" class="${bwahl === k ? 'on' : ''}">${n}</button>`).join('')}</div></div>
        <p class="hint vp-bind-h">Sicher: Das Angebot ist bindend (Baustein „Preisbindung“). Unsicher: Das Angebot ist freibleibend, der Vertrag kommt erst mit unserer Auftragsbestätigung zustande (Baustein „Freibleibendes Angebot“).${kuText ? ' ' + esc(kuText) : ''}</p>`}
        ${sperre.length ? `<button class="btn block" data-zu style="margin-top:12px">Zurück zum Angebot</button>`
        : `<button class="btn block" id="vpOk" style="margin-top:12px">${icon('mail')} ${hinweise.length ? 'Trotzdem senden' : 'Weiter'}</button><button class="btn secondary block" data-zu style="margin-top:8px">Zurück zum Angebot</button>`}
        </div></div>`;
      document.body.appendChild(bg);
      requestAnimationFrame(() => bg.classList.add('on'));
      const zu = (v) => { bg.remove(); res(v); };
      bg.onclick = (e) => { if (e.target === bg || e.target.closest('[data-zu]')) zu(false); };
      $$('[data-vpb]', bg).forEach((b) => (b.onclick = () => { bwahl = b.dataset.vpb; $$('[data-vpb]', bg).forEach((x) => x.classList.toggle('on', x === b)); }));
      if ($('#vpOk', bg)) $('#vpOk', bg).onclick = async () => {
        try { if (aA && aA.bindung !== bwahl) await window.Angebot._intern.bindungSetzen(w, bwahl, aA); } catch (e) { console.warn('Bindung', e); }
        zu(true);
      };
    });
  }
  /** Angebot ohne Teilen-Menü als verschickt festhalten (z. B. ausgedruckt): PDF ablegen, sperren, Nachfassen läuft ab dem Datum. */
  async function alsVersendet(w, list) {
    if (gesperrt(w)) return gesperrtFrage(w);
    if (!(await versandPruefen(w, list, { mail: false }))) return;
    const dw = await datumFrage('Als versendet markieren', 'Wann hat der Kunde das Angebot bekommen, z. B. ausgedruckt oder persönlich übergeben? Danach ist es gesperrt, und das Nachfassen läuft ab diesem Tag.', 'Als versendet markieren', true);
    const datum = dw?.datum;
    if (!datum) return;
    if (w.isNew) { delete w.isNew; await save(w); }
    const r = await angebotDateien(w, list, { final: true });
    if (!r) return;
    state.wohnung = w;
    await dokMerken([r.files[0]]);
    await angebotMerken(w.id, r.ang.doc, r.ang.name);
    await angebotVersendet(w.id, datum, dw.weg);
    neuZeichnen(w);
  }
  /** Verschicktes Angebot nochmal senden: dasselbe PDF (gleiche Nummer, gleiches Datum). Ändert nichts am Stand. */
  async function angebotNochmal(w) {
    const data = await kvGet('angpdf:' + w.id);
    if (!data) return toast('Das PDF ist auf diesem Gerät noch nicht da. Bitte kurz warten (Cloud-Abgleich).', 4000);
    const name = w.angebotPdf?.name || 'Angebot.pdf';
    const f = new File([await (await fetch(data)).blob()], name, { type: 'application/pdf' });
    try { await navigator.share({ files: [f], title: name, ohneDialog: true }); toast('Gesendet. Nummer und Datum sind dieselben wie beim ersten Mal.'); }
    catch (e) { if (e.name !== 'AbortError') toast('Senden nicht möglich: ' + e.message, 4000); }
  }
  /** Auftragsbestätigung: das abgelegte PDF (w.auftragsbestaetigung.dokId). */
  const abDok = (w) => { const ab = w.auftragsbestaetigung; return (w.dokumente || []).find((x) => x.key === ab?.dokId || x.id === ab?.dokId) || (w.dokumente || []).find((x) => x.art === 'auftragsbestaetigung') || null; };
  async function abSenden(w) {
    const d = abDok(w), data = d && (await kvGet(d.key));
    if (!data) return toast('Die Auftragsbestätigung ist auf diesem Gerät noch nicht da.', 4000);
    const f = new File([await (await fetch(data)).blob()], d.name, { type: 'application/pdf' });
    try {
      await navigator.share({ files: [f], title: d.name, ohneDialog: true });
      const ab = (w.auftragsbestaetigung ??= { t: d.t, nr: '', dokId: d.key, gesendetAm: '' });
      if (!ab.gesendetAm) { ab.gesendetAm = heuteIso(); await save(w); }
      await todoZu(`ab:${w.id}`);
      toast('Auftragsbestätigung gesendet');
      neuZeichnen(w);
    } catch (e) { if (e.name !== 'AbortError') toast('Senden nicht möglich: ' + e.message, 4000); }
  }
  /** Auftragsbestätigung im Projekt: ansehen, (nochmal) senden, als versendet markieren. Gibt es noch keine, wird sie erstellt. */
  async function abMenue(w, list) {
    const d = abDok(w);
    if (!d) {
      if (!confirm('Auftragsbestätigung jetzt erstellen? Sie wird wie das Angebot gebaut und im Projekt abgelegt.')) return;
      let datei = null;
      try { datei = await auftragsbestaetigung(w, list); } catch (e) { console.error(e); $('#toast').hidden = true; return toast('Die Auftragsbestätigung ging nicht: ' + e.message, 6000); }
      if (!datei) return toast('Es gibt kein Angebot mit Positionen.', 4000);
      await neuZeichnen(w);
      return pdfAnsicht(datei, datei.name);
    }
    const ab = w.auftragsbestaetigung || {};
    const v = await sheet(`Auftragsbestätigung${ab.nr ? ' Nr. ' + ab.nr : ''}`, [
      { label: 'Ansehen', sub: ab.gesendetAm ? `Gesendet am ${datumText(ab.gesendetAm)}` : 'Noch nicht gesendet', icon: icon('eye'), value: 'zeigen' },
      { label: ab.gesendetAm ? 'Nochmal senden' : 'Senden', sub: 'Dasselbe PDF, gleiche Nummer, gleiches Datum', icon: icon('mail'), value: 'senden' },
      ...(ab.gesendetAm ? [] : [{ label: 'Als versendet markieren', sub: 'z. B. ausgedruckt oder persönlich übergeben', icon: icon('check'), value: 'markieren' }]),
    ]);
    if (v === 'zeigen') return dateiZeigen(await kvGet(d.key), { name: d.name, typ: 'application/pdf' });
    if (v === 'senden') return abSenden(w);
    if (v === 'markieren') {
      const datum = await datumFrage('Als versendet markieren', 'Wann hat der Kunde die Auftragsbestätigung bekommen?');
      if (!datum) return;
      w.auftragsbestaetigung = { ...(w.auftragsbestaetigung || { t: d.t, nr: '', dokId: d.key }), gesendetAm: datum };
      await save(w);
      await todoZu(`ab:${w.id}`);
      toast(`Als versendet markiert (${datumText(datum)})`);
      neuZeichnen(w);
    }
  }
  // ---------- Verschickte Angebote sind gesperrt (Wunsch Felix) ----------
  // Ein gespeichertes und verschicktes Angebot bleibt unverändert. Zum Ändern wird es kopiert und bekommt eine neue Nummer.
  // Ältere Aufträge (vor Version 75): gesperrt, wenn das verschickte PDF da ist und der Auftrag verschickt oder zugesagt ist.
  const nrAusPdf = (w) => (String(w.angebotPdf?.name || '').match(/^Angebot_([^_]+)/) || [])[1] || w.gesamtAngebot?.nr || '';
  const gesperrt = (w) => { const a = w && AngebotDaten.aktivSync(w); return a ? a.status !== 'entwurf' : gesperrtAlt(w); };
  const gesperrtAlt = (w) => !!w && (!!w.angebotGesperrt || (!w.angebotFrei && !!w.angebotPdf && !w.angebotPdf.extern && (norm(w.status) === 'angebot' || zugesagt(w.status))));
  const sperrInfo = (w) => { const a = AngebotDaten.aktivSync(w), f = a?.fassungen.at(-1); return a ? { nr: angNr(w) || nrAusPdf(w), t: f?.t || w.angebotPdf?.t || 0 } : w.angebotGesperrt || { nr: nrAusPdf(w), t: w.angebotPdf?.t || 0 }; };
  async function gesperrtFrage(w) {
    const g = sperrInfo(w);
    const v = await sheet(`Angebot${g.nr ? ' Nr. ' + g.nr : ''} ist verschickt`, [
      { label: 'Verschicktes Angebot ansehen', sub: 'So, wie es der Kunde bekommen hat', icon: icon('eye'), value: 'zeigen' },
      { label: 'Ändern: neue Fassung anlegen', sub: 'Gleiche Nummer mit dem nächsten Buchstaben (z. B. 01A wird 01B). Das verschickte bleibt unverändert gespeichert.', icon: icon('edit'), value: 'kopie' },
    ]);
    if (v === 'zeigen') return dateiZeigen(await kvGet('angpdf:' + w.id), w.angebotPdf || { name: 'Angebot.pdf', typ: 'application/pdf' });
    if (v === 'kopie') return angebotKopieren(w);
  }
  /** Verschicktes Angebot ändern: neue Fassung mit gleicher Nummer und nächstem Buchstaben (seit v110, vorher Kopie mit neuer Nummer). */
  async function angebotKopieren(w) {
    const alt = sperrInfo(w);
    const a0 = await AngebotDaten.aktiv(w);
    const naechster = String.fromCharCode((a0?.buchstabe || 'A').charCodeAt(0) + 1);
    const neuNr = alt.nr ? alt.nr.replace(/[A-Z]$/, '') + naechster : '';
    if (!confirm(`Neue Fassung von Angebot ${alt.nr || ''} anlegen?\n\nSie bekommt die Nummer ${neuNr || 'mit dem nächsten Buchstaben'} und lässt sich bearbeiten. Die verschickte Fassung bleibt unverändert gespeichert und steht bei den Angeboten unter „Frühere Fassungen“.`)) return;
    await pdfInDokumente(w);
    (w.angebotArchiv ??= []).push({ nr: alt.nr, t: alt.t || Date.now(), name: w.angebotPdf?.name || '' });
    await AngebotDaten.neueFassung(w);
    const list = await raeume(w);
    for (const r of list) if (r.angebot?.versionen) { r.angebot.versionen = []; await saveProject(r); }
    w.gesamtAngebot = { ...(w.gesamtAngebot || {}), versionen: [] };
    delete w.angebotGesperrt; w.angebotFrei = true; w.angebotKopieVon = alt.nr;
    if (norm(w.status) === 'abgesagt') todoZu('absageWv:' + w.id);
    if (['angebot', 'abgesagt'].includes(norm(w.status))) { w.status = 'entwurf'; (w.verlauf ??= []).push({ st: 'entwurf', t: Date.now() }); }
    reiterWahl.delete(w.id); schrittWahl.delete(w.id);
    await save(w);
    const nr = angNr(w);
    toast(`Neue Fassung ${nr} angelegt. Jetzt ändern, ansehen und senden.`, 5000);
    if (state.wohnung?.id === w.id) { state.wohnung = w; state.project = null; view(); window.scrollTo(0, 0); }
  }
  /** Angebot als PDF bauen (ein Raum oder alle Räume), dazu die Kundenmappe, falls visualisiert: { ang, files }. */
  async function angebotDateien(w, list, opt = {}) {
    const A = window.Angebot._intern;
    await A.preisliste();
    const mitPos = list.filter((r) => r.angebot?.positionen?.length);
    if (!mitPos.length) { toast('Bitte zuerst das Angebot ausarbeiten.'); return null; }
    toast('Angebot wird erstellt …', 15000);
    let ang;
    const po = { final: opt.final, ...(opt.unterschrift ? { unterschrift: opt.unterschrift } : {}), ...(opt.datum ? { datum: opt.datum } : {}) };
    if (mitPos.length > 1) ang = await gesamtDoc(w, mitPos, po);
    else {
      const r = mitPos[0];
      Object.assign(r, { customer: w.customer, address: w.address, kundeId: w.kundeId, projektNr: w.nr || '' });
      A.init(r);
      const doc = await A.baueAngebotPdf(r, po);
      await saveProject(r);
      ang = { doc, syn: r, name: `Angebot_${r.angebot.nr}_${(w.customer || 'Kunde').replace(/[^\wäöüÄÖÜß-]+/g, '_')}.pdf` };
    }
    const files = [new File([ang.doc.output('blob')], ang.name, { type: 'application/pdf' })];
    const sel = list.filter(hasAnyResult).map((r) => ({ r, v: wahl(w, r) })).filter((x) => x.v !== '')
      .map(({ r, v }) => ({ r, pkgs: (v === 'alle' ? PKG_IDS.filter((id) => done(r, id)) : [v]).map((id) => pkgOf(r, id)).filter(Boolean) })).filter((x) => x.pkgs.length);
    if (sel.length && window.Mappe) {
      const md = await window.Mappe.baueKunde(w, sel);
      files.push(new File([md.output('blob')], `Kundenmappe_${window.Mappe.fileSafe(w.customer)}.pdf`, { type: 'application/pdf' }));
    }
    $('#toast').hidden = true;
    return { ang, files };
  }
  /** „Speichern“: PDF beim Auftrag (Kunde, Objekt) unter „Dokumente“ ablegen und ansehen. Nichts wird verschickt. */
  async function angebotSpeichern(w, list) {
    if (gesperrt(w)) return gesperrtFrage(w);
    if (w.isNew) { delete w.isNew; await save(w); }
    const r = await angebotDateien(w, list);
    if (!r) return;
    state.wohnung = w;
    await dokMerken(r.files);
    toast('Gespeichert. Das Angebot liegt jetzt im Reiter „Angebote“, dort wird es verschickt.', 4500);
    reiterSetzen(w, 'angebote'); await view(); window.scrollTo(0, 0);
    pdfAnsicht(r.files[0], r.files[0].name);
  }
  /** B4: ein Angebot über alle Räume. Baut aus den Raum-Angeboten ein gemeinsames und nutzt das normale Angebots-PDF. */
  async function gesamtAngebot(w, raeume) {
    if (gesperrt(w)) return gesperrtFrage(w);
    if (!(await versandPruefen(w, raeume))) return;
    toast('Gesamtangebot wird erstellt …', 8000);
    const { doc, name, syn } = await gesamtDoc(w, raeume, { final: true });
    const A = window.Angebot._intern;
    const blob = doc.output('blob'), file = new File([blob], name, { type: 'application/pdf' });
    $('#toast').hidden = true;
    const VM = A.versandMeta(syn, w);
    if (navigator.canShare?.({ files: [file] })) { try { const erg = await navigator.share({ files: [file], title: VM.betreff, text: VM.text }); const weg = await wegFragen(erg); await angebotMerken(w.id, doc, name); await angebotVersendet(w.id, '', weg); return neuZeichnen(w); } catch (e) { if (e.name === 'AbortError') return neuZeichnen(w); } }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    await angebotMerken(w.id, doc, name); await angebotVersendet(w.id); neuZeichnen(w);
  }
  /** PDF des Gesamtangebots über mehrere Räume: { doc, name, syn }. */
  async function gesamtDoc(w, raeume, opt = {}) {
    const A = window.Angebot._intern;
    await A.preisliste();
    const erst = raeume[0], mehrere = new Set(raeume.map((r) => r.room)).size > 1;
    const allg = new Map(), pos = [];
    const PL = await A.preisliste();
    // Preise je Raum (Nachkalkulation, eigene Einzelpreise) ins Gesamtangebot übernehmen
    // P8: Verkaufspreis je Zeile aus ihrem Bereich (Aufschläge, Gewerk, Zeile, Partner) fest übernehmen
    const mitPreis = (x, r, z) => (z && z.ep > 0 && !(x.epFix > 0) ? { ...x, epFix: z.ep } : x);
    for (const r of raeume) for (const [i, x0] of r.angebot.positionen.entries()) {
      const x = mitPreis(x0, r, A.summen(r.angebot.positionen, r.angebot.kalk).zeilen.find((z) => z.i === i));
      if (!x.raum) { const v = allg.get(x.nr); if (!v || v.menge < x.menge) allg.set(x.nr, { ...x }); continue; } // Allgemeines (z. B. Baustelleneinrichtung) nur einmal
      pos.push({ ...x, raum: mehrere ? `${r.room || 'Raum'}: ${x.raum}` : x.raum, _dar: r.angebot.darstellung || '', _darG: r.angebot.darstellungGewerk || null });
    }
    w.gesamtAngebot ??= {};
    w.gesamtAngebot.nr = angNr(w) || w.gesamtAngebot.nr || await A.naechsteNummer();
    const g = w.gesamtAngebot;
    const syn = { ...erst, _gesamt: true, id: 'gesamt-' + w.id, wohnungId: w.id, customer: w.customer, address: w.address, kundeId: w.kundeId, projektNr: w.nr || '',
      photos: [], results: {}, aufmass: { ...(erst.aufmass || {}), raeume: raeume.flatMap((r) => (r.aufmass?.raeume || []).map((a) => ({ ...a, name: mehrere ? `${r.room || 'Raum'}: ${a.name}` : a.name }))) },
      angebot: { ...erst.angebot, nr: g.nr, versionen: g.versionen || [], titel: g.titel || `Sanierung ${w.titel || raeume.map((r) => r.room).join(', ')}`, positionen: [...allg.values(), ...pos], mitBild: false } };
    const ent = AngebotDaten.aktivSync(w);
    if (ent) Object.defineProperty(syn, AngebotDaten.REF, { value: ent, enumerable: false });
    const doc = await A.baueAngebotPdf(syn, opt);
    g.versionen = syn.angebot.versionen; await save(w);
    const name = `Angebot_${g.nr}_${(w.customer || 'Kunde').replace(/[^\wäöüÄÖÜß-]+/g, '_')}.pdf`;
    return { doc, name, syn };
  }
  const nachfassen = () => +vorgabe('nachfassenTage') || 7;
  // ---------- Version 141: Nachfassen nach Angebotsgröße, Verfasser ----------
  /** Tage bis zum Nachfassen nach Größe (netto nach Nachlass): klein, mittel (nachfassenTage), groß. */
  function nachfassStaffel(netto) {
    const n = +netto || 0;
    if (n < (+vorgabe('nachfassKleinBis') || 0)) return +vorgabe('nachfassKleinTage') || nachfassen();
    if (n <= (+vorgabe('nachfassMittelBis') || Infinity)) return nachfassen();
    return +vorgabe('nachfassGrossTage') || nachfassen();
  }
  /** Tage bis zum Nachfassen für einen Vorgang (w.nachfass = { tage, netto, am }) oder einen Eintrag aus projectIndex (nachfTage).
   *  Eigene Tage am Angebot gehen vor, sonst Staffel nach Größe, ohne bekannte Größe die alte feste Zahl. */
  function nachfassTage(x) {
    if (!x) return nachfassen();
    const nf = x.nachfass;
    if (+nf?.tage > 0) return +nf.tage;
    if (nf && typeof nf.netto === 'number') return nachfassStaffel(nf.netto);
    if (+x.nachfTage > 0) return +x.nachfTage;
    return nachfassen();
  }
  /** Tag, an dem nachgefasst wird ('JJJJ-MM-TT'), oder ''. */
  function nachfassFaellig(x) {
    if (!x?.versendetAm) return '';
    const wieder = nachfassStand(x).wieder; if (wieder) return wieder; // nach „Nachgefasst“ (v142): der eingetragene Tag
    const d = new Date(x.versendetAm + 'T12:00'); d.setDate(d.getDate() + nachfassTage(x));
    return d.toISOString().slice(0, 10);
  }
  /** Tage seit dem Nachfass-Tag (0 = heute fällig, negativ = noch nicht fällig). */
  const nachfassUeber = (x) => { const f = nachfassFaellig(x); return f ? seitTagen(f) : seitTagen(x?.versendetAm) - nachfassTage(x); };
  /** Größe des verschickten Angebots merken (beim Versand, sonst nachträglich beim nächsten Speichern). */
  function nachfassMerken(w, list) {
    if (norm(w.status) !== 'angebot' || !w.versendetAm || !window.Kalk) return;
    if (w.nachfass && typeof w.nachfass.netto === 'number' && w.nachfass.am === w.versendetAm) return;
    try { w.nachfass = { ...(w.nachfass || {}), netto: Kalk.gesamt(w, list).netto || 0, am: w.versendetAm }; return true; } catch (e) { console.warn('Nachfassen', e); }
  }
  /** Verfasser des aktiven Angebots (Name, wie im PDF). */
  function verfasserVon(w, list) {
    const A = window.Angebot?._intern; if (!A) return '';
    try { return A.einePerson(kopfVon(w, list).anspr) || A.ansprechpartner()[0] || ''; } catch { return ''; }
  }
  /** Name → Team-ID (Kalender.team), '' wenn unbekannt. Ganzer Name, sonst Vorname. */
  function teamIdVon(name) {
    const n = String(name || '').trim().toLowerCase(); if (!n) return '';
    const team = window.Kalender?.team?.() || [];
    const voll = (t) => String(t.name || '').trim().toLowerCase();
    const p = team.find((t) => voll(t) === n) || team.find((t) => voll(t).split(/\s+/)[0] === n.split(/\s+/)[0]);
    return p?.id || '';
  }
  /** Sieht der Besitzer dieses Geräts das Nachfassen (Heute)? Gerät für beide oder Verfasser unbekannt: ja. */
  function nachfassFuerMich(x) {
    const ich = window.Kalender?.wer?.() || '';
    const id = x?.verfasserId || teamIdVon(x?.verfasser);
    return !ich || !id || id === ich;
  }
  /** Feld „Nachfassen nach … Tagen“ am verschickten Angebot (leer = nach Größe). */
  function nachfassFeld(w) {
    const eigen = +w.nachfass?.tage > 0 ? +w.nachfass.tage : '';
    const mitNetto = w.nachfass && typeof w.nachfass.netto === 'number';
    const staffel = mitNetto ? nachfassStaffel(w.nachfass.netto) : nachfassen();
    return `<label class="stk-feld nf-feld">${icon('phone')}<span>Nachfassen nach</span><input type="number" min="1" step="1" inputmode="numeric" data-nachf value="${eigen}" placeholder="${staffel}" style="max-width:80px"><span>Tagen</span></label>
      <p class="hint" style="margin:0 0 8px">${eigen ? `Eigene Frist für dieses Angebot. Leer = nach Größe (${staffel} Tage).` : `Nach Größe des Angebots${mitNetto ? ` (${esc(eur2(w.nachfass.netto))} netto)` : ''}: ${staffel} Tage.`} Nachfassen am ${esc(datumText(nachfassFaellig(w)))}.</p>`;
  }
  // ---------- Version 142: Nachgefasst, keine Rückmeldung ----------
  // w.nachfass.log = [{ id, t, wer (Team-ID), erreicht, notiz, wieder (JJJJ-MM-TT), am (Versanddatum der Fassung) }]. Es zählen nur Einträge der
  // aktuellen Fassung (am === versendetAm). projectIndex trägt nachfWieder, nachfZuletzt, nachfNicht, nachfAm (Fälligkeit, auch für die Mitteilung).
  const nfLogAlle = (w) => (Array.isArray(w?.nachfass?.log) ? w.nachfass.log : []);
  const nachfassLog = (w) => nfLogAlle(w).filter((e) => e && e.am === w.versendetAm);
  const tagKurz = (iso) => new Date(iso + 'T12:00').toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' });
  const zuletztText = (e) => `${e.erreicht ? 'erreicht' : 'nicht erreicht'} am ${tagKurz(new Date(e.t).toISOString().slice(0, 10))}${e.notiz ? `: „${e.notiz}“` : ''}`;
  /** Stand des Nachfassens für einen Vorgang oder einen Index-Eintrag: { wieder, letzter, zuletzt (Text), nicht (hintereinander nicht erreicht) }. */
  function nachfassStand(x) {
    if (!x) return { wieder: '', letzter: null, zuletzt: '', nicht: 0 };
    if (!x.nachfass) return { wieder: x.nachfWieder || '', letzter: null, zuletzt: x.nachfZuletzt || '', nicht: +x.nachfNicht || 0 };
    const log = nachfassLog(x), l = log[log.length - 1] || null;
    let nicht = 0; for (let i = log.length - 1; i >= 0 && log[i].erreicht === false; i--) nicht++;
    return { wieder: l?.wieder || '', letzter: l, zuletzt: l ? zuletztText(l) : '', nicht };
  }
  /** Stiller Vorschlag „Absagen, keine Rückmeldung“ (nie automatisch). */
  const nachfassVorschlag = (x) => nachfassStand(x).nicht >= (+vorgabe('nachfassAbsageNach') || 2);
  function nachfassIndex(w) {
    if (norm(w.status) !== 'angebot' || !w.versendetAm) return {};
    const s = nachfassStand(w);
    return { nachfWieder: s.wieder, nachfZuletzt: s.zuletzt, nachfNicht: s.nicht, nachfAm: nachfassFaellig(w) };
  }
  /** Hinweis, „Zuletzt …“, Knopf „Nachgefasst“ und Vorschlag beim verschickten Angebot. */
  function nachfassBlock(w) {
    const u = nachfassUeber(w), s = nachfassStand(w);
    return `${u >= 0 ? `<p class="stk-tipp warn">${icon('phone')} Seit ${seitTagen(w.versendetAm)} Tagen beim Kunden. Zeit zum Nachfassen.</p>` : ''}
      ${s.letzter ? `<p class="hint nf-zul">Zuletzt ${esc(s.zuletzt)}${u < 0 ? ` · nächstes Mal am ${esc(datumText(nachfassFaellig(w)))}` : ''}</p>` : ''}
      <div class="stk-2 nf-knoepfe"><button type="button" class="btn secondary nf-knopf" data-nfg>${icon('phone')} Nachgefasst</button><button type="button" class="btn secondary" data-nfmsg>${icon('mail')} Nachricht schicken</button></div>
      ${nachfassVorschlag(w) ? `<div class="stk-tipp nf-vor"><span>${s.nicht} mal nicht erreicht. Absagen, Grund: ${esc(vorgabe('nachfassAbsageGrund') || 'Keine Rückmeldung')}?</span><button type="button" class="btn secondary small" data-nfabs>Absagen</button></div>` : ''}`;
  }
  /** Offene Nachfass-To-dos eines Vorgangs erledigen. */
  async function nachfassTodosZu(wid) {
    if (!window.Todos) return;
    try { await Todos.laden(); for (const t of Todos.liste()) if (!t.erledigt && String(t.schluessel || '').startsWith(`nachfass:${wid}:`)) await Todos.erledigen(t.id); } catch (e) { console.warn('Nachfassen', e); }
  }
  /** „Nachgefasst“: erreicht / nicht erreicht, kurze Notiz (Tastatur-Mikrofon, mit KI aufgeräumt), wieder in … Tagen.
   *  Schreibt w.nachfass.log, die Zeitleiste beim Kunden (art 'anruf') und das nächste Nachfass-To-do. fertig() nach dem Speichern. */
  async function nachgefasst(wid, fertig) {
    const w = state.wohnung?.id === wid ? state.wohnung : await kvGet(key(wid)); if (!w) return; // offener Vorgang: dasselbe Objekt, sonst überschreibt ein späteres Speichern den Eintrag
    const k = Kunden.byId(w.kundeId), s = nachfassStand(w), n0 = nachfassTage(w);
    const kname = Kunden.name(k) || w.customer || '';
    const r = await new Promise((res) => {
      const el = document.createElement('div'); el.className = 'sheet-bg fest';
      el.innerHTML = `<div class="sheet nf-sheet" role="dialog" aria-label="Nachgefasst"><div class="sheet-h"><b>Nachgefasst${kname ? ': ' + esc(kname) : ''}</b><button class="icon-btn" data-x aria-label="Schließen">${icon('x')}</button></div>
        <div class="nf-body">
          <p class="hint" style="margin-top:0">${esc(w.titel || 'Angebot')}${w.versendetAm ? ` · verschickt am ${esc(datumText(w.versendetAm))}` : ''}</p>
          ${s.letzter ? `<p class="nf-zul"><b>Zuletzt</b> ${esc(s.zuletzt)}</p>` : ''}
          <div class="seg2 full nf-erg"><button type="button" data-nferg="1">Kunde erreicht</button><button type="button" data-nferg="0">Nicht erreicht</button></div>
          <label for="nfNotiz">Kurze Notiz</label>
          <textarea id="nfNotiz" rows="3" data-frei placeholder="Was hat der Kunde gesagt? Tippen oder das Mikrofon der Tastatur nehmen."></textarea>
          <label class="stk-feld nf-feld"><span>Wieder nachfassen in</span><input type="number" min="1" step="1" inputmode="numeric" id="nfTage" value="${n0}"><span>Tagen</span></label>
          <button type="button" class="btn block" id="nfOk" disabled>Speichern</button>
          <button type="button" class="link-add nf-msg" id="nfMsg">${icon('mail')} Nachricht schicken (Mail, WhatsApp oder Brief)</button>
        </div></div>`;
      let erreicht = null;
      const close = (v) => { el.classList.remove('on'); setTimeout(() => el.remove(), 180); res(v); };
      el.onclick = (e) => { if (e.target === el || e.target.closest('[data-x]')) close(null); };
      $$('[data-nferg]', el).forEach((b) => (b.onclick = () => { erreicht = b.dataset.nferg === '1'; $$('[data-nferg]', el).forEach((x) => x.classList.toggle('on', x === b)); $('#nfOk', el).disabled = false; }));
      $('#nfMsg', el).onclick = () => nachfassNachricht(w.id);
      $('#nfOk', el).onclick = () => { if (erreicht === null) return; close({ erreicht, notiz: $('#nfNotiz', el).value.trim(), tage: Math.max(1, Math.round(+$('#nfTage', el).value) || n0) }); };
      document.body.appendChild(el);
      requestAnimationFrame(() => el.classList.add('on'));
    });
    if (!r) return;
    let notiz = r.notiz;
    if (notiz && state.settings.apiKey && typeof geminiText === 'function') {
      toast('Wird gelesen …', 2500);
      try { const t = String(await geminiText([{ text: `${vorgabe('promptNachgefasst')}\n\nNote:\n${notiz}` }]) || '').trim(); if (t) notiz = t.replace(/^["„“]+|["„“]+$/g, '').trim(); } catch (e) { console.warn('Nachgefasst', e); }
    }
    const d = new Date(heuteIso() + 'T12:00'); d.setDate(d.getDate() + r.tage);
    const wieder = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const e = { id: uid(), t: Date.now(), wer: window.Kalender?.wer?.() || '', erreicht: r.erreicht, notiz, wieder, am: w.versendetAm || '' };
    w.nachfass = { ...(w.nachfass || {}), log: [...nfLogAlle(w), e] };
    await save(w);
    // Zeitleiste beim Kunden
    if (k) {
      const werN = (window.Kalender?.team?.() || []).find((p) => p.id === e.wer)?.name?.split(' ')[0] || '';
      k.zeitleiste = [...(Array.isArray(k.zeitleiste) ? k.zeitleiste : []), { id: uid(), t: e.t, art: 'anruf', text: `Angebot „${w.titel || 'Angebot'}“ nachgefasst: ${r.erreicht ? 'Kunde erreicht' : 'nicht erreicht'}${notiz ? '. ' + notiz : ''}`, wer: werN }];
      await Kunden.speichern(k);
    }
    // Nächstes Nachfass-To-do für den Verfasser, das alte ist erledigt
    await nachfassTodosZu(w.id);
    const list = await raeume(w);
    await window.Todos?.anlegen({ text: `Angebot nachfassen: ${w.titel || 'Angebot'}${kname ? ` (${kname})` : ''}${notiz ? `. Zuletzt: ${notiz}` : r.erreicht ? '' : '. Zuletzt nicht erreicht'}`, faellig: wieder, prio: 'mittel',
      wer: teamIdVon(verfasserVon(w, list)), bezug: { kundeId: w.kundeId || '', vorgangId: w.id }, art: 'nachfass', schluessel: `nachfass:${w.id}:${nfLogAlle(w).length}` });
    toast(`Eingetragen. Wieder nachfassen am ${datumText(wieder)}`);
    await fertig?.();
  }

  // ---------- Version 143: Nachfass-Nachricht, Absage an Subunternehmer (nur per Tipp, Versandweg über Besuch.nachricht) ----------
  const meinName = () => (window.Kalender?.team?.() || []).find((p) => p.id === window.Kalender?.wer?.())?.name || '';
  const firmaName = () => String(window.PL?.einstellungen?.firma || 'Dom Projektmanagement GmbH').split('\n')[0];
  const textVon = (k, werte) => vorgabeText(k, { firma: firmaName(), name: meinName(), ...werte }).replace(/\n\s*\n/g, '\n').trim();
  /** Empfänger beim Nachfassen: Privat der Kunde, Firma der Ansprechpartner, WEG die Person bei der Hausverwaltung (sonst die Hausverwaltung). */
  function nachfassEmpfaenger(k) {
    if (!k) return null;
    const H = Kunden.hvVon(k);
    if (H) return Kunden.person(H, k.hvPersonId) || H;
    if (k.art === 'firma') return Kunden.person(k, k.ansprechId) || k;
    return k;
  }
  /** Bei „Kopieren“ fragen, ob die Nachricht raus ist; sonst zählt der gewählte Weg. */
  const wegGilt = (weg) => weg && (weg !== 'kopie' || confirm('Nachricht verschickt? Dann vermerkt DOM sie.'));
  async function nachfassNachricht(wid) {
    const w = state.wohnung?.id === wid ? state.wohnung : await kvGet(key(wid)); if (!w) return;
    const k = Kunden.byId(w.kundeId); if (!k) return toast('Bitte zuerst einen Kunden zuordnen.');
    const an = nachfassEmpfaenger(k);
    const list = await raeume(w);
    try { await window.Angebot._intern.preisliste(); } catch {}
    const nr = aktNr(w, list) || sperrInfo(w).nr || '';
    const werte = { anrede: Kunden.briefAnrede(k), nr, betreff: w.titel || 'Angebot', datum: w.versendetAm ? datumText(w.versendetAm) : '', verfasser: verfasserVon(w, list) || meinName() };
    const anName = an === k ? Kunden.name(k) : Kunden.personName(an) || Kunden.name(an);
    const weg = await Besuch.nachricht(an, 'Nachfassen' + (anName ? ': ' + anName : ''), textVon('textNachfassMail', werte), textVon('textNachfassBetreff', werte),
      { kurz: textVon('textNachfassWhatsapp', werte), mail: Kunden.angebotMail(k), mailLabel: 'für Angebote', anschrift: Kunden.postanschrift(k) || undefined, datei: `Nachfassen_${nr || w.titel || 'Angebot'}` });
    if (!wegGilt(weg)) return;
    const kk = Kunden.byId(w.kundeId) || k;
    kk.zeitleiste = [...(Array.isArray(kk.zeitleiste) ? kk.zeitleiste : []), { id: uid(), t: Date.now(), art: weg === 'mail' ? 'mail' : 'notiz', text: `Nachfass-Nachricht per ${Besuch.WEG_NAME[weg] || weg} zu Angebot ${nr ? nr + ' ' : ''}„${w.titel || 'Angebot'}“${an !== k && anName ? ' an ' + anName : ''}`, wer: meinName().split(' ')[0] }];
    await Kunden.speichern(kk);
    toast('In der Zeitleiste vermerkt');
  }
  /** Partner mit Preisen in einem Angebot (x.sub.partnerId in allen Bereichen). */
  function subIdsVon(a) {
    const s = new Set();
    for (const b of Object.values(a?.inhalt?.bereiche || {})) for (const x of b?.positionen || []) if (x?.sub?.partnerId) s.add(x.sub.partnerId);
    return s;
  }
  /** Wer bekommt eine Absage? Zusage: angefragte Subs und Subs aus nicht gewählten Angeboten, die im gewählten Angebot nicht vorkommen.
   *  Absage durch den Kunden: alle angefragten und alle mit Preisen in irgendeinem Angebot. → { art: 'zusage'|'absage'|'', subs: [{ partnerId, warum, erledigt }] } */
  async function subAbsageListe(w) {
    const st = norm(w.status);
    const art = ['geplant', ''].includes(st) ? 'zusage' : st === 'abgesagt' ? 'absage' : '';
    if (!art || !window.AngebotDaten) return { art, subs: [] };
    await AngebotDaten.liste(w);
    const alle = AngebotDaten.listeSync(w);
    const gew = art === 'zusage' ? alle.find((a) => a.status === 'zugesagt') || AngebotDaten.aktivSync(w) : null;
    const drin = gew ? subIdsVon(gew) : new Set();
    const ids = new Map();
    for (const q of w.subAnfragen || []) if (q?.partnerId && !ids.has(q.partnerId)) ids.set(q.partnerId, q.art === 'angebot' ? 'um ein Angebot gebeten' : 'zur Info angeschrieben');
    for (const a of alle) if (a !== gew) for (const id of subIdsVon(a)) if (!ids.has(id)) ids.set(id, `Preise im Angebot ${AngebotDaten.nr(a, w)}`);
    const subs = [...ids].filter(([id]) => !drin.has(id) && window.Partner?.byId(id))
      .map(([partnerId, warum]) => ({ partnerId, warum, erledigt: (w.subAbsagen || []).find((x) => x.partnerId === partnerId && x.art === art) || null }));
    return { art, subs };
  }
  /** Karte „Absage an Subunternehmer schicken“ (Projekt Übersicht nach Zusage, Reiter Angebote nach Absage). Bleibt, bis alle geschickt oder „Nicht nötig“. */
  async function subAbsageKarte(el, w) {
    const { art, subs } = await subAbsageListe(w);
    if (!el.isConnected) return;
    if (!subs.some((s) => !s.erledigt)) { el.innerHTML = ''; return; }
    const wegT = (e) => (e.weg === 'keine' ? 'nicht nötig' : `geschickt am ${new Date(e.t).toLocaleDateString('de-DE')} per ${Besuch.WEG_NAME[e.weg] || e.weg}`);
    el.innerHTML = `<div class="card sab-karte">
      <b>Absage an Subunternehmer schicken</b>
      <p class="hint">${art === 'zusage' ? 'Der Kunde hat zugesagt. Diese Subunternehmer waren angefragt oder nur in einem anderen Angebot und sind im gewählten Angebot nicht dabei.' : 'Der Kunde hat abgesagt. Diese Subunternehmer waren angefragt oder haben Preise im Angebot.'} DOM schickt nichts von selbst.</p>
      <ul class="sab-l">${subs.map((s) => { const p = Partner.byId(s.partnerId); return `<li><span class="sab-t"><b>${esc(Partner.titel(p) || 'Partner')}</b><small>${esc(s.warum)}</small></span>
        ${s.erledigt ? `<span class="muted sab-ok">${esc(wegT(s.erledigt))}</span>` : `<button type="button" class="btn secondary small" data-sab="${esc(s.partnerId)}">${icon('mail')} Absage schicken</button>`}</li>`; }).join('')}</ul>
      <button type="button" class="link-add" data-sabnein>${icon('x')} Nicht nötig</button></div>`;
    const fertig = async () => { await save(w); await subAbsageKarte(el, w); };
    $$('[data-sab]', el).forEach((b) => (b.onclick = async () => {
      const p = Partner.byId(b.dataset.sab); if (!p) return;
      const k = Kunden.byId(w.kundeId), o = k && w.objektId ? Kunden.objekt(k, w.objektId) : null;
      const werte = { anrede: p.inhaber.trim() ? `Hallo ${p.inhaber.trim()},` : 'Hallo,', projekt: w.titel || 'Projekt', objekt: Kunden.einzeilig(o?.adresse || w.address || '') };
      const weg = await Besuch.nachricht(p, 'Absage an ' + (Partner.titel(p) || 'Partner'), textVon(art === 'zusage' ? 'textSubAbsageZusage' : 'textSubAbsageKunde', werte), textVon('textSubAbsageBetreff', werte), { datei: `Absage_${w.titel || 'Projekt'}_${Partner.titel(p) || ''}` });
      if (!wegGilt(weg)) return;
      w.subAbsagen = [...(w.subAbsagen || []), { partnerId: p.id, art, t: Date.now(), weg }];
      p.zeitleiste = [...(Array.isArray(p.zeitleiste) ? p.zeitleiste : []), { id: uid(), t: Date.now(), art: weg === 'mail' ? 'mail' : 'notiz', text: `${art === 'zusage' ? 'Absage geschickt (Kunde hat zugesagt, nicht gewählt)' : 'Absage geschickt (Kunde hat abgesagt)'} per ${Besuch.WEG_NAME[weg] || weg}: Projekt „${w.titel || 'Projekt'}“`, wer: meinName().split(' ')[0] }];
      await Partner.speichern(p);
      await fertig();
    }));
    $('[data-sabnein]', el).onclick = async () => {
      const t = Date.now();
      w.subAbsagen = [...(w.subAbsagen || []), ...subs.filter((s) => !s.erledigt).map((s) => ({ partnerId: s.partnerId, art, t, weg: 'keine' }))];
      await fertig();
    };
  }
  const seitTagen = (iso) => (iso ? Math.floor((new Date(heuteIso() + 'T12:00') - new Date(iso + 'T12:00')) / 864e5) : -1);
  const datumText = (iso) => new Date(iso + 'T12:00').toLocaleDateString('de-DE');
  async function dateiZeigen(data, d) {
    if (!data) return toast('Die Datei ist auf diesem Gerät noch nicht da. Bitte kurz warten (Cloud-Abgleich).', 4000);
    const blob = await (await fetch(data)).blob();
    // In der App ansehen, mit Zoom (core.js pdfAnsicht)
    return pdfAnsicht(new File([blob], d.name || 'Dokument', { type: d.typ || blob.type }), d.name || 'Dokument');
  }
  const heuteIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  /** Automatik beim Start: eingeplante Projekte mit erreichtem Baustart auf „Baustelle läuft“ setzen. */
  async function automatik() {
    if (vorgabe('baustartAutoLaeuft') === 'nein') return;
    const h = heuteIso();
    for (const x of await projectIndex()) {
      if (norm(x.status) !== 'geplant' || !x.baustart || x.baustart > h) continue;
      const w = await kvGet(key(x.id));
      if (w && norm(w.status) === 'geplant') { w.status = ''; (w.verlauf ??= []).push({ st: '', t: Date.now(), auto: true }); await save(w); } // v154: am Baustart-Tag von selbst „Läuft“ (nur Status, keine Nachricht)
    }
  }

  function raumAngebot(r, w) {
    if (gesperrt(w)) return gesperrtFrage(w);
    if (norm(w.status) === 'besichtigung') { w.status = 'entwurf'; if (!w.isNew) save(w); }
    r.customer = w.customer; r.address = w.address; r.kundeId = w.kundeId; r.projektNr = w.nr || ''; state.project = r; state.angebotAusProjekt = true; window.Angebot?.ansicht(r); }

  async function runAll(w) {
    if (!state.settings.apiKey) { toast('Bitte zuerst in den Einstellungen den API-Schlüssel eintragen.', 4000); return; }
    const list = (await raeume(w)).filter((r) => r.photos.length && r.selected.length);
    const total = list.reduce((n, r) => n + viewCount(r) * roomPackages(r).filter((x) => r.selected.includes(x.id)).length, 0);
    if (!total) { toast('Keine Räume mit Fotos und ausgewählten Paketen.'); return; }
    const already = list.filter(hasAnyResult).length;
    if (!confirm(`${total} Bilder für ${list.length} Räume erstellen?${already ? `\n\n${already} ${already === 1 ? 'Raum hat' : 'Räume haben'} schon Bilder, die werden dabei neu gemacht.` : ''}`)) return;
    running = w.id; view();
    let ok = 0;
    // Raum für Raum, damit Google nicht zu viele Anfragen gleichzeitig bekommt
    for (const [i, r] of list.entries()) {
      const info = $('#wRunInfo'); if (info && state.wohnung === w && !state.project) info.textContent = `Raum ${i + 1} von ${list.length}: ${r.room} …`;
      const pkgs = roomPackages(r).filter((x) => r.selected.includes(x.id));
      await window.voiceReady?.(r);
      await Promise.all(pkgs.map((pkg) => runPackage(r, pkg)));
      ok += pkgs.reduce((n, x) => n + (r.results[x.id] || []).filter(Boolean).length + (topOf(r, x.id) ? 1 : 0), 0);
    }
    running = null;
    await save(w);
    if (state.wohnung === w && !state.project) view();
    toast(ok === total ? 'Fertig! Jetzt kannst du die Kundenmappe erstellen.' : `${ok} von ${total} Bildern fertig. Fehlgeschlagene im Raum mit „Neu“ wiederholen.`, 5000);
  }

  // ---------- Moodboard dieses Projekts ----------
  /** Eigenes Moodboard des Projekts für einen Raumtyp (Kopie des Standard-Moodboards) oder null. */
  const eigenes = (w, rt) => (Array.isArray(w.boards?.[rt]) && w.boards[rt].length ? w.boards[rt] : null);
  /** Kopie anlegen, sobald im Projekt etwas geändert wird. Danach ändern sich nur noch die Pakete dieses Projekts. */
  function kopie(w, rt) {
    w.boards ??= {};
    if (!eigenes(w, rt)) w.boards[rt] = JSON.parse(JSON.stringify(packagesFor(rt, null)));
    return w.boards[rt];
  }
  async function moodboardView(w, rt) {
    state.project = null;
    const own = eigenes(w, rt);
    const pkgs = packagesFor(rt, w);
    header('Moodboard', `${w.customer || 'Projekt'} · ${roomType(rt).name}`, { label: 'Projekt', fn: () => { view(); window.scrollTo(0, 0); } });
    main().innerHTML = `
      <div class="card intro"><p>${own
        ? `Dieses Moodboard gilt <b>nur für ${esc(w.customer || 'dieses Projekt')}</b>. Visualisierung, Kundenmappe, Baumappe und Angebot nutzen es.`
        : `Hier steht noch dein <b>Standard-Moodboard</b>. Tippe auf ein Paket und ändere, was der Kunde anders möchte, zum Beispiel einen anderen Heizkörper. Die Änderung gilt nur für dieses Projekt.`}</p></div>
      <div class="pkgs">${pkgs.map((p) => `
        <button class="pkgcard" data-edit="${p.id}" style="--c:${p.color}">
          <span class="pk-thumbs">${p.images.slice(0, 3).map((im) => `<img src="${im.data}" alt="">`).join('') || `<span class="pk-empty">${icon('palette')}</span>`}</span>
          <span class="pk-t"><b><i></i>${esc(p.name)}</b><span>${esc(p.fields.beschreibung || '')}</span>
            <small>${p.images.length} ${p.images.length === 1 ? 'Bild' : 'Bilder'} · ${p.products.length} ${p.products.length === 1 ? 'Produkt' : 'Produkte'}</small></span>
          ${icon('chevron', 'pc-chev')}
        </button>`).join('')}</div>
      ${own ? `<p class="hint">Nach einer Änderung den Raum neu visualisieren, damit die Bilder zum Moodboard passen.</p>
        <button class="link-danger" id="mbReset">${icon('refresh')} Zurück zum Standard-Moodboard</button>` : ''}`;
    $$('[data-edit]').forEach((el) => (el.onclick = () => { kopie(w, rt); editView(w, rt, el.dataset.edit); window.scrollTo(0, 0); }));
    if ($('#mbReset')) $('#mbReset').onclick = async () => {
      if (!loeschFrage(`Die Anpassungen für ${roomType(rt).name} in diesem Projekt verwerfen und wieder das Standard-Moodboard nutzen?`)) return;
      delete w.boards[rt]; await save(w); moodboardView(w, rt);
    };
  }
  function editView(w, rt, id) {
    const soon = debounce(() => save(w), 500);
    viewPaketEdit(id, {
      rt, list: kopie(w, rt), save: () => save(w), saveSoon: soon,
      sub: `${w.customer || 'Projekt'} · nur für dieses Projekt`, backLabel: 'Moodboard',
      banner: `<div class="notice" style="margin:0 0 12px">${icon('palette')}<span>Änderungen gelten nur für <b>${esc(w.customer || 'dieses Projekt')}</b>. Dein Standard-Moodboard bleibt, wie es ist.</span></div>`,
      back: async () => { await save(w); moodboardView(w, rt); window.scrollTo(0, 0); },
    });
  }

  // ---------- Ansicht: Kundenmappe ----------
  /** Auswahl je Raum: 'alle' = alle fertigen Pakete zum Vergleich, pkgId = nur dieses Paket, '' = nicht in die Mappe. */
  const wahl = (w, r) => {
    const v = w.mappe[r.id];
    if (v === '' || v === 'alle') return v;
    if (v && done(r, v)) return v;
    return 'alle';
  };
  async function mappeView(w) {
    state.project = null;
    const list = (await raeume(w)).filter(hasAnyResult);
    header('Kundenmappe', w.customer || '', { label: 'Projekt', fn: () => { view(); window.scrollTo(0, 0); } });
    const allPk = PKG_IDS.filter((id) => list.some((r) => done(r, id)));
    const nm = (id) => list.map((r) => pkgOf(r, id)?.name).find(Boolean) || PKG_META[id][0];
    const col = (id) => list.map((r) => pkgOf(r, id)?.color).find(Boolean) || PKG_META[id][1];
    const anyEve = list.some(hasAnyEvening);
    const anyProducts = list.some((r) => roomPackages(r).some((x) => x.products.some((y) => y.name?.trim())));
    const picks = () => list.map((r) => ({ r, w: wahl(w, r) })).filter((x) => x.w);
    const seiten = () => picks().reduce((n, { r, w: v }) => n + (v === 'alle' ? PKG_IDS.filter((id) => done(r, id)).length : 1), 0);
    main().innerHTML = `
      <div class="card intro">
        <p>Wähle für jeden Raum, ob der Kunde <b>alle Varianten</b> zum Vergleich sieht oder <b>ein Paket</b>. Danach als Vorher-Nachher-PDF erstellen.</p>
        <div class="quick"><span>Für alle Räume:</span>
          <button class="qchip" data-all="alle">Alle Varianten</button>
          ${allPk.map((id) => `<button class="qchip" data-all="${id}" style="--c:${col(id)}">${esc(nm(id))}</button>`).join('')}
        </div>
      </div>
      <div class="mlist">${list.map((r) => {
        const v = wahl(w, r);
        const opts = [['alle', 'Alle'], ...PKG_IDS.filter((id) => done(r, id)).map((id) => [id, pkgOf(r, id).name]), ['', 'Nicht']];
        const img = v && v !== 'alle' ? firstResult(r, v) : firstResult(r, PKG_IDS.slice().reverse().find((id) => done(r, id)));
        return `<div class="mcard ${v ? '' : 'off'}">
          <img src="${img}" alt="">
          <div class="mc-b"><b>${esc(r.room || roomType(r.roomType).name)}</b>
            <div class="seg2">${opts.map(([id, l]) => `<button data-m="${r.id}" data-v="${id}" class="${v === id ? 'on' : ''}" ${id && id !== 'alle' ? `style="--c:${pkgOf(r, id).color}"` : ''}>${esc(l)}</button>`).join('')}</div></div>
        </div>`;
      }).join('')}</div>
      <div class="card opts">
        ${anyProducts ? `<label class="toggle"><input type="checkbox" id="mProd" ${w.pdfProducts ? 'checked' : ''}><span class="tg"></span><span>Produktliste mit Links</span></label>
        <label class="toggle"><input type="checkbox" id="mPrice" ${w.pdfPrices ? 'checked' : ''} ${w.pdfProducts ? '' : 'disabled'}><span class="tg"></span><span>Preise der Produkte zeigen</span></label>` : ''}
        ${anyEve ? `<label class="toggle"><input type="checkbox" id="mEve" ${w.pdfEvening !== false ? 'checked' : ''}><span class="tg"></span><span>Abendstimmung (Tag und Abend nebeneinander)</span></label>` : ''}
        <button class="btn big block" id="mPdf">${icon('file')} Vorher-Nachher als PDF</button>
        <button id="mPres" hidden></button>
        <p class="hint center" id="mInfo"></p>
      </div>`;
    const info = () => { const n = picks().length, s = seiten(); $('#mInfo').textContent = n ? `${n} ${n === 1 ? 'Raum' : 'Räume'} · ${s} Vorher-Nachher-${s === 1 ? 'Seite' : 'Seiten'}` : 'Bitte mindestens einen Raum auswählen.'; $('#mPdf').disabled = !n; $('#mPres').disabled = !n; };
    info();
    const persist = () => save(w);
    $$('[data-m]').forEach((b) => (b.onclick = () => { w.mappe[b.dataset.m] = b.dataset.v; persist(); const y = window.scrollY; mappeView(w).then(() => window.scrollTo(0, y)); }));
    $$('[data-all]').forEach((b) => (b.onclick = () => {
      const v = b.dataset.all;
      for (const r of list) w.mappe[r.id] = v === 'alle' || done(r, v) ? v : 'alle';
      persist(); mappeView(w);
    }));
    if ($('#mProd')) {
      $('#mProd').onchange = (e) => { w.pdfProducts = e.target.checked; $('#mPrice').disabled = !w.pdfProducts; persist(); };
      $('#mPrice').onchange = (e) => { w.pdfPrices = e.target.checked; persist(); };
    }
    if ($('#mEve')) $('#mEve').onchange = (e) => { w.pdfEvening = e.target.checked; persist(); };
    const pdf = async (btn, fn) => {
      const sel = picks().map(({ r, w: v }) => ({ r, pkgs: (v === 'alle' ? PKG_IDS.filter((id) => done(r, id)) : [v]).map((id) => pkgOf(r, id)) }));
      const b = $(btn); b.disabled = true; const t = b.innerHTML; b.innerHTML = '<span class="spinner sm"></span> PDF wird erstellt …';
      try { await fn(w, sel); } catch (e) { console.error(e); toast('PDF-Fehler: ' + e.message, 6000); }
      b.disabled = false; b.innerHTML = t;
    };
    $('#mPdf').onclick = () => pdf('#mPdf', window.Mappe.kunde);
    $('#mPres').onclick = () => pdf('#mPres', window.Mappe.praesentation);
  }

  const forget = (id) => rooms.delete(id);
  // ---------- Version 144: Zusage mit Nachweis, vorzeitiger Beginn, To-dos nach der Zusage ----------
  /** Gewähltes Angebot nach der Zusage (zugesagt, sonst das aktive). */
  const gewaehlt = (w) => AngebotDaten.listeSync(w).find((a) => a.status === 'zugesagt') || (AngebotDaten.aktivSync(w)?.art === 'nachtrag' ? AngebotDaten.listeSync(w)[0] || null : AngebotDaten.aktivSync(w));
  /** Hat der Kunde unterschrieben? Unterschriebenes Angebot abgelegt (w.auftrag) oder Unterschrift am iPad an der Fassung. */
  function zusageUnterschrieben(w) {
    if (w.auftrag) return true;
    try { const a = gewaehlt(w); return !!(a?.fassungen || []).some((f) => f?.unterschrieben); } catch { return false; }
  }
  const zusageNachweisOk = (w) => zusageUnterschrieben(w) || (!!w.zusageNachweis && w.zusageNachweis.art !== 'fehlt');
  const NW_ART = { datei: 'Mail oder WhatsApp', foto: 'Foto', telefon: 'telefonisch' };
  function nachweisText(w) {
    const n = w.zusageNachweis;
    if (!n || n.art === 'fehlt') return zusageUnterschrieben(w) ? 'Kunde hat unterschrieben' : 'Nachweis der Zusage fehlt';
    return n.art === 'telefon' ? n.notiz || 'Telefonisch zugesagt' : `Nachweis der Zusage: ${NW_ART[n.art] || n.art}`;
  }
  const isoHeute = () => heuteIso();
  /** Notiz mit Datum (Tastatur-Mikrofon geht wie bei „Kurz notieren“). → { datum, notiz } oder null */
  function notizFrage(titel, vorlageKey) {
    return new Promise((res) => {
      const el = document.createElement('div'); el.className = 'sheet-bg fest';
      el.innerHTML = `<div class="sheet nf-sheet" role="dialog" aria-label="${esc(titel)}"><div class="sheet-h"><b>${esc(titel)}</b><button class="icon-btn" data-x aria-label="Schließen">${icon('x')}</button></div>
        <div class="nf-body">
          <label class="stk-feld nf-feld"><span>Am</span><input type="date" id="nwDatum" value="${isoHeute()}"></label>
          <label for="nwNotiz">Kurze Notiz (freiwillig)</label>
          <textarea id="nwNotiz" rows="3" data-frei placeholder="z. B. Herr Müller hat am Telefon zugesagt, Start nach Absprache. Tippen oder das Mikrofon der Tastatur nehmen."></textarea>
          <p class="hint" id="nwVor"></p>
          <button type="button" class="btn block" id="nwOk">Speichern</button>
        </div></div>`;
      const vor = () => textVon(vorlageKey, { datum: $('#nwDatum', el).value ? datumText($('#nwDatum', el).value) : '' });
      const zeig = () => { $('#nwVor', el).textContent = 'Wird vermerkt als: ' + vor() + ($('#nwNotiz', el).value.trim() ? '. ' + $('#nwNotiz', el).value.trim() : ''); };
      const close = (v) => { el.classList.remove('on'); setTimeout(() => el.remove(), 180); res(v); };
      el.onclick = (e) => { if (e.target === el || e.target.closest('[data-x]')) close(null); };
      $('#nwDatum', el).onchange = zeig; $('#nwNotiz', el).oninput = zeig; zeig();
      $('#nwOk', el).onclick = () => { const n = $('#nwNotiz', el).value.trim(); close({ datum: $('#nwDatum', el).value || isoHeute(), notiz: vor() + (n ? '. ' + n : '') }); };
      document.body.appendChild(el);
      requestAnimationFrame(() => el.classList.add('on'));
    });
  }
  /** Datei oder Foto als internes Dokument beim Vorgang ablegen (nie an den Kunden). → dokKey oder '' */
  async function nachweisAblegen(w, quelle, { name, art }) {
    let data = '', typ = '';
    if (quelle === 'scan') { data = await Geraet.scannen(); typ = 'image/jpeg'; if (!data) return ''; data = await resize(data, 2200, 'image/jpeg', 0.85); }
    else {
      const [f] = await pickFiles(quelle === 'foto' ? { camera: true, accept: 'image/*' } : { accept: 'application/pdf,image/*' });
      if (!f) return '';
      if (f.size > 8e6) { toast('Die Datei ist zu groß (höchstens 8 MB).', 4000); return ''; }
      data = await fileToDataUrl(f); typ = f.type || 'application/pdf';
      if (typ.startsWith('image/')) { data = await resize(data, 2200, 'image/jpeg', 0.85); typ = 'image/jpeg'; }
    }
    const datei = `${name}_${isoHeute()}_${String(Date.now()).slice(-4)}.${typ === 'application/pdf' ? 'pdf' : 'jpg'}`;
    if (w.isNew) { delete w.isNew; }
    const dk = 'wdok:' + w.id + ':' + datei.replace(/[^\wäöüÄÖÜß.-]+/g, '_');
    await kvSet(dk, data);
    w.dokumente = [...(w.dokumente || []).filter((x) => x.key !== dk), { key: dk, name: datei, t: Date.now(), art, typ, intern: true }];
    try { window.Buero?.ablage(w, datei, await (await fetch(data)).blob()); } catch (e) { console.warn('Ablage', e); }
    return dk;
  }
  /** Auswahl: Mail oder WhatsApp (Screenshot/Datei), Foto (Scan), Notiz (telefonisch), Später.
   *  → { art: 'datei'|'foto'|'telefon', t, wer, notiz, dokKey } | { art: 'spaeter' } | null (geschlossen) */
  async function nachweisHolen(w, o) {
    const pc = !!window.Tabelle?.istBuero();
    const v = await sheet(o.titel, [
      { label: 'Mail oder WhatsApp', sub: 'Screenshot oder Datei (Bild oder PDF) ablegen', icon: icon('upload'), value: 'datei' },
      ...(pc ? [] : [{ label: 'Foto', sub: 'z. B. von einem Zettel oder Bildschirm', icon: icon('camera'), value: 'foto' }]),
      ...(!pc && window.Geraet?.kann?.('scanner') ? [{ label: 'Dokument scannen', sub: 'Papier mit mehreren Seiten', icon: icon('file'), value: 'scan' }] : []),
      { label: o.telLabel, sub: 'Datum ist vorausgefüllt, kurze Notiz per Tastatur oder Sprache', icon: icon('phone'), value: 'telefon' },
      ...(o.spaeter ? [{ label: 'Später', sub: o.spaeter, icon: icon('x'), value: 'spaeter' }] : []),
    ], { suche: '' });
    if (!v) return null;
    if (v === 'spaeter') return { art: 'spaeter' };
    const wer = window.Kalender?.wer?.() || '';
    if (v === 'telefon') {
      const r = await notizFrage(o.telLabel, o.telVorlage);
      if (!r) return null;
      return { art: 'telefon', t: new Date(r.datum + 'T12:00').getTime(), wer, notiz: r.notiz, dokKey: '' };
    }
    try {
      const dk = await nachweisAblegen(w, v, { name: o.datei, art: o.art });
      if (!dk) return null;
      return { art: v === 'datei' ? 'datei' : 'foto', t: Date.now(), wer, notiz: '', dokKey: dk };
    } catch (e) { console.warn('Nachweis', e); toast('Ablegen ging nicht: ' + (e?.message || e), 5000); return null; }
  }
  const NW_OPT = { titel: 'Nachweis der Zusage', art: 'zusage-nachweis', datei: 'Zusage_Nachweis', telLabel: 'Telefonisch zugesagt', telVorlage: 'textZusageTelefon' };
  /** Nach „Zugesagt“: To-dos anlegen, dann (ohne Unterschrift) nach dem Nachweis fragen. Überspringen = stiller Hinweis. */
  async function nachZusage(w, list) {
    if (zusageUnterschrieben(w) || (w.zusageNachweis && w.zusageNachweis.art !== 'fehlt')) return zusageTodos(w, list);
    const n = await nachweisHolen(w, { ...NW_OPT, titel: 'Nachweis der Zusage (keine Unterschrift)', spaeter: 'Ohne Nachweis weiter, im Projekt steht dann „Nachweis der Zusage fehlt“' });
    w.zusageNachweis = n && n.art !== 'spaeter' ? n : { art: 'fehlt', t: Date.now(), wer: window.Kalender?.wer?.() || '' };
    if (n?.art === 'telefon') w.zusageMuendlich = { t: n.t, wer: n.wer, notiz: n.notiz }; // v151: telefonisch = mündlich, Unterschrift ausstehend
    else if (uaOffen0(w)) delete w.zusageMuendlich; // neue Zusage auf anderem Weg: alte mündliche Zusage gilt nicht mehr
    await save(w);
    await zusageTodos(w, list);
    if (n && n.art !== 'spaeter') toast(n.art === 'telefon' ? 'Telefonische Zusage vermerkt. Unterschrift steht noch aus.' : 'Nachweis der Zusage abgelegt');
    await neuZeichnen(w);
  }
  /** Hinweis oder Vorbereiten: Nachweis ansehen bzw. nachträglich anhängen. */
  async function nachweisTippen(w) {
    const n = w.zusageNachweis;
    if (n?.dokKey && n.art !== 'fehlt') {
      const d = (w.dokumente || []).find((x) => x.key === n.dokKey);
      const v = await sheet('Nachweis der Zusage', [{ label: 'Ansehen', icon: icon('eye'), value: 'zeigen' }, { label: 'Anderen Nachweis anhängen', icon: icon('upload'), value: 'neu' }]);
      if (v === 'zeigen') return dateiZeigen(await kvGet(n.dokKey), { name: d?.name || 'Nachweis', typ: d?.typ || 'image/jpeg' });
      if (v !== 'neu') return;
    } else if (n && n.art === 'telefon') {
      const v = await sheet(n.notiz || 'Telefonisch zugesagt', [{ label: 'Anderen Nachweis anhängen', icon: icon('upload'), value: 'neu' }]);
      if (v !== 'neu') return;
    }
    const r = await nachweisHolen(w, NW_OPT);
    if (!r || r.art === 'spaeter') return;
    w.zusageNachweis = r;
    await save(w);
    toast(r.art === 'telefon' ? 'Telefonische Zusage vermerkt' : 'Nachweis der Zusage abgelegt');
    neuZeichnen(w);
  }
  // ---------- v147: Projekt-Ansprechpartner (eine Person oder beide) ----------
  const BEIDE = 'beide';
  /** Name des Projekt-Ansprechpartners oder 'beide'. Zwei Namen in einem Feld (alt) gelten als nicht gewählt → Vorgabe. */
  function ansprechName(w) {
    const A = window.Angebot?._intern;
    for (const v of [w?.ansprechpartner, vorgabe('ansprechProjekt')]) {
      const s = String(v || '').trim();
      if (/^beide$/i.test(s)) return BEIDE;
      const e = A?.einePerson ? A.einePerson(s) : s;
      if (e) return e;
    }
    return '';
  }
  const vornamen = () => (window.Kalender?.team?.() || []).map((p) => String(p.name || '').split(/\s+/)[0]).filter(Boolean);
  /** Anzeige: Name bzw. „Beide (Felix und Deniel)“. */
  function ansprechText(w) { const n = ansprechName(w); return n === BEIDE ? `Beide (${vornamen().join(' und ')})` : n; }
  /** Team-IDs des Projekt-Ansprechpartners: [] (unbekannt), [id] oder alle bei „beide“. */
  function ansprechIds(w) {
    const n = ansprechName(w);
    if (n === BEIDE) return (window.Kalender?.team?.() || []).map((p) => p.id);
    const id = teamIdVon(n); return id ? [id] : [];
  }
  /** Für To-dos: eine Team-ID, '' = beide (ein To-do, das beide sehen; wer es erledigt, hakt es für beide ab). */
  function projektWer(w) { const ids = ansprechIds(w); return ids.length === 1 ? ids[0] : ''; }
  /** Einplanungs-To-dos (gehen an den Projekt-Ansprechpartner). Spätere Versionen tragen ihre Arten hier ein. */
  const EINPLAN_ARTEN = ['vergabe', 'subBeauftragen', 'subBestaetigung', 'material', 'subErinnerung', 'nachtragAnbieten', 'abnahmeTermin', 'schlussrechnung'];
  /** Ansprechpartner geändert: offene Einplanungs-To-dos des Vorgangs bekommen den neuen Empfänger. */
  async function einplanTodosWer(w) {
    if (!window.Todos?.aendern) return;
    try {
      await Todos.laden();
      const wer = projektWer(w);
      for (const t of Todos.liste()) {
        if (t.erledigt || t.wer === wer) continue;
        const s = String(t.schluessel || '');
        if (EINPLAN_ARTEN.some((a) => t.art === a && t.bezug?.vorgangId === w.id) || EINPLAN_ARTEN.some((a) => s.startsWith(`${a}:${w.id}:`) || s === `${a}:${w.id}`)) await Todos.aendern(t.id, { wer });
      }
    } catch (e) { console.warn('To-dos', e); }
  }
  /** To-dos nach der Zusage: „Subunternehmer … beauftragen“ je Sub mit Preisen im gewählten Angebot (an den Projekt-Ansprechpartner),
   *  „Auftragsbestätigung an … schicken“ (an den Verfasser, solange sie nicht gesendet ist). Gleicher Schlüssel = nie doppelt. */
  async function zusageTodos(w, list) {
    if (!window.Todos) return;
    await AngebotDaten.liste(w);
    const a = gewaehlt(w), k = Kunden.byId(w.kundeId), kname = Kunden.name(k) || w.customer || 'Kunde';
    const bezug = { kundeId: w.kundeId || '', vorgangId: w.id }, heute = isoHeute();
    const pw = projektWer(w);
    // v152 (A4): statt „Subunternehmer … beauftragen“ je Gewerk „Gewerk … vergeben“ (Runde 19 ersetzt Runde 17 B2)
    for (const e of vergabeGewerke(w, list || (await raeume(w)))) {
      if (vgStand(e.v) === 'vergeben') continue;
      await Todos.anlegen({ text: `Gewerk ${e.name} vergeben: ${w.titel || 'Projekt'}`, faellig: heute, prio: 'hoch', wer: pw,
        bezug, art: 'vergabe', schluessel: `vergabe:${w.id}:${e.g}` });
    }
    // v151 (A3): bindend = Auftragsbestätigung gleich (bei mündlicher Zusage erst, wenn die Unterschrift da ist); freibleibend = erst nach der Vergabe (abTodoNachVergabe)
    if (uaOffen(w)) await unterschriftTodo(w, list);
    else if (bindungVon(w) === 'bindend') await abTodoAnlegen(w, list);
  }
  // ---------- v151: Zusage mündlich (Unterschrift ausstehend), bindend oder freibleibend (Runde 19, A1–A3) ----------
  /** Bindung des gewählten Angebots (A2): 'bindend' | 'freibleibend'. */
  function bindungVon(w) { let a = null; try { a = gewaehlt(w); } catch {} return window.Angebot?._intern?.bindungVon ? Angebot._intern.bindungVon(w, a) : 'bindend'; }
  /** Kalkulation unsicher? Zählende Positionen mit nur angefragtem bzw. vorläufigem Sub-Preis oder ohne Einkaufspreis (A2). */
  function kalkUnsicher(w, list) {
    const A = window.Angebot._intern; let angefragt = 0, ohneEk = 0;
    for (const r of (list || []).filter((x) => x.angebot?.positionen?.length)) {
      for (const z of A.summen(r.angebot.positionen, r.angebot.kalk).zeilen) {
        if (z.zaehlt === false) continue;
        const K = z.kalk || {};
        if (K.quelle === 'angefragt' || K.vorl) angefragt++; else if (K.ohne) ohneEk++;
      }
    }
    const n = angefragt + ohneEk, ab = Math.max(1, Math.round(+vorgabe('unsicherAbPositionen') || 1));
    return { n, angefragt, ohneEk, vorschlag: n >= ab ? 'freibleibend' : 'bindend' };
  }
  /** Mündlich zugesagt, unterschriebene Auftragserteilung fehlt noch (Status „Unterschrift ausstehend“). */
  const uaOffen0 = (w) => !!w?.zusageMuendlich && !w.zusageMuendlich.erledigt;
  const uaOffen = (w) => uaOffen0(w) && !zusageUnterschrieben(w);
  async function abTodoAnlegen(w, list) {
    if (!window.Todos || w.auftragsbestaetigung?.gesendetAm) return;
    const k = Kunden.byId(w.kundeId), kname = Kunden.name(k) || w.customer || 'Kunde';
    let vf = ''; try { await window.Angebot._intern.preisliste(); vf = verfasserVon(w, list || (await raeume(w))); } catch {}
    await Todos.anlegen({ text: `Auftragsbestätigung an ${kname} schicken: ${w.titel || 'Projekt'}`, faellig: isoHeute(), prio: 'mittel', wer: teamIdVon(vf),
      bezug: { kundeId: w.kundeId || '', vorgangId: w.id }, art: 'auftragsbestaetigung', schluessel: `ab:${w.id}` });
  }
  /** A3: freibleibendes Angebot → To-do „Auftragsbestätigung schicken“ erst, wenn die Vergabe fertig ist. Ruft die Vergabe (v152). → true, wenn angelegt. */
  async function abTodoNachVergabe(w, list) {
    if (bindungVon(w) !== 'freibleibend') return false;
    await abTodoAnlegen(w, list); return true;
  }
  async function unterschriftTodo(w, list) {
    if (!window.Todos) return;
    const k = Kunden.byId(w.kundeId), kname = Kunden.name(k) || w.customer || 'Kunde';
    let vf = ''; try { await window.Angebot._intern.preisliste(); vf = verfasserVon(w, list || (await raeume(w))); } catch {}
    await Todos.anlegen({ text: `Unterschrift von ${kname} holen: ${w.titel || 'Projekt'}`, faellig: plusTage(vorgabe('unterschriftErinnerungTage')), prio: 'hoch', wer: teamIdVon(vf),
      bezug: { kundeId: w.kundeId || '', vorgangId: w.id }, art: 'unterschrift', schluessel: `unterschrift:${w.id}` });
  }
  /** „Zusage mündlich“: Datum und Notiz, dann zugesagt mit „Unterschrift ausstehend“. Nichts wird verschickt. */
  async function zusageMuendlich(w, list, setzen) {
    const r = await notizFrage('Zusage mündlich', 'textZusageMuendlich');
    if (!r) return;
    const wer = window.Kalender?.wer?.() || '', t = new Date(r.datum + 'T12:00').getTime();
    w.zusageMuendlich = { t, wer, notiz: r.notiz };
    w.zusageNachweis = { art: 'telefon', t, wer, notiz: r.notiz, dokKey: '' };
    await pdfInDokumente(w);
    await setzen('geplant');
    if (zugesagt(w.status)) { try { await zusageTodos(w, list); } catch (e) { console.warn('Nach der Zusage', e); } }
    toast('Zugesagt, Unterschrift ausstehend. Auftragserteilung schicken oder beim nächsten Termin am iPad unterschreiben lassen.', 5000);
  }
  function uaHtml(w) {
    const z = w.zusageMuendlich, pc = !!window.Tabelle?.istBuero();
    const g = z.geschickt ? ` · Auftragserteilung geschickt am ${new Date(z.geschickt.t).toLocaleDateString('de-DE')}${z.geschickt.weg ? ' per ' + (Besuch.WEG_NAME[z.geschickt.weg] || z.geschickt.weg) : ''}` : '';
    return `<div class="ua-karte"><b>Unterschrift ausstehend</b><span>${esc((z.notiz || 'Mündlich zugesagt') + g)}</span>
      <div class="ua-knoepfe"><button type="button" class="btn small" data-uaschick>${icon('mail')} ${z.geschickt ? 'Nochmal schicken' : 'Auftragserteilung schicken'}</button>
      ${pc ? '' : `<button type="button" class="btn secondary small" data-uaipad>${icon('edit')} Am iPad unterschreiben lassen</button>`}
      <button type="button" class="btn secondary small" data-uadok>${icon('upload')} Unterschriebenes Dokument anhängen</button></div>
      <small class="muted">${pc ? 'Oder die unterschriebene Datei einfach hier hineinziehen. ' : ''}Sobald die Unterschrift da ist, ist der Auftrag zugesagt. DOM schickt nichts von selbst.</small></div>`;
  }
  /** Angebot (final, mit Auftragserteilung am Schluss) per Mail, WhatsApp oder als PDF schicken, nur per Tipp. */
  async function auftragserteilungSchicken(w, list) {
    const k = Kunden.byId(w.kundeId); if (!k) return toast('Bitte zuerst einen Kunden zuordnen.');
    const r = await angebotDateien(w, list, { final: true, datum: w.versendetAm || '' });
    if (!r) return;
    const name = r.ang.name.replace(/^Angebot_/, 'Auftragserteilung_');
    const f = new File([r.ang.doc.output('blob')], name, { type: 'application/pdf' });
    const an = nachfassEmpfaenger(k), nr = aktNr(w, list) || sperrInfo(w).nr || '';
    const werte = { anrede: Kunden.briefAnrede(k), nr, betreff: w.titel || 'Angebot', kunde: Kunden.name(k) || '', datum: w.versendetAm ? datumText(w.versendetAm) : '' };
    const weg = await Besuch.nachricht(an, 'Auftragserteilung schicken', textVon('textAuftragserteilungMail', werte), textVon('textAuftragserteilungBetreff', werte),
      { anhang: f, datei: name.replace(/\.pdf$/i, ''), mail: Kunden.angebotMail(k), mailLabel: 'für Angebote', anschrift: Kunden.postanschrift(k) || undefined });
    if (!wegGilt(weg)) return;
    if (w.zusageMuendlich) w.zusageMuendlich.geschickt = { t: Date.now(), weg };
    await save(w);
    const kk = Kunden.byId(w.kundeId) || k;
    kk.zeitleiste = [...(Array.isArray(kk.zeitleiste) ? kk.zeitleiste : []), { id: uid(), t: Date.now(), art: weg === 'mail' ? 'mail' : 'notiz', text: `Auftragserteilung zum Unterschreiben geschickt per ${Besuch.WEG_NAME[weg] || weg}: Angebot ${nr ? nr + ' ' : ''}„${w.titel || 'Angebot'}“`, wer: meinName().split(' ')[0] }];
    await Kunden.speichern(kk);
    toast('Vermerkt. Sobald die Unterschrift zurück ist: „Unterschriebenes Dokument anhängen“.', 4500);
    await neuZeichnen(w);
  }
  /** Datei als unterschriebenes Angebot ablegen (auftrag:<id>, w.auftrag). → true */
  async function auftragDateiAblegen(w, f) {
    if (f.size > 8e6) { toast('Die Datei ist zu groß (höchstens 8 MB).', 4000); return false; }
    let data = await fileToDataUrl(f), typ = f.type || 'application/pdf';
    if (typ.startsWith('image/')) { data = await resize(data, 2200, 'image/jpeg', 0.85); typ = 'image/jpeg'; }
    await kvSet('auftrag:' + w.id, data);
    w.auftrag = { name: f.name || 'Angebot unterschrieben', typ, t: Date.now() };
    return true;
  }
  /** „Unterschriebenes Dokument anhängen“: Datei, Foto oder Scan → unterschriebenes Angebot → zugesagt. */
  async function unterschriftAnhaengen(w, list) {
    const pc = !!window.Tabelle?.istBuero();
    const v = await sheet('Unterschriebene Auftragserteilung', [
      { label: 'Datei', sub: 'PDF oder Bild, z. B. aus der Mail', icon: icon('upload'), value: 'datei' },
      ...(pc ? [] : [{ label: 'Foto', sub: 'vom unterschriebenen Blatt', icon: icon('camera'), value: 'foto' }]),
      ...(!pc && window.Geraet?.kann?.('scanner') ? [{ label: 'Dokument scannen', sub: 'Papier, z. B. per Post zurück', icon: icon('file'), value: 'scan' }] : []),
    ], { suche: '' });
    if (!v) return;
    if (v === 'scan') {
      let data = await Geraet.scannen(); if (!data) return;
      data = await resize(data, 2200, 'image/jpeg', 0.85);
      await kvSet('auftrag:' + w.id, data);
      w.auftrag = { name: 'Angebot_unterschrieben_Scan.jpg', typ: 'image/jpeg', t: Date.now() };
    } else {
      const [f] = await pickFiles(v === 'foto' ? { camera: true, accept: 'image/*' } : { accept: 'application/pdf,image/*' });
      if (!f || !(await auftragDateiAblegen(w, f))) return;
    }
    await unterschriftDa(w, list, v);
    await neuZeichnen(w);
  }
  /** Unterschrift ist da (iPad, Datei, Foto, Scan, hineingezogen): „Unterschrift ausstehend“ endet, To-do erledigt, bei bindend To-do Auftragsbestätigung. */
  async function unterschriftDa(w, list, wie = '') {
    const war = uaOffen0(w);
    if (war) w.zusageMuendlich.erledigt = { t: Date.now(), wie };
    if (!w.isNew) await save(w);
    if (!war) return;
    await todoZu(`unterschrift:${w.id}`);
    if (bindungVon(w) === 'bindend') await abTodoAnlegen(w, list);
    toast('Unterschrift ist da: Der Auftrag ist zugesagt.', 4000);
  }
  /** Für die Ablage per Hineinziehen (buero.js). */
  async function unterschriftAblegen(w, f) {
    if (!(await auftragDateiAblegen(w, f))) return false;
    await unterschriftDa(w, null, 'datei'); return true;
  }
  /** Offenes To-do mit diesem Schlüssel erledigen. */
  async function todoZu(schluessel) {
    if (!window.Todos) return;
    try { await Todos.laden(); for (const t of Todos.liste()) if (!t.erledigt && t.schluessel === schluessel) await Todos.erledigen(t.id); } catch (e) { console.warn('To-do', e); }
  }
  // ---------- v147: Auftrag an Subunternehmer (Runde 17, B2) ----------
  // w.subAuftraege = [{ partnerId, stand: 'angefragt'|'beauftragt'|'bestaetigt', dokKey, erstelltAm, termin, netto, beauftragtAm, weg, bestaetigtAm }]
  // Subs = Partner mit Preisen im gewählten Angebot (wie zusageTodos). Preise im Auftrag = Einkauf (sein Preis), nie unser Verkaufspreis.
  const SA_STAND = [['angefragt', 'angefragt'], ['beauftragt', 'beauftragt'], ['bestaetigt', 'bestätigt']];
  const plusTage = (n) => { const d = new Date(); d.setDate(d.getDate() + (+n || 0)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  async function subAuftragListe(w) {
    if (!window.AngebotDaten) return [];
    await AngebotDaten.liste(w);
    // v152: erst nach der Vergabe (w.vergabe), dazu schon angelegte Aufträge (ältere Projekte)
    const ids = new Set();
    for (const v of Object.values(w.vergabe || {})) if (vgStand(v) === 'vergeben' && v.partnerId) ids.add(v.partnerId);
    for (const e of w.subAuftraege || []) if (e?.partnerId) ids.add(e.partnerId);
    return [...ids].filter((id) => window.Partner?.byId(id)).map((pid) => {
      const e = (w.subAuftraege || []).find((x) => x.partnerId === pid) || null;
      return { partnerId: pid, e, stand: e?.stand || 'angefragt' };
    });
  }
  function subEintrag(w, pid) {
    if (!Array.isArray(w.subAuftraege)) w.subAuftraege = [];
    let e = w.subAuftraege.find((x) => x.partnerId === pid);
    if (!e) { e = { partnerId: pid, stand: 'angefragt' }; w.subAuftraege.push(e); }
    return e;
  }
  /** Freistellungsbescheinigung § 48b beim Partner: { ok, text, bis }. Fehlt oder abgelaufen = Hinweis, blockiert nichts. */
  function frei48b(p) {
    const art = String(vorgabe('nachweis48b') || '').trim();
    const l = (p?.nachweise || []).filter((n) => (art && n.art === art) || /48\s*b/i.test(n.art || ''));
    if (!l.length) return { ok: false, text: 'Freistellungsbescheinigung § 48b fehlt. Bitte vor Beauftragung anfordern.' };
    const bis = l.map((n) => n.bis || '9999-12-31').sort().pop();
    if (bis < heuteIso()) return { ok: false, bis, text: `Freistellungsbescheinigung § 48b abgelaufen am ${datumText(bis)}. Bitte vor Beauftragung anfordern.` };
    return { ok: true, bis: bis === '9999-12-31' ? '' : bis };
  }
  /** Leistungen eines Subs im gewählten Angebot mit SEINEM Preis (Einkauf): Partner-Preisliste = sein Lohnpreis,
   *  Sub-Angebot pauschal = sein Betrag, eigene Zeile mit Einkauf = dieser; sonst ohne Preis. Bedarf und Alternative nicht. */
  async function subLeistungen(w, pid) {
    const A = window.Angebot._intern; await A.preisliste();
    await AngebotDaten.liste(w);
    const out = { bereiche: [], summe: 0, ohnePreis: 0, vereinbart: 0 };
    // v152: Ist das Gewerk vergeben, gehört die Zeile dem Sub der Vergabe (vereinbarter Preis je Gewerk), sonst wie bisher x.sub
    const VG = w.vergabe || {}, vgAn = (g) => (vgStand(VG[g]) === 'vergeben' ? VG[g] : null);
    for (const [g, v] of Object.entries(VG)) if (vgStand(v) === 'vergeben' && v.partnerId === pid && +v.ek > 0) out.vereinbart += +v.ek;
    for (const { r, A: T } of await AngebotDaten.teile(w, gewaehlt(w))) {
      const S = A.summen(T.positionen, T.kalk);
      const zeilen = [];
      for (const z of S.zeilen) {
        if (['bedarf', 'alternativ'].includes(z.art)) continue;
        const vg = vgAn(A.untertitelVon(z));
        if (vg ? vg.partnerId !== pid : z.sub?.partnerId !== pid) continue;
        const K = z.kalk || {};
        const ep = vg && out.vereinbart > 0 ? 0 : K.quelle === 'subpreisliste' ? +K.lohn || 0 : ['subangebot', 'frei'].includes(K.quelle) && !K.ohne ? +K.ekEp || 0 : vg ? vgSubEp(z, pid) : 0;
        const gp = Math.round(z.menge * ep * 100) / 100;
        if (!(ep > 0) && !(vg && out.vereinbart > 0)) out.ohnePreis++;
        if (!(vg && out.vereinbart > 0)) out.summe += gp;
        zeilen.push({ text: String(z.it?.text || 'Leistung'), lang: String(z.lang || '').trim(), menge: z.menge, einheit: String(z.it?.einheit || ''), ep, gp, vg: !!(vg && out.vereinbart > 0) });
      }
      if (zeilen.length) out.bereiche.push({ name: r.room || roomType(r.roomType)?.name || 'Leistungen', zeilen });
    }
    out.summe = Math.round((out.summe + out.vereinbart) * 100) / 100;
    return out;
  }
  const subWerte = (w, p) => {
    const k = Kunden.byId(w.kundeId), o = k && w.objektId ? Kunden.objekt(k, w.objektId) : null;
    return { anrede: String(p.inhaber || '').trim() ? `Hallo ${String(p.inhaber).trim()},` : 'Hallo,', projekt: w.titel || 'Projekt', objekt: Kunden.einzeilig(o?.adresse || w.address || ''),
      termin: w.baustart ? datumText(w.baustart) : 'nach Absprache', sub: Partner.titel(p) || 'Partner', nr: w.nr || '' };
  };
  /** PDF „Auftrag an Subunternehmer“ (Briefkopf wie Besuch.brief). */
  async function subAuftragPdf(w, p) {
    const L = await subLeistungen(w, p.id);
    const k = Kunden.byId(w.kundeId), o = k && w.objektId ? Kunden.objekt(k, w.objektId) : null;
    const werte = subWerte(w, p);
    const tel = (x) => (x ? (Kontakt.nummernVon(x, 'tel').find((n) => String(n.wert || '').trim())?.wert || '') : '');
    const vorOrt = (o?.kontakte || []).filter((x) => x.name.trim() || x.telefon.trim()).map((x) => [x.name.trim(), x.rolle ? `(${x.rolle})` : '', x.telefon.trim()].filter(Boolean).join(' '));
    if (!vorOrt.length && k) vorOrt.push([Kunden.name(k), tel(k)].filter(Boolean).join(', '));
    let E = {}; try { E = (await window.Angebot._intern.preisliste()).einstellungen || {}; } catch {}
    const team = window.Kalender?.team?.() || [];
    const wir = ansprechIds(w).map((id) => team.find((t) => t.id === id)).filter(Boolean)
      .map((t) => [t.name, String(t.telefon || t.mobil || E.telefon || '').trim()].filter(Boolean).join(', '));
    if (!wir.length) { const n = ansprechName(w); if (n && n !== BEIDE) wir.push([n, E.telefon].filter(Boolean).join(', ')); }
    const angaben = [
      ['Bauvorhaben', [w.titel, w.nr ? `(${w.nr})` : ''].filter(Boolean).join(' ')],
      ['Objekt', werte.objekt],
      ['Klingel', o?.klingel], ['Etage', [o?.etage, o?.aufzug ? `Aufzug: ${o.aufzug}` : ''].filter((x) => String(x || '').trim()).join(', ')], ['Parken', o?.parken],
      ['Ansprechpartner vor Ort', vorOrt.join('\n')],
      ['Ihr Ansprechpartner bei uns', wir.join('\n')],
      ['Termin', w.baustart ? `Beginn am ${datumText(w.baustart)}` : 'nach Absprache'],
      ['Hinweise', w.hinweise],
    ].filter(([, v]) => String(v || '').trim());
    const zahl = [String(p.zahlungsziel || '').trim() ? `Zahlungsziel ${String(p.zahlungsziel).trim()} Tage` : '',
      String(p.skonto || '').trim() ? `${String(p.skonto).trim()} % Skonto${String(p.skontoTage || '').trim() ? ` bei Zahlung innerhalb von ${String(p.skontoTage).trim()} Tagen` : ''}` : ''].filter(Boolean).join(', ');
    const eur = (x) => (+x || 0).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
    const mehrere = L.bereiche.length > 1;
    return Besuch.brief({
      anschrift: Besuch.anschriftVon(p), betreff: textVon('textSubAuftragBetreff', werte), text: textVon('textSubAuftragEinleitung', werte),
      datei: `Auftrag_Subunternehmer_${w.nr || w.titel || 'Projekt'}_${werte.sub}`,
      danach: async ({ doc, y, M, R, NAVY, platz }) => {
        const t = (s, x, yy, o2) => doc.text(s, x, yy, o2);
        doc.setFontSize(9.5);
        for (const [kk, v] of angaben) {
          const ls = doc.splitTextToSize(String(v), R - M - 52);
          y = await platz(y, 4.6 * ls.length + 1);
          doc.setTextColor(110); t(kk, M, y); doc.setTextColor(30); t(ls, M + 52, y);
          y += 4.6 * ls.length + 1;
        }
        y += 4;
        const C = { pos: M, txt: M + 11, menge: 134, einh: 137, ep: 168, gp: R };
        const kopfZeile = async () => {
          y = await platz(y, 14);
          doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(...NAVY); t('Ihre Leistungen', M, y); y += 6;
          doc.setFontSize(8.5); doc.setTextColor(110);
          t('Pos.', C.pos, y); t('Leistung', C.txt, y); t('Menge', C.menge, y, { align: 'right' }); t('Einheit', C.einh, y); t('EP netto', C.ep, y, { align: 'right' }); t('GP netto', C.gp, y, { align: 'right' });
          doc.setDrawColor(200); doc.line(M, y + 1.5, R, y + 1.5); y += 6;
          doc.setFont('helvetica', 'normal'); doc.setTextColor(30);
        };
        await kopfZeile();
        let bi = 0;
        for (const b of L.bereiche) {
          bi++;
          if (mehrere) { y = await platz(y, 10); doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); t(`${bi} ${b.name}`, C.pos, y); doc.setFont('helvetica', 'normal'); y += 5; }
          let pi = 0;
          for (const z of b.zeilen) {
            pi++;
            doc.setFontSize(9);
            const ls = doc.splitTextToSize(z.text, C.menge - C.txt - 14);
            const lang = z.lang ? doc.splitTextToSize(z.lang, C.menge - C.txt - 14) : [];
            y = await platz(y, 4.3 * ls.length + 3.6 * lang.length + 2);
            t(mehrere ? `${bi}.${pi}` : String(pi), C.pos, y); t(ls, C.txt, y);
            t(String(z.menge).replace('.', ','), C.menge, y, { align: 'right' }); t(z.einheit, C.einh, y);
            t(z.ep > 0 ? eur(z.ep) : z.vg ? '' : 'nach Absprache', C.ep, y, { align: 'right' }); t(z.ep > 0 ? eur(z.gp) : '', C.gp, y, { align: 'right' });
            y += 4.3 * ls.length;
            if (lang.length) { doc.setFontSize(8); doc.setTextColor(100); t(lang, C.txt, y - 0.6); doc.setTextColor(30); y += 3.6 * lang.length; }
            doc.setDrawColor(230); doc.line(M, y - 1.8, R, y - 1.8); y += 1.6;
          }
        }
        y = await platz(y, 12);
        doc.setFont('helvetica', 'bold'); doc.setFontSize(10); t(L.vereinbart > 0 ? 'Vereinbarter Preis netto' : 'Summe netto', C.txt, y + 2); t(eur(L.summe), C.gp, y + 2, { align: 'right' }); doc.setFont('helvetica', 'normal'); y += 8;
        doc.setFontSize(9); doc.setTextColor(90);
        if (L.ohnePreis) { t('Positionen ohne Preis: nach Absprache bzw. Ihrem Angebot.', C.txt, y); y += 5; }
        if (zahl) { y = await platz(y, 6); t('Zahlungsbedingungen: ' + zahl, C.txt, y); y += 5; }
        doc.setTextColor(30); y += 3;
        doc.setFontSize(10.5);
        for (const z of String(textVon('textSubAuftrag', werte)).split('\n')) {
          for (const l of z.trim() ? doc.splitTextToSize(z, R - M) : ['']) { y = await platz(y, 5); t(l, M, y); y += 5; }
        }
        if (window.Unterschrift?.pdf) { y = await platz(y + 4, 34); try { await Unterschrift.pdf(doc, M, y + 4, { name: meinName() || wir[0]?.split(',')[0] || '', firma: firmaName() }); } catch (e) { console.warn('Unterschrift', e); } }
      },
    });
  }
  async function subAuftragAblegen(w, f) {
    const dk = 'wdok:' + w.id + ':' + f.name.replace(/[^\wäöüÄÖÜß.-]+/g, '_');
    await kvSet(dk, await datUrl(f));
    w.dokumente = [...(w.dokumente || []).filter((x) => x.key !== dk), { key: dk, name: f.name, t: Date.now(), art: 'subauftrag', typ: 'application/pdf', intern: true }];
    try { window.Buero?.ablage(w, f.name, f); } catch (e) { console.warn('Ablage', e); }
    return dk;
  }
  const saZeitleiste = async (p, text, art = 'notiz') => {
    p.zeitleiste = [...(Array.isArray(p.zeitleiste) ? p.zeitleiste : []), { id: uid(), t: Date.now(), art, text, wer: meinName().split(' ')[0] }];
    await Partner.speichern(p);
  };
  /** „Auftrag erstellen“: § 48b prüfen (Hinweis, nicht blockierend), PDF bauen, intern ablegen, ansehen. */
  async function subAuftragErstellen(w, pid) {
    const p = Partner.byId(pid); if (!p) return;
    const chk = frei48b(p);
    if (!chk.ok) {
      const pr = sheet('Auftrag an ' + (Partner.titel(p) || 'Partner'), [
        { label: chk.text, sub: 'Ohne gültige Bescheinigung gilt der Steuerabzug bei Bauleistungen. Nur ein Hinweis, DOM blockiert nichts.', icon: icon('x'), color: '#c0392b', value: 'warn' },
        { label: 'Trotzdem Auftrag erstellen', icon: icon('file'), value: 'ok' },
        { label: 'Abbrechen', icon: icon('back'), value: 'nein' }]);
      const bgs = $$('.sheet-bg'); bgs[bgs.length - 1]?.querySelector('[data-i="0"]')?.classList.add('s48');
      if ((await pr) !== 'ok') return;
    }
    const L = await subLeistungen(w, pid);
    if (!L.bereiche.length) return toast('Im gewählten Angebot hat dieser Subunternehmer keine Leistungen.', 4000);
    toast('Auftrag wird erstellt …');
    const f = await subAuftragPdf(w, p);
    const e = subEintrag(w, pid);
    Object.assign(e, { dokKey: await subAuftragAblegen(w, f), erstelltAm: heuteIso(), termin: w.baustart || '', netto: L.summe });
    await save(w);
    await neuZeichnen(w);
    await pdfAnsicht(f, f.name);
  }
  /** „Senden“: Versandweg wählen (Mail mit PDF, WhatsApp, PDF drucken), nie von selbst. Danach beauftragt + To-do „Bestätigung eintragen“. */
  async function subAuftragSenden(w, pid) {
    const p = Partner.byId(pid); const e = (w.subAuftraege || []).find((x) => x.partnerId === pid);
    if (!p || !e?.dokKey) return;
    const data = await kvGet(e.dokKey);
    if (!data) return toast('Das PDF ist auf diesem Gerät noch nicht da. Bitte kurz warten (Cloud-Abgleich).', 4000);
    const d = (w.dokumente || []).find((x) => x.key === e.dokKey);
    const f = new File([await (await fetch(data)).blob()], d?.name || 'Auftrag.pdf', { type: 'application/pdf' });
    const werte = { ...subWerte(w, p), termin: e.termin ? datumText(e.termin) : 'nach Absprache' };
    const weg = await Besuch.nachricht(p, 'Auftrag an ' + werte.sub, textVon('textSubAuftragMail', werte), textVon('textSubAuftragBetreff', werte), { anhang: f, datei: f.name.replace(/\.pdf$/i, '') });
    if (!wegGilt(weg)) return;
    const neu = e.stand === 'angefragt';
    if (neu) Object.assign(e, { stand: 'beauftragt', beauftragtAm: heuteIso() });
    e.weg = weg;
    await save(w);
    await saZeitleiste(p, `Auftrag ${neu ? '' : 'nochmal '}geschickt per ${Besuch.WEG_NAME[weg] || weg}: Projekt „${werte.projekt}“`, weg === 'mail' ? 'mail' : 'notiz');
    await todoZu(`subBeauftragen:${w.id}:${pid}`);
    if (neu && window.Todos) await Todos.anlegen({ text: `${werte.sub} nachhaken: Auftrag bestätigen lassen (${werte.projekt})`, faellig: plusTage(vorgabe('subBestaetigungTage')), prio: 'mittel', wer: projektWer(w),
      bezug: { kundeId: w.kundeId || '', vorgangId: w.id, partnerId: pid }, art: 'subBestaetigung', schluessel: `subBestaetigung:${w.id}:${pid}` });
    toast(neu ? `${werte.sub}: beauftragt` : 'Vermerkt');
    await neuZeichnen(w);
  }
  async function subAuftragBestaetigt(w, pid) {
    const p = Partner.byId(pid); if (!p) return;
    const e = subEintrag(w, pid);
    Object.assign(e, { stand: 'bestaetigt', bestaetigtAm: heuteIso() });
    await save(w);
    await saZeitleiste(p, `Auftrag bestätigt: Projekt „${w.titel || 'Projekt'}“`);
    await todoZu(`subBestaetigung:${w.id}:${pid}`); await todoZu(`subBeauftragen:${w.id}:${pid}`);
    toast('Bestätigung eingetragen');
    await neuZeichnen(w);
  }
  /** Abschnitt „Subunternehmer“ in der Projekt-Übersicht: je Sub Stand angefragt → beauftragt → bestätigt. */
  async function subAuftragKarte(el, w) {
    const l = await subAuftragListe(w);
    if (!el.isConnected) return;
    if (!l.length) { el.innerHTML = ''; return; }
    const rang = (s) => SA_STAND.findIndex(([id]) => id === s);
    el.innerHTML = `<div class="sec-h"><h2>Subunternehmer</h2><span class="count">${l.filter((s) => s.stand === 'bestaetigt').length}/${l.length}</span></div>
      <div class="card sa-karte"><ul class="sa-l">${l.map(({ partnerId: pid, e, stand }) => {
        const p = Partner.byId(pid), chk = frei48b(p);
        const info = [e?.dokKey ? `Auftrag erstellt am ${datumText(e.erstelltAm || heuteIso())}${e.netto ? ' · ' + eur2(e.netto) + ' netto' : ''}` : '',
          e?.beauftragtAm ? `beauftragt am ${datumText(e.beauftragtAm)}${e.weg ? ' per ' + (Besuch.WEG_NAME[e.weg] || e.weg) : ''}` : '',
          e?.bestaetigtAm ? `bestätigt am ${datumText(e.bestaetigtAm)}` : '', bpEinsatzKurz(w, pid)].filter(Boolean).join(' · ');
        const knopf = (attr, txt, ic, zweit = true) => `<button type="button" class="btn ${zweit ? 'secondary ' : ''}small" ${attr}="${esc(pid)}">${icon(ic)} ${txt}</button>`;
        return `<li class="sa-z" data-sa="${esc(pid)}">
          <div class="sa-kopf"><b>${esc(Partner.titel(p) || 'Partner')}</b>
            <span class="sa-schritte">${SA_STAND.map(([id, n]) => `<i class="${rang(stand) >= rang(id) ? 'on' : ''}">${n}</i>`).join('')}</span></div>
          ${info ? `<small class="muted">${esc(info)}</small>` : ''}
          ${chk.ok || stand === 'bestaetigt' ? '' : `<p class="sa-48b">${esc(chk.text)}</p>`}
          ${window.Vorbereiten?.subZeile(w, pid) || ''}
          <div class="sa-knoepfe">
            ${stand === 'angefragt' ? knopf('data-saneu', e?.dokKey ? 'Neu erstellen' : 'Auftrag erstellen', 'file', !!e?.dokKey) : ''}
            ${e?.dokKey ? knopf('data-saans', 'Ansehen', 'eye') : ''}
            ${e?.dokKey && stand !== 'bestaetigt' ? knopf('data-sasend', stand === 'angefragt' ? 'Senden' : 'Nochmal senden', 'mail', stand !== 'angefragt') : ''}
            ${stand === 'beauftragt' ? knopf('data-sabest', 'Bestätigung eintragen', 'check', false) : ''}
          </div></li>`;
      }).join('')}</ul>
      <p class="hint" style="margin:6px 0 0">Mit seinen Leistungen und seinem Preis, nie mit unseren Verkaufspreisen. DOM schickt nichts von selbst.</p></div>`;
    $$('[data-saneu]', el).forEach((b) => (b.onclick = () => subAuftragErstellen(w, b.dataset.saneu).catch((e) => { console.error(e); toast('Auftrag ging nicht: ' + e.message, 5000); })));
    $$('[data-sasend]', el).forEach((b) => (b.onclick = () => subAuftragSenden(w, b.dataset.sasend)));
    $$('[data-sabest]', el).forEach((b) => (b.onclick = () => subAuftragBestaetigt(w, b.dataset.sabest)));
    window.Vorbereiten?.binden(el, w, () => neuZeichnen(w)); // v153: Erinnern, Antwort erhalten
    $$('[data-saans]', el).forEach((b) => (b.onclick = async () => {
      const e = (w.subAuftraege || []).find((x) => x.partnerId === b.dataset.saans); const d = (w.dokumente || []).find((x) => x.key === e?.dokKey);
      if (d) await dateiZeigen(await kvGet(d.key), d);
    }));
  }
  // ---------- v152: Vergabe je Gewerk (Runde 19, A4/A5; ersetzt Runde 17 B2 „Sub direkt nach der Zusage beauftragen“) ----------
  // w.vergabe = { [gewerk]: { stand: 'angefragt'|'vergeben', partnerId, selbst, ek, mat, vk, t, wer, anfragen: [{ partnerId, t }], angebote: [{ partnerId, ek, t }] } }
  // Gewerk = Untertitel der Position (x.gewerk > z.kalk.g, sonst „Weitere Leistungen“, UT_SONST). Erst nach dem Vergeben gibt es den Auftrag an den Sub (v147).
  const VG_STAND = [['offen', 'offen'], ['angefragt', 'angefragt'], ['vergeben', 'vergeben']];
  const vgStand = (v) => (v?.stand === 'vergeben' ? 'vergeben' : v?.stand === 'angefragt' || v?.anfragen?.length ? 'angefragt' : 'offen');
  const r2v = (x) => Math.round((+x || 0) * 100) / 100;
  /** Gewerke des gewählten Angebots (Räume mit ihrem Angebotsteil): [{ g, name, vk, zeilen, v, vorschlag }]. Bedarf und Alternative zählen nicht. */
  function vergabeGewerke(w, list) {
    const A = window.Angebot?._intern; if (!A?.summen) return [];
    const m = new Map();
    for (const r of (list || []).filter((x) => x?.angebot?.positionen?.length)) {
      for (const z of A.summen(r.angebot.positionen, r.angebot.kalk).zeilen) {
        if (['bedarf', 'alternativ'].includes(z.art)) continue;
        const g = A.untertitelVon(z);
        if (!m.has(g)) m.set(g, { g, name: A.untertitelName(g), vk: 0, zeilen: [], raeume: [] });
        const e = m.get(g); e.vk += +z.gp || 0; e.zeilen.push(z); if (!e.raeume.includes(r.id)) e.raeume.push(r.id);
      }
    }
    return [...m.values()].map((e) => ({ ...e, vk: r2v(e.vk), v: w?.vergabe?.[e.g] || null, vorschlag: vgVorschlag(e) }));
  }
  /** Vorschlag: Subs aus dem Angebot (x.sub), danach Partner, deren Gewerk passt. Gesperrte nicht. */
  function vgVorschlag(e) {
    const out = [], P = window.Partner; if (!P) return out;
    const ok = (p) => p && !window.Sperre?.ist?.(p);
    for (const z of e.zeilen) { const id = z.sub?.partnerId; if (id && !out.some((x) => x.id === id) && ok(P.byId(id))) out.push({ id, warum: 'aus dem Angebot' }); }
    const gl = String(e.g || '').toLowerCase();
    for (const p of P.liste?.() || []) if (ok(p) && !out.some((x) => x.id === p.id) && (p.gewerke || []).some((y) => String(y.name || '').toLowerCase() === gl)) out.push({ id: p.id, warum: 'passt zum Gewerk' });
    return out;
  }
  /** Preis des Subs je Einheit: seine Zeile im Angebot, sonst seine Preisliste (kleinster Preis über alle Stufen). */
  function vgSubEp(z, pid) {
    const K = z.kalk || {}, mu = vgMatUns(z);
    if (z.sub?.partnerId === pid) return K.quelle === 'subpreisliste' ? +K.lohn || 0 : K.quelle === 'angefragt' ? 0 : Math.max(0, (+K.ekEp || 0) - mu);
    const p = window.Partner?.byId(pid), l = p && window.SubProfil ? SubProfil.preiseFuer(p, z.nr) : [];
    return l.length ? Math.min(...l) : 0;
  }
  const vgMatUns = (z) => { const K = z.kalk || {}; return ['vorlage', 'subpreisliste'].includes(K.quelle) && !K.matSub ? +K.mat || 0 : 0; };
  /** Einkauf beim Sub für ein Gewerk: { ek, mat (unser Material), fehlt (Positionen ohne Preis) }; '' = selbst (Einkauf der Kalkulation). */
  function vgPreis(e, pid) {
    let ek = 0, mat = 0, fehlt = 0;
    for (const z of e.zeilen) {
      const menge = +z.menge || 0;
      if (!pid) { ek += menge * (+z.kalk?.ekEp || 0); continue; }
      const ep = vgSubEp(z, pid), mu = vgMatUns(z);
      if (!(ep > 0)) fehlt++;
      ek += menge * ep; mat += menge * mu;
    }
    return { ek: r2v(ek), mat: r2v(mat), fehlt };
  }
  const vgName = (v) => (v?.selbst ? 'selbst' : Partner.titel(Partner.byId(v?.partnerId)) || 'Sub');
  const vgMargeText = (e, v) => { const ro = r2v(e.vk - (+v.ek || 0) - (+v.mat || 0)); return `Verkauft ${eur2(e.vk)}, ${v.selbst ? 'Einkauf selbst' : vgName(v)} ${eur2(v.ek)}${+v.mat > 0 ? `, unser Material ${eur2(v.mat)}` : ''}, Rohertrag ${eur2(ro)}`; };
  /** Partner mit Aufgaben im Projekt: vergebene Subs (sonst die Subs aus dem Angebot) und schon angelegte Aufträge. */
  function subBeteiligt(w) {
    const ids = new Set(), vg = Object.values(w?.vergabe || {});
    if (vg.some((v) => vgStand(v) === 'vergeben')) { for (const v of vg) if (vgStand(v) === 'vergeben' && v.partnerId) ids.add(v.partnerId); }
    else { try { for (const id of subIdsVon(gewaehlt(w))) ids.add(id); } catch {} }
    for (const e of w?.subAuftraege || []) if (e?.partnerId) ids.add(e.partnerId);
    return ids;
  }
  const zahlLesen = (s) => { let t = String(s || '').replace(/[€\s]/g, ''); if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.'); const n = +t; return isFinite(n) ? n : NaN; };
  /** Fenster: Einkaufspreis eintragen, Rohertrag sofort sichtbar. → Zahl oder null */
  function vgPreisFrage(titel, e, vor, mat, knopf, hinweis = '') {
    return new Promise((res) => {
      const bg = document.createElement('div'); bg.className = 'sheet-bg';
      bg.innerHTML = `<div class="sheet vg-sheet" role="dialog" aria-label="${esc(titel)}"><div class="sheet-h"><b>${esc(titel)}</b><button class="icon-btn" data-zu aria-label="Schließen">${icon('x')}</button></div>
        <div class="kform" style="padding:0 16px 16px">
          <label for="vgEk">Einkaufspreis netto für das Gewerk ${esc(e.name)}</label><input type="text" inputmode="decimal" id="vgEk" value="${vor > 0 ? esc(String(vor).replace('.', ',')) : ''}" placeholder="z. B. 4500" autocomplete="off">
          ${hinweis ? `<p class="hint">${esc(hinweis)}</p>` : ''}
          <p class="vg-marge" id="vgMarge"></p>
          <button class="btn block" id="vgOk" style="margin-top:10px">${icon('check')} ${esc(knopf)}</button></div></div>`;
      document.body.appendChild(bg); requestAnimationFrame(() => bg.classList.add('on'));
      const zeig = () => { const n = zahlLesen($('#vgEk', bg).value); $('#vgMarge', bg).textContent = isFinite(n) && $('#vgEk', bg).value.trim() ? `Verkauft ${eur2(e.vk)} · Einkauf ${eur2(n)}${mat > 0 ? ` · unser Material ${eur2(mat)}` : ''} · Rohertrag ${eur2(e.vk - n - mat)}` : `Verkauft ${eur2(e.vk)}`; };
      const zu = (v) => { bg.remove(); res(v); };
      bg.onclick = (ev) => { if (ev.target === bg || ev.target.closest('[data-zu]')) zu(null); };
      $('#vgEk', bg).oninput = zeig; zeig();
      $('#vgOk', bg).onclick = () => { const n = zahlLesen($('#vgEk', bg).value); if (!isFinite(n) || n < 0 || !$('#vgEk', bg).value.trim()) return toast('Bitte den Einkaufspreis eintragen.'); zu(r2v(n)); };
      setTimeout(() => $('#vgEk', bg)?.focus(), 80);
    });
  }
  const vgEintrag = (w, g) => { w.vergabe = w.vergabe && typeof w.vergabe === 'object' ? w.vergabe : {}; return (w.vergabe[g] ??= {}); };
  /** Sub wählen: Vorschläge, angefragte (mit Preis), „Anderer …“, optional „Machen wir selbst“. → pid | '__selbst' | null */
  async function vgSubWaehlen(e, titel, selbst) {
    const v = e.v || {}, ang = v.angebote || [];
    const ids = [...ang.map((a) => a.partnerId), ...(v.anfragen || []).map((a) => a.partnerId), ...e.vorschlag.map((x) => x.id)].filter((id, i, l) => l.indexOf(id) === i && Partner.byId(id));
    const items = ids.map((id) => {
      const a = ang.find((x) => x.partnerId === id), vs = e.vorschlag.find((x) => x.id === id), pz = vgPreis(e, id);
      const preis = a ? `Angebot ${eur2(a.ek)}` : pz.ek > 0 ? `Preis ${eur2(pz.ek)}${pz.fehlt ? ` (${pz.fehlt} ohne Preis)` : ''}` : 'noch kein Preis';
      return { label: Partner.titel(Partner.byId(id)) || 'Partner', sub: [vs?.warum, (v.anfragen || []).some((x) => x.partnerId === id) ? 'angefragt' : '', preis].filter(Boolean).join(' · '), icon: icon('user'), value: id };
    });
    const w2 = await sheet(titel, [...items, { label: 'Anderer Subunternehmer …', sub: 'aus der Liste wählen', icon: icon('users'), value: '__anderer' },
      ...(selbst ? [{ label: 'Machen wir selbst', sub: 'Einkauf wie kalkuliert', icon: icon('home'), value: '__selbst' }] : [])]);
    if (!w2) return null;
    if (w2 === '__anderer') return (await Partner.waehlen()) || null;
    if (w2 !== '__selbst') { const p = Partner.byId(w2); if (window.Sperre?.ist?.(p) && !(await Sperre.pruefen(p, 'Gewerk vergeben', Partner.speichern))) return null; }
    return w2;
  }
  async function vergabeVergeben(w, list, g) {
    const e = vergabeGewerke(w, list).find((x) => x.g === g); if (!e) return;
    const pid = await vgSubWaehlen(e, `Gewerk ${e.name} vergeben an`, true); if (!pid) return;
    const selbst = pid === '__selbst', ang = (e.v?.angebote || []).find((a) => a.partnerId === pid), pz = vgPreis(e, selbst ? '' : pid);
    const vor = ang ? ang.ek : pz.ek;
    const ek = await vgPreisFrage(selbst ? `${e.name}: machen wir selbst` : `${e.name} an ${Partner.titel(Partner.byId(pid))}`, e, vor, selbst ? 0 : pz.mat, 'Vergeben',
      selbst ? 'Vorausgefüllt mit dem Einkauf der Kalkulation.' : ang ? 'Vorausgefüllt mit seinem Angebot.' : pz.fehlt ? `Vorausgefüllt aus Angebot und Preisliste, ${pz.fehlt} ${pz.fehlt === 1 ? 'Position hat' : 'Positionen haben'} keinen Preis des Subs. Bitte den echten Preis eintragen.` : 'Vorausgefüllt aus Angebot und Preisliste des Subs. Bitte den echten Preis eintragen.');
    if (ek === null) return;
    const v = vgEintrag(w, g);
    Object.assign(v, { stand: 'vergeben', partnerId: selbst ? '' : pid, selbst, ek, mat: selbst ? 0 : pz.mat, vk: e.vk, t: Date.now(), wer: window.Kalender?.wer?.() || '' });
    await save(w);
    if (!selbst) { try { await saZeitleiste(Partner.byId(pid), `Gewerk ${e.name} vergeben: Projekt „${w.titel || 'Projekt'}“, ${eur2(ek)} netto`); } catch (er) { console.warn(er); } }
    await todoZu(`vergabe:${w.id}:${g}`);
    const offen = vergabeGewerke(w, list).filter((x) => vgStand(x.v) !== 'vergeben');
    if (!offen.length && (await abTodoNachVergabe(w, list))) toast('Alle Gewerke vergeben. To-do „Auftragsbestätigung schicken“ ist angelegt.', 5000);
    else toast(`${e.name} vergeben. ${vgMargeText(e, v)}`, 5000);
    await neuZeichnen(w);
  }
  async function vergabeAnfragen(w, list, g) {
    const e = vergabeGewerke(w, list).find((x) => x.g === g); if (!e) return;
    const pid = await vgSubWaehlen(e, `Gewerk ${e.name}: wen anfragen?`, false); if (!pid) return;
    let bilder = [];
    try { const k = Kunden.byId(w.kundeId); if (k) bilder = (await Bilder.laden(k.id, w.objektId || '')).bilder.filter((b) => b.projektId === w.id); } catch {}
    const ok = await Pruefen.anSub(w, list, bilder, { pid, bereiche: e.raeume }); // nur die Bereiche mit diesem Gewerk
    if (!ok) return;
    const v = vgEintrag(w, g);
    if (v.stand !== 'vergeben') v.stand = 'angefragt';
    v.anfragen = [...(v.anfragen || []).filter((x) => x.partnerId !== pid), { partnerId: pid, t: Date.now() }];
    await save(w);
    await neuZeichnen(w);
  }
  async function vergabePreisEintragen(w, list, g) {
    const e = vergabeGewerke(w, list).find((x) => x.g === g); if (!e) return;
    const l = (e.v?.anfragen || []).filter((x) => Partner.byId(x.partnerId));
    let pid = l[0]?.partnerId;
    if (l.length > 1) pid = await sheet('Preis von wem?', l.map((x) => ({ label: Partner.titel(Partner.byId(x.partnerId)), sub: (e.v.angebote || []).find((a) => a.partnerId === x.partnerId) ? 'Preis schon eingetragen' : 'noch kein Preis', icon: icon('user'), value: x.partnerId })));
    if (!pid) return;
    const alt = (e.v.angebote || []).find((a) => a.partnerId === pid);
    const ek = await vgPreisFrage(`Angebot von ${Partner.titel(Partner.byId(pid))}`, e, alt?.ek || 0, vgPreis(e, pid).mat, 'Preis eintragen', 'Preis aus seinem Angebot, netto. Danach vergleichen und vergeben.');
    if (ek === null) return;
    const v = vgEintrag(w, g);
    v.angebote = [...(v.angebote || []).filter((a) => a.partnerId !== pid), { partnerId: pid, ek, t: Date.now() }];
    await save(w);
    await neuZeichnen(w);
  }
  /** Abschnitt „Vergabe“ in der Projekt-Übersicht: je Gewerk offen → angefragt → vergeben, Vorschlag, Vergleich, Marge. */
  async function vergabeKarte(el, w, list) {
    if (!['geplant', ''].includes(norm(w.status))) { el.innerHTML = ''; return; }
    const A = window.Angebot._intern; await A.preisliste();
    const l = vergabeGewerke(w, list);
    if (!el.isConnected) return;
    if (!l.length) { el.innerHTML = ''; return; }
    const rang = (s) => VG_STAND.findIndex(([id]) => id === s);
    const n = l.filter((e) => vgStand(e.v) === 'vergeben').length;
    el.innerHTML = `<div class="sec-h"><h2>Vergabe</h2><span class="count">${n}/${l.length}</span></div>
      <div class="card sa-karte vg-karte"><ul class="sa-l">${l.map((e) => {
        const st = vgStand(e.v), v = e.v || {};
        const ang = (v.angebote || []).slice().sort((a, b) => a.ek - b.ek);
        const vs = e.vorschlag[0];
        const info = st === 'vergeben' ? `<p class="vg-marge">${esc(vgMargeText(e, v))}</p>`
          : `<small class="muted">${esc([`Verkauft ${eur2(e.vk)}`, vs ? `Vorschlag: ${Partner.titel(Partner.byId(vs.id))} (${vs.warum})` : 'Noch kein passender Sub'].join(' · '))}</small>`;
        const vergl = st !== 'vergeben' && (v.anfragen || []).length ? `<ul class="vg-vergl">${(v.anfragen || []).map((x) => ({ x, a: ang.find((a) => a.partnerId === x.partnerId) })).sort((p, q) => (p.a ? p.a.ek : 1e12) - (q.a ? q.a.ek : 1e12))
          .map(({ x, a }) => `<li>${esc(Partner.titel(Partner.byId(x.partnerId)) || 'Partner')}: ${a ? `${esc(eur2(a.ek))} · Rohertrag ${esc(eur2(e.vk - a.ek - vgPreis(e, x.partnerId).mat))}` : 'noch kein Preis'}</li>`).join('')}</ul>` : '';
        const knopf = (attr, txt, ic, zweit = true) => `<button type="button" class="btn ${zweit ? 'secondary ' : ''}small" ${attr}="${esc(e.g)}">${icon(ic)} ${txt}</button>`;
        return `<li class="sa-z vg-z" data-vg="${esc(e.g)}">
          <div class="sa-kopf"><b>${esc(e.name)}</b><span class="sa-schritte">${VG_STAND.map(([id, nn]) => `<i class="${rang(st) >= rang(id) ? 'on' : ''}">${nn}</i>`).join('')}</span></div>
          ${info}${vergl}
          <div class="sa-knoepfe">
            ${st !== 'vergeben' ? knopf('data-vgvg', 'Vergeben', 'check', false) + knopf('data-vganf', 'Anfragen', 'mail') : ''}
            ${st === 'angefragt' ? knopf('data-vgpr', 'Preis eintragen', 'euro') : ''}
            ${st === 'vergeben' ? knopf('data-vgweg', 'Ändern', 'edit') : ''}
          </div></li>`;
      }).join('')}</ul>
      <p class="hint" style="margin:6px 0 0">${n < l.length ? 'Erst vergeben, dann unten den Auftrag an den Sub schicken. ' : ''}Der echte Einkauf zeigt gleich den Rohertrag. DOM schickt nichts von selbst.</p></div>`;
    const fehler = (er) => { console.error(er); toast('Ging nicht: ' + er.message, 5000); };
    $$('[data-vgvg]', el).forEach((b) => (b.onclick = () => vergabeVergeben(w, list, b.dataset.vgvg).catch(fehler)));
    $$('[data-vganf]', el).forEach((b) => (b.onclick = () => vergabeAnfragen(w, list, b.dataset.vganf).catch(fehler)));
    $$('[data-vgpr]', el).forEach((b) => (b.onclick = () => vergabePreisEintragen(w, list, b.dataset.vgpr).catch(fehler)));
    $$('[data-vgweg]', el).forEach((b) => (b.onclick = async () => {
      const v = w.vergabe?.[b.dataset.vgweg]; if (!v) return;
      if (!confirm('Vergabe dieses Gewerks zurücknehmen? Ein schon erstellter Auftrag an den Sub bleibt, wie er ist.')) return;
      v.stand = (v.anfragen || []).length ? 'angefragt' : 'offen'; delete v.partnerId; delete v.ek; delete v.mat; delete v.selbst;
      await save(w); await neuZeichnen(w);
    }));
  }
  // ---------- v148: Dringlichkeit gelb, Baustart mitteilen, Vorauszahlung (Runde 17, B3 B4 B5 B7) ----------
  const tageBis = (iso) => (iso ? -seitTagen(iso) : null);
  /** Subs des Projekts (Preise im gewählten Angebot oder in w.subAuftraege), die noch nicht bestätigt haben. Braucht AngebotDaten im Speicher. */
  function subOffenIds(w) {
    const ids = subBeteiligt(w);
    return [...ids].filter((id) => window.Partner?.byId(id) && (w.subAuftraege || []).find((e) => e.partnerId === id)?.stand !== 'bestaetigt');
  }
  const subOffenNamen = (w) => subOffenIds(w).map((id) => Partner.titel(Partner.byId(id))).filter(Boolean).join(', ');
  /** Gelb (B3): eingeplant, Baustart in höchstens Vorgabe subBestaetigungVorBaustart Tagen, ein Sub hat nicht bestätigt.
   *  x = Vorgang (rechnet live) oder Eintrag aus projectIndex (Feld subOffen). → Anzahl offener Subs oder 0. */
  function subGelb(x) {
    if (!x || norm(x.status) !== 'geplant' || !x.baustart) return 0;
    const v = vorgabe('subBestaetigungVorBaustart'), N = v === '' || v === null || v === undefined ? 5 : +v;
    if (!(tageBis(x.baustart) <= N)) return 0;
    return x.subOffen !== undefined ? +x.subOffen || 0 : subOffenIds(x).length;
  }
  /** Kleine Hinweise in Projektlisten (Karte, PC-Tabelle, Dashboard): Unterschrift ausstehend (v151), Sub-Bestätigung fehlt (v148). */
  function listeHinweise(x) {
    const vg = +x?.vgOffen || 0;
    return (x?.ua ? ' <span class="pc-gelb pc-ua">Unterschrift ausstehend</span>' : '') + (+x?.erinOffen ? ' <span class="pc-gelb pc-erin">Sub hat nicht geantwortet</span>' : '') + (vg ? ` <span class="pc-gelb pc-vg">${vg === 1 ? '1 Gewerk' : vg + ' Gewerke'} nicht vergeben</span>` : '') + (subGelb(x) ? ' <span class="pc-gelb">Sub-Bestätigung fehlt</span>' : '');
  }
  function subGelbHtml(w) {
    const n = subGelb(w); if (!n) return '';
    const t = tageBis(w.baustart);
    return `<div class="sub-gelb">${n === 1 ? 'Ein Subunternehmer hat' : n + ' Subunternehmer haben'} noch nicht bestätigt: ${esc(subOffenNamen(w))} · Baustart ${t <= 0 ? 'heute' : t === 1 ? 'morgen' : `in ${t} Tagen`}</div>`;
  }
  const WTAG = (iso) => (iso ? new Date(iso + 'T12:00').toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
  /** Projekt-Ansprechpartner mit Telefon für {ansprechpartner}. */
  function bsAnsprech(w) {
    const team = window.Kalender?.team?.() || [], ftel = String(window.PL?.einstellungen?.telefon || '').trim();
    const l = ansprechIds(w).map((id) => team.find((t) => t.id === id)).filter(Boolean).map((t) => [t.name, String(t.telefon || t.mobil || ftel).trim()].filter(Boolean).join(', '));
    if (!l.length) { const n = ansprechName(w); if (n && n !== BEIDE) l.push([n, ftel].filter(Boolean).join(', ')); }
    return l.join(' oder ') || firmaName();
  }
  /** Empfänger beim Baustart: Kunde und beteiligte Subs (Preise im gewählten Angebot oder Auftrag), je mit letzter Mitteilung. */
  async function bsEmpfaenger(w) {
    const out = [], k = Kunden.byId(w.kundeId);
    if (k) out.push({ an: 'kunde', kunde: true, name: Kunden.name(k) || 'Kunde' });
    if (window.AngebotDaten) await AngebotDaten.liste(w);
    const ids = subBeteiligt(w);
    for (const id of ids) {
      const p = window.Partner?.byId(id); if (!p) continue;
      const e = (w.subAuftraege || []).find((x) => x.partnerId === id);
      out.push({ an: id, p, name: Partner.titel(p) || 'Partner', imAuftrag: !!w.baustart && e?.termin === w.baustart, auftrag: !!e?.dokKey });
    }
    for (const e of out) {
      const l = (w.baustartInfo || []).filter((x) => x.an === e.an);
      e.letzt = l[l.length - 1] || null;
      e.aktuell = !!e.letzt && e.letzt.datum === (w.baustart || '');
      e.verschoben = !!e.letzt && !e.aktuell && !!e.letzt.datum;
    }
    return w.baustart ? out : out.filter((e) => e.verschoben); // Baustart wieder offen: nur wer einen Termin kannte
  }
  const bsWeg = (x) => `mitgeteilt am ${new Date(x.t).toLocaleDateString('de-DE')} per ${Besuch.WEG_NAME[x.weg] || x.weg}`;
  /** Zeile in der Statuskarte: wem der aktuelle Baustart schon mitgeteilt ist, Knopf zum (erneuten) Informieren. */
  function bsInfoZeile(w) {
    if (!w.baustart) return '';
    const team = new Map();
    for (const x of w.baustartInfo || []) if (x.datum === w.baustart) team.set(x.an, x);
    const namen = [...team.values()].map((x) => `${x.an === 'kunde' ? 'Kunde' : Partner.titel(Partner.byId(x.an)) || 'Partner'} ${bsWeg(x)}`);
    return `${namen.length ? `<p class="hint bsi-zeile" style="margin:0 0 4px">Baustart ${esc(namen.join(' · '))}</p>` : ''}
      ${w.baustartFrage ? '' : `<button type="button" class="link-add" data-bsinfo style="margin:0 0 6px">${icon('mail')} Kunde und Subunternehmer informieren</button>`}`;
  }
  /** Karte „Kunde und Subunternehmer informieren?“ bzw. „Baustart verschoben“ (B4/B5). Je Empfänger „Mitteilen“, Weg wählbar, nie von selbst. */
  async function bsInfoKarte(el, w) {
    if (!w.baustartFrage || !['geplant', ''].includes(norm(w.status))) { el.innerHTML = ''; return; }
    const l = await bsEmpfaenger(w);
    if (!el.isConnected) return;
    if (!l.length) { el.innerHTML = ''; return; }
    const versch = l.some((e) => e.verschoben);
    const titel = !w.baustart ? 'Baustart wieder offen: Kunde und Subunternehmer informieren?' : versch ? 'Baustart verschoben: Kunde und Subunternehmer informieren?' : 'Kunde und Subunternehmer informieren?';
    const stand = (e) => (e.aktuell ? (e.imAuftrag ? 'Termin steht auch im Auftrag' : '')
      : e.verschoben ? `${w.baustart ? 'noch nicht über die Verschiebung informiert' : 'weiß noch nicht, dass der Termin offen ist'} (bisher: ${WTAG(e.letzt.datum)})`
      : e.kunde ? 'noch nicht mitgeteilt' : e.imAuftrag ? 'steht schon im Auftrag, Mitteilen geht trotzdem' : e.auftrag ? 'Termin noch nicht im Auftrag: kurze Terminmitteilung' : 'noch nicht mitgeteilt');
    el.innerHTML = `<div class="card bsi-karte sab-karte">
      <b>${esc(titel)}</b>
      <p class="hint">${w.baustart ? `Baustart am ${esc(WTAG(w.baustart))}.` : 'Es gibt gerade keinen Baustart.'} Je Empfänger den Weg wählen (Mail, WhatsApp oder PDF zum Drucken). DOM schickt nichts von selbst.</p>
      <ul class="sab-l">${l.map((e) => `<li data-bsz="${esc(e.an)}"><span class="sab-t"><b>${esc(e.kunde ? 'Kunde: ' + e.name : e.name)}</b>${stand(e) ? `<small class="${e.verschoben ? 'bsi-alt' : ''}">${esc(stand(e))}</small>` : ''}</span>
        ${e.aktuell ? `<span class="muted sab-ok">${esc(bsWeg(e.letzt))}</span>` : `<button type="button" class="btn secondary small" data-bsi="${esc(e.an)}">${icon('mail')} Mitteilen</button>`}</li>`).join('')}</ul>
      <button type="button" class="link-add" data-bsinein>${icon(l.every((e) => e.aktuell) ? 'check' : 'x')} ${l.every((e) => e.aktuell) ? 'Fertig' : 'Nicht nötig'}</button></div>`;
    $$('[data-bsi]', el).forEach((b) => (b.onclick = () => bsMitteilen(w, b.dataset.bsi).catch((e) => { console.error(e); toast('Ging nicht: ' + e.message, 4000); })));
    $('[data-bsinein]', el).onclick = async () => { delete w.baustartFrage; await save(w); await neuZeichnen(w); };
  }
  async function bsMitteilen(w, an) {
    const e = (await bsEmpfaenger(w)).find((x) => x.an === an); if (!e) return;
    const k = Kunden.byId(w.kundeId), o = k && w.objektId ? Kunden.objekt(k, w.objektId) : null;
    const art = !w.baustart ? 'Offen' : e.verschoben ? 'Verschoben' : '';
    const alt = e.verschoben ? e.letzt.datum : '';
    const werte = { anrede: e.kunde ? Kunden.briefAnrede(k) : String(e.p.inhaber || '').trim() ? `Hallo ${String(e.p.inhaber).trim()},` : 'Hallo,',
      datum: WTAG(w.baustart), neu: WTAG(w.baustart), alt: WTAG(alt), projekt: w.titel || 'Projekt', objekt: Kunden.einzeilig(o?.adresse || w.address || ''), ansprechpartner: bsAnsprech(w), einsatz: e.kunde ? '' : bpEinsatzSatz(w, an) };
    const ziel = e.kunde ? nachfassEmpfaenger(k) : e.p;
    const titel = `${art === 'Offen' ? 'Baustart offen' : art === 'Verschoben' ? 'Baustart verschoben' : 'Baustart'}: ${e.name}`;
    const datei = `Baustart_${w.titel || 'Projekt'}${e.kunde ? '' : '_' + e.name}`;
    const weg = await Besuch.nachricht(ziel, titel, textVon(`textBaustart${art}${e.kunde ? 'Kunde' : 'Sub'}`, werte), textVon(`textBaustart${art}Betreff`, werte),
      e.kunde ? { mail: Kunden.angebotMail(k), mailLabel: 'für Angebote', anschrift: Kunden.postanschrift(k) || undefined, datei } : { datei });
    if (!wegGilt(weg)) return;
    w.baustartInfo = [...(w.baustartInfo || []), { an, datum: w.baustart || '', t: Date.now(), weg }];
    await save(w);
    const was = art === 'Offen' ? `Baustart ${datumText(alt)} abgesagt, neuer Termin folgt` : art === 'Verschoben' ? `Baustart verschoben vom ${datumText(alt)} auf ${datumText(w.baustart)}` : `Baustart ${datumText(w.baustart)}`;
    const text = `${was}, mitgeteilt per ${Besuch.WEG_NAME[weg] || weg}: Projekt „${w.titel || 'Projekt'}“`;
    if (e.kunde) {
      const kk = Kunden.byId(w.kundeId) || k;
      kk.zeitleiste = [...(Array.isArray(kk.zeitleiste) ? kk.zeitleiste : []), { id: uid(), t: Date.now(), art: weg === 'mail' ? 'mail' : 'notiz', text, wer: meinName().split(' ')[0] }];
      await Kunden.speichern(kk);
    } else await saZeitleiste(e.p, text, weg === 'mail' ? 'mail' : 'notiz');
    toast('Vermerkt');
    await neuZeichnen(w);
  }
  /** B7: Hinweis „Vorauszahlung vor Baustart fällig“, solange keine Abschlagsrechnung dieses Teils (r.stufe) bezahlt ist. */
  async function vzHinweis(el, w) {
    const A = window.Angebot._intern, t = A.vzTeil(w);
    if (!t || norm(w.status) !== 'geplant') { el.innerHTML = ''; return; }
    let bez = false, da = false;
    try {
      await Rechnung.laden();
      const l = Rechnung.fuerProjekt(w.id).filter((r) => r.art === 'abschlag' && Rechnung.gilt(r) && +r.stufe === t);
      da = l.length > 0; bez = l.some((r) => r.bezahlt);
    } catch (e) { console.warn('Vorauszahlung', e); }
    if (!el.isConnected) return;
    const plan = (Array.isArray(w.abschlagPlan) && w.abschlagPlan.length ? w.abschlagPlan : vorgabe('abschlagPlan')) || [];
    el.innerHTML = bez ? '' : `<p class="stk-tipp warn vz-faellig" style="margin:0 0 6px">Vorauszahlung vor Baustart fällig<small class="muted">${esc(`${t}. Teil, ${String(plan[t - 1]).replace('.', ',')} % · ${da ? 'Rechnung geschrieben, noch nicht bezahlt' : 'noch keine Rechnung'}`)}</small></p>`;
  }
  // ---------- v149: Bauzeitenplan (optional, Runde 17, B6) ----------
  // w.bauplan = [{ id, partnerId?, text, von, bis, notiz }]. Ganz freiwillig: ohne Plan läuft alles nur mit dem Baustart.
  // Keine Warnung bei Doppelbelegung eines Subs (Wunsch Felix). Nichts geht von selbst raus.
  const bpZeilen = (w) => (Array.isArray(w?.bauplan) ? w.bauplan : []);
  const bpBis = (z) => z.bis || z.von || '';
  const bpName = (z) => {
    const p = z.partnerId ? window.Partner?.byId(z.partnerId) : null;
    const n = p ? Partner.titel(p) || 'Subunternehmer' : '';
    return [n, String(z.text || '').trim()].filter(Boolean).join(' · ') || 'Ohne Bezeichnung';
  };
  const bpDM = (iso) => (iso ? `${+iso.slice(8, 10)}.${+iso.slice(5, 7)}.` : '');
  const bpTag = (iso) => (iso ? new Date(iso + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' }) : '');
  const bpVonBis = (z) => (z.von ? (bpBis(z) !== z.von ? `${bpDM(z.von)}–${bpDM(bpBis(z))}` : bpDM(z.von)) : '');
  /** Bauende laut Plan = spätestes Bis (leer ohne Plan). */
  const bpEnde = (w) => bpZeilen(w).map(bpBis).filter(Boolean).sort().pop() || '';
  function bpEndeHtml(w) {
    const e = bpEnde(w);
    return e ? `<p class="hint bp-ende" style="margin:0 0 6px">Bauende laut Bauzeitenplan: ${esc(WTAG(e))}</p>` : '';
  }
  /** „Einsatz 3.12.–7.12.“ für die Sub-Zeile (v147). */
  function bpEinsatzKurz(w, pid) {
    const l = bpZeilen(w).filter((z) => z.partnerId === pid && z.von).map(bpVonBis);
    return l.length ? 'Einsatz ' + l.join(', ') : '';
  }
  /** {einsatz} in der Baustart-Mitteilung an den Sub: Satz aus Vorgabe textEinsatz, ohne Einsatz leer (Zeile fällt weg). */
  function bpEinsatzSatz(w, pid) {
    const l = bpZeilen(w).filter((z) => z.partnerId === pid && z.von).map((z) => (bpBis(z) !== z.von ? `${bpTag(z.von)} bis ${bpTag(bpBis(z))}` : bpTag(z.von)));
    return l.length ? vorgabeText('textEinsatz', { zeitraum: l.join(', ') }).trim() : '';
  }
  /** Für projectIndex (Kalender): nur eingeplant oder läuft. */
  function bpIndex(w) {
    if (!['geplant', ''].includes(norm(w.status))) return [];
    return bpZeilen(w).filter((z) => z.von).map((z) => ({ t: bpName(z), von: z.von, bis: bpBis(z) }));
  }
  /** Kalender: ein ganztägiger Eintrag je Werktag eines Einsatzes (vorausgerechnet, kein Termin). */
  function bpKalender(idx, von, bis) {
    const out = [];
    if (vorgabe('bauplanKalender') === 'nein') return out;
    for (const x of idx || []) for (const [i, z] of (x.einsatz || []).entries()) {
      const d = new Date(z.von + 'T12:00'), ende = z.bis || z.von;
      for (let n = 0; n < 370; n++) {
        const s = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        if (s > ende || s > bis) break;
        if (s >= von && d.getDay() % 6) out.push({ typ: 'bauplan', art: 'baustelle', id: `bp-${x.id}-${i}-${s}`, projektId: x.id, kundeId: x.kundeId, datum: s, ganztag: true,
          titel: `Einsatz: ${z.t}`, sub: [x.titel, `${bpDM(z.von)}–${bpDM(ende)}`].filter(Boolean).join(' · ') });
        d.setDate(d.getDate() + 1);
      }
    }
    return out;
  }
  /** Balken nach Wochen (Mo–Fr), Wochenenden fallen weg. */
  function bpChart(w) {
    const l = bpZeilen(w).filter((z) => z.von);
    if (!l.length) return '';
    const D = (s) => new Date(s + 'T12:00');
    const min = l.map((z) => z.von).sort()[0], max = l.map(bpBis).sort().pop();
    const start = D(min); start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    const pos = (s, ende) => {
      const t = Math.round((D(s) - start) / 864e5), wk = Math.floor(t / 7), dw = t % 7;
      return dw > 4 ? (ende ? wk * 5 + 4 : (wk + 1) * 5) : wk * 5 + dw;
    };
    const W = Math.min(104, Math.floor(Math.round((D(max) - start) / 864e5) / 7) + 1), N = W * 5;
    const kw = (d) => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7)); return Math.ceil(((t - new Date(Date.UTC(t.getUTCFullYear(), 0, 1))) / 864e5 + 1) / 7); };
    const wochen = Array.from({ length: W }, (_, i) => { const d = new Date(start); d.setDate(d.getDate() + i * 7); return `<span style="grid-column:${i * 5 + 1}/span 5">KW ${kw(d)} · ${d.getDate()}.${d.getMonth() + 1}.</span>`; }).join('');
    const h = heuteIso(), hc = h >= min && h <= max && (D(h).getDay() % 6) ? pos(h) : -1;
    const spur = (inhalt) => `<div class="bp-spur" style="grid-template-columns:repeat(${N},minmax(13px,1fr));--w:${W}">${hc >= 0 && hc < N ? `<i class="bp-heute" style="grid-column:${hc + 1}"></i>` : ''}${inhalt}</div>`;
    const zeilen = l.map((z) => {
      let a = pos(z.von), b = pos(bpBis(z), true); if (b < a) b = a; a = Math.min(a, N - 1); b = Math.min(b, N - 1);
      return `<div class="bp-r"><span class="bp-lab">${esc(bpName(z))}</span>${spur(`<b class="bp-bar ${z.partnerId ? 'sub' : ''}" style="grid-column:${a + 1}/${b + 2}" title="${esc(bpVonBis(z))}"></b>`)}</div>`;
    }).join('');
    return `<div class="bp-scroll"><div class="bp-chart" style="min-width:${110 + N * 13}px"><div class="bp-r bp-kopf"><span class="bp-lab"></span>${spur(wochen)}</div>${zeilen}</div></div>`;
  }
  const bpOffen = new Set();
  /** Abschnitt „Bauzeitenplan (optional)“ in der Projekt-Übersicht, zu und unauffällig, solange er leer ist. */
  async function bauplanKarte(el, w) {
    const st = norm(w.status), l = bpZeilen(w);
    if (!['geplant', ''].includes(st) && !l.length) { el.innerHTML = ''; return; }
    let subs = [];
    try { subs = (await subAuftragListe(w)).map((s) => s.partnerId); } catch {}
    for (const e of w.subAuftraege || []) if (e?.partnerId && !subs.includes(e.partnerId) && window.Partner?.byId(e.partnerId)) subs.push(e.partnerId);
    if (!el.isConnected) return;
    const ende = bpEnde(w);
    const zf = l.length ? `${l.length} ${l.length === 1 ? 'Eintrag' : 'Einträge'}${ende ? ' · Bauende ' + bpTag(ende) : ''}` : 'Nur bei Bedarf. Ohne Plan reicht der Baustart.';
    el.innerHTML = `<details class="more card bs bp-karte" ${bpOffen.has(w.id) ? 'open' : ''}><summary>${icon('calendar')}<span>Bauzeitenplan (optional)<small>${esc(zf)}</small></span>${icon('chevron', 'more-chev')}</summary>
      ${bpChart(w)}
      <ul class="bp-l">${l.map((z) => `<li class="bp-z" data-bpz="${esc(z.id)}">
        ${l.length > 1 ? griffHtml() : ''}
        <div class="bp-f">
          ${z.partnerId ? `<b class="bp-sub">${esc(Partner.titel(Partner.byId(z.partnerId)) || 'Subunternehmer')}</b>` : ''}
          <input type="text" data-bpf="text" value="${esc(z.text || '')}" placeholder="${z.partnerId ? 'Was? (optional)' : 'Gewerk oder Text, z. B. Estrich trocknen'}">
          <div class="bp-dat"><label>von<input type="date" data-bpf="von" value="${esc(z.von || '')}"></label><label>bis<input type="date" data-bpf="bis" value="${esc(z.bis || '')}"></label></div>
          <input type="text" data-bpf="notiz" value="${esc(z.notiz || '')}" placeholder="Notiz (optional)">
        </div>
        <button type="button" class="icon-btn bp-weg" data-bpweg aria-label="Zeile löschen">${icon('x')}</button></li>`).join('')}</ul>
      <div class="bp-neu">${subs.map((pid) => `<button type="button" class="btn secondary small" data-bpneu="${esc(pid)}">${icon('plus')} Einsatz ${esc(Partner.titel(Partner.byId(pid)) || 'Subunternehmer')}</button>`).join('')}
        <button type="button" class="btn secondary small" data-bpneu="">${icon('plus')} Eigene Zeile</button></div>
      ${l.some((z) => z.von) ? `<button type="button" class="link-add" data-bppdf>${icon('file')} Plan als PDF an Kunde oder Subunternehmer</button>` : ''}
      <p class="hint" style="margin:6px 0 0">Ganz freiwillig, z. B. für größere Baustellen. Ein Subunternehmer darf sich überschneiden. DOM schickt nichts von selbst.</p></details>`;
    const neu = () => bauplanKarte(el, w).catch((e) => console.warn('Bauzeitenplan', e));
    const sichern = async () => {
      delete w.isNew; await save(w);
      const be = $('#wBpEnde'); if (be) be.innerHTML = bpEndeHtml(w);
      if ($('#wSubAuf')) subAuftragKarte($('#wSubAuf'), w).catch(() => {}); // „Einsatz …“ in der Sub-Zeile
      neu();
    };
    $('details', el).ontoggle = (e) => (e.target.open ? bpOffen.add(w.id) : bpOffen.delete(w.id));
    $$('[data-bpneu]', el).forEach((b) => (b.onclick = async () => {
      const da = bpZeilen(w).map(bpBis).filter(Boolean).sort().pop();
      let von = w.baustart || heuteIso();
      if (da) { const d = new Date(da + 'T12:00'); d.setDate(d.getDate() + 1); while (!(d.getDay() % 6)) d.setDate(d.getDate() + 1); von = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
      w.bauplan = [...bpZeilen(w), { id: uid(), ...(b.dataset.bpneu ? { partnerId: b.dataset.bpneu } : {}), text: '', von, bis: von, notiz: '' }];
      bpOffen.add(w.id);
      await sichern();
    }));
    $$('.bp-z', el).forEach((li) => {
      const z = bpZeilen(w).find((x) => x.id === li.dataset.bpz); if (!z) return;
      $$('[data-bpf]', li).forEach((i) => (i.onchange = async () => {
        const f = i.dataset.bpf; z[f] = i.value.trim();
        if (f === 'von' && z.von && (!z.bis || z.bis < z.von)) z.bis = z.von;
        if (f === 'bis' && z.bis && z.von && z.bis < z.von) z.von = z.bis;
        await sichern();
      }));
      $('[data-bpweg]', li).onclick = async () => { w.bauplan = bpZeilen(w).filter((x) => x !== z); await sichern(); toast('Zeile gelöscht'); };
    });
    ziehbar($('.bp-l', el), '.bp-z', async (von, nach) => { const a = [...bpZeilen(w)]; a.splice(nach, 0, a.splice(von, 1)[0]); w.bauplan = a; await sichern(); });
    if ($('[data-bppdf]', el)) $('[data-bppdf]', el).onclick = () => bauplanSchicken(w).catch((e) => { console.error(e); toast('Ging nicht: ' + e.message, 4000); });
  }
  /** PDF „Bauzeitenplan“ (Besuch.brief) an Kunde oder einen Sub aus dem Plan, Weg wählbar (Besuch.nachricht), nur per Klick. */
  async function bauplanSchicken(w) {
    const k = Kunden.byId(w.kundeId);
    const pids = [...new Set(bpZeilen(w).map((z) => z.partnerId).filter((id) => id && Partner.byId(id)))];
    const an = await sheet('Bauzeitenplan schicken an', [...(k ? [{ label: 'Kunde: ' + (Kunden.name(k) || 'Kunde'), icon: icon('user'), value: 'kunde' }] : []),
      ...pids.map((id) => ({ label: Partner.titel(Partner.byId(id)) || 'Subunternehmer', sub: 'Subunternehmer', icon: icon('users'), value: id }))]);
    if (!an) return;
    const kunde = an === 'kunde', p = kunde ? null : Partner.byId(an), o = k && w.objektId ? Kunden.objekt(k, w.objektId) : null;
    const werte = { anrede: kunde ? Kunden.briefAnrede(k) : String(p.inhaber || '').trim() ? `Hallo ${String(p.inhaber).trim()},` : 'Hallo,',
      projekt: w.titel || 'Projekt', objekt: Kunden.einzeilig(o?.adresse || w.address || ''), baustart: w.baustart ? WTAG(w.baustart) : 'nach Absprache', bauende: bpEnde(w) ? WTAG(bpEnde(w)) : '', ansprechpartner: bsAnsprech(w) };
    const name = kunde ? Kunden.name(k) || 'Kunde' : Partner.titel(p) || 'Subunternehmer';
    const zeilen = bpZeilen(w).filter((z) => z.von);
    const f = await Besuch.brief({
      anschrift: kunde ? Kunden.postanschrift(k) || Besuch.anschriftVon(k) : Besuch.anschriftVon(p),
      betreff: textVon('textBauplanBetreff', werte), text: textVon('textBauplanEinleitung', werte), datei: `Bauzeitenplan_${w.titel || 'Projekt'}${kunde ? '' : '_' + name}`,
      danach: async ({ doc, y, M, R, NAVY, platz }) => {
        const C = { was: M, von: M + 92, bis: M + 120, notiz: M + 148 };
        y = await platz(y + 2, 12);
        doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(110);
        doc.text('Was', C.was, y); doc.text('von', C.von, y); doc.text('bis', C.bis, y); doc.text('Notiz', C.notiz, y);
        doc.setDrawColor(200); doc.line(M, y + 1.5, R, y + 1.5); y += 6;
        doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(30);
        for (const z of zeilen) {
          const a = doc.splitTextToSize(bpName(z), C.von - C.was - 3), n = doc.splitTextToSize(String(z.notiz || ''), R - C.notiz);
          const hz = 4.6 * Math.max(a.length, n.length || 1) + 1.5;
          y = await platz(y, hz);
          const eigen = !kunde && z.partnerId === an;
          if (eigen) doc.setFont('helvetica', 'bold');
          doc.text(a, C.was, y); doc.text(bpTag(z.von), C.von, y); doc.text(bpTag(bpBis(z)), C.bis, y); if (n.length) doc.text(n, C.notiz, y);
          doc.setFont('helvetica', 'normal');
          y += hz;
        }
        if (bpEnde(w)) { y = await platz(y + 2, 8); doc.setFont('helvetica', 'bold'); doc.setTextColor(...NAVY); doc.text(`Voraussichtliches Bauende: ${WTAG(bpEnde(w))}`, M, y); doc.setFont('helvetica', 'normal'); doc.setTextColor(30); }
      },
    });
    const weg = await Besuch.nachricht(kunde ? nachfassEmpfaenger(k) : p, 'Bauzeitenplan an ' + name, textVon('textBauplanMail', werte), textVon('textBauplanBetreff', werte),
      { anhang: f, datei: f.name.replace(/\.pdf$/i, ''), ...(kunde ? { mail: Kunden.angebotMail(k), mailLabel: 'für Angebote' } : {}) });
    if (!wegGilt(weg)) return;
    const text = `Bauzeitenplan geschickt per ${Besuch.WEG_NAME[weg] || weg}: Projekt „${w.titel || 'Projekt'}“`;
    if (kunde) {
      k.zeitleiste = [...(Array.isArray(k.zeitleiste) ? k.zeitleiste : []), { id: uid(), t: Date.now(), art: weg === 'mail' ? 'mail' : 'notiz', text, wer: meinName().split(' ')[0] }];
      await Kunden.speichern(k);
    } else await saZeitleiste(p, text, weg === 'mail' ? 'mail' : 'notiz');
    toast('Vermerkt');
  }
  /** Karte „Zahlungsplan“ (Angebot und Projekt › Geld): eigener Plan je Vorgang (w.abschlagPlan) und Kästchen „als Vorauszahlung vor Baustart“ (w.vorauszahlung = { teil }). */
  function zahlplanKarte(w) {
    const A = window.Angebot?._intern; if (!A?.vzTeil) return '';
    const eigen = Array.isArray(w.abschlagPlan) && w.abschlagPlan.length, std = vorgabe('abschlagPlan') || [];
    const plan = eigen ? w.abschlagPlan : std;
    return `<details class="more card bs zp-karte"><summary>${icon('euro')}<span>Zahlungsplan<small>${esc(A.zahlungsplanText(w).replace(/^Zahlungsplan:\s*/, '').replace(/\.$/, ''))}</small></span>${icon('chevron', 'more-chev')}</summary>
      <label>Anteile in %</label><input type="text" data-zp value="${eigen ? esc(plan.join(' / ')) : ''}" placeholder="${esc(std.join(' / '))} (Standard)">
      ${vzFelder(plan, A.vzTeil(w), 'data-zpvz')}
      <p class="hint" style="margin:6px 0 0">Leer = Standard aus den Einstellungen. Der letzte Teil kommt mit der Schlussrechnung. Eine Vorauszahlung ist eine eigene Art, nicht automatisch der erste Abschlag.</p></details>`;
  }
  function zahlplanBind(w) {
    $$('[data-zp]').forEach((el) => (el.onchange = async () => {
      const v = el.value.trim();
      if (v) { const P = planLesen(v); if (!P) return toast('Die Anteile müssen zusammen 100 % ergeben.', 4000); w.abschlagPlan = P; } else delete w.abschlagPlan;
      delete w.isNew; await save(w);
      toast(v ? 'Zahlungsplan gilt für dieses Projekt' : 'Wieder der Standard aus den Einstellungen');
      const y = window.scrollY; await view(); window.scrollTo(0, y);
    }));
    $$('[data-zpvz]').forEach((el) => (el.onchange = async () => {
      w.vorauszahlung = { teil: el.checked ? +el.dataset.zpvz : 0 };
      delete w.isNew; await save(w);
      toast(el.checked ? `${el.dataset.zpvz}. Teil als Vorauszahlung vor Baustart` : 'Keine Vorauszahlung');
      const y = window.scrollY; await view(); window.scrollTo(0, y);
      $$('.zp-karte').forEach((d) => (d.open = true));
    }));
  }
  /** „Erklärung zur Bestätigung schicken“: Text an den Kunden (WEG/Firma: Ansprechpartner), Versandweg wählbar, nie von selbst. */
  async function vorzeitigBitte(w) {
    const k = Kunden.byId(w.kundeId); if (!k) return toast('Bitte zuerst einen Kunden zuordnen.');
    const an = nachfassEmpfaenger(k);
    const bis = widerrufBis(w);
    const werte = { anrede: Kunden.briefAnrede(k), projekt: w.titel || 'Projekt', bis: bis ? datumText(bis) : '', vorzeitig: String(vorgabe('textVorzeitig') || '').trim() || textVon('textVorzeitigSatz', {}) };
    const anName = an === k ? Kunden.name(k) : Kunden.personName(an) || Kunden.name(an);
    const weg = await Besuch.nachricht(an, 'Vorzeitiger Beginn' + (anName ? ': ' + anName : ''), textVon('textVorzeitigBitte', werte), textVon('textVorzeitigBetreff', werte),
      { mail: Kunden.angebotMail(k), mailLabel: 'für Angebote', anschrift: Kunden.postanschrift(k) || undefined, datei: `Vorzeitiger_Beginn_${w.titel || 'Projekt'}` });
    if (!wegGilt(weg)) return;
    w.vorzeitigAnfrage = { t: Date.now(), weg };
    await save(w);
    const kk = Kunden.byId(w.kundeId) || k;
    kk.zeitleiste = [...(Array.isArray(kk.zeitleiste) ? kk.zeitleiste : []), { id: uid(), t: Date.now(), art: weg === 'mail' ? 'mail' : 'notiz', text: `Erklärung zum vorzeitigen Beginn per ${Besuch.WEG_NAME[weg] || weg} geschickt: „${w.titel || 'Projekt'}“${an !== k && anName ? ' an ' + anName : ''}`, wer: meinName().split(' ')[0] }];
    await Kunden.speichern(kk);
    toast('Vermerkt. Kommt die Bestätigung, hier „Bestätigung anhängen“.', 4000);
    neuZeichnen(w);
  }
  /** „Bestätigung anhängen“: Datei, Foto oder Notiz → w.vorzeitig = { t, wer, nachweis: dokKey | Notiz }. */
  async function vorzeitigBestaetigung(w) {
    const r = await nachweisHolen(w, { titel: 'Bestätigung vorzeitiger Beginn', art: 'vorzeitig-nachweis', datei: 'Vorzeitiger_Beginn_Bestaetigung', telLabel: 'Mündlich oder am Telefon bestätigt', telVorlage: 'textVorzeitigNotiz' });
    if (!r || r.art === 'spaeter') return;
    w.vorzeitig = { t: Date.now(), wer: r.wer, nachweis: r.dokKey || r.notiz, art: r.art };
    await save(w);
    toast('Vorzeitiger Beginn bestätigt');
    neuZeichnen(w);
  }


  // ---------- Version 145: Absage mit Grund und Preis, Archiv, Als Vorlage kopieren, Wiedervorlage ----------
  const isoVon = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  /** Heute + n Monate (31. → letzter Tag des Monats). */
  function plusMonate(n, ab = new Date()) {
    const d = new Date(ab.getFullYear(), ab.getMonth(), ab.getDate(), 12), tag = d.getDate();
    d.setMonth(d.getMonth() + n);
    if (d.getDate() !== tag) d.setDate(0);
    return isoVon(d);
  }
  const eur0a = (x) => Math.round(+x || 0).toLocaleString('de-DE') + ' €';
  /** Preis-Art aus dem Grund: „Anderer Anbieter“ = Preis des Mitbewerbers, sonst Wunschpreis des Kunden. */
  const absagePreisArt = (g) => (/anbieter|mitbewerb|konkurren|firma/i.test(String(g || '')) ? 'mitbewerber' : 'wunsch');
  const PREIS_ART = { mitbewerber: 'Preis des Mitbewerbers', wunsch: 'Wunschpreis des Kunden' };
  /** Unser Angebot netto (nach Nachlass) aus dem aktiven bzw. zuletzt verschickten Angebot, sonst die beim Versand gemerkte Größe. */
  async function unserNettoVon(w, list) {
    try {
      await window.Angebot?._intern.preisliste();
      const n = window.Kalk ? Kalk.gesamt(w, list || (await raeume(w))).netto : 0;
      if (n > 0) return Math.round(n * 100) / 100;
    } catch (e) { console.warn('Absage netto', e); }
    return +w.nachfass?.netto || 0;
  }
  /** Abweichung unseres Preises zum genannten Preis in % (positiv = wir lagen darüber), null ohne Zahlen. */
  const absageAbw = (a) => (a?.preis > 0 && a?.unserNetto > 0 ? Math.round(((a.unserNetto - a.preis) / a.preis) * 1000) / 10 : null);
  const abwText = (p) => (p === null ? '' : p === 0 ? 'gleich' : `${p > 0 ? '+' : ''}${String(p).replace('.', ',')} %`);
  /** Zeile unter dem Grund: Preis, unser Preis, Abweichung, Erinnerung (nur intern). */
  function absageInfoHtml(w) {
    const a = w.absage; if (!a) return '';
    const teile = [];
    if (a.preis > 0) teile.push(`${PREIS_ART[a.preisArt] || 'Genannter Preis'}: <b>${eur0a(a.preis)}</b> netto${a.unserNetto > 0 ? ` · unser Angebot ${eur0a(a.unserNetto)} (${esc(abwText(absageAbw(a)))})` : ''}`);
    if (a.wv) teile.push(`Erinnerung „Nochmal melden?“ am ${esc(datumText(a.wv))}`);
    return teile.length ? `<p class="hint abs-info" style="margin:0 0 10px">${teile.join('<br>')}</p>` : '';
  }
  /** Fenster „Warum abgesagt?“: Gründe als Knopfzeile, bei Preis-Gründen optional ein Preis, Häkchen „In … Monaten erinnern“.
   *  → { grund, preis, preisArt, erinnern } oder null (abgebrochen). Nichts geht an den Kunden. */
  function absageFragen(w, { vorschlag = '', unser = 0 } = {}) {
    const gr = [...(vorgabe('absageGruende') || [])];
    if (vorschlag && !gr.includes(vorschlag)) gr.unshift(vorschlag);
    const preisG = vorgabe('absagePreisGruende') || [];
    const wvM = +vorgabe('absageWiedervorlageMonate') || 0, wvG = vorgabe('absageWiedervorlageGruende') || [];
    const kname = Kunden.name(Kunden.byId(w.kundeId)) || w.customer || '';
    return new Promise((res) => {
      const el = document.createElement('div'); el.className = 'sheet-bg fest';
      el.innerHTML = `<div class="sheet nf-sheet abs-sheet" role="dialog" aria-label="Warum abgesagt?"><div class="sheet-h"><b>Warum abgesagt?</b><button class="icon-btn" data-x aria-label="Schließen">${icon('x')}</button></div>
        <div class="nf-body">
          <p class="hint" style="margin-top:0">${esc([kname, w.titel || 'Angebot'].filter(Boolean).join(' · '))}</p>
          <div class="abs-gr">${gr.map((g, i) => `<button type="button" data-absg="${i}">${esc(g)}${g === vorschlag ? '<small>Vorschlag</small>' : ''}</button>`).join('')}</div>
          <div class="abs-preis" hidden>
            <div class="seg2 full abs-art"><button type="button" data-absart="mitbewerber">Mitbewerber</button><button type="button" data-absart="wunsch">Wunsch des Kunden</button></div>
            <label for="absPreis" id="absPreisL"></label>
            <input type="number" id="absPreis" min="0" step="any" inputmode="decimal" placeholder="optional, in Euro netto">
            <p class="hint" style="margin:0">${unser > 0 ? `Unser Angebot: ${eur0a(unser)} netto. ` : ''}Nur intern für die Auswertung, steht in keinem Dokument.</p>
          </div>
          ${wvM ? `<label class="check abs-wv"><input type="checkbox" id="absWv"> In ${wvM} ${wvM === 1 ? 'Monat' : 'Monaten'} erinnern</label>` : ''}
          <button type="button" class="btn block" id="absOk" disabled>Absage speichern</button>
        </div></div>`;
      let grund = '', art = 'wunsch', wvAnfass = false;
      const close = (v) => { el.classList.remove('on'); setTimeout(() => el.remove(), 180); res(v); };
      const artSetzen = (a) => { art = a; $$('[data-absart]', el).forEach((x) => x.classList.toggle('on', x.dataset.absart === a)); $('#absPreisL', el).textContent = `${PREIS_ART[a]} (netto)`; };
      const waehlen = (g) => {
        grund = g;
        $$('[data-absg]', el).forEach((x) => x.classList.toggle('on', gr[+x.dataset.absg] === g));
        const mitPreis = preisG.includes(g);
        $('.abs-preis', el).hidden = !mitPreis;
        if (mitPreis) artSetzen(absagePreisArt(g));
        if ($('#absWv', el) && !wvAnfass) $('#absWv', el).checked = wvG.includes(g);
        $('#absOk', el).disabled = false;
      };
      el.onclick = (e) => { if (e.target === el || e.target.closest('[data-x]')) close(null); };
      $$('[data-absg]', el).forEach((b) => (b.onclick = () => waehlen(gr[+b.dataset.absg])));
      $$('[data-absart]', el).forEach((b) => (b.onclick = () => artSetzen(b.dataset.absart)));
      if ($('#absWv', el)) $('#absWv', el).onchange = () => { wvAnfass = true; };
      $('#absOk', el).onclick = () => {
        if (!grund) return;
        const mitPreis = preisG.includes(grund), p = Math.round((+String($('#absPreis', el).value).replace(',', '.') || 0) * 100) / 100;
        close({ grund, preis: mitPreis && p > 0 ? p : 0, preisArt: mitPreis && p > 0 ? art : '', erinnern: !!$('#absWv', el)?.checked });
      };
      document.body.appendChild(el);
      if (vorschlag) waehlen(vorschlag);
      requestAnimationFrame(() => el.classList.add('on'));
    });
  }
  /** Wiedervorlage nach der Absage: To-do „Nochmal melden?“ für den Verfasser, fällig nach Vorgabe absageWiedervorlageMonate. Nichts wird verschickt. */
  async function absageWiedervorlage(w, list) {
    const m = +vorgabe('absageWiedervorlageMonate') || 0;
    if (!m || !w.absage || !window.Todos) return null;
    const k = Kunden.byId(w.kundeId);
    const monat = new Date(w.absage.t || Date.now()).toLocaleDateString('de-DE', { month: 'long' });
    const text = textVon('textAbsageWiedervorlage', { kunde: Kunden.name(k) || w.customer || 'Kunde', monat, grund: w.absage.grund || '', projekt: w.titel || 'Angebot' });
    return Todos.anlegen({ text, faellig: w.absage.wv || plusMonate(m), prio: 'niedrig', wer: teamIdVon(verfasserVon(w, list || (await raeume(w)))),
      bezug: { kundeId: w.kundeId || '', vorgangId: w.id }, art: 'wiedervorlage', schluessel: `absageWv:${w.id}` });
  }
  /** „Als Vorlage kopieren“: neuer Vorgang beim selben Kunden und Objekt (neue Nummer), Bereiche und Positionen des letzten Angebots
   *  als neuer Entwurf. Der abgesagte Vorgang bleibt unverändert im Archiv. */
  async function alsVorlageKopieren(w) {
    const k = Kunden.byId(w.kundeId);
    if (k && window.Sperre && !(await Sperre.pruefen(k, 'Neues Angebot', (x) => Kunden.speichern(x)))) return;
    if (!confirm(`„${w.titel || 'Angebot'}“ als Vorlage für einen neuen Vorgang kopieren?\n\nBereiche und Positionen werden übernommen, der neue Vorgang bekommt eine neue Nummer und startet als Entwurf. Dieser Vorgang bleibt abgesagt im Archiv.`)) return;
    const list = await raeume(w);
    const a0 = await AngebotDaten.aktiv(w, { anlegen: false });
    const w2 = neuesProjekt();
    Object.assign(w2, { status: 'entwurf', kundeId: w.kundeId || '', objektId: w.objektId || '', customer: w.customer || '', address: w.address || '', titel: w.titel || '',
      verlauf: [{ st: 'entwurf', t: Date.now() }], vorlageVon: { id: w.id, nr: w.nr || '' } });
    if (w.skonto) w2.skonto = JSON.parse(JSON.stringify(w.skonto));
    const ids = new Map();
    for (const r of list) {
      const c = JSON.parse(JSON.stringify(r)); // r.angebot ist nicht aufzählbar und kommt nicht mit
      for (const f of ['photos', 'results', 'thumb', 'updated', 'status', 'versionen']) delete c[f];
      Object.assign(c, { id: uid(), created: Date.now(), wohnungId: w2.id, photos: [], thumb: '', results: {} });
      ids.set(r.id, c.id);
      rooms.set(c.id, c); w2.rooms.push(c.id);
      await kvSet('project:' + c.id, c);
    }
    await save(w2);
    const a = await AngebotDaten.aktiv(w2);
    if (a && a0) {
      for (const [alt, neu] of ids) {
        const b = a0.inhalt.bereiche[alt]; if (!b) continue;
        const c = JSON.parse(JSON.stringify(b)); delete c.versionen;
        a.inhalt.bereiche[neu] = c;
      }
      // Positionen ohne Bereich (Allgemeines) und Bereiche, die es im Vorgang nicht mehr gibt, bleiben weg
      if (Object.prototype.hasOwnProperty.call(a0.inhalt, 'texte')) a.inhalt.texte = JSON.parse(JSON.stringify(a0.inhalt.texte || []));
      for (const f of ['darstellung', 'allgemeinVerteilt', 'nachlass', 'zielpreis']) if (a0[f] !== undefined) a[f] = JSON.parse(JSON.stringify(a0[f]));
      await AngebotDaten.speichern(a);
    }
    for (const id of w2.rooms) { const r = rooms.get(id); if (r) await AngebotDaten.anhaengen(r, w2, a); }
    await save(w2);
    todoZu('absageWv:' + w.id); // neuer Anlauf: die Erinnerung ist erledigt
    toast(`Neuer Vorgang ${w2.nr || ''} angelegt (Kopie von ${w.nr || 'abgesagtem Vorgang'}). Jetzt anpassen und senden.`.replace('  ', ' '), 5000);
    await oeffnen(w2.id);
    window.scrollTo(0, 0);
    return w2;
  }

  return { vergabeGewerke, vergabeStand: vgStand, vergabePreis: vgPreis, subBeteiligt, unterschriftOffen: uaOffen, unterschriftAblegen, abTodoNachVergabe, bindungVon, kalkUnsicher, zusageMuendlich, listeHinweise, absageFragen, absageWiedervorlage, absageAbw, alsVorlageKopieren, plusMonate, automatik, anlegen, angebotVersendet, gesperrt, gesperrtFrage, angebotKopieren, dateiZeigen, nachfassen, nachfassTage, nachfassFaellig, nachfassUeber, nachfassStaffel, nachfassFuerMich, nachfassStand, nachfassVorschlag, nachgefasst, nachfassNachricht, nachfassEmpfaenger, subAbsageListe, verfasserVon, teamIdVon, zusageUnterschrieben, zusageTodos, nachweisText, ansprechName, ansprechIds, projektWer, einplanTodosWer, EINPLAN_ARTEN, subAuftragListe, subLeistungen, subAuftragPdf, frei48b, subGelb, subOffenIds, bsEmpfaenger, bpKalender, bpEnde, bpEinsatzSatz, vzHinweis, seitTagen, STATUS, ANGEBOT, ALLE, PHASEN, phase, farbe, pill, norm, zugesagt, statusName, statusKurz, raumAngebot, angebotMerken, forget, neu, neuDirekt, neuFuer, kundeUebernehmen, oeffnen, view, mappeView, moodboardView, migrate, raum, raeume, raumGespeichert, raumEntfernt, save, wahl, PKG_IDS, _intern: { angebotDateien, nachweisHolen, nachweisAblegen, datumFrage, saZeitleiste, gesamtDoc, kundeUnterschreibt, wegFragen, wegText, versandStand, versandPruefen, sendenMitMappe, alsVersendet, angebotSpeichern, titel, addRoom, raumAusScan, raumAnlegen, reiterSetzen, auftragsbestaetigung } };
})();
// Ältere Aufrufe (PR „Wohnungen“) laufen weiter
window.Wohnung = { neu: () => Projekt.neu(), oeffnen: (id) => Projekt.oeffnen(id), view: () => Projekt.view(), raumGespeichert: (p) => Projekt.raumGespeichert(p), raumEntfernt: (p) => Projekt.raumEntfernt(p) };
