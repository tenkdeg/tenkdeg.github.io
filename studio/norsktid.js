"use strict";
// Studio regner alltid i norsk tid, uansett hvor telefonen eller PC-en er (Ali 26.12).
// NorskDato er en vanlig Date, men dag, klokkeslett, tekst og datofelt følger Europe/Oslo.
// editor.js og serier.js bruker den i stedet for Date.
window.NorskDato = (() => {
  const sone = "Europe/Oslo";
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: sone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", second: "numeric",
  });
  // Klokken i Norge på et tidspunkt, skrevet som om den var UTC.
  function vegg(ms) {
    const d = {};
    for (const { type, value } of format.formatToParts(ms)) d[type] = Number(value);
    return Date.UTC(d.year, d.month - 1, d.day, d.hour, d.minute, d.second) + (((ms % 1000) + 1000) % 1000);
  }
  // Motsatt vei. To runder, så det også blir riktig rundt sommer- og vintertid.
  function fraVegg(v) {
    if (Number.isNaN(v)) return NaN;
    let ms = v - (vegg(v) - v);
    ms = v - (vegg(ms) - ms);
    return ms;
  }
  // «2026-12-27T18:00» fra datofeltet har ingen tidssone og betyr norsk tid.
  const utenSone = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?$/;
  class NorskDato extends Date {
    constructor(...a) {
      if (!a.length) super();
      else if (a.length > 1) super(fraVegg(Date.UTC(...a)));
      else if (typeof a[0] === "string" && utenSone.test(a[0])) super(fraVegg(Date.parse(a[0] + "Z")));
      else super(a[0]);
    }
  }
  for (const del of ["FullYear", "Month", "Date", "Day", "Hours", "Minutes", "Seconds"]) {
    NorskDato.prototype["get" + del] = function () {
      const ms = this.getTime();
      return Number.isNaN(ms) ? NaN : new Date(vegg(ms))["getUTC" + del]();
    };
    if (del === "Day") continue;
    NorskDato.prototype["set" + del] = function (...a) {
      const ms = this.getTime();
      if (Number.isNaN(ms)) return NaN;
      return this.setTime(fraVegg(new Date(vegg(ms))["setUTC" + del](...a)));
    };
  }
  for (const navn of ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"])
    NorskDato.prototype[navn] = function (sprak, valg) {
      return Date.prototype[navn].call(this, sprak, { timeZone: sone, ...valg });
    };
  return NorskDato;
})();
