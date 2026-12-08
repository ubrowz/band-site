// Bandboard: agenda, setlists, songs, candidates, personal spaces and the stage view. All UI text is Dutch.
import * as api from "./api.js";
import { initBeheer, leaveBeheer, viewBeheer, viewWachtwoord } from "./beheer.js";
import * as data from "./data.js";
import { initEditors, viewAgendaEditor, viewSetlistEditor, viewSongEditor } from "./editors.js";
import { closePodium, openPodium, podiumOpen } from "./podium.js";
import * as store from "./store.js";
import { FileError, prepareFile } from "./upload.js";
import {
  dateLong, dateShort, dayNum, durSec, html, lyrics, monthShort, plural, render, todayIso, toast,
  totalDuration, weekday,
} from "./ui.js";

const SAVED = "Opgeslagen — staat over een minuut voor iedereen op de site";
const WAKING = "Server wordt gewekt… dit kan tot een minuut duren.";
const STATUS = {
  voorgesteld: "Voorgesteld", proberen: "Proberen", repertoire: "In repertoire", afgewezen: "Afgewezen",
};
const VOTES = [[1, "👍", "Voor"], [0, "😐", "Neutraal"], [-1, "👎", "Tegen"]];
const CATEGORY = { optreden: "Optreden", repetitie: "Repetitie" };
const FILTERS = [["", "Alles"], ["optreden", "Optredens"], ["repetitie", "Repetities"]];

const app = document.getElementById("app");
const bar = document.getElementById("bar");
const TYPE_LABEL = { pdf: "Pdf", jpg: "Foto", png: "Foto" };
// built: the bundle as the build made it; bundle: the same with our own songs/setlists changes
// that are not in a build yet (every view reads S.bundle)
const S = { session: null, built: null, bundle: null, manifest: null, songQuery: "", proposeOpen: false,
            dirty: false, hash: "" };
const PENDING_NOTE = "Opgeslagen — staat over een minuut voor iedereen op de site.";

// ---------------------------------------------------------------- start

async function boot() {
  applyTheme();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  devLogin();
  window.addEventListener("hashchange", route);
  window.addEventListener("beforeunload", (e) => {
    if (S.dirty) e.preventDefault();
  });
  window.addEventListener("online", updateStatus);
  window.addEventListener("offline", updateStatus);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshIfNewBuild();
  });
  document.addEventListener("click", (e) => {
    const menu = bar.querySelector("details.menu");
    if (menu?.open && !menu.contains(e.target)) menu.open = false;
  });
  S.session = store.getSession();
  if (!S.session) return showLogin();
  await loadContent();
}

// Local development without Render: http://localhost:8000/?devkey=<base64> (see build/serve_dev.py)
function devLogin() {
  if (!["localhost", "127.0.0.1"].includes(location.hostname)) return;
  const q = new URLSearchParams(location.search);
  if (!q.has("devkey")) return;
  store.setSession({ key: q.get("devkey"), kid: q.get("kid") || "dev", token: null,
                     naam: q.get("naam") || "Tester" });
  history.replaceState(null, "", location.pathname + location.hash);
}

async function loadContent() {
  render(app, html`<p class="note loading">Laden…</p>`);
  try {
    const { manifest, bundle } = await data.load(S.session);
    S.manifest = manifest;
    setBuilt(bundle);
  } catch (e) {
    if (e instanceof data.AccessError) return relogin("De toegang is vernieuwd, log opnieuw in.");
    return showError(e.message);
  }
  showBar(true);
  route();
  checkSession();
  scheduleRefresh();
}

// ---- picking up a new build while the page is open ----
// After your own change (vote, proposal, personal item) the site is rebuilt in about a minute.
// While such a change is waiting, look for a new build every 20 s, and whenever the tab comes
// back into view. Never while the stage view is open or while you are typing in a form.
const REFRESH_MS = 20_000;
let refreshTimer = null;

function waitingForBuild() {
  if (!S.manifest) return false;
  const built = Date.parse(S.manifest.build);
  const p = store.getPending();
  const newer = (x) => x.at >= built;
  return Object.values(p.stemmen).some(newer) || p.kandidaten.some(newer)
    || p.persoonlijk.add.some(newer) || Object.values(p.persoonlijk.edit).some(newer)
    || Object.values(p.persoonlijk.del).some(newer)
    || Object.values(p.songs).some(newer) || Object.values(p.setlists).some(newer)
    || Object.values(p.agenda).some(newer);
}

function scheduleRefresh() {
  clearTimeout(refreshTimer);
  if (!waitingForBuild()) return;
  refreshTimer = setTimeout(async () => {
    await refreshIfNewBuild();
    scheduleRefresh();
  }, REFRESH_MS);
}

function busyTyping() {
  const a = document.activeElement;
  return S.dirty || Boolean(app.querySelector("form.edit-item, form.editor"))
    || Boolean(a?.closest?.("#app form"));
}

async function refreshIfNewBuild() {
  if (!S.bundle || !S.session || !navigator.onLine || podiumOpen() || busyTyping()) return;
  try {
    const before = S.manifest.build;
    const { manifest, bundle } = await data.load(S.session);
    if (manifest.build === before) return;
    S.manifest = manifest;
    setBuilt(bundle);
    if (!podiumOpen() && !busyTyping()) {
      const y = window.scrollY;
      route();
      window.scrollTo(0, y);
    }
  } catch (e) {
    if (e instanceof data.AccessError) relogin("De toegang is vernieuwd, log opnieuw in.");
    // otherwise (offline, a hiccup): try again at the next tick
  }
}

// ---- the build plus our own changes to songs and setlists ----

function setBuilt(bundle) {
  S.built = bundle;
  S.bundle = merged();
}

function merged() {
  const b = S.built;
  const built = Date.parse(S.manifest.build);
  const p = store.getPending();
  const fresh = (m) => Object.entries(m).filter(([, e]) => e.at >= built);

  const songs = { ...b.songs };
  for (const [slug, e] of fresh(p.songs)) {
    if (!e.v) { delete songs[slug]; continue; }
    // only sheet music that is in a build can be opened; the rest is still being processed
    const alle = e.v.partituren || [];
    songs[slug] = { ...e.v, alle, partituren: alle.filter((n) => b.partituren[n]),
                    verwerkt: alle.filter((n) => !b.partituren[n]), duur_sec: durSec(e.v.duur), wacht: true };
  }

  const raw = { ...b.setlists };
  for (const [slug, e] of fresh(p.setlists)) {
    if (e.v) raw[slug] = { ...e.v, wacht: true }; else delete raw[slug];
  }
  const setlists = {};
  for (const [slug, s] of Object.entries(raw)) {
    const sets = s.sets.map((set) => {
      const list = set.songs.filter((x) => songs[x]); // never trip over a song that is gone
      return { ...set, songs: list, duur_sec: list.reduce((t, x) => t + (songs[x].duur_sec || 0), 0) };
    });
    const all = sets.flatMap((set) => set.songs);
    setlists[slug] = { ...s, sets, duur_sec: sets.reduce((t, set) => t + set.duur_sec, 0),
                       duur_onbekend: all.filter((x) => !songs[x].duur_sec).length };
  }

  const changed = Object.fromEntries(fresh(p.agenda));
  let agenda = b.agenda.filter((a) => !(a.slug in changed));
  for (const e of Object.values(changed)) if (e.v) agenda.push({ ...e.v, wacht: true });
  agenda = agenda.map((a) => (a.setlist && !setlists[a.setlist] ? { ...a, setlist: null } : a))
    .sort((x, y) => x.datum.localeCompare(y.datum) || (x.tijd || "").localeCompare(y.tijd || "")
      || x.slug.localeCompare(y.slug));
  return { ...b, songs, setlists, agenda };
}

