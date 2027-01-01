const crypto = require("crypto");
const fs = require("fs");
const { test, expect } = require("@playwright/test");

function buildSampleData() {
  const historyAlpha = {};
  const historyBeta = {};
  const flashDaily = {};
  const flashAlphaDaily = {};

  for (let i = 1; i <= 40; i += 1) {
    const day = `2026-01-${String(i).padStart(2, "0")}`;
    const d = i <= 31 ? day : `2026-02-${String(i - 31).padStart(2, "0")}`;
    historyAlpha[d] = {
      stars: 100 + i,
      forks: 20 + Math.floor(i / 4),
      open_issues: 3,
      downloads: 500 + i * 5,
      views: 100,
      unique_views: 60,
      clones: 25,
      unique_clones: 15,
    };
    historyBeta[d] = {
      stars: 50 + i,
      forks: 10 + Math.floor(i / 5),
      open_issues: 1,
      downloads: 200 + i * 2,
      views: 50,
      unique_views: 30,
      clones: 10,
      unique_clones: 5,
    };
    flashDaily[d] = 4;
    flashAlphaDaily[d] = 4;
  }

  return {
    title: "GitHub Stats",
    updated_at: "2026-02-09T00:30:00Z",
    repos: {
      "alice/alpha-bot": {
        full_name: "alice/alpha-bot",
        description: "ESP32 firmware automation",
        language: "Python",
        html_url: "https://github.com/alice/alpha-bot",
        stars: 140,
        forks: 30,
        open_issues: 3,
        total_downloads: 700,
        history: historyAlpha,
        referrers: [{ referrer: "github.com", count: 120, uniques: 80 }],
        paths: [{ path: "/alice/alpha-bot", title: "Alpha Bot", count: 250, uniques: 140 }],
        releases: [
          {
            tag: "v1.2.0",
            name: "v1.2.0",
            published_at: "2026-02-01",
            downloads: 700,
            assets: [
              { name: "alpha-v1.2.0.bin", downloads: 500 },
              { name: "alpha-v1.2.0.sha256", downloads: 200 },
            ],
          },
        ],
      },
      "alice/beta-ui": {
        full_name: "alice/beta-ui",
        description: "Dashboard UI toolkit",
        language: "JavaScript",
        html_url: "https://github.com/alice/beta-ui",
        stars: 90,
        forks: 18,
        open_issues: 1,
        total_downloads: 280,
        history: historyBeta,
        referrers: [{ referrer: "google.com", count: 60, uniques: 45 }],
        paths: [{ path: "/alice/beta-ui", title: "Beta UI", count: 130, uniques: 90 }],
        releases: [
          {
            tag: "v0.9.0",
            name: "v0.9.0",
            published_at: "2026-01-15",
            downloads: 280,
            assets: [{ name: "beta-ui.tar.gz", downloads: 280 }],
          },
        ],
      },
    },
    flasher: {
      total_flashes: 160,
      daily: flashDaily,
      by_repo: {
        "alice/alpha-bot": {
          total: 160,
          daily: flashAlphaDaily,
          versions: { "v1.2.0": 110, "v1.1.0": 50 },
        },
      },
    },
  };
}

function encryptEnvelope(data, passphrase) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(passphrase, salt, 250000, 32, "sha256");
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(data), "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return {
    encrypted: true,
    title: data.title,
    updated_at: data.updated_at,
    kdf: "PBKDF2-SHA256",
    iterations: 250000,
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    ciphertext: Buffer.concat([encrypted, tag]).toString("base64"),
  };
}

test.beforeEach(async ({ page }) => {
  await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
});

test("shows empty state when stats.json returns 404", async ({ page }) => {
  await page.route("**/data/stats.json", (route) =>
    route.fulfill({ status: 404, contentType: "application/json", body: "{}" })
  );

  await page.goto("/");
  await expect(page.locator("#empty-state")).toBeVisible();
  await expect(page.locator("#dashboard-main")).toBeHidden();
  await expect(page.locator("#export-group")).toBeHidden();
});

