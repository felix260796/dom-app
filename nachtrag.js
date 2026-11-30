/* Nachtrag als Angebot (v160, Runde 19 C1–C3).
 * Ein Nachtrag ist ein Angebot der Art 'nachtrag' (angebot:<id>, gleiche Daten wie jedes Angebot: inhalt.bereiche, fassungen, status)
 * im selben Vorgang, mit zuId = zugesagtes Hauptangebot. Nummer 1001-01-N1A (AngebotDaten.nr), Briefkopf „Nachtrag zu Angebot … vom …“.
 * Die Nachträge stehen in w.nachtragAngebote, nicht in w.angebote: so bleiben aktives/zugesagtes Angebot, Angebotsliste, Zusage und
 * Vorgangsstatus unberührt. Während ein Nachtrag offen ist, zeigt AngebotDaten.fokus(wid, id) aktiv/aktivSync auf ihn; damit laufen
 * Tabelle (PC), Bereich am iPhone/iPad (Angebot.ansicht), PDF (baueAngebotPdf), Texte, Prüfung vor dem Versand und die Unterschrift am iPad
 * unverändert. Der Fokus endet mit Projekt.view/oeffnen und jedem Reiterwechsel.
 * Zusage (C3): Unterschrift (iPad, fassung.unterschrieben) oder Nachweis (Mail/WhatsApp, Foto, Scan: a.zusage); sonst stiller Hinweis
 * „Zusage fehlt“ beim Nachtrag und im Projekt. Rechnung (C2): zugesagte Nachträge stehen in Rechnung.auftrag als Abschnitt „Nachtrag n“.
 * Der schnelle Nachtrag (w.nachtraege, rechnung.js) bleibt für Kleinigkeiten. Nichts geht automatisch raus (Besuch.nachricht). */