// After saving a song or setlist: show it everywhere and watch for the build.
function refreshed() {
  S.bundle = merged();
  scheduleRefresh();
}

// Where a song is still used: setlists and personal items (deleting it would break the build).
function usesOf(slug) {
  const used = Object.values(S.bundle.setlists).filter((s) => s.sets.some((set) => set.songs.includes(slug)))
    .map((s) => `setlist ${s.titel}`);
  for (const n of memberNames()) {
    if (spaceItems(n).some((it) => it.song === slug)) used.push(`map van ${n === S.session.naam ? "jou" : n}`);
  }
  return used;
}

// The agenda entries that use a setlist.
const usedBy = (setlistSlug) => S.bundle.agenda.filter((a) => a.setlist === setlistSlug);

function setDirty(v) {
  S.dirty = v;
}

// Ask the server whether the stored key and token are still current (in the background).
async function checkSession() {
  if (!S.session?.token || !navigator.onLine) return;
  try {
    const s = await api.session(S.session.token);
    if (s.kid !== S.session.kid) return relogin("De toegang is vernieuwd, log opnieuw in.");
    // admin rights can change (BAND_ADMINS); keep the stored session in step
    if (!!s.admin !== !!S.session.admin || !!s.vast !== !!S.session.vast) {
      S.session = { ...S.session, admin: !!s.admin, vast: !!s.vast };
      store.setSession(S.session);
      showBar(true);
      route();
    }
  } catch (e) {
    if (e.status === 401) relogin("Je sessie is verlopen, log opnieuw in.");
  }
}

async function relogin(message) {
  closePodium();
  store.clearSession();
  await data.wipe();
  S.session = S.bundle = S.manifest = null;
  showLogin(message);
}

async function logout() {
  closePodium();
  store.clearAll();
  await data.wipe();
  S.session = S.bundle = S.manifest = null;
  applyTheme();
  showLogin("Je bent uitgelogd.");
}

// ---------------------------------------------------------------- bar, theme

function showBar(full) {
  const naam = S.session?.naam;
  const theme = store.getPrefs().theme;
  render(bar, html`
    <a class="brand" href="#/agenda" aria-label="Bandboard, naar de agenda">
      <svg class="logo" viewBox="0 0 32 32" aria-hidden="true">
        <rect class="tile" width="32" height="32" rx="7"/>
        <path class="b1" d="M5.7 16H8.15A4.15 4.15 0 0 0 8.15 7.7H5.7V24.3H9.15A4.15 4.15 0 0 0 9.15 16H5.7"/>
        <path class="b2" d="M18.7 16H21.15A4.15 4.15 0 0 0 21.15 7.7H18.7V24.3H22.15A4.15 4.15 0 0 0 22.15 16H18.7"/>
      </svg>Band<span>board</span></a>
    ${full ? html`
      <nav class="seg nav" aria-label="Onderdelen">
        <a class="btn" data-nav="agenda" href="#/agenda">Agenda</a>
        <a class="btn" data-nav="setlists" href="#/setlists">Setlists</a>
        <a class="btn" data-nav="songs" href="#/songs">Songs</a>
        <a class="btn" data-nav="kandidaten" href="#/kandidaten">Kandidaten</a>
        <a class="btn" data-nav="leden" href="#/leden">Leden</a>
      </nav>
      <span class="spacer"></span>
      <span class="muted status" id="status"></span>
      <details class="menu">
        <summary class="btn" aria-label="Menu">Menu</summary>
        <div class="card menu-pop">
          <span class="label">Ingelogd als</span>
          <p class="menu-name">${naam}${S.session?.token ? "" : " (testmodus)"}</p>
          <span class="label">Thema</span>
          <div class="seg" role="group" aria-label="Thema">
            ${[["", "Auto"], ["light", "Licht"], ["dark", "Donker"]].map(([v, t]) =>
              html`<button class="btn sm ${theme === v ? "on" : ""}" data-theme-set="${v}">${t}</button>`)}
          </div>
          <span class="label">Offline</span>
          <p class="note" id="menu-offline">…</p>
          <span class="label">Account</span>
          <a class="menu-link" href="#/wachtwoord">Wachtwoord wijzigen</a>
          ${S.session?.admin ? html`<a class="menu-link" href="#/beheer">Beheer</a>` : ""}
          <button class="btn" id="logout">Uitloggen</button>
        </div>
      </details>` : ""}`);
  if (!full) return;
  bar.querySelector("#logout").onclick = logout;
  bar.querySelectorAll(".menu-link").forEach((a) => a.addEventListener("click", () => {
    bar.querySelector("details.menu").open = false;
  }));
  bar.querySelectorAll("[data-theme-set]").forEach((b) => b.onclick = () => {
    store.setPref("theme", b.dataset.themeSet);
    applyTheme();
    bar.querySelectorAll("[data-theme-set]").forEach((x) => x.classList.toggle("on", x === b));
  });
  bar.querySelector("details.menu").addEventListener("toggle", (e) => {
    if (e.target.open) updateMenuOffline();
  });
  updateStatus();
}

function applyTheme() {
  if (podiumOpen()) return;
  const t = store.getPrefs().theme;
  if (t) document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
}

function updateStatus() {
  const el = document.getElementById("status");
  if (el) el.textContent = navigator.onLine ? "" : "Offline";
}

async function updateMenuOffline() {
  const el = document.getElementById("menu-offline");
  if (!el || !S.bundle) return;
  const own = spaceItems(S.session.naam).map((it) => it.bestand).filter((b) => b?.id);
  const all = data.allFiles(own);
  const [shell, st] = await Promise.all([data.shellReady(), data.offlineStatus(all)]);
  el.textContent = !shell ? "Nog niet klaar: open de site nog één keer met internet."
    : st.done === st.total ? "Klaar: alles staat op dit apparaat."
    : `App en teksten klaar; ${st.done} van ${plural(st.total, "bestand", "bestanden")} opgeslagen.`;
}

