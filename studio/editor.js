"use strict";
// Videodelen i panelet. «Bestill video» legger en bestilling i studio_bestilling, og
// Claude-oppgaven lager videoen og legger den inn som en ferdig rad i studio_jobs med
// filen i den private lagringsbøtta. Panelet kan ikke selv starte noen videoproduksjon.
window.movieEditor = (() => {
  const Date = window.NorskDato; // alltid norsk tid, se norsktid.js
  const bucket = "studio";
  let publishTimer,
    publishing = null,
    generation = 0,
    timer,
    info,
    active,
    videoURL,
    subtitleURL,
    forsideMs = null, // valgt bilde fra videoen (ms fra start)
    egenForside = null, // valgt forside laget for videoen (canvas)
    rammeValgt = false; // Ali valgte et bilde fra videoen i stedet
  const message = (text) => (el("engineMessage").textContent = text);
  const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
  const running = (job) => ["queued", "running"].includes(job?.status);

  function busy(value) {
    const locked = value || !info || isDirty();
    el("approveScript").disabled = locked || !!info?.approved;
    el("approveScript").textContent =
      info?.approved && !isDirty() ? "Manus godkjent" : "Godkjenn manus";
    el("makeMovie").disabled =
      locked || !info?.approved || ["ko", "arbeider"].includes(info?.bestilling?.status);
    el("progress").hidden = !value;
  }
  function release() {
    el("movie").pause();
    el("movie").removeAttribute("src");
    el("movie").load();
    el("movie").hidden = el("movieActions").hidden = true;
    for (const id of ["movieFile", "srtFile"]) el(id).removeAttribute("href");
    if (subtitleURL) URL.revokeObjectURL(subtitleURL);
    videoURL = subtitleURL = null;
    clearTimeout(publishTimer);
    publishing = null;
    el("publishForm").hidden = true;
    el("publishResults").replaceChildren();
    el("publishMessage").textContent = "";
    for (const id of ["publishTitle", "publishBody", "publishPlaylist"]) el(id).value = "";
    for (const id of ["titleChoices", "bodyChoices", "coverFrames", "coverDesigns"]) el(id).replaceChildren();
    el("coverText").value = "";
    delete el("coverText").dataset.egen;
    el("publishVarsel").hidden = el("publishPar").hidden = true;
    el("publishAt").value = "";
    forsideMs = null;
    egenForside = null;
    rammeValgt = false;
  }
  function clear() {
    generation++;
    clearTimeout(timer);
    info = active = null;
    el("creativeNotes").value = "";
    release();
    busy(false);
    el("retryMovie").hidden = true;
    el("engineInfo").textContent = "";
    el("movieLabel").textContent = "Privat utkast · 9:16";
    el("makeMovie").textContent = "Bestill video";
    el("makeMovie").classList.remove("secondary");
    message("");
  }
  const json = (r) => r.json();
  const rest = (path, options) =>
    request("/rest/v1/" + path, options).then(json);

  // Spør Edge Function «studio-start» om å starte (eller avbryte) en jobb på GitHub.
  async function engine(action, id) {
    await fornyOkt();
    const r = await fetch(url + "/functions/v1/studio-start", {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ action, id }),
      cache: "no-store",
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Error(data.error || "Videomotoren svarer ikke.");
    return data;
  }
  function error(e, g) {
    if (g !== generation) return;
    busy(false);
    message(e.message || "Kunne ikke hente videoen.");
    el("retryMovie").hidden = false;
  }
  function describe() {
    el("engineInfo").textContent =
      (window.studioContent?.lengde?.(info.manus).tekst || info.characters + " tegn.") +
      " Claude lager stemme, bilder og undertekster og kontrollerer alt. Claude starter hver hele time fra kl. 09 til 03 og lager én video om gangen. Den er vanligvis klar 20–45 minutter etter start.";
  }
  async function refresh() {
    clear();
    const g = generation,
      scriptId = el("sceneScript").value;
    if (!uuid.test(scriptId) || !token) {
      message("Lagre et manus for å lage video.");
      return;
    }
    try {
      const [[script], approvals, jobs] = await Promise.all([
        rest("scripts?id=eq." + scriptId + "&select=id,narration,version,creative_notes"),
        rest(
          "approvals?script_id=eq." +
            scriptId +
            "&decision=eq.approved&select=id&limit=1",
        ),
        // Bare ferdige videoer vises. Feilede eller stengte jobber skjules.
        rest(
          "studio_jobs?script_id=eq." +
            scriptId +
            "&status=eq.done&order=created_at.desc&limit=1",
        ),
      ]);
      const bestillinger = await rest(
        "studio_bestilling?script_id=eq." + scriptId + "&order=created_at.desc&limit=1",
      ).catch(() => []);
      if (g !== generation) return;
      if (!script) throw Error("Manuset finnes ikke.");
      el("creativeNotes").value = bestillinger[0]?.creative_notes ?? script.creative_notes ?? "";
      info = {
        scriptId,
        manus: script.narration.trim(),
        approved: approvals.length > 0,
        characters: [...script.narration.trim()].length,
      };
      describe();
      busy(false);
      dirty();
      info.bestilling = bestillinger[0] || null;
      // En bestilling som pågår vises foran en eldre ferdig video av samme manus.
      const pagar = ["ko", "arbeider"].includes(info.bestilling?.status);
      // Manuset låses når videoen er laget eller bestilt (endringer ville ikke blitt brukt).
      window.studioVideoFerdig?.(!!jobs[0] || pagar);
      if (jobs[0] && !pagar) await track(jobs[0], g);
      else visBestilling();
    } catch (e) {
      error(e, g);
    }
  }
  async function status(id) {
    const [job] = await rest("studio_jobs?id=eq." + id);
    if (!job) throw Error("Utkastet finnes ikke.");
    return job;
  }
  // En jobb som har stått i kø i over 10 minutter, har ikke startet på GitHub.
  const stuck = (job) =>
    job.status === "queued" &&
    Date.now() - Date.parse(job.updated_at) > 10 * 60 * 1000;
  async function track(job, g) {
    if (g !== generation) return;
    active = job;
    message(job.message);
    el("progress").value = job.progress;
    if (running(job)) {
      busy(true);
      if (stuck(job)) {
        busy(false);
        message(
          "Motoren startet ikke. Trykk «Hent status på nytt» for å prøve igjen.",
        );
        el("retryMovie").hidden = false;
        return;
      }
      timer = setTimeout(async () => {
        try {
          await track(await status(job.id), g);
        } catch (e) {
          error(e, g);
        }
      }, 4000);
      return;
    }
    if (job.status !== "done" || !job.video_path) {
      busy(false);
      el("retryMovie").hidden = false;
      return;
    }
    if (!videoURL) {
      busy(true);
      // Studio viser en lett visningskopi (videoer/<jobb>-vis.mp4), så hver visning ikke bruker 45 MB av
      // datakvoten i Supabase. Publisering bruker alltid originalen. Uten kopi vises originalen.
      const signer = (sti) =>
        request("/storage/v1/object/sign/" + bucket + "/" + sti, {
          method: "POST",
          body: JSON.stringify({ expiresIn: 3600 }),
        })
          .then(json)
          .then((s) => url + "/storage/v1" + s.signedURL);
      const [kopi, kort] = await Promise.all([
        signer(job.video_path.replace(/\.mp4$/, "-vis.mp4")).catch(() => null),
        request("/storage/v1/object/authenticated/" + bucket + "/" + job.video_path.replace(/\.mp4$/, ".json"))
          .then(json)
          .catch(() => null),
      ]);
      // Originalen ligger i Google Disk. Eldre videoer kan fortsatt ha den i Supabase.
      const iDisk = kopi && /^[\w-]{10,100}$/.test(kort?.disk || "") ? kort.disk : null;
      const original = iDisk ? null : await signer(job.video_path);
      if (g !== generation) return;
      videoURL = kopi || original;
      const title = (job.title || "tenk-deg-utkast").replace(
        /[\\/:*?"<>|]/g,
        "",
      );
      el("movie").src = videoURL;
      el("movieFile").href = iDisk
        ? "https://drive.google.com/file/d/" + iDisk + "/view"
        : original + "&download=" + encodeURIComponent(title + ".mp4");
      el("movieFile").textContent = iDisk ? "Åpne originalen i Google Disk" : "Last ned MP4";
      el("movieFile").target = iDisk ? "_blank" : "";
      el("movieFile").rel = "noopener";
      if (job.srt) {
        subtitleURL = URL.createObjectURL(
          new Blob([job.srt], { type: "application/x-subrip;charset=utf-8" }),
        );
        el("srtFile").href = subtitleURL;
        el("srtFile").download = title + ".srt";
      }
      el("srtFile").hidden = !job.srt;
      el("movie").hidden = el("movieActions").hidden = false;
      el("movieLabel").textContent =
        (job.mode === "martin" ? "Martin" : "Lydløs prøve") +
        " · " +
        Math.round(job.duration || 0) +
        " sek" +
        (kopi ? " · lett visning, originalen publiseres" : "");
    }
    busy(false);
    // Videoen finnes: en ny bestilling lager en ny versjon (bruker nye kreditter).
    el("makeMovie").textContent = "Bestill ny versjon";
    el("makeMovie").classList.add("secondary");
    await showPublish(job, g);
  }

  // Publisering: Ali godkjenner nøyaktig denne filen (sha256), og den sendes til valgte kanaler via Buffer.
  const kanalNavn = {
    youtube: "YouTube",
    tiktok: "TikTok",
    instagram: "Instagram",
  };
  const kanalBokser = () => ["pubYoutube", "pubTiktok", "pubInstagram"].map(el);
  function lockPublish(locked) {
    for (const id of [
      "publishTitle",
      "publishBody",
      "publishPlaylist",
      "publishAt",
      "publishButton",
    ])
      el(id).disabled = locked;
    for (const b of [
      ...document.querySelectorAll("#publishForm .forslag button, #coverFrames button, #coverDesigns button, #coverText, #freeDays button:not(.opptatt)"),
      ...kanalBokser(),
      ...document.querySelectorAll('[name="publishWhen"]'),
    ])
      b.disabled = locked;
  }
  function renderPublish(order) {
    el("publishMessage").textContent = order.message;
    const items = order.channels.map((t) => {
      const r = order.results?.[t];
      const li = document.createElement("li");
      li.append(kanalNavn[t] + ": ");
      if (!r)
        li.append(
          order.status === "running" || order.status === "queued"
            ? "venter …"
            : "ikke sendt",
        );
      else if (r.venter) li.append("i kø, legges i Buffer når det blir plass");
      else if (!r.ok) li.append("feilet (" + r.feil + ")");
      else {
        li.append(
          order.share_now || ute(order)
            ? r.lenke || ute(order)
              ? "publisert "
              : "sendt til Buffer "
            : "planlagt ",
        );
        if (r.lenke && /^https:\/\//.test(r.lenke)) {
          const a = document.createElement("a");
          a.href = r.lenke;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          a.textContent = "Åpne ↗";
          li.append(a);
        }
        if (r.spilleliste) li.append(" · " + r.spilleliste);
        if (r.forsidebilde) li.append(" · " + r.forsidebilde);
      }
      return li;
    });
    el("publishResults").replaceChildren(...items);
  }
  // Planlagt tidspunkt har passert: videoen er ute.
  const ute = (order) =>
    order.status === "done" && !!order.publish_at && new Date(order.publish_at) <= new Date();
  // Noen kanaler fikk videoen, andre ikke (f.eks. full Buffer): bare de som mangler sendes på nytt.
  // Buffer er full: Studio sender videoen selv når det blir plass.
  const iKo = (order) => order.status === "queued" && order.message.startsWith("I kø");
  const mangler = (order) => order.channels.filter((t) => !order.results?.[t]?.ok);
  const delvis = (order) =>
    order?.status === "failed" && mangler(order).length > 0 && mangler(order).length < order.channels.length;
  async function trackPublish(order, g) {
    if (g !== generation) return;
    publishing = order;
    el("publishTitle").value = order.title;
    el("publishBody").value = order.body;
    el("publishPlaylist").value = order.playlist || "";
    for (const b of kanalBokser()) b.checked = order.channels.includes(b.value);
    document.querySelector(
      '[name="publishWhen"][value="' + (order.share_now ? "now" : "time") + '"]',
    ).checked = true;
    el("publishAtLabel").hidden = order.share_now;
    el("freeDays").hidden = true;
    if (order.publish_at) {
      const d = new Date(order.publish_at),
        p = (n) => String(n).padStart(2, "0");
      el("publishAt").value =
        d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes());
    }
    // Feilet før noe ble sendt (f.eks. manglende nøkkel): skjemaet åpnes igjen, så Ali kan prøve på nytt.
    const sendt = Object.values(order.results || {}).some((r) => r?.ok);
    if (order.status === "failed" && !sendt) {
      publishing = null;
      renderPublish(order);
      lockPublish(false);
      el("coverPick").hidden = false;
      el("publishButton").textContent = "Prøv igjen";
      if (order.thumbnail_ms != null) forsideMs = order.thumbnail_ms;
      if (order.thumbnail_ms != null) rammeValgt = true;
      if (active && !el("coverFrames").children.length) lagForsider(active, g, order.thumbnail_ms);
      return;
    }
    lockPublish(true);
    // Forsidevalget er tomt når videoen alt er sendt: skjules.
    el("coverPick").hidden = true;
    el("publishButton").textContent =
      order.status === "done"
        ? order.share_now || ute(order)
          ? "Publisert"
          : "Planlagt"
        : iKo(order)
          ? "I kø"
          : "Godkjent";
    renderPublish(order);
    visPar();
    if (delvis(order)) {
      el("publishButton").textContent = "Prøv igjen: " + mangler(order).map((t) => kanalNavn[t]).join(" og ");
      el("publishButton").disabled = false;
      // Tittel, tekst og forside er låst til det som alt er sendt. Tiden kan bare endres når den er passert.
      if (order.publish_at && new Date(order.publish_at) <= new Date(Date.now() + 5 * 60e3))
        el("publishAt").disabled = false;
    }
    if (order.status === "done" && ute(order))
      el("publishMessage").textContent =
        "Publisert " +
        new Date(order.publish_at).toLocaleString("nb-NO", { dateStyle: "short", timeStyle: "short" }) +
        ".";
    if (["queued", "running"].includes(order.status) && !iKo(order))
      publishTimer = setTimeout(async () => {
        try {
          const [next] = await rest("studio_publish?id=eq." + order.id);
          if (next) await trackPublish(next, g);
        } catch (e) {
          if (g === generation) el("publishMessage").textContent = e.message;
        }
      }, 5000);
  }
  async function showPublish(job, g) {
    if (job.mode !== "martin" || !job.mp4_sha256) {
      el("publishForm").hidden = true;
      return;
    }
    el("publishForm").hidden = false;
    el("publishFile").textContent =
      "Fil: " +
      ((typeof selected !== "undefined" && window.studioContent?.tittelFor?.(selected)) ||
        window.studioContent?.renTittel?.(job.title) ||
        job.title ||
        "utkast") +
      " · " +
      Math.round(job.duration || 0) +
      " sek · kontrollsum " +
      job.mp4_sha256.slice(0, 12);
    const [order] = await rest("studio_publish?job_id=eq." + job.id + "&order=created_at.desc&limit=1");
    if (g !== generation) return;
    // En godkjenning som aldri ble sendt til GitHub (f.eks. nettbrudd), sendes på nytt. Trygt:
    // publiseringen låser raden, så en ekstra start gjør ingenting.
    if (order?.status === "queued" && !order.message.startsWith("Sendt") && !iKo(order))
      return trackPublish(
        { ...order, ...(await engine("publish", order.id).catch(() => ({}))) },
        g,
      );
    if (order) return trackPublish(order, g);
    lockPublish(false);
    el("coverPick").hidden = false;
    el("publishButton").textContent = "Godkjenn og publiser";
    if (!el("publishTitle").value) {
      const f = await forslag(job).catch(() => ({ title: job.title || "", body: "" }));
      if (g !== generation || el("publishTitle").value) return;
      el("publishTitle").value = f.title;
      el("publishBody").value = f.body;
      if (f.playlist) el("publishPlaylist").value = f.playlist;
      visValg("titleChoices", "publishTitle", f.titler);
      visValg("bodyChoices", "publishBody", f.beskrivelser);
      // Forsideteksten følger tittelen du velger (kan endres fritt).
      el("coverText").value = (f.title || "").toUpperCase().slice(0, 60);
      lagForsider(job, g);
    }
    await hentOpptatt(job.id).catch(() => {});
    if (g !== generation) return;
    if (!el("publishAt").value) el("publishAt").value = forslagTid();
    tegnLedigeDager();
    sjekkDag();
    visPar();
  }
  // Forslag til tittel, beskrivelse og spilleliste. Ali endrer fritt før han godkjenner.
  // Den daglige oppgaven skriver smarte forslag i video_ideas; ellers lages et enkelt utkast her.
  const serieNavn = [
    "Hva hadde du valgt?",
    "Hva om?",
    "Kunne du overlevd?",
    "Mysteriet ingen har løst",
    "Dagen alt forandret seg",
    "Visste du dette?",
  ];
  const emneknagger = {
    Historie: "#historie #fakta #norge",
    Vitenskap: "#vitenskap #fakta #hvaom",
    Mysterier: "#mysterier #historie #fakta",
  };
  async function forslag(job) {
    const [script] = await rest("scripts?id=eq." + job.script_id + "&select=video_id,narration");
    if (!script) return { title: job.title || "", body: "" };
    const [[video], kilder] = await Promise.all([
      rest("video_ideas?id=eq." + script.video_id + "&select=*"),
      rest("sources?video_id=eq." + script.video_id + "&select=url,notes&limit=3"),
    ]);
    const tittel = video?.title || job.title || "";
    const serie = serieNavn.find((n) => tittel.startsWith(n + ":")) || "";
    const playlist = video?.publish_playlist || serie;
    const alt = video?.publish_alternativer || {};
    const unike = (...l) => [...new Set(l.flat().filter(Boolean))];
    if (video?.publish_title)
      return {
        title: video.publish_title,
        body: video.publish_body || "",
        playlist,
        hook: video.hook || "",
        titler: unike(video.publish_title, alt.titler || []),
        beskrivelser: unike(video.publish_body, alt.beskrivelser || []),
      };
    // Utkast: idéens hook i vanlig setningsform, to første setninger og kildene.
    let t = serie ? tittel.slice(serie.length + 1).trim() : tittel;
    if (t === t.toUpperCase()) t = t.toLowerCase().replace(/(^|[.?!]\s+)(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
    const setninger = (script.narration.match(/[^.?!]+[.?!]/g) || []).slice(0, 2).join(" ").trim();
    const ab = /skriv a eller b/i.test(script.narration);
    const body = [
      setninger,
      ab ? "Hva hadde du valgt? Skriv A eller B i kommentarene." : "Hva tror du? Skriv det i kommentarene.",
      kilder.length ? "Kilder: " + kilder.map((k) => k.notes || k.url).join(", ") : "",
      emneknagger[video?.topic] || "#fakta #vissteduat #norge",
    ]
      .filter(Boolean)
      .join("\n\n");
    return { title: t.slice(0, 100), body: body.slice(0, 2200), playlist, hook: video?.hook || "" };
  }
  // Viser forslagene som knapper. Et klikk fyller feltet; Ali kan fortsatt skrive om teksten.
  function visValg(boksId, feltId, liste = []) {
    const ytre = el(boksId);
    ytre.replaceChildren();
    if (liste.length < 2) return;
    // Forslagene ligger bak en knapp (Ali 20.12): «Se 6 forslag» åpner lista, et klikk velger.
    const vis = document.createElement("button");
    vis.type = "button";
    vis.className = "vis-forslag";
    vis.setAttribute("aria-expanded", "false");
    vis.textContent = "Se " + liste.length + " forslag";
    const boks = document.createElement("div");
    boks.className = "forslagsliste";
    boks.hidden = true;
    vis.onclick = () => {
      boks.hidden = !boks.hidden;
      vis.setAttribute("aria-expanded", String(!boks.hidden));
      vis.textContent = (boks.hidden ? "Se " : "Skjul ") + liste.length + " forslag";
    };
    ytre.append(vis, boks);
    const merk = () => {
      for (const b of boks.children) b.setAttribute("aria-pressed", String(b.dataset.tekst === el(feltId).value));
    };
    liste.forEach((tekst, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.tekst = tekst;
      b.textContent = (i + 1) + ". " + (tekst.length > 140 ? tekst.slice(0, 140).trim() + " …" : tekst);
      b.onclick = () => {
        el(feltId).value = tekst;
        el(feltId).dispatchEvent(new Event("input"));
        merk();
      };
      boks.append(b);
    });
    el(feltId).addEventListener("input", merk);
    merk();
  }
  // Forsidebilde: fire bilder fra videoen å velge mellom. Sendes til Buffer som thumbnailOffset.
  async function lagForsider(job, g, valgt = null, hentBilder = false) {
    const boks = el("coverFrames");
    boks.replaceChildren();
    rammer.length = 0;
    if (!videoURL) return;
    // Har videoen egen forside, hentes ikke bildene fra videoen før Ali ber om dem (sparer data).
    if (valgt == null && !hentBilder && (await videoForsider(job)).length) {
      if (g !== generation) return;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "secondary hentbilder";
      b.textContent = "Vis bilder fra videoen";
      b.onclick = () => lagForsider(job, g, null, true);
      boks.append(b);
      await tegnDesign(g).catch(() => {});
      return;
    }
    if (g !== generation) return;
    const v = document.createElement("video");
    v.muted = true;
    v.preload = "auto";
    v.crossOrigin = "anonymous";
    v.src = videoURL;
    await new Promise((ok, feil) => {
      v.onloadedmetadata = ok;
      v.onerror = feil;
    }).catch(() => null);
    const varighet = v.duration || job.duration || 0;
    if (!varighet || g !== generation) return;
    const tider = varighet < 8 ? [0.1, 0.35, 0.6, 0.85].map((f) => f * varighet) : [1, 3, varighet * 0.3, varighet * 0.6];
    if (!egenForside) forsideMs = valgt ?? Math.round(tider[0] * 1000);
    if (valgt != null && !tider.some((t) => Math.round(t * 1000) === valgt)) tider.unshift(valgt / 1000);
    for (const t of tider) {
      const ms = Math.round(t * 1000);
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("aria-pressed", String(ms === forsideMs));
      b.setAttribute("aria-label", "Bilde ved " + t.toFixed(1).replace(".", ",") + " sek");
      const c = document.createElement("canvas");
      c.width = 108;
      c.height = 192;
      b.append(c, document.createTextNode(t.toFixed(1).replace(".", ",") + " s"));
      b.onclick = () => {
        forsideMs = ms;
        egenForside = null;
        rammeValgt = true;
        merkForside(b);
      };
      boks.append(b);
      await new Promise((ok) => {
        v.onseeked = ok;
        v.currentTime = t;
        setTimeout(ok, 4000);
      });
      if (g !== generation) return;
      try {
        c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
        const stor = document.createElement("canvas");
        stor.width = 1080;
        stor.height = 1920;
        stor.getContext("2d").drawImage(v, 0, 0, 1080, 1920);
        rammer.push(stor);
      } catch {}
    }
    await tegnDesign(g).catch(() => {});
  }
  function merkForside(valgt) {
    for (const x of document.querySelectorAll("#coverFrames button, #coverDesigns button"))
      x.setAttribute("aria-pressed", String(x === valgt));
  }

  // ---------- Forsider laget for videoen (kode, 0 kr) ----------
  // Tre maler i merkevarefargene: figuren, stor tekst og bilder fra videoen. Den valgte lastes opp
  // ved godkjenning og legges inn først i videoen for TikTok/Instagram (se production/publish/forside.mjs).
  const rammer = [];
  let fonterKlare, figurBilde;
  function lastRessurser() {
    fonterKlare ||= Promise.all(
      [800, 900].map((w) =>
        new FontFace("TDMont", "url(fonts/montserrat-latin-" + w + "-normal.woff2)", { weight: String(w) })
          .load()
          .then((f) => document.fonts.add(f)),
      ),
    ).catch(() => null);
    figurBilde ||= new Promise((ok) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => ok(null);
      i.src = "bilder/figur-vinker.svg";
    });
    return Promise.all([fonterKlare, figurBilde]);
  }
  function brytTekst(ctx, tekst, maksBredde, start, minst, maksLinjer) {
    for (let size = start; size >= minst; size -= 6) {
      ctx.font = "900 " + size + "px TDMont, system-ui, sans-serif";
      const linjer = [];
      let linje = "";
      for (const ord of tekst.split(/\s+/).filter(Boolean)) {
        const prøv = linje ? linje + " " + ord : ord;
        if (ctx.measureText(prøv).width <= maksBredde || !linje) linje = prøv;
        else {
          linjer.push(linje);
          linje = ord;
        }
      }
      if (linje) linjer.push(linje);
      if (linjer.length <= maksLinjer && linjer.every((l) => ctx.measureText(l).width <= maksBredde)) return { linjer, size };
    }
    ctx.font = "900 " + minst + "px TDMont, system-ui, sans-serif";
    return { linjer: [tekst], size: minst };
  }
  function skrivTekst(ctx, tekst, { y, farge = "#FFF1D9", aksent = "#FFBE00", maksBredde = 940, start = 150, maksLinjer = 4 }) {
    const { linjer, size } = brytTekst(ctx, tekst, maksBredde, start, 64, maksLinjer);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const høyde = size * 1.08;
    linjer.forEach((l, i) => {
      const yy = y + i * høyde;
      ctx.shadowColor = "rgba(0,0,0,.55)";
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 8;
      // Siste linje i gult løfter nøkkelordet, som i undertekstene.
      ctx.fillStyle = i === linjer.length - 1 && linjer.length > 1 ? aksent : farge;
      ctx.fillText(l, 540, yy);
    });
    ctx.shadowColor = "transparent";
    return y + linjer.length * høyde;
  }
  function abMerker(ctx, y) {
    for (const [x, farge, mørk, bokstav] of [
      [370, "#E84848", "#8B2B2B", "A"],
      [710, "#2E86DE", "#1B5085", "B"],
    ]) {
      ctx.fillStyle = mørk;
      ctx.beginPath();
      ctx.arc(x, y + 10, 92, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = farge;
      ctx.beginPath();
      ctx.arc(x, y, 92, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.font = "900 110px TDMont, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(bokstav, x, y + 6);
    }
  }
  // «DEL 1» / «DEL 2» på forsiden når videoen er en del av «Hva hadde du valgt?».
  function delMerke(ctx, del) {
    ctx.fillStyle = "#FFBE00";
    ctx.beginPath();
    ctx.roundRect(410, 128, 260, 88, 44);
    ctx.fill();
    ctx.fillStyle = "#08243B";
    ctx.font = "900 54px TDMont, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("DEL " + del, 540, 175);
  }
  function bakgrunn(ctx, cx, cy) {
    const r = ctx.createRadialGradient(cx, cy, 60, cx, cy, 1500);
    r.addColorStop(0, "#164668");
    r.addColorStop(1, "#05141F");
    ctx.fillStyle = r;
    ctx.fillRect(0, 0, 1080, 1920);
  }
  const maler = [
    // 1: mørk flate med stor tekst øverst, scenen fra åpningen nederst (uten tekstene fra videoen)
    (ctx, tekst, ab, figur, del) => {
      bakgrunn(ctx, 540, 500);
      if (rammer[0]) ctx.drawImage(rammer[0], 0, 1000, 1080, 920, 0, 1000, 1080, 920);
      const t = ctx.createLinearGradient(0, 960, 0, 1250);
      t.addColorStop(0, "rgba(9,34,52,1)");
      t.addColorStop(1, "rgba(9,34,52,0)");
      ctx.fillStyle = t;
      ctx.fillRect(0, 960, 1080, 290);
      const slutt = skrivTekst(ctx, tekst, { y: del ? 310 : 260, maksLinjer: 4, start: 140 });
      if (ab) abMerker(ctx, Math.min(slutt + 70, 900));
    },
    // 2: figuren stor på mørk bakgrunn, tekst over
    (ctx, tekst, ab, figur) => {
      bakgrunn(ctx, 540, 1250);
      if (rammer[2]) {
        ctx.globalAlpha = 0.18;
        ctx.filter = "blur(18px)";
        ctx.drawImage(rammer[2], 0, 0);
        ctx.filter = "none";
        ctx.globalAlpha = 1;
      }
      if (figur) ctx.drawImage(figur, 150, 1120, 780, 780 * (1280 / 940));
      const slutt = skrivTekst(ctx, tekst, { y: 300 });
      if (ab) abMerker(ctx, Math.min(slutt + 70, 1000));
    },
    // 3: gult tekstfelt over et uskarpt bilde fra videoen, figuren nede til høyre
    (ctx, tekst, ab, figur) => {
      const bilde = rammer[2] || rammer[0];
      if (bilde) {
        ctx.filter = "blur(14px) brightness(.55)";
        ctx.drawImage(bilde, -40, -40, 1160, 2000);
        ctx.filter = "none";
      } else bakgrunn(ctx, 540, 900);
      ctx.save();
      ctx.translate(540, 560);
      ctx.rotate(-0.035);
      ctx.fillStyle = "#FFBE00";
      ctx.fillRect(-600, -320, 1200, 640);
      ctx.restore();
      skrivTekst(ctx, tekst, { y: 380, farge: "#08243B", aksent: "#08243B", maksBredde: 900, start: 140 });
      if (ab) {
        ctx.save();
        ctx.translate(-160, 0);
        abMerker(ctx, 1080);
        ctx.restore();
      }
      if (figur) ctx.drawImage(figur, 520, 1100, 560, 560 * (1280 / 940));
    },
  ];
  // Forsider Claude har laget for akkurat denne videoen med videomotoren (full kvalitet).
  // Leveres som studio/forsider/<jobb-id>-1..3.png og vises først. Mangler de, vises bare malene.
  let egneForJobb = { id: null, liste: Promise.resolve([]) };
  function videoForsider(job) {
    if (!job?.id) return Promise.resolve([]);
    if (egneForJobb.id === job.id) return egneForJobb.liste;
    const hent = async (n) => {
      const signed = await request("/storage/v1/object/sign/" + bucket + "/forsider/" + job.id + "-" + n + ".png", {
        method: "POST",
        body: JSON.stringify({ expiresIn: 600 }),
      }).then(json);
      if (!signed?.signedURL) return null;
      const svar = await fetch(url + "/storage/v1" + signed.signedURL);
      if (!svar.ok) return null;
      const bilde = await createImageBitmap(await svar.blob());
      const c = document.createElement("canvas");
      c.width = 1080;
      c.height = 1920;
      c.getContext("2d").drawImage(bilde, 0, 0, 1080, 1920);
      return c;
    };
    egneForJobb = {
      id: job.id,
      liste: Promise.all([1, 2, 3].map((n) => hent(n).catch(() => null))).then((l) => l.filter(Boolean)),
    };
    return egneForJobb.liste;
  }
  let tegnTimer;
  async function tegnDesign(g) {
    const boks = el("coverDesigns");
    const [[, figur], egne] = await Promise.all([lastRessurser(), videoForsider(active)]);
    if (g !== generation) return;
    const tekst = el("coverText").value.trim() || el("publishTitle").value.trim().toUpperCase();
    const del = window.studioContent?.delFor?.(selected);
    const ab = /\bELLER\b/i.test(tekst) && /skriv a eller b/i.test(el("publishBody").value + " A eller B");
    const valgtNr = egenForside ? [...boks.children].findIndex((b) => b.querySelector("canvas") === egenForside) : -1;
    const velg = valgtNr >= 0 ? valgtNr : rammeValgt ? -1 : 0;
    boks.replaceChildren();
    egne.forEach((c, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "videoforside";
      b.setAttribute("aria-label", "Videoens forside " + (i + 1));
      b.append(c, document.createTextNode("Videoens forside " + (i + 1)));
      b.onclick = () => {
        egenForside = c;
        forsideMs = null;
        merkForside(b);
      };
      boks.append(b);
      if (i === velg) {
        egenForside = c;
        forsideMs = null;
        merkForside(b);
      }
    });
    maler.forEach((mal, j) => {
      const i = j + egne.length;
      const c = document.createElement("canvas");
      c.width = 1080;
      c.height = 1920;
      const ctx = c.getContext("2d");
      mal(ctx, tekst, ab || !!del, figur, del);
      if (del) delMerke(ctx, del);
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("aria-label", "Mal " + (j + 1));
      b.append(c, document.createTextNode("Mal " + (j + 1)));
      b.onclick = () => {
        egenForside = c;
        forsideMs = null;
        merkForside(b);
      };
      boks.append(b);
      if (i === velg) {
        egenForside = c;
        forsideMs = null;
        merkForside(b);
      }
    });
  }
  el("coverText").addEventListener("input", () => {
    el("coverText").dataset.egen = "1";
    clearTimeout(tegnTimer);
    tegnTimer = setTimeout(() => tegnDesign(generation), 250);
  });
  async function lastOppForside() {
    if (!egenForside) return {};
    const blob = await new Promise((ok) => egenForside.toBlob(ok, "image/png"));
    if (!blob) throw Error("Kunne ikke lage forsidebildet.");
    const sum = [...new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()))]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const sti = "forsider/" + crypto.randomUUID() + ".png";
    await request("/storage/v1/object/" + bucket + "/" + sti, {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: blob,
    });
    return { cover_path: sti, cover_sha256: sum };
  }
  // To videoer samme dag er lov (Ali publiserer da YouTube selv), men Buffer tar bare én
  // YouTube-post per døgn. Panelet sier fra, så YouTube-haken kan tas bort.
  let opptatt = [];
  async function hentOpptatt(jobId) {
    const rader = await rest("studio_publish?status=neq.failed&select=job_id,publish_at,channels,share_now,created_at");
    opptatt = rader
      .filter((r) => r.job_id !== jobId)
      .map((r) => ({ tid: new Date(r.publish_at || r.created_at), yt: r.channels.includes("youtube") }));
  }
  const dagStr = (d) => d.toLocaleDateString("nb-NO");
  function sjekkDag() {
    const varsel = el("publishVarsel");
    varsel.hidden = true;
    if (publishing || !el("pubYoutube").checked) return;
    const naa = document.querySelector('[name="publishWhen"]:checked')?.value === "now";
    const tid = naa ? new Date() : new Date(el("publishAt").value);
    if (Number.isNaN(tid.getTime())) return;
    const samme = opptatt.filter((o) => o.yt && dagStr(o.tid) === dagStr(tid));
    if (!samme.length) return;
    varsel.textContent =
      "Det er allerede en YouTube-video " +
      (samme[0].tid <= new Date() ? "publisert" : "planlagt") +
      " " +
      tid.toLocaleDateString("nb-NO", { weekday: "long", day: "numeric", month: "numeric" }) +
      " Buffer tar bare én YouTube-post per døgn: ta bort YouTube-haken og last opp på YouTube selv, eller velg en annen dag.";
    varsel.hidden = false;
  }
  for (const id of ["publishAt", "pubYoutube"]) el(id).addEventListener("change", sjekkDag);
  el("publishAt").addEventListener("input", sjekkDag);
  for (const r of document.querySelectorAll('[name="publishWhen"]')) r.addEventListener("change", sjekkDag);
  // Forsideteksten følger tittelen til du skriver din egen.
  el("publishTitle").addEventListener("input", () => {
    if (el("coverText").dataset.egen === "1") return;
    el("coverText").value = el("publishTitle").value.toUpperCase().slice(0, 60);
    clearTimeout(tegnTimer);
    tegnTimer = setTimeout(() => tegnDesign(generation), 250);
  });
  // Verdien til datofeltet (norsk tid).
  function feltTid(d) {
    const p = (n) => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes());
  }
  // Dagene framover, med både planen og videoene som alt er planlagt eller publisert.
  function dagerFramover(antall) {
    const brukt = new Set(opptatt.map((o) => dagStr(o.tid)));
    return (window.studioContent?.dagsplan?.(antall, selected) || []).map((d) => ({
      ...d,
      ledig: d.ledig && !brukt.has(dagStr(new Date(d.dag + "T12:00"))),
    }));
  }
  // Spørsmålet trenger to ledige dager på rad: fasiten kommer alltid dagen etter.
  const trengerTo = () => {
    const x = par();
    return x?.del === 1 && !x.annenTid;
  };
  // Første dag fra i morgen som passer: helst dagen idéen er lagt på i planen, ellers første ledige.
  function forsteLedige() {
    const dager = dagerFramover(45);
    const fri = (d) => !!d?.ledig && !d.ide;
    const passer = dager.filter((d, i) => i > 0 && fri(d) && (!trengerTo() || fri(dager[i + 1])));
    return (passer.find((d) => d.egen) || passer[0])?.dag || null;
  }
  // Hva som alt er lagt på dagen, eller null hvis den er ledig.
  function opptattAv(tid) {
    const alle = dagerFramover(45);
    const d = alle.find((x) => dagStr(new Date(x.dag + "T12:00")) === dagStr(tid));
    if (d) return d.ledig ? null : d.tekst || "en annen video";
    return opptatt.some((o) => dagStr(o.tid) === dagStr(tid)) ? "en annen video" : null;
  }
  // Forslag (Ali velger selv; feltet kan endres fritt): fasiten dagen etter spørsmålet på samme
  // klokkeslett, ellers første ledige dag kl. 18 (for spørsmålet: to ledige dager på rad).
  function forslagTid() {
    const fasit = par()?.forslag;
    if (fasit) return feltTid(fasit);
    const dag = forsteLedige();
    if (dag) return dag + "T18:00";
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(18, 0, 0, 0);
    return feltTid(d);
  }
  // «Hva hadde du valgt?»: spørsmålet og fasiten hører sammen, men godkjennes hver for seg.
  const par = () => window.studioContent?.parforslag?.(selected) || null;
  const langTid = (t) =>
    new Date(t).toLocaleString("nb-NO", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  function parAdvarsel(tid) {
    const x = par();
    if (!x || x.del !== 2 || !tid || Number.isNaN(tid.getTime())) return "";
    if (!x.annenTid) return "Spørsmålet er ikke planlagt ennå. Planlegg det først, så fasiten ikke kommer før spørsmålet.";
    if (tid <= new Date(x.annenTid)) return "Fasiten kommer før spørsmålet, som er satt til " + langTid(x.annenTid) + ".";
    return "";
  }
  const dagNavn = (t) => new Date(t).toLocaleDateString("nb-NO", { weekday: "long", day: "numeric", month: "long" });
  function visPar() {
    const boks = el("publishPar"),
      x = par();
    boks.hidden = !x;
    boks.replaceChildren();
    if (!x) return;
    const naa = document.querySelector('[name="publishWhen"]:checked')?.value === "now";
    const tid = publishing
      ? publishing.share_now ? new Date(publishing.created_at || Date.now()) : new Date(publishing.publish_at)
      : naa ? new Date() : new Date(el("publishAt").value);
    const linje = document.createElement("span");
    let bytt = null;
    if (x.del === 2) {
      linje.textContent =
        "Del 2: Fasiten. " +
        (publishing ? "" : parAdvarsel(tid) || "Spørsmålet er satt til " + langTid(x.annenTid) + ". Forslaget er dagen etter på samme klokkeslett.");
    } else {
      const neste = new Date(tid);
      neste.setDate(neste.getDate() + 1);
      const hinder = x.annenTid || Number.isNaN(neste.getTime()) ? null : opptattAv(neste);
      const dag = hinder && !publishing ? forsteLedige() : null;
      if (dag) {
        bytt = document.createElement("button");
        bytt.type = "button";
        bytt.textContent = "Bruk " + dagNavn(dag + "T12:00");
        bytt.onclick = () => {
          const tidsvalg = document.querySelector('[name="publishWhen"]:checked');
          if (tidsvalg.value === "now") {
            const velg = document.querySelector('[name="publishWhen"][value="time"]');
            velg.checked = true;
            velg.dispatchEvent(new Event("change"));
          }
          el("publishAt").value = dag + "T" + (el("publishAt").value.slice(11) || "18:00");
          tegnLedigeDager();
          sjekkDag();
          visPar();
        };
      }
      const etter = new Date(dag + "T12:00");
      etter.setDate(etter.getDate() + 1);
      linje.textContent =
        "Del 1: Spørsmålet. " +
        (hinder
          ? "Fasiten skal komme dagen etter, men " + dagNavn(neste) + " er opptatt (" + hinder + ")." +
            (dag ? " Første to ledige dager på rad: " + dagNavn(dag + "T12:00") + " og " + dagNavn(etter) + "." : "")
          : "") +
        (x.annenTid
          ? "Fasiten er satt til " + langTid(x.annenTid) + "."
          : hinder || Number.isNaN(neste.getTime())
            ? ""
            : "Fasiten foreslås til " + langTid(neste) + ". Du godkjenner den for seg.");
    }
    boks.append(linje);
    if (bytt) boks.append(bytt);
    // Når spørsmålet er godkjent, er ett trykk nok for å gå videre til fasiten.
    if (x.del === 1 && publishing && !x.annenTid && x.klar) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = "Planlegg fasiten nå";
      b.onclick = () => window.studioOpenWork?.({ id: x.annen, title: x.navn });
      boks.append(b);
    }
  }
  el("publishAt").addEventListener("input", visPar);
  for (const r of document.querySelectorAll('[name="publishWhen"]')) r.addEventListener("change", visPar);
  // «Velg ledig dag» (Ali 21.12): de neste 14 dagene fra planen. Ledige dager kan trykkes på,
  // dager som allerede har video vises, men er sperret. Klokkeslettet er 18 og kan endres under.
  function tegnLedigeDager() {
    const valgt = el("publishAt").value.slice(0, 10);
    const alle = dagerFramover(15);
    const liste = alle
      .map((d, i) => ({ ...d, etterOpptatt: trengerTo() && alle[i + 1] && !alle[i + 1].ledig }))
      .slice(0, 14)
      .filter((d) => new Date(d.dag + "T18:00") > new Date(Date.now() + 5 * 60e3));
    el("freeDays").replaceChildren(
      ...liste.map((d) => {
        const ledig = d.ledig;
        const b = document.createElement("button"),
          navn = document.createElement("strong"),
          tekst = document.createElement("small");
        b.type = "button";
        navn.textContent = d.navn;
        tekst.textContent = ledig ? ["Ledig", d.tekst, d.etterOpptatt && "dagen etter er opptatt"].filter(Boolean).join(" · ") : d.tekst || "Har video";
        b.append(navn, tekst);
        b.disabled = !ledig;
        b.classList.toggle("opptatt", !ledig);
        b.setAttribute("aria-pressed", String(ledig && d.dag === valgt));
        b.onclick = () => {
          // Fasiten beholder klokkeslettet til spørsmålet; ellers kl. 18.
          const fasit = par()?.forslag;
          el("publishAt").value = d.dag + "T" + (fasit ? feltTid(fasit).slice(11) : "18:00");
          tegnLedigeDager();
          sjekkDag();
          visPar();
        };
        return b;
      }),
    );
    if (!liste.length) el("freeDays").textContent = "Fant ikke planen. Velg dato og klokkeslett i stedet.";
  }
  for (const r of document.querySelectorAll('[name="publishWhen"]'))
    r.addEventListener("change", () => {
      const naar = document.querySelector('[name="publishWhen"]:checked').value;
      el("publishAtLabel").hidden = naar === "now";
      el("freeDays").hidden = naar !== "ledig";
      if (naar !== "ledig") return;
      tegnLedigeDager();
      // Står datoen på en opptatt dag, velges første ledige dag med en gang.
      if (!el("freeDays").querySelector('[aria-pressed="true"]'))
        el("freeDays").querySelector("button:not(.opptatt)")?.click();
    });
  el("publishAt").addEventListener("change", tegnLedigeDager);
  el("publishForm").onsubmit = async (e) => {
    e.preventDefault();
    const g = generation,
      job = active;
    const igjen = delvis(publishing) ? publishing : null;
    if (!job?.mp4_sha256 || (publishing && !igjen)) return;
    const channels = kanalBokser()
      .filter((b) => b.checked)
      .map((b) => b.value);
    const title = el("publishTitle").value.trim(),
      body = el("publishBody").value.trim(),
      playlist = el("publishPlaylist").value || null,
      shareNow =
        document.querySelector('[name="publishWhen"]:checked').value === "now",
      publishAt = shareNow ? null : new Date(el("publishAt").value);
    if (!shareNow && !(publishAt > new Date(Date.now() + 5 * 60e3)))
      return (el("publishMessage").textContent =
        "Velg et tidspunkt minst 5 minutter fram i tid.");
    if (!title) return (el("publishMessage").textContent = "Skriv en tittel.");
    const advarsel = parAdvarsel(publishAt || new Date());
    if (!channels.length)
      return (el("publishMessage").textContent = "Velg minst én kanal.");
    if (
      !confirm(
        (advarsel ? "OBS: " + advarsel + "\n\n" : "") +
          (shareNow
          ? "Publisere NÅ"
          : "Publisere " +
            publishAt.toLocaleString("nb-NO", {
              dateStyle: "full",
              timeStyle: "short",
            })) +
          " til " +
          (igjen ? mangler(igjen) : channels).map((t) => kanalNavn[t]).join(", ") +
          "?" +
          (igjen ? "\n\nKanalene som alt har fått videoen, sendes ikke på nytt." : "") +
          "\n\nTittel: " +
          title +
          "\nFil: kontrollsum " +
          job.mp4_sha256.slice(0, 12) +
          "\n\nDette kan ikke angres fra Studio.",
      )
    )
      return;
    lockPublish(true);
    el("publishMessage").textContent = "Lagrer godkjenningen …";
    try {
      const forside = igjen
        ? { thumbnail_ms: igjen.thumbnail_ms, cover_path: igjen.cover_path, cover_sha256: igjen.cover_sha256 }
        : await lastOppForside();
      const [order] = await rest("studio_publish", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          job_id: job.id,
          mp4_sha256: job.mp4_sha256,
          title,
          body,
          channels,
          playlist,
          share_now: shareNow,
          publish_at: publishAt ? publishAt.toISOString() : null,
          thumbnail_ms: egenForside ? null : forsideMs,
          ...forside,
        }),
      });
      // Planen viser videoen på den valgte dagen med en gang.
      window.studioContent?.oversikt?.(request).then(() => g === generation && visPar()).catch(() => {});
      if (g !== generation) return;
      await trackPublish(
        { ...order, ...(await engine("publish", order.id)) },
        g,
      );
    } catch (err) {
      if (g !== generation) return;
      if (igjen) await trackPublish(igjen, g);
      else lockPublish(false);
      el("publishMessage").textContent =
        err.message || "Kunne ikke starte publiseringen.";
    }
  };
  el("approveScript").onclick = async () => {
    if (!info || isDirty() || info.approved) return;
    const g = generation;
    if (
      !confirm(
        "Godkjenn denne teksten? Ingen produksjon starter nå.\n\n" + info.manus,
      )
    )
      return;
    busy(true);
    try {
      await request("/rest/v1/approvals", {
        method: "POST",
        body: JSON.stringify({
          script_id: info.scriptId,
          reviewer_id: owner,
          decision: "approved",
        }),
      });
      if (g !== generation) return;
      info.approved = true;
      busy(false);
      dirty();
    } catch (e) {
      error(e, g);
    }
  };
  // «Bestill video»: Claude lager videoen på Billett-nivå (planlagt oppgave hver time).
  // Martin på eleven_v4 bruker ca. 1 kreditt per tegn (sollys: 1 321 kreditter for 91 sek).
  // Oppgaven stopper selv hvis den går over 1,3 × anslaget.
  const anslag = (tegn) => Math.max(100, Math.ceil(tegn / 50) * 50);
  const klokke = (t) => new Date(t).toLocaleString("nb-NO", { weekday: "short", hour: "2-digit", minute: "2-digit" });
  function visBestilling() {
    const b = info?.bestilling;
    if (!b) return;
    const aktiv = b.status === "ko" || b.status === "arbeider";
    if (b.status === "ko") message("Bestilt " + klokke(b.created_at) + ". Claude starter ved neste hele time mellom kl. 09 og 03, og lager én video om gangen. Du får se videoen her når den er klar.");
    else if (b.status === "arbeider") message("Claude lager videoen nå" + (b.melding ? ": " + b.melding : "."));
    else if (b.status === "feilet") message("Bestillingen feilet: " + (b.melding || "ukjent feil") + " Du kan bestille på nytt.");
    else if (b.status === "klar") message("Videoen er klar. Last siden på nytt hvis den ikke vises.");
    el("makeMovie").disabled = aktiv || !info.approved;
    el("makeMovie").textContent = aktiv ? "Video bestilt" : "Bestill video";
  }
  async function bestill() {
    const g = generation;
    if (!info?.approved) return;
    if (isDirty()) {
      message("Manuset er endret. Lagre og godkjenn det før du bestiller video.");
      return;
    }
    const k = anslag(info.characters);
    if (
      !confirm(
        (active ? "Bestille en NY versjon av videoen? Den ferdige videoen beholdes.\n\n" : "Bestille video av dette manuset?\n\n") +
          "Claude lager stemmen med Martin (ca. " +
          k +
          " kreditter), sjekker uttalen, lager bildene og kontrollerer alt før du ser det. Claude starter hver hele time fra kl. 09 til 03 og lager én video om gangen. Den er vanligvis klar 20–45 minutter etter start.",
      )
    )
      return;
    busy(true);
    try {
      const [b] = await rest("studio_bestilling", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({ script_id: info.scriptId, creative_notes: el("creativeNotes").value.trim(), kreditter_ok: true, kreditt_anslag: k }),
      });
      if (g !== generation) return;
      busy(false);
      info.bestilling = b;
      visBestilling();
    } catch (e) {
      error(e, g);
    }
  }
  el("makeMovie").onclick = () => bestill();
  el("retryMovie").onclick = async () => {
    const g = generation;
    if (active && stuck(active)) {
      try {
        await engine("cancel", active.id);
      } catch (e) {
        return error(e, g);
      }
    }
    refresh();
  };
  const isDirty = () => !!info && el("narration").value.trim() !== info.manus;
  function dirty() {
    if (!info) return;
    busy(!el("progress").hidden);
    if (isDirty())
      message("Lagre manusendringene før du lager et nytt utkast.");
    else if (!info.approved)
      message("Les og godkjenn manuset før du lager video.");
    else message(active?.message || "");
  }
  return {
    refresh,
    clear,
    dirty,
    isDirty,
    current: () => info?.scriptId,
  };
})();
