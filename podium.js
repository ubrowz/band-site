// Podiumweergave: full screen, dark, one song per screen, for the pianist.
// Next/previous: swipe, tap the left/right edge, arrow keys, PageUp/PageDown (page-turn pedal).
// Besides the band's sheet music it shows your own sheets and photos for a song (from your
// personal space); the choice per song is remembered.
import { fileUrl, pdfUrl } from "./data.js";
import { getPrefs, setPref } from "./store.js";
import { html, lyrics, render } from "./ui.js";

const NEXT_KEYS = new Set(["ArrowRight", "ArrowDown", "PageDown", " "]);
const PREV_KEYS = new Set(["ArrowLeft", "ArrowUp", "PageUp"]);
const MIN_FONT = 16, MAX_FONT = 72, TWO_COLUMNS_BELOW = 26;

let ctx = null;

export const podiumOpen = () => ctx !== null;

// mine(songSlug) -> your own items linked to that song (title, tekst, bestand)
export function openPodium({ bundle, setlist, index = 0, onIndex, onClose, mine = () => [] }) {
  if (ctx) closePodium();
  const items = [];
  for (const set of setlist.sets) {
    set.songs.forEach((slug, j) => items.push({
      slug, song: bundle.songs[slug], setName: set.naam, num: j + 1, setLen: set.songs.length,
    }));
  }
  const root = document.getElementById("podium");
  ctx = {
    root, items, onIndex, onClose, mine,
    i: Math.min(Math.max(index, 0), items.length - 1),
    prevTheme: document.documentElement.dataset.theme,
    wake: null,
    listeners: [],
  };
  document.documentElement.dataset.theme = "dark";
  document.body.classList.add("podium-on");
  root.hidden = false;

  const on = (target, type, fn, opts) => {
    target.addEventListener(type, fn, opts);
    ctx.listeners.push(() => target.removeEventListener(type, fn, opts));
  };
  on(document, "keydown", onKey);
  on(document, "visibilitychange", () => { if (document.visibilityState === "visible") lockScreen(); });
  on(window, "resize", () => fitLyrics());
  // A pdf in an iframe takes the keyboard focus; take it back so the pedal keeps working.
  on(window, "blur", () => setTimeout(() => {
    if (ctx && document.activeElement?.tagName === "IFRAME") ctx.root.querySelector(".pd").focus();
  }, 0));

  const fs = root.requestFullscreen || root.webkitRequestFullscreen;
  if (fs) Promise.resolve(fs.call(root)).catch(() => {});
  lockScreen();
  show(ctx.i);
}

export function closePodium() {
  if (!ctx) return;
  const c = ctx;
  ctx = null;
  c.listeners.forEach((off) => off());
  c.wake?.release?.().catch(() => {});
  if (document.fullscreenElement || document.webkitFullscreenElement) {
    (document.exitFullscreen || document.webkitExitFullscreen).call(document)?.catch?.(() => {});
  }
  if (c.prevTheme) document.documentElement.dataset.theme = c.prevTheme;
  else delete document.documentElement.dataset.theme;
  document.body.classList.remove("podium-on");
  c.root.hidden = true;
  c.root.innerHTML = "";
  c.onClose?.();
}

async function lockScreen() {
  if (!ctx || !("wakeLock" in navigator)) return;
  try {
    ctx.wake = await navigator.wakeLock.request("screen");
  } catch { /* not allowed right now (e.g. tab hidden); retried on visibilitychange */ }
}

function onKey(e) {
  if (e.target.closest?.("input, textarea, select")) return;
  if (NEXT_KEYS.has(e.key)) { e.preventDefault(); go(1); }
  else if (PREV_KEYS.has(e.key)) { e.preventDefault(); go(-1); }
  else if (e.key === "Escape") closePodium();
}

function go(step) {
  const j = ctx.i + step;
  if (j < 0 || j >= ctx.items.length) {
    const el = ctx.root.querySelector(".pd-body");
    el.classList.remove("bump");
    void el.offsetWidth; // restart the animation
    el.classList.add("bump");
    return;
  }
  show(j);
}

