// const GUEST_API_BASE = process.env.GUEST_API_URL || "http://localhost:3001";
// const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || "super_secret_key_123";

// const authHeaders = {
//   "Content-Type": "application/json",
//   "X-Webhook-Secret": WEBHOOK_SECRET,
// };

// // ── Rate-limit state ──────────────────────────────────────────────────────────

// let rateLimitedUntil: number | null = null;


// // ── Token bucket rate limiter ─────────────────────────────────────────────────
// // Proactively limits requests instead of waiting for a 429

// const REQUESTS_PER_WINDOW = 10;   // tune based on what you observe
// const WINDOW_MS = 1000;            // per second

// let tokens = REQUESTS_PER_WINDOW;
// let lastRefill = Date.now();

// function consumeToken(): boolean {
//   // Refill tokens based on time elapsed
//   const now = Date.now();
//   const elapsed = now - lastRefill;
//   const refill = Math.floor(elapsed / WINDOW_MS) * REQUESTS_PER_WINDOW;

//   if (refill > 0) {
//     tokens = Math.min(REQUESTS_PER_WINDOW, tokens + refill);
//     lastRefill = now;
//   }

//   if (tokens > 0) {
//     tokens--;
//     return true; // allowed
//   }

//   return false; // no tokens, slow down
// }



// // ── In-memory guest cache ─────────────────────────────────────────────────────

// interface CachedGuest {
//   guest: GuestDetails;
//   fetchedAt: number;
// }

// const guestCache = new Map<string, CachedGuest>();
// // Periodically clean up expired cache entries
// setInterval(() => {
//   const now = Date.now();
//   let cleaned = 0;
//   for (const [key, value] of guestCache.entries()) {
//     if (now - value.fetchedAt > CACHE_TTL_MS) {
//       guestCache.delete(key);
//       cleaned++;
//     }
//   }
//   if (cleaned > 0) {
//     console.log(`[Cache] Cleaned ${cleaned} expired guest entries`);
//   }
// }, 5 * 60 * 1000); // run every 5 minutes
// const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

// function getCachedGuest(guestId: string): GuestDetails | null {
//   const entry = guestCache.get(guestId);
//   if (!entry) return null;

//   // Expire stale entries
//   if (Date.now() - entry.fetchedAt > CACHE_TTL_MS) {
//     guestCache.delete(guestId);
//     return null;
//   }

//   return entry.guest;
// }

// function setCachedGuest(guestId: string, guest: GuestDetails): void {
//   guestCache.set(guestId, { guest, fetchedAt: Date.now() });
// }

// function isRateLimited(): boolean {
//   if (rateLimitedUntil === null) return false;
//   if (Date.now() < rateLimitedUntil) return true;
//   rateLimitedUntil = null;
//   return false;
// }

// function setRateLimit(retryAfterSeconds: number): void {
//   rateLimitedUntil = Date.now() + retryAfterSeconds * 1000;
//   console.warn(
//     `[GuestAPI] Rate limited. Retry after ${retryAfterSeconds}s (until ${new Date(
//       rateLimitedUntil
//     ).toISOString()})`
//   );
// }

// export function getRateLimitedUntil(): number | null {
//   return rateLimitedUntil;
// }

// // ── Generic fetch with 429 handling ──────────────────────────────────────────

// // async function apiFetch(
// //   path: string,
// //   options: RequestInit = {}
// // ): Promise<{ ok: boolean; status: number; body: unknown }> {
// //   const url = `${GUEST_API_BASE}${path}`;

// //   const res = await fetch(url, {
// //     ...options,
// //     headers: {
// //       ...authHeaders,
// //       ...(options.headers as Record<string, string>),
// //     },
// //   });

// //   if (res.status === 429) {
// //     const retryAfter = Number(res.headers.get("Retry-After") ?? "5");
// //     setRateLimit(retryAfter);
// //     return { ok: false, status: 429, body: null };
// //   }

// //   let body: unknown = null;
// //   try {
// //     body = await res.json();
// //   } catch {
// //     // no body
// //   }

// //   return { ok: res.ok, status: res.status, body };
// // }


// async function apiFetch(
//   path: string,
//   options: RequestInit = {}
// ): Promise<{ ok: boolean; status: number; body: unknown }> {

