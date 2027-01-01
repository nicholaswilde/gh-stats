const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const USERNAME_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
export const MAX_EVENT_BODY_BYTES = 1024;

const BADGE_COLORS = {
  blue: "007ec6",
  brightgreen: "44cc11",
  green: "97ca00",
  yellow: "dfb317",
  orange: "fe7d37",
  red: "e05d44",
  purple: "8839ef",
  pink: "ea76cb",
  mauve: "8839ef",
  teal: "179299",
  lavender: "7287fd",
  peach: "fe640b",
  lightgrey: "9f9f9f",
  gray: "555555",
  grey: "555555",
};

const DEFAULT_BADGE_COLOR = "8839ef";
const DEFAULT_LABEL_COLOR = "555555";
const DEFAULT_BADGE_STYLE = "for-the-badge";

function escapeXml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function resolveBadgeColor(raw, fallback = DEFAULT_BADGE_COLOR) {
  const val = String(raw || "").trim().toLowerCase();
  if (!val) return fallback;
  if (BADGE_COLORS[val]) return BADGE_COLORS[val];
  const hex = val.startsWith("#") ? val.slice(1) : val;
  if (/^[0-9a-f]{3}$/.test(hex)) {
    return `${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`;
  }
  if (/^[0-9a-f]{6}$/.test(hex)) {
    return hex;
  }
  return fallback;
}