// ---------------------------------------------------------------- routing

function route() {
  if (!S.bundle) return;
  if (S.dirty && location.hash !== S.hash) {
    if (!confirm("Je wijzigingen zijn nog niet opgeslagen. Toch weggaan?")) {
      history.replaceState(null, "", S.hash || "#/agenda");
      return;
    }
    S.dirty = false;
  }
  S.hash = location.hash;
  const [, view = "agenda", a = "", b = "", c = ""] = (location.hash || "#/agenda").split("/");
  const slug = decodeURIComponent(a);
  if (view !== "podium" && podiumOpen()) closePodium();
  if (view !== "beheer") leaveBeheer();
  const nav = { setlist: "setlists", podium: c ? "agenda" : "setlists", song: "songs", lid: "leden",
                "nieuwe-song": "songs", "bewerk-song": "songs", "nieuwe-setlist": "setlists",
                "bewerk-setlist": "setlists", afspraak: "agenda", "nieuwe-afspraak": "agenda",
                "bewerk-afspraak": "agenda" }[view] || view;
  bar.querySelectorAll("[data-nav]").forEach((x) => {
    x.classList.toggle("on", x.dataset.nav === nav);
    if (x.dataset.nav === nav) x.setAttribute("aria-current", "page"); else x.removeAttribute("aria-current");
  });
  const views = {
    agenda: viewAgenda, afspraak: () => viewAfspraak(slug),
    setlists: viewSetlists, setlist: () => viewSetlist(slug), songs: viewSongs,
    song: () => viewSong(slug), kandidaten: viewKandidaten,
    podium: () => viewPodium(slug, Number(b) || 0, decodeURIComponent(c)),
    leden: viewLeden, lid: () => viewLid(slug, decodeURIComponent(b)),
    "nieuwe-song": () => viewSongEditor(""), "bewerk-song": () => viewSongEditor(slug),
    "nieuwe-setlist": () => viewSetlistEditor(""), "bewerk-setlist": () => viewSetlistEditor(slug),
    "nieuwe-afspraak": () => viewAgendaEditor(""), "bewerk-afspraak": () => viewAgendaEditor(slug),
    beheer: viewBeheer, wachtwoord: viewWachtwoord,
  };
  if (!views[view]) return location.replace("#/agenda");
  if (view !== "podium") window.scrollTo(0, 0);
  views[view]();
}

const notFound = (what, back, label) => render(app, html`
  <a class="back" href="${back}">← ${label}</a>
  <p class="empty">${what} niet gevonden. Misschien is hij verwijderd of hernoemd.</p>`);

// ---------------------------------------------------------------- agenda

function viewAgenda() {
  const today = todayIso();
  const filter = store.getPrefs().agendaFilter || "";
  const all = S.bundle.agenda.filter((a) => !filter || a.categorie === filter);
  const upcoming = all.filter((a) => a.datum >= today);
  const past = all.filter((a) => a.datum < today).reverse();
  const none = { "": "Er staat niets in de agenda.", optreden: "Er staan geen optredens gepland.",
                 repetitie: "Er staan geen repetities gepland." }[filter];
  render(app, html`
    <div class="title-row">
      <h2 class="page-title">Agenda</h2>
      <a class="btn sm" href="#/nieuwe-afspraak">+ Nieuw</a>
    </div>
    <div class="seg filter" role="group" aria-label="Wat tonen">
      ${FILTERS.map(([v, t]) => html`<button class="btn sm ${filter === v ? "on" : ""}" data-filter="${v}"
        aria-pressed="${filter === v}">${t}</button>`)}
    </div>
    ${upcoming.length ? html`<div class="list">${upcoming.map(agendaItem)}</div>` : html`<p class="empty">${none}</p>`}
    ${past.length ? html`<h3 class="sub">Eerder</h3><div class="list past">${past.map(agendaItem)}</div>` : ""}`);
  app.querySelectorAll("[data-filter]").forEach((b) => b.onclick = () => {
    store.setPref("agendaFilter", b.dataset.filter);
    viewAgenda();
  });
}

const when = (a) => `${dateLong(a.datum)}${a.tijd ? `, ${a.tijd}` : ""}`;
const songCount = (sl) => sl.sets.reduce((t, set) => t + set.songs.length, 0);

function agendaItem(a) {
  const sl = a.setlist && S.bundle.setlists[a.setlist];
  const year = a.datum.slice(0, 4);
  // the tile shows day and month (and the year when it is not this year); the line below the
  // title only the rest, so it stays short on a phone
  return html`
    <a class="card item agenda-item" href="#/afspraak/${a.slug}" aria-label="${CATEGORY[a.categorie]}: ${
      a.omschrijving}, ${when(a)}">
      <span class="date" aria-hidden="true"><b>${dayNum(a.datum)}</b><small>${monthShort(a.datum)}</small>${
        year !== todayIso().slice(0, 4) ? html`<small class="yr">${year}</small>` : ""}</span>
      <span class="main">
        <span class="badge cat-${a.categorie}">${CATEGORY[a.categorie]}</span>
        <span class="title">${a.omschrijving}</span>
        <span class="note">${[weekday(a.datum) + (a.tijd ? ` ${a.tijd}` : ""), a.locatie].filter(Boolean).join(" · ")}</span>
        ${sl ? html`<span class="meta">Setlist: ${sl.titel} · ${plural(songCount(sl), "song", "songs")}</span>` : ""}
      </span>
    </a>`;
}

function viewAfspraak(slug) {
  const a = S.bundle.agenda.find((x) => x.slug === slug);
  if (!a) return notFound("Afspraak", "#/agenda", "Agenda");
  const sl = a.setlist && S.bundle.setlists[a.setlist];
  render(app, html`
    <a class="back" href="#/agenda">← Agenda</a>
    <p class="eyebrow"><span class="badge cat-${a.categorie}">${CATEGORY[a.categorie]}</span> ${when(a)}</p>
    <h2 class="page-title">${a.omschrijving}</h2>
    ${a.locatie ? html`<p class="note">${a.locatie}</p>` : ""}
    ${a.wacht ? html`<p class="note pending">${PENDING_NOTE}</p>` : ""}
    <div class="actions">
      ${sl ? html`<a class="btn primary" href="#/podium/${sl.slug}/0/${a.slug}">Podiumweergave</a>` : ""}
      ${sl ? offlineButton(sl) : ""}
      <a class="btn" href="#/bewerk-afspraak/${a.slug}">Bewerken</a>
      <span class="note offline" id="offline" role="status"></span>
    </div>
    ${a.notities ? html`<div class="card notes"><span class="label">Notities</span><p>${a.notities}</p></div>` : ""}
    ${sl ? html`
      <div class="sub-head">
        <h3 class="sub">Setlist: ${sl.titel}</h3>
        <a class="btn sm" href="#/setlist/${sl.slug}">Setlist openen</a>
      </div>
      ${setlistBody(sl, a.slug)}`
      : html`<p class="empty">Geen setlist gekoppeld. Kies er een via <a href="#/bewerk-afspraak/${a.slug}">Bewerken</a>.</p>`}`);
  if (sl) wireOffline(sl);
}

