const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 20;
const TOP_LIMIT = 100;

const memory = {
  scores: [],
  rate: new Map()
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: JSON_HEADERS
  });
}

function sanitizeName(name) {
  const stripped = String(name ?? "")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, 20);
  return stripped || "Player";
}

function getClientId(request) {
  return request.headers.get("cf-connecting-ip") ?? "local";
}

function rateLimited(clientId) {
  const now = Date.now();
  const events = memory.rate.get(clientId) ?? [];
  const fresh = events.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  fresh.push(now);
  memory.rate.set(clientId, fresh);
  return fresh.length > RATE_LIMIT_MAX;
}

function fnv1a(input) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function signToken(payload, secret) {
  return fnv1a(`${secret}:${payload}`);
}

function verifyRunToken(token, secret) {
  if (!token || typeof token.token !== "string") {
    return false;
  }
  const [payload, signature] = token.token.split(".");
  if (!payload || !signature) {
    return false;
  }
  const expected = signToken(payload, secret);
  if (expected !== signature) {
    return false;
  }
  try {
    const parsed = JSON.parse(atob(payload));
    if (Date.now() - parsed.issuedAt > 30 * 60_000) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function handleRunToken(url, env) {
  const payload = {
    mode: url.searchParams.get("mode") ?? "endless",
    dailyKey: url.searchParams.get("dailyKey") ?? null,
    issuedAt: Date.now()
  };
  const encoded = btoa(JSON.stringify(payload));
  const signature = signToken(encoded, env.RUN_TOKEN_SECRET ?? "dev-secret");
  return json({
    token: `${encoded}.${signature}`
  });
}

async function handleGetScores(url) {
  const limit = Math.min(Number(url.searchParams.get("limit") ?? "25"), TOP_LIMIT);
  const mode = url.searchParams.get("mode");
  const filtered = mode
    ? memory.scores.filter((entry) => entry.mode === mode)
    : memory.scores.slice();
  filtered.sort((a, b) => b.score - a.score);
  return json({
    scores: filtered.slice(0, limit)
  });
}

function validateScorePayload(body, env) {
  if (!body || typeof body !== "object") {
    return "invalid-json";
  }
  if (!Number.isFinite(body.score) || body.score < 0 || body.score > 2_000_000) {
    return "invalid-score";
  }
  if (!Number.isFinite(body.linesCleared) || body.linesCleared < 0 || body.linesCleared > 10_000) {
    return "invalid-lines";
  }
  if (!Number.isFinite(body.level) || body.level < 1 || body.level > 999) {
    return "invalid-level";
  }

  const antiCheat = body.antiCheat;
  if (!antiCheat || typeof antiCheat !== "object") {
    return "missing-anti-cheat";
  }
  if (!/^[0-9a-f]{8}$/i.test(antiCheat.replayHash ?? "")) {
    return "invalid-replay-hash";
  }
  if (antiCheat.eventCount > 5000) {
    return "too-many-events";
  }
  if (antiCheat.durationMs < 5_000) {
    return "run-too-short";
  }
  if (antiCheat.runToken && !verifyRunToken(antiCheat.runToken, env.RUN_TOKEN_SECRET ?? "dev-secret")) {
    return "invalid-run-token";
  }
  return null;
}

async function handlePostScores(request, env) {
  const clientId = getClientId(request);
  if (rateLimited(clientId)) {
    return json({ error: "rate-limited" }, 429);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid-json" }, 400);
  }

  const validationError = validateScorePayload(body, env);
  if (validationError) {
    return json({ error: validationError }, 400);
  }

  const row = {
    id: crypto.randomUUID(),
    display_name: sanitizeName(body.displayName),
    score: Math.floor(body.score),
    lines_cleared: Math.floor(body.linesCleared),
    level: Math.floor(body.level),
    mode: body.mode === "daily" ? "daily" : "endless",
    dailyKey: typeof body.dailyKey === "string" ? body.dailyKey : null,
    created_at: new Date().toISOString()
  };

  memory.scores.push(row);
  memory.scores.sort((a, b) => b.score - a.score);
  memory.scores = memory.scores.slice(0, TOP_LIMIT);

  return json({ ok: true, score: row }, 201);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.endsWith("/run-token") && request.method === "GET") {
      return handleRunToken(url, env);
    }
    if (url.pathname.endsWith("/scores") && request.method === "GET") {
      return handleGetScores(url);
    }
    if (url.pathname.endsWith("/scores") && request.method === "POST") {
      return handlePostScores(request, env);
    }
    return json({ error: "not-found" }, 404);
  }
};
