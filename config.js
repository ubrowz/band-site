// Address of the band-api service on Render, e.g. "https://<service>.onrender.com".
// Filled in once the service exists (step 6); empty means "not configured".
export const API_BASE = "https://band-api-8eed.onrender.com";

// After this long without an answer we tell the user the free Render server is waking up.
export const WAKE_HINT_MS = 2500;
// Give up on the API after this long (a cold start takes ~30–60 s).
export const API_TIMEOUT_MS = 90_000;