// ---------------------------------------------------------------- setlists

function viewSetlists() {
  const today = todayIso();
  const list = Object.values(S.bundle.setlists).sort((x, y) => x.titel.localeCompare(y.titel, "nl"));
  render(app, html`
    <div class="title-row">
      <h2 class="page-title">Setlists</h2>
      <a class="btn sm" href="#/nieuwe-setlist">+ Nieuwe setlist</a>
    </div>
    <p class="note">Songs in sets, klaar voor de podiumweergave. Koppel een setlist aan een optreden of
      repetitie in de agenda.</p>
    ${list.length ? html`<div class="list">${list.map((sl) => {
      const next = usedBy(sl.slug).find((a) => a.datum >= today);
      return html`<a class="card item" href="#/setlist/${sl.slug}">
        <span class="main">
          <span class="title">${sl.titel}</span>
          <span class="note">${plural(sl.sets.length, "set", "sets")} · ${plural(songCount(sl), "song", "songs")} ·
            ${totalDuration(sl.duur_sec)}</span>
          ${next ? html`<span class="meta">Volgende keer: ${next.omschrijving}, ${dateShort(next.datum)}</span>` : ""}
        </span>
      </a>`;
    })}</div>` : html`<p class="empty">Nog geen setlists.</p>`}`);
}

function viewSetlist(slug) {
  const sl = S.bundle.setlists[slug];
  if (!sl) return notFound("Setlist", "#/setlists", "Setlists");
  const uses = usedBy(slug);
  render(app, html`
    <a class="back" href="#/setlists">← Setlists</a>
    <h2 class="page-title">${sl.titel}</h2>
    ${sl.wacht ? html`<p class="note pending">${PENDING_NOTE}</p>` : ""}
    <div class="actions">
      <a class="btn primary" href="#/podium/${sl.slug}/0">Podiumweergave</a>
      ${offlineButton(sl)}
      <a class="btn" href="#/bewerk-setlist/${sl.slug}">Bewerken</a>
      <span class="note offline" id="offline" role="status"></span>
    </div>
    ${uses.length ? html`<p class="note">Gebruikt bij: ${uses.map((a, k) => html`${k ? ", " : ""}<a
      href="#/afspraak/${a.slug}">${a.omschrijving} (${dateShort(a.datum)})</a>`)}</p>` : ""}
    ${sl.notities ? html`<div class="card notes"><span class="label">Notities</span><p>${sl.notities}</p></div>` : ""}
    ${setlistBody(sl)}`);
  wireOffline(sl);
}

// The sets with their songs; ▶ opens the stage view at that song (`from`: the agenda entry).
function setlistBody(sl, from = "") {
  let idx = 0;
  return html`
    <p class="note">Totale duur ${totalDuration(sl.duur_sec)}${sl.duur_onbekend
      ? ` (plus ${plural(sl.duur_onbekend, "song", "songs")} zonder duur)` : ""}</p>
    ${sl.sets.map((set) => html`
      <section class="card set">
        <span class="label">${set.naam} · ${totalDuration(set.duur_sec)}</span>
        <ol class="songlist">${set.songs.map((songSlug, j) => {
          const song = S.bundle.songs[songSlug];
          const i = idx++;
          return html`<li>
            <span class="n">${j + 1}</span>
            <a class="t" href="#/song/${songSlug}">${song.titel}</a>
            <span class="m">${[song.toonsoort, song.tempo, song.duur].filter(Boolean).join(" · ")}</span>
            <a class="btn sm ghost go" href="#/podium/${sl.slug}/${i}${from ? `/${from}` : ""}"
              aria-label="Podiumweergave vanaf ${song.titel}">▶</a>
          </li>`;
        })}</ol>
      </section>`)}`;
}

const setlistPdfs = (sl) => data.setlistFiles(sl, ownFilesFor, S.bundle.songs);

function offlineButton(sl) {
  return setlistPdfs(sl).length ? html`<button class="btn" id="download">Alles downloaden voor offline</button>` : "";
}

function wireOffline(sl) {
  const pdfs = setlistPdfs(sl);
  const status = document.getElementById("offline");
  const show = async () => {
    const [shell, st] = await Promise.all([data.shellReady(), data.offlineStatus(pdfs)]);
    if (!status.isConnected) return;
    status.textContent = shell && st.done === st.total ? "✓ Offline klaar"
      : st.total ? `${st.done} van ${plural(st.total, "bestand", "bestanden")} offline`
      : "Nog niet offline klaar";
  };
  show();
  const btn = document.getElementById("download");
  if (btn) btn.onclick = async () => {
    btn.disabled = true;
    try {
      await data.downloadForOffline(pdfs, (done, total) => {
        status.innerHTML = "";
        const prog = Object.assign(document.createElement("progress"), { max: total, value: done });
        status.append(prog, ` ${done}/${total}`);
      });
      await show();
    } catch (e) {
      status.textContent = `Downloaden mislukt: ${e.message}`;
    } finally {
      btn.disabled = false;
    }
  };
}

function viewPodium(slug, index, from) {
  const sl = S.bundle.setlists[slug];
  if (!sl) return notFound("Setlist", "#/setlists", "Setlists");
  if (podiumOpen()) return;
  const back = from && S.bundle.agenda.some((a) => a.slug === from) ? `#/afspraak/${from}` : `#/setlist/${slug}`;
  if (back.startsWith("#/afspraak/")) viewAfspraak(from); else viewSetlist(slug); // underneath
  openPodium({
    bundle: S.bundle, setlist: sl, index,
    mine: (songSlug) => spaceItems(S.session.naam).filter((it) => it.song === songSlug),
    onIndex: (i) => history.replaceState(null, "", `#/podium/${slug}/${i}${from ? `/${from}` : ""}`),
    onClose: () => {
      if (location.hash.startsWith("#/podium/")) location.hash = back;
    },
  });
}

// ---------------------------------------------------------------- songs

const norm = (s) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