test("renders plaintext dashboard, filters, sorts, expands, and toggles theme", async ({
  page,
}) => {
  const sample = buildSampleData();
  await page.route("**/data/stats.json", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(sample),
    })
  );

  await page.goto("/");
  await expect(page.locator("#dashboard-main")).toBeVisible();
  await expect(page).toHaveTitle("GitHub Stats");
  await expect(page.locator("#dashboard-title")).toHaveText("GitHub Stats");
  await expect(page.locator("#dashboard-title")).toHaveAttribute(
    "href",
    "https://github.com/nicholaswilde/gh-stats"
  );
  await expect(page.locator("#dashboard-title")).toHaveAttribute("target", "_blank");
  await expect(page.locator("#dashboard-title")).toHaveAttribute(
    "rel",
    "noopener noreferrer"
  );

  // KPI totals in default 30d window
  await expect(page.locator("#kpi-stars-val")).toHaveText("230");
  await expect(page.locator("#kpi-forks-val")).toHaveText("48");
  await expect(page.locator("#kpi-downloads-val")).toHaveText("980");
  await expect(page.locator("#kpi-views-val")).toHaveText("4,500");
  await expect(page.locator("#kpi-clones-val")).toHaveText("1,050");
  await expect(page.locator("#kpi-flashes-val")).toHaveText("120");

  // Overview table sorting by name ascending then search filtering
  await page.locator('#repos-overview-table th[data-sort="name"]').click();
  await expect(
    page.locator("#repos-overview-body tr").first().locator(".repo-link-btn")
  ).toHaveText("alice/alpha-bot");

  await page.locator("#repo-search").fill("beta");
  await expect(page.locator("#repos-overview-body tr")).toHaveCount(1);
  await expect(page.locator("#repos-overview-body")).toContainText("alice/beta-ui");
  await page.locator("#repo-search").fill("");

  // Expand release assets & flasher versions
  const releaseBtn = page.locator("#releases-body .expand-btn").first();
  await releaseBtn.click();
  await expect(page.locator("#release-detail-0")).toBeVisible();
  await expect(page.locator("#release-detail-0")).toContainText("alpha-v1.2.0.bin");

  const flasherBtn = page.locator("#flasher-table-body .expand-btn").first();
  await flasherBtn.click();
  await expect(page.locator("#flasher-detail-0")).toBeVisible();
  await expect(page.locator("#flasher-detail-0")).toContainText("v1.2.0");

  // Filter by single repo and verify URL sync + KPI update
  await page.locator("#repo-select").selectOption("alice/beta-ui");
  await expect(page).toHaveURL(/repo=alice%2Fbeta-ui/);
  await expect(page.locator("#kpi-stars-val")).toHaveText("90");
  await expect(page.locator("#repos-overview-section")).toBeHidden();

  // Switch date range to All
  await page.locator('.range-btn[data-range="all"]').click();
  await expect(page).toHaveURL(/range=all/);
  await expect(page.locator("#kpi-views-val")).toHaveText("2,000");

  // Toggle Mocha <-> Latte theme
  await page.locator("#theme-toggle").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "latte");
  await expect(page.locator("#theme-toggle")).toHaveText("Mocha Mode");
  const storedTheme = await page.evaluate(() => localStorage.getItem("gh_stats_theme"));
  expect(storedTheme).toBe("latte");

  await page.locator("#theme-toggle").click();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", "latte");
});

