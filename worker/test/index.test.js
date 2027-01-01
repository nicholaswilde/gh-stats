import { describe, it } from "node:test";
import assert from "node:assert/strict";
import worker, {
  MAX_EVENT_BODY_BYTES,
  constantTimeEqual,
  formatBadgeCount,
  renderBadgeSvg,
} from "../src/index.js";

function createMockDB(rowsOrOptions = []) {
  const opts = Array.isArray(rowsOrOptions)
    ? { flash_events: rowsOrOptions, profile_views: [] }
    : rowsOrOptions === null
      ? { flash_events: null, profile_views: null }
      : rowsOrOptions;
  const calls = [];
  function queryRows(sql, args) {
    if (/COALESCE\(SUM\(count\)/i.test(sql)) {
      if (opts.profileTotalError) {
        throw opts.profileTotalError;
      }
      const total =
        opts.profileTotal !== undefined
          ? opts.profileTotal
          : (opts.profile_views || []).reduce((acc, row) => {
              if (!args.length || row.username === args[0]) {
                return acc + (Number(row.count) || 0);
              }
              return acc;
            }, 0);
      return { results: [{ total }] };
    }
    if (/FROM profile_views/i.test(sql)) {
      if (opts.profileViewsError) {
        throw opts.profileViewsError;
      }
      return { results: opts.profile_views };
    }
    return { results: opts.flash_events };
  }
  return {
    calls,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async run() {
              calls.push({ sql, args });
              return { success: true };
            },
            async all() {
              calls.push({ sql, args });
              return queryRows(sql, args);
            },
          };
        },
        async all() {
          calls.push({ sql, args: [] });
          return queryRows(sql, []);
        },
      };
    },
  };
}

function makeEnv(overrides = {}) {
  return {
    ALLOWED_ORIGINS: "https://nicholaswilde.io,https://nicholaswilde.github.io",
    ALLOWED_OWNER: "nicholaswilde",
    STATS_API_TOKEN: "test-secret-token",
    DB: createMockDB(),
    ...overrides,
  };
}

function postEventRequest(body, headers = {}, extra = {}) {
  return new Request("https://flash-stats.nicholaswilde.io/event", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
    body,
    ...extra,
  });
}

describe("constantTimeEqual", () => {
  it("returns true for identical ASCII and UTF-8 strings", () => {
    assert.equal(constantTimeEqual("secret-token", "secret-token"), true);
    assert.equal(constantTimeEqual("héllo-🔐", "héllo-🔐"), true);
    assert.equal(constantTimeEqual("", ""), true);
  });

  it("returns false for same-length differing chars, different lengths, and non-strings", () => {
    assert.equal(constantTimeEqual("abcdef", "abcdeg"), false);
    assert.equal(constantTimeEqual("short", "longer"), false);
    assert.equal(constantTimeEqual("", "a"), false);
    assert.equal(constantTimeEqual(null, "a"), false);
    assert.equal(constantTimeEqual("a", undefined), false);
    assert.equal(constantTimeEqual(123, 123), false);
    assert.equal(constantTimeEqual({}, {}), false);
  });
});