function viewSongs() {
  render(app, html`
    <div class="title-row">
      <h2 class="page-title">Songs</h2>
      <a class="btn sm" href="#/nieuwe-song">+ Nieuwe song</a>
    </div>
    <input class="field search" type="search" id="q" placeholder="Zoek op titel, artiest of tag"
      aria-label="Zoek songs" value="${S.songQuery}" autocomplete="off">
    <div class="card rows" id="songs"></div>`);
  const q = document.getElementById("q");
  q.oninput = () => { S.songQuery = q.value; songRows(); };
  songRows();
}

function songRows() {
  const words = norm(S.songQuery).split(/\s+/).filter(Boolean);
  const songs = Object.values(S.bundle.songs)
    .filter((s) => {
      const hay = norm([s.titel, s.artiest, ...s.tags].join(" "));
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) => a.titel.localeCompare(b.titel, "nl"));
  render(document.getElementById("songs"), songs.length ? html`${songs.map((s) => html`
    <a class="row-item" href="#/song/${s.slug}">
      <span class="main"><span class="title">${s.titel}</span><span class="note">${s.artiest}${
        s.tags.length ? ` · ${s.tags.join(", ")}` : ""}</span></span>
      <span class="meta">${[s.toonsoort, s.tempo && `${s.tempo} bpm`].filter(Boolean).join(" · ")}</span>
    </a>`)}` : html`<p class="empty">Geen songs gevonden.</p>`);
}