//   // Proactive rate limiting — don't even send if no tokens
//   if (!consumeToken()) {
//     console.warn("[GuestAPI] Token bucket empty — treating as rate limited");
//     setRateLimit(1); // wait 1 second
//     return { ok: false, status: 429, body: null };
//   }

//   const url = `${GUEST_API_BASE}${path}`;
//   const res = await fetch(url, {
//     ...options,
//     headers: {
//       ...authHeaders,
//       ...(options.headers as Record<string, string>),
//     },
//   });

//   if (res.status === 429) {
//     const retryAfter = Number(res.headers.get("Retry-After") ?? "5");
//     setRateLimit(retryAfter);
//     // Give the token back since we didn't successfully use it
//     tokens = Math.min(REQUESTS_PER_WINDOW, tokens + 1);
//     return { ok: false, status: 429, body: null };
//   }

//   let body: unknown = null;
//   try {
//     body = await res.json();
//   } catch {
//     // no body
//   }

//   return { ok: res.ok, status: res.status, body };
// }

// // ── Types ─────────────────────────────────────────────────────────────────────

// export interface GuestDetails {
//   id: string;
//   firstName: string;
//   lastName: string;
//   email: string;
//   phone: string;
// }

// export interface GetGuestResult {
//   rateLimit: boolean;
//   guest: GuestDetails | null;
//   notFound: boolean;
// }

// export interface SendMessageResult {
//   rateLimit: boolean;
//   success: boolean;
// }

// // ── Public API ────────────────────────────────────────────────────────────────

// // export async function getGuest(guestId: string): Promise<GetGuestResult> {
// //   if (isRateLimited()) {
// //     return { rateLimit: true, guest: null, notFound: false };
// //   }

// //   const result = await apiFetch(`/guests/${guestId}`);

// //   if (result.status === 429) {
// //     return { rateLimit: true, guest: null, notFound: false };
// //   }

// //   if (result.status === 404) {
// //     return { rateLimit: false, guest: null, notFound: true };
// //   }

// //   if (!result.ok) {
// //     console.error(`[GuestAPI] getGuest ${guestId} failed with status:`, result.status);
// //     return { rateLimit: false, guest: null, notFound: false };
// //   }

// //   // Log once so we can verify field names match our interface
// //   console.log(`[GuestAPI] guest ${guestId} raw response:`, result.body);

// //   return {
// //     rateLimit: false,
// //     guest: result.body as GuestDetails,
// //     notFound: false,
// //   };
// // }


// export async function getGuest(guestId: string): Promise<GetGuestResult> {
//   // Check cache before hitting the API at all
//   const cached = getCachedGuest(guestId);
//   if (cached) {
//     console.log(`[GuestAPI] Cache hit for guest ${guestId}`);
//     return { rateLimit: false, guest: cached, notFound: false };
//   }

//   if (isRateLimited()) {
//     return { rateLimit: true, guest: null, notFound: false };
//   }

//   const result = await apiFetch(`/guests/${guestId}`);

//   if (result.status === 429) {
//     return { rateLimit: true, guest: null, notFound: false };
//   }
//   if (result.status === 404) {
//     return { rateLimit: false, guest: null, notFound: true };
//   }
//   if (!result.ok) {
//     console.error(`[GuestAPI] getGuest ${guestId} failed:`, result.status);
//     return { rateLimit: false, guest: null, notFound: false };
//   }

//   const guest = result.body as GuestDetails;

//   // Store in cache for future requests
//   setCachedGuest(guestId, guest);

//   console.log(`[GuestAPI] guest ${guestId} raw response:`, result.body);
//   return { rateLimit: false, guest, notFound: false };
// }

// export async function sendMessage(
//   guestId: string,
//   message: string
// ): Promise<SendMessageResult> {
//   if (isRateLimited()) {
//     return { rateLimit: true, success: false };
//   }

//   const result = await apiFetch(`/guests/${guestId}/messages`, {
//     method: "POST",
//     body: JSON.stringify({ message }),
//   });

//   if (result.status === 429) {
//     return { rateLimit: true, success: false };
//   }

//   return { rateLimit: false, success: result.ok };
// }

// export async function registerWebhook(url: string): Promise<boolean> {
//   const result = await apiFetch("/webhooks/register", {
//     method: "POST",
//     body: JSON.stringify({ url }),
//   });
//   // 201 = created, 200 = already exists on some impls
//   return result.status === 201 || result.status === 200;
// }