test("handles encrypted payload unlock, wrong passphrase error, and re-lock", async ({
  page,
}) => {
  const sample = buildSampleData();
  const envelope = encryptEnvelope(sample, "secret-passphrase");

  await page.route("**/data/stats.json", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(envelope),
    })
  );

  await page.goto("/");
  await expect(page.locator("#unlock-overlay")).toBeVisible();
  await expect(page.locator("#dashboard-main")).toBeHidden();

  // Wrong passphrase shows error
  await page.locator("#passphrase-input").fill("wrong-passphrase");
  await page.locator("#unlock-btn").click();
  await expect(page.locator("#unlock-error")).toContainText("Incorrect passphrase");
  await expect(page.locator("#dashboard-main")).toBeHidden();

  // Correct passphrase unlocks dashboard
  await page.locator("#passphrase-input").fill("secret-passphrase");
  await page.locator("#unlock-btn").click();
  await expect(page.locator("#dashboard-main")).toBeVisible();
  await expect(page.locator("#unlock-overlay")).toBeHidden();
  await expect(page.locator("#kpi-stars-val")).toHaveText("230");

  // Lock button re-locks and clears sessionStorage
  await expect(page.locator("#lock-btn")).toBeVisible();
  await page.locator("#lock-btn").click();
  await expect(page.locator("#unlock-overlay")).toBeVisible();
  await expect(page.locator("#dashboard-main")).toBeHidden();
  const cached = await page.evaluate(() =>
    sessionStorage.getItem("gh_stats_passphrase")
  );
  expect(cached).toBeNull();
});

test("paginates and searches releases table and links release tags", async ({
  page,
}) => {
  const sample = buildSampleData();
  const alphaReleases = [];
  for (let i = 28; i >= 1; i -= 1) {
    const day = String(i).padStart(2, "0");
    const isTop = i === 28;
    alphaReleases.push({
      tag: isTop ? "v1.28.0-rc1" : `v1.${i}.0`,
      name: isTop ? "Holiday Special" : `v1.${i}.0`,
      published_at: `2026-02-${day}`,
      downloads: i * 10,
      assets: [{ name: `alpha-v1.${i}.0.bin`, downloads: i * 10 }],
    });
  }
  sample.repos["alice/alpha-bot"].releases = alphaReleases;
  sample.repos["alice/no-url-repo"] = {
    full_name: "alice/no-url-repo",
    description: "Repo without URL",
    language: "Python",
    html_url: "",
    stars: 5,
    forks: 1,
    open_issues: 0,
    total_downloads: 10,
    history: {},
    referrers: [],
    paths: [],
    releases: [
      {
        tag: "v0.1.0",
        name: "Initial Release",
        published_at: "2026-01-10",
        downloads: 10,
        assets: [{ name: "no-url.tar.gz", downloads: 10 }],
      },
    ],
  };

  await page.route("**/data/stats.json", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(sample),
    })
  );

  await page.goto("/");
  await expect(page.locator("#dashboard-main")).toBeVisible();

  const primaryRows = page.locator("#releases-body tr:not(.detail-row)");
  await expect(primaryRows).toHaveCount(25);
  await expect(page.locator("#releases-count")).toHaveText(
    "Showing 25 of 30 releases"
  );
  await expect(page.locator("#releases-more-btn")).toBeVisible();
  await expect(page.locator("#releases-more-btn")).toHaveText(
    "Show more (5 remaining)"
  );

  const firstLink = primaryRows.first().locator("a.release-link");
  await expect(firstLink).toHaveText("Holiday Special");
  await expect(firstLink).toHaveAttribute(
    "href",
    "https://github.com/alice/alpha-bot/releases/tag/v1.28.0-rc1"
  );
  await expect(firstLink).toHaveAttribute("target", "_blank");
  await expect(firstLink).toHaveAttribute("rel", "noopener noreferrer");

  // Expand first row, load remaining rows, verify expanded state stays open and row 25 expands
  await primaryRows.first().locator(".expand-btn").click();
  await expect(page.locator("#release-detail-0")).toBeVisible();

  await page.locator("#releases-more-btn").click();
  await expect(primaryRows).toHaveCount(30);
  await expect(page.locator("#releases-more-btn")).toBeHidden();
  await expect(page.locator("#releases-count")).toHaveText(
    "Showing 30 of 30 releases"
  );
  await expect(page.locator("#release-detail-0")).toBeVisible();

  await primaryRows.nth(25).locator(".expand-btn").click();
  await expect(page.locator("#release-detail-25")).toBeVisible();
  await expect(page.locator("#release-detail-25")).toContainText("alpha-v1.3.0.bin");

  // Repo without html_url renders <strong> instead of link
  const noUrlRow = primaryRows.last();
  await expect(noUrlRow.locator("strong")).toHaveText("Initial Release");
  await expect(noUrlRow.locator("a.release-link")).toHaveCount(0);

  // Search by tag, release name, and repo
  await page.locator("#release-search").fill("v1.28.0-rc1");
  await expect(primaryRows).toHaveCount(1);
  await expect(page.locator("#releases-more-btn")).toBeHidden();
  await primaryRows.first().locator(".expand-btn").click();
  await expect(page.locator("#release-detail-0")).toBeVisible();

  await page.locator("#release-search").fill("Holiday Special");
  await expect(primaryRows).toHaveCount(1);
  await expect(primaryRows.first()).toContainText("alice/alpha-bot");

  await page.locator("#release-search").fill("beta-ui");
  await expect(primaryRows).toHaveCount(1);
  await expect(primaryRows.first()).toContainText("alice/beta-ui");

  // Empty search result hides footer
  await page.locator("#release-search").fill("no-such-release");
  await expect(page.locator("#releases-body")).toContainText("No releases found.");
  await expect(page.locator("#releases-footer")).toBeHidden();

  // Clearing search resets pagination to 25 rows
  await page.locator("#release-search").fill("");
  await expect(primaryRows).toHaveCount(25);
  await expect(page.locator("#releases-more-btn")).toBeVisible();
});