// Everything that can be shown as "Partituur": the band's pdfs, then your own files.
function sheetsFor(slug, song) {
  const band = song.partituren.map((name, k) => ({
    key: `band:${name}`, label: song.partituren.length > 1 ? `Blad ${k + 1}` : "Band",
    load: () => pdfUrl(name), type: "pdf",
  }));
  const own = ctx.mine(slug).filter((it) => it.bestand?.id).map((it) => ({
    key: `eigen:${it.slug}`, label: `Mijn: ${it.titel}`, load: () => fileUrl(it.bestand),
    type: it.bestand.type,
  }));
  return [...band, ...own];
}

// The remembered choice for this song; otherwise your own sheet, otherwise the band's.
function chosenSheet(slug, sheets) {
  const key = getPrefs().podiumSheets[slug];
  return sheets.find((x) => x.key === key) || sheets.find((x) => x.key.startsWith("eigen:")) || sheets[0];
}

function modeFor(sheets) {
  const pref = getPrefs().podiumMode;
  if (pref === "tekst") return "tekst";
  return sheets.length ? "partituur" : "tekst";
}

function show(i) {
  ctx.i = i;
  const { slug, song, setName, num, setLen } = ctx.items[i];
  const next = ctx.items[i + 1];
  const sheets = sheetsFor(slug, song);
  const sheet = chosenSheet(slug, sheets);
  const notes = ctx.mine(slug).filter((it) => it.tekst);
  const mode = modeFor(sheets);
  const wantPdf = getPrefs().podiumMode === "partituur";
  const meta = [song.toonsoort, song.tempo && `${song.tempo} bpm`, song.duur].filter(Boolean).join(" · ");
  const wakeNote = "wakeLock" in navigator ? "" : "Scherm kan uitgaan";

  render(ctx.root, html`
    <div class="pd" tabindex="-1">
      <div class="bar pd-top">
        <span class="pd-pos">${setName} · ${num}/${setLen}</span>
        <span class="pd-meta">${meta}</span>
        <span class="pd-next muted">${next ? `Volgende: ${next.song.titel}` : "Laatste song"}</span>
        <span class="spacer"></span>
        ${wakeNote ? html`<span class="muted pd-warn">${wakeNote}</span>` : ""}
        ${mode === "partituur" && sheets.length > 1 ? html`<div class="seg pd-sheets" role="group"
          aria-label="Partituur">${sheets.map((x) => html`<button class="btn sm ${x === sheet ? "on" : ""}"
            data-sheet="${x.key}" title="${x.label}">${x.label}</button>`)}</div>` : ""}
        <div class="seg" role="group" aria-label="Weergave">
          <button class="btn sm ${mode === "tekst" ? "on" : ""}" data-mode="tekst">Tekst</button>
          <button class="btn sm ${mode === "partituur" ? "on" : ""}" data-mode="partituur"
            ${sheets.length ? "" : "disabled"}>Partituur</button>
        </div>
        ${mode === "tekst" ? html`
          <button class="btn sm" data-scale="-1" aria-label="Kleinere letters">A−</button>
          <button class="btn sm" data-scale="1" aria-label="Grotere letters">A+</button>` : ""}
        <button class="btn sm" data-close aria-label="Podiumweergave sluiten">✕</button>
      </div>
      <div class="pd-body ${mode}">
        ${mode === "tekst" ? html`
          <div class="pd-lyrics"><div class="pd-fit">
            <h2 class="pd-title">${song.titel}</h2>
            ${wantPdf && !sheets.length ? html`<p class="note">Geen partituur voor deze song.</p>` : ""}
            ${notes.map((it) => html`<div class="pd-mine"><span class="label">Mijn notitie · ${it.titel}</span>
              <div class="lyrics">${lyrics(it.tekst)}</div></div>`)}
            <div class="lyrics">${song.tekst ? lyrics(song.tekst) : html`<p class="note">Geen tekst.</p>`}</div>
          </div></div>` : html`<div class="pd-pdf sheet"><p class="note">Partituur laden…</p></div>`}
        <button class="pd-edge prev" aria-label="Vorige song" ${i === 0 ? "disabled" : ""}>‹</button>
        <button class="pd-edge next" aria-label="Volgende song" ${next ? "" : "disabled"}>›</button>
      </div>
    </div>`);

  const pd = ctx.root.querySelector(".pd");
  pd.focus({ preventScroll: true });
  // a swipe that ends on an edge button must not also count as a tap
  const tap = (step) => () => { if (performance.now() - (ctx.swipedAt || 0) > 400) go(step); };
  pd.querySelector(".pd-edge.prev").onclick = tap(-1);
  pd.querySelector(".pd-edge.next").onclick = tap(1);
  pd.querySelector("[data-close]").onclick = closePodium;
  pd.querySelectorAll("[data-mode]").forEach((b) => b.onclick = () => {
    setPref("podiumMode", b.dataset.mode);
    show(ctx.i);
  });
  pd.querySelectorAll("[data-sheet]").forEach((b) => b.onclick = () => {
    setPref("podiumSheets", { ...getPrefs().podiumSheets, [slug]: b.dataset.sheet });
    show(ctx.i);
  });
  pd.querySelectorAll("[data-scale]").forEach((b) => b.onclick = () => {
    const s = getPrefs().podiumScale * (b.dataset.scale === "1" ? 1.12 : 1 / 1.12);
    setPref("podiumScale", Math.min(2, Math.max(0.5, s)));
    fitLyrics();
  });
  addSwipe(pd.querySelector(".pd-body"));

  if (mode === "tekst") fitLyrics();
  else showSheet(sheet);

  // prefetch the next song's sheet so turning the page is instant
  if (next) {
    const nextSheet = chosenSheet(next.slug, sheetsFor(next.slug, next.song));
    nextSheet?.load().catch(() => {});
  }
  ctx.onIndex?.(i);
}

