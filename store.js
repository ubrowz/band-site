// Everything in localStorage, always wrapped in try/catch (private mode, full storage, ...).

const SESSION = "bandboard.sessie";   // {key, kid, token, naam}
const PENDING = "bandboard.wachtend"; // local changes not yet in the build
const PREFS = "bandboard.voorkeur";   // theme, podium settings

const PENDING_MAX_AGE = 30 * 60 * 1000; // after 30 min the build has certainly caught up

function read(name, fallback) {
  try {
    const v = localStorage.getItem(name);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
}

function write(name, value) {
  try {
    localStorage.setItem(name, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function getSession() {
  const s = read(SESSION, null);
  return s && typeof s.key === "string" && typeof s.kid === "string" ? s : null;
}

export function setSession(s) {
  return write(SESSION, { key: s.key, kid: s.kid, token: s.token ?? null, naam: s.naam,
                         admin: !!s.admin, vast: !!s.vast });
}

export function clearSession() {
  for (const k of [SESSION, PENDING]) {
    try { localStorage.removeItem(k); } catch { /* ignore */ }
  }
}

export function clearAll() {
  for (const k of [SESSION, PENDING, PREFS]) {
    try { localStorage.removeItem(k); } catch { /* ignore */ }
  }
}

export function getPrefs() {
  return { theme: "", podiumMode: "auto", podiumScale: 1, podiumSheets: {}, ...read(PREFS, {}) };
}

export function setPref(name, value) {
  write(PREFS, { ...getPrefs(), [name]: value });
}

// ---- pending changes (optimistic updates until the next build is live) ----
// { stemmen: {kandidaat: {stemmen, at}}, kandidaten: [{...kandidaat, at}],
//   persoonlijk: {add: [{...item, at}], edit: {slug: {titel, song, tekst, at}}, del: {slug: {at}}},
//   songs: {slug: {v: song | null, at}}, setlists: {slug: {v: setlist | null, at}},
//   agenda: {slug: {v: entry | null, at}}, kandstatus: {slug: {status | null, at}} }
// (v null = deleted)
// `at` is set once the server has committed the change: every build that starts later has it.

export function getPending() {
  const p = read(PENDING, {});
  const now = Date.now();
  const fresh = (x) => x && now - x.at < PENDING_MAX_AGE;
  const freshMap = (m) => Object.fromEntries(Object.entries(m || {}).filter(([, v]) => fresh(v)));
  const pp = p.persoonlijk || {};
  return {
    stemmen: freshMap(p.stemmen),
    kandidaten: (p.kandidaten || []).filter(fresh),
    persoonlijk: { add: (pp.add || []).filter(fresh), edit: freshMap(pp.edit), del: freshMap(pp.del) },
    songs: freshMap(p.songs),
    // (setlists from before the agenda had a date; those are not setlists any more)
    setlists: Object.fromEntries(Object.entries(freshMap(p.setlists)).filter(([, e]) => !e.v?.datum)),
    agenda: freshMap(p.agenda),
    kandstatus: freshMap(p.kandstatus),
  };
}

export function addPendingVotes(kandidaat, stemmen) {
  const p = getPending();
  p.stemmen[kandidaat] = { stemmen, at: Date.now() };
  write(PENDING, p);
}

// Put back an earlier state (entry from getPending().stemmen, or null) after a failed save.
export function setPendingVotes(kandidaat, entry) {
  const p = getPending();
  if (entry) p.stemmen[kandidaat] = entry; else delete p.stemmen[kandidaat];
  write(PENDING, p);
}

export function addPendingKandidaat(k) {
  const p = getPending();
  p.kandidaten.push({ ...k, at: Date.now() });
  write(PENDING, p);
}

// A candidate's new status (admin), or null when the admin deleted it; entry null = forget.
export function setPendingKandidaatStatus(slug, entry) {
  const p = getPending();
  if (entry) p.kandstatus[slug] = { ...entry, at: Date.now() }; else delete p.kandstatus[slug];
  write(PENDING, p);
}

// ---- own personal space ----

export function addPendingItem(item) {
  const p = getPending();
  p.persoonlijk.add.push({ ...item, at: Date.now() });
  write(PENDING, p);
}

export function editPendingItem(item) {
  const p = getPending();
  const fields = { titel: item.titel, song: item.song, tekst: item.tekst };
  const added = p.persoonlijk.add.find((a) => a.slug === item.slug);
  if (added) Object.assign(added, fields, { at: Date.now() });
  else p.persoonlijk.edit[item.slug] = { ...fields, at: Date.now() };
  write(PENDING, p);
}

export function deletePendingItem(slug) {
  const p = getPending();
  p.persoonlijk.add = p.persoonlijk.add.filter((a) => a.slug !== slug);
  delete p.persoonlijk.edit[slug];
  p.persoonlijk.del[slug] = { at: Date.now() };
  write(PENDING, p);
}

// ---- songs and setlists (shared by the band) ----

// A song or setlist as the server saved it, or null when deleted.
export function setPendingSong(slug, song) {
  const p = getPending();
  p.songs[slug] = { v: song, at: Date.now() };
  write(PENDING, p);
}

export function setPendingSetlist(slug, setlist) {
  const p = getPending();
  p.setlists[slug] = { v: setlist, at: Date.now() };
  write(PENDING, p);
}

export function setPendingAgenda(slug, entry) {
  const p = getPending();
  p.agenda[slug] = { v: entry, at: Date.now() };
  write(PENDING, p);
}
