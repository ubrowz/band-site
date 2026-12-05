// Calls to band-api on Render. All messages for the user are Dutch.
import { API_BASE, API_TIMEOUT_MS, WAKE_HINT_MS } from "./config.js";

export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

// onWaking() is called once when the server takes longer than WAKE_HINT_MS (cold start).
async function call(path, { method = "GET", body, token, onWaking } = {}) {
  if (!navigator.onLine) throw new ApiError("Je bent offline. Dit kan alleen met internet.");
  if (!API_BASE) throw new ApiError("De server is nog niet ingesteld.");
  const ctrl = new AbortController();
  const wake = onWaking ? setTimeout(onWaking, WAKE_HINT_MS) : null;
  const stop = setTimeout(() => ctrl.abort(), API_TIMEOUT_MS);
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(API_BASE + path, {
      method, headers, signal: ctrl.signal,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(ctrl.signal.aborted
      ? "De server reageert niet. Probeer het over een minuut opnieuw."
      : "Geen verbinding met de server.");
  } finally {
    clearTimeout(wake);
    clearTimeout(stop);
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty or not JSON */ }
  if (!res.ok) {
    const msg = typeof data?.detail === "string" ? data.detail : null;
    if (res.status === 401) throw new ApiError(msg || "Je sessie is verlopen. Log opnieuw in.", 401);
    if (res.status === 429) throw new ApiError(msg || "Te veel pogingen. Wacht even en probeer het opnieuw.", 429);
    throw new ApiError(msg || `Er ging iets mis op de server (${res.status}).`, res.status);
  }
  return data;
}

export const login = (naam, wachtwoord, onWaking) =>
  call("/band/login", { method: "POST", body: { naam, wachtwoord }, onWaking });

export const session = (token) => call("/band/session", { token });

export const vote = (token, kandidaat, stem, onWaking) =>
  call("/band/stemmen", { method: "POST", body: { kandidaat, stem }, token, onWaking });

export const propose = (token, voorstel, onWaking) =>
  call("/band/kandidaten", { method: "POST", body: voorstel, token, onWaking });

export const addItem = (token, item, onWaking) =>
  call("/band/persoonlijk", { method: "POST", body: item, token, onWaking });

export const editItem = (token, slug, item, onWaking) =>
  call(`/band/persoonlijk/${encodeURIComponent(slug)}`, { method: "PUT", body: item, token, onWaking });

export const deleteItem = (token, slug, onWaking) =>
  call(`/band/persoonlijk/${encodeURIComponent(slug)}`, { method: "DELETE", token, onWaking });

const seg = encodeURIComponent;

export const addSong = (token, song, onWaking) =>
  call("/band/songs", { method: "POST", body: song, token, onWaking });

export const editSong = (token, slug, song, onWaking) =>
  call(`/band/songs/${seg(slug)}`, { method: "PUT", body: song, token, onWaking });

export const deleteSong = (token, slug, versie, onWaking) =>
  call(`/band/songs/${seg(slug)}?versie=${seg(versie)}`, { method: "DELETE", token, onWaking });

export const addSheet = (token, slug, data, onWaking) =>
  call(`/band/songs/${seg(slug)}/partituren`, { method: "POST", body: { data }, token, onWaking });

export const deleteSheet = (token, slug, name, onWaking) =>
  call(`/band/songs/${seg(slug)}/partituren/${seg(name)}`, { method: "DELETE", token, onWaking });

export const addSetlist = (token, setlist, onWaking) =>
  call("/band/setlists", { method: "POST", body: setlist, token, onWaking });

export const editSetlist = (token, slug, setlist, onWaking) =>
  call(`/band/setlists/${seg(slug)}`, { method: "PUT", body: setlist, token, onWaking });

export const deleteSetlist = (token, slug, versie, onWaking) =>
  call(`/band/setlists/${seg(slug)}?versie=${seg(versie)}`, { method: "DELETE", token, onWaking });

export const addAgenda = (token, entry, onWaking) =>
  call("/band/agenda", { method: "POST", body: entry, token, onWaking });

export const editAgenda = (token, slug, entry, onWaking) =>
  call(`/band/agenda/${seg(slug)}`, { method: "PUT", body: entry, token, onWaking });

export const deleteAgenda = (token, slug, versie, onWaking) =>
  call(`/band/agenda/${seg(slug)}?versie=${seg(versie)}`, { method: "DELETE", token, onWaking });

// ---- own password and admin ----

export const changePassword = (token, oud, nieuw, onWaking) =>
  call("/band/wachtwoord", { method: "POST", body: { oud, nieuw }, token, onWaking });

export const listAccounts = (token, onWaking) => call("/band/beheer/accounts", { token, onWaking });

export const addAccount = (token, naam, onWaking) =>
  call("/band/beheer/accounts", { method: "POST", body: { naam }, token, onWaking });

export const resetAccount = (token, naam, onWaking) =>
  call(`/band/beheer/accounts/${seg(naam)}/wachtwoord`, { method: "POST", token, onWaking });

export const deleteAccount = (token, naam, onWaking) =>
  call(`/band/beheer/accounts/${seg(naam)}`, { method: "DELETE", token, onWaking });

export const setKandidaatStatus = (token, slug, status, onWaking) =>
  call(`/band/kandidaten/${seg(slug)}/status`, { method: "PUT", body: { status }, token, onWaking });

export const deleteKandidaat = (token, slug, onWaking) =>
  call(`/band/kandidaten/${seg(slug)}`, { method: "DELETE", token, onWaking });