window.Nachtrag = (() => {
  const AD = () => window.AngebotDaten;
  const AI = () => window.Angebot._intern;
  const PI = () => window.Projekt._intern;
  const eur = (x) => (+x || 0).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
  const r2 = (x) => Math.round((+x || 0) * 100) / 100;
  const heuteIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const tag = (iso) => (iso ? new Date(String(iso).slice(0, 10) + 'T12:00').toLocaleDateString('de-DE') : '');
  const team = () => window.Kalender?.team?.() || [];
  const ich = () => window.Kalender?.wer?.() || '';
  const meinName = () => team().find((p) => p.id === ich())?.name || '';
  const werKurz = () => meinName().split(' ')[0] || '';
  const firmaName = () => String(window.PL?.einstellungen?.firma || '').split('\n')[0];
  const textVon = (k, werte) => vorgabeText(k, { firma: firmaName(), name: meinName(), ...werte }).replace(/\n{3,}/g, '\n\n').trim();
  const wegGilt = (weg) => weg && (weg !== 'kopie' || confirm('Nachricht verschickt? Dann vermerkt DOM sie.'));
  const WEG = { mail: 'mail', whatsapp: 'whatsapp', sms: 'whatsapp', pdf: 'druck', kopie: '' };
  const STAND = { entwurf: 'Entwurf', versendet: 'Versendet, Zusage offen', zugesagt: 'Zugesagt', abgesagt: 'Abgelehnt' };
  const FARBE = { entwurf: '#8a8f98', versendet: '#3b6ea8', zugesagt: '#2f8a57', abgesagt: '#8a8f98' };

  const nrVon = (a, w) => AD().nr(a, w) || `N${a.nn || 1}`;
  const haupt = (w, a) => AD().listeSync(w).find((x) => x.id === a?.zuId) || AD().listeSync(w).find((x) => x.status === 'zugesagt') || null;
  /** Hat der Kunde den Nachtrag unterschrieben (iPad) oder liegt ein Nachweis (Datei, Foto, Scan) vor? Telefonisch zählt wie beim Hauptauftrag (v151) als „Unterschrift steht aus“. */
  const unterschrieben = (a) => (a?.fassungen || []).some((f) => f?.unterschrieben);
  const zusageOk = (a) => unterschrieben(a) || ['datei', 'foto'].includes(a?.zusage?.art);
  /** Stiller Hinweis: '' | 'offen' (verschickt, keine Zusage) | 'nachweis' (zugesagt ohne Unterschrift/Nachweis) */
  function fehlt(a) {
    if (a?.status === 'versendet') return 'offen';
    if (a?.status === 'zugesagt' && !zusageOk(a)) return 'nachweis';
    return '';
  }
  const fehltText = (a) => ({ offen: 'Zusage fehlt (noch keine Antwort des Kunden)', nachweis: a?.zusage?.art === 'telefon' ? 'Zusage fehlt: nur telefonisch, Unterschrift oder Nachweis anhängen' : 'Zusage fehlt: keine Unterschrift und kein Nachweis' })[fehlt(a)] || '';

  /** Summe netto (nach Nachlass) aus den Bereichen des Nachtrags, ohne Räume zu laden. */
  function netto(a) {
    let s = 0;
    for (const b of Object.values(a?.inhalt?.bereiche || {})) if (b?.positionen?.length) s += AI().summen(b.positionen, b.kalk).netto;
    const nl = window.Kalk && s > 0 ? Kalk.nachlassVon(a, s) : 0;
    return r2(s - nl);
  }
  const anzahlPos = (a) => Object.values(a?.inhalt?.bereiche || {}).reduce((n, b) => n + (b?.positionen?.length || 0), 0);

  // ---------- Anlegen ----------
  /** Neuer Nachtrag (leer oder aus einem Änderungswunsch). Texte = Texte des Hauptangebots, Einleitung aus Vorgabe textNachtragEinleitung. */
  async function neu(w, { titel = '', aenderungId = '' } = {}) {
    AD().fokus(null);
    await AI().preisliste();
    await AD().liste(w);
    const h = AD().listeSync(w).find((x) => x.status === 'zugesagt');
    const texte = AI().texteFuer(w).map((b) => ({ ...b, id: b.id || uid() }));
    const einl = vorgabeText('textNachtragEinleitung', { hauptnr: h ? AD().nr(h, w) : '', projekt: w.titel || '' }).trim();
    const vor = texte.find((b) => b.wo === 'vor' && !b.fest);
    if (vor) { vor.text = einl; delete vor.aus; } else if (einl) texte.unshift({ id: uid(), wo: 'vor', titel: '', text: einl });
    const a = await AD().nachtragNeu(w, { titel, aenderungId, texte });
    if (!w.isNew) await Projekt.save(w);
    return a;
  }

  // ---------- Abschnitt im Projekt (Reiter Baustelle, unter Nachträge) ----------
  function zeile(a, w) {
    const f = fehlt(a);
    return `<button class="pcard nt-a" data-nta="${esc(a.id)}"><span class="pc-ph">${icon('file')}</span>
      <span class="pc-t"><b>Nachtrag ${esc(nrVon(a, w))}${a.titel ? ': ' + esc(a.titel) : ''}</b>
      <span class="muted"><span class="nt-st" style="--c:${FARBE[a.status] || '#8a8f98'}">${esc(STAND[a.status] || a.status)}</span> · ${anzahlPos(a)} ${anzahlPos(a) === 1 ? 'Position' : 'Positionen'}</span>
      ${f ? `<span class="nt-fehlt">${esc(fehltText(a))}</span>` : ''}
      <span class="ang-sum">${eur(netto(a))} netto</span></span>${icon('chevron', 'pc-chev')}</button>`;
  }
  async function abschnitt(el, w) {
    if (!el) return;
    await AI().preisliste();
    const l = await AD().nachtraege(w);
    if (!el.isConnected) return;
    el.innerHTML = `<div class="plist">${l.map((a) => zeile(a, w)).join('')}</div>
      <button class="add-room" id="ntNeu" style="width:100%;margin-top:8px">${icon('file')} Nachtrag als Angebot (mit Unterschrift oder Nachweis)</button>
      <p class="hint center">Für größere Änderungen: eigenes Angebot mit Positionen, PDF und Zusage. Zugesagte Nachträge stehen als „Nachtrag 1“ auf der Rechnung.</p>`;
    $('#ntNeu', el).onclick = async () => { const a = await neu(w); view(w.id, a.id); };
    $$('[data-nta]', el).forEach((b) => (b.onclick = () => view(w.id, b.dataset.nta)));
  }
  /** Stiller Hinweis in der Projekt-Übersicht: Nachträge ohne Zusage. */
  async function hinweis(el, w) {
    if (!el) return;
    const l = (await AD().nachtraege(w)).filter((a) => fehlt(a));
    if (!el.isConnected) return;
    el.innerHTML = l.map((a) => `<div class="stk-tipp warn nt-hin"><span>Nachtrag ${esc(nrVon(a, w))}: ${esc(fehltText(a))}</span><button type="button" class="btn secondary small" data-nta="${esc(a.id)}">Öffnen</button></div>`).join('');
    $$('[data-nta]', el).forEach((b) => (b.onclick = () => view(w.id, b.dataset.nta)));
  }

  // ---------- Seite eines Nachtrags ----------
  async function laden(wid, nid) {
    const w = state.wohnung?.id === wid ? state.wohnung : await kvGet('wohnung:' + wid);
    if (!w) return {};
    const a = await AD().laden(nid);
    if (!a || a.vorgangId !== w.id) return { w };
    await AD().liste(w);
    return { w, a };
  }
  function zurueckProjekt(w) {
    AD().fokus(null);
    state.angebotZurueck = null; state.angebotAusProjekt = false; state.project = null;
    state.wohnung = w;
    Projekt.view();
  }
  async function view(wid, nid) {
    const { w, a } = await laden(wid, nid);
    if (!w) return toast('Projekt nicht gefunden.');
    if (!a) { toast('Nachtrag nicht gefunden.'); state.wohnung = w; return Projekt.view(); }
    state.wohnung = w; state.project = null; state.angebotZurueck = null; state.angebotAusProjekt = false;
    AD().fokus(w.id, a.id);
    await AI().preisliste();
    const list = await Projekt.raeume(w);
    if (AD().aktivSync(w) !== a) return;
    const pc = !!window.Tabelle?.istBuero?.();
    const offenBearb = a.status === 'entwurf';
    const h = haupt(w, a);
    const G = window.Kalk ? Kalk.gesamt(w, list) : { netto: netto(a), brutto: r2(netto(a) * 1.19) };
    const f = fehlt(a), nrT = nrVon(a, w);
    const mitPos = list.filter((r) => r.angebot?.positionen?.length);
    const fass = (a.fassungen || []).find((x) => x.buchstabe === a.buchstabe);
    header(`Nachtrag ${nrT}`, [w.customer, w.titel].filter(Boolean).join(' · '), { label: 'Zurück', fn: () => zurueckProjekt(w) });
    const posListe = () => mitPos.map((r) => {
      const S = AI().summen(r.angebot.positionen, r.angebot.kalk);
      return `<div class="nt-ber"><b>${esc(r.room || 'Bereich')}</b>${S.zeilen.map((z) => `<div class="kalk-z"><span>${esc(z.it?.text || '')} <small class="muted">${esc(String(z.menge).replace('.', ','))} ${esc(z.it?.einheit || '')}</small></span><b>${eur(z.gpAnzeige ?? z.gp)}</b></div>`).join('')}</div>`;
    }).join('') || '<p class="hint">Noch keine Positionen.</p>';
    main().innerHTML = `<div class="nt-seite">
      <div class="card kform">
        <div class="nt-kopf"><span class="nt-st" style="--c:${FARBE[a.status] || '#8a8f98'}">${esc(STAND[a.status] || a.status)}</span>
          <span class="muted">${h ? `zu Angebot ${esc(AD().nr(h, w))}` : 'zum Auftrag'}${fass?.gesendetAm ? ` · verschickt am ${tag(fass.gesendetAm)}` : ''}</span></div>
        <label>Betreff des Nachtrags</label><input type="text" id="ntTitel" value="${esc(a.titel || '')}" placeholder="z. B. Zusätzliche Steckdosen im Flur" ${offenBearb ? '' : 'disabled'}>
        <div class="kalk-z" style="margin-top:10px"><span>Summe netto</span><b id="ntNetto">${eur(G.netto)}</b></div>
        <div class="kalk-z"><span>Summe brutto</span><b>${eur(G.brutto)}</b></div>
        ${f ? `<div class="stk-tipp warn nt-hin"><span>${esc(fehltText(a))}</span></div>` : ''}
        ${a.zusage && a.zusage.art !== 'fehlt' ? `<p class="hint" style="margin:6px 0 0">${esc(a.zusage.art === 'telefon' ? a.zusage.notiz || 'Telefonisch zugesagt' : 'Nachweis der Zusage abgelegt')}</p>` : ''}
        ${unterschrieben(a) ? '<p class="hint" style="margin:6px 0 0">Vom Kunden unterschrieben.</p>' : ''}
      </div>
      <div class="sec-h"><h2>Positionen</h2></div>
      ${offenBearb ? (pc ? '<div id="xtAng"></div>' : `<div class="plist">${list.map((r) => `<button class="pcard" data-ntr="${esc(r.id)}"><span class="pc-ph">${icon('list')}</span><span class="pc-t"><b>${esc(r.room || 'Bereich')}</b><span class="muted">${r.angebot?.positionen?.length || 0} Positionen</span><span class="ang-sum">${eur(r.angebot?.positionen?.length ? AI().summen(r.angebot.positionen, r.angebot.kalk).netto : 0)} netto</span></span>${icon('chevron', 'pc-chev')}</button>`).join('')}</div>
        <p class="hint">Bereich antippen und Positionen eintragen wie im Angebot.</p>`) : `<div class="card">${posListe()}</div>`}
      ${offenBearb ? `<button type="button" class="notice plain" id="ntTexte">${icon('edit')}<span><b>Texte</b> · Einleitung und Schluss des Nachtrags</span>${icon('chevron')}</button>` : ''}
      <div class="nt-akt">
        <button class="btn secondary block" id="ntAns">${icon('eye')} Ansehen</button>
        ${offenBearb ? `<button class="btn block" id="ntSend">${icon('mail')} Senden</button>
          <button class="btn secondary block" id="ntVers">${icon('check')} Als versendet markieren</button>` : ''}
        ${a.status === 'versendet' ? `<button class="btn block" id="ntZu">${icon('check')} Kunde hat zugesagt</button>
          ${pc ? '' : `<button class="btn secondary block" id="ntUnt">${icon('edit')} Kunde unterschreibt am iPad</button>`}
          <button class="btn secondary block" id="ntNochmal">${icon('mail')} Nochmal senden</button>
          <button class="btn secondary block" id="ntFass">${icon('edit')} Ändern: neue Fassung</button>
          <button class="link-danger" id="ntAbs">Kunde hat abgelehnt</button>` : ''}
        ${a.status === 'zugesagt' && !zusageOk(a) ? `<button class="btn block" id="ntNw">${icon('upload')} Nachweis der Zusage anhängen</button>
          ${pc ? '' : `<button class="btn secondary block" id="ntUnt">${icon('edit')} Kunde unterschreibt am iPad</button>`}` : ''}
        ${offenBearb && !(a.fassungen || []).length ? `<button class="link-danger" id="ntDel">${icon('trash')} Nachtrag löschen</button>` : ''}
      </div></div>`;
    const neuZ = () => view(w.id, a.id);
    if ($('#ntTitel')) $('#ntTitel').onchange = async (e) => { a.titel = e.target.value.trim(); await AD().speichern(a); };
    if ($('#xtAng')) window.Tabelle.angebot($('#xtAng'), w, list, neuZ, {});
    $$('[data-ntr]').forEach((b) => (b.onclick = () => {
      const r = list.find((x) => x.id === b.dataset.ntr); if (!r) return;
      Object.assign(r, { customer: w.customer, address: w.address, kundeId: w.kundeId, projektNr: w.nr || '' });
      state.project = r; state.angebotAusProjekt = true; state.angebotZurueck = neuZ;
      Angebot.ansicht(r);
    }));
    if ($('#ntTexte')) $('#ntTexte').onclick = () => AI().texteAuftrag(w, neuZ);
    $('#ntAns').onclick = () => ansehen(w, a, list);
    if ($('#ntSend')) $('#ntSend').onclick = () => senden(w, a, list).then((ok) => ok && neuZ());
    if ($('#ntNochmal')) $('#ntNochmal').onclick = () => nochmal(w, a);
    if ($('#ntVers')) $('#ntVers').onclick = () => alsVersendet(w, a, list).then((ok) => ok && neuZ());
    if ($('#ntZu')) $('#ntZu').onclick = () => zusagen(w, a).then((ok) => ok && neuZ());
    if ($('#ntNw')) $('#ntNw').onclick = () => nachweis(w, a).then((ok) => ok && neuZ());
    if ($('#ntUnt')) $('#ntUnt').onclick = () => unterschreiben(w, a, list).then(() => neuZ());
    if ($('#ntFass')) $('#ntFass').onclick = async () => { AD().fokus(w.id, a.id); await AD().neueFassung(w); toast(`Neue Fassung ${nrVon(a, w)} angelegt`); neuZ(); };
    if ($('#ntAbs')) $('#ntAbs').onclick = async () => { if (!confirm('Nachtrag als abgelehnt markieren? Er kommt dann nicht auf die Rechnung.')) return; a.status = 'abgesagt'; a.abgelehntAm = heuteIso(); await AD().speichern(a); await zeitleiste(w, `Nachtrag ${nrVon(a, w)} abgelehnt`); neuZ(); };
    if ($('#ntDel')) $('#ntDel').onclick = async () => {
      if (!confirm('Nachtrag löschen?')) return;
      const ae = (w.aenderungen || []).find((x) => x.id === a.aenderungId || x.nachtragId === a.id);
      if (ae && ae.nachtragId === a.id) { ae.nachtragId = ''; ae.status = 'offen'; }
      await AD().nachtragLoeschen(w, a);
      await Projekt.save(w);
      zurueckProjekt(w);
    };
    window.scrollTo(0, 0);
  }

  // ---------- PDF, Versand ----------
  async function pdf(w, a, list, opt = {}) {
    AD().fokus(w.id, a.id);
    const r = await PI().angebotDateien(w, list, opt);
    if (!r) return null;
    const name = r.ang.name.replace(/^Angebot_/, 'Nachtrag_');
    return { doc: r.ang.doc, file: new File([r.ang.doc.output('blob')], name, { type: 'application/pdf' }), name };
  }
  async function ansehen(w, a, list) {
    const fass = (a.fassungen || []).find((x) => x.buchstabe === a.buchstabe);
    const d = fass?.dokKey && (w.dokumente || []).find((x) => x.key === fass.dokKey);
    if (a.status !== 'entwurf' && d) { const uri = await kvGet(d.key); if (uri) return pdfAnsicht(await (await fetch(uri)).blob(), d.name); }
    const p = await pdf(w, a, list, { final: a.status !== 'entwurf' });
    if (p) pdfAnsicht(p.file, p.name);
  }
  const mailWerte = (w, a, k) => ({ anrede: (k && Kunden.briefAnrede?.(k)) || 'Guten Tag,', nr: nrVon(a, w), hauptnr: haupt(w, a) ? AD().nr(haupt(w, a), w) : '', projekt: w.titel || '', betreff: a.titel || w.titel || '' });
  async function verschicken(w, a, file) {
    const k = w.kundeId ? Kunden.byId(w.kundeId) : null;
    const W = mailWerte(w, a, k);
    const an = (k && window.Projekt?.nachfassEmpfaenger?.(k)) || k;
    const weg = await Besuch.nachricht(an, 'Nachtrag an den Kunden', textVon('textNachtragMail', W), textVon('textNachtragBetreff', W),
      { anhang: file, mail: k ? Kunden.angebotMail?.(k) : '', mailLabel: 'für Angebote', anschrift: k ? Kunden.postanschrift?.(k) : null });
    return wegGilt(weg) ? weg : '';
  }
  /** Fassung als verschickt festhalten (PDF in Dokumente und am PC im Kundenordner, Zeitleiste). */
  async function merkenVersendet(w, a, file, weg, datum = '') {
    state.wohnung = w;
    await dokMerken([file]);
    const dk = 'wdok:' + w.id + ':' + file.name.replace(/[^\wäöüÄÖÜß.-]+/g, '_');
    AD().fokus(w.id, a.id);
    await AD().versendet(w, { datum: datum || heuteIso(), name: file.name, weg: WEG[weg] ?? weg ?? '' });
    const f = (a.fassungen || []).find((x) => x.buchstabe === a.buchstabe);
    if (f) { f.dokKey = dk; await AD().speichern(a); }
    await zeitleiste(w, `Nachtrag ${nrVon(a, w)}${a.titel ? ' „' + a.titel + '“' : ''} verschickt${weg && Besuch.WEG_NAME?.[weg] ? ' per ' + Besuch.WEG_NAME[weg] : ''}`, weg === 'mail' ? 'mail' : 'notiz');
  }
  async function senden(w, a, list) {
    AD().fokus(w.id, a.id);
    if (!(await PI().versandPruefen(w, list))) return false;
    const p = await pdf(w, a, list, { final: true });
    if (!p) return false;
    const weg = await verschicken(w, a, p.file);
    if (!weg) return false;
    await merkenVersendet(w, a, p.file, weg);
    toast('Nachtrag als verschickt vermerkt');
    return true;
  }
  async function nochmal(w, a) {
    const fass = (a.fassungen || []).find((x) => x.buchstabe === a.buchstabe);
    const d = fass?.dokKey && (w.dokumente || []).find((x) => x.key === fass.dokKey);
    const uri = d && (await kvGet(d.key));
    if (!uri) return toast('Das verschickte PDF ist nicht mehr da.');
    const file = new File([await (await fetch(uri)).blob()], d.name, { type: 'application/pdf' });
    const weg = await verschicken(w, a, file);
    if (weg) { await zeitleiste(w, `Nachtrag ${nrVon(a, w)} nochmal geschickt per ${Besuch.WEG_NAME?.[weg] || weg}`, weg === 'mail' ? 'mail' : 'notiz'); toast('Vermerkt'); }
  }
  async function alsVersendet(w, a, list) {
    AD().fokus(w.id, a.id);
    if (!(await PI().versandPruefen(w, list, { mail: false }))) return false;
    const v = await PI().datumFrage('Als versendet markieren', 'Der Nachtrag wurde schon anders verschickt (z. B. ausgedruckt). DOM legt die Fassung ab.', 'Als versendet markieren', true);
    if (!v) return false;
    const p = await pdf(w, a, list, { final: true, datum: v.datum });
    if (!p) return false;
    await merkenVersendet(w, a, p.file, { mail: 'mail', whatsapp: 'whatsapp', druck: 'pdf', persoenlich: '' }[v.weg] ?? '', v.datum);
    toast('Nachtrag als verschickt vermerkt');
    return true;
  }

  // ---------- Zusage (C3) ----------
  const NW = (w, a) => ({ titel: 'Nachweis der Zusage zum Nachtrag', art: 'nachtrag-nachweis', datei: 'Nachtrag_Zusage_' + nrVon(a, w), telLabel: 'Telefonisch zugesagt', telVorlage: 'textZusageTelefon' });
  async function zusagen(w, a) {
    let n = null;
    if (!unterschrieben(a)) {
      n = await PI().nachweisHolen(w, { ...NW(w, a), spaeter: 'Ohne Nachweis weiter, beim Nachtrag steht dann „Zusage fehlt“' });
      if (!n) return false;
    }
    a.status = 'zugesagt'; a.zugesagtAm = heuteIso();
    if (n) a.zusage = n.art === 'spaeter' ? { art: 'fehlt', t: Date.now(), wer: ich() } : n;
    await AD().speichern(a);
    await Projekt.save(w);
    await zeitleiste(w, `Nachtrag ${nrVon(a, w)}${a.titel ? ' „' + a.titel + '“' : ''} zugesagt${n?.art === 'telefon' ? ' (telefonisch)' : n && n.art !== 'spaeter' ? ' (mit Nachweis)' : unterschrieben(a) ? ' (unterschrieben)' : ''}`);
    toast(zusageOk(a) ? 'Nachtrag zugesagt. Er kommt auf die Rechnung.' : 'Nachtrag zugesagt. Zusage fehlt noch (Unterschrift oder Nachweis).', 4000);
    return true;
  }
  async function nachweis(w, a) {
    const n = await PI().nachweisHolen(w, NW(w, a));
    if (!n) return false;
    a.zusage = n; await AD().speichern(a); await Projekt.save(w);
    toast(n.art === 'telefon' ? 'Vermerkt. Unterschrift steht noch aus.' : 'Nachweis abgelegt');
    return true;
  }
  async function unterschreiben(w, a, list) {
    AD().fokus(w.id, a.id);
    const ok = await PI().kundeUnterschreibt(w, list);
    if (!ok || a.status === 'zugesagt') return;
    const v = await sheet('Nachtrag ist unterschrieben', [{ label: 'Jetzt als zugesagt markieren', sub: 'Kommt dann auf die Rechnung', icon: icon('check'), value: 'ja' }, { label: 'Später', icon: icon('x'), value: '' }]);
    if (v === 'ja') await zusagen(w, a);
  }

  async function zeitleiste(w, text, art = 'notiz') {
    const k = w.kundeId ? Kunden.byId(w.kundeId) : null;
    if (!k) return;
    k.zeitleiste = [...(Array.isArray(k.zeitleiste) ? k.zeitleiste : []), { id: uid(), t: Date.now(), art, text, wer: werKurz() }];
    await Kunden.speichern(k);
  }

  return { neu, view, abschnitt, hinweis, fehlt, fehltText, zusageOk, unterschrieben, netto, zusagen };
})();
