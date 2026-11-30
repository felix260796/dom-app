'use strict';
/* DOM – Reiter „Rechnungen“ (Finanzen): alles Finanzielle an einem Ort.
 * - Übersicht: abzurechnende Projekte, offene Rechnungen an Kunden (aus dem Projektstatus)
 * - Eingangsrechnungen (B14): Rechnung von Subunternehmer oder Lieferant als Foto/PDF, KI liest die Daten aus,
 *   Zuordnung zu Projekt und Subunternehmer, Status offen/bezahlt, Fälligkeit (überfällig = rot)
 * - Kalkulation (B24): Angebot (Soll) gegen Eingangsrechnungen (Ist) je Projekt und Gewerk, Marge mit Ampel
 * Speicher: 'beleg:<id>' { id, kind:'beleg', projektId, partnerId, von, nr, datum, netto, satz, gewerk, faellig,
 *   bezahlt ('JJJJ-MM-TT' oder ''), notiz, datei: { typ, name } | null, created, updated }
 *   Die Datei selbst liegt getrennt unter 'bdatei:<id>' (Data-URL), damit die Liste klein bleibt.
 * Eigener Reiter „Rechnungen“ unten in der Leiste.
 * Baut auf app.js (state, header, main, icon, sheet, switchTab), projekt.js, kunden.js, partner.js, angebot.js auf. */
