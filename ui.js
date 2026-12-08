// Small UI helpers: escaping, Dutch formatting, lyrics with chords, toasts.

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ESC[c]);

// Tagged template that escapes every interpolated value unless it is marked raw().
const RAW = Symbol("raw");
export const raw = (html) => ({ [RAW]: html });
export function html(strings, ...values) {
  let out = strings[0];
  values.forEach((v, i) => {
    if (Array.isArray(v)) out += v.map((x) => (x && x[RAW] !== undefined ? x[RAW] : esc(x))).join("");
    else out += v && v[RAW] !== undefined ? v[RAW] : esc(v);
    out += strings[i + 1];
  });
  return raw(out);
}
export const render = (el, tpl) => { el.innerHTML = tpl[RAW]; };

// ---- dates and durations ----
const parseDate = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const fmt = (opts) => new Intl.DateTimeFormat("nl-NL", opts);
export const dateLong = (iso) =>
  fmt({ weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(parseDate(iso));
export const dateShort = (iso) => fmt({ day: "numeric", month: "long" }).format(parseDate(iso));
export const dayNum = (iso) => parseDate(iso).getDate();
export const weekday = (iso) => fmt({ weekday: "long" }).format(parseDate(iso));
export const monthShort = (iso) => fmt({ month: "short" }).format(parseDate(iso)).replace(".", "");

export function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function totalDuration(sec) {
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} u ${String(min % 60).padStart(2, "0")} min`;
}

// "3:30" -> 210 seconds; null when unknown
export function durSec(d) {
  const m = /^(\d+):(\d\d)$/.exec(d || "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// ---- lyrics: [C]chords above the syllable they belong to ----
const CHORD = /\[([^\]]*)\]/;
// What counts as a chord: C, Am, F#m7, Bb/D, Gsus4, Cmaj7, Bm7b5, E7(#9), N.C. ...
const CHORD_NAME = /^(?:N\.?C\.?|[A-G](?:#|b|♯|♭)?(?:maj|min|dim|aug|sus|add|m|M|°|ø|\+|-|#|b|♯|♭|\d|\(|\)|,)*(?:\/[A-G](?:#|b|♯|♭)?)?)$/;
// A line with only "[Something]" that is not a chord is a section heading: [Intro], [Refrein].
const SECTION = /^\s*\[([^\]]+)\]\s*$/;

export const isChord = (name) => CHORD_NAME.test(name.trim());

export function sectionName(line) {
  const m = SECTION.exec(line);
  return m && !isChord(m[1]) ? m[1].trim() : null;
}

function lyricLine(line) {
  if (!line.trim()) return '<div class="ln gap"></div>';
  if (!CHORD.test(line)) return `<div class="ln">${esc(line)}</div>`;
  // only chords, no words ([C] [Am] [F]): one row of chords, without an empty text row below
  if (!line.replace(/\[[^\]]*\]/g, "").trim()) {
    const chords = [...line.matchAll(/\[([^\]]*)\]/g)].map((m) => `<b>${esc(m[1])}</b>`).join("");
    return `<div class="ln chords only">${chords}</div>`;
  }
  // text, chord, text, chord, text ... Each word becomes its own piece, the chord riding on
  // the first word after it, so a long line wraps between words and chords stay in place.
  const parts = line.split(/\[([^\]]*)\]/);
  let out = "";
  for (let i = 0; i < parts.length; i += 2) {
    const chord = i === 0 ? "" : parts[i - 1];
    const words = parts[i].match(/\S+\s*|\s+/g) || [];
    if (i === 0 && !words.length) continue;
    (words.length ? words : [" "]).forEach((w, k) => {
      out += `<span class="ch"><b>${k === 0 ? esc(chord) : ""}</b><i>${esc(w)}</i></span>`;
    });
  }
  return `<div class="ln chords">${out}</div>`;
}

// "Chords above the words", as on most chord sites: a line with only chord names, aligned with
// spaces over the line below it.
//         D                A
//   But then one night at the lobby
// becomes "But then [D]one night at the [A]lobby", so it shows (and wraps) like [ ]-notation.
// A chord line without a line of words below it, or with bar lines or repeats (A | D | E x2),
// becomes a row of chords: [A] [D] [E].
const BAR = /^(?:\||\|\||\/|-|%|x\d+|\(?\d+x\)?)$/i; // bar lines and repeats between chords

function isChordLine(line) {
  if (!line.trim() || line.includes("[")) return false;
  const tokens = line.trim().split(/\s+/);
  return tokens.some((t) => isChord(t)) && tokens.every((t) => isChord(t) || BAR.test(t));
}

function chordsAbove(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\t/g, "    ");
    if (!isChordLine(line)) { out.push(lines[i]); continue; }
    const chords = [...line.matchAll(/\S+/g)].filter((m) => isChord(m[0]));
    const next = lines[i + 1];
    const pattern = line.trim().split(/\s+/).some((t) => BAR.test(t)); // A | D | E x2: on its own
    if (!pattern && next !== undefined && next.trim() && !isChordLine(next) && !next.includes("[")) {
      let words = next.replace(/\t/g, "    ");
      for (const m of chords.reverse()) { // from the right, so earlier columns stay put
        words = words.padEnd(m.index).slice(0, m.index) + `[${m[0]}]` + words.slice(m.index);
      }
      out.push(words.trimEnd());
      i++;
    } else {
      out.push(chords.map((m) => `[${m[0]}]`).join(" "));
    }
  }
  return out;
}

export function lyrics(text) {
  const lines = chordsAbove((text || "").replace(/\r\n?/g, "\n").split("\n"));
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const section = sectionName(lines[i]);
    if (!section) { out.push(lyricLine(lines[i])); continue; }
    // a heading and the line after it stay together (also across the stage view's two columns)
    const next = i + 1 < lines.length && lines[i + 1].trim() && !sectionName(lines[i + 1])
      ? lyricLine(lines[++i]) : "";
    out.push(`<div class="sect-start"><div class="ln sect">${esc(section)}</div>${next}</div>`);
  }
  return raw(out.join(""));
}

// ---- toast ----
let toastTimer;
export function toast(msg, ms = 5000) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}