function viewSong(slug) {
  const s = S.bundle.songs[slug];
  if (!s) return notFound("Song", "#/songs", "Songs");
  const linked = memberNames().flatMap((n) =>
    spaceItems(n).filter((it) => it.song === slug).map((it) => ({ ...it, eigenaar: n })));
  const facts = [
    s.toonsoort && `Toonsoort ${s.toonsoort}`, s.tempo && `${s.tempo} bpm`, s.duur && `Duur ${s.duur}`,
  ].filter(Boolean);
  render(app, html`
    <a class="back" href="#/songs">← Songs</a>
    <h2 class="page-title">${s.titel}</h2>
    <p class="note">${s.artiest}</p>
    <div class="facts">
      ${facts.map((f) => html`<span class="badge">${f}</span>`)}
      ${s.tags.map((t) => html`<span class="badge tag">${t}</span>`)}
    </div>
    ${s.wacht ? html`<p class="note pending">${PENDING_NOTE}</p>` : ""}
    <div class="actions">
      ${s.partituren.map((p, i) => html`
      <button class="btn ${i === 0 ? "primary" : ""}" data-pdf="${p}">${
        (s.alle || s.partituren).length > 1 ? `Partituur: ${p.replace(/\.pdf$/, "")}` : "Partituur openen"}</button>`)}
      ${(s.verwerkt || []).map((p) => html`<button class="btn" disabled>${p.replace(/\.pdf$/, "")}: wordt verwerkt…</button>`)}
      <a class="btn" href="#/bewerk-song/${slug}">Bewerken</a>
      <span class="note" id="pdf-msg" role="status"></span></div>
    <div class="card lyrics-card">
      ${s.tekst ? html`<div class="lyrics">${lyrics(s.tekst)}</div>` : html`<p class="empty">Nog geen tekst.</p>`}
    </div>
    <div class="sub-head">
      <h3 class="sub">Van bandleden</h3>
      <a class="btn sm" href="#/lid/${encodeURIComponent(S.session.naam)}/${slug}">+ Iets toevoegen</a>
    </div>
    ${linked.length ? html`<div class="list">${linked.map((it) => itemCard(it.eigenaar, it, { owner: true }))}</div>`
      : html`<p class="empty">Nog geen eigen partituren, foto's of notities bij deze song.</p>`}`);
  app.querySelectorAll("[data-pdf]").forEach((b) => b.onclick = () =>
    openFile(() => data.pdfUrl(b.dataset.pdf), document.getElementById("pdf-msg")));
  wireItems(() => viewSong(slug));
}

// Open a decrypted file in a new tab. The tab is opened right away, while we still have the
// tap (popup blockers), and pointed at the file once it is decrypted.
async function openFile(getUrl, msg) {
  const win = window.open("", "_blank");
  msg.textContent = "Laden…";
  try {
    const url = await getUrl();
    msg.textContent = "";
    if (win) win.location.href = url; else location.href = url;
  } catch (e) {
    win?.close();
    msg.textContent = `Kon niet geladen worden: ${e.message}`;
  }
}

// ---------------------------------------------------------------- candidates

function withVotes(k, stemmen) {
  const v = Object.values(stemmen);
  return { ...k, stemmen, telling: { voor: v.filter((x) => x === 1).length,
    neutraal: v.filter((x) => x === 0).length, tegen: v.filter((x) => x === -1).length } };
}

// The candidates from the build, plus our own changes that are not in a build yet.
function kandidaten() {
  const built = Date.parse(S.manifest.build);
  const p = store.getPending();
  const list = S.bundle.kandidaten.map((k) => {
    const pv = p.stemmen[k.slug];
    return pv && pv.at >= built ? withVotes(k, pv.stemmen) : k;
  });
  for (const pk of p.kandidaten) {
    if (pk.at < built || list.some((k) => k.slug === pk.slug)) continue;
    list.unshift(withVotes({ ...pk, nieuw: true }, p.stemmen[pk.slug]?.stemmen || {}));
  }
  // status changes and deletions by the admin, until the build has them
  return list.flatMap((k) => {
    const ps = p.kandstatus[k.slug];
    if (!ps || ps.at < built) return [k];
    return ps.status ? [{ ...k, status: ps.status }] : [];
  });
}

function viewKandidaten() {
  const list = kandidaten();
  const open = list.filter((k) => k.status === "voorgesteld" || k.status === "proberen");
  const done = list.filter((k) => !open.includes(k));
  render(app, html`
    <h2 class="page-title">Kandidaten</h2>
    <details class="card propose" ${S.proposeOpen ? "open" : ""}>
      <summary>Nieuwe kandidaat voorstellen</summary>
      <form id="propose" novalidate>
        <label>Titel <input class="field" name="titel" required maxlength="200" autocomplete="off"></label>
        <label>Artiest <input class="field" name="artiest" required maxlength="200" autocomplete="off"></label>
        <label>Link <span class="opt">(optioneel, bv. YouTube of Spotify)</span>
          <input class="field" name="link" type="url" maxlength="500" placeholder="https://" autocomplete="off"></label>
        <label>Toelichting <span class="opt">(optioneel)</span>
          <textarea class="field" name="toelichting" rows="3" maxlength="2000"></textarea></label>
        <div class="actions">
          <button class="btn primary" type="submit">Voorstellen</button>
          <span class="note" id="propose-msg" role="status"></span>
        </div>
      </form>
    </details>
    ${open.length ? html`<div class="list">${open.map(candidate)}</div>`
      : html`<p class="empty">Geen openstaande kandidaten. Stel er een voor!</p>`}
    ${done.length ? html`<h3 class="sub">Afgerond</h3><div class="list past">${done.map(candidate)}</div>` : ""}`);

  const det = app.querySelector("details.propose");
  det.addEventListener("toggle", () => { S.proposeOpen = det.open; });
  document.getElementById("propose").onsubmit = onPropose;
  app.querySelectorAll("[data-vote]").forEach((b) => b.onclick = () =>
    castVote(b.closest("[data-slug]").dataset.slug, Number(b.dataset.vote)));
  app.querySelectorAll("[data-status]").forEach((sel) => sel.onchange = () =>
    setStatus(sel.closest("[data-slug]").dataset.slug, sel.value));
  app.querySelectorAll("[data-del-cand]").forEach((b) => b.onclick = () =>
    removeCandidate(b.closest("[data-slug]").dataset.slug));
}

// Admin: change a candidate's status or delete it (optimistic, undone when saving fails).
async function changeCandidate(slug, entry, call, done) {
  const before = store.getPending().kandstatus[slug] || null;
  store.setPendingKandidaatStatus(slug, entry);
  viewKandidaten();
  if (!S.session.token) return toast("Testmodus: alleen op dit apparaat bijgewerkt.");
  try {
    await call(() => toast(WAKING, 60_000));
    toast(done);
    scheduleRefresh();
  } catch (e) {
    store.setPendingKandidaatStatus(slug, before);
    if (location.hash.startsWith("#/kandidaten")) viewKandidaten();
    if (e.status === 401) return relogin(e.message);
    toast(`Niet opgeslagen: ${e.message}`);
  }
}

function setStatus(slug, status) {
  changeCandidate(slug, { status }, (w) => api.setKandidaatStatus(S.session.token, slug, status, w), SAVED);
}

function removeCandidate(slug) {
  const k = kandidaten().find((x) => x.slug === slug);
  if (!k || !confirm(`"${k.titel}" en alle stemmen erop verwijderen?`)) return;
  changeCandidate(slug, { status: null }, (w) => api.deleteKandidaat(S.session.token, slug, w),
    "Verwijderd — over een minuut ook voor de anderen.");
}

function candidate(k) {
  const mine = k.stemmen[S.session.naam];
  const canVote = (k.status === "voorgesteld" || k.status === "proberen");
  const byVote = (v) => Object.keys(k.stemmen).filter((n) => k.stemmen[n] === v).sort();
  const who = VOTES.map(([v, e]) => [e, byVote(v)]).filter(([, names]) => names.length)
    .map(([e, names]) => `${e} ${names.join(", ")}`).join("  ·  ");
  return html`
    <article class="card cand" data-slug="${k.slug}">
      <div class="cand-head">
        <h3>${k.titel}</h3>
        <span class="badge status-${k.status}">${STATUS[k.status] || k.status}</span>
      </div>
      <p class="note">${k.artiest} · voorgesteld door ${k.voorgesteld_door}${k.datum ? ` op ${dateShort(k.datum)}` : ""}</p>
      ${k.toelichting ? html`<p class="why">${k.toelichting}</p>` : ""}
      ${k.link ? html`<p><a href="${k.link}" target="_blank" rel="noopener noreferrer">Beluisteren ↗</a></p>` : ""}
      ${canVote ? html`<div class="votes" role="group" aria-label="Jouw stem op ${k.titel}">
        ${VOTES.map(([v, e, label]) => html`<button class="btn sm ${mine === v ? "on" : ""}" data-vote="${v}"
          aria-pressed="${mine === v}" aria-label="${label} (${k.telling[["tegen", "neutraal", "voor"][v + 1]]})">
          <span aria-hidden="true">${e}</span> ${k.telling[["tegen", "neutraal", "voor"][v + 1]]}</button>`)}
      </div>` : html`<p class="note">👍 ${k.telling.voor} · 😐 ${k.telling.neutraal} · 👎 ${k.telling.tegen}</p>`}
      <p class="note who">${who || "Nog geen stemmen."}</p>
      ${k.nieuw ? html`<p class="note">Nieuw: staat over een minuut voor iedereen op de site.</p>` : ""}
      ${S.session.admin ? html`<div class="cand-admin">
        <label class="inline">Status
          <select class="field sm" data-status aria-label="Status van ${k.titel}">
            ${Object.entries(STATUS).map(([v, t]) => html`<option value="${v}" ${k.status === v ? "selected" : ""}>${t}</option>`)}
          </select></label>
        <button class="btn sm danger" data-del-cand>Verwijderen</button>
      </div>` : ""}
    </article>`;
}

async function castVote(slug, stem) {
  const k = kandidaten().find((x) => x.slug === slug);
  if (!k) return;
  const before = store.getPending().stemmen[slug] || null;
  store.addPendingVotes(slug, { ...k.stemmen, [S.session.naam]: stem });
  viewKandidaten();
  if (!S.session.token) return toast("Testmodus: je stem is alleen op dit apparaat bijgewerkt.");
  try {
    const res = await api.vote(S.session.token, slug, stem, () => toast(WAKING, 60_000));
    store.addPendingVotes(slug, res.stemmen);
    if (location.hash.startsWith("#/kandidaten")) viewKandidaten();
    toast(SAVED);
    scheduleRefresh();
  } catch (e) {
    store.setPendingVotes(slug, before);
    if (location.hash.startsWith("#/kandidaten")) viewKandidaten();
    if (e.status === 401) return relogin(e.message);
    toast(`Niet opgeslagen: ${e.message}`);
  }
}

function slugify(s) {
  return norm(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "kandidaat";
}

async function onPropose(e) {
  e.preventDefault();
  const form = e.target;
  const msg = document.getElementById("propose-msg");
  const f = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v).trim()]));
  if (!f.titel || !f.artiest) return void (msg.textContent = "Vul in elk geval de titel en de artiest in.");
  if (f.link && !/^https?:\/\/\S+$/i.test(f.link)) {
    return void (msg.textContent = "De link moet beginnen met https:// (of http://).");
  }
  const voorstel = { titel: f.titel, artiest: f.artiest };
  if (f.link) voorstel.link = f.link;
  if (f.toelichting) voorstel.toelichting = f.toelichting;

  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  msg.textContent = "Opslaan…";
  try {
    let k;
    if (S.session.token) {
      const res = await api.propose(S.session.token, voorstel, () => { msg.textContent = WAKING; });
      k = res.kandidaat;
    } else {
      k = { ...voorstel, slug: slugify(f.titel), voorgesteld_door: S.session.naam, datum: todayIso(),
            status: "voorgesteld", toelichting: f.toelichting || "" };
    }
    store.addPendingKandidaat(k);
    scheduleRefresh();
    S.proposeOpen = false;
    viewKandidaten();
    toast(S.session.token ? SAVED : "Testmodus: het voorstel staat alleen op dit apparaat.");
  } catch (err) {
    button.disabled = false;
    msg.textContent = `Niet opgeslagen: ${err.message}`;
    if (err.status === 401) relogin(err.message);
  }
}

