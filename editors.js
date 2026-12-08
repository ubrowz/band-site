// Adding, editing and deleting songs (with the band's sheet music), setlists and agenda entries.
// Every band member may do this; band-api turns each change into a commit in band-src.
//
// Edits send the version ("versie") the page was showing; when someone else changed the song or
// setlist in the meantime, the server refuses and nothing is overwritten.
import * as api from "./api.js";
import * as store from "./store.js";
import { dateLong, html, plural, render, toast, totalDuration } from "./ui.js";
import { FileError, prepareFile } from "./upload.js";

let C; // context from app.js: {S, app, notFound, relogin, refreshed, slugify, usesOf, usedBy, setDirty,
       //                     saved, waking}

export function initEditors(ctx) {
  C = ctx;
}

const KEY_RE = /^[A-G](#|b)?m?$/;
const DUUR_RE = /^\d{1,2}:[0-5]\d$/;
const songsSorted = () =>
  Object.values(C.S.bundle.songs).sort((a, b) => a.titel.localeCompare(b.titel, "nl"));

function fail(err, msg, button) {
  if (button) button.disabled = false;
  msg.textContent = err instanceof FileError ? err.message : `Niet opgeslagen: ${err.message}`;
  if (err.status === 401) C.relogin(err.message);
}

// The fields of a song as the server stores them (without what the build adds).
const songFields = (s) => ({
  slug: s.slug, titel: s.titel, artiest: s.artiest, toonsoort: s.toonsoort ?? null, tempo: s.tempo ?? null,
  duur: s.duur ?? null, tags: s.tags || [], tekst: s.tekst || "", partituren: s.alle || s.partituren || [],
  versie: s.versie,
});

// Keep the result and show it everywhere (until the next build has it).
function keepSong(slug, song) {
  store.setPendingSong(slug, song);
  C.refreshed();
}

function keepSetlist(slug, setlist) {
  store.setPendingSetlist(slug, setlist);
  C.refreshed();
}

// Typing every form change marks the page as unsaved, so leaving it asks first.
// An old validation message disappears as soon as something changes.
function trackDirty(form) {
  C.setDirty(false);
  const changed = () => {
    C.setDirty(true);
    const msg = form.querySelector(".actions [role=status]");
    if (msg && !form.querySelector("button[type=submit]").disabled) msg.textContent = "";
  };
  form.addEventListener("input", changed);
  form.addEventListener("change", changed);
}

// ---------------------------------------------------------------- songs

function normKey(v) {
  v = v.trim().replace("♯", "#").replace("♭", "b");
  return v ? v[0].toUpperCase() + v.slice(1) : "";
}

export function viewSongEditor(slug) {
  const { S, app } = C;
  const song = slug ? S.bundle.songs[slug] : null;
  if (slug && !song) return C.notFound("Song", "#/songs", "Songs");
  const back = slug ? `#/song/${slug}` : "#/songs";
  const v = song || { titel: "", artiest: "", tags: [], tekst: "" };
  render(app, html`
    <a class="back" href="${back}">← ${slug ? song.titel : "Songs"}</a>
    <h2 class="page-title">${slug ? "Song bewerken" : "Nieuwe song"}</h2>
    <form class="card editor" id="song-form" novalidate>
      <label>Titel <input class="field" name="titel" required maxlength="200" autocomplete="off"
        value="${v.titel}"></label>
      <label>Artiest <input class="field" name="artiest" required maxlength="200" autocomplete="off"
        value="${v.artiest}"></label>
      <div class="three">
        <label>Toonsoort <span class="opt">(bv. C, F#, Bb, Am)</span>
          <input class="field" name="toonsoort" maxlength="4" autocomplete="off" autocapitalize="characters"
            spellcheck="false" value="${v.toonsoort || ""}"></label>
        <label>Tempo <span class="opt">(bpm)</span>
          <input class="field" name="tempo" type="number" inputmode="numeric" min="20" max="400"
            value="${v.tempo || ""}"></label>
        <label>Duur <span class="opt">(m:ss)</span>
          <input class="field" name="duur" maxlength="5" placeholder="3:30" autocomplete="off"
            value="${v.duur || ""}"></label>
      </div>
      <label>Tags <span class="opt">(optioneel, met komma's ertussen: swing, rustig)</span>
        <input class="field" name="tags" maxlength="400" autocomplete="off" value="${v.tags.join(", ")}"></label>
      <label>Tekst <span class="opt">(optioneel; akkoorden tussen blokhaken vóór de lettergreep:
        <code>[C]Fly me to the [Am]moon</code>, of akkoorden op een eigen regel boven de woorden (met
        spaties uitgelijnd, zoals op akkoordensites); onderdelen op een eigen regel: <code>[Intro]</code>,
        <code>[Refrein]</code>)</span>
        <textarea class="field lyrics-input" name="tekst" rows="14" maxlength="20000"
          spellcheck="false">${v.tekst || ""}</textarea></label>
      <label>${slug ? "Partituur toevoegen" : "Partituur"} <span class="opt">(optioneel: pdf, max. 10 MB)</span>
        <input class="field" type="file" name="pdf" accept="application/pdf,.pdf"></label>
      <div class="actions">
        <button class="btn primary" type="submit">Opslaan</button>
        <a class="btn" href="${back}">Annuleren</a>
        <span class="note" id="song-msg" role="status"></span>
      </div>
    </form>
    ${slug ? html`
      <section class="card editor-extra" id="sheets"></section>
      <section class="danger-zone">
        <button class="btn ghost danger" id="del-song">Song verwijderen</button>
        <span class="note" id="del-msg" role="status"></span>
      </section>` : ""}`);

  // the version this page started from; our own sheet changes move it along
  let versie = song?.versie;
  const form = document.getElementById("song-form");
  trackDirty(form);
  if (!slug) form.titel.focus();
  form.onsubmit = (e) => saveSong(e, slug, () => versie);
  if (slug) {
    const sheets = () => renderSheets(slug, (nv) => { versie = nv; }, sheets);
    sheets();
    document.getElementById("del-song").onclick = () => removeSong(slug);
  }
}

function readSong(form, msg) {
  const f = (n) => form[n].value.trim();
  const toonsoort = normKey(f("toonsoort"));
  const duur = f("duur").replace(".", ":");
  const tempo = f("tempo") ? Number(f("tempo")) : null;
  const say = (m) => { msg.textContent = m; return null; };
  if (!f("titel") || !f("artiest")) return say("Vul in elk geval de titel en de artiest in.");
  if (toonsoort && !KEY_RE.test(toonsoort)) return say("Toonsoort zoals C, F#, Bb, Am of C#m.");
  if (tempo !== null && !(Number.isInteger(tempo) && tempo >= 20 && tempo <= 400)) {
    return say("Tempo is een heel getal tussen 20 en 400.");
  }
  if (duur && !DUUR_RE.test(duur)) return say("Duur in minuten en seconden, bv. 3:30.");
  const tags = [...new Set(f("tags").split(",").map((t) => t.trim()).filter(Boolean))];
  if (tags.some((t) => t.length > 40)) return say("Een tag mag hooguit 40 tekens zijn.");
  return { titel: f("titel"), artiest: f("artiest"), toonsoort: toonsoort || null, tempo, duur: duur || null,
           tags, tekst: form.tekst.value.replace(/\s+$/, "") || null };
}

async function readPdf(file) {
  if (!file) return null;
  if (!(file.type === "application/pdf" || /\.pdf$/i.test(file.name))) {
    throw new FileError("Een partituur moet een pdf-bestand zijn.");
  }
  return prepareFile(file);
}

async function saveSong(e, slug, versie) {
  e.preventDefault();
  const { S } = C;
  const form = e.target;
  const msg = document.getElementById("song-msg");
  const body = readSong(form, msg);
  if (!body) return;
  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  let saved = null;
  try {
    const pdf = await readPdf(form.pdf.files[0]);
    if (!S.session.token) { // test mode (local, without the server)
      const s = slug || C.slugify(body.titel);
      keepSong(s, { ...songFields(S.bundle.songs[s] || { partituren: [] }), ...body, slug: s });
      if (pdf) toast("Testmode: de partituur wordt niet bewaard.");
      C.setDirty(false);
      location.hash = `#/song/${s}`;
      return;
    }
    msg.textContent = "Opslaan…";
    const res = slug
      ? await api.editSong(S.session.token, slug, { ...body, versie: versie() }, () => { msg.textContent = C.waking; })
      : await api.addSong(S.session.token, body, () => { msg.textContent = C.waking; });
    saved = res;
    keepSong(res.slug, res.song);
    if (pdf) {
      msg.textContent = `Partituur uploaden (${Math.ceil(pdf.size / 1024)} kB)…`;
      const r = await api.addSheet(S.session.token, res.slug, pdf.data, () => { msg.textContent = C.waking; });
      keepSong(res.slug, { ...res.song, partituren: r.partituren, versie: r.versie });
    }
    toast(C.saved);
    C.setDirty(false);
    location.hash = `#/song/${res.slug}`;
  } catch (err) {
    if (saved) { // the song is saved, only the sheet failed: continue on the song's own editor
      C.setDirty(false);
      toast(`Song opgeslagen, maar de partituur niet: ${err.message}`, 10_000);
      if (!slug) location.hash = `#/bewerk-song/${saved.slug}`;
      else viewSongEditor(slug);
      return;
    }
    fail(err, msg, button);
  }
}

function renderSheets(slug, setVersie, again) {
  const { S } = C;
  const el = document.getElementById("sheets");
  const song = S.bundle.songs[slug];
  const all = song.alle || song.partituren;
  render(el, html`
    <span class="label">Partituren</span>
    ${all.length ? html`<ul class="sheet-list">${all.map((name) => html`
      <li><span class="t">${name}</span>
        ${song.verwerkt?.includes(name) ? html`<span class="note">wordt verwerkt…</span>` : ""}
        <button class="btn sm ghost" type="button" data-name="${name}">Verwijderen</button></li>`)}</ul>`
      : html`<p class="note">Nog geen partituren. Voeg er een toe met het veld hierboven.</p>`}
    <span class="note" id="sheet-msg" role="status"></span>`);
  el.querySelectorAll("[data-name]").forEach((b) => b.onclick = async () => {
    const name = b.dataset.name;
    const msg = document.getElementById("sheet-msg");
    if (!confirm(`Partituur "${name}" verwijderen?`)) return;
    b.disabled = true;
    msg.textContent = "Verwijderen…";
    try {
      const current = songFields(S.bundle.songs[slug]);
      if (!S.session.token) {
        keepSong(slug, { ...current, partituren: current.partituren.filter((x) => x !== name) });
      } else {
        const r = await api.deleteSheet(S.session.token, slug, name, () => { msg.textContent = C.waking; });
        keepSong(slug, { ...current, partituren: r.partituren, versie: r.versie });
        setVersie(r.versie);
        toast("Verwijderd — over een minuut ook voor de anderen.");
      }
      again();
    } catch (err) {
      fail(err, msg, b);
    }
  });
}

async function removeSong(slug) {
  const { S } = C;
  const song = S.bundle.songs[slug];
  const msg = document.getElementById("del-msg");
  const used = C.usesOf(slug);
  if (used.length) {
    msg.textContent = `Deze song wordt nog gebruikt in: ${used.join("; ")}. Haal hem daar eerst weg.`;
    return;
  }
  const n = (song.alle || song.partituren).length;
  if (!confirm(`"${song.titel}" verwijderen?${n ? ` De ${n === 1 ? "partituur gaat" : "partituren gaan"} ook weg.` : ""}`)) return;
  msg.textContent = "Verwijderen…";
  try {
    if (S.session.token) {
      await api.deleteSong(S.session.token, slug, song.versie, () => { msg.textContent = C.waking; });
      toast("Verwijderd — over een minuut ook voor de anderen.");
    }
    keepSong(slug, null);
    C.setDirty(false);
    location.hash = "#/songs";
  } catch (err) {
    fail(err, msg);
  }
}

// ---------------------------------------------------------------- setlists

export function viewSetlistEditor(slug) {
  const { S, app } = C;
  const s = slug ? S.bundle.setlists[slug] : null;
  if (slug && !s) return C.notFound("Setlist", "#/setlists", "Setlists");
  const back = slug ? `#/setlist/${slug}` : "#/setlists";
  if (!Object.keys(S.bundle.songs).length) {
    return render(app, html`
      <a class="back" href="${back}">← Setlists</a>
      <h2 class="page-title">Nieuwe setlist</h2>
      <p class="empty">Er zijn nog geen songs. Voeg eerst songs toe onder
        <a href="#/nieuwe-song">Songs → Nieuwe song</a>.</p>`);
  }
  const draft = s
    ? { sets: s.sets.map((x) => ({ naam: x.naam, songs: [...x.songs] })) }
    : { sets: [{ naam: "Set 1", songs: [] }] };
  render(app, html`
    <a class="back" href="${back}">← ${s ? s.titel : "Setlists"}</a>
    <h2 class="page-title">${s ? "Setlist bewerken" : "Nieuwe setlist"}</h2>
    <form class="editor" id="setlist-form" novalidate>
      <div class="card editor-fields">
        <label>Naam <span class="opt">(bv. lange avond, akoestisch, bruiloft)</span>
          <input class="field" name="titel" required maxlength="200" autocomplete="off" value="${s?.titel || ""}"></label>
        <label>Notities <span class="opt">(optioneel)</span>
          <textarea class="field" name="notities" rows="2" maxlength="20000">${s?.notities || ""}</textarea></label>
      </div>
      <p class="note" id="total" aria-live="polite"></p>
      <div id="sets"></div>
      <button class="btn" type="button" id="add-set">+ Set toevoegen</button>
      <div class="actions sticky-actions">
        <button class="btn primary" type="submit">Opslaan</button>
        <a class="btn" href="${back}">Annuleren</a>
        <span class="note" id="setlist-msg" role="status"></span>
      </div>
    </form>
    ${s ? html`<section class="danger-zone">
      <button class="btn ghost danger" id="del-setlist">Setlist verwijderen</button>
      <span class="note" id="del-msg" role="status"></span>
    </section>` : ""}`);

  const form = document.getElementById("setlist-form");
  trackDirty(form);
  const redraw = (focus) => {
    renderSets(draft, redraw);
    C.setDirty(true);
    document.getElementById("setlist-msg").textContent = "";
    if (focus) document.querySelector(focus)?.focus();
  };
  renderSets(draft, redraw);
  document.getElementById("add-set").onclick = () => {
    draft.sets.push({ naam: `Set ${draft.sets.length + 1}`, songs: [] });
    redraw(`[data-set="${draft.sets.length - 1}"] [data-add]`);
  };
  form.onsubmit = (e) => saveSetlist(e, s, draft);
  if (!s) form.titel.focus();
  if (s) document.getElementById("del-setlist").onclick = () => removeSetlist(s);
}

function durations(songs) {
  const d = songs.map((x) => C.S.bundle.songs[x]?.duur_sec);
  return { sec: d.reduce((t, x) => t + (x || 0), 0), unknown: d.filter((x) => !x).length };
}

function renderSets(draft, redraw) {
  const { S } = C;
  const sets = draft.sets;
  const songs = songsSorted();
  const chosen = new Map(); // slug -> name of the first set it is in
  sets.forEach((set) => set.songs.forEach((x) => { if (!chosen.has(x)) chosen.set(x, set.naam); }));
  const all = durations(sets.flatMap((x) => x.songs));
  document.getElementById("total").textContent = `Totale duur ${totalDuration(all.sec)}${all.unknown
    ? ` (plus ${plural(all.unknown, "song", "songs")} zonder duur)` : ""}`;

  render(document.getElementById("sets"), html`${sets.map((set, i) => html`
    <section class="card set set-edit" data-set="${i}">
      <div class="set-head">
        <input class="field" data-naam maxlength="60" value="${set.naam}" aria-label="Naam van set ${i + 1}">
        <span class="meta">${totalDuration(durations(set.songs).sec)}</span>
        ${sets.length > 1 ? html`<button class="btn sm ghost" type="button" data-del-set>Set verwijderen</button>` : ""}
      </div>
      ${set.songs.length ? html`<ol class="songlist edit-songs">${set.songs.map((x, j) => {
        const song = S.bundle.songs[x];
        return html`<li data-j="${j}">
          <span class="n">${j + 1}</span>
          <span class="t">${song ? song.titel : x}</span>
          <span class="tools">
            <button class="btn sm ghost" type="button" data-up ${j === 0 ? "disabled" : ""}
              aria-label="${song?.titel} omhoog">▲</button>
            <button class="btn sm ghost" type="button" data-down ${j === set.songs.length - 1 ? "disabled" : ""}
              aria-label="${song?.titel} omlaag">▼</button>
            ${sets.length > 1 ? html`<select class="field move" data-move aria-label="${song?.titel} naar andere set">
              <option value="">Naar…</option>${sets.map((o, k) => k === i ? "" :
                html`<option value="${k}">${o.naam || `Set ${k + 1}`}</option>`)}</select>` : ""}
            <button class="btn sm ghost" type="button" data-remove aria-label="${song?.titel} uit de set halen">✕</button>
          </span>
        </li>`;
      })}</ol>` : html`<p class="note">Nog geen songs in deze set.</p>`}
      <select class="field add-song" data-add aria-label="Song toevoegen aan ${set.naam}">
        <option value="">+ Song toevoegen…</option>
        ${songs.map((x) => html`<option value="${x.slug}">${x.titel}${
          chosen.has(x.slug) ? ` (staat al in ${chosen.get(x.slug)})` : ""}</option>`)}
      </select>
    </section>`)}`);

  const box = document.getElementById("sets");
  box.querySelectorAll("[data-set]").forEach((sec) => {
    const i = Number(sec.dataset.set);
    const list = sets[i].songs;
    const at = (el) => Number(el.closest("li").dataset.j);
    const sel = (k, j, what) => `[data-set="${k}"] li[data-j="${j}"] [data-${what}]`;
    sec.querySelector("[data-naam]").oninput = (e) => {
      sets[i].naam = e.target.value;
      // keep the "Naar…" choices and labels in step without redrawing this input
      box.querySelectorAll(`[data-move] option[value="${i}"]`).forEach((o) => { o.textContent = e.target.value || `Set ${i + 1}`; });
    };
    sec.querySelectorAll("[data-up]").forEach((b) => b.onclick = () => {
      const j = at(b);
      [list[j - 1], list[j]] = [list[j], list[j - 1]];
      redraw(j - 1 === 0 ? sel(i, 0, "down") : sel(i, j - 1, "up"));
    });
    sec.querySelectorAll("[data-down]").forEach((b) => b.onclick = () => {
      const j = at(b);
      [list[j + 1], list[j]] = [list[j], list[j + 1]];
      redraw(j + 1 === list.length - 1 ? sel(i, j + 1, "up") : sel(i, j + 1, "down"));
    });
    sec.querySelectorAll("[data-remove]").forEach((b) => b.onclick = () => {
      const j = at(b);
      list.splice(j, 1);
      redraw(list.length ? sel(i, Math.min(j, list.length - 1), "remove") : `[data-set="${i}"] [data-add]`);
    });
    sec.querySelectorAll("[data-move]").forEach((m) => m.onchange = () => {
      if (m.value === "") return;
      const k = Number(m.value);
      const [x] = list.splice(at(m), 1);
      sets[k].songs.push(x);
      redraw(sel(k, sets[k].songs.length - 1, "up"));
      toast(`Verplaatst naar ${sets[k].naam || `set ${k + 1}`}.`, 2500);
    });
    sec.querySelector("[data-add]").onchange = (e) => {
      if (!e.target.value) return;
      list.push(e.target.value);
      redraw(`[data-set="${i}"] [data-add]`);
    };
    const del = sec.querySelector("[data-del-set]");
    if (del) del.onclick = () => {
      if (list.length && !confirm(`"${sets[i].naam}" met ${plural(list.length, "song", "songs")} verwijderen?`)) return;
      sets.splice(i, 1);
      redraw();
    };
  });
}

async function saveSetlist(e, s, draft) {
  e.preventDefault();
  const { S } = C;
  const form = e.target;
  const msg = document.getElementById("setlist-msg");
  const say = (m) => { msg.textContent = m; };
  const titel = form.titel.value.trim();
  if (!titel) return say("Geef de setlist een naam.");
  const sets = draft.sets.map((x) => ({ naam: x.naam.trim(), songs: x.songs }));
  const k = sets.findIndex((x) => !x.naam);
  if (k !== -1) return say(`Geef set ${k + 1} een naam.`);
  const empty = sets.find((x) => !x.songs.length);
  if (empty) return say(`"${empty.naam}" heeft nog geen songs. Voeg er een toe of verwijder de set.`);
  const body = { titel, notities: form.notities.value.trim() || null, sets };

  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  try {
    let res;
    if (!S.session.token) { // test mode
      const slug = s ? s.slug : C.slugify(titel);
      res = { slug, setlist: { ...body, slug, versie: "test" } };
    } else {
      msg.textContent = "Opslaan…";
      res = s
        ? await api.editSetlist(S.session.token, s.slug, { ...body, versie: s.versie }, () => { msg.textContent = C.waking; })
        : await api.addSetlist(S.session.token, body, () => { msg.textContent = C.waking; });
      toast(C.saved);
    }
    keepSetlist(res.slug, res.setlist);
    C.setDirty(false);
    location.hash = `#/setlist/${res.slug}`;
  } catch (err) {
    fail(err, msg, button);
  }
}

async function removeSetlist(s) {
  const { S } = C;
  const msg = document.getElementById("del-msg");
  const uses = C.usedBy(s.slug);
  if (uses.length) {
    msg.textContent = `Deze setlist hoort nog bij: ${uses.map((a) => `${a.omschrijving} (${dateLong(a.datum)})`)
      .join("; ")}. Haal hem daar eerst weg.`;
    return;
  }
  if (!confirm(`Setlist "${s.titel}" verwijderen?`)) return;
  msg.textContent = "Verwijderen…";
  try {
    if (S.session.token) {
      await api.deleteSetlist(S.session.token, s.slug, s.versie, () => { msg.textContent = C.waking; });
      toast("Verwijderd — over een minuut ook voor de anderen.");
    }
    keepSetlist(s.slug, null);
    C.setDirty(false);
    location.hash = "#/setlists";
  } catch (err) {
    fail(err, msg);
  }
}

// ---------------------------------------------------------------- agenda

const CATEGORIES = [["optreden", "Optreden"], ["repetitie", "Repetitie"]];

export function viewAgendaEditor(slug) {
  const { S, app } = C;
  const a = slug ? S.bundle.agenda.find((x) => x.slug === slug) : null;
  if (slug && !a) return C.notFound("Afspraak", "#/agenda", "Agenda");
  const back = slug ? `#/afspraak/${slug}` : "#/agenda";
  const cat = a?.categorie || store.getPrefs().agendaFilter || "optreden";
  const setlists = Object.values(S.bundle.setlists).sort((x, y) => x.titel.localeCompare(y.titel, "nl"));
  render(app, html`
    <a class="back" href="${back}">← ${a ? a.omschrijving : "Agenda"}</a>
    <h2 class="page-title">${a ? "Afspraak bewerken" : "Nieuw in de agenda"}</h2>
    <form class="card editor" id="agenda-form" novalidate>
      <fieldset class="choice">
        <legend>Soort</legend>
        <div class="seg">${CATEGORIES.map(([v, t]) => html`
          <label class="btn ${cat === v ? "on" : ""}"><input type="radio" name="categorie" value="${v}"
            ${cat === v ? "checked" : ""}> ${t}</label>`)}</div>
      </fieldset>
      <label>Omschrijving <span class="opt">(bv. de naam van de zaal of het feest)</span>
        <input class="field" name="omschrijving" required maxlength="200" autocomplete="off"
          value="${a?.omschrijving || ""}"></label>
      <div class="two even">
        <label>Datum <input class="field" name="datum" type="date" required value="${a?.datum || ""}"></label>
        <label>Tijd <span class="opt">(optioneel)</span>
          <input class="field" name="tijd" type="time" value="${a?.tijd || ""}"></label>
      </div>
      <label>Locatie <span class="opt">(optioneel)</span>
        <input class="field" name="locatie" maxlength="200" autocomplete="off" value="${a?.locatie || ""}"></label>
      <label>Setlist <span class="opt">(optioneel)</span>
        <select class="field" name="setlist">
          <option value="">Geen setlist</option>
          ${setlists.map((sl) => html`<option value="${sl.slug}" ${a?.setlist === sl.slug ? "selected" : ""}>${sl.titel}</option>`)}
        </select></label>
      <p class="note">${setlists.length ? "Staat de juiste er niet bij? " : "Er zijn nog geen setlists. "}<a
        href="#/nieuwe-setlist">Maak een nieuwe setlist</a>.</p>
      <label>Notities <span class="opt">(optioneel, bv. soundcheck, parkeren, kleding)</span>
        <textarea class="field" name="notities" rows="3" maxlength="20000">${a?.notities || ""}</textarea></label>
      <div class="actions">
        <button class="btn primary" type="submit">Opslaan</button>
        <a class="btn" href="${back}">Annuleren</a>
        <span class="note" id="agenda-msg" role="status"></span>
      </div>
    </form>
    ${a ? html`<section class="danger-zone">
      <button class="btn ghost danger" id="del-agenda">Uit de agenda verwijderen</button>
      <span class="note" id="del-msg" role="status"></span>
    </section>` : ""}`);
  const form = document.getElementById("agenda-form");
  trackDirty(form);
  form.querySelectorAll("[name=categorie]").forEach((r) => r.onchange = () =>
    form.querySelectorAll(".choice label").forEach((l) => l.classList.toggle("on", l.querySelector("input").checked)));
  if (!a) form.omschrijving.focus();
  form.onsubmit = (e) => saveAgenda(e, a);
  if (a) document.getElementById("del-agenda").onclick = () => removeAgenda(a);
}

function keepAgenda(slug, entry) {
  store.setPendingAgenda(slug, entry);
  C.refreshed();
}

async function saveAgenda(e, a) {
  e.preventDefault();
  const { S } = C;
  const form = e.target;
  const msg = document.getElementById("agenda-msg");
  const f = (n) => form[n].value.trim();
  const say = (m) => { msg.textContent = m; };
  if (!f("omschrijving")) return say("Vul een omschrijving in.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f("datum"))) return say("Kies een datum.");
  const tijd = f("tijd").slice(0, 5);
  if (tijd && !/^([01]\d|2[0-3]):[0-5]\d$/.test(tijd)) return say("Tijd in de vorm uu:mm, bv. 20:00.");
  const body = { datum: f("datum"), tijd: tijd || null, categorie: form.categorie.value,
                 omschrijving: f("omschrijving"), locatie: f("locatie") || null, setlist: f("setlist") || null,
                 notities: form.notities.value.trim() || null };

  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  try {
    let res;
    if (!S.session.token) { // test mode
      const slug = a && a.datum === body.datum ? a.slug : `${body.datum}-${C.slugify(body.omschrijving)}`;
      res = { slug, oud: a && a.slug !== slug ? a.slug : undefined, afspraak: { ...body, slug, versie: "test" } };
    } else {
      msg.textContent = "Opslaan…";
      res = a
        ? await api.editAgenda(S.session.token, a.slug, { ...body, versie: a.versie }, () => { msg.textContent = C.waking; })
        : await api.addAgenda(S.session.token, body, () => { msg.textContent = C.waking; });
      toast(C.saved);
    }
    if (res.oud) store.setPendingAgenda(res.oud, null);
    keepAgenda(res.slug, res.afspraak);
    C.setDirty(false);
    location.hash = `#/afspraak/${res.slug}`;
  } catch (err) {
    fail(err, msg, button);
  }
}

async function removeAgenda(a) {
  const { S } = C;
  const msg = document.getElementById("del-msg");
  if (!confirm(`"${a.omschrijving}" (${dateLong(a.datum)}) uit de agenda verwijderen?`)) return;
  msg.textContent = "Verwijderen…";
  try {
    if (S.session.token) {
      await api.deleteAgenda(S.session.token, a.slug, a.versie, () => { msg.textContent = C.waking; });
      toast("Verwijderd — over een minuut ook voor de anderen.");
    }
    keepAgenda(a.slug, null);
    C.setDirty(false);
    location.hash = "#/agenda";
  } catch (err) {
    fail(err, msg);
  }
}