window.Finanzen = (() => {
  let fSeg = 'aus', fAlle = false, fQ = ''; // Reiter Rechnungen: Bereich (aus | ein | kalk), Offen/Alle, Suchtext
  const belege = new Map();
  const MAX_MB = 6;
  const num = (v) => { const n = parseFloat(String(v ?? '').replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
  const r2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
  const eur = (x) => x.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
  const eur0 = (x) => x.toLocaleString('de-DE', { maximumFractionDigits: 0 }) + ' €';
  const heute = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const tagText = (iso) => (iso ? new Date(iso + 'T12:00').toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
  const brutto = (b) => r2(b.netto * (1 + (b.satz ?? 19) / 100));
  const ueberfaellig = (b) => !b.bezahlt && b.faellig && b.faellig < heute();
  const vonText = (b) => { const p = window.Partner?.byId(b.partnerId); return p ? p.firma || p.inhaber || 'Subunternehmer' : b.von || 'Unbekannt'; };

  // ---------- Speicher ----------
  async function laden() {
    belege.clear();
    const d = await db();
    const rows = await new Promise((res) => { const out = []; const q = d.transaction('kv').objectStore('kv').openCursor(); q.onsuccess = () => { const c = q.result; if (!c) return res(out); if (String(c.key).startsWith('beleg:')) out.push(c.value); c.continue(); }; q.onerror = () => res(out); });
    for (const b of rows) if (b?.id) belege.set(b.id, b);
  }
  const liste = () => [...belege.values()].sort((a, b) => (b.datum || '').localeCompare(a.datum || '') || (b.created || 0) - (a.created || 0));
  const fuerProjekt = (pid) => liste().filter((b) => b.projektId === pid);
  const fuerPartner = (pid) => liste().filter((b) => b.partnerId === pid);
  async function speichern(b) { b.updated = Date.now(); belege.set(b.id, b); await kvSet('beleg:' + b.id, b); }
  async function loeschen(b) { belege.delete(b.id); await kvDel('beleg:' + b.id); if (b.datei) await kvDel('bdatei:' + b.id); }
  const neu = (vor = {}) => ({ id: uid(), kind: 'beleg', projektId: '', partnerId: '', von: '', nr: '', datum: heute(), netto: 0, satz: 19, gewerk: '', faellig: '', bezahlt: '', notiz: '', datei: null, created: Date.now(), isNew: true, ...vor });

  // ---------- Kalkulation ----------
  /** Soll aus den Raum-Angeboten des Projekts: netto gesamt und je Gewerk. */
  async function soll(w) {
    const out = { netto: 0, gewerke: {}, plan: 0, mitPreis: 0, zeilen: 0 };
    const A = window.Angebot?._intern;
    // B5: günstigster hinterlegter Subunternehmer-Preis je Position = geplante Kosten
    const subEp = (nr) => { const ps = (window.Partner?.liste() || []).flatMap((p) => window.SubProfil ? SubProfil.preiseFuer(p, nr) : [+p.preise?.[nr]]).filter((x) => x > 0); return ps.length ? Math.min(...ps) : 0; };
    if (!A || !w?.rooms?.length) return out;
    try { await A.preisliste(); } catch { return out; }
    // P8: Soll = gewähltes (aktives bzw. zugesagtes) Angebot nach Nachlass; geplante Kosten = Einkauf aus der Kalkulation,
    // nur wo eine Zeile keinen Einkauf hat, der günstigste Partnerpreis wie bisher.
    const list = [];
    for (const id of w.rooms) {
      const r = await AngebotDaten.raum(id, w);
      if (!r?.angebot?.positionen?.length) continue;
      list.push(r);
      try {
        const S = A.summen(r.angebot.positionen, r.angebot.kalk);
        out.netto += S.netto;
        for (const z of S.zeilen) {
          const g = z.kalk?.g || z.it?.gewerk || 'Sonstiges'; out.gewerke[g] = (out.gewerke[g] || 0) + z.gp;
          if (z.zaehlt === false) continue; // Bedarf, Alternative: nicht im Plan; kostenlos: Kosten ohne Erlös
          const ep = z.kalk?.ekEp > 0 ? z.kalk.ekEp : subEp(z.nr); out.zeilen++; if (ep) { out.mitPreis++; out.plan += z.menge * ep; }
        }
      } catch {}
    }
    if (window.Kalk && list.length) { try { const G = Kalk.gesamt(w, list); if (G.nachlass) { out.netto -= G.nachlass; out.nachlass = G.nachlass; } } catch {} }
    // Nachträge zählen zum Auftrag
    for (const n of w.nachtraege || []) { const gp = r2(n.menge * n.ep); out.netto += gp; out.gewerke.Nachträge = (out.gewerke.Nachträge || 0) + gp; }
    // v160: zugesagte Nachträge als Angebot (netto nach Nachlass, Einkauf aus der Kalkulation)
    for (const na of window.AngebotDaten?.nachtraege ? (await AngebotDaten.nachtraege(w)).filter((x) => x.status === 'zugesagt') : []) {
      try {
        let s = 0;
        for (const b of Object.values(na.inhalt?.bereiche || {})) {
          if (!b?.positionen?.length) continue;
          const S = A.summen(b.positionen, b.kalk); s += S.netto;
          for (const z of S.zeilen) { if (z.zaehlt === false) continue; const ep = z.kalk?.ekEp > 0 ? z.kalk.ekEp : subEp(z.nr); out.zeilen++; if (ep) { out.mitPreis++; out.plan += z.menge * ep; } }
        }
        const nl = window.Kalk && s > 0 ? Kalk.nachlassVon(na, s) : 0;
        out.netto += s - nl; out.gewerke.Nachträge = (out.gewerke.Nachträge || 0) + s - nl;
      } catch {}
    }
    out.netto = r2(out.netto);
    return out;
  }
  function ist(pid) {
    const out = { netto: 0, gewerke: {}, offen: 0, skonto: 0 };
    for (const b of fuerProjekt(pid)) {
      // Sub-Skonto zählt nur, wenn es tatsächlich gezogen wurde (b.skonto = gezogener Betrag netto, P8)
      const n = r2((+b.netto || 0) - (+b.skonto || 0)); out.skonto += +b.skonto || 0;
      out.netto += n; const g = b.gewerk || 'Sonstiges';
      out.gewerke[g] = (out.gewerke[g] || 0) + n;
      if (!b.bezahlt) out.offen += brutto(b);
    }
    out.netto = r2(out.netto);
    return out;
  }
  /** Ampel nach Marge in Prozent vom Angebot, Grenzen in den Einstellungen (Abläufe & Listen). */
  const ampel = (proz) => (proz >= +vorgabe('ampelGut') ? ['gut', '#2f8a57'] : proz >= +vorgabe('ampelKnapp') ? ['knapp', '#c99a2e'] : ['kritisch', '#c0392b']);
  async function kalkulation(w) {
    const s = await soll(w), i = ist(w.id);
    const marge = r2(s.netto - i.netto), proz = s.netto ? (marge / s.netto) * 100 : 0;
    return { soll: s, ist: i, marge, proz, ampel: ampel(proz) };
  }
  function kalkHtml(k) {
    if (!k.soll.netto && !k.ist.netto) return '<p class="hint" style="margin:0">Noch kein Angebot mit Positionen und keine Eingangsrechnung. Sobald beides da ist, siehst du hier die Marge.</p>';
    const gewerke = [...new Set([...Object.keys(k.soll.gewerke), ...Object.keys(k.ist.gewerke)])];
    const balken = k.soll.netto ? Math.min(100, (k.ist.netto / k.soll.netto) * 100) : 100;
    return `<div class="kalk">
      <div class="kalk-z"><span>Angebot netto (Soll)${k.soll.nachlass ? ', nach Nachlass' : ''}</span><b>${eur0(k.soll.netto)}</b></div>
      ${k.soll.mitPreis ? `<div class="kalk-z"><span>Geplante Kosten (Einkauf aus der Kalkulation, ${k.soll.mitPreis} von ${k.soll.zeilen} Positionen)</span><b>${eur0(k.soll.plan)}</b></div>` : ''}
      <div class="kalk-z"><span>Kosten netto (Ist)${k.ist.skonto ? `, nach ${eur0(k.ist.skonto)} Skonto` : ''}</span><b>${eur0(k.ist.netto)}</b></div>
      <div class="kalk-bar"><i style="width:${balken}%;background:${k.ampel[1]}"></i></div>
      <div class="kalk-z big" style="--c:${k.ampel[1]}"><span>Marge</span><b>${eur0(k.marge)}${k.soll.netto ? ` · ${k.proz.toLocaleString('de-DE', { maximumFractionDigits: 0 })} %` : ''}</b></div>
      ${k.soll.netto ? `<p class="kalk-amp" style="--c:${k.ampel[1]}"><i></i>${{ gut: 'Im Plan', knapp: 'Knapp, Kosten im Blick behalten', kritisch: 'Kritisch, Kosten liegen über Plan' }[k.ampel[0]]}</p>` : ''}
      ${gewerke.length > 1 || (gewerke.length && k.ist.netto) ? `<details class="kalk-g"><summary>Je Gewerk</summary>
        <div class="kalk-gt"><span></span><span>Soll</span><span>Ist</span></div>
        ${gewerke.map((g) => { const so = k.soll.gewerke[g] || 0, is = k.ist.gewerke[g] || 0; return `<div class="kalk-gt ${is > so && so ? 'drueber' : ''}"><span>${esc(g)}</span><span>${so ? eur0(so) : '–'}</span><span>${is ? eur0(is) : '–'}</span></div>`; }).join('')}
      </details>` : ''}
    </div>`;
  }

  // ---------- Listen-Zeile einer Eingangsrechnung ----------
  const belegZeile = (b, mitProjekt = true) => {
    const x = mitProjekt && b.projektId ? window.__fIdx?.find((y) => y.id === b.projektId) : null;
    const st = b.bezahlt ? ['Bezahlt', '#1b5e3a'] : ueberfaellig(b) ? ['Überfällig', '#c0392b'] : ['Offen', '#d2691e'];
    return `<button class="pcard beleg" data-beleg="${b.id}">
      <span class="pc-ph">${icon(b.datei?.typ === 'application/pdf' ? 'file' : b.datei ? 'image' : 'euro')}</span>
      <span class="pc-t"><b>${esc(vonText(b))}</b>
        <span class="pills"><span class="st-pill" style="--c:${st[1]}">${st[0]}</span><span class="muted">${esc([b.nr && `Nr. ${b.nr}`, tagText(b.datum)].filter(Boolean).join(' · '))}</span></span>
        ${mitProjekt ? `<span class="muted pc-wo">${icon('home')}${esc(x ? x.titel || x.room || 'Projekt' : 'noch keinem Projekt zugeordnet')}</span>` : ''}
        <span class="ang-sum">${eur(b.netto)} netto${b.gewerk ? ` · <span class="muted">${esc(b.gewerk)}</span>` : ''}</span></span>
      ${icon('chevron', 'pc-chev')}</button>`;
  };

  // ---------- Auswertung (B25) ----------
  // Seit Version 85 (Wunsch Felix): Jahr wählbar, „Aus Angeboten wurden Projekte“, Dauer bis zur Zusage,
  // Werte der Angebote und Aufträge, offene Forderungen, Umsatz je Monat.
  let awJahr = '';
  /** daten: [{ x (Eintrag aus projectIndex), w (Projekt), k (Kalkulation) }] für alle Projekte. */
  function auswertung(daten, rechnungen, jahr) {
    const imJahr = (t) => !jahr || (t && String(typeof t === 'number' ? new Date(t).getFullYear() : t).startsWith(jahr));
    const norm = (e) => Projekt.norm(e.x.status);
    const wann = (e, sts) => (e.w.verlauf || []).find((v) => sts.includes(v.st))?.t || 0;
    const ZU = ['geplant', '', 'fertig', 'rechnung', 'bezahlt'];
    // Angebote: alles, was als Anfrage/Angebot angelegt wurde (ohne direkt angelegte Projekte), nach Anlagejahr
    const ang = daten.filter((e) => !e.w.ohneAngebot && imJahr(e.w.created));
    const verschickt = ang.filter((e) => e.w.versendetAm || wann(e, ['angebot']) || Projekt.zugesagt(e.x.status));
    const zuL = ang.filter((e) => Projekt.zugesagt(e.x.status)), abL = ang.filter((e) => norm(e) === 'abgesagt');
    const offenL = ang.filter((e) => !Projekt.zugesagt(e.x.status) && norm(e) !== 'abgesagt');
    const zu = zuL.length, ab = abL.length;
    const quote = zu + ab ? Math.round((zu / (zu + ab)) * 100) : null;
    const tage = zuL.map((e) => { const a = wann(e, ['angebot']) || (e.w.versendetAm ? new Date(e.w.versendetAm + 'T12:00').getTime() : 0), z = wann(e, ZU); return a && z > a ? (z - a) / 864e5 : null; }).filter((d) => d !== null);
    const tageSchnitt = tage.length ? Math.round(tage.reduce((s, d) => s + d, 0) / tage.length) : null;
    const wert = (l) => l.reduce((s, e) => s + (e.k.soll.netto || 0), 0);
    // Geld
    const umsatzR = rechnungen.filter((r) => imJahr(r.datum || ''));
    const netto = (r) => r.netto - (r.abzuege || []).reduce((t, a) => t + a.netto, 0);
    const umsatz = umsatzR.reduce((s, r) => s + netto(r), 0);
    const eingang = rechnungen.filter((r) => r.bezahlt && imJahr(r.bezahlt)).reduce((s, r) => s + Rechnung.zahlbetrag(r), 0);
    const offenR = rechnungen.filter((r) => !r.bezahlt), ueberR = offenR.filter(Rechnung.ueberfaellig);
    const sum = (l) => l.reduce((s, r) => s + Rechnung.zahlbetrag(r), 0);
    const auftraege = daten.filter((e) => Projekt.zugesagt(e.x.status) && imJahr(wann(e, ZU) || e.w.created));
    const marge = auftraege.filter((e) => e.k.soll.netto && e.k.ist.netto);
    const margeSum = marge.reduce((s, e) => s + e.k.marge, 0), sollSum = marge.reduce((s, e) => s + e.k.soll.netto, 0);
    const mitWert = auftraege.filter((e) => e.k.soll.netto);
    const zaehl = (arr) => Object.entries(arr.reduce((m, v) => ((m[v] = (m[v] || 0) + 1), m), {})).sort((a, b) => b[1] - a[1]);
    const kunden = Kunden.liste().filter((k) => imJahr(k.created));
    const quellen = zaehl(kunden.map((k) => k.quelle).filter(Boolean));
    const quelleZu = (q) => zuL.filter((e) => Kunden.byId(e.x.kundeId)?.quelle === q).length;
    const quelleW = (q) => wert(zuL.filter((e) => Kunden.byId(e.x.kundeId)?.quelle === q));
    const grund = (e) => e.w.absage?.grund || e.x.absage || '';
    const gruende = zaehl(abL.map(grund).filter(Boolean));
    const tagK = (t) => (t ? new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
    // Abgesagte Angebote einzeln: Kunde, Titel, Datum, Grund, Wert. Tippen öffnet das Angebot.
    // v145: unser Preis (beim Absagen gemerkt, sonst Kalkulation) gegen den Preis des Mitbewerbers bzw. Wunschpreis des Kunden (nur intern)
    const unser = (e) => +e.w.absage?.unserNetto || e.k.soll.netto || 0;
    const abw = (e) => { const p = +e.w.absage?.preis || 0, u = unser(e); return p > 0 && u > 0 ? ((u - p) / p) * 100 : null; };
    const pz = (v) => `${v > 0 ? '+' : ''}${(Math.round(v * 10) / 10).toLocaleString('de-DE')} %`;
    const mitPreis = abL.filter((e) => abw(e) !== null), schnitt = mitPreis.length ? mitPreis.reduce((s, e) => s + abw(e), 0) / mitPreis.length : null;
    const preisZeile = (e) => (abw(e) === null ? '' : `${e.w.absage.preisArt === 'mitbewerber' ? 'Mitbewerber' : 'Wunschpreis'} ${eur0(e.w.absage.preis)} · unser ${eur0(unser(e))} · ${pz(abw(e))}`);
    const abListe = [...abL].sort((a, b) => (b.w.absage?.t || 0) - (a.w.absage?.t || 0)).map((e) => `<button type="button" class="hi-z aw-ab" data-awab="${esc(e.x.id)}">
        <span class="hi-t"><b>${esc(Kunden.name(Kunden.byId(e.x.kundeId)) || e.x.customer || 'Kunde')} · ${esc(e.x.titel || e.x.room || 'Angebot')}</b>
        <span style="--c:#c0392b"><i></i>${esc([tagK(e.w.absage?.t), grund(e) ? 'Grund: ' + grund(e) : 'ohne Grund'].filter(Boolean).join(' · '))}</span>
        ${preisZeile(e) ? `<span class="aw-preis">${esc(preisZeile(e))}</span>` : ''}</span>
        ${unser(e) ? `<span class="hi-b">${eur0(unser(e))}</span>` : ''}</button>`).join('');
    const schnittSatz = schnitt === null ? '' : `<p class="aw-satz aw-schnitt">Wir lagen im Schnitt <b>${(Math.round(Math.abs(schnitt) * 10) / 10).toLocaleString('de-DE')} % ${schnitt >= 0 ? 'darüber' : 'darunter'}</b> <small>(${mitPreis.length} ${mitPreis.length === 1 ? 'Absage' : 'Absagen'} mit genanntem Preis)</small></p>`;
    const balken = (liste, gesamt, extra) => liste.map(([n, c]) => `<div class="aw-b"><span>${esc(n)}</span><i style="--w:${Math.round((c / gesamt) * 100)}%"></i><b>${c}${extra ? extra(n) : ''}</b></div>`).join('');
    const stufe = (name, n, von, farbe, zusatz = '') => `<div class="aw-t" style="--c:${farbe};--w:${von ? Math.max(2, Math.round((n / von) * 100)) : 0}%"><span>${name}${zusatz ? ` <small>${zusatz}</small>` : ''}</span><b>${n}</b><i></i></div>`;
    const proz = (n, von) => (von ? ` (${Math.round((n / von) * 100)} %)` : '');
    // Umsatz je Monat (nur wenn ein Jahr gewählt ist)
    const monate = Array.from({ length: 12 }, (_, m) => umsatzR.filter((r) => +(r.datum || '').slice(5, 7) === m + 1).reduce((s, r) => s + netto(r), 0));
    const maxM = Math.max(...monate, 1);
    // Am PC: alle Monate als Tabelle wie Excel (sortierbar, Rechtsklick, als Excel speichern)
    if (jahr && window.Tabelle?.istBuero()) {
      const mon = (t) => { if (!t) return 0; const d = typeof t === 'number' ? new Date(t) : new Date(String(t).slice(0, 10) + 'T12:00'); return String(d.getFullYear()) === String(jahr) ? d.getMonth() + 1 : 0; };
      const z = Array.from({ length: 12 }, (_, m) => {
        const am = ang.filter((e) => mon(e.w.created) === m + 1), zm = zuL.filter((e) => mon(wann(e, ZU)) === m + 1), abm = abL.filter((e) => mon(e.w.absage?.t) === m + 1);
        const rm = umsatzR.filter((r) => mon(r.datum) === m + 1), em = rechnungen.filter((r) => r.bezahlt && mon(r.bezahlt) === m + 1);
        return { m, ang: am.length, angW: wert(am), zu: zm.length, zuW: wert(zm), ab: abm.length, rn: rm.length, ums: rm.reduce((s, r) => s + netto(r), 0), ein: em.reduce((s, r) => s + Rechnung.zahlbetrag(r), 0) };
      });
      const summe = (k) => z.reduce((s, x) => s + x[k], 0);
      const zeile = (x, id, name) => ({ id, werte: { mon: { text: name, sort: x.m ?? 99 }, ang: { text: x.ang || '', sort: x.ang }, angW: { text: x.angW ? eur0(x.angW) : '', sort: x.angW }, zu: { text: x.zu || '', sort: x.zu }, zuW: { text: x.zuW ? eur0(x.zuW) : '', sort: x.zuW },
        ab: { text: x.ab || '', sort: x.ab }, rn: { text: x.rn || '', sort: x.rn }, ums: { text: x.ums ? eur0(x.ums) : '', sort: x.ums }, ein: { text: x.ein ? eur0(x.ein) : '', sort: x.ein } } });
      const NM = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
      const zeilen = [...z.map((x) => zeile(x, 'm' + x.m, NM[x.m])), zeile({ m: 99, ang: summe('ang'), angW: summe('angW'), zu: summe('zu'), zuW: summe('zuW'), ab: summe('ab'), rn: summe('rn'), ums: summe('ums'), ein: summe('ein') }, 'summe', 'Summe ' + jahr)];
      setTimeout(() => { const box = $('#awMon'); if (box) window.Tabelle.liste(box, { id: 'monate', oeffnen: () => {}, zeilen,
        spalten: [{ k: 'mon', t: 'Monat', b: 130 }, { k: 'ang', t: 'Angebote', r: 1 }, { k: 'angW', t: 'Angebotswert netto', r: 1 }, { k: 'zu', t: 'Zusagen', r: 1 }, { k: 'zuW', t: 'Auftragswert netto', r: 1 }, { k: 'ab', t: 'Absagen', r: 1 }, { k: 'rn', t: 'Rechnungen', r: 1 }, { k: 'ums', t: 'Umsatz netto', r: 1 }, { k: 'ein', t: 'Zahlungseingang', r: 1 }] }); }, 0);
    }
    return `
      <div class="card aw"><b class="aw-h">Aus Angeboten wurden Projekte</b>
        ${ang.length ? `<p class="aw-satz">Von <b>${ang.length}</b> ${ang.length === 1 ? 'Angebot' : 'Angeboten'} ${ang.length === 1 ? 'wurde' : 'wurden'} <b>${zu}</b> zum Projekt${proz(zu, ang.length)}.${tageSchnitt !== null ? ` Von „verschickt“ bis zur Zusage dauert es im Schnitt <b>${tageSchnitt} ${tageSchnitt === 1 ? 'Tag' : 'Tage'}</b>.` : ''}</p>
        ${stufe('Angelegt', ang.length, ang.length, 'var(--navy)')}
        ${stufe('Verschickt', verschickt.length, ang.length, '#b7791f')}
        ${stufe('Zugesagt', zu, ang.length, '#1b5e3a', wert(zuL) ? eur0(wert(zuL)) + ' netto' : '')}
        ${stufe('Abgesagt', ab, ang.length, '#c0392b', wert(abL) ? eur0(wert(abL)) + ' netto' : '')}
        ${stufe('Noch offen', offenL.length, ang.length, '#8a94a3', wert(offenL) ? eur0(wert(offenL)) + ' netto' : '')}` : '<p class="hint" style="margin:0">In diesem Zeitraum wurde noch kein Angebot angelegt.</p>'}
      </div>
      <div class="phasen zwei"><div class="fz"><b>${quote == null ? '–' : quote + ' %'}</b><span>Zusagequote (${zu} zu, ${ab} ab)</span></div><div class="fz"><b>${mitWert.length ? eur0(wert(mitWert) / mitWert.length) : '–'}</b><span>Ø Auftragswert netto</span></div></div>
      <div class="phasen zwei" style="margin-top:8px"><div class="fz"><b>${eur0(umsatz)}</b><span>Umsatz netto (Rechnungen)</span></div><div class="fz"><b>${eur0(eingang)}</b><span>Zahlungseingang</span></div></div>
      <div class="phasen zwei" style="margin-top:8px"><div class="fz ${ueberR.length ? 'rot' : ''}"><b>${eur0(sum(offenR))}</b><span>Offen bei Kunden${ueberR.length ? `, davon ${eur0(sum(ueberR))} überfällig` : ''}</span></div><div class="fz"><b>${sollSum ? Math.round((margeSum / sollSum) * 100) + ' %' : '–'}</b><span>Marge Ø (${marge.length} ${marge.length === 1 ? 'Projekt' : 'Projekte'})</span></div></div>
      ${jahr && window.Tabelle?.istBuero() ? `<div class="card aw aw-mon"><b class="aw-h">Monate ${jahr}</b><div id="awMon"></div></div>` : ''}
      ${jahr && umsatz ? `<div class="card aw"><b class="aw-h">Umsatz je Monat ${jahr}</b><div class="aw-m">${monate.map((v, m) => `<div title="${eur0(v)}"><i class="${v ? '' : 'leer'}" style="--h:${Math.round((v / maxM) * 100)}%"></i>${['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'][m]}</div>`).join('')}</div><p class="hint" style="margin:6px 0 0">Bester Monat: ${eur0(maxM)}</p></div>` : ''}
      ${quellen.length ? `<div class="card aw"><b class="aw-h">Woher kommen die Kunden?</b>${balken(quellen, kunden.filter((k) => k.quelle).length, (q) => { const n = quelleZu(q), w = quelleW(q); return n ? ` <small>· ${n} Auftr.${w ? ', ' + eur0(w) + ' netto' : ''}</small>` : ''; })}</div>` : ''}
      ${ab ? `<div class="card aw"><b class="aw-h">Abgesagte Angebote</b>${gruende.length ? balken(gruende, ab) : ''}${schnittSatz}<div class="aw-abl">${abListe}</div></div>` : ''}`;
  }

  // ---------- Menü › Auswertung: führt in den Reiter Rechnungen, Bereich Auswertung (eine Seite, nicht doppelt) ----------
  function auswertungView() {
    fSeg = 'kalk'; fQ = '';
    switchTab('rechnungen');
  }

  // ---------- Übersicht ----------
  async function view() {
    state.beleg = null;
    const hier = () => state.tab === 'rechnungen' && !state.kalender;
    // Eingang und Auswertung wirken wie Unterseiten: Zurück führt zu An Kunden (auch Wischen vom linken Rand)
    header(fSeg === 'kalk' ? 'Auswertung' : 'Rechnungen', fSeg === 'ein' ? 'Eingang' : fSeg === 'kalk' ? 'Umsatz, Zusagen, Kalkulation je Projekt' : 'An Kunden, Eingang, Auswertung', fSeg === 'aus' ? undefined : { label: 'Rechnungen', fn: () => { fSeg = 'aus'; fQ = ''; view(); } });
    const idx = await projectIndex(); window.__fIdx = idx;
    await Promise.all([laden(), Rechnung.laden()]);
    if (!hier()) return;
    const kName = (x) => (x ? Kunden.name(Kunden.byId(x.kundeId)) || x.customer || '' : '');
    const pName = (pid) => { const x = pid && idx.find((y) => y.id === pid); return x ? [kName(x), x.titel || x.room].filter(Boolean).join(' · ') : ''; };
    // Rechnungen an Kunden: offen = Kunde zahlt noch; abzurechnen = abgeschlossene Projekte ohne Schlussrechnung
    const aus = Rechnung.liste(), ausOffen = aus.filter(Rechnung.istOffen), ausUeber = ausOffen.filter(Rechnung.ueberfaellig);
    const abrechnen = idx.filter((x) => Projekt.norm(x.status) === 'fertig');
    const ein = liste(), einOffen = ein.filter((b) => !b.bezahlt), einUeber = einOffen.filter(ueberfaellig);
    // Jede Zeile mit einem Suchtext (Kunde, Projekt, Firma, Nummer, Betrag, Datum), damit die Suche auch Bezahltes findet
    const betragText = (x) => [eur(x), String(x).replace('.', ','), String(Math.round(x))].join(' ');
    const ausZeile = (r) => ({ such: [pName(r.projektId), r.nr, r.artName, betragText(Rechnung.zahlbetrag(r)), betragText(r.netto), r.datum, r.titel].join(' ').toLowerCase(),
      html: Rechnung.zeile(r).replace('<b>', `<b>${esc(pName(r.projektId) || 'Projekt gelöscht')} · `) });
    const einZeile = (b) => ({ such: [vonText(b), b.nr, pName(b.projektId), b.gewerk, betragText(b.netto), betragText(brutto(b)), b.datum].join(' ').toLowerCase(), html: belegZeile(b) });
    const projZeile = (x) => `<button class="pcard" data-fr="${x.id}">
        <span class="pc-ph">${icon('euro')}</span>
        <span class="pc-t"><b>${esc(kName(x) || 'Ohne Namen')}</b><span class="muted">${esc([x.titel || x.room, x.nr && 'Nr. ' + x.nr].filter(Boolean).join(' · '))}</span>
          <span class="ang-sum">Fertig, Schlussrechnung schreiben</span></span>
        ${icon('chevron', 'pc-chev')}</button>`;
    // Auswertung: oben Zahlen fürs Jahr, darunter Kalkulation je Projekt (zugesagte Projekte mit Angebot oder Kosten)
    const heuer = String(new Date().getFullYear());
    awJahr ||= heuer;
    const daten = fSeg === 'kalk' ? (await Promise.all(idx.map(async (x) => { const w = await kvGet('wohnung:' + x.id); return w ? { x, w, k: await kalkulation(w) } : null; }))).filter(Boolean) : [];
    const kalkShown = daten.filter((e) => Projekt.zugesagt(e.x.status) && (e.k.soll.netto || e.k.ist.netto));
    const jahre = [...new Set([heuer, ...daten.map((e) => String(new Date(e.w.created || Date.now()).getFullYear())), ...aus.map((r) => (r.datum || '').slice(0, 4)).filter(Boolean)])].sort().reverse().slice(0, 4);
    if (!hier()) return;

    // Am Computer: Rechnungen als Tabelle (Spalten sortierbar), Zeilen merken und nach dem Zeichnen füllen (tabellenFuellen)
    const pc = !!window.Tabelle?.istBuero();
    let tabA = null, tabE = null;
    const ausTab = (l) => { tabA = l; return '<div id="fTabA"></div>'; };
    const einTab = (l) => { tabE = l; return '<div id="fTabE"></div>'; };
    const datumZ = (d) => ({ text: d ? tagText(d) : '', sort: d || '' });
    const tabellenFuellen = () => {
      if (tabA && $('#fTabA')) window.Tabelle.liste($('#fTabA'), { id: 'rechnungenAus', leer: 'Keine Rechnung.', oeffnen: (id) => Rechnung.detail(Rechnung.liste().find((r) => r.id === id), () => view()),
        spalten: [{ k: 'nr', t: 'Nr.', b: 120 }, { k: 'kunde', t: 'Kunde · Projekt' }, { k: 'art', t: 'Art' }, { k: 'dat', t: 'Datum', b: 105 }, { k: 'fae', t: 'Fällig', b: 105 }, { k: 'st', t: 'Stand', b: 130 }, { k: 'btr', t: 'Betrag', b: 120, r: 1 }],
        zeilen: tabA.map((r) => { const st = Rechnung.standVon(r); return { id: r.id, werte: { nr: r.nr || '', kunde: pName(r.projektId) || 'Projekt gelöscht', art: Rechnung.artName(r), dat: datumZ(r.datum), fae: datumZ(Rechnung.istOffen(r) ? r.faellig : ''),
          st: { text: st[0], html: `<span class="st-pill" style="--c:${st[1]}">${st[0]}</span>` }, btr: { text: eur(Rechnung.zahlbetrag(r)), sort: Rechnung.zahlbetrag(r) } } }; }) });
      if (tabE && $('#fTabE')) window.Tabelle.liste($('#fTabE'), { id: 'rechnungenEin', leer: 'Keine Rechnung.', oeffnen: (id) => erfassen(belege.get(id), () => view()),
        spalten: [{ k: 'von', t: 'Von' }, { k: 'nr', t: 'Nr.', b: 120 }, { k: 'proj', t: 'Projekt' }, { k: 'gew', t: 'Gewerk' }, { k: 'dat', t: 'Datum', b: 105 }, { k: 'fae', t: 'Fällig', b: 105 }, { k: 'st', t: 'Stand', b: 120 }, { k: 'btr', t: 'Brutto', b: 120, r: 1 }],
        zeilen: tabE.map((b) => { const st = b.bezahlt ? ['Bezahlt', '#1b5e3a'] : ueberfaellig(b) ? ['Überfällig', '#c0392b'] : ['Offen', '#d2691e'];
          return { id: b.id, werte: { von: { text: vonText(b), html: `<b>${esc(vonText(b))}</b>` }, nr: b.nr || '', proj: pName(b.projektId), gew: b.gewerk || '', dat: datumZ(b.datum), fae: datumZ(b.bezahlt ? '' : b.faellig),
            st: { text: st[0], html: `<span class="st-pill" style="--c:${st[1]}">${st[0]}</span>` }, btr: { text: eur(brutto(b)), sort: brutto(b) } } }; }) });
    };
    const liste_ = (q) => {
      tabA = tabE = null;
      const w = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const passt = (z) => w.every((x) => z.such.includes(x));
      if (w.length) {
        // Suche: über alles, auch Bezahltes
        const a = aus.filter((r) => passt(ausZeile(r))), e = ein.filter((b) => passt(einZeile(b)));
        return `${a.length ? `<div class="sec-h"><h2>An Kunden</h2><span class="count">${a.length}</span></div>${pc ? ausTab(a) : `<div class="plist">${a.map((r) => ausZeile(r).html).join('')}</div>`}` : ''}
          ${e.length ? `<div class="sec-h"><h2>Eingang</h2><span class="count">${e.length}</span></div>${pc ? einTab(e) : `<div class="plist">${e.map((b) => einZeile(b).html).join('')}</div>`}` : ''}
          ${a.length || e.length ? '' : '<p class="hint center">Nichts gefunden. Gesucht wird in Kunde, Projekt, Firma, Nummer und Betrag.</p>'}`;
      }
      const filter = `<div class="seg2 full" style="margin:12px 0 4px"><button data-fa="0" class="${fAlle ? '' : 'on'}">Offen</button><button data-fa="1" class="${fAlle ? 'on' : ''}">Alle</button></div>`;
      if (fSeg === 'aus') {
        const lr = fAlle ? aus : ausOffen, l = pc && lr.length ? ausTab(lr) : lr.map((r) => ausZeile(r).html).join('');
        return `${abrechnen.length ? `<div class="sec-h"><h2>Abzurechnen</h2><span class="count">${abrechnen.length}</span></div><div class="plist">${abrechnen.map(projZeile).join('')}</div>` : ''}
          ${aus.length ? filter : ''}
          <div class="${pc && lr.length ? '' : 'plist'}">${l || `<p class="hint">${aus.length ? 'Alles bezahlt.' : 'Noch keine Rechnungen an Kunden. „Neue Rechnung“ tippen: Projekt suchen, Art wählen, Betrag steht schon da.'}</p>`}</div>`;
      }
      if (fSeg === 'ein') {
        const lb = fAlle ? ein : einOffen, l = pc && lb.length ? einTab(lb) : lb.map((b) => belegZeile(b)).join('');
        return `${ein.length ? filter : ''}<div class="${pc && lb.length ? '' : 'plist'}">${l || `<p class="hint">${ein.length ? 'Alles bezahlt.' : 'Rechnungen von Subunternehmern und Lieferanten. Foto genügt, die KI liest Betrag, Datum und Absender aus.'}</p>`}</div>`;
      }
      const jahrWahl = `<div class="seg2 full aw-jahr" style="margin-top:12px;grid-template-columns:repeat(${jahre.length + 1},1fr)">${[...jahre.map((j) => [j, j]), ['alle', 'Alles']].map(([id, n]) => `<button data-awj="${id}" class="${awJahr === id ? 'on' : ''}">${n}</button>`).join('')}</div>`;
      return jahrWahl + auswertung(daten, aus, awJahr === 'alle' ? '' : awJahr)
        + `<div class="sec-h"><h2>Kalkulation je Projekt</h2>${kalkShown.length ? `<span class="count">${kalkShown.length}</span>` : ''}</div>`
        + (kalkShown.length ? `<div class="plist">${kalkShown.map(({ x, k }) => `<button class="pcard" data-fp="${x.id}">
          <span class="pc-ph" style="color:${k.ampel[1]}">${icon('euro')}</span>
          <span class="pc-t"><b>${esc(kName(x) || 'Projekt')}</b><span class="muted">${esc(x.titel || x.room || '')}</span>
            <span class="ang-sum" style="color:${k.ampel[1]}">Marge ${eur0(k.marge)}${k.soll.netto ? ` · ${k.proz.toLocaleString('de-DE', { maximumFractionDigits: 0 })} %` : ''}</span>
            <span class="muted">Angebot ${eur0(k.soll.netto)} · Kosten ${eur0(k.ist.netto)}</span></span>
          ${icon('chevron', 'pc-chev')}</button>`).join('')}</div>`
        : '<p class="hint">Sobald ein zugesagtes Projekt ein Angebot und Eingangsrechnungen hat, steht hier die Marge.</p>')
        + '<p class="hint">Angebote zählen nach dem Jahr, in dem sie angelegt wurden, Umsatz nach Rechnungsdatum, Zahlungseingang nach Zahltag. Die Marge kommt aus der Kalkulation je Projekt (Angebot gegen Eingangsrechnungen).</p>';
    };
    main().innerHTML = `
      <label class="search big">${icon('search')}<input type="search" id="fq" value="${esc(fQ)}" placeholder="Kunde, Firma, Nummer oder Betrag" autocomplete="off"></label>
      <button class="cta slim" id="fNeuR"><span class="cta-ico">${icon('plus')}</span><span class="cta-t"><b>Neue Rechnung</b></span>${icon('chevron', 'cta-chev')}</button>
      <button class="notice plain" id="fNeu">${icon('camera')}<span><b>Eingang erfassen</b> · Rechnung von Partner oder Lieferant abfotografieren</span>${icon('chevron')}</button>
      <div class="phasen drei f-seg">
        <button data-fs="aus" class="fz ${fSeg === 'aus' ? 'on' : ''} ${ausUeber.length ? 'rot' : ''}"><b>${eur0(ausOffen.reduce((s, r) => s + Rechnung.zahlbetrag(r), 0))}</b><span>${ausUeber.length ? `An Kunden · ${ausUeber.length} überfällig` : `An Kunden${abrechnen.length ? ` · ${abrechnen.length} abzurechnen` : ''}`}</span></button>
        <button data-fs="ein" class="fz ${fSeg === 'ein' ? 'on' : ''} ${einUeber.length ? 'rot' : ''}"><b>${eur0(einOffen.reduce((s, b) => s + brutto(b), 0))}</b><span>${einUeber.length ? `Eingang · ${einUeber.length} überfällig` : 'Eingang, wir zahlen'}</span></button>
        <button data-fs="kalk" class="fz ${fSeg === 'kalk' ? 'on' : ''}"><b>${icon('chart')}</b><span>Auswertung</span></button>
      </div>
      <div id="fListe">${liste_(fQ)}</div>`;
    const binden = () => {
      tabellenFuellen();
      $$('#fListe [data-rech]').forEach((b) => (b.onclick = () => Rechnung.detail(Rechnung.liste().find((r) => r.id === b.dataset.rech), () => view())));
      $$('#fListe [data-fa]').forEach((b) => (b.onclick = () => { fAlle = b.dataset.fa === '1'; view(); }));
      $$('#fListe [data-fr]').forEach((b) => (b.onclick = async () => { const w = await kvGet('wohnung:' + b.dataset.fr); if (w) Rechnung.neu(w, () => view()); }));
      $$('#fListe [data-beleg]').forEach((b) => (b.onclick = () => erfassen(belege.get(b.dataset.beleg), () => view())));
      $$('#fListe [data-fp]').forEach((b) => (b.onclick = () => { switchTab('projekt', { wohnung: null }); Projekt.oeffnen(b.dataset.fp); }));
      $$('#fListe [data-awj]').forEach((b) => (b.onclick = () => { awJahr = b.dataset.awj; view(); }));
      $$('#fListe [data-awab]').forEach((b) => (b.onclick = () => window.Projekt.oeffnen(b.dataset.awab)));
    };
    binden();
    // Suche: zeichnet nur die Liste neu (Tastatur bleibt offen) und sucht in allen Rechnungen, auch bezahlten
    $('#fq').oninput = (e) => { fQ = e.target.value; $('#fListe').innerHTML = liste_(fQ); binden(); };
    $$('[data-fs]').forEach((b) => (b.onclick = () => { fSeg = b.dataset.fs; fQ = ''; view(); }));
    $('#fNeu').onclick = () => erfassen(neu(), () => { fSeg = 'ein'; view(); });
    // Rechnung an Kunden: Projekt suchen, Art wählen, Betrag steht schon da. Man bleibt im Reiter Rechnungen.
    $('#fNeuR').onclick = () => Rechnung.neu(null, () => { fSeg = 'aus'; view(); });
  }

  // ---------- KI: Rechnung auslesen ----------
  async function auslesen(data) {
    const prompt = `Das ist eine Eingangsrechnung an eine Baufirma (Sanierung). Lies die Daten aus.
Gib Beträge als Zahl in Euro (Punkt als Dezimaltrennzeichen). netto = Summe ohne Umsatzsteuer. Bei Reverse-Charge (§ 13b UStG) ist satz 0.
Datum als JJJJ-MM-TT. faellig = Fälligkeitsdatum, falls angegeben (oder Datum + Zahlungsziel). gewerk: eines von ${JSON.stringify(gewerke())}.`;
    const j = await geminiCall('text', () => ({
      contents: [{ role: 'user', parts: [{ text: prompt }, { inline_data: { mime_type: mimeOf(data), data: b64(data) } }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: { type: 'OBJECT', properties: {
        absender: { type: 'STRING' }, rechnungsnummer: { type: 'STRING' }, datum: { type: 'STRING' }, faellig: { type: 'STRING' },
        netto: { type: 'NUMBER' }, satz: { type: 'NUMBER' }, brutto: { type: 'NUMBER' }, gewerk: { type: 'STRING' } } } },
    }));
    const txt = j.candidates?.[0]?.content?.parts?.map((x) => x.text).filter(Boolean).join('');
    return JSON.parse(txt);
  }
  function gewerke() {
    return [...new Set([...(window.__plGewerke || []), ...vorgabe('gewerkeExtra')])];
  }
  async function gewerkeLaden() {
    try { const PL = await window.Angebot._intern.preisliste(); window.__plGewerke = [...new Set(PL.positionen.map((x) => x.gewerk).filter((g) => g && !/eigenleistung/i.test(g)))]; } catch { window.__plGewerke = []; }
  }

  // ---------- Erfassen / Bearbeiten ----------
  async function erfassen(b, fertig) {
    if (!b) return;
    await gewerkeLaden();
    const idx = await projectIndex();
    const projekte = idx.slice().sort((a, c) => (Projekt.zugesagt(c.status) - Projekt.zugesagt(a.status)) || (c.updated || 0) - (a.updated || 0));
    const partner = (window.Partner?.liste() || []).slice().sort((a, c) => (a.firma || a.inhaber || '').localeCompare(c.firma || c.inhaber || ''));
    const zurueck = () => { state.beleg = null; fertig(); window.scrollTo(0, 0); };
    state.beleg = b;
    header(b.isNew ? 'Eingangsrechnung' : vonText(b), b.isNew ? 'Neu erfassen' : [b.nr && `Nr. ${b.nr}`, tagText(b.datum)].filter(Boolean).join(' · '), { label: 'Zurück', fn: zurueck });
    const projName = (x) => [x.titel || x.room || 'Projekt', Kunden.name(Kunden.byId(x.kundeId)) || x.customer, x.nr].filter(Boolean).join(' · ');
    // Nach „Fertig“ gesperrt; Ändern nur absichtlich über „Bearbeiten“
    let gesperrt = !b.isNew;
    const render = () => {
      main().innerHTML = `
        <div class="card">
          ${b.datei ? `<button class="doc" id="bAnsehen" style="width:100%"><span class="d-ico ${b.datei.typ === 'application/pdf' ? 'navy' : 'brass'}">${icon(b.datei.typ === 'application/pdf' ? 'file' : 'image')}</span><span class="d-t"><b>Rechnung ansehen</b><span>${esc(b.datei.name || '')}</span></span>${icon('chevron', 'pc-chev')}</button>
            <div class="row" style="margin-top:8px"><button class="btn secondary" id="bDatei">${icon('camera')} Andere Datei</button>${state.settings.apiKey ? `<button class="btn secondary" id="bKi">${icon('sparkle')} Neu auslesen</button>` : ''}</div>`
          : `<div class="row"><button class="btn" id="bFoto">${icon('camera')} Foto</button><button class="btn secondary" id="bDatei">${icon('file')} PDF / Bild</button></div>
             <p class="hint" style="margin:8px 0 0">${state.settings.apiKey ? 'Die KI liest Absender, Nummer, Datum und Betrag aus. Du prüfst nur noch.' : 'Ohne KI-Schlüssel trägst du die Daten selbst ein.'}</p>`}
          <p class="hint" id="bKiInfo" hidden></p>
        </div>
        ${gesperrt ? `<p class="notice" style="margin:0 0 10px">${icon('check')}<span><b>Fertig erfasst</b> · zum Ändern unten auf „Bearbeiten“ tippen</span></p>` : ''}
        <fieldset class="kform card" id="bForm" ${gesperrt ? 'disabled' : ''} style="border:0;margin:0 0 14px">
          <label style="margin-top:0">Projekt</label>
          <button type="button" class="kline pick" data-wahl="bProj">${icon('home')}<span class="kl-t"><b data-wahltext>${esc(b.projektId ? projName(projekte.find((x) => x.id === b.projektId) || {}) : 'Projekt wählen')}</b><small>Tippen und nach Kunde, Projekt oder Nummer suchen</small></span>${icon('chevron', 'pc-chev')}</button>
          <select id="bProj" hidden><option value="">Noch keinem Projekt zuordnen</option>${projekte.map((x) => `<option value="${x.id}" ${x.id === b.projektId ? 'selected' : ''}>${esc(projName(x))}</option>`).join('')}</select>
          <label>Von (Subunternehmer oder Lieferant)</label>
          <button type="button" class="kline pick" data-wahl="bPartner">${icon('wrench')}<span class="kl-t"><b data-wahltext>${esc(b.partnerId ? ([partner.find((p) => p.id === b.partnerId)?.firma, partner.find((p) => p.id === b.partnerId)?.inhaber].filter(Boolean).join(' · ') || 'Partner') : (b.von || 'Partner oder Lieferant wählen'))}</b><small>Tippen und nach Namen suchen</small></span>${icon('chevron', 'pc-chev')}</button>
          <select id="bPartner" hidden><option value="">Anderer, Name eintragen</option>${partner.map((p) => `<option value="${p.id}" ${p.id === b.partnerId ? 'selected' : ''}>${esc([p.firma, p.inhaber].filter(Boolean).join(' · ') || 'Ohne Namen')}</option>`).join('')}</select>
          <input type="text" id="bVon" value="${esc(b.von)}" placeholder="z. B. Baustoffhandel Müller" autocomplete="off" ${b.partnerId ? 'hidden' : ''} style="margin-top:6px">
          <div class="row"><div><label>Rechnungsnummer</label><input type="text" id="bNr" value="${esc(b.nr)}" autocomplete="off"></div>
            <div><label>Rechnungsdatum</label><input type="date" id="bDatum" value="${esc(b.datum)}"></div></div>
          <div class="row"><div><label>Betrag netto</label><input type="text" inputmode="decimal" id="bNetto" value="${b.netto ? String(b.netto).replace('.', ',') : ''}" placeholder="0,00"></div>
            <div><label>USt.</label><select id="bSatz">${[[19, '19 %'], [7, '7 %'], [0, '0 % (§ 13b)']].map(([v, n]) => `<option value="${v}" ${(b.satz ?? 19) === v ? 'selected' : ''}>${n}</option>`).join('')}</select></div></div>
          <p class="hint" id="bBrutto" style="margin:4px 0 0">Brutto ${eur(brutto(b))}</p>
          <label>Gewerk</label>
          <select id="bGewerk"><option value="">Bitte wählen</option>${[...new Set([...gewerke(), 'Elektro', ...(b.gewerk ? [b.gewerk] : [])])].map((g) => `<option ${g === b.gewerk ? 'selected' : ''}>${esc(g)}</option>`).join('')}<option value="__eigen">Eigenes Gewerk eingeben …</option></select>
          <div class="row"><div><label>Fällig am</label><input type="date" id="bFaellig" value="${esc(b.faellig)}"></div>
            <div><label>Bezahlt am</label><input type="date" id="bBezahlt" value="${esc(b.bezahlt)}"></div></div>
          ${b.bezahlt ? '' : `<button class="btn secondary block" id="bJetzt" style="margin-top:10px">${icon('check')} Heute bezahlt</button>`}
          <label>Skonto gezogen (netto €)</label><input type="text" inputmode="decimal" id="bSkonto" value="${b.skonto ? String(b.skonto).replace('.', ',') : ''}" placeholder="nur wenn wirklich abgezogen"${(() => { const p = window.Partner?.byId(b.partnerId); return p && +p.skonto > 0 && b.netto ? ` title="Konditionen: ${String(p.skonto).replace('.', ',')} % in ${p.skontoTage || '?'} Tagen = ${eur(r2(b.netto * p.skonto / 100))}"` : ''; })()}>
          <label>Notiz</label><textarea id="bNotiz" placeholder="z. B. Abschlag 1, Skonto 2 % bis …">${esc(b.notiz)}</textarea>
        </fieldset>
        ${gesperrt ? `<button class="btn secondary big block" id="bEdit">${icon('edit')} Bearbeiten</button>` : `<button class="btn big block" id="bSave">${icon('check')} Fertig</button>`}
        ${b.isNew || gesperrt ? '' : `<button class="link-danger" id="bDel">${icon('trash')} Eingangsrechnung löschen</button>`}`;
      binden();
    };
    const lesen = () => {
      b.projektId = $('#bProj').value; b.partnerId = $('#bPartner').value; b.von = $('#bVon').value.trim();
      b.nr = $('#bNr').value.trim(); b.datum = $('#bDatum').value; b.netto = r2(num($('#bNetto').value)); b.satz = +$('#bSatz').value;
      b.gewerk = $('#bGewerk').value; b.faellig = $('#bFaellig').value; b.bezahlt = $('#bBezahlt').value; b.notiz = $('#bNotiz').value.trim();
      b.skonto = r2(num($('#bSkonto')?.value || '')) || 0;
    };
    const datei = async (camera) => {
      const [f] = await pickFiles({ camera, accept: camera ? 'image/*' : 'application/pdf,image/*' });
      if (!f) return;
      if (f.size > MAX_MB * 1e6) return toast(`Die Datei ist zu groß (höchstens ${MAX_MB} MB).`, 4000);
      lesen();
      let data = await fileToDataUrl(f), typ = f.type || 'application/pdf';
      if (typ.startsWith('image/')) { data = await resize(data, 2000, 'image/jpeg', 0.85); typ = 'image/jpeg'; }
      b._daten = data; b.datei = { typ, name: f.name || 'Rechnung' };
      render();
      if (state.settings.apiKey) ki();
    };
    const ki = async () => {
      const data = b._daten || await kvGet('bdatei:' + b.id);
      if (!data) return;
      const info = $('#bKiInfo'); if (info) { info.hidden = false; info.textContent = 'KI liest die Rechnung …'; }
      try {
        const r = await auslesen(data);
        lesen();
        if (r.absender) {
          const s = r.absender.toLowerCase();
          const p = (window.Partner?.liste() || []).find((x) => [x.firma, x.inhaber].filter(Boolean).some((n) => n.length > 2 && (s.includes(n.toLowerCase()) || n.toLowerCase().includes(s))));
          if (p) { b.partnerId = p.id; b.von = ''; } else if (!b.partnerId) b.von = r.absender;
        }
        if (r.rechnungsnummer) b.nr = r.rechnungsnummer;
        if (/^\d{4}-\d{2}-\d{2}$/.test(r.datum || '')) b.datum = r.datum;
        if (/^\d{4}-\d{2}-\d{2}$/.test(r.faellig || '')) b.faellig = r.faellig;
        if ([0, 7, 19].includes(r.satz)) b.satz = r.satz;
        if (r.netto > 0) b.netto = r2(r.netto); else if (r.brutto > 0) b.netto = r2(r.brutto / (1 + (b.satz ?? 19) / 100));
        if (r.gewerk && gewerke().includes(r.gewerk)) b.gewerk = r.gewerk;
        render();
        const i2 = $('#bKiInfo'); if (i2) { i2.hidden = false; i2.textContent = 'Ausgelesen. Bitte kurz prüfen, vor allem Betrag und Projekt.'; }
      } catch (e) {
        const i2 = $('#bKiInfo'); if (i2) { i2.hidden = false; i2.textContent = 'Auslesen hat nicht geklappt, bitte selbst eintragen. (' + e.message + ')'; }
      }
    };
    function binden() {
      if ($('#bFoto')) $('#bFoto').onclick = () => datei(true);
      $('#bDatei').onclick = () => datei(false);
      if ($('#bKi')) $('#bKi').onclick = () => ki();
      if ($('#bAnsehen')) $('#bAnsehen').onclick = async () => {
        const data = b._daten || await kvGet('bdatei:' + b.id);
        if (!data) return toast('Die Datei ist auf diesem Gerät noch nicht da. Bitte kurz warten (Cloud-Abgleich).', 4000);
        const blob = await (await fetch(data)).blob();
        pdfAnsicht(new File([blob], b.datei.name || 'Rechnung', { type: b.datei.typ || blob.type }), b.datei.name || 'Rechnung');
      };
      $('#bPartner').onchange = (e) => { $('#bVon').hidden = !!e.target.value; };
      // Auswahl mit Suche: Tipp öffnet eine Liste mit Suchfeld oben (Kunde, Projekt, Nummer bzw. Firmenname)
      $$('[data-wahl]').forEach((knopf) => (knopf.onclick = async () => {
        const sel = $('#' + knopf.dataset.wahl), partnerWahl = knopf.dataset.wahl === 'bPartner';
        const items = [...sel.options].map((o) => ({ label: o.textContent, value: o.value || '__leer', icon: icon(o.value ? (partnerWahl ? 'wrench' : 'home') : 'x') }));
        const v = await sheet(partnerWahl ? 'Von wem ist die Rechnung?' : 'Zu welchem Projekt?', items, { suche: partnerWahl ? 'Firma oder Name suchen' : 'Kunde, Projekt oder Nummer suchen' });
        if (v === null) return;
        sel.value = v === '__leer' ? '' : v; sel.dispatchEvent(new Event('change'));
        $('[data-wahltext]', knopf).textContent = v === '__leer' ? (partnerWahl ? 'Anderer, Name unten eintragen' : 'Keinem Projekt zugeordnet') : sel.selectedOptions[0].textContent;
        if (partnerWahl && v === '__leer') setTimeout(() => $('#bVon')?.focus(), 50);
      }));
      $('#bGewerk').onchange = (e) => {
        if (e.target.value !== '__eigen') return;
        const n = prompt('Welches Gewerk?', '')?.trim();
        if (!n) { e.target.value = b.gewerk || ''; return; }
        lesen(); b.gewerk = n; render();
      };
      if ($('#bEdit')) $('#bEdit').onclick = () => { gesperrt = false; render(); };
      const brut = () => { lesen(); $('#bBrutto').textContent = `Brutto ${eur(brutto(b))}`; };
      $('#bNetto').oninput = brut; $('#bSatz').onchange = brut;
      if ($('#bJetzt')) $('#bJetzt').onclick = () => { $('#bBezahlt').value = heute(); $('#bJetzt').remove(); };
      if ($('#bSave')) $('#bSave').onclick = async () => {
        lesen();
        if (!b.netto) return toast('Bitte den Betrag eintragen.');
        if (!b.partnerId && !b.von) return toast('Bitte eintragen, von wem die Rechnung ist.');
        if (b._daten) { await kvSet('bdatei:' + b.id, b._daten); delete b._daten; }
        const warNeu = b.isNew; delete b.isNew; b.fertig = Date.now();
        await speichern(b);
        toast(warNeu ? 'Eingangsrechnung gespeichert' : 'Gespeichert');
        zurueck();
      };
      if ($('#bDel')) $('#bDel').onclick = async () => { if (!loeschFrage('Diese Eingangsrechnung löschen?')) return; await loeschen(b); zurueck(); };
    }
    render();
    // Aus der Kamera oben: Foto ist schon da, gleich auslesen
    if (b._daten && b.isNew && state.settings.apiKey) ki();
  }
  /** Eingangsrechnung aus einem fertigen Bild anlegen (Kamera oben in der Kopfzeile). */
  function ausBild(data, fertig, typ = 'image/jpeg', name = 'Rechnung (Kamera)') { const b = neu(); b._daten = data; b.datei = { typ, name }; return erfassen(b, fertig); }

  // ---------- Abschnitt im Projekt: Kosten & Kalkulation ----------
  async function projektAbschnitt(el, w) {
    if (!el) return;
    await laden();
    const k = await kalkulation(w);
    if (!el.isConnected) return;
    const liste = fuerProjekt(w.id);
    el.innerHTML = `<div class="sec-h"><h2>Kosten & Kalkulation</h2>${liste.length ? `<span class="count">${liste.length}</span>` : ''}</div>
      <div class="card">${kalkHtml(k)}</div>
      <div class="plist">${liste.map((b) => belegZeile(b, false)).join('')}</div>
      <button class="add-room" id="wBelegNeu" style="width:100%;margin-top:8px">${icon('plus')} Eingangsrechnung zu diesem Projekt</button>`;
    const zurueckZumProjekt = () => { Projekt.view(); };
    $('#wBelegNeu', el).onclick = () => erfassen(neu({ projektId: w.id }), zurueckZumProjekt);
    $$('[data-beleg]', el).forEach((b) => (b.onclick = () => erfassen(belege.get(b.dataset.beleg), zurueckZumProjekt)));
  }

  // ---------- Abschnitt beim Subunternehmer: seine Rechnungen ----------
  async function partnerAbschnitt(el, p) {
    if (!el || !p?.id) return;
    await laden(); window.__fIdx = await projectIndex();
    const liste = fuerPartner(p.id);
    if (!el.isConnected) return;
    const summe = liste.reduce((s, b) => s + b.netto, 0), offen = liste.filter((b) => !b.bezahlt);
    el.innerHTML = `<div class="sec-h"><h2>Rechnungen dieser Firma</h2>${liste.length ? `<span class="count">${eur0(summe)} netto</span>` : ''}</div>
      ${liste.length ? `${offen.length ? `<p class="hint" style="margin-top:-4px">${offen.length} offen, ${eur0(offen.reduce((s, b) => s + brutto(b), 0))} brutto</p>` : ''}<div class="plist">${liste.map((b) => belegZeile(b)).join('')}</div>`
        : '<p class="hint" style="margin-top:-4px">Noch keine Eingangsrechnung von dieser Firma.</p>'}
      <button class="add-room" id="pBelegNeu" style="width:100%;margin-top:8px">${icon('plus')} Rechnung dieser Firma erfassen</button>
      ${p.art === 'lief' ? '' : `<div class="sec-h" style="margin-top:18px" id="pPreisH"><h2>Preisliste dieser Firma</h2>${Object.keys(p.preise || {}).length + (p.eigenePreise || []).length ? `<span class="count">${Object.keys(p.preise || {}).length + (p.eigenePreise || []).length}</span>` : ''}</div>
      <p class="hint" style="margin-top:-4px">Was diese Firma pro Einheit verlangt, aus unserer Preisliste oder eigene Positionen. Die Kalkulation rechnet damit die geplanten Kosten aus.</p>
      <div class="card kform" id="pPreise"></div>`}`;
    if ($('#pPreise', el)) await preiseRender($('#pPreise', el), p);
    const zurueck = () => Partner.detail(p);
    $('#pBelegNeu', el).onclick = () => erfassen(neu({ partnerId: p.id }), zurueck);
    $$('[data-beleg]', el).forEach((b) => (b.onclick = () => erfassen(belege.get(b.dataset.beleg), zurueck)));
  }

  async function preiseRender(box, p) {
    let PL; try { PL = await window.Angebot._intern.preisliste(); } catch { return; }
    const pos = (nr) => PL.positionen.find((x) => x.nr === nr);
    const eintraege = Object.entries(p.preise || {}).filter(([nr]) => pos(nr));
    const gew = [...new Set(PL.positionen.map((x) => x.gewerk))];
    const sl = window.SubProfil?.stufeLeiste(p, () => preiseRender(box, p)) || { html: '', binden: () => {} }; // Preise je Stufe (Bronze, Silber, Gold)
    box.innerHTML = `${sl.html}${eintraege.map(([nr, ep]) => { const it = pos(nr); return `<div class="prow-sub"><span><b>${esc(it.text)}</b><span class="muted">${esc(nr)} · Angebot ${eur(window.Angebot._intern.ep(it))}/${esc(it.einheit)}</span></span>
        <input type="text" inputmode="decimal" data-sp="${esc(nr)}" value="${String(ep).replace('.', ',')}"><span class="muted">€/${esc(it.einheit)}</span><button class="icon-btn" data-spdel="${esc(nr)}" aria-label="Entfernen">${icon('trash')}</button></div>`; }).join('')}
      ${(p.eigenePreise || []).map((x) => `<div class="prow-sub eigen" data-ep="${x.id}"><span><input type="text" data-epf="text" value="${esc(x.text)}" placeholder="Eigene Leistung, z. B. Stundenlohn Helfer"><input type="text" data-epf="einheit" value="${esc(x.einheit)}" placeholder="Einheit" style="margin-top:4px"></span>
        <input type="text" inputmode="decimal" data-epf="preis" value="${String(x.preis || '').replace('.', ',')}"><span class="muted">€/${esc(x.einheit || 'Einh.')}</span><button class="icon-btn" data-epdel="${x.id}" aria-label="Entfernen">${icon('trash')}</button></div>`).join('')}
      <select id="spNeu" style="margin-top:${eintraege.length ? 10 : 0}px"><option value="">Position aus unserer Preisliste …</option>${gew.map((g) => `<optgroup label="${esc(g)}">${PL.positionen.filter((x) => x.gewerk === g && !(p.preise || {})[x.nr]).map((x) => `<option value="${esc(x.nr)}">${esc(x.nr)} ${esc(x.text)}</option>`).join('')}</optgroup>`).join('')}</select>
      <button type="button" class="link-add" id="epNeu" style="margin-top:8px">${icon('plus')} Eigene Position (nicht in unserer Preisliste)</button>`;
    const sichern = async () => { window.SubProfil?.stempeln(p); p.updated = Date.now(); await kvSet('partner:' + p.id, p); await window.Partner?.laden(); };
    sl.binden(box);
    $$('[data-ep]', box).forEach((row) => {
      const x = (p.eigenePreise || []).find((y) => y.id === row.dataset.ep);
      $$('[data-epf]', row).forEach((inp) => (inp.onchange = async () => { x[inp.dataset.epf] = inp.dataset.epf === 'preis' ? r2(num(inp.value)) : inp.value.trim(); await sichern(); toast('Gespeichert'); }));
    });
    $$('[data-epdel]', box).forEach((b) => (b.onclick = async () => { if (!loeschFrage('Eigene Position entfernen?')) return; p.eigenePreise = p.eigenePreise.filter((y) => y.id !== b.dataset.epdel); await sichern(); preiseRender(box, p); }));
    $('#epNeu', box).onclick = async () => { (p.eigenePreise ??= []).push({ id: uid(), text: '', einheit: 'Std.', preis: 0, gewerk: p.gewerke?.[0]?.name || '' }); await sichern(); await preiseRender(box, p); $$('[data-ep] [data-epf="text"]', box).pop()?.focus(); };
    $$('[data-sp]', box).forEach((x) => (x.onchange = async () => { p.preise[x.dataset.sp] = r2(num(x.value)); await sichern(); toast('Gespeichert'); }));
    $$('[data-spdel]', box).forEach((x) => (x.onclick = async () => { delete p.preise[x.dataset.spdel]; await sichern(); preiseRender(box, p); }));
    $('#spNeu', box).onchange = async (e) => { if (!e.target.value) return; (p.preise ??= {})[e.target.value] = 0; await sichern(); await preiseRender(box, p); $(`[data-sp="${e.target.value}"]`, box)?.focus(); };
  }

  return { view, auswertungView, laden, liste, fuerProjekt, kalkulation, projektAbschnitt, partnerAbschnitt, erfassen, ausBild };
})();