test("surfaces repo external links, description, and open issues", async ({
  page,
}) => {
  const sample = buildSampleData();
  sample.repos["alice/no-meta"] = {
    full_name: "alice/no-meta",
    description: "",
    language: "Go",
    html_url: "",
    stars: 12,
    forks: 2,
    open_issues: 0,
    total_downloads: 0,
    history: {},
    referrers: [],
    paths: [],
    releases: [],
  };

  await page.route("**/data/stats.json", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(sample),
    })
  );

  await page.goto("/");
  await expect(page.locator("#dashboard-main")).toBeVisible();

  // All-repos view: banner hidden, external link on repos with html_url, absent without
  await expect(page.locator("#repo-banner")).toBeHidden();

  const alphaRow = page
    .locator("#repos-overview-body tr")
    .filter({ hasText: "alice/alpha-bot" });
  const alphaExternal = alphaRow.locator("a.repo-external-link");
  await expect(alphaExternal).toHaveAttribute(
    "href",
    "https://github.com/alice/alpha-bot"
  );
  await expect(alphaExternal).toHaveAttribute("target", "_blank");
  await expect(alphaExternal).toHaveAttribute("rel", "noopener noreferrer");
  await expect(alphaExternal).toHaveAttribute(
    "aria-label",
    "Open alice/alpha-bot on GitHub"
  );

  const noMetaRow = page
    .locator("#repos-overview-body tr")
    .filter({ hasText: "alice/no-meta" });
  await expect(noMetaRow.locator(".repo-link-btn")).toHaveText("alice/no-meta");
  await expect(noMetaRow.locator("a.repo-external-link")).toHaveCount(0);

  // Clicking repo button filters dashboard and renders single-repo banner
  await alphaRow.locator(".repo-link-btn").click();
  await expect(page.locator("#repos-overview-section")).toBeHidden();
  await expect(page.locator("#repo-banner")).toBeVisible();
  await expect(page.locator("#repo-banner-name")).toHaveText("alice/alpha-bot");
  await expect(page.locator("#repo-banner-desc")).toBeVisible();
  await expect(page.locator("#repo-banner-desc")).toHaveText(
    "ESP32 firmware automation"
  );
  await expect(page.locator("#repo-banner-issues")).toHaveText("3 open issues");
  await expect(page.locator("#repo-banner-link")).toBeVisible();
  await expect(page.locator("#repo-banner-link")).toHaveAttribute(
    "href",
    "https://github.com/alice/alpha-bot"
  );
  await expect(page.locator("#repo-banner-link")).toHaveAttribute(
    "target",
    "_blank"
  );
  await expect(page.locator("#repo-banner-link")).toHaveAttribute(
    "rel",
    "noopener noreferrer"
  );

  // Singular open issue + description on alice/beta-ui
  await page.locator("#repo-select").selectOption("alice/beta-ui");
  await expect(page.locator("#repo-banner-desc")).toBeVisible();
  await expect(page.locator("#repo-banner-desc")).toHaveText(
    "Dashboard UI toolkit"
  );
  await expect(page.locator("#repo-banner-issues")).toHaveText("1 open issue");
  await expect(page.locator("#repo-banner-link")).toHaveAttribute(
    "href",
    "https://github.com/alice/beta-ui"
  );

  // Empty description and html_url hide description/link while keeping 0 open issues
  await page.locator("#repo-select").selectOption("alice/no-meta");
  await expect(page.locator("#repo-banner")).toBeVisible();
  await expect(page.locator("#repo-banner-desc")).toBeHidden();
  await expect(page.locator("#repo-banner-link")).toBeHidden();
  await expect(page.locator("#repo-banner-issues")).toHaveText("0 open issues");

  // Returning to all repos hides banner and restores overview table
  await page.locator("#repo-select").selectOption("all");
  await expect(page.locator("#repo-banner")).toBeHidden();
  await expect(page.locator("#repos-overview-section")).toBeVisible();
});