// export async function getRegisteredWebhooks(): Promise<string[]> {
//   const result = await apiFetch("/webhooks/registered");
//   if (!result.ok) return [];
//   const body = result.body as { urls?: string[] };
//   return body?.urls ?? [];
// }

// export async function unregisterWebhook(url: string): Promise<void> {
//   await apiFetch("/webhooks/unregister", {
//     method: "DELETE",
//     body: JSON.stringify({ url }),
//   });
// }
















const GUEST_API_BASE = process.env.GUEST_API_URL || "http://localhost:3001";
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || "super_secret_key_123";

const authHeaders = {
  "Content-Type": "application/json",
  "X-Webhook-Secret": WEBHOOK_SECRET,
};

// ── Rate limit state ──────────────────────────────────────────────────────────
// We track exactly when we can retry — no extra buffers, no guessing

let rateLimitedUntil: number | null = null;

function isRateLimited(): boolean {
  if (rateLimitedUntil === null) return false;
  if (Date.now() < rateLimitedUntil) return true;
  // Window has passed — clear it immediately so we resume ASAP
  rateLimitedUntil = null;
  return false;
}

function setRateLimit(retryAfterSeconds: number): void {
  // Use exactly what the API tells us — no extra padding
  rateLimitedUntil = Date.now() + retryAfterSeconds * 1000;
  console.log(
    `[GuestAPI] Rate limited for ${retryAfterSeconds}s — resumes at ${new Date(rateLimitedUntil).toISOString()}`
  );
}

export function getRateLimitedUntil(): number | null {
  return rateLimitedUntil;
}

// ── Token bucket ──────────────────────────────────────────────────────────────
// Proactively prevents 429s by smoothing out our request rate
// Tune REQUESTS_PER_SECOND based on what you observe from the API

const REQUESTS_PER_SECOND = 3; // conservative but not too slow
let tokens = REQUESTS_PER_SECOND;
let lastRefill = Date.now();

function consumeToken(): boolean {
  const now = Date.now();
  const elapsed = now - lastRefill;

  // Refill tokens proportionally to time elapsed
  const refill = (elapsed / 1000) * REQUESTS_PER_SECOND;
  if (refill >= 1) {
    tokens = Math.min(REQUESTS_PER_SECOND, tokens + refill);
    lastRefill = now;
  }

  if (tokens >= 1) {
    tokens -= 1;
    return true;
  }

  return false;
}

function timeUntilNextToken(): number {
  // How long until we have a token available
  const tokensNeeded = 1 - tokens;
  return Math.ceil((tokensNeeded / REQUESTS_PER_SECOND) * 1000);
}

// ── In-memory guest cache ─────────────────────────────────────────────────────

interface CachedGuest {
  guest: GuestDetails;
  fetchedAt: number;
}

const guestCache = new Map<string, CachedGuest>();
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

function getCachedGuest(guestId: string): GuestDetails | null {
  const entry = guestCache.get(guestId);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > CACHE_TTL_MS) {
    guestCache.delete(guestId);
    return null;
  }
  return entry.guest;
}

function setCachedGuest(guestId: string, guest: GuestDetails): void {
  guestCache.set(guestId, { guest, fetchedAt: Date.now() });
}

// Clean expired cache entries every 5 minutes
setInterval(() => {
  const now = Date.now();
  let cleaned = 0;
  for (const [key, value] of guestCache.entries()) {
    if (now - value.fetchedAt > CACHE_TTL_MS) {
      guestCache.delete(key);
      cleaned++;
    }
  }
  if (cleaned > 0) {
    console.log(`[Cache] Cleaned ${cleaned} expired guest entries`);
  }
}, 5 * 60 * 1000);

// ── Generic fetch ─────────────────────────────────────────────────────────────

// async function apiFetch(
//   path: string,
//   options: RequestInit = {}
// ): Promise<{ ok: boolean; status: number; body: unknown }> {
//   const url = `${GUEST_API_BASE}${path}`;

//   const res = await fetch(url, {
//     ...options,
//     headers: {
//       ...authHeaders,
//       ...(options.headers as Record<string, string>),
//     },
//   });

