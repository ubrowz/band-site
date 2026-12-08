// Changing your own password (everyone), and the Beheer screen (admin only): accounts.
// Both need the server; passwords are shown once and never stored in the browser.
import * as api from "./api.js";
import * as store from "./store.js";
import { html, render, toast } from "./ui.js";

let C; // context from app.js: {S, app, relogin, waking}

export function initBeheer(ctx) {
  C = ctx;
}

const siteUrl = () => location.origin + location.pathname;
const onWaking = (msg) => () => { msg.textContent = C.waking; };

function fail(err, msg, button) {
  if (button) button.disabled = false;
  msg.textContent = `Niet gelukt: ${err.message}`;
  if (err.status === 401) C.relogin(err.message);
}

async function copy(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    const was = button.textContent;
    button.textContent = "Gekopieerd ✓";
    setTimeout(() => { button.textContent = was; }, 2000);
  } catch {
    toast("Kopiëren lukt niet in deze browser; selecteer de tekst en kopieer hem zelf.");
  }
}

// ---------------------------------------------------------------- own password

export function viewWachtwoord() {
  const { S, app } = C;
  if (!S.session.token) {
    return render(app, html`<h2 class="page-title">Wachtwoord wijzigen</h2>
      <p class="empty">In de testmodus is er geen account om te wijzigen.</p>`);
  }
  if (S.session.vast) {
    return render(app, html`<h2 class="page-title">Wachtwoord wijzigen</h2>
      <p class="card pad">Jouw account staat vast in Render (als beheerder kun je jezelf zo nooit
        buitensluiten). Een nieuw wachtwoord zet je op je Mac met
        <code>scripts/add_member.py ${S.session.naam}</code>.</p>`);
  }
  render(app, html`
    <h2 class="page-title">Wachtwoord wijzigen</h2>
    <form class="card editor" id="pw-form" novalidate>
      <input type="text" name="username" autocomplete="username" value="${S.session.naam}" hidden>
      <label>Huidige wachtwoord
        <input class="field" type="password" name="oud" autocomplete="current-password" required maxlength="200"></label>
      <label>Nieuw wachtwoord <span class="opt">(minstens 10 tekens)</span>
        <input class="field" type="password" name="nieuw" autocomplete="new-password" required minlength="10" maxlength="200"></label>
      <label>Nieuw wachtwoord nog een keer
        <input class="field" type="password" name="nog" autocomplete="new-password" required maxlength="200"></label>
      <div class="actions">
        <button class="btn primary" type="submit">Wijzigen</button>
        <span class="note" id="pw-msg" role="status"></span>
      </div>
      <p class="note">Je blijft ingelogd, ook op je andere apparaten. Laat je browser het nieuwe
        wachtwoord bewaren als hij dat vraagt.</p>
    </form>`);
  const form = document.getElementById("pw-form");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const msg = document.getElementById("pw-msg");
    const f = Object.fromEntries(new FormData(form));
    if (!f.oud) return void (msg.textContent = "Vul je huidige wachtwoord in.");
    if (f.nieuw.length < 10) return void (msg.textContent = "Het nieuwe wachtwoord moet minstens 10 tekens zijn.");
    if (f.nieuw !== f.nog) return void (msg.textContent = "De twee nieuwe wachtwoorden zijn niet gelijk.");
    if (f.nieuw === f.oud) return void (msg.textContent = "Kies een ander wachtwoord dan het huidige.");
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    msg.textContent = "Opslaan…";
    try {
      await api.changePassword(S.session.token, f.oud, f.nieuw, onWaking(msg));
      form.reset();
      button.disabled = false;
      msg.textContent = "";
      toast("Je wachtwoord is gewijzigd.");
      location.hash = "#/agenda";
    } catch (err) {
      fail(err, msg, button);
    }
  };
}

// ---------------------------------------------------------------- Beheer (admin)

let lastPassword = null; // {naam, wachtwoord, nieuw}: shown once, only while on this screen

export function viewBeheer() {
  const { S, app } = C;
  if (!S.session.admin) {
    return render(app, html`<h2 class="page-title">Beheer</h2>
      <p class="empty">Alleen de beheerder kan dit openen.</p>`);
  }
  render(app, html`
    <h2 class="page-title">Beheer</h2>
    <div id="beheer"><p class="note" id="beheer-msg">Accounts laden…</p></div>`);
  if (!S.session.token) {
    return void (document.getElementById("beheer-msg").textContent =
      "Beheer werkt alleen met de echte server, niet in de testmodus.");
  }
  load();
}

async function load() {
  const msg = document.getElementById("beheer-msg");
  try {
    const res = await api.listAccounts(C.S.session.token, onWaking(msg));
    if (location.hash === "#/beheer") draw(res);
  } catch (err) {
    if (msg) fail(err, msg);
  }
}

function passwordCard(p) {
  const message = `Hoi ${p.naam}, je account voor Bandboard:\n${siteUrl()}\nNaam: ${p.naam}\n` +
    `Wachtwoord: ${p.wachtwoord}\nWijzig het daarna via Menu → Wachtwoord wijzigen.`;
  return html`
    <section class="card pad pw-card" aria-live="polite">
      <h3>${p.nieuw ? `Account voor ${p.naam} aangemaakt` : `Nieuw wachtwoord voor ${p.naam}`}</h3>
      <p class="pw"><code id="pw-value">${p.wachtwoord}</code>
        <button class="btn sm" data-copy="pw">Kopiëren</button></p>
      <p class="note">Dit wachtwoord wordt maar <b>één keer</b> getoond. Stuur het via een privékanaal
        (Signal, WhatsApp, persoonlijk), bijvoorbeeld met dit bericht:</p>
      <pre class="pw-msg">${message}</pre>
      <div class="actions">
        <button class="btn primary sm" data-copy="msg">Bericht kopiëren</button>
        <button class="btn sm" data-done>Klaar</button>
      </div>
    </section>`;
}