test("filters repositories overview by clickable language pill and select", async ({
  page,
}) => {
  const sample = buildSampleData();
  sample.repos["alice/gamma-cli"] = {
    full_name: "alice/gamma-cli",
    description: "CLI automation tool",
    language: "Python",
    html_url: "https://github.com/alice/gamma-cli",
    stars: 200,
    forks: 40,
    open_issues: 2,
    total_downloads: 400,
    history: {},
    referrers: [],
    paths: [],
    releases: [],
  };
  sample.repos["alice/no-lang"] = {
    full_name: "alice/no-lang",
    description: "Docs only repo",
    language: "",
    html_url: "",
    stars: 10,
    forks: 1,
    open_issues: 0,
    total_downloads: 0,
    history: {},
    referrers: [],
    paths: [],
    releases: [],
  };

  await page.route("**/data/stats.json", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(sample),
    })
  );

  await page.goto("/");
  await expect(page.locator("#dashboard-main")).toBeVisible();

  const rows = page.locator("#repos-overview-body tr");
  await expect(rows).toHaveCount(4);

  // Unlabeled repo renders non-clickable span.lang-pill; labeled repos render button.lang-pill
  const noLangRow = rows.filter({ hasText: "alice/no-lang" });
  await expect(noLangRow.locator("span.lang-pill")).toHaveText("—");
  await expect(noLangRow.locator("button.lang-pill")).toHaveCount(0);

  const pythonPill = rows
    .filter({ hasText: "alice/alpha-bot" })
    .locator("button.lang-pill");
  await expect(pythonPill).toHaveText("Python");
  await expect(pythonPill).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#lang-filter-clear")).toBeHidden();

  // Clicking a language pill filters rows, marks pill active, and syncs controls
  await pythonPill.click();
  await expect(rows).toHaveCount(2);
  await expect(
    rows.nth(0).locator(".repo-link-btn")
  ).toHaveText("alice/gamma-cli");
  await expect(
    rows.nth(1).locator(".repo-link-btn")
  ).toHaveText("alice/alpha-bot");
  await expect(
    rows.nth(0).locator("button.lang-pill")
  ).toHaveClass(/active/);
  await expect(
    rows.nth(0).locator("button.lang-pill")
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#lang-filter")).toHaveValue("Python");
  await expect(page.locator("#lang-filter-clear")).toBeVisible();
  await expect(page.locator("#lang-filter-clear")).toContainText(
    "Language: Python"
  );

  // Combines with #repo-search
  await page.locator("#repo-search").fill("alpha");
  await expect(rows).toHaveCount(1);
  await expect(rows.first().locator(".repo-link-btn")).toHaveText(
    "alice/alpha-bot"
  );
  await page.locator("#repo-search").fill("");
  await expect(rows).toHaveCount(2);

  // Combines with column sorting while keeping language filter active
  await page.locator('#repos-overview-table th[data-sort="name"]').click();
  await expect(
    rows.nth(0).locator(".repo-link-btn")
  ).toHaveText("alice/alpha-bot");
  await expect(
    rows.nth(1).locator(".repo-link-btn")
  ).toHaveText("alice/gamma-cli");
  await expect(page.locator("#lang-filter")).toHaveValue("Python");

  // Non-matching search shows empty row while clear chip remains visible
  await page.locator("#repo-search").fill("beta");
  await expect(page.locator("#repos-overview-body")).toContainText(
    "No matching repositories."
  );
  await expect(page.locator("#lang-filter-clear")).toBeVisible();
  await page.locator("#repo-search").fill("");
  await expect(rows).toHaveCount(2);

  // Clicking active language pill again toggles filter off
  await rows.first().locator("button.lang-pill").click();
  await expect(rows).toHaveCount(4);
  await expect(page.locator("#lang-filter")).toHaveValue("");
  await expect(page.locator("#lang-filter-clear")).toBeHidden();

  // Select dropdown filters and clear chip resets
  await page.locator("#lang-filter").selectOption("JavaScript");
  await expect(rows).toHaveCount(1);
  await expect(rows.first().locator(".repo-link-btn")).toHaveText(
    "alice/beta-ui"
  );
  await expect(page.locator("#lang-filter-clear")).toContainText(
    "Language: JavaScript"
  );

  await page.locator("#lang-filter-clear").click();
  await expect(rows).toHaveCount(4);
  await expect(page.locator("#lang-filter")).toHaveValue("");
  await expect(page.locator("#lang-filter-clear")).toBeHidden();

  // Keyboard accessibility: :focus-visible outline and Enter key toggle
  await page.keyboard.press("Tab");
  const firstPill = rows
    .filter({ hasText: "alice/alpha-bot" })
    .locator("button.lang-pill");
  await firstPill.focus();
  const focusOutline = await firstPill.evaluate((el) => {
    const s = getComputedStyle(el);
    return { style: s.outlineStyle, width: s.outlineWidth };
  });
  expect(focusOutline.style).not.toBe("none");
  expect(focusOutline.width).not.toBe("0px");

  await page.keyboard.press("Enter");
  await expect(rows).toHaveCount(2);
  await expect(
    rows.first().locator("button.lang-pill")
  ).toHaveAttribute("aria-pressed", "true");

  await rows.first().locator("button.lang-pill").focus();
  await page.keyboard.press("Enter");
  await expect(rows).toHaveCount(4);
  await expect(page.locator("#lang-filter-clear")).toBeHidden();
});