describe("CORS and routing", () => {
  it("handles OPTIONS preflight with allowed origin and trims ALLOWED_ORIGINS", async () => {
    const env = makeEnv({
      ALLOWED_ORIGINS: " https://nicholaswilde.io , https://example.com ",
    });
    const req = new Request("https://flash-stats.nicholaswilde.io/event", {
      method: "OPTIONS",
      headers: { Origin: "https://example.com" },
    });
    const res = await worker.fetch(req, env);
    assert.equal(res.status, 204);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://example.com");
    assert.equal(res.headers.get("Access-Control-Allow-Methods"), "GET, POST, OPTIONS");
    assert.equal(res.headers.get("Access-Control-Allow-Headers"), "Content-Type, Authorization");
    assert.equal(res.headers.get("Vary"), "Origin");
  });

  it("omits Access-Control-Allow-Origin for disallowed or missing Origin", async () => {
    const env = makeEnv();
    const disallowed = await worker.fetch(
      new Request("https://flash-stats.nicholaswilde.io/event", {
        method: "OPTIONS",
        headers: { Origin: "https://evil.example" },
      }),
      env
    );
    assert.equal(disallowed.status, 204);
    assert.equal(disallowed.headers.get("Access-Control-Allow-Origin"), null);

    const missing = await worker.fetch(
      new Request("https://flash-stats.nicholaswilde.io/event", { method: "OPTIONS" }),
      env
    );
    assert.equal(missing.status, 204);
    assert.equal(missing.headers.get("Access-Control-Allow-Origin"), null);
  });

  it("echoes Origin when ALLOWED_ORIGINS includes wildcard *", async () => {
    const env = makeEnv({ ALLOWED_ORIGINS: "*" });
    const req = new Request("https://flash-stats.nicholaswilde.io/event", {
      method: "OPTIONS",
      headers: { Origin: "https://any-site.example" },
    });
    const res = await worker.fetch(req, env);
    assert.equal(res.status, 204);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://any-site.example");
  });

  it("returns 404 with CORS headers for unknown routes and wrong methods", async () => {
    const env = makeEnv();
    for (const [method, path] of [
      ["GET", "/unknown"],
      ["GET", "/event"],
      ["POST", "/stats"],
    ]) {
      const req = new Request(`https://flash-stats.nicholaswilde.io${path}`, {
        method,
        headers: { Origin: "https://nicholaswilde.io" },
      });
      const res = await worker.fetch(req, env);
      assert.equal(res.status, 404);
      assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://nicholaswilde.io");
      assert.deepEqual(await res.json(), { error: "Not found" });
    }
  });
});

