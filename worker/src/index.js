const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function parseAllowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function buildCorsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = parseAllowedOrigins(env);
  const headers = new Headers({
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Vary": "Origin",
  });

  if (origin && (allowed.includes("*") || allowed.includes(origin))) {
    headers.set("Access-Control-Allow-Origin", origin);
  }
  return headers;
}

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const aBytes = enc.encode(a);
  const bBytes = enc.encode(b);
  if (aBytes.length !== bBytes.length) return false;
  let diff = 0;
  for (let i = 0; i < aBytes.length; i += 1) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

function jsonResponse(body, status, corsHeaders, extraHeaders = {}) {
  const headers = new Headers(corsHeaders);
  headers.set("Content-Type", "application/json; charset=utf-8");
  for (const [key, value] of Object.entries(extraHeaders)) {
    headers.set(key, value);
  }
  return new Response(JSON.stringify(body), { status, headers });
}

async function handlePostEvent(request, env, corsHeaders) {
  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
  if (
    contentType &&
    !contentType.includes("application/json") &&
    !contentType.includes("text/plain")
  ) {
    return jsonResponse({ error: "Unsupported Content-Type" }, 415, corsHeaders);
  }

  let payload;
  try {
    const raw = await request.text();
    payload = JSON.parse(raw);
  } catch {
    return jsonResponse({ error: "Invalid JSON payload" }, 400, corsHeaders);
  }

  const repo = typeof payload?.repo === "string" ? payload.repo.trim() : "";
  const version = typeof payload?.version === "string" ? payload.version.trim() : "";

  if (!REPO_PATTERN.test(repo)) {
    return jsonResponse({ error: "Invalid repo format" }, 400, corsHeaders);
  }

  const allowedOwner = String(env.ALLOWED_OWNER || "").trim().toLowerCase();
  const [owner] = repo.split("/");
  if (allowedOwner && owner.toLowerCase() !== allowedOwner) {
    return jsonResponse({ error: "Repository owner not allowed" }, 403, corsHeaders);
  }

  if (!version || version.length > 64) {
    return jsonResponse({ error: "Invalid version (1..64 chars required)" }, 400, corsHeaders);
  }

  const day = new Date().toISOString().slice(0, 10);
  await env.DB.prepare(
    [
      "INSERT INTO flash_events (day, repo, version, count)",
      "VALUES (?, ?, ?, 1)",
      "ON CONFLICT (day, repo, version)",
      "DO UPDATE SET count = count + 1",
    ].join(" ")
  )
    .bind(day, repo, version)
    .run();

  return new Response(null, { status: 204, headers: corsHeaders });
}

async function handleGetStats(request, env, corsHeaders) {
  const expectedToken = String(env.STATS_API_TOKEN || "");
  const authHeader = request.headers.get("Authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  if (!expectedToken || !match || !constantTimeEqual(match[1].trim(), expectedToken)) {
    return jsonResponse({ error: "Unauthorized" }, 401, corsHeaders);
  }

  const { results } = await env.DB.prepare(
    "SELECT day, repo, version, count FROM flash_events ORDER BY day ASC, repo ASC, version ASC"
  ).all();

  let totalFlashes = 0;
  const daily = {};
  const byRepo = {};

  for (const row of results || []) {
    const count = Number(row.count) || 0;
    const day = row.day;
    const repo = row.repo;
    const version = row.version;

    totalFlashes += count;
    daily[day] = (daily[day] || 0) + count;

    if (!byRepo[repo]) {
      byRepo[repo] = { total: 0, daily: {}, versions: {} };
    }
    byRepo[repo].total += count;
    byRepo[repo].daily[day] = (byRepo[repo].daily[day] || 0) + count;
    byRepo[repo].versions[version] = (byRepo[repo].versions[version] || 0) + count;
  }

  return jsonResponse(
    {
      total_flashes: totalFlashes,
      daily,
      by_repo: byRepo,
    },
    200,
    corsHeaders,
    { "Cache-Control": "no-store" }
  );
}

export default {
  async fetch(request, env) {
    const corsHeaders = buildCorsHeaders(request, env);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/event") {
      return handlePostEvent(request, env, corsHeaders);
    }
    if (request.method === "GET" && url.pathname === "/stats") {
      return handleGetStats(request, env, corsHeaders);
    }

    return jsonResponse({ error: "Not found" }, 404, corsHeaders);
  },
};
