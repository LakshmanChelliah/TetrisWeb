const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");

const LOCAL_CACHE_KEY = "tetris-local-leaderboard-cache";
const LAST_NAME_KEY = "tetris-last-name";

function sanitizeName(name) {
  const stripped = String(name ?? "")
    .replace(/[<>]/g, "")
    .trim();
  if (!stripped) {
    return "Player";
  }
  return stripped.slice(0, 20);
}

function getCache() {
  try {
    const raw = localStorage.getItem(LOCAL_CACHE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function setCache(scores) {
  try {
    localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(scores));
  } catch {
    // Ignore storage failures.
  }
}

export function getLastPlayerName() {
  try {
    return localStorage.getItem(LAST_NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setLastPlayerName(name) {
  try {
    localStorage.setItem(LAST_NAME_KEY, sanitizeName(name));
  } catch {
    // Ignore storage failures.
  }
}

async function safeJson(response) {
  const text = await response.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

export async function requestRunToken(mode, dailyKey) {
  if (!API_BASE) {
    return { ok: false, reason: "no-api" };
  }
  const params = new URLSearchParams();
  params.set("mode", mode);
  if (dailyKey) {
    params.set("dailyKey", dailyKey);
  }
  try {
    const response = await fetch(`${API_BASE}/run-token?${params.toString()}`);
    const body = await safeJson(response);
    if (!response.ok) {
      return { ok: false, reason: body.error ?? "token-failed" };
    }
    return { ok: true, token: body };
  } catch {
    return { ok: false, reason: "network-error" };
  }
}

export async function fetchLeaderboard(mode = "endless", limit = 25) {
  if (!API_BASE) {
    return {
      ok: false,
      reason: "no-api",
      scores: getCache()
    };
  }

  const params = new URLSearchParams({ mode, limit: String(limit) });
  try {
    const response = await fetch(`${API_BASE}/scores?${params.toString()}`);
    const body = await safeJson(response);
    if (!response.ok) {
      return {
        ok: false,
        reason: body.error ?? "fetch-failed",
        scores: getCache()
      };
    }
    const scores = Array.isArray(body.scores) ? body.scores : [];
    setCache(scores);
    return { ok: true, scores };
  } catch {
    return {
      ok: false,
      reason: "network-error",
      scores: getCache()
    };
  }
}

export async function submitScore(payload) {
  if (!API_BASE) {
    return { ok: false, reason: "no-api" };
  }
  try {
    const response = await fetch(`${API_BASE}/scores`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });
    const body = await safeJson(response);
    if (!response.ok) {
      return { ok: false, reason: body.error ?? "submit-failed" };
    }
    return { ok: true, result: body };
  } catch {
    return { ok: false, reason: "network-error" };
  }
}

export function sanitizeDisplayName(name) {
  return sanitizeName(name);
}