//   if (res.status === 429) {
//     const retryAfter = Number(res.headers.get("Retry-After") ?? "5");
//     setRateLimit(retryAfter);
//     return { ok: false, status: 429, body: null };
//   }

//   let body: unknown = null;
//   try {
//     body = await res.json();
//   } catch {
//     // no body is fine
//   }

//   return { ok: res.ok, status: res.status, body };
// }

async function apiFetch(
  path: string,
  options: RequestInit = {}
): Promise<{ ok: boolean; status: number; body: unknown }> {
  const url = `${GUEST_API_BASE}${path}`;

  // Abort if no response within 10 seconds
  const controller = new AbortController();
  const timeout = setTimeout(() => {
    controller.abort();
  }, 10_000);

  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        ...authHeaders,
        ...(options.headers as Record<string, string>),
      },
    });

    clearTimeout(timeout);

    if (res.status === 429) {
      const retryAfter = Number(res.headers.get("Retry-After") ?? "5");
      setRateLimit(retryAfter);
      return { ok: false, status: 429, body: null };
    }

    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      // no body
    }

    return { ok: res.ok, status: res.status, body };

  } catch (err) {
    clearTimeout(timeout);
    // Rethrow so the queue's catch block handles it
    throw err;
  }
}

// ── Types ─────────────────────────────────────────────────────────────────────

export interface GuestDetails {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
}

export interface GetGuestResult {
  rateLimit: boolean;
  guest: GuestDetails | null;
  notFound: boolean;
}

export interface SendMessageResult {
  rateLimit: boolean;
  success: boolean;
}

// ── Public API ────────────────────────────────────────────────────────────────

export async function getGuest(guestId: string): Promise<GetGuestResult> {
  // Layer 1: memory cache — free, no API call needed
  const cached = getCachedGuest(guestId);
  if (cached) {
    console.log(`[GuestAPI] Cache hit for ${guestId}`);
    return { rateLimit: false, guest: cached, notFound: false };
  }

  // Layer 2: check rate limit window
  if (isRateLimited()) {
    return { rateLimit: true, guest: null, notFound: false };
  }

  // Layer 3: check token bucket
  if (!consumeToken()) {
    const wait = timeUntilNextToken();
    console.log(`[GuestAPI] Token bucket empty — waiting ${wait}ms`);
    await sleep(wait);
    // Try to consume again after waiting
    if (!consumeToken()) {
      return { rateLimit: true, guest: null, notFound: false };
    }
  }

  const result = await apiFetch(`/guests/${guestId}`);

  if (result.status === 429) {
    return { rateLimit: true, guest: null, notFound: false };
  }
  if (result.status === 404) {
    return { rateLimit: false, guest: null, notFound: true };
  }
  if (!result.ok) {
    console.error(`[GuestAPI] getGuest ${guestId} failed:`, result.status);
    return { rateLimit: false, guest: null, notFound: false };
  }

  const guest = result.body as GuestDetails;
  setCachedGuest(guestId, guest);

  return { rateLimit: false, guest, notFound: false };
}

export async function sendMessage(
  guestId: string,
  message: string
): Promise<SendMessageResult> {
  // Check rate limit
  if (isRateLimited()) {
    return { rateLimit: true, success: false };
  }

  // Check token bucket
  if (!consumeToken()) {
    const wait = timeUntilNextToken();
    await sleep(wait);
    if (!consumeToken()) {
      return { rateLimit: true, success: false };
    }
  }

  const result = await apiFetch(`/guests/${guestId}/messages`, {
    method: "POST",
    body: JSON.stringify({ message }),
  });

  if (result.status === 429) {
    return { rateLimit: true, success: false };
  }

  return { rateLimit: false, success: result.ok };
}

export async function registerWebhook(url: string): Promise<boolean> {
  const result = await apiFetch("/webhooks/register", {
    method: "POST",
    body: JSON.stringify({ url }),
  });
  return result.status === 201 || result.status === 200;
}

export async function getRegisteredWebhooks(): Promise<string[]> {
  const result = await apiFetch("/webhooks/registered");
  if (!result.ok) return [];
  const body = result.body as { urls?: string[] };
  return body?.urls ?? [];
}

export async function unregisterWebhook(url: string): Promise<void> {
  await apiFetch("/webhooks/unregister", {
    method: "DELETE",
    body: JSON.stringify({ url }),
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}