async function triggerExport(page, selector) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator(selector).click(),
  ]);
  const filePath = await download.path();
  return {
    filename: download.suggestedFilename(),
    content: fs.readFileSync(filePath, "utf8"),
  };
}

test("exports filtered dashboard data as CSV and JSON with proper CSV escaping", async ({
  page,
}) => {
  const sample = buildSampleData();
  sample.repos["alice/alpha-bot"].description =
    'ESP32, "smart" firmware\nwith automation';

  await page.route("**/data/stats.json", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(sample),
    })
  );

  await page.goto("/");
  await expect(page.locator("#export-group")).toBeVisible();

  // Default: all repos, 30d window
  const defaultCsv = await triggerExport(page, "#export-csv-btn");
  expect(defaultCsv.filename).toBe("gh-stats-all-30d.csv");
  expect(defaultCsv.content).toContain(
    "repository,language,description,stars,forks,open_issues,downloads,views,clones,url\r\n"
  );
  expect(defaultCsv.content).toContain(
    'alice/alpha-bot,Python,"ESP32, ""smart"" firmware\nwith automation",140,30,3,700,3000,750,https://github.com/alice/alpha-bot'
  );
  expect(defaultCsv.content).toContain(
    "alice/beta-ui,JavaScript,Dashboard UI toolkit,90,18,1,280,1500,300,https://github.com/alice/beta-ui"
  );

  // Switch range to 14d and search for "beta"
  await page.locator('.range-btn[data-range="14"]').click();
  await page.locator("#repo-search").fill("beta");

  const filteredCsv = await triggerExport(page, "#export-csv-btn");
  expect(filteredCsv.filename).toBe("gh-stats-all-14d.csv");
  expect(filteredCsv.content).toContain("alice/beta-ui");
  expect(filteredCsv.content).not.toContain("alice/alpha-bot");
  expect(filteredCsv.content).toContain(",700,140,");

  const filteredJson = await triggerExport(page, "#export-json-btn");
  expect(filteredJson.filename).toBe("gh-stats-all-14d.json");
  const parsedFiltered = JSON.parse(filteredJson.content);
  expect(parsedFiltered.filters.range).toBe("14");
  expect(parsedFiltered.filters.search).toBe("beta");
  expect(parsedFiltered.kpis.stars).toBe(90);
  expect(parsedFiltered.kpis.views).toBe(700);
  expect(parsedFiltered.kpis.clones).toBe(140);
  expect(parsedFiltered.kpis.flashes).toBe(0);
  expect(parsedFiltered.repositories).toHaveLength(1);
  expect(parsedFiltered.repositories[0].repository).toBe("alice/beta-ui");

  // Language filter only
  await page.locator("#repo-search").fill("");
  await page.locator("#lang-filter").selectOption("Python");
  const langJson = await triggerExport(page, "#export-json-btn");
  const parsedLang = JSON.parse(langJson.content);
  expect(parsedLang.filters.language).toBe("Python");
  expect(parsedLang.repositories).toHaveLength(1);
  expect(parsedLang.repositories[0].repository).toBe("alice/alpha-bot");

  // Stale overview search must not zero out single-repo export
  await page.locator("#lang-filter").selectOption("");
  await page.locator("#repo-search").fill("beta");
  await page.locator("#repo-select").selectOption("alice/alpha-bot");
  await page.locator('.range-btn[data-range="all"]').click();

  const singleJson = await triggerExport(page, "#export-json-btn");
  expect(singleJson.filename).toBe("gh-stats-alice-alpha-bot-all.json");
  const parsedSingle = JSON.parse(singleJson.content);
  expect(parsedSingle.filters.repo).toBe("alice/alpha-bot");
  expect(parsedSingle.filters.range).toBe("all");
  expect(parsedSingle.filters.search).toBeNull();
  expect(parsedSingle.kpis.views).toBe(4000);
  expect(parsedSingle.kpis.clones).toBe(1000);
  expect(parsedSingle.kpis.flashes).toBe(160);
  expect(parsedSingle.repositories).toHaveLength(1);
  expect(parsedSingle.repositories[0].repository).toBe("alice/alpha-bot");

  const singleCsv = await triggerExport(page, "#export-csv-btn");
  expect(singleCsv.filename).toBe("gh-stats-alice-alpha-bot-all.csv");
  expect(singleCsv.content).toContain("alice/alpha-bot");
  expect(singleCsv.content).not.toContain("alice/beta-ui");
});