// ---------------------------------------------------------------- personal spaces

// Everyone with something in their space, plus yourself; you first.
function memberNames() {
  const me = S.session.naam;
  const names = new Set([...Object.keys(S.bundle.persoonlijk || {}), me]);
  return [...names].sort((a, b) => (b === me) - (a === me) || a.localeCompare(b, "nl"));
}

// The items of a member from the build; for yourself merged with changes not yet built.
function spaceItems(naam) {
  let items = (S.bundle.persoonlijk?.[naam] || []).map((it) => ({ ...it }));
  if (naam !== S.session.naam) return items;
  const built = Date.parse(S.manifest.build);
  const p = store.getPending().persoonlijk;
  items = items.map((it) => {
    const e = p.edit[it.slug];
    return e && e.at >= built ? { ...it, titel: e.titel, song: e.song, tekst: e.tekst, wacht: true } : it;
  });
  for (const a of p.add) {
    if (a.at >= built && !items.some((it) => it.slug === a.slug)) items.push({ ...a, wacht: true });
  }
  items = items.filter((it) => !(p.del[it.slug]?.at >= built));
  return items.sort((a, b) => b.datum.localeCompare(a.datum) || a.titel.localeCompare(b.titel, "nl"));
}

const ownFilesFor = (songSlug) => spaceItems(S.session.naam)
  .filter((it) => it.song === songSlug && it.bestand?.id).map((it) => it.bestand);

function viewLeden() {
  const me = S.session.naam;
  render(app, html`
    <h2 class="page-title">Leden</h2>
    <p class="note">Ieders eigen partituren, foto's en notities. Iedereen kan alles bekijken; alleen
      de eigenaar kan iets toevoegen of wijzigen.</p>
    <div class="list">${memberNames().map((n) => {
      const items = spaceItems(n);
      return html`<a class="card item" href="#/lid/${encodeURIComponent(n)}">
        <span class="main">
          <span class="title">${n === me ? "Mijn map" : n}</span>
          <span class="note">${items.length
            ? `${plural(items.length, "item", "items")} · laatst ${dateShort(items[0].datum)}`
            : n === me ? "Nog leeg: voeg je eerste partituur, foto of notitie toe" : "Nog niets gedeeld"}</span>
        </span>
      </a>`;
    })}</div>`);
}

function songOptions(selected) {
  const songs = Object.values(S.bundle.songs).sort((a, b) => a.titel.localeCompare(b.titel, "nl"));
  return html`<option value="">Geen song</option>${songs.map((s) =>
    html`<option value="${s.slug}" ${s.slug === selected ? "selected" : ""}>${s.titel}</option>`)}`;
}

function viewLid(naam, songParam = "") {
  const own = naam === S.session.naam;
  const items = spaceItems(naam);
  if (!own && !items.length) return notFound("Bandlid", "#/leden", "Leden");
  const song = S.bundle.songs[songParam] ? songParam : "";
  render(app, html`
    <a class="back" href="#/leden">← Leden</a>
    <h2 class="page-title">${own ? "Mijn map" : naam}</h2>
    ${own ? html`
      <details class="card propose" ${song || !items.length ? "open" : ""}>
        <summary>Iets toevoegen</summary>
        <form id="add-item" novalidate>
          <label>Titel <input class="field" name="titel" required maxlength="200" autocomplete="off"
            value="${song ? S.bundle.songs[song].titel : ""}"></label>
          <label>Song <span class="opt">(optioneel)</span>
            <select class="field" name="song">${songOptions(song)}</select></label>
          <label>Bestand <span class="opt">(optioneel: pdf of foto, max. 10 MB)</span>
            <input class="field" type="file" name="bestand" accept="application/pdf,image/*"></label>
          <label>Notitie <span class="opt">(optioneel; akkoorden tussen [ ] of op een eigen regel boven de woorden, zoals bij de teksten)</span>
            <textarea class="field" name="tekst" rows="4" maxlength="20000"></textarea></label>
          <div class="actions">
            <button class="btn primary" type="submit">Opslaan</button>
            <span class="note" id="add-msg" role="status"></span>
          </div>
        </form>
      </details>` : ""}
    ${items.length ? html`<div class="list">${items.map((it) => itemCard(naam, it, { song: true }))}</div>`
      : html`<p class="empty">Nog niets in je map.</p>`}`);
  if (own) document.getElementById("add-item").onsubmit = onAddItem;
  wireItems(() => viewLid(naam));
}

function itemCard(naam, it, { song = false, owner = false } = {}) {
  const own = naam === S.session.naam;
  const linkedSong = it.song && S.bundle.songs[it.song];
  const meta = [
    owner ? html`<a href="#/lid/${encodeURIComponent(naam)}">${own ? "Jij" : naam}</a>` : null,
    song && linkedSong ? html`bij <a href="#/song/${it.song}">${linkedSong.titel}</a>` : null,
    it.datum ? dateShort(it.datum) : null,
  ].filter(Boolean);
  return html`
    <article class="card space-item" data-owner="${naam}" data-slug="${it.slug}">
      <div class="cand-head">
        <h3>${it.titel}</h3>
        ${it.bestand ? html`<span class="badge">${TYPE_LABEL[it.bestand.type] || "Bestand"}</span>` : ""}
      </div>
      <p class="note">${meta.map((m, k) => html`${k ? " · " : ""}${m}`)}</p>
      ${it.tekst ? html`<div class="lyrics item-text">${lyrics(it.tekst)}</div>` : ""}
      <div class="actions">
        ${it.bestand ? it.bestand.id
          ? html`<button class="btn sm primary" data-file>${it.bestand.type === "pdf" ? "Pdf openen" : "Foto bekijken"}</button>`
          : html`<span class="note">Bestand wordt verwerkt…</span>` : ""}
        ${own ? html`<button class="btn sm" data-edit>Bewerken</button>
          <button class="btn sm ghost" data-del>Verwijderen</button>` : ""}
        <span class="note" data-msg role="status"></span>
      </div>
      ${it.wacht ? html`<p class="note">Opgeslagen — staat over een minuut voor iedereen op de site.</p>` : ""}
    </article>`;
}

