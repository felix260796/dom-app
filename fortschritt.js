'use strict';
/* Baufortschritt je Projekt: Arbeitsschritte zum Abhaken (z. B. Demontage, Rohinstallation, Fliesen).
 * Gespeichert im Projekt: w.schritte = [{ id, name, raum, fertig (Zeitpunkt oder 0), wer, notiz, posKeys: ['<raumId>|<index>'] }]
 * v158 (Runde 19 B4): Schritte aus den Angebotspositionen (je Position ein Schritt, mit KI-Schlüssel zu Arbeitsschritten zusammengefasst,
 *   Vorgabe promptFortschritt), jeder Schritt kennt seine Positionen (posKeys, änderbar). Der Balken zählt Schritte; wert(w, P) rechnet im
 *   Hintergrund den Fortschritt nach Wert je Gewerk (GP der Positionen, je Position anteilig auf ihre Schritte), Info für Abschläge.
 * Vorlagen je Art (Bad, Küche, Allgemein) in Einstellungen → Baufortschritt, gespeichert in state.settings.bauVorlagen.
 * Baut auf app.js auf ($, $$, esc, icon, sheet, toast, state, uid, saveSettings). */
window.Fortschritt = (() => {
  const VORLAGEN = {
    bad: ['Demontage', 'Rohinstallation Sanitär', 'Elektro', 'Trockenbau / Vorwand', 'Verputz', 'Estrich', 'Abdichtung', 'Fliesen', 'Endmontage Sanitär', 'Malerarbeiten', 'Reinigung', 'Abnahme'],
    kueche: ['Demontage', 'Elektro', 'Wasser- und Abwasseranschlüsse', 'Verputz', 'Boden', 'Fliesenspiegel', 'Malerarbeiten', 'Küchenmontage', 'Abnahme'],
    allgemein: ['Demontage', 'Rohinstallation', 'Elektro', 'Verputz', 'Boden', 'Malerarbeiten', 'Endmontage', 'Reinigung', 'Abnahme'],
  };
  const NAMEN = { bad: 'Bad / WC', kueche: 'Küche', allgemein: 'Allgemein (alle anderen Räume)' };
  const artVon = (rt) => (rt === 'bad' || rt === 'gaeste-wc' ? 'bad' : rt === 'kueche' ? 'kueche' : 'allgemein');
  const vorlage = (a) => { const v = state.settings.bauVorlagen?.[a]; return Array.isArray(v) && v.length ? v : VORLAGEN[a]; };
  const tag = (t) => new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });

  // ---------- Positionen des Angebots und Fortschritt nach Wert (v158) ----------
  /** Zählende Positionen des gewählten Angebots: [{ key, raumId, raum, text, menge, einheit, gp, gewerk }] */
  async function positionen(w) {
    const A = window.Angebot?._intern; if (!A || !window.AngebotDaten) return [];
    await A.preisliste();
    const out = [];
    for (const id of w.rooms || []) {
      const r = await AngebotDaten.raum(id, w);
      if (!r?.angebot?.positionen?.length) continue;
      const S = A.summen(r.angebot.positionen, r.angebot.kalk);
      for (const z of S.zeilen) if (z.zaehlt !== false) out.push({ key: `${r.id}|${z.i}`, raumId: r.id, raum: z.raum || r.room || '', text: z.it.text + (z.bem ? ' – ' + z.bem : ''), menge: z.menge, einheit: z.it.einheit, gp: +z.gp || 0, gewerk: A.untertitelName(A.untertitelVon(z)) });
    }
    return out;
  }
  /** Fortschritt nach Wert: je Position GP, anteilig auf ihre Schritte verteilt; erledigt = Anteil der fertigen Schritte.
   * → null (kein Schritt verknüpft) oder { gesamt, fertig, p, ohne (Positionen ohne Schritt), gewerke: [{ name, gesamt, fertig, p }] } */
  function wert(w, P) {
    const s = Array.isArray(w?.schritte) ? w.schritte : [];
    if (!P?.length || !s.some((x) => x.posKeys?.length)) return null;
    const g = new Map(); let gesamt = 0, fertig = 0, ohne = 0;
    for (const p of P) {
      const l = s.filter((x) => (x.posKeys || []).includes(p.key));
      const f = l.length ? (p.gp * l.filter((x) => x.fertig).length) / l.length : 0;
      if (!l.length) ohne++;
      gesamt += p.gp; fertig += f;
      const e = g.get(p.gewerk) || { name: p.gewerk, gesamt: 0, fertig: 0 }; e.gesamt += p.gp; e.fertig += f; g.set(p.gewerk, e);
    }
    const pr = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);
    return { gesamt: Math.round(gesamt * 100) / 100, fertig: Math.round(fertig * 100) / 100, p: pr(fertig, gesamt), ohne, gewerke: [...g.values()].map((e) => ({ ...e, p: pr(e.fertig, e.gesamt) })) };
  }
  /** Für die Rechnung: wert mit frisch geladenen Positionen. */
  async function wertVon(w) { try { return wert(w, await positionen(w)); } catch (e) { console.warn('Fortschritt nach Wert', e); return null; } }
  const mengeText = (x) => (x.menge && !(x.menge === 1 && /pausch/i.test(x.einheit || '')) ? `${String(x.menge).replace('.', ',')} ${x.einheit || ''}`.trim() : '');
  /** Schritte aus den Positionen: mit KI zu Arbeitsschritten zusammengefasst (ki = true), sonst je Position ein Schritt. */
  async function ausPositionen(w, ki) {
    const P = await positionen(w);
    const nt = (w.nachtraege || []).map((n) => ({ id: uid(), name: n.text || 'Nachtrag', raum: 'Nachträge', fertig: 0, wer: '', notiz: mengeText(n) }));
    if (!P.length) return nt.length ? nt : null;
    if (ki) {
      const schema = { type: 'OBJECT', properties: { schritte: { type: 'ARRAY', items: { type: 'OBJECT', properties: { name: { type: 'STRING' }, raum: { type: 'STRING' }, positionen: { type: 'ARRAY', items: { type: 'INTEGER' } } }, required: ['name', 'positionen'] } } } };
      const j = JSON.parse(await geminiText([{ text: `${vorgabe('promptFortschritt')}\n\nPositions (number: text | area | trade | quantity):\n${P.map((p, i) => `${i + 1}: ${p.text} | ${p.raum || 'Allgemein'} | ${p.gewerk} | ${mengeText(p)}`).join('\n')}` }], true, { responseSchema: schema }));
      const benutzt = new Set();
      const out = (j.schritte || []).filter((x) => String(x.name || '').trim()).map((x) => {
        const keys = (x.positionen || []).map((n) => P[+n - 1]?.key).filter(Boolean); keys.forEach((k) => benutzt.add(k));
        return { id: uid(), name: String(x.name).trim(), raum: String(x.raum || '').trim(), fertig: 0, wer: '', notiz: '', posKeys: [...new Set(keys)] };
      });
      // Was die KI vergessen hat, kommt als eigener Schritt dazu (jede Position gehört zu einem Schritt)
      for (const p of P) if (!benutzt.has(p.key)) out.push({ id: uid(), name: p.text, raum: p.raum, fertig: 0, wer: '', notiz: mengeText(p), posKeys: [p.key] });
      return [...out, ...nt];
    }
    return [...P.map((p) => ({ id: uid(), name: p.text, raum: p.raum, fertig: 0, wer: '', notiz: mengeText(p), posKeys: [p.key] })), ...nt];
  }
  const eurK = (n) => (+n || 0).toLocaleString('de-DE', { minimumFractionDigits: 0, maximumFractionDigits: 0 }) + ' €';
  /** Zeile „Nach Wert: 45 % erledigt“ mit Gewerken zum Aufklappen (nur Info). */
  function wertHtml(W) {
    if (!W) return '';
    return `<details class="bf-wert"><summary>Nach Wert: <b>${W.p} %</b> erledigt (${eurK(W.fertig)} von ${eurK(W.gesamt)} netto)</summary>
      ${W.gewerke.map((g) => `<div class="bf-wg"><span>${esc(g.name)}</span><span class="bf-bar"><i style="width:${g.p}%"></i></span><b>${g.p} %</b></div>`).join('')}
      <p class="hint" style="margin:6px 0 0">Nur zur Info für Abschläge. Der Balken oben zählt Schritte.${W.ohne ? ` ${W.ohne} ${W.ohne === 1 ? 'Position gehört' : 'Positionen gehören'} zu keinem Schritt (zählen als nicht erledigt).` : ''}</p></details>`;
  }

  /** Kurzfassung für die Projektliste: { n, fertig, naechster } oder null */
  function kurz(w) {
    const s = Array.isArray(w.schritte) ? w.schritte : [];
    if (!s.length) return null;
    return { n: s.length, fertig: s.filter((x) => x.fertig).length, naechster: s.find((x) => !x.fertig)?.name || '' };
  }
  /** Balken für eine Karte in der Projektliste */
  function balken(f) {
    if (!f?.n) return '';
    const p = Math.round((f.fertig / f.n) * 100);
    return `<span class="bf-bar"><i style="width:${p}%"></i></span><span class="bf-txt">${f.fertig} von ${f.n}${f.fertig === f.n ? ' · alles erledigt' : f.naechster ? ` · als Nächstes ${esc(f.naechster)}` : ''}</span>`;
  }

  /** Abschnitt im Projekt. raeume = Räume des Projekts (für die passende Vorlage), speichern = async () => … */
  function abschnitt(el, w, raeume, speichern) {
    if (!el) return;
    const render = () => {
      const s = Array.isArray(w.schritte) ? w.schritte : [];
      const f = kurz(w);
      const arten = [...new Set((raeume || []).map((r) => artVon(r.roomType)))];
      if (!arten.length) arten.push('allgemein');
      // Nach Räumen aufgeteilt wie im Angebot: Überschrift, sobald es mehr als einen Raum gibt
      const mehrRaeume = new Set(s.map((x) => x.raum || '')).size > 1;
      const raumKopf = (x, i) => (mehrRaeume && (i === 0 || (s[i - 1].raum || '') !== (x.raum || '')) ? `<div class="bf-raum">${esc(x.raum || 'Allgemein')}</div>` : '');
      el.innerHTML = `<div class="sec-h"><h2>Leistungen und Baufortschritt</h2>${f ? `<span class="count">${f.fertig}/${f.n}</span>` : ''}</div>
        ${f ? `<div class="bf-kopf">${balken(f)}</div>` : ''}
        ${s.some((x) => x.posKeys?.length) ? '<div id="bfWert"></div>' : ''}
        <div class="card bf">
          ${s.length ? s.map((x, i) => `${raumKopf(x, i)}<div class="bf-z ${x.fertig ? 'ok' : ''}" data-i="${i}">
              <button class="bf-ck" data-ck aria-label="${x.fertig ? 'Nicht erledigt' : 'Erledigt'}">${x.fertig ? icon('check') : ''}</button>
              <button class="bf-t" data-ed><b><span class="bf-nr">${esc(x.nr || String(i + 1))}${/[.)]$/.test(x.nr || '') ? '' : '.'}</span> ${esc(x.name)}</b>${x.fertig || x.notiz ? `<small>${[x.fertig && `erledigt ${tag(x.fertig)}${x.wer ? ' · ' + esc(x.wer) : ''}`, x.notiz && esc(x.notiz)].filter(Boolean).join(' · ')}</small>` : ''}</button>
              ${s.length > 1 ? `<span class="bf-grip" data-grip aria-label="Zum Verschieben ziehen">${icon('list')}</span>` : ''}
            </div>`).join('')
            : `<p class="hint" style="margin:0 0 10px">Hake jede Leistung ab, sobald sie erledigt ist. Am einfachsten übernimmst du die Leistungen aus dem Angebot (ohne Preise, nach Räumen), oder eine Vorlage:</p>
              ${window.Rechnung && state.settings.apiKey && typeof geminiText === 'function' ? `<button class="btn block" data-vl="ki" style="margin-bottom:8px">${icon('clipboard')} Arbeitsschritte aus dem Angebot (KI fasst zusammen)</button>` : ''}
              ${window.Rechnung ? `<button class="btn ${state.settings.apiKey ? 'secondary ' : ''}block" data-vl="angebot" style="margin-bottom:8px">${icon('clipboard')} ${state.settings.apiKey ? 'Jede Position als eigener Schritt' : 'Leistungen aus dem Angebot übernehmen'}</button>` : ''}
              <div class="chips">${arten.map((a) => `<button class="qchip" data-vl="${a}">${icon('plus')} Vorlage ${esc(NAMEN[a].replace(' (alle anderen Räume)', ''))}</button>`).join('')}</div>`}
          <div class="bf-neu"><input type="text" id="bfNeu" placeholder="Neuer Schritt, z. B. Elektro-Abnahme" autocomplete="off"><button class="btn small" id="bfAdd" aria-label="Schritt hinzufügen">${icon('plus')}</button></div>
        </div>`;
      const sichern = async () => { await speichern(); render(); };
      if ($('#bfWert', el)) positionen(w).then((P) => { const z = $('#bfWert', el); if (z) z.innerHTML = wertHtml(wert(w, P)); }).catch((e) => console.warn('Fortschritt nach Wert', e));
      $$('[data-vl]', el).forEach((b) => (b.onclick = async () => {
        if (b.dataset.vl === 'angebot' || b.dataset.vl === 'ki') {
          // v158: je Schritt die verknüpften Positionen (posKeys); mit KI zu Arbeitsschritten zusammengefasst
          b.disabled = true; const alt = b.innerHTML; if (b.dataset.vl === 'ki') b.textContent = 'KI fasst zusammen …';
          let l = null;
          try { l = await ausPositionen(w, b.dataset.vl === 'ki'); } catch (e) { b.disabled = false; b.innerHTML = alt; return toast('KI ging nicht: ' + (e?.message || e) + '. Nimm „Jede Position als eigener Schritt“.', 6000); }
          if (!l?.length) { b.disabled = false; b.innerHTML = alt; return toast('Im Angebot stehen noch keine Positionen.'); }
          w.schritte = l;
        } else w.schritte = vorlage(b.dataset.vl).map((name) => ({ id: uid(), name, fertig: 0, wer: '', notiz: '' }));
        await sichern();
      }));
      const add = async () => { const v = $('#bfNeu', el).value.trim(); if (!v) return; (w.schritte ||= []).push({ id: uid(), name: v, raum: w.schritte.at(-1)?.raum || '', fertig: 0, wer: '', notiz: '' }); await sichern(); $('#bfNeu', el)?.focus(); };
      $('#bfAdd', el).onclick = add;
      // Ziehen am Griff rechts: Schritt verschieben. Danach werden die Nummern der Reihe nach neu gezählt.
      $$('[data-grip]', el).forEach((g) => (g.onpointerdown = (e) => {
        e.preventDefault();
        const zeile = g.closest('[data-i]'), von = +zeile.dataset.i, rows = $$('[data-i]', el);
        const hoehe = zeile.getBoundingClientRect().height, y0 = e.clientY;
        let nach = von;
        zeile.classList.add('zieht');
        try { g.setPointerCapture(e.pointerId); } catch {}
        const bewegen = (m) => {
          const dy = m.clientY - y0;
          zeile.style.transform = `translateY(${dy}px)`;
          nach = Math.max(0, Math.min(rows.length - 1, von + Math.round(dy / hoehe)));
          rows.forEach((r, j) => { if (r === zeile) return; r.style.transform = j > von && j <= nach ? `translateY(${-hoehe}px)` : j < von && j >= nach ? `translateY(${hoehe}px)` : ''; });
        };
        // An window hängen, damit das Ziehen auch klappt, wenn der Finger den Griff verlässt
        window.addEventListener('pointermove', bewegen);
        const ende = async () => {
          window.removeEventListener('pointermove', bewegen); window.removeEventListener('pointerup', ende); window.removeEventListener('pointercancel', ende);
          rows.forEach((r) => (r.style.transform = '')); zeile.classList.remove('zieht');
          if (nach === von) return;
          w.schritte.splice(nach, 0, w.schritte.splice(von, 1)[0]);
          w.schritte.forEach((y) => delete y.nr);
          await sichern();
        };
        window.addEventListener('pointerup', ende); window.addEventListener('pointercancel', ende);
      }));
      $('#bfNeu', el).onkeydown = (e) => { if (e.key === 'Enter') add(); };
      $$('[data-i]', el).forEach((z) => {
        const i = +z.dataset.i, x = w.schritte[i];
        $('[data-ck]', z).onclick = async () => {
          x.fertig = x.fertig ? 0 : Date.now();
          x.wer = x.fertig ? wer() : '';
          await sichern();
          if (x.fertig) toast(w.schritte.every((y) => y.fertig) ? 'Alle Schritte erledigt. Oben im Status kannst du die Baustelle abschließen.' : `${x.name} erledigt`, 4000);
        };
        $('[data-ed]', z).onclick = async () => {
          const v = await sheet(x.name, [
            { label: 'Notiz', sub: x.notiz || 'z. B. Fliesenleger Kaya, Nacharbeit Ecke', icon: icon('edit'), value: 'notiz' },
            { label: 'Mit Angebotspositionen verknüpfen', sub: `${(x.posKeys || []).length} verknüpft · für den Fortschritt nach Wert`, icon: icon('clipboard'), value: 'pos' },
            { label: 'Nummer ändern', sub: `Jetzt Nummer ${x.nr || i + 1}. Eigene Nummer eintippen, z. B. 3, 2.1 oder 4a`, icon: icon('list'), value: 'nr' },
            { label: 'Löschen', icon: icon('trash'), value: 'weg' },
          ], { text: 'Umbenennen', value: x.name });
          if (!v) return;
          if (typeof v === 'object') x.name = v.text;
          else if (v === 'notiz') { const n = prompt('Notiz zu diesem Schritt', x.notiz || ''); if (n === null) return; x.notiz = n.trim(); }
          else if (v === 'nr') {
            // Freie Nummer eintippen; die Liste sortiert sich danach (1, 2, 2.1, 2a, 3, 10 …)
            const n = await sheet(`${x.name}: welche Nummer?`, [{ label: 'Nummer entfernen', sub: 'Schritt wieder automatisch zählen', icon: icon('x'), value: '__weg' }], { text: 'Nummer eintippen, z. B. 3 oder 2.1', value: x.nr || String(i + 1) });
            if (n == null) return;
            // Alle Schritte bekommen ihre bisherige Nummer fest, damit sich nur der geänderte verschiebt
            w.schritte.forEach((y, j) => { if (!y.nr) y.nr = String(j + 1); });
            if (n === '__weg') delete x.nr; else if (n.text?.trim()) x.nr = n.text.trim().replace(/\.$/, '');
            const key = (y) => String(y.nr || '9999').split(/[.\s]+/).map((t) => t.replace(/\d+/, (d) => d.padStart(5, '0'))).join('.');
            w.schritte.sort((a, b) => key(a).localeCompare(key(b), 'de'));
          }
          else if (v === 'weg') { if (!loeschFrage(`„${x.name}“ löschen?`)) return; w.schritte.splice(i, 1); }
          else if (v === 'pos') { // v158: Verknüpfung je Schritt ändern (Antippen schaltet um, „Fertig“ schließt)
            const P = await positionen(w); if (!P.length) return toast('Im Angebot stehen keine Positionen.');
            const keys = new Set(x.posKeys || []);
            for (;;) {
              const p = await sheet(`${x.name}: Positionen`, [{ label: 'Fertig', icon: icon('check'), value: '__ok' }, ...P.map((p) => ({ label: p.text, sub: `${keys.has(p.key) ? 'verknüpft' : 'nicht verknüpft'} · ${[p.raum, p.gewerk, eurK(p.gp)].filter(Boolean).join(' · ')}`, such: p.text, icon: icon(keys.has(p.key) ? 'check' : 'plus'), value: p.key }))]);
              if (!p || p === '__ok') break;
              keys.has(p) ? keys.delete(p) : keys.add(p);
            }
            x.posKeys = [...keys];
          }
          await sichern();
        };
      });
    };
    render();
  }

  /** Wer gerade abhakt: Team-Person passend zur Anmeldung im Cloud-Abgleich, sonst leer */
  function wer() {
    try {
      const mail = (JSON.parse(localStorage.getItem('dom:syncCfg') || 'null')?.email || '').toLowerCase();
      const p = mail && (window.Kalender?.team() || []).find((x) => (x.email || '').toLowerCase() === mail);
      return p ? p.name.split(/\s+/)[0] : '';
    } catch { return ''; }
  }

  /** Einstellungen → Baufortschritt: Vorlagen bearbeiten (ein Schritt pro Zeile) */
  function einstellungen() {
    const S = state.settings;
    main().innerHTML = `<p class="hint" style="margin-top:0">Diese Schritte übernimmst du im Projekt mit einem Tipp und kannst sie dort je Auftrag anpassen. Von oben nach unten in der Reihenfolge, in der gearbeitet wird. Mit dem Pfeil schiebst du einen Schritt nach oben.</p>
      ${Object.keys(VORLAGEN).map((a) => `<div class="card kform"><label style="margin-top:0">${esc(NAMEN[a])}</label>
        ${listenFeld(a, vorlage(a), 'Neuer Arbeitsschritt')}
        <button class="link-danger" data-bvr="${a}" style="margin-top:6px">Auf Standard zurücksetzen</button></div>`).join('')}`;
    $$('[data-lf]').forEach((box) => listenBinden(box, vorlage(box.dataset.lf), async (l) => {
      S.bauVorlagen ??= {}; S.bauVorlagen[box.dataset.lf] = l; await saveSettings(); toast('Gespeichert');
      const y = window.scrollY; einstellungen(); window.scrollTo(0, y);
    }));
    $$('[data-bvr]').forEach((b) => (b.onclick = async () => { if (S.bauVorlagen) delete S.bauVorlagen[b.dataset.bvr]; await saveSettings(); einstellungen(); }));
  }

  return { abschnitt, kurz, balken, einstellungen, VORLAGEN, positionen, wert, wertVon, wertHtml, ausPositionen };
})();