async function showSheet(sheet) {
  const box = ctx.root.querySelector(".pd-pdf");
  const i = ctx.i;
  try {
    const url = await sheet.load();
    if (!ctx || ctx.i !== i) return;
    if (sheet.type !== "pdf") {
      // a photo: an ordinary image, so swiping over it works too
      box.classList.add("photo");
      render(box, html`<img src="${url}" alt="${sheet.label}" draggable="false">`);
      return;
    }
    if (navigator.pdfViewerEnabled === false) {
      // e.g. Chrome on Android: no built-in pdf viewer in a page
      render(box, html`<div class="pd-nopdf"><p>Deze browser kan de partituur niet in de pagina tonen.</p>
        <a class="btn primary" href="${url}" target="_blank" rel="noopener">Partituur openen</a></div>`);
      return;
    }
    render(box, html`<iframe title="Partituur" src="${url}#toolbar=0&navpanes=0&view=FitH"></iframe>`);
  } catch (e) {
    if (ctx && ctx.i === i) render(box, html`<p class="note">Partituur kon niet geladen worden: ${e.message}</p>`);
  }
}

// Largest font size at which the lyrics fit on screen, in one or two columns.
// On wide screens two columns win when one would be too small or when they allow clearly
// bigger letters. If nothing fits at the minimum size, the lyrics scroll.
function fitLyrics() {
  const box = ctx?.root.querySelector(".pd-lyrics");
  if (!box) return;
  const inner = box.querySelector(".pd-fit");
  const fits = () => inner.scrollHeight <= box.clientHeight + 1 && inner.scrollWidth <= box.clientWidth + 1;
  const best = (two) => {
    inner.classList.toggle("cols2", two);
    inner.style.height = two ? `${box.clientHeight}px` : "";
    let lo = MIN_FONT, hi = MAX_FONT;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      inner.style.fontSize = `${mid}px`;
      if (fits()) lo = mid; else hi = mid - 1;
    }
    return lo;
  };
  const one = best(false);
  const two = box.clientWidth >= 700 ? best(true) : 0; // never two columns on a narrow screen
  const useTwo = two > one && (one < TWO_COLUMNS_BELOW || two >= one * 1.2);
  const scale = getPrefs().podiumScale;
  if (useTwo) {
    inner.style.fontSize = `${Math.round(two * scale)}px`;
    // made bigger with A+, two columns of fixed height would overflow sideways, out of reach:
    // then one column that scrolls
    if (fits()) return;
  }
  inner.classList.remove("cols2");
  inner.style.height = "";
  inner.style.fontSize = `${Math.round(one * scale)}px`;
}

function addSwipe(el) {
  let start = null;
  el.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse") return;
    start = { x: e.clientX, y: e.clientY, t: e.timeStamp };
  });
  el.addEventListener("pointercancel", () => { start = null; });
  el.addEventListener("pointerup", (e) => {
    if (!start) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y, dt = e.timeStamp - start.t;
    start = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy) && dt < 800) {
      ctx.swipedAt = performance.now();
      go(dx < 0 ? 1 : -1);
    }
  });
}