function estimateTextWidth(text, fontSize, letterSpacing = 0, bold = false) {
  let width = 0;
  for (const ch of text) {
    if (/[ilI1.,:;|!' ]/.test(ch)) {
      width += 0.45;
    } else if (/[mwMW]/.test(ch)) {
      width += 0.95;
    } else if (/[A-Z]/.test(ch)) {
      width += 0.72;
    } else {
      width += 0.65;
    }
  }
  return width * fontSize * (bold ? 1.08 : 1) + Math.max(0, text.length - 1) * letterSpacing;
}

function pickTextColor(hex6) {
  const channels = [0, 2, 4].map((offset) => {
    const srgb = parseInt(hex6.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  return luminance > 0.192 ? "#11111b" : "#ffffff";
}

export function formatBadgeCount(count, abbreviated = false) {
  const n = Number(count) || 0;
  if (abbreviated && n >= 1000) {
    const units = [
      [1e9, "B"],
      [1e6, "M"],
      [1e3, "K"],
    ];
    for (const [threshold, suffix] of units) {
      if (n >= threshold) {
        const formatted = (n / threshold).toFixed(1).replace(/\.0$/, "");
        return `${formatted}${suffix}`;
      }
    }
  }
  return n.toLocaleString("en-US");
}

export function renderBadgeSvg({
  label,
  value,
  color = DEFAULT_BADGE_COLOR,
  labelColor = DEFAULT_LABEL_COLOR,
  style = DEFAULT_BADGE_STYLE,
}) {
  const resolvedStyle =
    style === "flat" || style === "flat-square" || style === "for-the-badge"
      ? style
      : DEFAULT_BADGE_STYLE;
  const leftHex = resolveBadgeColor(labelColor, DEFAULT_LABEL_COLOR);
  const rightHex = resolveBadgeColor(color, DEFAULT_BADGE_COLOR);
  const leftBg = `#${leftHex}`;
  const rightBg = `#${rightHex}`;
  const leftTextColor = pickTextColor(leftHex);
  const rightTextColor = pickTextColor(rightHex);

  const isForTheBadge = resolvedStyle === "for-the-badge";
  const rawLabel = String(label ?? "");
  const rawValue = String(value ?? "");
  const displayLabel = isForTheBadge ? rawLabel.toUpperCase() : rawLabel;
  const displayValue = isForTheBadge ? rawValue.toUpperCase() : rawValue;

  const height = isForTheBadge ? 28 : 20;
  const fontSize = isForTheBadge ? 10 : 11;
  const letterSpacing = isForTheBadge ? 1.1 : 0;
  const textY = isForTheBadge ? 17.5 : 14;

  const leftWidth = isForTheBadge
    ? Math.max(24, Math.ceil(estimateTextWidth(displayLabel, 10, 1.1, false) + 20))
    : Math.max(24, Math.ceil(estimateTextWidth(displayLabel, 11, 0, false) + 12));
  const rightWidth = isForTheBadge
    ? Math.max(24, Math.ceil(estimateTextWidth(displayValue, 10, 1.1, true) + 22))
    : Math.max(24, Math.ceil(estimateTextWidth(displayValue, 11, 0, false) + 12));
  const totalWidth = leftWidth + rightWidth;

  const leftX = leftWidth / 2;
  const rightX = leftWidth + rightWidth / 2;

  const safeLabel = escapeXml(displayLabel);
  const safeValue = escapeXml(displayValue);
  const ariaLabel = escapeXml(`${displayLabel}: ${displayValue}`);

  let defs = "";
  let shapes = "";
  let textGroupAttrs = "";
  let valueAttrs = "";

  if (resolvedStyle === "flat") {
    defs =
      `<linearGradient id="s" x2="0" y2="100%">` +
      `<stop offset="0" stop-color="#bbb" stop-opacity=".1"/>` +
      `<stop offset="1" stop-opacity=".1"/>` +
      `</linearGradient>` +
      `<clipPath id="r"><rect width="${totalWidth}" height="${height}" rx="3" fill="#fff"/></clipPath>`;
    shapes =
      `<g clip-path="url(#r)">` +
      `<rect width="${leftWidth}" height="${height}" fill="${leftBg}"/>` +
      `<rect x="${leftWidth}" width="${rightWidth}" height="${height}" fill="${rightBg}"/>` +
      `<rect width="${totalWidth}" height="${height}" fill="url(#s)"/>` +
      `</g>`;
    textGroupAttrs =
      `fill="#fff" text-anchor="middle" text-rendering="geometricPrecision" ` +
      `font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="${fontSize}"`;
  } else {
    shapes =
      `<g shape-rendering="crispEdges">` +
      `<rect width="${leftWidth}" height="${height}" fill="${leftBg}"/>` +
      `<rect x="${leftWidth}" width="${rightWidth}" height="${height}" fill="${rightBg}"/>` +
      `</g>`;
    if (isForTheBadge) {
      textGroupAttrs =
        `fill="#fff" text-anchor="middle" text-rendering="geometricPrecision" ` +
        `font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="${fontSize}" ` +
        `letter-spacing="${letterSpacing}"`;
      valueAttrs = ' font-weight="bold"';
    } else {
      textGroupAttrs =
        `fill="#fff" text-anchor="middle" text-rendering="geometricPrecision" ` +
        `font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="${fontSize}"`;
    }
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="${height}" role="img" aria-label="${ariaLabel}">`,
    `<title>${ariaLabel}</title>`,
    defs,
    shapes,
    `<g ${textGroupAttrs}>`,
    `<text x="${leftX}" y="${textY}" fill="${leftTextColor}">${safeLabel}</text>`,
    `<text x="${rightX}" y="${textY}" fill="${rightTextColor}"${valueAttrs}>${safeValue}</text>`,
    "</g>",
    "</svg>",
  ].join("");
}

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

function isStrictOriginEnabled(env) {
  const val = String(env.STRICT_ORIGIN || "").trim().toLowerCase();
  return val === "true" || val === "1";
}

async function readBodyWithLimit(request, maxBytes) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(combined);
}

export function constantTimeEqual(a, b) {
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
  const allowedOrigins = parseAllowedOrigins(env);
  if (isStrictOriginEnabled(env) && !allowedOrigins.includes("*")) {
    const origin = request.headers.get("Origin");
    if (!origin || !allowedOrigins.includes(origin)) {
      return jsonResponse({ error: "Origin not allowed" }, 403, corsHeaders);
    }
  }

  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
  if (
    contentType &&
    !contentType.includes("application/json") &&
    !contentType.includes("text/plain")
  ) {
    return jsonResponse({ error: "Unsupported Content-Type" }, 415, corsHeaders);
  }

  const contentLength = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_EVENT_BODY_BYTES) {
    return jsonResponse({ error: "Payload too large" }, 413, corsHeaders);
  }

  const raw = await readBodyWithLimit(request, MAX_EVENT_BODY_BYTES);
  if (raw === null) {
    return jsonResponse({ error: "Payload too large" }, 413, corsHeaders);
  }

  let payload;
  try {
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

async function handleGetBadge(request, env, corsHeaders) {
  const url = new URL(request.url);
  const rawUsername = url.searchParams.get("username") || String(env.ALLOWED_OWNER || "");
  const username = rawUsername.trim().toLowerCase();

  if (!USERNAME_PATTERN.test(username)) {
    return jsonResponse({ error: "Invalid username" }, 400, corsHeaders);
  }

  const allowedOwner = String(env.ALLOWED_OWNER || "").trim().toLowerCase();
  if (allowedOwner && username !== allowedOwner) {
    return jsonResponse({ error: "Username not allowed" }, 403, corsHeaders);
  }

  const label = (url.searchParams.get("label") || "").trim().slice(0, 64) || "Profile views";
  const color = url.searchParams.get("color") || DEFAULT_BADGE_COLOR;
  const labelColor = url.searchParams.get("labelColor") || DEFAULT_LABEL_COLOR;
  const rawStyle = (url.searchParams.get("style") || "").trim().toLowerCase();
  const style =
    rawStyle === "flat" || rawStyle === "flat-square" || rawStyle === "for-the-badge"
      ? rawStyle
      : DEFAULT_BADGE_STYLE;

  const rawBase = (url.searchParams.get("base") || "").trim();
  const base = /^\d+$/.test(rawBase) ? Math.min(Number(rawBase), Number.MAX_SAFE_INTEGER) : 0;

  const abbrevVal = (url.searchParams.get("abbreviated") || "").trim().toLowerCase();
  const abbreviated = abbrevVal === "true" || abbrevVal === "1";

  const incVal = (url.searchParams.get("increment") || "").trim().toLowerCase();
  const shouldIncrement = incVal !== "false" && incVal !== "0";

  if (shouldIncrement) {
    const day = new Date().toISOString().slice(0, 10);
    await env.DB.prepare(
      [
        "INSERT INTO profile_views (day, username, count)",
        "VALUES (?, ?, 1)",
        "ON CONFLICT (day, username)",
        "DO UPDATE SET count = count + 1",
      ].join(" ")
    )
      .bind(day, username)
      .run();
  }

  const totalRes = await env.DB.prepare(
    "SELECT COALESCE(SUM(count), 0) AS total FROM profile_views WHERE username = ?"
  )
    .bind(username)
    .all();

  const dbTotal = Number(totalRes?.results?.[0]?.total) || 0;
  const displayCount = dbTotal + base;
  const value = formatBadgeCount(displayCount, abbreviated);
  const svg = renderBadgeSvg({ label, value, color, labelColor, style });

  const headers = new Headers(corsHeaders);
  headers.set("Content-Type", "image/svg+xml; charset=utf-8");
  headers.set("Cache-Control", "max-age=0, no-cache, no-store, must-revalidate");
  headers.set("Pragma", "no-cache");
  headers.set("Expires", "0");
  headers.set("ETag", `W/"${username}-${displayCount}"`);

  return new Response(svg, { status: 200, headers });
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

  let profileRows = [];
  try {
    const profileRes = await env.DB.prepare(
      "SELECT day, username, count FROM profile_views ORDER BY day ASC, username ASC"
    ).all();
    profileRows = profileRes?.results || [];
  } catch (err) {
    if (!/no such table/i.test(String(err?.message || err))) {
      throw err;
    }
  }

  let totalViews = 0;
  const profileDaily = {};
  const byUser = {};

  for (const row of profileRows) {
    const count = Number(row.count) || 0;
    const day = row.day;
    const username = row.username;

    totalViews += count;
    profileDaily[day] = (profileDaily[day] || 0) + count;

    if (!byUser[username]) {
      byUser[username] = { total: 0, daily: {} };
    }
    byUser[username].total += count;
    byUser[username].daily[day] = (byUser[username].daily[day] || 0) + count;
  }

  return jsonResponse(
    {
      total_flashes: totalFlashes,
      daily,
      by_repo: byRepo,
      profile_views: {
        total_views: totalViews,
        daily: profileDaily,
        by_user: byUser,
      },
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
    if (request.method === "GET" && url.pathname === "/badge") {
      return handleGetBadge(request, env, corsHeaders);
    }

    return jsonResponse({ error: "Not found" }, 404, corsHeaders);
  },
};