describe("POST /event", () => {
  it("enforces STRICT_ORIGIN when enabled and wildcard is not configured", async () => {
    const payload = JSON.stringify({ repo: "nicholaswilde/esp32-web-flasher", version: "v1.0.0" });

    // Missing Origin rejected
    const dbMissing = createMockDB();
    const resMissing = await worker.fetch(
      postEventRequest(payload),
      makeEnv({ STRICT_ORIGIN: "true", DB: dbMissing })
    );
    assert.equal(resMissing.status, 403);
    assert.deepEqual(await resMissing.json(), { error: "Origin not allowed" });
    assert.equal(dbMissing.calls.length, 0);

    // Disallowed Origin rejected
    const dbEvil = createMockDB();
    const resEvil = await worker.fetch(
      postEventRequest(payload, { Origin: "https://evil.example" }),
      makeEnv({ STRICT_ORIGIN: "true", DB: dbEvil })
    );
    assert.equal(resEvil.status, 403);
    assert.equal(dbEvil.calls.length, 0);

    // Allowed Origin succeeds
    const resAllowed = await worker.fetch(
      postEventRequest(payload, { Origin: "https://nicholaswilde.io" }),
      makeEnv({ STRICT_ORIGIN: "true" })
    );
    assert.equal(resAllowed.status, 204);

    // STRICT_ORIGIN="1" with empty ALLOWED_ORIGINS rejects
    const resEmpty = await worker.fetch(
      postEventRequest(payload, { Origin: "https://nicholaswilde.io" }),
      makeEnv({ STRICT_ORIGIN: "1", ALLOWED_ORIGINS: "" })
    );
    assert.equal(resEmpty.status, 403);

    // STRICT_ORIGIN="true" with wildcard * allows missing Origin
    const resWildcard = await worker.fetch(
      postEventRequest(payload),
      makeEnv({ STRICT_ORIGIN: "true", ALLOWED_ORIGINS: "*" })
    );
    assert.equal(resWildcard.status, 204);

    // STRICT_ORIGIN unset or "false" allows missing Origin
    const resUnset = await worker.fetch(postEventRequest(payload), makeEnv());
    assert.equal(resUnset.status, 204);
    const resFalse = await worker.fetch(
      postEventRequest(payload),
      makeEnv({ STRICT_ORIGIN: "false" })
    );
    assert.equal(resFalse.status, 204);
  });

  it("validates Content-Type header", async () => {
    const payload = JSON.stringify({ repo: "nicholaswilde/repo", version: "v1.0.0" });

    for (const ct of ["application/json", "application/json; charset=utf-8", "text/plain"]) {
      const res = await worker.fetch(
        postEventRequest(payload, { "Content-Type": ct }),
        makeEnv()
      );
      assert.equal(res.status, 204);
    }

    // Omitted Content-Type succeeds
    const reqNoCt = new Request("https://flash-stats.nicholaswilde.io/event", {
      method: "POST",
      body: payload,
    });
    const resNoCt = await worker.fetch(reqNoCt, makeEnv());
    assert.equal(resNoCt.status, 204);

    // Unsupported Content-Type rejected with 415
    const resXml = await worker.fetch(
      postEventRequest(payload, { "Content-Type": "application/xml" }),
      makeEnv()
    );
    assert.equal(resXml.status, 415);
    assert.deepEqual(await resXml.json(), { error: "Unsupported Content-Type" });
  });

  it("rejects oversized payloads with 413 via Content-Length, stream, UTF-8 bytes, and boundary", async () => {
    const valid = JSON.stringify({ repo: "nicholaswilde/repo", version: "v1.0.0" });

    // Declared Content-Length > MAX_EVENT_BODY_BYTES
    const dbCl = createMockDB();
    const resCl = await worker.fetch(
      postEventRequest(valid, { "Content-Length": String(MAX_EVENT_BODY_BYTES + 1) }),
      makeEnv({ DB: dbCl })
    );
    assert.equal(resCl.status, 413);
    assert.deepEqual(await resCl.json(), { error: "Payload too large" });
    assert.equal(dbCl.calls.length, 0);

    // Streamed ReadableStream > MAX_EVENT_BODY_BYTES without Content-Length
    const stream = new ReadableStream({
      start(controller) {
        const enc = new TextEncoder();
        controller.enqueue(enc.encode('{"repo":"nicholaswilde/repo","version":"'));
        controller.enqueue(enc.encode("a".repeat(MAX_EVENT_BODY_BYTES)));
        controller.enqueue(enc.encode('"}'));
        controller.close();
      },
    });
    const dbStream = createMockDB();
    const resStream = await worker.fetch(
      postEventRequest(stream, {}, { duplex: "half" }),
      makeEnv({ DB: dbStream })
    );
    assert.equal(resStream.status, 413);
    assert.deepEqual(await resStream.json(), { error: "Payload too large" });
    assert.equal(dbStream.calls.length, 0);

    // Multi-byte UTF-8 body where string .length <= 1024 but byte length > 1024
    const multiByteBody = JSON.stringify({
      repo: "nicholaswilde/repo",
      version: "v1",
      pad: "€".repeat(400), // 400 chars, 1200 UTF-8 bytes
    });
    assert.ok(multiByteBody.length < MAX_EVENT_BODY_BYTES);
    assert.ok(new TextEncoder().encode(multiByteBody).byteLength > MAX_EVENT_BODY_BYTES);
    const resUtf8 = await worker.fetch(postEventRequest(multiByteBody), makeEnv());
    assert.equal(resUtf8.status, 413);

    // Exact boundary: 1024 bytes succeeds, 1025 bytes fails
    const exactBody = valid + " ".repeat(MAX_EVENT_BODY_BYTES - valid.length);
    assert.equal(new TextEncoder().encode(exactBody).byteLength, MAX_EVENT_BODY_BYTES);
    const resExact = await worker.fetch(postEventRequest(exactBody), makeEnv());
    assert.equal(resExact.status, 204);

    const overByOne = exactBody + " ";
    assert.equal(new TextEncoder().encode(overByOne).byteLength, MAX_EVENT_BODY_BYTES + 1);
    const resOver = await worker.fetch(postEventRequest(overByOne), makeEnv());
    assert.equal(resOver.status, 413);
  });

  it("validates JSON structure, repo format, allowed owner, and version length", async () => {
    // Empty body (body: null) -> 400
    const resEmpty = await worker.fetch(postEventRequest(null), makeEnv());
    assert.equal(resEmpty.status, 400);
    assert.deepEqual(await resEmpty.json(), { error: "Invalid JSON payload" });

    // Malformed JSON -> 400
    const resBadJson = await worker.fetch(postEventRequest("{bad"), makeEnv());
    assert.equal(resBadJson.status, 400);
    assert.deepEqual(await resBadJson.json(), { error: "Invalid JSON payload" });

    // Non-object JSON -> 400
    for (const nonObj of ["null", "[]"]) {
      const res = await worker.fetch(postEventRequest(nonObj), makeEnv());
      assert.equal(res.status, 400);
      assert.deepEqual(await res.json(), { error: "Invalid repo format" });
    }

    // Invalid repo format -> 400
    for (const badRepo of ["noslash", "a/b/c", "bad owner/repo"]) {
      const res = await worker.fetch(
        postEventRequest(JSON.stringify({ repo: badRepo, version: "v1.0.0" })),
        makeEnv()
      );
      assert.equal(res.status, 400);
      assert.deepEqual(await res.json(), { error: "Invalid repo format" });
    }

    // Disallowed owner -> 403
    const resOwner = await worker.fetch(
      postEventRequest(JSON.stringify({ repo: "someoneelse/repo", version: "v1.0.0" })),
      makeEnv()
    );
    assert.equal(resOwner.status, 403);
    assert.deepEqual(await resOwner.json(), { error: "Repository owner not allowed" });

    // Case-insensitive allowed owner -> 204
    const resCaseOwner = await worker.fetch(
      postEventRequest(JSON.stringify({ repo: "NicholasWilde/repo", version: "v1.0.0" })),
      makeEnv({ ALLOWED_OWNER: "nicholaswilde" })
    );
    assert.equal(resCaseOwner.status, 204);

    // Unset ALLOWED_OWNER allows any valid owner -> 204
    const resAnyOwner = await worker.fetch(
      postEventRequest(JSON.stringify({ repo: "anyone/repo", version: "v1.0.0" })),
      makeEnv({ ALLOWED_OWNER: "" })
    );
    assert.equal(resAnyOwner.status, 204);

    // Version missing, empty, or > 64 chars -> 400; 64 chars -> 204
    for (const badVersion of [undefined, "", "   ", "v".repeat(65)]) {
      const res = await worker.fetch(
        postEventRequest(JSON.stringify({ repo: "nicholaswilde/repo", version: badVersion })),
        makeEnv()
      );
      assert.equal(res.status, 400);
      assert.deepEqual(await res.json(), { error: "Invalid version (1..64 chars required)" });
    }

    const resMaxVersion = await worker.fetch(
      postEventRequest(JSON.stringify({ repo: "nicholaswilde/repo", version: "v".repeat(64) })),
      makeEnv()
    );
    assert.equal(resMaxVersion.status, 204);
  });

  it("trims fields, upserts into D1, and returns 204 with CORS headers", async () => {
    const db = createMockDB();
    const env = makeEnv({ DB: db });
    const req = postEventRequest(
      JSON.stringify({ repo: "  nicholaswilde/esp32-web-flasher  ", version: "  v1.4.2  " }),
      { Origin: "https://nicholaswilde.io" }
    );
    const res = await worker.fetch(req, env);
    assert.equal(res.status, 204);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://nicholaswilde.io");
    assert.equal(db.calls.length, 1);
    assert.match(db.calls[0].sql, /INSERT INTO flash_events/);
    assert.match(db.calls[0].sql, /ON CONFLICT \(day, repo, version\)/);
    assert.match(db.calls[0].sql, /DO UPDATE SET count = count \+ 1/);
    assert.match(db.calls[0].args[0], /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(db.calls[0].args[1], "nicholaswilde/esp32-web-flasher");
    assert.equal(db.calls[0].args[2], "v1.4.2");
  });
});

describe("GET /stats", () => {
  it("rejects unauthorized requests with 401", async () => {
    const cases = [
      [{ STATS_API_TOKEN: "" }, { Authorization: "Bearer test-secret-token" }],
      [{}, {}],
      [{}, { Authorization: "Basic dXNlcjpwYXNz" }],
      [{}, { Authorization: "Bearer wrong-token" }],
    ];
    for (const [envOverrides, headers] of cases) {
      const req = new Request("https://flash-stats.nicholaswilde.io/stats", {
        method: "GET",
        headers: { Origin: "https://nicholaswilde.io", ...headers },
      });
      const res = await worker.fetch(req, makeEnv(envOverrides));
      assert.equal(res.status, 401);
      assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://nicholaswilde.io");
      assert.deepEqual(await res.json(), { error: "Unauthorized" });
    }
  });

  it("accepts case-insensitive Bearer token and returns empty aggregation on null results", async () => {
    const db = createMockDB(null);
    const req = new Request("https://flash-stats.nicholaswilde.io/stats", {
      method: "GET",
      headers: { Authorization: "bearer   test-secret-token" },
    });
    const res = await worker.fetch(req, makeEnv({ DB: db }));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.equal(res.headers.get("Content-Type"), "application/json; charset=utf-8");
    assert.deepEqual(await res.json(), {
      total_flashes: 0,
      daily: {},
      by_repo: {},
      profile_views: {
        total_views: 0,
        daily: {},
        by_user: {},
      },
    });
  });

  it("aggregates D1 rows into total_flashes, daily, and by_repo", async () => {
    const db = createMockDB({
      flash_events: [
        { day: "2026-12-01", repo: "nicholaswilde/alpha", version: "v1.0.0", count: 3 },
        { day: "2026-12-01", repo: "nicholaswilde/alpha", version: "v1.1.0", count: "2" },
        { day: "2026-12-01", repo: "nicholaswilde/beta", version: "v2.0.0", count: 4 },
        { day: "2026-12-02", repo: "nicholaswilde/alpha", version: "v1.1.0", count: 5 },
        { day: "2026-12-02", repo: "nicholaswilde/beta", version: "v2.0.0", count: 0 },
        { day: "2026-12-02", repo: "nicholaswilde/beta", version: "v2.0.1", count: null },
      ],
      profile_views: [
        { day: "2026-12-01", username: "nicholaswilde", count: 12 },
        { day: "2026-12-02", username: "nicholaswilde", count: "8" },
        { day: "2026-12-02", username: "nicholaswilde", count: null },
      ],
    });
    const req = new Request("https://flash-stats.nicholaswilde.io/stats", {
      method: "GET",
      headers: {
        Origin: "https://nicholaswilde.github.io",
        Authorization: "Bearer test-secret-token",
      },
    });
    const res = await worker.fetch(req, makeEnv({ DB: db }));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://nicholaswilde.github.io");
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await res.json(), {
      total_flashes: 14,
      daily: {
        "2026-12-01": 9,
        "2026-12-02": 5,
      },
      by_repo: {
        "nicholaswilde/alpha": {
          total: 10,
          daily: {
            "2026-12-01": 5,
            "2026-12-02": 5,
          },
          versions: {
            "v1.0.0": 3,
            "v1.1.0": 7,
          },
        },
        "nicholaswilde/beta": {
          total: 4,
          daily: {
            "2026-12-01": 4,
            "2026-12-02": 0,
          },
          versions: {
            "v2.0.0": 4,
            "v2.0.1": 0,
          },
        },
      },
      profile_views: {
        total_views: 20,
        daily: {
          "2026-12-01": 12,
          "2026-12-02": 8,
        },
        by_user: {
          nicholaswilde: {
            total: 20,
            daily: {
              "2026-12-01": 12,
              "2026-12-02": 8,
            },
          },
        },
      },
    });
  });

  it("falls back to empty profile_views when table does not exist yet", async () => {
    const db = createMockDB({
      flash_events: [{ day: "2026-12-01", repo: "nicholaswilde/alpha", version: "v1.0.0", count: 2 }],
      profileViewsError: new Error("D1_ERROR: no such table: profile_views"),
    });
    const req = new Request("https://flash-stats.nicholaswilde.io/stats", {
      method: "GET",
      headers: { Authorization: "Bearer test-secret-token" },
    });
    const res = await worker.fetch(req, makeEnv({ DB: db }));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.total_flashes, 2);
    assert.deepEqual(body.profile_views, {
      total_views: 0,
      daily: {},
      by_user: {},
    });
  });

  it("rethrows unexpected errors querying profile_views", async () => {
    const db = createMockDB({
      flash_events: [],
      profileViewsError: new Error("D1_ERROR: database unavailable"),
    });
    const req = new Request("https://flash-stats.nicholaswilde.io/stats", {
      method: "GET",
      headers: { Authorization: "Bearer test-secret-token" },
    });
    await assert.rejects(() => worker.fetch(req, makeEnv({ DB: db })), /database unavailable/);
  });
});

