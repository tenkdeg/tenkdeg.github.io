'use strict';
// Meny, planlegging, idéer med 👍/👎, merkevare, kanaler, beslutninger og kostnader.
// Alt innhold hentes fra Supabase etter innlogging (studio_content, studio_plan,
// studio_idea_feedback, studio_ideer, studio_manus, studio_costs, cost_logs), slik at ingenting
// ligger åpent på GitHub Pages. Nye idéer og manusutkast skrives av den daglige Claude-oppgaven kl. 07.
window.studioContent = (() => {
  const $ = (id) => document.getElementById(id);
  const tag = (name, text, cls) => {
    const n = document.createElement(name);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  const knapp = (text, onclick, cls = 'secondary') => {
    const b = tag('button', text, cls);
    b.type = 'button';
    b.onclick = onclick;
    return b;
  };
  const tabell = (rader, hode) => {
    const t = tag('table');
    if (hode) {
      const tr = tag('tr');
      hode.forEach((h) => tr.append(tag('th', h)));
      t.append(tr);
    }
    for (const r of rader) {
      const tr = tag('tr');
      r.forEach((c) => tr.append(tag('td', c)));
      t.append(tr);
    }
    return t;
  };
  const tema = {
    valg: 'Historie',
    'hva-om': 'Vitenskap',
    overlevd: 'Historie',
    mysterium: 'Mysterier',
    dagen: 'Historie',
    'visste-du': 'Fakta',
  };
  const ukedager = ['sondag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lordag'];
  const kort = ['søn', 'man', 'tir', 'ons', 'tor', 'fre', 'lør'];
  const VIS_PER_SERIE = 3;

  let req = null,
    data = null,
    ideer = [],
    stemmer = {},
    plan = {},
    manus = {},
    videoer = {},
    publisert = {},
    apen = null;
  const nokkel = (i) => i.serie + ':' + (i.nr ?? i.id);
  // Titler vises uten serienavn foran og uten STORE BOKSTAVER (serienavnet står bare i spillelisten).
  const serieNavn = ['Hva hadde du valgt?', 'Hva om?', 'Kunne du overlevd?', 'Mysteriet ingen har løst', 'Dagen alt forandret seg', 'Visste du dette?'];
  function renTittel(t) {
    let x = String(t || '').trim();
    const navn = [...serieNavn, ...(data?.serier || []).map((s) => s.navn)];
    for (const n of navn)
      if (x.toLowerCase().startsWith(n.toLowerCase() + ':')) {
        x = x.slice(n.length + 1).trim();
        break;
      }
    if (/[A-ZÆØÅ]{3}/.test(x) && x === x.toUpperCase())
      x = x.toLowerCase().replace(/(^|[.?!]\s+)(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
    return x;
  }
  const serie = (id) => data.serier.find((s) => s.id === id);
  const ideFor = (key) => ideer.find((i) => nokkel(i) === key);

  // ---------- Meny ----------
  function visSide(navn) {
    if (!document.querySelector('.view[data-view="' + navn + '"]')) navn = 'hjem';
    for (const v of document.querySelectorAll('.view')) v.hidden = v.dataset.view !== navn;
    for (const a of document.querySelectorAll('#menu a'))
      if (a.dataset.view === navn) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    window.scrollTo(0, 0);
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-view]');
    if (!a) return;
    e.preventDefault();
    history.replaceState(null, '', '#' + a.dataset.view);
    visSide(a.dataset.view);
  });
  visSide(location.hash.slice(1) || 'hjem');

  // ---------- Plan ----------
  const isoDag = (d) => d.toISOString().slice(0, 10);
  function ukenummer(d) {
    const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
    return Math.ceil(((t - new Date(Date.UTC(t.getUTCFullYear(), 0, 1))) / 864e5 + 1) / 7);
  }
  // Hvilken serie hører til denne dagen ifølge ukeplanen (helg veksler annenhver uke).
  function dagensSerie(d) {
    let v = data.ukeplan[ukedager[d.getDay()]];
    if (Array.isArray(v)) v = v[ukenummer(d) % 2];
    const [id, del] = v.split(':');
    return {
      id,
      utfall: del === 'utfall-flest-stemmer' ? 1 : del === 'utfall-andre' ? 2 : 0,
    };
  }
  function dager(antall) {
    const ut = [],
      d = new Date();
    d.setHours(12, 0, 0, 0);
    for (let i = 0; i < antall; i++, d.setDate(d.getDate() + 1)) ut.push(new Date(d));
    return ut;
  }
  async function lagrePlan(dag, seriesId, key) {
    const ide = key ? ideFor(key) : null;
    const rad = {
      day: dag,
      series: seriesId,
      idea_key: key || null,
      title: ide ? renTittel(ide.hook) : null,
      updated_at: new Date().toISOString(),
    };
    await req('/rest/v1/studio_plan?on_conflict=day', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(rad),
    });
    plan[dag] = rad;
    tegnPlan();
  }
  // Idéen har en video som er planlagt eller publisert: den hører hjemme under «Videoer».
  const ferdig = (key) => {
    const vid = manus[key]?.video_id;
    return !!(vid && publisert[vid]);
  };
  function manusStatus(key) {
    const m = manus[key];
    if (!m) return tag('small', 'Manus: skrives ved neste påfyll kl. 07', 'status-vent');
    if (m.status === 'godkjent') return tag('small', m.video_id ? 'Video påbegynt ✓' : 'Manus godkjent ✓', 'status-ok');
    return tag('small', 'Manus klart: les og godkjenn', 'status-vent');
  }
  function lesManus(key) {
    apen = key;
    tegnIdeer();
    visSide('planlegg');
    history.replaceState(null, '', '#planlegg');
    document.getElementById('manus-' + CSS.escape(key))?.scrollIntoView({ block: 'center' });
  }
  // ---------- Publisering og utfall (automatisk) ----------
  const klokke = (t) =>
    new Date(t).toLocaleTimeString('nb-NO', {
      hour: '2-digit',
      minute: '2-digit',
    });
  const dato = (t) => {
    const d = new Date(t);
    return kort[d.getDay()] + ' ' + d.getDate() + '.' + (d.getMonth() + 1) + '.';
  };
  function pubStatus(videoId) {
    const p = publisert[videoId];
    if (!p) return null;
    if (p.publish_at && new Date(p.publish_at) <= new Date() && p.status !== 'failed')
      return tag('small', 'Publisert ✓ ' + dato(p.publish_at) + ' kl. ' + klokke(p.publish_at), 'status-ok');
    if (p.status === 'done' || p.status === 'queued' || p.status === 'running')
      return tag('small', 'Planlagt ' + (p.publish_at ? dato(p.publish_at) + ' kl. ' + klokke(p.publish_at) : 'nå'), 'status-vent');
    return null;
  }
  // Serien som har utfall i ukeplanen (A/B-historiene).
  const valgSerie = () => {
    for (const v of Object.values(data.ukeplan).flat()) if (String(v).includes(':utfall')) return v.split(':')[0];
    return 'valg';
  };
  // Utfallene legges automatisk 2 og 4 dager etter at valget publiseres (eller er planlagt).
  function utfallsdager() {
    const ut = {},
      vs = valgSerie(),
      leggTil = (start, valg) => {
        [2, 4].forEach((n, i) => {
          const d = new Date(start);
          d.setHours(12, 0, 0, 0);
          d.setDate(d.getDate() + n);
          ut[isoDag(d)] = { nr: i + 1, valg, start };
        });
      };
    const brukt = new Set();
    for (const v of Object.values(videoer)) {
      if (v.utfall_av) continue;
      const p = publisert[v.id];
      if (p?.publish_at && Object.values(videoer).some((x) => x.utfall_av === v.id)) {
        leggTil(p.publish_at, v);
        brukt.add(v.id);
      }
    }
    for (const [dag, r] of Object.entries(plan)) {
      if (r.series !== vs || !r.idea_key) continue;
      const vid = manus[r.idea_key]?.video_id;
      if (vid && brukt.has(vid)) continue;
      if (vid && publisert[vid]?.publish_at) leggTil(publisert[vid].publish_at, videoer[vid] || { id: vid });
      else
        leggTil(dag + 'T12:00:00', {
          id: vid,
          title: ideFor(r.idea_key)?.hook,
        });
    }
    return ut;
  }
  const navnPa = (v) => renTittel(v?.publish_title || v?.title || 'valget');
  function utfallKort(a, u) {
    const kand = Object.values(videoer)
      .filter((x) => u.valg?.id && x.utfall_av === u.valg.id)
      .sort((x, y) => (x.utfall_side || '').localeCompare(y.utfall_side || ''));
    const frist = new Date(new Date(u.start).getTime() + 48 * 36e5);
    a.append(tag('p', (u.nr === 1 ? 'Første utfall av «' : 'Andre utfall av «') + navnPa(u.valg) + '».'));
    // Utfall 1 = det som publiseres først, utfall 2 = det andre. Hver dag viser bare sitt eget.
    const bestilt = kand.filter((x) => publisert[x.id]).sort((x, y) => new Date(publisert[x.id].publish_at || 0) - new Date(publisert[y.id].publish_at || 0));
    const egen = u.nr === 1 ? bestilt[0] : bestilt[1] || (bestilt.length === 1 ? kand.find((x) => x !== bestilt[0]) : null);
    if (egen && publisert[egen.id]) {
      const rad = tag('div', null, 'stem');
      rad.append(knapp('Åpne video', () => window.studioOpenWork?.({ id: egen.id, title: egen.title }), ''));
      a.append(tag('p', 'Utfall ' + (egen.utfall_side || '') + ': ' + navnPa(egen)), pubStatus(egen.id), rad);
      return a;
    }
    if (egen) {
      a.append(tag('p', 'Utfall ' + (egen.utfall_side || '') + ': ' + navnPa(egen)), tag('small', 'Ikke planlagt ennå.', 'status-vent'));
      const rad = tag('div', null, 'stem');
      rad.append(knapp('Åpne utfall ' + (egen.utfall_side || ''), () => window.studioOpenWork?.({ id: egen.id, title: egen.title }), ''));
      a.append(rad);
      return a;
    }
    if (u.nr === 1)
      a.append(
        tag('small', frist > new Date() ? 'Stemmene telles ' + dato(frist) + ' kl. ' + klokke(frist) + '.' : 'Stemmene er klare. Se analysen.', 'status-vent'),
      );
    else a.append(tag('small', 'Det utfallet som ikke ble publisert først.', 'status-vent'));
    if (kand.length) {
      const rad = tag('div', null, 'stem');
      for (const x of kand) rad.append(knapp('Åpne utfall ' + (x.utfall_side || ''), () => window.studioOpenWork?.({ id: x.id, title: x.title }), ''));
      a.append(rad);
    } else a.append(tag('small', 'Utfallsvideoene er ikke laget ennå.', 'status-vent'));
    return a;
  }

  function dagKort(d, full, utfallMap) {
    const dag = isoDag(d);
    let { id, utfall } = dagensSerie(d);
    // En valgt idé fra en annen serie overstyrer ukeplanen for akkurat denne dagen.
    const p = plan[dag];
    if (p?.idea_key && p.series && p.series !== id) [id, utfall] = [p.series, 0];
    const u = utfallMap[dag];
    if (u) [id, utfall] = [valgSerie(), 0];
    // Utfallsdag i ukeplanen uten et valg foran seg: ledig dag.
    const ledig = !u && utfall && !p?.idea_key;
    if (utfall) utfall = 0;
    const s = serie(id);
    const a = tag('article', null, 'plandag');
    a.append(tag('small', kort[d.getDay()] + ' ' + d.getDate() + '.' + (d.getMonth() + 1) + '.'), tag('strong', ledig ? 'Ledig dag' : s ? s.navn : id));
    if (u) return utfallKort(a, u);
    const valgt = plan[dag]?.idea_key ? ideFor(plan[dag].idea_key) : null;
    if (valgt) {
      const key = nokkel(valgt),
        m = manus[key],
        rad = tag('div', null, 'stem');
      a.append(tag('p', renTittel(valgt.hook)), (m?.video_id && pubStatus(m.video_id)) || manusStatus(key));
      if (s && m?.status === 'godkjent')
        rad.append(knapp(m.video_id ? 'Åpne video' : 'Bestill video', () => lagVideo(s, valgt).catch(() => alert('Kunne ikke lage videoen. Prøv igjen.')), ''));
      else if (m) rad.append(knapp('Les manus', () => lesManus(key), ''));
      if (!(m?.video_id && publisert[m.video_id]))
        rad.append(
          knapp('Fjern', () => {
            if (confirm('Fjerne «' + renTittel(valgt.hook) + '» fra ' + dag + '? Idéen blir liggende under «Likte idéer».'))
              lagrePlan(dag, id, null).catch(() => alert('Kunne ikke fjerne.'));
          }),
        );
      a.append(rad);
    } else if (pubDag[dag]) {
      // En video er planlagt eller publisert denne dagen uten at den står i planen: vis den likevel.
      const v = pubDag[dag],
        rad = tag('div', null, 'stem');
      a.querySelector('strong').textContent = serieFor(v) || a.querySelector('strong').textContent;
      rad.append(knapp('Åpne video', () => window.studioOpenWork?.({ id: v.id, title: v.title }), ''));
      a.append(tag('p', navnPa(v)), pubStatus(v.id), rad);
      return a;
    } else a.append(tag('p', 'Ingen idé valgt ennå.', 'tom'));
    if (!full && !valgt) {
      const b = knapp('Velg idé', () => {
        visSide('planlegg');
        history.replaceState(null, '', '#planlegg');
      });
      a.append(b);
    }
    if (full && !(valgt && ferdig(nokkel(valgt)))) {
      // Likte idéer fra dagens serie først, deretter likte idéer fra andre serier.
      // Bare idéer som ikke er planlagt en annen dag og ikke allerede er laget og planlagt/publisert.
      const opptatt = new Set(Object.values(plan).filter((r) => r.day !== dag && r.idea_key).map((r) => r.idea_key));
      const likte = ideer
        .filter((i) => stemmer[nokkel(i)] === 'like' && !opptatt.has(nokkel(i)) && !ferdig(nokkel(i)))
        .sort((x, y) => (y.serie === id) - (x.serie === id));
      const velg = tag('select');
      velg.setAttribute('aria-label', 'Velg idé for ' + dag);
      velg.append(new Option(likte.length ? (valgt ? 'Bytt til en annen likt idé …' : 'Velg en likt idé …') : 'Lik en idé først', ''));
      for (const i of likte)
        velg.append(
          new Option((i.serie === id ? '' : '(' + (serie(i.serie)?.navn || i.serie) + ') ') + renTittel(i.hook), nokkel(i), false, valgt && nokkel(i) === nokkel(valgt)),
        );
      velg.disabled = !likte.length;
      velg.onchange = () => velg.value && lagrePlan(dag, ideFor(velg.value)?.serie || id, velg.value).catch(() => alert('Kunne ikke lagre planen.'));
      a.append(velg);
    }
    return a;
  }
  // Videoer som er planlagt/publisert per dag (ikke A/B-utfall, de har egne dager).
  let pubDag = {};
  const serieFor = (v) => data.serier.find((s) => s.navn === v?.publish_playlist)?.navn || null;
  function tegnPlan() {
    pubDag = {};
    const iPlan = new Set(Object.values(plan).map((r) => r.idea_key && manus[r.idea_key]?.video_id).filter(Boolean));
    for (const [vid, p] of Object.entries(publisert)) {
      const v = videoer[vid];
      if (!v || v.utfall_av || !p.publish_at || iPlan.has(vid)) continue;
      pubDag[isoDag(new Date(new Date(p.publish_at).setHours(12, 0, 0, 0)))] = v;
    }
    const uke = tag('section', null, 'plan');
    const um = utfallsdager();
    uke.append(...dager(7).map((d) => dagKort(d, false, um)));
    $('planWeek').replaceChildren(uke);
    const to = tag('section', null, 'plan');
    to.append(...dager(14).map((d) => dagKort(d, true, um)));
    $('planDays').replaceChildren(to);
  }

  // ---------- Manus ----------
  const ord = (t) => (t.trim() ? t.trim().split(/\s+/).length : 0);
  const sekunder = (t) => Math.ceil((ord(t) / 135) * 60);
  async function lagreManus(key, narration, status) {
    const r = await req('/rest/v1/studio_manus?idea_key=eq.' + encodeURIComponent(key), {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        narration,
        status,
        updated_at: new Date().toISOString(),
      }),
    });
    const rows = await r.json();
    if (rows.length !== 1) throw Error();
    manus[key] = rows[0];
  }
  function manusBoks(key) {
    const m = manus[key],
      boks = tag('div', null, 'manus');
    boks.id = 'manus-' + key;
    if (!m) {
      boks.append(tag('p', 'Manuset til denne idéen er ikke skrevet ennå. Det kommer ved neste påfyll kl. 07, eller si fra i chatten.', 'tom'));
      return boks;
    }
    const felt = tag('textarea');
    felt.value = m.narration;
    felt.maxLength = 1600;
    felt.setAttribute('aria-label', 'Manus');
    const info = tag('small');
    const oppdater = () => (info.textContent = ord(felt.value) + ' ord · ca. ' + sekunder(felt.value) + ' sek (mål 95–120 sek)');
    felt.oninput = oppdater;
    oppdater();
    boks.append(felt, info);
    if (m.sources?.length) {
      const ul = tag('ul');
      for (const k of m.sources) {
        const li = tag('li'),
          lenke = tag('a', k.notes || k.url);
        lenke.href = k.url;
        lenke.target = '_blank';
        lenke.rel = 'noopener noreferrer';
        li.append(lenke);
        ul.append(li);
      }
      boks.append(tag('p', 'Kilder:'), ul);
    }
    const melding = tag('small'),
      rad = tag('div', null, 'stem');
    const lagre = (status) => async () => {
      const t = felt.value.trim();
      if (!t || sekunder(t) > 180) return (melding.textContent = 'Manuset må ha tekst og være under 180 sekunder.');
      try {
        await lagreManus(key, t, status);
        melding.textContent = status === 'godkjent' ? 'Godkjent.' : 'Lagret.';
        tegnIdeer();
        tegnPlan();
      } catch {
        melding.textContent = 'Kunne ikke lagre. Prøv igjen.';
      }
    };
    if (m.video_id) boks.append(tag('p', 'Videoen er påbegynt. Endringer i manus gjør du nå i arbeidsrommet på forsiden.'));
    else if (m.status === 'godkjent') rad.append(knapp('Angre godkjenning', lagre('utkast')));
    else if (stemmer[key] !== 'like')
      rad.append(
        knapp(
          '👍 Lik og godkjenn manus',
          async () => {
            await lagre('godkjent')();
            if (manus[key]?.status === 'godkjent') await stem(key, 'like').catch(() => (melding.textContent = 'Kunne ikke lagre 👍.'));
          },
          '',
        ),
        knapp('Lagre endringer', lagre('utkast')),
      );
    else rad.append(knapp('Godkjenn manus', lagre('godkjent'), ''), knapp('Lagre endringer', lagre('utkast')));
    boks.append(rad, melding);
    return boks;
  }
  // Godkjent manus → ny videoidé + manus + kilder i Supabase, og arbeidsrommet åpnes.
  async function lagVideo(s, ide) {
    const key = nokkel(ide),
      m = manus[key];
    if (!m || m.status !== 'godkjent') return lesManus(key);
    const tittel = renTittel(ide.hook);
    let id = m.video_id;
    if (!id) {
      const [rad] = await req('/rest/v1/video_ideas', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          title: tittel,
          topic: tema[s.id] || 'Fakta',
          hook: ide.hook,
          ending: (s.slutt.match(/«[^»]+»/) || [s.slutt])[0],
          publish_title: m.publish_title || null,
          publish_body: m.publish_body || null,
          publish_playlist: s.navn,
          publish_alternativer: m.publish_alternativer || null,
        }),
      }).then((r) => r.json());
      id = rad.id;
      await req('/rest/v1/scripts', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          video_id: id,
          version: 1,
          narration: m.narration,
          duration_seconds: sekunder(m.narration),
        }),
      });
      if (m.sources?.length)
        await req('/rest/v1/sources', {
          method: 'POST',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify(
            m.sources.map((k) => ({
              video_id: id,
              url: k.url,
              notes: k.notes || '',
            })),
          ),
        });
      await req('/rest/v1/studio_manus?idea_key=eq.' + encodeURIComponent(key), {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ video_id: id }),
      });
      manus[key] = { ...m, video_id: id };
    }
    visSide('hjem');
    history.replaceState(null, '', '#hjem');
    await window.studioOpenWork?.({ id, title: tittel });
  }

  // ---------- Idéer med 👍/👎 ----------
  async function stem(key, vote) {
    await req('/rest/v1/studio_idea_feedback?on_conflict=idea_key', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        idea_key: key,
        vote,
        updated_at: new Date().toISOString(),
      }),
    });
    stemmer[key] = vote;
    tegnIdeer();
    tegnPlan();
  }
  async function angre(key) {
    await req('/rest/v1/studio_idea_feedback?idea_key=eq.' + encodeURIComponent(key), { method: 'DELETE' });
    delete stemmer[key];
    tegnIdeer();
    tegnPlan();
  }
  function ideKort(s, ide, likt) {
    const a = tag('article', null, 'ide');
    const key = nokkel(ide);
    // Tittelen er klikkbar: viser manuset før du bestemmer deg.
    const h = tag('h4'),
      tittel = knapp(renTittel(ide.hook), () => ((apen = apen === key ? null : key), tegnIdeer()), 'tittel');
    tittel.setAttribute('aria-expanded', String(apen === key));
    h.append(tittel);
    a.append(h);
    if (likt) a.append(tag('small', s.navn));
    if (ide.a) a.append(tag('p', 'A: ' + ide.a + ' · B: ' + ide.b));
    if (ide.variant) a.append(tag('p', 'Variant: ' + ide.variant));
    if (ide.fakta) a.append(tag('p', ide.fakta));
    if (ide.inspirasjon) a.append(tag('small', 'Inspirert av: ' + ide.inspirasjon));
    const rad = tag('div', null, 'stem');
    const feil = () => alert('Kunne ikke lagre. Prøv igjen.');
    if (likt) {
      a.append(manusStatus(key));
      const m = manus[key];
      if (m?.status === 'godkjent')
        rad.append(knapp(m.video_id ? 'Åpne video' : 'Bestill video', () => lagVideo(s, ide).catch(() => alert('Kunne ikke lage videoen. Prøv igjen.')), ''));
      if (m) rad.append(knapp(apen === key ? 'Skjul manus' : 'Les manus', () => ((apen = apen === key ? null : key), tegnIdeer())));
      if (!m?.video_id) rad.append(knapp('Angre 👍', () => angre(key).catch(feil)));
      a.append(rad);
      if (apen === key) a.append(manusBoks(key));
      return a;
    } else {
      const ja = knapp('👍 Likte', () => stem(key, 'like').catch(feil), '');
      const nei = knapp('👎 Likte ikke', () => stem(key, 'dislike').catch(feil));
      ja.setAttribute('aria-label', 'Likte: ' + renTittel(ide.hook));
      nei.setAttribute('aria-label', 'Likte ikke: ' + renTittel(ide.hook));
      rad.append(ja, nei);
    }
    a.append(rad);
    if (apen === key) a.append(manusBoks(key));
    return a;
  }
  function tegnIdeer() {
    const likte = ideer.filter((i) => stemmer[nokkel(i)] === 'like' && !ferdig(nokkel(i)));
    $('likedIdeas').replaceChildren(
      ...(likte.length ? likte.map((i) => ideKort(serie(i.serie), i, true)) : [tag('p', 'Ingen ennå. Trykk 👍 på idéer under.')]),
    );
    const liste = [];
    for (const s of data.serier) {
      const alle = ideer.filter((x) => x.serie === s.id).sort((x, y) => (y.created_at || '').localeCompare(x.created_at || ''));
      const urort = alle.filter((x) => !stemmer[nokkel(x)]);
      const d = tag('details');
      if (!liste.length) d.open = true;
      const andel = Math.round((data.fordeling[s.id] || 0) * 100);
      d.append(tag('summary', `${s.navn} · ${urort.length} nye idéer · ${andel} % av videoene`));
      for (const ide of urort.slice(0, VIS_PER_SERIE)) d.append(ideKort(s, ide, false));
      if (!urort.length) d.append(tag('p', 'Ingen flere idéer i denne serien. Nye kommer ved neste påfyll kl. 07.'));
      liste.push(d);
    }
    $('seriesList').replaceChildren(...liste);
  }
  function tegnMaler() {
    const dagNavn = {
      mandag: 'Man',
      tirsdag: 'Tir',
      onsdag: 'Ons',
      torsdag: 'Tor',
      fredag: 'Fre',
      lordag: 'Lør',
      sondag: 'Søn',
    };
    const navnFor = (v) => {
      const [h, del] = v.split(':');
      const s = serie(h);
      if (!s) return v;
      return del === 'utfall-flest-stemmer' ? s.navn + ' – utfall 1' : del === 'utfall-andre' ? s.navn + ' – utfall 2' : s.navn;
    };
    // De neste 7 dagene i rekkefølge fra i dag, med dato og serien som gjelder akkurat den datoen.
    const uke = tag('section');
    for (const d of dager(7)) {
      const dag = ukedager[d.getDay()],
        v = data.ukeplan[dag];
      const a = tag('article');
      const gjelder = Array.isArray(v) ? v[ukenummer(d) % 2] : v;
      a.append(tag('strong', dagNavn[dag] + ' ' + d.getDate() + '.' + (d.getMonth() + 1) + '.'), tag('small', navnFor(gjelder)));
      if (Array.isArray(v)) a.append(tag('small', ' (uka etter: ' + navnFor(v[(ukenummer(d) + 1) % 2]) + ')'));
      uke.append(a);
    }
    $('seriesWeek').replaceChildren(tag('h3', 'Ukeplan'), uke, tag('p', data.ukeplan.merknad));
    $('seriesTemplates').replaceChildren(
      ...data.serier.map((s) => {
        const d = tag('details');
        d.append(
          tag('summary', s.navn),
          tag('p', 'Hook: ' + s.hook),
          tag('p', 'Slutt: ' + s.slutt),
          tag('p', 'Grafikk: ' + s.grafikk.join(', ')),
          tag('p', 'Merking: ' + s.merking),
        );
        return d;
      }),
    );
  }

  // ---------- Merkevare, videoer, kanaler, beslutninger ----------
  function studio(d) {
    const regler = tag('ul');
    d.regler.forEach((r) => regler.append(tag('li', r)));
    const figur = tag('div', null, 'figur');
    for (const src of d.figur.bilder) {
      const img = tag('img');
      img.src = src.replace(/^\//, '');
      img.alt = 'Tenk Deg-figuren';
      img.loading = 'lazy';
      figur.append(img);
    }
    $('studioBrand').replaceChildren(tag('h3', 'Faste regler'), regler, tabell(d.profil), tag('h3', 'Figuren'), tag('p', d.figur.tekst), figur);
    $('studioChannels').replaceChildren(tabell(d.kanaler, ['Kanal/system', 'Status']));
    $('studioDecisions').replaceChildren(tabell(d.beslutninger, ['Dato', 'Beslutning', 'Av']));
  }

  // ---------- Kostnader ----------
  async function kostnader(request = req) {
    req = request;
    const start = new Date();
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
    const [faste, logg, innst] = await Promise.all([
      req('/rest/v1/studio_costs?select=id,name,nok_per_month&order=created_at').then((r) => r.json()),
      req('/rest/v1/cost_logs?select=amount_nok,credits,created_at&created_at=gte.' + encodeURIComponent(start.toISOString()) + '&limit=5000').then((r) => r.json()),
      req('/rest/v1/settings?select=*').then((r) => r.json()),
    ]);
    const fast = faste.reduce((s, x) => s + Number(x.nok_per_month), 0);
    const variabel = logg.reduce((s, x) => s + Number(x.amount_nok || 0), 0);
    const kreditter = logg.reduce((s, x) => s + Number(x.credits || 0), 0);
    const kr = (n) => Math.round(n).toLocaleString('nb-NO') + ' kr';
    $('budget').textContent = kr(fast + variabel) + ' / ' + (innst[0]?.monthly_target_nok ?? '—') + ' kr';
    // Tallet fra ElevenLabs selv (hentes hver gang Claude lager tale og hver morgen), pluss det
    // Claude har logget etter at tallet ble hentet, så tallet aldri henger etter.
    const el = innst[0];
    if (el?.elevenlabs_used != null) {
      const etter = logg
        .filter((x) => el.elevenlabs_checked_at && new Date(x.created_at) > new Date(el.elevenlabs_checked_at))
        .reduce((s, x) => s + Number(x.credits || 0), 0);
      $('creditsUsed').textContent = (el.elevenlabs_used + etter).toLocaleString('nb-NO') + ' / ' + (el.elevenlabs_limit ?? 40000).toLocaleString('nb-NO');
      $('creditsUsed').title =
        'Hentet fra ElevenLabs ' +
        new Date(el.elevenlabs_checked_at).toLocaleString('nb-NO', {
          dateStyle: 'short',
          timeStyle: 'short',
        }) +
        (el.elevenlabs_reset_at ? '. Nullstilles ' + new Date(el.elevenlabs_reset_at).toLocaleDateString('nb-NO') + '.' : '');
    } else $('creditsUsed').textContent = kreditter.toLocaleString('nb-NO') + ' / 40 000';
    $('costList').replaceChildren(
      faste.length
        ? tabell(
            faste.map((x) => [x.name, kr(Number(x.nok_per_month))]),
            ['Abonnement', 'Per måned'],
          )
        : tag('p', 'Ingen faste abonnementer registrert ennå.'),
    );
    const rader = $('costList').querySelectorAll('tr');
    faste.forEach((x, i) => {
      const td = tag('td');
      td.append(
        knapp('Fjern', async () => {
          if (!confirm('Fjerne «' + x.name + '» fra listen?')) return;
          await req('/rest/v1/studio_costs?id=eq.' + x.id, {
            method: 'DELETE',
          });
          kostnader();
        }),
      );
      rader[i + 1]?.append(td);
    });
  }
  $('costForm').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await req('/rest/v1/studio_costs', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          name: $('costName').value.trim(),
          nok_per_month: Number($('costAmount').value),
        }),
      });
      $('costForm').reset();
      $('costMessage').textContent = 'Lagt til.';
      await kostnader();
    } catch {
      $('costMessage').textContent = 'Kunne ikke lagre.';
    }
  };

  // Status for hver video, regnet fra det som faktisk finnes i databasen:
  // bestillinger (Claude lager), ferdige videoer, planlagte og publiserte.
  let status = {};
  async function hentPublisering() {
    const [vi, sc, jb, pb, bs] = await Promise.all([
      req('/rest/v1/video_ideas?select=id,title,publish_title,publish_playlist,utfall_av,utfall_side,created_at').then((r) => r.json()),
      req('/rest/v1/scripts?select=id,video_id').then((r) => r.json()),
      req('/rest/v1/studio_jobs?select=id,script_id,created_at&status=eq.done').then((r) => r.json()),
      req('/rest/v1/studio_publish?select=job_id,status,publish_at,created_at&status=neq.failed&order=created_at.desc').then((r) => r.json()),
      req('/rest/v1/studio_bestilling?select=script_id,status,melding,created_at&order=created_at.desc').then((r) => r.json()),
    ]);
    videoer = Object.fromEntries(vi.map((v) => [v.id, v]));
    const skript = Object.fromEntries(sc.map((x) => [String(x.id), x.video_id]));
    const jobb = Object.fromEntries(jb.map((x) => [x.id, skript[String(x.script_id)]]));
    publisert = {};
    for (const p of pb) {
      const vid = jobb[p.job_id];
      if (vid && !publisert[vid]) publisert[vid] = p;
    }
    status = {};
    const naa = new Date();
    for (const j of jb) {
      const vid = jobb[j.id];
      if (!vid) continue;
      const p = publisert[vid];
      const st = !p ? 'gjennomgang' : p.publish_at && new Date(p.publish_at) <= naa ? 'publisert' : 'planlagt';
      if (!status[vid] || j.created_at > status[vid].tid) status[vid] = { st, tid: j.created_at };
    }
    // En aktiv bestilling vises foran en eldre ferdig video av samme idé.
    const sett = new Set();
    for (const b of bs) {
      const vid = skript[String(b.script_id)];
      if (!vid || sett.has(vid)) continue;
      sett.add(vid);
      if ((b.status === 'ko' || b.status === 'arbeider') && !(status[vid] && status[vid].tid > b.created_at))
        status[vid] = { st: 'lager', tid: b.created_at, melding: b.melding };
      else if (b.status === 'feilet' && !status[vid]) status[vid] = { st: 'feilet', tid: b.created_at, melding: b.melding };
    }
  }
  const statusTekst = {
    lager: ['Claude lager videoen nå', 'status-vent'],
    gjennomgang: ['Klar til gjennomgang', 'status-vent'],
    planlagt: ['Planlagt', 'status-vent'],
    publisert: ['Publisert ✓', 'status-ok'],
    feilet: ['Bestillingen feilet', 'status-vent'],
  };
  function tegnVideoer() {
    const rader = Object.entries(status)
      .map(([id, s]) => ({ v: videoer[id], s }))
      .filter((x) => x.v)
      .sort((a, b) => {
        const ta = publisert[a.v.id]?.publish_at || a.s.tid,
          tb = publisert[b.v.id]?.publish_at || b.s.tid;
        return String(tb).localeCompare(String(ta));
      });
    if (!rader.length) return $('studioVideos').replaceChildren(tag('p', 'Ingen videoer ennå. Bestill en fra planen.'));
    $('studioVideos').replaceChildren(
      ...rader.map(({ v, s }) => {
        const a = tag('article', null, 'videorad');
        const [tekst, cls] = statusTekst[s.st];
        a.append(tag('h3', renTittel(v.publish_title || v.title)));
        const p = publisert[v.id];
        a.append(p && s.st !== 'lager' ? pubStatus(v.id) : tag('small', tekst + (s.melding && s.st !== 'gjennomgang' ? ': ' + s.melding : ''), cls));
        if (v.utfall_av) a.append(tag('small', ' · Utfall ' + (v.utfall_side || '') + ' av «' + navnPa(videoer[v.utfall_av]) + '»'));
        if (s.st !== 'lager') {
          const rad = tag('div', null, 'stem');
          rad.append(knapp(s.st === 'gjennomgang' ? 'Se og godkjenn' : 'Åpne video', () => window.studioOpenWork?.({ id: v.id, title: v.title }), ''));
          a.append(rad);
        }
        return a;
      }),
    );
  }
  // Tallene på forsiden.
  async function oversikt(request) {
    req = request;
    await hentPublisering();
    const n = (st) => Object.values(status).filter((x) => x.st === st).length;
    if (data) {
      tegnVideoer();
      tegnPlan();
      tegnIdeer();
    }
    return { production: n('lager'), review: n('gjennomgang'), planned: n('planlagt'), published: n('publisert') };
  }

  // ---------- Last alt etter innlogging ----------
  async function vis(request) {
    req = request;
    try {
      const [innhold, fb, pl, nye, ms] = await Promise.all([
        req('/rest/v1/studio_content?select=key,data').then((r) => r.json()),
        req('/rest/v1/studio_idea_feedback?select=idea_key,vote').then((r) => r.json()),
        req('/rest/v1/studio_plan?select=*&day=gte.' + isoDag(new Date(Date.now() - 864e5))).then((r) => r.json()),
        req('/rest/v1/studio_ideer?select=*&order=created_at.desc&limit=500').then((r) => r.json()),
        req('/rest/v1/studio_manus?select=*').then((r) => r.json()),
      ]);
      const c = Object.fromEntries(innhold.map((r) => [r.key, r.data]));
      if (!c.serier || !c.idebank || !c.studio) throw Error();
      data = c.serier;
      ideer = [...c.idebank, ...nye];
      manus = Object.fromEntries(ms.map((r) => [r.idea_key, r]));
      stemmer = Object.fromEntries(fb.map((r) => [r.idea_key, r.vote]));
      plan = Object.fromEntries(pl.map((r) => [r.day, r]));
      studio(c.studio);
      tegnVideoer();
      tegnMaler();
      tegnIdeer();
      tegnPlan();
    } catch {
      $('seriesList').textContent = 'Kunne ikke laste seriene.';
      $('planWeek').textContent = 'Kunne ikke laste planen.';
      $('studioBrand').textContent = 'Kunne ikke laste merkevaredata.';
    }
  }
  return { vis, kostnader, visSide, oversikt, renTittel };
})();