function draw(res) {
  const box = document.getElementById("beheer");
  const p = lastPassword;
  render(box, html`
    ${p ? passwordCard(p) : ""}
    ${res.sleutel_vervangen.length ? html`
      <section class="card pad warn-card">
        <h3>Vervang de sleutel</h3>
        <p>${res.sleutel_vervangen.join(", ")} ${res.sleutel_vervangen.length === 1 ? "kan" : "kunnen"} niet
          meer inloggen, maar ${res.sleutel_vervangen.length === 1 ? "heeft" : "hebben"} de site nog op
          eigen apparaten. Nieuwe content blijft voor hen leesbaar tot je de sleutel vervangt. Draai op je Mac:</p>
        <pre>.venv/bin/python scripts/rotate_key.py</pre>
        <p class="note">Daarna logt iedereen één keer opnieuw in. Deze melding verdwijnt dan vanzelf.</p>
      </section>` : ""}
    <h3 class="sub">Accounts</h3>
    <div class="card rows accounts">
      ${res.accounts.map((a) => html`
        <div class="row-item account" data-naam="${a.naam}">
          <span class="main"><b>${a.naam}</b>
            ${a.admin ? html`<span class="badge">beheerder</span>` : ""}
            ${a.vast ? html`<span class="badge tag" title="Staat vast in Render; alleen via de scripts te wijzigen">vast</span>` : ""}</span>
          ${a.vast ? "" : html`<span class="tools">
            <button class="btn sm" data-reset>Nieuw wachtwoord</button>
            <button class="btn sm danger" data-delete>Verwijderen</button></span>`}
        </div>`)}
    </div>
    <h3 class="sub">Account aanmaken</h3>
    <form class="card editor" id="acc-form" novalidate>
      <label>Naam <span class="opt">(zoals die in de site moet staan, bv. Casper)</span>
        <input class="field" name="naam" required maxlength="40" autocomplete="off"></label>
      <div class="actions">
        <button class="btn primary" type="submit">Aanmaken</button>
        <span class="note" id="acc-msg" role="status"></span>
      </div>
      <p class="note">De site maakt een sterk wachtwoord, dat je één keer te zien krijgt.</p>
    </form>`);

  box.querySelectorAll("[data-copy]").forEach((b) => b.onclick = () =>
    copy(b.dataset.copy === "pw" ? p.wachtwoord : box.querySelector(".pw-msg").textContent, b));
  box.querySelector("[data-done]")?.addEventListener("click", () => { lastPassword = null; draw(res); });
  box.querySelectorAll("[data-reset]").forEach((b) => b.onclick = () => reset(b.closest("[data-naam]").dataset.naam, b));
  box.querySelectorAll("[data-delete]").forEach((b) => b.onclick = () => remove(b.closest("[data-naam]").dataset.naam, b));
  const form = document.getElementById("acc-form");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const msg = document.getElementById("acc-msg");
    const naam = String(new FormData(form).get("naam")).trim().replace(/ {2,}/g, " ");
    if (!naam) return void (msg.textContent = "Vul een naam in.");
    if (!/^[\p{L}](?:[\p{L}' -]{0,38}[\p{L}])?$/u.test(naam)) {
      return void (msg.textContent = "Een naam bestaat uit letters, eventueel met spatie, - of ' (max. 40 tekens).");
    }
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    msg.textContent = "Aanmaken…";
    try {
      const r = await api.addAccount(C.S.session.token, naam, onWaking(msg));
      lastPassword = { ...r, nieuw: true };
      await load();
      window.scrollTo(0, 0);
    } catch (err) {
      fail(err, msg, button);
    }
  };
}

async function reset(naam, button) {
  if (!confirm(`${naam} een nieuw wachtwoord geven? Het oude werkt dan niet meer, en ${naam} wordt op ` +
    "alle apparaten uitgelogd.")) return;
  button.disabled = true;
  try {
    const r = await api.resetAccount(C.S.session.token, naam, () => toast(C.waking, 60_000));
    lastPassword = { ...r, nieuw: false };
    await load();
    window.scrollTo(0, 0);
  } catch (err) {
    button.disabled = false;
    toast(`Niet gelukt: ${err.message}`);
    if (err.status === 401) C.relogin(err.message);
  }
}

async function remove(naam, button) {
  if (!confirm(`Het account van ${naam} verwijderen? ${naam} kan dan meteen niet meer inloggen, ` +
    "stemmen of iets wijzigen. Wat in de persoonlijke map staat, blijft bewaard.")) return;
  button.disabled = true;
  try {
    await api.deleteAccount(C.S.session.token, naam, () => toast(C.waking, 60_000));
    if (lastPassword?.naam === naam) lastPassword = null;
    toast(`Het account van ${naam} is verwijderd.`);
    await load();
  } catch (err) {
    button.disabled = false;
    toast(`Niet gelukt: ${err.message}`);
    if (err.status === 401) C.relogin(err.message);
  }
}

// forget a shown password when leaving the screen
export function leaveBeheer() {
  lastPassword = null;
}