describe("formatBadgeCount & renderBadgeSvg", () => {
  it("formats regular and abbreviated counts", () => {
    assert.equal(formatBadgeCount(0), "0");
    assert.equal(formatBadgeCount(999, true), "999");
    assert.equal(formatBadgeCount(1000, true), "1K");
    assert.equal(formatBadgeCount(1250, true), "1.3K");
    assert.equal(formatBadgeCount(1500, false), "1,500");
    assert.equal(formatBadgeCount(3400000, true), "3.4M");
    assert.equal(formatBadgeCount(2000000000, true), "2B");
  });

  it("renders valid SVG with XML escaping and style variants", () => {
    const forBadge = renderBadgeSvg({ label: "<script>&\"'", value: "42", color: "#abc" });
    assert.match(forBadge, /^<svg /);
    assert.ok(forBadge.includes('height="28"'));
    assert.ok(forBadge.includes('shape-rendering="crispEdges"'));
    assert.ok(forBadge.includes('text-rendering="geometricPrecision"'));
    assert.ok(forBadge.includes('letter-spacing="1.1"'));
    assert.ok(forBadge.includes('fill="#555555"'));
    assert.ok(forBadge.includes('fill="#aabbcc"'));
    assert.ok(!forBadge.includes("<script>"));
    assert.ok(forBadge.includes("&lt;SCRIPT&gt;&amp;&quot;&#39;"));
    assert.match(forBadge, /<text [^>]*>&lt;SCRIPT&gt;&amp;&quot;&#39;<\/text>/);
    assert.ok(!/<text [^>]*font-weight="bold"[^>]*>&lt;SCRIPT&gt;/.test(forBadge));
    assert.match(forBadge, /<text [^>]*font-weight="bold"[^>]*>42<\/text>/);

    const customLabelBg = renderBadgeSvg({
      label: "Views",
      value: "10k",
      color: "teal",
      labelColor: "1e1e2e",
    });
    assert.ok(customLabelBg.includes('fill="#1e1e2e"'));
    assert.ok(customLabelBg.includes('fill="#179299"'));
    assert.ok(customLabelBg.includes(">VIEWS<"));
    assert.ok(customLabelBg.includes(">10K<"));

    const flat = renderBadgeSvg({
      label: "Profile views",
      value: "42",
      color: "7C3AED",
      style: "flat",
    });
    assert.ok(flat.includes('height="20"'));
    assert.ok(flat.includes('clip-path="url(#r)"'));
    assert.ok(flat.includes('linearGradient id="s"'));
    assert.ok(flat.includes(">Profile views<"));
    assert.ok(flat.includes('fill="#7c3aed"'));

    const square = renderBadgeSvg({
      label: "Views",
      value: "7",
      color: "invalid",
      style: "flat-square",
    });
    assert.ok(square.includes('height="20"'));
    assert.ok(square.includes('shape-rendering="crispEdges"'));
    assert.ok(!square.includes("clipPath"));
    assert.ok(square.includes('fill="#8839ef"'));
  });
});

describe("GET /badge", () => {
  it("defaults username to ALLOWED_OWNER, upserts D1, and returns no-cache SVG", async () => {
    const db = createMockDB({ profileTotal: 42 });
    const req = new Request("https://flash-stats.nicholaswilde.io/badge", { method: "GET" });
    const res = await worker.fetch(req, makeEnv({ DB: db }));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Content-Type"), "image/svg+xml; charset=utf-8");
    assert.equal(
      res.headers.get("Cache-Control"),
      "max-age=0, no-cache, no-store, must-revalidate"
    );
    assert.equal(res.headers.get("Pragma"), "no-cache");
    assert.equal(res.headers.get("Expires"), "0");
    assert.equal(res.headers.get("ETag"), 'W/"nicholaswilde-42"');

    assert.equal(db.calls.length, 2);
    assert.match(db.calls[0].sql, /INSERT INTO profile_views/);
    assert.equal(db.calls[0].args[1], "nicholaswilde");
    assert.match(db.calls[1].sql, /SELECT COALESCE\(SUM\(count\), 0\)/);
    assert.equal(db.calls[1].args[0], "nicholaswilde");

    const svg = await res.text();
    assert.ok(svg.includes('height="28"'));
    assert.ok(svg.includes("PROFILE VIEWS"));
    assert.ok(svg.includes(">42<"));
    assert.ok(svg.includes('fill="#555555"'));
    assert.ok(svg.includes('fill="#8839ef"'));
    assert.ok(svg.includes('font-weight="bold"'));
  });

  it("supports base, abbreviated, label escaping, color, labelColor, style, and increment=false", async () => {
    const db = createMockDB({ profileTotal: 250 });
    const url =
      "https://flash-stats.nicholaswilde.io/badge" +
      "?username=NicholasWilde&base=1000&abbreviated=true" +
      "&label=%3Cscript%3E%26%22%27&color=7C3AED&labelColor=1e1e2e&style=flat&increment=false";
    const res = await worker.fetch(new Request(url), makeEnv({ DB: db }));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("ETag"), 'W/"nicholaswilde-1250"');
    assert.equal(db.calls.length, 1);
    assert.match(db.calls[0].sql, /SELECT COALESCE\(SUM\(count\), 0\)/);

    const svg = await res.text();
    assert.ok(svg.includes("&lt;script&gt;&amp;&quot;&#39;"));
    assert.ok(svg.includes(">1.3K<"));
    assert.ok(svg.includes('fill="#7c3aed"'));
    assert.ok(svg.includes('fill="#1e1e2e"'));
    assert.ok(svg.includes('height="20"'));
  });

  it("rejects invalid/missing usernames with 400 and disallowed owners with 403", async () => {
    const badReq = new Request("https://flash-stats.nicholaswilde.io/badge?username=-bad", {
      method: "GET",
    });
    const badRes = await worker.fetch(badReq, makeEnv());
    assert.equal(badRes.status, 400);

    const emptyReq = new Request("https://flash-stats.nicholaswilde.io/badge", { method: "GET" });
    const emptyRes = await worker.fetch(emptyReq, makeEnv({ ALLOWED_OWNER: "" }));
    assert.equal(emptyRes.status, 400);

    const otherReq = new Request("https://flash-stats.nicholaswilde.io/badge?username=someoneelse", {
      method: "GET",
    });
    const otherRes = await worker.fetch(otherReq, makeEnv());
    assert.equal(otherRes.status, 403);
  });

  it("returns 404 for POST /badge", async () => {
    const req = new Request("https://flash-stats.nicholaswilde.io/badge", { method: "POST" });
    const res = await worker.fetch(req, makeEnv());
    assert.equal(res.status, 404);
  });
});