// Buttons on item cards; `again` renders the current page anew.
function wireItems(again) {
  const find = (card) => spaceItems(card.dataset.owner).find((it) => it.slug === card.dataset.slug);
  app.querySelectorAll(".space-item").forEach((card) => {
    const msg = card.querySelector("[data-msg]");
    const file = card.querySelector("[data-file]");
    if (file) file.onclick = () => openFile(() => data.fileUrl(find(card).bestand), msg);
    const edit = card.querySelector("[data-edit]");
    if (edit) edit.onclick = () => editForm(card, find(card), again);
    const del = card.querySelector("[data-del]");
    if (del) del.onclick = () => removeItem(find(card), msg, again);
  });
}

function needToken() {
  if (S.session.token) return false;
  toast("Testmodus: wijzigingen in je map staan alleen op dit apparaat.");
  return true;
}

function handleSaveError(err, msg) {
  msg.textContent = `Niet opgeslagen: ${err.message}`;
  if (err.status === 401) relogin(err.message);
}

async function onAddItem(e) {
  e.preventDefault();
  const form = e.target;
  const msg = document.getElementById("add-msg");
  const titel = form.titel.value.trim();
  const tekst = form.tekst.value.trim();
  const song = form.song.value || null;
  const file = form.bestand.files[0];
  if (!titel) return void (msg.textContent = "Geef het een titel.");
  if (!file && !tekst) return void (msg.textContent = "Voeg een bestand of een notitie toe (of allebei).");

  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  try {
    let bestand = null;
    if (file) {
      msg.textContent = "Bestand voorbereiden…";
      bestand = await prepareFile(file);
    }
    let item;
    if (needToken()) {
      item = { slug: slugify(titel), titel, song, tekst, datum: todayIso(),
               bestand: bestand && { naam: `${slugify(titel)}.${bestand.type}`, type: bestand.type } };
    } else {
      msg.textContent = bestand ? `Uploaden (${Math.ceil(bestand.size / 1024)} kB)…` : "Opslaan…";
      const body = { titel, song, tekst };
      if (bestand) body.bestand = { data: bestand.data };
      item = (await api.addItem(S.session.token, body, () => { msg.textContent = WAKING; })).item;
      toast(SAVED);
    }
    store.addPendingItem(item);
    scheduleRefresh();
    viewLid(S.session.naam);
  } catch (err) {
    button.disabled = false;
    if (err instanceof FileError) msg.textContent = err.message;
    else handleSaveError(err, msg);
  }
}

function editForm(card, it, again) {
  render(card, html`
    <form class="edit-item" novalidate>
      <label>Titel <input class="field" name="titel" required maxlength="200" value="${it.titel}"></label>
      <label>Song <span class="opt">(optioneel)</span>
        <select class="field" name="song">${songOptions(it.song || "")}</select></label>
      <label>Notitie <span class="opt">${it.bestand ? "(optioneel)" : ""}</span>
        <textarea class="field" name="tekst" rows="5" maxlength="20000">${it.tekst || ""}</textarea></label>
      ${it.bestand ? html`<p class="note">Het bestand blijft hetzelfde. Een ander bestand? Verwijder dit item
        en voeg een nieuw toe.</p>` : ""}
      <div class="actions">
        <button class="btn primary" type="submit">Opslaan</button>
        <button class="btn" type="button" data-cancel>Annuleren</button>
        <span class="note" data-msg role="status"></span>
      </div>
    </form>`);
  const form = card.querySelector("form");
  form.titel.focus();
  form.querySelector("[data-cancel]").onclick = again;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const msg = form.querySelector("[data-msg]");
    const body = { titel: form.titel.value.trim(), song: form.song.value || null, tekst: form.tekst.value.trim() };
    if (!body.titel) return void (msg.textContent = "Geef het een titel.");
    if (!it.bestand && !body.tekst) return void (msg.textContent = "Een item zonder bestand heeft een notitie nodig.");
    form.querySelector("button[type=submit]").disabled = true;
    msg.textContent = "Opslaan…";
    try {
      if (!needToken()) {
        await api.editItem(S.session.token, it.slug, body, () => { msg.textContent = WAKING; });
        toast(SAVED);
      }
      store.editPendingItem({ slug: it.slug, ...body });
      scheduleRefresh();
      again();
    } catch (err) {
      form.querySelector("button[type=submit]").disabled = false;
      handleSaveError(err, msg);
    }
  };
}

async function removeItem(it, msg, again) {
  if (!confirm(`"${it.titel}" verwijderen?${it.bestand ? " Het bestand gaat ook weg." : ""}`)) return;
  msg.textContent = "Verwijderen…";
  try {
    if (!needToken()) {
      await api.deleteItem(S.session.token, it.slug, () => { msg.textContent = WAKING; });
      toast("Verwijderd — over een minuut ook voor de anderen.");
    }
    store.deletePendingItem(it.slug);
    scheduleRefresh();
    again();
  } catch (err) {
    handleSaveError(err, msg);
  }
}

// ---------------------------------------------------------------- login, errors

function showLogin(message = "") {
  showBar(false);
  render(app, html`
    <div class="login">
      <form class="card login-card" id="login">
        <h2>Inloggen</h2>
        <p class="note">Eén keer per apparaat. Daarna werkt de site meteen, ook zonder internet.</p>
        <label>Naam <input class="field" name="username" autocomplete="username" required
          autocapitalize="words" spellcheck="false"></label>
        <label>Wachtwoord <input class="field" name="password" type="password"
          autocomplete="current-password" required></label>
        <button class="btn primary" type="submit">Inloggen</button>
        <p class="note msg" id="login-msg" role="status">${message}</p>
      </form>
    </div>`);
  const form = document.getElementById("login");
  const msg = document.getElementById("login-msg");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const naam = form.username.value.trim();
    const wachtwoord = form.password.value;
    if (!naam || !wachtwoord) return void (msg.textContent = "Vul je naam en wachtwoord in.");
    const button = form.querySelector("button");
    button.disabled = true;
    msg.textContent = "Inloggen…";
    try {
      const res = await api.login(naam, wachtwoord, () => { msg.textContent = WAKING; });
      if (!store.setSession(res)) {
        msg.textContent = "Ingelogd, maar deze browser kan niets bewaren (privémodus?). Je moet elke keer opnieuw inloggen.";
      }
      S.session = { key: res.key, kid: res.kid, token: res.token, naam: res.naam };
      await loadContent();
    } catch (err) {
      button.disabled = false;
      msg.textContent = err.message;
    }
  };
  form.username.focus();
}

function showError(message) {
  render(app, html`
    <div class="card error">
      <h2>Kon de site niet laden</h2>
      <p>${message}</p>
      <button class="btn primary" id="retry">Opnieuw proberen</button>
    </div>`);
  document.getElementById("retry").onclick = loadContent;
}

initEditors({
  S, app, notFound, relogin, refreshed, slugify, usesOf, usedBy, setDirty, saved: SAVED, waking: WAKING,
});
initBeheer({ S, app, relogin, waking: WAKING });
boot();
