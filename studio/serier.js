'use strict';
// Meny, planlegging, idéer med 👍/👎, merkevare, kanaler, beslutninger og kostnader.
// Alt innhold hentes fra Supabase etter innlogging (studio_content, studio_plan,
// studio_idea_feedback, studio_ideer, studio_manus, studio_costs, cost_logs), slik at ingenting
// ligger åpent på GitHub Pages. Nye idéer og manusutkast skrives av den daglige Claude-oppgaven kl. 07.
window.studioContent = (() => {
  const Date = window.NorskDato; // alltid norsk tid, se norsktid.js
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
  const EIER = '037db6d5-2340-41a9-a92f-6a281665f6b4';

  let req = null,
    data = null,
    ideer = [],
    stemmer = {},
    plan = {},
    manus = {},
    videoer = {},
    publisert = {},
    apen = null;
  // «Hva hadde du valgt?» består av to videoer (Ali 22.12): spørsmålet og fasiten. Fasiten er samme
  // idé med eget manus og egen video, under nøkkelen «<idé>:fasit».
  const FASIT = ':fasit';
  const nokkel = (i) => i.serie + ':' + (i.nr ?? i.id) + (i.fasit ? FASIT : '');
  const erFasit = (key) => String(key).endsWith(FASIT);
  const hoved = (key) => String(key).replace(/:fasit$/, '');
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
  // Nyheter er bare en kategori i Studio (Ali 27.12). Idéen sier i «variant» hvilken serie og
  // spilleliste videoen hører til. De andre seriene er sin egen spilleliste.
  function hjemme(s, ide) {
    if (!s.bareStudio) return s;
    const egen = (navn) => data.serier.find((x) => !x.bareStudio && x.navn === navn);
    return egen(ide?.variant) || egen(s.standardSpilleliste);
  }
  // Samme navn overalt (Ali 20.12): tittelen fra publiseringen eller manusforslaget, ellers idéen.
  function navnIde(i) {
    const m = manus[nokkel(i)];
    const v = m?.video_id ? videoer[m.video_id] : null;
    return renTittel(v?.publish_title || m?.publish_title || (i.fasit ? 'Fasiten: ' : '') + renTittel(i.hook));
  }
  // Har idéen to deler? Den gamle historien med to utfallsvideoer (utfall_av) beholdes som den er.
  function toDelt(i) {
    if (serie(i.serie)?.deler !== 2) return false;
    const vid = manus[hoved(nokkel(i))]?.video_id;
    return !(vid && Object.values(videoer).some((v) => v.utfall_av === vid));
  }
  const fasitIde = (i) => ({ ...i, fasit: true });
  // Delene av en idé: [idé] eller [spørsmålet, fasiten].
  const deler = (i) => (toDelt(i) ? [{ ...i, fasit: false }, fasitIde(i)] : [i]);
  const delNavn = (i) => (i.fasit ? 'Del 2: Fasiten' : 'Del 1: Spørsmålet');
  // Hvilken del en video er, og videoen den hører sammen med.
  function parFor(vid) {
    const v = videoer[vid];
    if (!v) return null;
    if (v.fasit_av) return { del: 2, annen: v.fasit_av };
    const fasit = Object.values(videoer).find((x) => x.fasit_av === vid)?.id;
    if (fasit) return { del: 1, annen: fasit };
    const key = Object.keys(manus).find((k) => manus[k].video_id === vid);
    if (!key || !ideFor(key) || !toDelt(ideFor(key))) return null;
    return erFasit(key) ? { del: 2, annen: manus[hoved(key)]?.video_id || null } : { del: 1, annen: manus[key + FASIT]?.video_id || null };
  }
  const delFor = (vid) => parFor(vid)?.del || null;
  const tittelFor = (vid) => renTittel(videoer[vid]?.publish_title || videoer[vid]?.title || '');
  function undertittelFor(vid) {
    const v = videoer[vid];
    const deler = [];
    if (v?.publish_playlist) deler.push(v.publish_playlist);
    const par = parFor(vid);
    if (par) deler.push(par.del === 1 ? 'Del 1: Spørsmålet' : 'Del 2: Fasiten' + (par.annen ? ' på «' + navnPa(videoer[par.annen]) + '»' : ''));
    if (v?.utfall_av) deler.push('Utfall ' + (v.utfall_side || '') + ' av «' + navnPa(videoer[v.utfall_av]) + '»');
    const st = status[vid];
    const p = publisert[vid];
    if (p?.publish_at && new Date(p.publish_at) <= new Date()) deler.push('Publisert ' + dato(p.publish_at) + ' kl. ' + klokke(p.publish_at));
    else if (p) deler.push('Planlagt ' + (p.publish_at ? dato(p.publish_at) + ' kl. ' + klokke(p.publish_at) : ''));
    else if (st) deler.push(statusFor(vid));
    return deler.filter(Boolean).join(' · ');
  }
  function ideFor(key) {
    const i = ideer.find((x) => nokkel(x) === hoved(key));
    return i && erFasit(key) ? fasitIde(i) : i;
  }

  // ---------- Meny ----------
  let side = null; // siden som vises nå
  function visSide(navn, y = 0) {
    if (!document.querySelector('.view[data-view="' + navn + '"]')) navn = 'hjem';
    // Videosiden viser én åpnet video. Uten en åpnet video (f.eks. etter innlasting) vises listen.
    if (navn === 'video' && $('work')?.hidden) navn = 'videoer';
    for (const v of document.querySelectorAll('.view')) v.hidden = v.dataset.view !== navn;
    for (const a of document.querySelectorAll('#menu a'))
      if (a.dataset.view === (navn === 'video' ? 'videoer' : navn)) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    side = navn;
    visTilbake();
    window.scrollTo(0, y);
  }
  // Hver ny side får sin egen plass i historikken, så sveip fra venstre kant (og tilbakeknappen)
  // går til forrige side, på samme sted du var. `video` er id-en når videosiden åpnes.
  history.scrollRestoration = 'manual';
  function gaTil(navn, video = null) {
    const na = history.state || {};
    if (navn === side && (na.video || null) === video) return visSide(navn);
    history.replaceState({ ...na, y: window.scrollY }, '');
    history.pushState({ video, fra: side }, '', '#' + navn);
    visSide(navn);
  }
  // Lenken øverst på videosiden går dit du kom fra.
  function visTilbake() {
    const a = $('videoTilbake');
    if (!a) return;
    const fra = side === 'video' ? history.state?.fra : null;
    const navn = fra && document.querySelector('#menu a[data-view="' + fra + '"]')?.textContent.trim();
    a.textContent = '← ' + (fra === 'video' ? 'Forrige video' : fra && fra !== 'videoer' && navn ? 'Tilbake til ' + navn : 'Alle videoer');
    a.dataset.tilbake = fra ? '1' : '';
  }
  window.addEventListener('popstate', async (e) => {
    const { video = null, y = 0 } = e.state || {};
    const navn = location.hash.slice(1) || 'hjem';
    if (navn === 'video' && video && window.studioValgt?.() !== video) await window.studioOpenWork?.({ id: video, title: '' }, true);
    else visSide(navn, y);
  });
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-view]');
    if (!a) return;
    e.preventDefault();
    if (a.dataset.tilbake) history.back();
    else gaTil(a.dataset.view);
  });
  visSide(location.hash.slice(1) || 'hjem');
  history.replaceState({}, '', '#' + side);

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
    return { id, fasit: del === 'fasit' };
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
      title: ide ? navnIde(ide) : null,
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
  // En todelt idé er ferdig først når begge videoene er det.
  const ute = (key) => !!publisert[manus[key]?.video_id];
  const ferdig = (key) => {
    const i = ideFor(key);
    return i ? deler(i).every((d) => ute(nokkel(d))) : ute(key);
  };
  function manusStatus(key) {
    const m = manus[key];
    if (!m) return tag('small', 'Manus: skrives etter kl. ' + klokke(koStart(1)), 'status-vent');
    const lang = ' · ca. ' + sekunder(m.narration) + ' sek';
    if (m.video_id) {
      const st = status[m.video_id]?.st;
      if (iArbeid(m.video_id)) return tag('small', statusFor(m.video_id), 'status-vent');
      if (st === 'gjennomgang') return tag('small', 'Video klar til gjennomgang', 'status-vent');
      if (st === 'feilet') return tag('small', 'Bestillingen feilet. Åpne videoen og bestill på nytt.', 'status-vent');
      return tag('small', 'Manus godkjent, video ikke bestilt ennå' + lang, 'status-vent');
    }
    if (m.status === 'godkjent') return tag('small', 'Manus godkjent, video ikke bestilt ennå' + lang, 'status-vent');
    return tag('small', 'Manus klart: les og bestill' + lang, 'status-vent');
  }
  // Teksten på knappen som åpner videosiden: bare en ferdig video heter «video».
  const apneTekst = (vid, ferdigTekst = 'Åpne video') => (iArbeid(vid) ? 'Se bestillingen' : ferdigTekst);
  // Knappen har samme farge som statusen: gul = må gjøres noe med, turkis = planlagt, grønn = publisert.
  const videoFarge = (vid) => ({ planlagt: 'knapp-planlagt', publisert: 'knapp-publisert' })[status[vid]?.st] || '';
  function lesManus(key) {
    apen = hoved(key);
    tegnIdeer();
    gaTil('planlegg');
    document.getElementById('manus-' + CSS.escape(key))?.scrollIntoView({ block: 'center' });
  }
  // ---------- Publisering og fasit ----------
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
      return tag('small', 'Planlagt ' + (p.publish_at ? dato(p.publish_at) + ' kl. ' + klokke(p.publish_at) : 'nå'), 'status-planlagt');
    return null;
  }
  // Fasiten hører til dagen etter spørsmålet, på samme klokkeslett. Er den dagen passert, foreslås
  // første dag framover. Ingenting publiseres av seg selv: Ali godkjenner fasiten for seg.
  function fasitTid(start) {
    const d = new Date(start);
    do d.setDate(d.getDate() + 1);
    while (d < new Date());
    return d;
  }
  // Dagene som er satt av til en fasit som ikke er planlagt ennå: { dag: { ide, start, del1 } }.
  function fasitdager() {
    const ut = {};
    const leggTil = (key, start, vid) => {
      const ide = ideFor(key);
      if (!ide || !toDelt(ide) || ute(key + FASIT)) return;
      const d = fasitTid(start);
      ut[middag(d)] = { ide: fasitIde(ide), tid: d, del1: vid || null };
    };
    for (const [key, m] of Object.entries(manus)) {
      const p = !erFasit(key) && publisert[m.video_id];
      if (p?.publish_at) leggTil(key, p.publish_at, m.video_id);
    }
    for (const [dag, r] of Object.entries(plan))
      if (r.idea_key && !ute(r.idea_key) && dag >= isoDag(dager(1)[0])) leggTil(r.idea_key, dag + 'T18:00:00', manus[r.idea_key]?.video_id);
    return ut;
  }
  // Forslaget publiseringsskjemaet bruker for en todelt video.
  function parforslag(vid) {
    const par = parFor(vid);
    if (!par) return null;
    const p = publisert[par.annen];
    return {
      del: par.del,
      annen: par.annen,
      navn: par.annen ? navnPa(videoer[par.annen]) : null,
      klar: !!par.annen && status[par.annen]?.st === 'gjennomgang',
      annenTid: p?.publish_at || null,
      forslag: par.del === 2 && p?.publish_at ? fasitTid(p.publish_at) : null,
    };
  }
  const navnPa = (v) => renTittel(v?.publish_title || v?.title || 'videoen');
  function fasitKort(a, u) {
    const key = nokkel(u.ide),
      m = manus[key],
      s = serie(u.ide.serie),
      rad = tag('div', null, 'stem');
    a.append(
      tag('p', 'Fasiten på «' + navnIde({ ...u.ide, fasit: false }) + '»'),
      manusStatus(key),
      tag('p', 'Forslag: dagen etter spørsmålet, kl. ' + klokke(u.tid) + '. Du velger tidspunktet selv.', 'tom'),
    );
    if (m?.video_id) rad.append(knapp(apneTekst(m.video_id), () => lagVideo(s, u.ide).catch(() => alert('Kunne ikke åpne videoen.')), videoFarge(m.video_id)));
    else if (m) rad.append(knapp('Les manus', () => lesManus(key)), knapp('✓ Godkjenn og bestill', () => godkjennOgBestill(s, u.ide).catch(bestillFeil), ''));
    a.append(rad);
    return a;
  }

  // Raden i planen for en dag. Er idéens video lagt ut en annen dag, er dagen ledig igjen.
  function planRad(dag) {
    const r = plan[dag];
    const p = r?.idea_key && publisert[manus[r.idea_key]?.video_id];
    return p?.publish_at && middag(p.publish_at) !== dag ? null : r;
  }
  function dagKort(d, full, fasitMap) {
    const dag = isoDag(d);
    let { id, fasit } = dagensSerie(d);
    // En valgt idé fra en annen serie overstyrer ukeplanen for akkurat denne dagen.
    const p = planRad(dag);
    if (p?.idea_key && p.series && p.series !== id) id = p.series;
    // Dagen er satt av til fasiten, med mindre en annen video alt er planlagt der.
    const u = pubDag[dag] || (p?.idea_key && ute(p.idea_key)) ? null : fasitMap[dag];
    if (u) id = u.ide.serie;
    // Fasitdag i ukeplanen uten et spørsmål dagen før: ledig dag.
    const ledig = !u && fasit && !p?.idea_key;
    const s = serie(id);
    const a = tag('article', null, 'plandag');
    a.append(tag('small', kort[d.getDay()] + ' ' + d.getDate() + '.' + (d.getMonth() + 1) + '.'), tag('strong', ledig ? 'Ledig dag' : s ? s.navn : id));
    if (u) {
      fasitKort(a, u);
      const annen = p?.idea_key && ideFor(p.idea_key);
      if (annen) {
        const rad = tag('div', null, 'stem');
        rad.append(knapp('Fjern idéen', () => lagrePlan(dag, dagensSerie(d).id, null).catch(() => alert('Kunne ikke fjerne.'))));
        a.append(tag('small', 'Også valgt denne dagen: «' + navnIde(annen) + '». Flytt den til en annen dag.', 'status-vent'), rad);
      }
      return a;
    }
    // En video som er lagt på dagen vises foran en idé som ennå ikke er publisert eller planlagt.
    const valgt = p?.idea_key && !(pubDag[dag] && !publisert[manus[p.idea_key]?.video_id]) ? ideFor(p.idea_key) : null;
    if (valgt) {
      const key = nokkel(valgt),
        m = manus[key],
        rad = tag('div', null, 'stem');
      a.append(tag('p', navnIde(valgt)), (m?.video_id && pubStatus(m.video_id)) || manusStatus(key));
      if (s && m?.video_id) rad.append(knapp(apneTekst(m.video_id), () => lagVideo(s, valgt).catch(() => alert('Kunne ikke åpne videoen.')), videoFarge(m.video_id)));
      else if (s && m) {
        rad.append(knapp('Les manus', () => lesManus(key)));
        rad.append(knapp('✓ Godkjenn og bestill', () => godkjennOgBestill(s, valgt).catch(bestillFeil), ''));
        if (kanBestilleBegge(valgt)) rad.append(knapp('✓ Bestill begge delene', () => bestillBegge(s, valgt).catch(bestillFeil), ''));
      }
      if (!(m?.video_id && publisert[m.video_id]))
        rad.append(
          knapp('Fjern', () => {
            if (confirm('Fjerne «' + navnIde(valgt) + '» fra ' + dag + '? Idéen blir liggende under «Likte idéer».'))
              lagrePlan(dag, id, null).catch(() => alert('Kunne ikke fjerne.'));
          }),
        );
      a.append(rad, ...flereVideoer(dag, m?.video_id));
    } else if (pubDag[dag]) {
      // En video er planlagt eller publisert denne dagen uten at den står i planen: vis den likevel.
      const v = pubDag[dag],
        rad = tag('div', null, 'stem');
      a.querySelector('strong').textContent = serieFor(v) || a.querySelector('strong').textContent;
      rad.append(knapp('Åpne video', () => window.studioOpenWork?.({ id: v.id, title: v.title }), videoFarge(v.id)));
      a.append(tag('p', navnPa(v)), pubStatus(v.id), rad, ...flereVideoer(dag, v.id));
      return a;
    } else a.append(tag('p', 'Ingen idé valgt ennå.', 'tom'));
    if (!full && !valgt) {
      const b = knapp('Velg idé', () => {
        gaTil('planlegg');
      });
      a.append(b);
    }
    if (full && !(valgt && manus[nokkel(valgt)]?.video_id)) {
      // Alle idéer med ferdig manus kan velges rett på en dag (Ali 20.12: færre klikk).
      // Likte først, deretter dagens serie. Ikke idéer du har sagt nei til, som er planlagt en
      // annen dag eller som er publisert. En bestilt eller ferdig video uten dag kan også legges inn.
      const opptatt = new Set(Object.values(plan).filter((r) => r.day !== dag && r.idea_key).map((r) => r.idea_key));
      const kan = ideer
        .filter((i) => {
          const k = nokkel(i);
          return manus[k] && (!manus[k].video_id || iArbeid(manus[k].video_id) || status[manus[k].video_id]?.st === 'gjennomgang') && stemmer[k] !== 'dislike' && !opptatt.has(k) && serie(i.serie);
        })
        .sort((x, y) => (stemmer[nokkel(y)] === 'like') - (stemmer[nokkel(x)] === 'like') || (y.serie === id) - (x.serie === id));
      const velg = tag('select');
      velg.setAttribute('aria-label', 'Velg idé for ' + dag);
      velg.append(new Option(kan.length ? (valgt ? 'Bytt idé …' : 'Velg idé …') : 'Ingen idéer med manus ennå', ''));
      for (const i of kan)
        velg.append(
          new Option(
            (stemmer[nokkel(i)] === 'like' ? '👍 ' : '') + (i.serie === id ? '' : '(' + serie(i.serie).navn + ') ') + navnIde(i) + (toDelt(i) ? ' · 2 videoer, fasiten dagen etter' : ' · ca. ' + sekunder(manus[nokkel(i)].narration) + ' s'),
            nokkel(i),
            false,
            valgt && nokkel(i) === nokkel(valgt),
          ),
        );
      velg.disabled = !kan.length;
      velg.onchange = async () => {
        if (!velg.value) return;
        const key = velg.value;
        try {
          await lagrePlan(dag, ideFor(key)?.serie || id, key);
          if (stemmer[hoved(key)] !== 'like') await stem(hoved(key), 'like');
        } catch {
          alert('Kunne ikke lagre planen.');
        }
      };
      a.append(velg);
    }
    return a;
  }
  // Første video som er planlagt/publisert per dag uten at den står i planen.
  let pubDag = {};
  // Alle videoer som er planlagt/publisert per dag, tidligste først. Flere samme dag er lov.
  let alleDag = {};
  // De andre videoene samme dag, under den kortet alt viser.
  function flereVideoer(dag, vist) {
    return (alleDag[dag] || [])
      .filter((v) => v.id !== vist)
      .map((v) => {
        const boks = tag('div', null, 'dagvideo'),
          rad = tag('div', null, 'stem');
        rad.append(knapp('Åpne video', () => window.studioOpenWork?.({ id: v.id, title: v.title }), videoFarge(v.id)));
        boks.append(tag('p', navnPa(v)), pubStatus(v.id) || '', rad);
        return boks;
      });
  }
  const middag = (t) => isoDag(new Date(new Date(t).setHours(12, 0, 0, 0)));
  const serieFor = (v) => data.serier.find((s) => s.navn === v?.publish_playlist)?.navn || null;
  function tegnPlan() {
    pubDag = {};
    alleDag = {};
    const iPlan = new Set(Object.keys(plan).map((dag) => manus[planRad(dag)?.idea_key]?.video_id).filter(Boolean));
    const rekke = Object.entries(publisert).sort((a, b) => new Date(a[1].publish_at || 0) - new Date(b[1].publish_at || 0));
    for (const [vid, p] of rekke) {
      const v = videoer[vid];
      if (!v || !p.publish_at) continue;
      const dag = middag(p.publish_at);
      (alleDag[dag] ||= []).push(v);
      if (!iPlan.has(vid)) pubDag[dag] ||= v;
    }
    const um = fasitdager();
    const merk = (d, kort) => {
      const st = dagVideo(d, um);
      kort.classList.add('dag-' + st);
      return kort;
    };
    const uke = tag('section', null, 'plan');
    uke.append(...dager(7).map((d) => merk(d, dagKort(d, false, um))));
    $('planWeek').replaceChildren(uke);
    const to = tag('section', null, 'plan');
    to.append(...dager(14).map((d) => merk(d, dagKort(d, true, um))));
    $('planDays').replaceChildren(to);
    tegnVarsel(um);
  }
  // Har dagen en video? ok = planlagt/publisert, klar = venter på din gjennomgang,
  // bestilt = Claude lager den, mangler = ingen video ennå.
  function dagVideo(d, um) {
    const dag = isoDag(d);
    if (pubDag[dag]) return 'ok';
    const key = planRad(dag)?.idea_key;
    let vid = key && manus[key]?.video_id;
    if (vid && publisert[vid]) return 'ok';
    if (um[dag]) vid = manus[nokkel(um[dag].ide)]?.video_id;
    if (vid && status[vid]?.st === 'gjennomgang') return 'klar';
    if (vid && iArbeid(vid)) return 'bestilt';
    return 'mangler';
  }
  // Dagene til «Velg ledig dag» i publiseringsskjemaet: samme plan som i kalenderen.
  // ledig = ingen video er lagt på dagen. tekst sier hva kalenderen viser der.
  // egen = dagen er valgt for denne videoen, ide = en annen idé er valgt der (dagen kan fortsatt brukes).
  function dagsplan(antall, videoId) {
    if (!data) return [];
    const um = fasitdager();
    return dager(antall).map((d) => {
      const dag = isoDag(d),
        st = dagVideo(d, um),
        u = um[dag],
        key = planRad(dag)?.idea_key,
        vid = key && manus[key]?.video_id;
      let tekst = '',
        ledig = st !== 'ok';
      const flere = (alleDag[dag]?.length || 0) - 1;
      if (st === 'ok') tekst = navnPa(pubDag[dag] || videoer[vid]) + (flere > 0 ? ' og ' + flere + ' til' : '');
      else if (u) {
        // Dagen flytter seg med spørsmålet, så den er åpen for begge delene av samme idé.
        const eget = !!videoId && [u.del1, manus[nokkel(u.ide)]?.video_id].includes(videoId);
        tekst = !eget ? 'Satt av til en fasit' : videoId === u.del1 ? '' : 'Satt av til denne fasiten';
        ledig = eget;
      } else if (vid && vid === videoId) tekst = 'Planlagt for denne videoen';
      else if (key) tekst = 'Idé: ' + navnIde(ideFor(key) || { hook: 'valgt' });
      return { dag, navn: dato(d), ledig, tekst, egen: !!vid && vid === videoId, ide: !u && st !== 'ok' && !!key && !(vid && vid === videoId) };
    });
  }
  // Varsel på Hjem (Ali 20.12): dager uten video de neste 7 dagene, og fristen for å bestille.
  // En video tar 20–45 minutter, og Claude starter hver hele time kl. 09–03. Bestill senest dagen før kl. 18,
  // så videoen er klar til gjennomgang samme kveld.
  function tegnVarsel(um) {
    const boks = $('planVarsel');
    if (!boks) return;
    const sju = dager(7);
    const mangler = sju.filter((d) => dagVideo(d, um) === 'mangler');
    const klar = sju.filter((d) => dagVideo(d, um) === 'klar');
    const navn = (d) => kort[d.getDay()] + ' ' + d.getDate() + '.' + (d.getMonth() + 1) + '.';
    const linjer = [];
    if (mangler.length) {
      const forste = mangler[0];
      const frist = new Date(forste);
      frist.setDate(frist.getDate() - 1);
      frist.setHours(18, 0, 0, 0);
      linjer.push(
        tag('strong', mangler.length === 1 ? '1 dag uten video de neste 7 dagene' : mangler.length + ' dager uten video de neste 7 dagene'),
        tag('p', 'Mangler: ' + mangler.map(navn).join(', ')),
        tag(
          'p',
          frist > new Date()
            ? 'Neste frist: bestill videoen til ' + navn(forste) + ' senest ' + kort[frist.getDay()] + ' ' + frist.getDate() + '.' + (frist.getMonth() + 1) + '. kl. 18.'
            : 'Videoen til ' + navn(forste) + ' bør bestilles nå.',
        ),
      );
    }
    if (klar.length) linjer.push(tag('p', 'Venter på din gjennomgang: ' + klar.map(navn).join(', ')));
    boks.className = mangler.length ? 'varsel' : klar.length ? 'varsel mild' : '';
    boks.replaceChildren(...linjer);
    boks.hidden = !linjer.length;
  }

  // ---------- Manus ----------
  // Lydtagger ([curious] o.l.) leses ikke opp: de telles ikke som ord eller talte tegn (Ali 20.12).
  const talt = (t) => String(t || '').replace(/\[[^\]\n]*\]/g, ' ').replace(/\s+/g, ' ').trim();
  const ord = (t) => (talt(t) ? talt(t).split(' ').length : 0);
  // Martin leser ca. 145 ord i minuttet (sollys: 91,6 s; Billett: 119 s med pauser).
  const sekunder = (t) => Math.ceil((ord(t) / 145) * 60);
  // Lengdemålet for serien (brand/serier.json), ellers fellesmålet.
  function maalFor(serieId) {
    const s = serieId && data?.serier?.find((x) => x.id === serieId || x.navn === serieId);
    return s?.lengdeSekunder || data?.felles?.lengdeSekunder || [95, 120];
  }
  const serieForVideo = (vid) => videoer[vid]?.publish_playlist || null;
  // «ca. 92 sek · mål 60–120 sek · 1 321 av maks 1 600 tegn», med varsel utenfor målet.
  function lengde(tekst, serieEllerVideo) {
    const t = String(tekst || '').trim();
    const sek = sekunder(t);
    const [min, maks] = maalFor(videoer[serieEllerVideo] ? serieForVideo(serieEllerVideo) : serieEllerVideo);
    const tegn = [...talt(t)].length,
      tagger = [...t].length - [...t.replace(/\[[^\]\n]*\]/g, '')].length;
    let vurdering = 'passer';
    if (sek < min) vurdering = 'kortere enn målet';
    if (sek > maks) vurdering = 'lengre enn målet';
    return {
      sekunder: sek,
      ok: vurdering === 'passer',
      tekst:
        'Videoen blir ca. ' + sek + ' sek (' + ord(t) + ' ord). Mål for serien: ' + min + '–' + maks + ' sek, ' + vurdering + '. ' +
        tegn.toLocaleString('nb-NO') + ' av maks 1 600 talte tegn' +
        (tagger ? ' (+ ' + tagger + ' tegn lydtagger)' : '') + '.',
    };
  }
  async function lagreManus(key, narration, status, notes) {
    const r = await req('/rest/v1/studio_manus?idea_key=eq.' + encodeURIComponent(key), {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        narration,
        creative_notes: notes,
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
      boks.append(tag('p', 'Manuset til denne idéen er ikke skrevet ennå. Claude sjekker hver time og starter neste gang rundt kl. ' + klokke(koStart(1)) + '.', 'tom'));
      return boks;
    }
    const felt = tag('textarea');
    felt.value = m.narration;
    felt.maxLength = 2000; // 1 600 talte tegn + lydtagger
    felt.setAttribute('aria-label', 'Manus');
    const info = tag('small');
    const denne = ideFor(key),
      serieId = denne ? hjemme(serie(denne.serie), denne).id : key.split(':')[0];
    const oppdater = () => {
      const l = lengde(felt.value, serieId);
      info.textContent = l.tekst;
      info.className = l.ok ? 'status-ok' : 'status-vent';
    };
    felt.oninput = oppdater;
    oppdater();
    boks.append(felt, info);
    const label = tag('label', 'Kreative ønsker til videoen (valgfritt)');
    const notes = tag('textarea');
    notes.value = m.creative_notes || '';
    notes.maxLength = 2000;
    notes.rows = 4;
    notes.style.minHeight = '6em';
    notes.placeholder = 'Vis hvor mye én milliard er med pengebunker, en teller og en kalender.';
    notes.readOnly = !!m.video_id;
    label.append(notes);
    boks.append(label, tag('small', m.video_id ? 'Åpne videoen for å gi nye ønsker.' : 'Brukes til bilder og animasjon. Teller ikke som tale og vises ikke i undertekstene.'));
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
      const avvik = m.sources.filter((k) => k.avvik);
      if (avvik.length) boks.append(tag('p', '⚠️ Sjekk dette i manuset: ' + avvik.map((k) => k.avvik).join(' '), 'status-vent'));
      boks.append(tag('p', 'Kilder:'), ul, tag('small', 'Endrer du manuset, ser Claude etter nye kilder i neste timesjekk.'));
    }
    const melding = tag('small'),
      rad = tag('div', null, 'stem');
    const lagre = (status) => async () => {
      const t = felt.value.trim();
      if (!t || sekunder(t) > 180) return (melding.textContent = 'Manuset må ha tekst og være under 180 sekunder.');
      try {
        await lagreManus(key, t, status, notes.value.trim());
        melding.textContent = status === 'godkjent' ? 'Godkjent.' : 'Lagret.';
        tegnIdeer();
        tegnPlan();
      } catch {
        melding.textContent = 'Kunne ikke lagre. Prøv igjen.';
      }
    };
    const ide = ideFor(key),
      s = ide && serie(ide.serie);
    if (m.video_id) {
      felt.readOnly = true;
      boks.append(tag('p', iArbeid(m.video_id) ? 'Videoen er bestilt fra dette manuset.' : 'Videoen er laget fra dette manuset.'));
      if (s) rad.append(knapp(apneTekst(m.video_id), () => lagVideo(s, ide).catch(() => alert('Kunne ikke åpne videoen.')), videoFarge(m.video_id)));
      boks.append(rad);
      return boks;
    }
    // Ett trykk: godkjenn teksten slik den står i feltet og bestill videoen.
    if (s) rad.append(knapp('✓ Godkjenn og bestill video', () => godkjennOgBestill(s, ide, felt.value, notes.value).catch(bestillFeil), ''));
    if (m.status === 'godkjent') rad.append(knapp('Angre godkjenning', lagre('utkast')));
    else if (stemmer[hoved(key)] !== 'like')
      rad.append(
        knapp(
          '👍 Lik og godkjenn (bestill senere)',
          async () => {
            await lagre('godkjent')();
            if (manus[key]?.status === 'godkjent') await stem(hoved(key), 'like').catch(() => (melding.textContent = 'Kunne ikke lagre 👍.'));
          },
        ),
        knapp('Lagre endringer', lagre('utkast')),
      );
    else rad.append(knapp('Godkjenn (bestill senere)', lagre('godkjent')), knapp('Lagre endringer', lagre('utkast')));
    boks.append(rad, melding);
    boks.les = () => ({ tekst: felt.value, onsker: notes.value });
    return boks;
  }
  // Alt som hører til idéen: ett manus, eller spørsmålet og fasiten hver for seg.
  function manusDel(s, ide) {
    if (!toDelt(ide)) return manusBoks(nokkel(ide));
    const ytre = tag('div', null, 'todelt');
    const bokser = deler(ide).map((d) => {
      const del = tag('div', null, 'videodel');
      const b = manusBoks(nokkel(d));
      del.append(tag('h5', delNavn(d)));
      if (manus[nokkel(d)]?.publish_title || manus[nokkel(d)]?.video_id) del.append(tag('p', navnIde(d)));
      del.append(manusStatus(nokkel(d)), b);
      ytre.append(del);
      return b;
    });
    if (kanBestilleBegge(ide)) {
      const rad = tag('div', null, 'stem');
      rad.append(knapp('✓ Godkjenn og bestill begge videoene', () => bestillBegge(s, ide, bokser.map((b) => b.les())).catch(bestillFeil), ''));
      ytre.append(rad, tag('small', 'Spørsmålet lages først. Fasiten lages etterpå og bruker de samme figurene og bildene.'));
    }
    return ytre;
  }
  // Godkjent manus → ny videoidé + manus + kilder i Supabase. Gir video-id og manus-id.
  async function lagVideoRad(s, ide) {
    const key = nokkel(ide),
      m = manus[key];
    const tittel = navnIde(ide);
    let id = m.video_id;
    if (id) {
      const [sc] = await req('/rest/v1/scripts?video_id=eq.' + id + '&order=version.desc&limit=1&select=id').then((r) => r.json());
      return { id, scriptId: sc?.id, tittel };
    }
    const [rad] = await req('/rest/v1/video_ideas', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        title: tittel,
        topic: tema[hjemme(s, ide).id] || 'Fakta',
        hook: ide.hook,
        ending: (s.slutt.match(/«[^»]+»/) || [s.slutt])[0],
        publish_title: m.publish_title || null,
        publish_body: m.publish_body || null,
        publish_playlist: hjemme(s, ide).navn,
        publish_alternativer: m.publish_alternativer || null,
      }),
    }).then((r) => r.json());
    id = rad.id;
    const [sc] = await req('/rest/v1/scripts', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        video_id: id,
        version: 1,
        narration: m.narration,
        creative_notes: m.creative_notes || null,
        duration_seconds: Math.min(180, Math.max(1, sekunder(m.narration))),
      }),
    }).then((r) => r.json());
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
    videoer[id] = { id, title: tittel, publish_title: m.publish_title || null, publish_playlist: hjemme(s, ide).navn };
    // Databasen kobler fasiten til spørsmålet når begge har video (koble_fasit). Her: samme i minnet.
    const d1 = manus[hoved(key)]?.video_id,
      d2 = manus[hoved(key) + FASIT]?.video_id;
    if (d1 && videoer[d2]) videoer[d2].fasit_av = d1;
    return { id, scriptId: sc.id, tittel };
  }
  // Åpner videosiden (lager videoraden først hvis manuset er godkjent).
  async function lagVideo(s, ide) {
    const key = nokkel(ide),
      m = manus[key];
    if (!m || m.status !== 'godkjent') return lesManus(key);
    const { id, tittel } = await lagVideoRad(s, ide);
    await window.studioOpenWork?.({ id, title: tittel });
  }
  // Ett trykk fra lest manus til bestilt video (Ali 20.12: færre klikk):
  // godkjenner manuset, liker idéen, lager videoraden og bestiller videoen hos Claude.
  const anslag = (tekst) => Math.min(5000, Math.max(100, Math.ceil([...tekst].length / 50) * 50));
  // Teksten som skal bestilles, eller en feilmelding hvis den ikke kan brukes.
  function klargjor(s, ide, felt = {}) {
    const key = nokkel(ide);
    const notes = (felt.onsker ?? manus[key]?.creative_notes ?? '').trim();
    const narration = (felt.tekst ?? manus[key]?.narration ?? '').trim();
    const hva = toDelt(ide) ? delNavn(ide) + ': ' : '';
    if (!narration) throw Error(hva + 'Manuset mangler.');
    const l = lengde(narration, hjemme(s, ide).id);
    if (l.sekunder > 180 || [...talt(narration)].length > 1600 || [...narration].length > 2000)
      throw Error(hva + 'Manuset er for langt (maks 180 sek, 1 600 talte tegn og 2 000 tegn med lydtagger).');
    if (iArbeid(manus[key]?.video_id)) throw Error(hva + 'Videoen er allerede bestilt.');
    return { key, ide, notes, narration, l };
  }
  const omLaging = ' kreditter), sjekker uttalen, lager bildene og kontrollerer alt før du ser ';
  async function godkjennOgBestill(s, ide, tekst, wishes) {
    const b = klargjor(s, ide, { tekst, onsker: wishes });
    if (
      !confirm(
        'Godkjenne manuset og bestille video av «' + navnIde(ide) + '»?\n\n' +
          b.l.tekst + '\n\n' +
          'Claude lager stemmen med Martin (ca. ' + anslag(b.narration).toLocaleString('nb-NO') + omLaging + 'videoen. Claude starter hver hele time fra kl. 09 til 03 og lager én video om gangen. Den er vanligvis klar 20–45 minutter etter start.',
      )
    )
      return;
    const { id, tittel } = await bestillEn(s, b);
    await window.studioOpenWork?.({ id, title: tittel });
  }
  // Begge delene kan bestilles samlet når ingen av dem har video fra før.
  const kanBestilleBegge = (ide) => toDelt(ide) && deler(ide).every((d) => manus[nokkel(d)] && !manus[nokkel(d)].video_id);
  async function bestillBegge(s, ide, felt = []) {
    const b = deler(ide).map((d, i) => klargjor(s, d, felt[i]));
    const sum = b.reduce((n, x) => n + anslag(x.narration), 0);
    if (
      !confirm(
        'Godkjenne begge manusene og bestille to videoer?\n\n' +
          b.map((x) => delNavn(x.ide) + ', ca. ' + x.l.sekunder + ' sek').join('\n') + '\n\n' +
          'Claude lager stemmen med Martin (til sammen ca. ' + sum.toLocaleString('nb-NO') + omLaging + 'videoene. Spørsmålet lages først, så fasiten. Claude starter hver hele time fra kl. 09 til 03 og lager én video om gangen. Den er vanligvis klar 20–45 minutter etter start.',
      )
    )
      return;
    const forste = await bestillEn(s, b[0]);
    try {
      await bestillEn(s, b[1]);
    } catch (e) {
      throw Error('Spørsmålet er bestilt, men ikke fasiten. ' + (e?.message || 'Prøv fasiten på nytt.'));
    }
    await window.studioOpenWork?.({ id: forste.id, title: forste.tittel });
  }
  async function bestillEn(s, { key, ide, notes, narration }) {
    if (!manus[key]?.video_id && (manus[key].status !== 'godkjent' || manus[key].narration !== narration || (manus[key].creative_notes || '') !== notes))
      await lagreManus(key, narration, 'godkjent', notes);
    if (stemmer[hoved(key)] !== 'like') await stem(hoved(key), 'like');
    const { id, scriptId, tittel } = await lagVideoRad(s, ide);
    if (!scriptId) throw Error('Fant ikke manuset.');
    const godkjent = await req('/rest/v1/approvals?script_id=eq.' + scriptId + '&decision=eq.approved&select=id&limit=1').then((r) => r.json());
    if (!godkjent.length)
      await req('/rest/v1/approvals', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ script_id: scriptId, reviewer_id: EIER, decision: 'approved' }),
      });
    const aktiv = await req('/rest/v1/studio_bestilling?script_id=eq.' + scriptId + '&status=in.(ko,arbeider)&select=id&limit=1').then((r) => r.json());
    if (!aktiv.length) {
      const [sc] = await req('/rest/v1/scripts?id=eq.' + scriptId + '&select=narration').then((r) => r.json());
      await req('/rest/v1/studio_bestilling', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ script_id: scriptId, creative_notes: notes, kreditter_ok: true, kreditt_anslag: anslag(sc?.narration || narration) }),
      });
    }
    status[id] = { st: 'ko', tid: new Date().toISOString() };
    tegnVideoer();
    tegnIdeer();
    tegnPlan();
    return { id, tittel };
  }
  const bestillFeil = (e) => alert('Kunne ikke bestille: ' + (e?.message || 'prøv igjen.'));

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
    // Listene over vokser når en idé likes. Siden flyttes like mye, så serien blir stående under fingeren.
    const topp = () => serieBoks(ideer.find((i) => nokkel(i) === key)?.serie)?.getBoundingClientRect().top;
    const forrige = topp();
    tegnIdeer();
    tegnPlan();
    const etter = topp();
    if (forrige != null && etter != null) window.scrollBy({ top: etter - forrige, behavior: 'instant' });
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
      tittel = knapp(navnIde(ide), () => ((apen = apen === key ? null : key), tegnIdeer()), 'tittel');
    tittel.setAttribute('aria-expanded', String(apen === key));
    h.append(tittel);
    a.append(h);
    if (likt) a.append(tag('small', s.navn));
    if (ide.a) a.append(tag('p', 'A: ' + ide.a + ' · B: ' + ide.b));
    if (s.bareStudio) a.append(tag('p', 'Spilleliste: ' + hjemme(s, ide).navn));
    else if (ide.variant) a.append(tag('p', 'Variant: ' + ide.variant));
    if (ide.fakta) a.append(tag('p', ide.fakta));
    if (ide.inspirasjon) a.append(tag('small', 'Inspirert av: ' + ide.inspirasjon));
    const rad = tag('div', null, 'stem');
    const feil = () => alert('Kunne ikke lagre. Prøv igjen.');
    if (likt) {
      if (toDelt(ide))
        for (const d of deler(ide)) {
          const p = tag('p', delNavn(d) + ': ', 'delstatus'),
            vid = manus[nokkel(d)]?.video_id;
          p.append((vid && pubStatus(vid)) || manusStatus(nokkel(d)));
          a.append(p);
        }
      else a.append(manusStatus(key));
      const m = manus[key];
      if (toDelt(ide)) {
        for (const d of deler(ide))
          if (manus[nokkel(d)]?.video_id)
            rad.append(knapp(iArbeid(manus[nokkel(d)].video_id) ? (d.fasit ? 'Se bestillingen av fasiten' : 'Se bestillingen av spørsmålet') : d.fasit ? 'Åpne fasiten' : 'Åpne spørsmålet', () => lagVideo(s, d).catch(() => alert('Kunne ikke åpne videoen.')), ''));
      } else if (m?.status === 'godkjent')
        rad.append(knapp(m.video_id ? apneTekst(m.video_id) : 'Bestill video', () => lagVideo(s, ide).catch(() => alert('Kunne ikke lage videoen. Prøv igjen.')), videoFarge(m.video_id)));
      if (m) rad.append(knapp(apen === key ? 'Skjul manus' : toDelt(ide) ? 'Les begge manusene' : 'Les manus', () => ((apen = apen === key ? null : key), tegnIdeer())));
      if (deler(ide).every((d) => !manus[nokkel(d)]?.video_id)) rad.append(knapp('Angre 👍', () => angre(key).catch(feil)));
      a.append(rad);
      if (apen === key) a.append(manusDel(s, ide));
      return a;
    } else {
      const ja = knapp('👍 Likte', () => stem(key, 'like').catch(feil), '');
      const nei = knapp('👎 Likte ikke', () => stem(key, 'dislike').catch(feil));
      ja.setAttribute('aria-label', 'Likte: ' + navnIde(ide));
      nei.setAttribute('aria-label', 'Likte ikke: ' + navnIde(ide));
      rad.append(ja, nei);
    }
    a.append(rad);
    if (apen === key) a.append(manusDel(s, ide));
    return a;
  }
  const serieBoks = (id) => [...$('seriesList').children].find((d) => d.dataset.serie === id);
  function tegnIdeer() {
    // Seriene du har åpnet eller lukket, blir slik når listen tegnes på nytt.
    const apne = Object.fromEntries([...$('seriesList').querySelectorAll('details[data-serie]')].map((d) => [d.dataset.serie, d.open]));
    const likte = ideer.filter((i) => stemmer[nokkel(i)] === 'like' && !ferdig(nokkel(i)));
    $('likedIdeas').replaceChildren(
      ...(likte.length ? likte.map((i) => ideKort(serie(i.serie), i, true)) : [tag('p', 'Ingen ennå. Trykk 👍 på idéer under.')]),
    );
    const liste = [];
    for (const s of data.serier) {
      const alle = ideer.filter((x) => x.serie === s.id).sort((x, y) => (y.created_at || '').localeCompare(x.created_at || ''));
      const urort = alle.filter((x) => !stemmer[nokkel(x)]);
      const d = tag('details');
      d.dataset.serie = s.id;
      d.open = apne[s.id] ?? (urort.length > 0 && !liste.some((x) => x.open)); // første serie med nye idéer
      const andel = Math.round((data.fordeling[s.id] || 0) * 100);
      d.append(tag('summary', `${s.navn} · ${urort.length} nye idéer` + (s.bareStudio ? '' : ` · ${andel} % av videoene`)));
      for (const ide of urort.slice(0, s.visIdeer || VIS_PER_SERIE)) d.append(ideKort(s, ide, false));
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
      return del === 'fasit' ? s.navn + ' (fasiten)' : s.navn;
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
    // Den redaksjonelle linjen kommer fra brand/redaksjonell-linje.md, samme fil som Claude-oppgavene følger.
    const linje = (d.redaksjon || []).map(([tittel, punkter]) => {
      const boks = tag('details');
      boks.open = tittel === 'Redaksjonelle regler';
      const ul = tag('ul');
      punkter.forEach((p) => ul.append(tag('li', p)));
      boks.append(tag('summary', tittel), ul);
      return boks;
    });
    if (linje.length) linje.unshift(tag('h3', 'Redaksjonell linje'));
    const figur = tag('div', null, 'figur');
    for (const src of d.figur.bilder) {
      const img = tag('img');
      img.src = src.replace(/^\//, '');
      img.alt = 'Tenk Deg-figuren';
      img.loading = 'lazy';
      figur.append(img);
    }
    $('studioBrand').replaceChildren(...linje, tag('h3', 'Faste regler'), regler, tabell(d.profil), tag('h3', 'Figuren'), tag('p', d.figur.tekst), figur);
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
      req('/rest/v1/video_ideas?select=id,title,publish_title,publish_playlist,utfall_av,utfall_side,fasit_av,created_at').then((r) => r.json()),
      req('/rest/v1/scripts?select=id,video_id').then((r) => r.json()),
      req('/rest/v1/studio_jobs?select=id,script_id,created_at&status=eq.done').then((r) => r.json()),
      req('/rest/v1/studio_publish?select=job_id,status,publish_at,created_at,channels,results&status=neq.failed&order=created_at.desc').then((r) => r.json()),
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
        status[vid] = { st: b.status === 'ko' ? 'ko' : 'lager', tid: b.created_at, melding: b.melding };
      else if (b.status === 'feilet' && !status[vid]) status[vid] = { st: 'feilet', tid: b.created_at, melding: b.melding };
    }
  }
  // Bestilt, men ikke ferdig: venter i kø eller er under arbeid.
  const iArbeid = (vid) => ['ko', 'lager'].includes(status[vid]?.st);
  // Claude starter én video (og skriver manus som mangler) hver hele time kl. 09–03 (noen minutter over). Nummer 1 i køen tar
  // neste start, nummer 2 den etter.
  function koStart(nr, naa = new Date()) {
    const d = new Date(naa);
    if (d.getMinutes() >= 10) d.setHours(d.getHours() + 1);
    d.setMinutes(0, 0, 0);
    for (let igjen = nr; ; d.setHours(d.getHours() + 1)) {
      const t = d.getHours();
      if ((t >= 9 || t <= 3) && --igjen <= 0) return d;
    }
  }
  function statusFor(vid) {
    const s = status[vid];
    if (s?.st !== 'ko') return statusTekst[s?.st]?.[0] || '';
    const nr = Object.values(status).filter((x) => x.st === 'ko' && x.tid < s.tid).length + 1;
    return 'I kø · starter tidligst rundt kl. ' + klokke(koStart(nr));
  }
  const statusTekst = {
    ko: ['I kø', 'status-vent'],
    lager: ['Claude lager videoen nå', 'status-vent'],
    gjennomgang: ['Klar til gjennomgang', 'status-vent'],
    planlagt: ['Planlagt', 'status-planlagt'],
    publisert: ['Publisert ✓', 'status-ok'],
    feilet: ['Bestillingen feilet', 'status-vent'],
  };
  // Lenker til hver kanal og tallene etterarbeidet henter (YouTube-visninger og A/B-stemmer).
  // Buffer gir ikke tall for TikTok og Instagram: de leses i appene.
  const profil = {
    tiktok: 'https://www.tiktok.com/@tenk.deg',
    instagram: 'https://www.instagram.com/tenk.deg/',
  };
  const kanalNavn = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram' };
  function kanalInfo(p) {
    const ute = p.publish_at && new Date(p.publish_at) <= new Date();
    const ut = [];
    if (!ute) return ut;
    const rad = tag('p', null, 'kanaler');
    for (const k of p.channels || []) {
      const r = p.results?.[k];
      if (!r?.ok) continue;
      const lenke = /^https:\/\//.test(r.lenke || '') ? r.lenke : ute ? profil[k] : null;
      if (!lenke) {
        rad.append(tag('span', kanalNavn[k]));
        continue;
      }
      const a = tag('a', kanalNavn[k] + ' ↗');
      a.href = lenke;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      if (!r.lenke) a.title = 'Åpner kontoen (lenken til selve videoen er ikke hentet ennå)';
      rad.append(a);
    }
    if (rad.children.length) ut.push(rad);
    const t = p.results?.tall;
    if (t) {
      const deler = [];
      const n = (x) => Number(x || 0).toLocaleString('nb-NO');
      if (t.youtube) deler.push('YouTube: ' + n(t.youtube.visninger) + ' visninger, ' + n(t.youtube.likes) + ' liker, ' + n(t.youtube.kommentarer) + ' kommentarer');
      if (t.stemmer) deler.push('Stemmer: A ' + n(t.stemmer.A) + ' – B ' + n(t.stemmer.B) + ' (' + n(t.stemmer.personer) + ' personer)');
      if (deler.length)
        ut.push(
          tag(
            'small',
            deler.join(' · ') + (t.hentet ? ' · hentet ' + dato(t.hentet) + ' kl. ' + klokke(t.hentet) : '') + '. TikTok- og Instagram-tall ser du i appene.',
            'tall',
          ),
        );
    }
    return ut;
  }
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
        const cls = statusTekst[s.st][1],
          tekst = statusFor(v.id);
        a.append(tag('h3', renTittel(v.publish_title || v.title)));
        const p = publisert[v.id];
        a.append(p && !iArbeid(v.id) ? pubStatus(v.id) : tag('small', tekst + (s.melding && s.st !== 'gjennomgang' ? ': ' + s.melding : ''), cls));
        const par = parFor(v.id);
        if (par) a.append(tag('small', ' · ' + (par.del === 1 ? 'Del 1: Spørsmålet' : 'Del 2: Fasiten')));
        if (v.utfall_av) a.append(tag('small', ' · Utfall ' + (v.utfall_side || '') + ' av «' + navnPa(videoer[v.utfall_av]) + '»'));
        if (p) a.append(...kanalInfo(p));
        if (iArbeid(v.id)) a.append(tag('p', 'Videoen dukker opp her når den er klar, vanligvis 20–45 minutter etter start.', 'tom'));
        else {
          const rad = tag('div', null, 'stem');
          rad.append(knapp(s.st === 'gjennomgang' ? 'Se og godkjenn' : 'Åpne video', () => window.studioOpenWork?.({ id: v.id, title: v.title }), videoFarge(v.id)));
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
    return { production: n('ko') + n('lager'), review: n('gjennomgang'), planned: n('planlagt'), published: n('publisert') };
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
  return { vis, kostnader, visSide, gaTil, oversikt, dagsplan, parforslag, delFor, renTittel, lengde, tittelFor, undertittelFor };
})();