test("exports decrypted dashboard data after unlocking encrypted payload", async ({
  page,
}) => {
  const sample = buildSampleData();
  const envelope = encryptEnvelope(sample, "secret-passphrase");

  await page.route("**/data/stats.json", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(envelope),
    })
  );

  await page.goto("/");
  await expect(page.locator("#unlock-overlay")).toBeVisible();
  await expect(page.locator("#export-group")).toBeHidden();

  await page.locator("#passphrase-input").fill("secret-passphrase");
  await page.locator("#unlock-btn").click();
  await expect(page.locator("#dashboard-main")).toBeVisible();
  await expect(page.locator("#export-group")).toBeVisible();

  const csvDownload = await triggerExport(page, "#export-csv-btn");
  expect(csvDownload.filename).toBe("gh-stats-all-30d.csv");
  expect(csvDownload.content).toContain("alice/alpha-bot");
  expect(csvDownload.content).toContain("alice/beta-ui");

  const jsonDownload = await triggerExport(page, "#export-json-btn");
  expect(jsonDownload.filename).toBe("gh-stats-all-30d.json");
  const parsed = JSON.parse(jsonDownload.content);
  expect(parsed.kpis.stars).toBe(230);
  expect(parsed.repositories).toHaveLength(2);

  await page.locator("#lock-btn").click();
  await expect(page.locator("#unlock-overlay")).toBeVisible();
  await expect(page.locator("#export-group")).toBeHidden();
});

