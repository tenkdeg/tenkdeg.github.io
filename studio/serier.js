// Faste programmer: viser seriemaler, ukeplan og idébank fra Supabase (studio_content, bare etter innlogging).
// «Bruk som idé» fyller ut idéskjemaet. Ingenting lagres før brukeren trykker «Lagre utkast».
// Innholdet hentes etter innlogging, slik at det ikke ligger åpent på GitHub Pages.
window.studioContent = (() => {
  const $ = (id) => document.getElementById(id);
  const tag = (name, text, cls) => {
    const n = document.createElement(name);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  const dager = {
    mandag: "Man",
    tirsdag: "Tir",
    onsdag: "Ons",
    torsdag: "Tor",
    fredag: "Fre",
    lordag: "Lør",
    sondag: "Søn",
  };
  const tema = {
    valg: "Historie",
    "hva-om": "Vitenskap",
    overlevd: "Historie",
    mysterium: "Mysterier",
    dagen: "Historie",
    "visste-du": "Fakta",
  };

  function bruk(serie, ide) {
    const form = $("ideaForm");
    if (!form) return;
    form.reset();
    $("ideaTitle").value = serie.navn + ": " + ide.hook;
    $("topic").value = tema[serie.id] || "Fakta";
    const deler = [ide.hook];
    if (ide.a) deler.push("A: " + ide.a, "B: " + ide.b);
    if (ide.fakta) deler.push("Fakta: " + ide.fakta);
    $("hook").value = deler.join("\n");
    $("ending").value = (serie.slutt.match(/«[^»]+»/) || [serie.slutt])[0];
    $("formTitle").textContent = "Ny videoidé fra idébanken";
    form.scrollIntoView();
  }

  function navnFor(serier, id) {
    const [hoved, del] = id.split(":");
    const s = serier.find((x) => x.id === hoved);
    if (!s) return id;
    if (del === "utfall-flest-stemmer") return s.navn + " – utfall 1";
    if (del === "utfall-andre") return s.navn + " – utfall 2";
    return s.navn;
  }

  async function hent(request) {
    const rows = await request("/rest/v1/studio_content?select=key,data").then(
      (r) => r.json(),
    );
    return Object.fromEntries(rows.map((r) => [r.key, r.data]));
  }
  async function vis(request) {
    let innhold;
    try {
      innhold = await hent(request);
      if (!innhold.serier || !innhold.idebank || !innhold.studio) throw Error();
    } catch {
      $("seriesList").textContent = "Kunne ikke laste seriene.";
      $("studioBrand").textContent = "Kunne ikke laste merkevaredata.";
      return;
    }
    studio(innhold.studio);
    const data = innhold.serier,
      ideer = innhold.idebank;
    const uke = tag("section");
    for (const [dag, kort] of Object.entries(dager)) {
      const verdi = data.ukeplan[dag];
      const tekst = Array.isArray(verdi)
        ? verdi.map((v) => navnFor(data.serier, v)).join(" / ")
        : navnFor(data.serier, verdi);
      const a = tag("article");
      a.append(tag("strong", kort), tag("small", tekst));
      uke.append(a);
    }
    $("seriesWeek").replaceChildren(
      tag("h3", "Ukeplan"),
      uke,
      tag("p", data.ukeplan.merknad),
    );

    const liste = [];
    for (const s of data.serier) {
      const d = tag("details");
      const andel = Math.round((data.fordeling[s.id] || 0) * 100);
      d.append(
        tag(
          "summary",
          `${s.navn} · ${andel} % · ${s.deler === 1 ? "1 video" : s.deler + " videoer"}`,
        ),
      );
      d.append(
        tag("p", "Hook: " + s.hook),
        tag("p", "Slutt: " + s.slutt),
        tag("p", "Grafikk: " + s.grafikk.join(", ")),
        tag("p", "Merking: " + s.merking),
      );
      for (const ide of ideer.filter((x) => x.serie === s.id)) {
        const a = tag("article");
        a.append(tag("h3", ide.nr + ". " + ide.hook));
        if (ide.a) a.append(tag("p", "A: " + ide.a + " · B: " + ide.b));
        if (ide.variant) a.append(tag("p", "Variant: " + ide.variant));
        a.append(tag("p", ide.fakta));
        const b = tag("button", "Bruk som idé");
        b.type = "button";
        b.onclick = () => bruk(s, ide);
        a.append(b);
        d.append(a);
      }
      liste.push(d);
    }
    $("seriesList").replaceChildren(...liste);
  }

  // Merkevare, figur, videoer, kanaler og beslutninger.
  const tabell = (rader, hode) => {
    const t = tag("table");
    if (hode) {
      const tr = tag("tr");
      hode.forEach((h) => tr.append(tag("th", h)));
      t.append(tr);
    }
    for (const r of rader) {
      const tr = tag("tr");
      r.forEach((c) => tr.append(tag("td", c)));
      t.append(tr);
    }
    return t;
  };
  function studio(d) {
    const regler = tag("ul");
    d.regler.forEach((r) => regler.append(tag("li", r)));
    const figur = tag("div");
    figur.className = "figur";
    for (const src of d.figur.bilder) {
      const img = tag("img");
      img.src = src.replace(/^\//, "");
      img.alt = "Tenk Deg-figuren";
      img.loading = "lazy";
      figur.append(img);
    }
    $("studioBrand").replaceChildren(
      tag("h3", "Faste regler"),
      regler,
      tabell(d.profil),
      tag("h3", "Figuren"),
      tag("p", d.figur.tekst),
      figur,
    );
    $("studioVideos").replaceChildren(
      ...d.videoer.map((v) => {
        const a = tag("article");
        a.append(
          tag("h3", v.tittel),
          tag("p", v.serie + " · " + v.versjon),
          tag("p", v.status),
          tag("small", v.fil),
        );
        return a;
      }),
    );
    $("studioChannels").replaceChildren(
      tabell(d.kanaler, ["Kanal/system", "Status"]),
    );
    $("studioDecisions").replaceChildren(
      tabell(d.beslutninger, ["Dato", "Beslutning", "Av"]),
    );
  }
  return { vis };
})();