test("renders profile views KPI, chart, and export only on all repos when data exists", async ({
  page,
}) => {
  const sample = buildSampleData();
  const profileDaily = {};
  let totalViews = 0;
  for (let i = 1; i <= 40; i += 1) {
    const d = i <= 31 ? `2026-01-${String(i).padStart(2, "0")}` : `2026-02-${String(i - 31).padStart(2, "0")}`;
    const count = i <= 10 ? 5 : 10;
    profileDaily[d] = count;
    totalViews += count;
  }
  sample.profile_views = {
    total_views: totalViews,
    daily: profileDaily,
    by_user: {
      alice: { total: totalViews, daily: profileDaily },
    },
  };

  await page.route("**/data/stats.json", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(sample),
    })
  );

  await page.goto("/");
  await expect(page.locator("#kpi-profile-views-card")).toBeVisible();
  await expect(page.locator("#profile-views-chart-card")).toBeVisible();
  await expect(page.locator("#kpi-profile-views-val")).toHaveText("300");
  await expect(page.locator("#kpi-profile-views-delta")).toHaveText("+250 vs prev period");

  const jsonDownload = await triggerExport(page, "#export-json-btn");
  const parsed = JSON.parse(jsonDownload.content);
  expect(parsed.kpis.profile_views).toBe(300);
  expect(parsed.kpis.profile_views_delta).toBe(250);
  expect(parsed.kpis.profile_views_total).toBe(totalViews);

  await page.locator("#repo-select").selectOption("alice/alpha-bot");
  await expect(page.locator("#kpi-profile-views-card")).toBeHidden();
  await expect(page.locator("#profile-views-chart-card")).toBeHidden();

  await page.locator("#repo-select").selectOption("all");
  await expect(page.locator("#kpi-profile-views-card")).toBeVisible();
  await expect(page.locator("#profile-views-chart-card")).toBeVisible();
});

test("hides profile views KPI and chart when profile_views is absent or empty", async ({
  page,
}) => {
  const sampleAbsent = buildSampleData();
  await page.route("**/data/stats.json", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(sampleAbsent),
    })
  );

  await page.goto("/");
  await expect(page.locator("#kpi-profile-views-card")).toBeHidden();
  await expect(page.locator("#profile-views-chart-card")).toBeHidden();

  const sampleEmpty = buildSampleData();
  sampleEmpty.profile_views = { total_views: 0, daily: {}, by_user: {} };
  await page.route("**/data/stats.json", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(sampleEmpty),
    })
  );

  await page.goto("/");
  await expect(page.locator("#kpi-profile-views-card")).toBeHidden();
  await expect(page.locator("#profile-views-chart-card")).toBeHidden();
});
