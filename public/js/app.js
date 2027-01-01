(() => {
  const THEME_STORAGE_KEY = "gh_stats_theme";
  const PASSPHRASE_STORAGE_KEY = "gh_stats_passphrase";
  const RELEASES_PAGE_SIZE = 25;
  const EXTERNAL_LINK_SVG =
    '<svg class="external-icon" viewBox="0 0 24 24" aria-hidden="true">' +
    '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />' +
    '<polyline points="15 3 21 3 21 9" />' +
    '<line x1="10" y1="14" x2="21" y2="3" />' +
    "</svg>";

  const state = {
    rawPayload: null,
    data: null,
    encrypted: false,
    selectedRepo: "all",
    selectedRange: "30",
    searchQuery: "",
    selectedLanguage: "",
    releaseSearchQuery: "",
    releasesLimit: RELEASES_PAGE_SIZE,
    sortKey: "stars",
    sortDir: "desc",
    charts: {
      traffic: null,
      growth: null,
      flasher: null,
      profileViews: null,
    },
  };

  const els = {};

  function cacheElements() {
    els.title = document.getElementById("dashboard-title");
    els.updatedAt = document.getElementById("updated-at");
    els.repoSelect = document.getElementById("repo-select");
    els.rangeButtons = Array.from(document.querySelectorAll(".range-btn"));
    els.exportGroup = document.getElementById("export-group");
    els.exportCsvBtn = document.getElementById("export-csv-btn");
    els.exportJsonBtn = document.getElementById("export-json-btn");
    els.themeToggle = document.getElementById("theme-toggle");
    els.lockBtn = document.getElementById("lock-btn");
    els.emptyState = document.getElementById("empty-state");
    els.unlockOverlay = document.getElementById("unlock-overlay");
    els.unlockForm = document.getElementById("unlock-form");
    els.passphraseInput = document.getElementById("passphrase-input");
    els.unlockError = document.getElementById("unlock-error");
    els.dashboardMain = document.getElementById("dashboard-main");
    els.repoBanner = document.getElementById("repo-banner");
    els.repoBannerName = document.getElementById("repo-banner-name");
    els.repoBannerDesc = document.getElementById("repo-banner-desc");
    els.repoBannerIssues = document.getElementById("repo-banner-issues");
    els.repoBannerLink = document.getElementById("repo-banner-link");

    els.kpiStarsVal = document.getElementById("kpi-stars-val");
    els.kpiStarsDelta = document.getElementById("kpi-stars-delta");
    els.kpiForksVal = document.getElementById("kpi-forks-val");
    els.kpiForksDelta = document.getElementById("kpi-forks-delta");
    els.kpiDownloadsVal = document.getElementById("kpi-downloads-val");
    els.kpiDownloadsDelta = document.getElementById("kpi-downloads-delta");
    els.kpiViewsVal = document.getElementById("kpi-views-val");
    els.kpiViewsDelta = document.getElementById("kpi-views-delta");
    els.kpiClonesVal = document.getElementById("kpi-clones-val");
    els.kpiClonesDelta = document.getElementById("kpi-clones-delta");
    els.kpiFlashesCard = document.getElementById("kpi-flashes-card");
    els.kpiFlashesVal = document.getElementById("kpi-flashes-val");
    els.kpiFlashesDelta = document.getElementById("kpi-flashes-delta");
    els.kpiProfileViewsCard = document.getElementById("kpi-profile-views-card");
    els.kpiProfileViewsVal = document.getElementById("kpi-profile-views-val");
    els.kpiProfileViewsDelta = document.getElementById("kpi-profile-views-delta");

    els.flasherChartCard = document.getElementById("flasher-chart-card");
    els.profileViewsChartCard = document.getElementById("profile-views-chart-card");
    els.reposOverviewSection = document.getElementById("repos-overview-section");
    els.langFilterClear = document.getElementById("lang-filter-clear");
    els.langFilter = document.getElementById("lang-filter");
    els.repoSearch = document.getElementById("repo-search");
    els.reposOverviewBody = document.getElementById("repos-overview-body");
    els.overviewHeaders = Array.from(
      document.querySelectorAll("#repos-overview-table th[data-sort]")
    );
    els.flasherTableSection = document.getElementById("flasher-table-section");
    els.flasherTableBody = document.getElementById("flasher-table-body");
    els.referrersBody = document.getElementById("referrers-body");
    els.pathsBody = document.getElementById("paths-body");
    els.releasesBody = document.getElementById("releases-body");
    els.releaseSearch = document.getElementById("release-search");
    els.releasesFooter = document.getElementById("releases-footer");
    els.releasesCount = document.getElementById("releases-count");
    els.releasesMoreBtn = document.getElementById("releases-more-btn");
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function escapeCsvField(value) {
    const str = String(value ?? "");
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function formatNumber(value) {
    return Number(value || 0).toLocaleString();
  }

  function safeHttpUrl(url) {
    if (!url || !/^https?:\/\//i.test(url)) {
      return "";
    }
    return String(url);
  }

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  async function decryptEnvelope(envelope, passphrase) {
    const enc = new TextEncoder();
    const salt = b64ToBytes(envelope.salt);
    const iv = b64ToBytes(envelope.iv);
    const ciphertext = b64ToBytes(envelope.ciphertext);
    const iterations = Number(envelope.iterations) || 250000;

    const keyMaterial = await crypto.subtle.importKey(
      "raw",
      enc.encode(passphrase),
      "PBKDF2",
      false,
      ["deriveKey"]
    );

    const key = await crypto.subtle.deriveKey(
      { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
      keyMaterial,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"]
    );

    const decrypted = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      key,
      ciphertext
    );

    return JSON.parse(new TextDecoder().decode(decrypted));
  }

  function applyTheme(theme) {
    const resolved = theme === "latte" ? "latte" : "mocha";
    if (resolved === "latte") {
      document.documentElement.dataset.theme = "latte";
      els.themeToggle.textContent = "Mocha Mode";
    } else {
      delete document.documentElement.dataset.theme;
      els.themeToggle.textContent = "Latte Mode";
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, resolved);
    } catch {
      // Ignore storage errors
    }
  }

  function initTheme() {
    let saved = "mocha";
    try {
      saved = localStorage.getItem(THEME_STORAGE_KEY) || "mocha";
    } catch {
      saved = "mocha";
    }
    applyTheme(saved);
  }

  function readUrlState() {
    const params = new URLSearchParams(window.location.search);
    const repo = params.get("repo");
    const range = params.get("range");
    if (repo) {
      state.selectedRepo = repo;
    }
    if (range && ["14", "30", "90", "all"].includes(range)) {
      state.selectedRange = range;
    }
  }

  function syncUrlState() {
    const url = new URL(window.location.href);
    if (state.selectedRepo && state.selectedRepo !== "all") {
      url.searchParams.set("repo", state.selectedRepo);
    } else {
      url.searchParams.delete("repo");
    }
    if (state.selectedRange && state.selectedRange !== "30") {
      url.searchParams.set("range", state.selectedRange);
    } else {
      url.searchParams.delete("range");
    }
    window.history.replaceState(null, "", url);
  }

  function getSelectedReposMap() {
    const allRepos = (state.data && state.data.repos) || {};
    if (state.selectedRepo !== "all" && allRepos[state.selectedRepo]) {
      return { [state.selectedRepo]: allRepos[state.selectedRepo] };
    }
    return allRepos;
  }

  function hasActiveProfileViews() {
    if (state.selectedRepo !== "all") return false;
    const pv = state.data && state.data.profile_views;
    if (!pv) return false;
    return Number(pv.total_views) > 0 || Object.keys(pv.daily || {}).length > 0;
  }

  function getSortedDates(reposMap) {
    const dateSet = new Set();
    for (const repo of Object.values(reposMap)) {
      for (const day of Object.keys(repo.history || {})) {
        dateSet.add(day);
      }
    }
    if (state.data && state.data.flasher && state.data.flasher.daily) {
      for (const day of Object.keys(state.data.flasher.daily)) {
        dateSet.add(day);
      }
    }
    if (
      state.selectedRepo === "all" &&
      state.data &&
      state.data.profile_views &&
      state.data.profile_views.daily
    ) {
      for (const day of Object.keys(state.data.profile_views.daily)) {
        dateSet.add(day);
      }
    }
    return Array.from(dateSet).sort();
  }

  function sliceDates(allDates) {
    if (state.selectedRange === "all") {
      return { current: allDates, previous: [] };
    }
    const n = Number(state.selectedRange) || 30;
    const current = allDates.slice(-n);
    const startPrev = Math.max(0, allDates.length - n * 2);
    const endPrev = Math.max(0, allDates.length - n);
    const previous = allDates.slice(startPrev, endPrev);
    return { current, previous };
  }

  function computeDailySeries(reposMap, dates, usePerRepoFlasher = false) {
    const repoList = Object.values(reposMap);
    const lastKnown = {};
    for (const repo of repoList) {
      lastKnown[repo.full_name] = {
        stars: 0,
        forks: 0,
        open_issues: 0,
        downloads: 0,
      };
    }

    const flasher = state.data && state.data.flasher;
    const pv = state.selectedRepo === "all" && state.data && state.data.profile_views;

    return dates.map((day) => {
      let stars = 0;
      let forks = 0;
      let downloads = 0;
      let views = 0;
      let uniqueViews = 0;
      let clones = 0;
      let uniqueClones = 0;

      for (const repo of repoList) {
        const prev = lastKnown[repo.full_name];
        const entry = (repo.history || {})[day];
        if (entry) {
          if (entry.stars !== undefined) prev.stars = Number(entry.stars) || 0;
          if (entry.forks !== undefined) prev.forks = Number(entry.forks) || 0;
          if (entry.downloads !== undefined) prev.downloads = Number(entry.downloads) || 0;
          views += Number(entry.views) || 0;
          uniqueViews += Number(entry.unique_views) || 0;
          clones += Number(entry.clones) || 0;
          uniqueClones += Number(entry.unique_clones) || 0;
        }
        stars += prev.stars;
        forks += prev.forks;
        downloads += prev.downloads;
      }

      let flashes = 0;
      if (flasher) {
        if (state.selectedRepo === "all" && !usePerRepoFlasher) {
          flashes = Number((flasher.daily || {})[day]) || 0;
        } else if (state.selectedRepo !== "all") {
          const repoFlash = (flasher.by_repo || {})[state.selectedRepo];
          flashes = repoFlash ? Number((repoFlash.daily || {})[day]) || 0 : 0;
        } else {
          for (const repo of repoList) {
            const repoFlash = (flasher.by_repo || {})[repo.full_name];
            flashes += repoFlash ? Number((repoFlash.daily || {})[day]) || 0 : 0;
          }
        }
      }

      const profileViews = pv ? Number((pv.daily || {})[day]) || 0 : 0;

      return {
        day,
        stars,
        forks,
        downloads,
        views,
        uniqueViews,
        clones,
        uniqueClones,
        flashes,
        profileViews,
      };
    });
  }

  function renderDelta(el, delta) {
    el.classList.remove("positive", "negative");
    if (delta === null || delta === undefined) {
      el.textContent = "—";
      return;
    }
    if (delta > 0) {
      el.classList.add("positive");
      el.textContent = `+${formatNumber(delta)} vs prev period`;
    } else if (delta < 0) {
      el.classList.add("negative");
      el.textContent = `${formatNumber(delta)} vs prev period`;
    } else {
      el.textContent = "0 vs prev period";
    }
  }

  function computeKpiSummary(
    reposMap,
    allDates,
    currentDates,
    prevDates,
    usePerRepoFlasher = false
  ) {
    const fullSeries = computeDailySeries(reposMap, allDates, usePerRepoFlasher);
    const byDay = new Map(fullSeries.map((pt) => [pt.day, pt]));

    const currentSeries = currentDates.map((d) => byDay.get(d)).filter(Boolean);
    const prevSeries = prevDates.map((d) => byDay.get(d)).filter(Boolean);

    const repoValues = Object.values(reposMap);
    const latestPoint = currentSeries[currentSeries.length - 1];
    const prevLatest = prevSeries[prevSeries.length - 1] || currentSeries[0];

    const totalStars = repoValues.reduce((acc, r) => acc + (Number(r.stars) || 0), 0);
    const totalForks = repoValues.reduce((acc, r) => acc + (Number(r.forks) || 0), 0);
    const totalDownloads = repoValues.reduce((acc, r) => acc + (Number(r.total_downloads) || 0), 0);

    const sumViews = currentSeries.reduce((acc, p) => acc + p.views, 0);
    const prevViews = prevSeries.length ? prevSeries.reduce((acc, p) => acc + p.views, 0) : null;

    const sumClones = currentSeries.reduce((acc, p) => acc + p.clones, 0);
    const prevClones = prevSeries.length ? prevSeries.reduce((acc, p) => acc + p.clones, 0) : null;

    const kpis = {
      stars: totalStars,
      stars_delta: latestPoint && prevLatest ? latestPoint.stars - prevLatest.stars : null,
      forks: totalForks,
      forks_delta: latestPoint && prevLatest ? latestPoint.forks - prevLatest.forks : null,
      downloads: totalDownloads,
      downloads_delta:
        latestPoint && prevLatest ? latestPoint.downloads - prevLatest.downloads : null,
      views: sumViews,
      views_delta: prevViews !== null ? sumViews - prevViews : null,
      clones: sumClones,
      clones_delta: prevClones !== null ? sumClones - prevClones : null,
    };

    const hasFlasher = Boolean(state.data && state.data.flasher);
    if (hasFlasher) {
      const sumFlashes = currentSeries.reduce((acc, p) => acc + p.flashes, 0);
      const prevFlashes = prevSeries.length
        ? prevSeries.reduce((acc, p) => acc + p.flashes, 0)
        : null;
      kpis.flashes = sumFlashes;
      kpis.flashes_delta = prevFlashes !== null ? sumFlashes - prevFlashes : null;
    }

    const hasProfileViews = hasActiveProfileViews();
    if (hasProfileViews) {
      const sumProfileViews = currentSeries.reduce((acc, p) => acc + p.profileViews, 0);
      const prevProfileViews = prevSeries.length
        ? prevSeries.reduce((acc, p) => acc + p.profileViews, 0)
        : null;
      kpis.profile_views = sumProfileViews;
      kpis.profile_views_delta =
        prevProfileViews !== null ? sumProfileViews - prevProfileViews : null;
      kpis.profile_views_total = Number(state.data.profile_views.total_views) || 0;
    }

    return { currentSeries, hasFlasher, hasProfileViews, kpis };
  }

  function renderKpis(reposMap, allDates, currentDates, prevDates) {
    const { currentSeries, hasFlasher, hasProfileViews, kpis } = computeKpiSummary(
      reposMap,
      allDates,
      currentDates,
      prevDates
    );

    els.kpiStarsVal.textContent = formatNumber(kpis.stars);
    els.kpiForksVal.textContent = formatNumber(kpis.forks);
    els.kpiDownloadsVal.textContent = formatNumber(kpis.downloads);
    els.kpiViewsVal.textContent = formatNumber(kpis.views);
    els.kpiClonesVal.textContent = formatNumber(kpis.clones);

    renderDelta(els.kpiStarsDelta, kpis.stars_delta);
    renderDelta(els.kpiForksDelta, kpis.forks_delta);
    renderDelta(els.kpiDownloadsDelta, kpis.downloads_delta);
    renderDelta(els.kpiViewsDelta, kpis.views_delta);
    renderDelta(els.kpiClonesDelta, kpis.clones_delta);

    els.kpiFlashesCard.hidden = !hasFlasher;
    if (hasFlasher) {
      els.kpiFlashesVal.textContent = formatNumber(kpis.flashes);
      renderDelta(els.kpiFlashesDelta, kpis.flashes_delta);
    }

    els.kpiProfileViewsCard.hidden = !hasProfileViews;
    if (hasProfileViews) {
      els.kpiProfileViewsVal.textContent = formatNumber(kpis.profile_views);
      renderDelta(els.kpiProfileViewsDelta, kpis.profile_views_delta);
    }

    return currentSeries;
  }

  function destroyChart(key) {
    if (state.charts[key]) {
      state.charts[key].destroy();
      state.charts[key] = null;
    }
  }

  function renderCharts(currentSeries) {
    const hasFlasher = Boolean(state.data && state.data.flasher);
    const hasProfileViews = hasActiveProfileViews();
    els.flasherChartCard.hidden = !hasFlasher;
    els.profileViewsChartCard.hidden = !hasProfileViews;

    if (typeof Chart === "undefined") {
      return;
    }

    const textColor = cssVar("--subtext0") || "#a6adc8";
    const gridColor = cssVar("--surface0") || "#313244";
    const mauve = cssVar("--mauve") || "#cba6f7";
    const lavender = cssVar("--lavender") || "#b4befe";
    const green = cssVar("--green") || "#a6e3a1";
    const teal = cssVar("--teal") || "#94e2d5";
    const pink = cssVar("--pink") || "#f5c2e7";
    const yellow = cssVar("--yellow") || "#f9e2af";
    const blue = cssVar("--blue") || "#89b4fa";
    const peach = cssVar("--peach") || "#fab387";

    const labels = currentSeries.map((p) => p.day);
    const commonOptions = {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          labels: { color: textColor, boxWidth: 12 },
        },
      },
      scales: {
        x: {
          ticks: { color: textColor, maxTicksLimit: 8 },
          grid: { color: gridColor },
        },
        y: {
          beginAtZero: true,
          ticks: { color: textColor },
          grid: { color: gridColor },
        },
      },
    };

    destroyChart("traffic");
    const trafficCanvas = document.getElementById("traffic-chart");
    state.charts.traffic = new Chart(trafficCanvas, {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: "Views",
            data: currentSeries.map((p) => p.views),
            borderColor: mauve,
            backgroundColor: mauve,
            tension: 0.25,
            pointRadius: 2,
          },
          {
            label: "Unique Views",
            data: currentSeries.map((p) => p.uniqueViews),
            borderColor: lavender,
            backgroundColor: lavender,
            borderDash: [4, 4],
            tension: 0.25,
            pointRadius: 2,
          },
          {
            label: "Clones",
            data: currentSeries.map((p) => p.clones),
            borderColor: green,
            backgroundColor: green,
            tension: 0.25,
            pointRadius: 2,
          },
          {
            label: "Unique Clones",
            data: currentSeries.map((p) => p.uniqueClones),
            borderColor: teal,
            backgroundColor: teal,
            borderDash: [4, 4],
            tension: 0.25,
            pointRadius: 2,
          },
        ],
      },
      options: commonOptions,
    });

    destroyChart("growth");
    const growthCanvas = document.getElementById("growth-chart");
    state.charts.growth = new Chart(growthCanvas, {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: "Stars",
            data: currentSeries.map((p) => p.stars),
            borderColor: yellow,
            backgroundColor: yellow,
            tension: 0.25,
            pointRadius: 2,
          },
          {
            label: "Forks",
            data: currentSeries.map((p) => p.forks),
            borderColor: blue,
            backgroundColor: blue,
            tension: 0.25,
            pointRadius: 2,
          },
          {
            label: "Release Downloads",
            data: currentSeries.map((p) => p.downloads),
            borderColor: peach,
            backgroundColor: peach,
            tension: 0.25,
            pointRadius: 2,
          },
        ],
      },
      options: commonOptions,
    });

    destroyChart("flasher");
    if (hasFlasher) {
      const flasherCanvas = document.getElementById("flasher-chart");
      state.charts.flasher = new Chart(flasherCanvas, {
        type: "bar",
        data: {
          labels,
          datasets: [
            {
              label: "Web Flashes",
              data: currentSeries.map((p) => p.flashes),
              backgroundColor: teal,
              borderRadius: 4,
            },
          ],
        },
        options: commonOptions,
      });
    }

    destroyChart("profileViews");
    if (hasProfileViews) {
      const profileViewsCanvas = document.getElementById("profile-views-chart");
      state.charts.profileViews = new Chart(profileViewsCanvas, {
        type: "bar",
        data: {
          labels,
          datasets: [
            {
              label: "Profile Views",
              data: currentSeries.map((p) => p.profileViews),
              backgroundColor: pink,
              borderRadius: 4,
            },
          ],
        },
        options: commonOptions,
      });
    }
  }

  function syncLangFilterControls() {
    els.langFilter.value = state.selectedLanguage;
    if (state.selectedLanguage) {
      els.langFilterClear.textContent = `Language: ${state.selectedLanguage} ×`;
      els.langFilterClear.setAttribute(
        "aria-label",
        `Clear ${state.selectedLanguage} language filter`
      );
      els.langFilterClear.hidden = false;
    } else {
      els.langFilterClear.textContent = "";
      els.langFilterClear.removeAttribute("aria-label");
      els.langFilterClear.hidden = true;
    }
  }

  function refreshReposOverview() {
    if (!state.data) return;
    const reposMap = getSelectedReposMap();
    const { current } = sliceDates(getSortedDates(reposMap));
    renderReposOverview(current);
  }

  function getFilteredRepoRows(currentDates) {
    const allReposMap = (state.data && state.data.repos) || {};
    const isSingleRepo =
      state.selectedRepo !== "all" && Boolean(allReposMap[state.selectedRepo]);
    const sourceRepos = isSingleRepo
      ? [allReposMap[state.selectedRepo]]
      : Object.values(allReposMap);
    const q = isSingleRepo ? "" : state.searchQuery.trim().toLowerCase();
    const activeLang = isSingleRepo ? "" : state.selectedLanguage;

    const rows = sourceRepos
      .filter((repo) => {
        const repoLang = (repo.language || "").trim();
        if (activeLang && repoLang !== activeLang) return false;
        if (!q) return true;
        return (
          repo.full_name.toLowerCase().includes(q) ||
          (repo.description || "").toLowerCase().includes(q) ||
          repoLang.toLowerCase().includes(q)
        );
      })
      .map((repo) => {
        let views = 0;
        let clones = 0;
        for (const day of currentDates) {
          const entry = (repo.history || {})[day];
          if (entry) {
            views += Number(entry.views) || 0;
            clones += Number(entry.clones) || 0;
          }
        }
        return {
          name: repo.full_name,
          description: repo.description || "",
          html_url: safeHttpUrl(repo.html_url),
          language: (repo.language || "").trim(),
          stars: Number(repo.stars) || 0,
          forks: Number(repo.forks) || 0,
          open_issues: Number(repo.open_issues) || 0,
          downloads: Number(repo.total_downloads) || 0,
          views,
          clones,
        };
      });

    rows.sort((a, b) => {
      const key = state.sortKey;
      const dir = state.sortDir === "asc" ? 1 : -1;
      if (key === "name") {
        return a.name.localeCompare(b.name) * dir;
      }
      return (a[key] - b[key]) * dir;
    });

    return rows;
  }

  function renderReposOverview(currentDates) {
    const showOverview = state.selectedRepo === "all";
    els.reposOverviewSection.hidden = !showOverview;
    if (!showOverview) return;

    syncLangFilterControls();

    const activeLang = state.selectedLanguage;
    const rows = getFilteredRepoRows(currentDates);

    for (const th of els.overviewHeaders) {
      th.classList.remove("sorted-asc", "sorted-desc");
      if (th.dataset.sort === state.sortKey) {
        th.classList.add(state.sortDir === "asc" ? "sorted-asc" : "sorted-desc");
      }
    }

    if (!rows.length) {
      els.reposOverviewBody.innerHTML =
        '<tr><td colspan="7" class="empty-cell">No matching repositories.</td></tr>';
      return;
    }

    els.reposOverviewBody.innerHTML = rows
      .map((row) => {
        const langCell = row.language
          ? `<button type="button" class="lang-pill${
              activeLang === row.language ? " active" : ""
            }" data-filter-lang="${escapeHtml(row.language)}" aria-pressed="${
              activeLang === row.language ? "true" : "false"
            }" aria-label="${
              activeLang === row.language
                ? `Clear ${escapeHtml(row.language)} language filter`
                : `Filter by ${escapeHtml(row.language)}`
            }">${escapeHtml(row.language)}</button>`
          : '<span class="lang-pill">—</span>';

        return `
      <tr>
        <td>
          <div class="repo-cell">
            <button type="button" class="repo-link-btn" data-select-repo="${escapeHtml(row.name)}">
              ${escapeHtml(row.name)}
            </button>
            ${
              row.html_url
                ? `<a class="repo-external-link" href="${escapeHtml(row.html_url)}" target="_blank" rel="noopener noreferrer" aria-label="Open ${escapeHtml(row.name)} on GitHub" title="Open on GitHub">${EXTERNAL_LINK_SVG}</a>`
                : ""
            }
          </div>
        </td>
        <td>${langCell}</td>
        <td class="num">${formatNumber(row.stars)}</td>
        <td class="num">${formatNumber(row.forks)}</td>
        <td class="num">${formatNumber(row.downloads)}</td>
        <td class="num">${formatNumber(row.views)}</td>
        <td class="num">${formatNumber(row.clones)}</td>
      </tr>`;
      })
      .join("");
  }

  function renderFlasherTable() {
    const flasher = state.data && state.data.flasher;
    const pv = state.selectedRepo === "all" && state.data && state.data.profile_views;
    if (!flasher || !flasher.by_repo) {
      els.flasherTableSection.hidden = true;
      return;
    }

    const entries = Object.entries(flasher.by_repo)
      .filter(([repo]) => state.selectedRepo === "all" || repo === state.selectedRepo)
      .sort((a, b) => (b[1].total || 0) - (a[1].total || 0));

    if (!entries.length) {
      els.flasherTableSection.hidden = true;
      return;
    }

    els.flasherTableSection.hidden = false;
    els.flasherTableBody.innerHTML = entries
      .map(([repo, info], idx) => {
        const versions = Object.entries(info.versions || {}).sort((a, b) => b[1] - a[1]);
        const detailId = `flasher-detail-${idx}`;
        const versionItems = versions.length
          ? versions
              .map(
                ([ver, count]) =>
                  `<li class="detail-item"><code>${escapeHtml(ver)}</code><span>${formatNumber(count)} flashes</span></li>`
              )
              .join("")
          : '<li class="detail-item"><span>No version breakdown</span></li>';

        return `
        <tr>
          <td>${escapeHtml(repo)}</td>
          <td class="num">${formatNumber(info.total)}</td>
          <td class="num">
            <button type="button" class="expand-btn" data-toggle-target="${detailId}" aria-expanded="false">
              ${versions.length} versions
            </button>
          </td>
        </tr>
        <tr id="${detailId}" class="detail-row" hidden>
          <td colspan="3">
            <ul class="detail-list">${versionItems}</ul>
          </td>
        </tr>`;
      })
      .join("");
  }

  function renderReferrersAndPaths(reposMap) {
    const refTotals = new Map();
    const pathTotals = new Map();

    for (const repo of Object.values(reposMap)) {
      for (const ref of repo.referrers || []) {
        const key = ref.referrer;
        const cur = refTotals.get(key) || { referrer: key, count: 0, uniques: 0 };
        cur.count += Number(ref.count) || 0;
        cur.uniques += Number(ref.uniques) || 0;
        refTotals.set(key, cur);
      }
      for (const item of repo.paths || []) {
        const key = item.path;
        const cur = pathTotals.get(key) || { path: key, count: 0, uniques: 0 };
        cur.count += Number(item.count) || 0;
        cur.uniques += Number(item.uniques) || 0;
        pathTotals.set(key, cur);
      }
    }

    const refs = Array.from(refTotals.values()).sort((a, b) => b.count - a.count);
    const paths = Array.from(pathTotals.values()).sort((a, b) => b.count - a.count);

    els.referrersBody.innerHTML = refs.length
      ? refs
          .map(
            (r) => `
          <tr>
            <td>${escapeHtml(r.referrer)}</td>
            <td class="num">${formatNumber(r.count)}</td>
            <td class="num">${formatNumber(r.uniques)}</td>
          </tr>`
          )
          .join("")
      : '<tr><td colspan="3" class="empty-cell">No referrer data.</td></tr>';

    els.pathsBody.innerHTML = paths.length
      ? paths
          .map(
            (p) => `
          <tr>
            <td><code>${escapeHtml(p.path)}</code></td>
            <td class="num">${formatNumber(p.count)}</td>
            <td class="num">${formatNumber(p.uniques)}</td>
          </tr>`
          )
          .join("")
      : '<tr><td colspan="3" class="empty-cell">No path data.</td></tr>';
  }

  function buildReleaseTagUrl(htmlUrl, tag) {
    const safeUrl = safeHttpUrl(htmlUrl);
    if (!safeUrl || !tag) {
      return "";
    }
    return `${safeUrl.replace(/\/+$/, "")}/releases/tag/${encodeURIComponent(tag)}`;
  }

  function getFilteredReleases(reposMap) {
    const releases = [];
    for (const repo of Object.values(reposMap)) {
      for (const rel of repo.releases || []) {
        releases.push({
          repo: repo.full_name,
          html_url: repo.html_url || "",
          tag: rel.tag || "",
          name: rel.name || rel.tag || "",
          published_at: rel.published_at || "",
          downloads: Number(rel.downloads) || 0,
          assets: rel.assets || [],
        });
      }
    }

    const q = state.releaseSearchQuery.trim().toLowerCase();
    const filtered = q
      ? releases.filter(
          (rel) =>
            rel.name.toLowerCase().includes(q) ||
            rel.tag.toLowerCase().includes(q) ||
            rel.repo.toLowerCase().includes(q)
        )
      : releases;

    filtered.sort((a, b) => b.published_at.localeCompare(a.published_at));
    return filtered;
  }

  function buildReleaseRowsHtml(releases, startIdx) {
    return releases
      .map((rel, offset) => {
        const idx = startIdx + offset;
        const detailId = `release-detail-${idx}`;
        const releaseUrl = buildReleaseTagUrl(rel.html_url, rel.tag);
        const releaseCell = releaseUrl
          ? `<a class="release-link" href="${escapeHtml(releaseUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(rel.name)}</a>`
          : `<strong>${escapeHtml(rel.name)}</strong>`;
        const assetItems = rel.assets.length
          ? rel.assets
              .map(
                (asset) =>
                  `<li class="detail-item"><code>${escapeHtml(asset.name)}</code><span>${formatNumber(asset.downloads)} downloads</span></li>`
              )
              .join("")
          : '<li class="detail-item"><span>No release assets</span></li>';

        return `
        <tr>
          <td>${releaseCell}</td>
          <td>${escapeHtml(rel.repo)}</td>
          <td>${escapeHtml(rel.published_at)}</td>
          <td class="num">${formatNumber(rel.downloads)}</td>
          <td class="num">
            <button type="button" class="expand-btn" data-toggle-target="${detailId}" aria-expanded="false">
              ${rel.assets.length} assets
            </button>
          </td>
        </tr>
        <tr id="${detailId}" class="detail-row" hidden>
          <td colspan="5">
            <ul class="detail-list">${assetItems}</ul>
          </td>
        </tr>`;
      })
      .join("");
  }

  function updateReleasesFooter(shown, total) {
    if (total === 0) {
      els.releasesFooter.hidden = true;
      els.releasesMoreBtn.hidden = true;
      return;
    }
    els.releasesFooter.hidden = false;
    els.releasesCount.textContent = `Showing ${formatNumber(shown)} of ${formatNumber(total)} ${total === 1 ? "release" : "releases"}`;
    const remaining = total - shown;
    if (remaining > 0) {
      els.releasesMoreBtn.hidden = false;
      els.releasesMoreBtn.textContent = `Show more (${formatNumber(remaining)} remaining)`;
    } else {
      els.releasesMoreBtn.hidden = true;
    }
  }

  function renderReleases(reposMap) {
    const releases = getFilteredReleases(reposMap);

    if (!releases.length) {
      els.releasesBody.innerHTML =
        '<tr><td colspan="5" class="empty-cell">No releases found.</td></tr>';
      updateReleasesFooter(0, 0);
      return;
    }

    const visible = releases.slice(0, state.releasesLimit);
    els.releasesBody.innerHTML = buildReleaseRowsHtml(visible, 0);
    updateReleasesFooter(visible.length, releases.length);
  }

  function loadMoreReleases() {
    const releases = getFilteredReleases(getSelectedReposMap());
    const prevLimit = state.releasesLimit;
    state.releasesLimit += RELEASES_PAGE_SIZE;
    const nextSlice = releases.slice(prevLimit, state.releasesLimit);
    if (nextSlice.length) {
      els.releasesBody.insertAdjacentHTML(
        "beforeend",
        buildReleaseRowsHtml(nextSlice, prevLimit)
      );
    }
    updateReleasesFooter(
      Math.min(state.releasesLimit, releases.length),
      releases.length
    );
  }

  function populateRepoSelect() {
    const repoNames = Object.keys((state.data && state.data.repos) || {}).sort();
    const current = state.selectedRepo;
    els.repoSelect.innerHTML =
      '<option value="all">All Repositories</option>' +
      repoNames
        .map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`)
        .join("");

    if (current !== "all" && repoNames.includes(current)) {
      els.repoSelect.value = current;
    } else {
      state.selectedRepo = "all";
      els.repoSelect.value = "all";
    }
  }

  function populateLangFilter() {
    const langSet = new Set();
    for (const repo of Object.values((state.data && state.data.repos) || {})) {
      const lang = (repo.language || "").trim();
      if (lang) {
        langSet.add(lang);
      }
    }
    const langs = Array.from(langSet).sort((a, b) => a.localeCompare(b));
    const current = state.selectedLanguage;
    els.langFilter.innerHTML =
      '<option value="">All Languages</option>' +
      langs
        .map(
          (lang) =>
            `<option value="${escapeHtml(lang)}">${escapeHtml(lang)}</option>`
        )
        .join("");

    if (current && langs.includes(current)) {
      els.langFilter.value = current;
    } else {
      state.selectedLanguage = "";
      els.langFilter.value = "";
    }
  }

  function updateRangeButtons() {
    for (const btn of els.rangeButtons) {
      btn.classList.toggle("active", btn.dataset.range === state.selectedRange);
    }
  }

  function renderRepoBanner() {
    if (
      state.selectedRepo === "all" ||
      !state.data ||
      !state.data.repos ||
      !state.data.repos[state.selectedRepo]
    ) {
      els.repoBanner.hidden = true;
      return;
    }

    const repo = state.data.repos[state.selectedRepo];
    const name = repo.full_name || state.selectedRepo;
    const desc = (repo.description || "").trim();
    const openIssues = Number(repo.open_issues) || 0;
    const url = safeHttpUrl(repo.html_url);

    els.repoBannerName.textContent = name;
    if (desc) {
      els.repoBannerDesc.textContent = desc;
      els.repoBannerDesc.hidden = false;
    } else {
      els.repoBannerDesc.textContent = "";
      els.repoBannerDesc.hidden = true;
    }

    els.repoBannerIssues.textContent = `${formatNumber(openIssues)} ${
      openIssues === 1 ? "open issue" : "open issues"
    }`;

    if (url) {
      els.repoBannerLink.href = url;
      els.repoBannerLink.setAttribute("aria-label", `Open ${name} on GitHub`);
      els.repoBannerLink.hidden = false;
    } else {
      els.repoBannerLink.removeAttribute("href");
      els.repoBannerLink.hidden = true;
    }

    els.repoBanner.hidden = false;
  }

  function renderDashboard() {
    if (!state.data) return;

    els.title.textContent = state.data.title || "GitHub Stats";
    document.title = els.title.textContent;
    els.updatedAt.textContent = state.data.updated_at
      ? `Updated ${state.data.updated_at}`
      : "";

    populateRepoSelect();
    populateLangFilter();
    updateRangeButtons();
    renderRepoBanner();

    const reposMap = getSelectedReposMap();
    const allDates = getSortedDates(reposMap);
    const { current, previous } = sliceDates(allDates);

    const currentSeries = renderKpis(reposMap, allDates, current, previous);
    renderCharts(currentSeries);
    renderReposOverview(current);
    renderFlasherTable();
    renderReferrersAndPaths(reposMap);
    renderReleases(reposMap);
  }

  function buildExportSnapshot() {
    const reposMap = getSelectedReposMap();
    const allDates = getSortedDates(reposMap);
    const { current, previous } = sliceDates(allDates);
    const rows = getFilteredRepoRows(current);
    const allReposMap = (state.data && state.data.repos) || {};
    const isSingleRepo =
      state.selectedRepo !== "all" && Boolean(allReposMap[state.selectedRepo]);
    const search = isSingleRepo ? "" : state.searchQuery.trim();
    const language = isSingleRepo ? "" : state.selectedLanguage;

    const filteredReposMap = {};
    for (const row of rows) {
      if (allReposMap[row.name]) {
        filteredReposMap[row.name] = allReposMap[row.name];
      }
    }

    const usePerRepoFlasher = !isSingleRepo && Boolean(search || language);
    const { kpis } = computeKpiSummary(
      filteredReposMap,
      allDates,
      current,
      previous,
      usePerRepoFlasher
    );

    return {
      exported_at: new Date().toISOString(),
      updated_at: (state.data && state.data.updated_at) || null,
      filters: {
        repo: state.selectedRepo,
        range: state.selectedRange,
        language: language || null,
        search: search || null,
        sort_key: state.sortKey,
        sort_dir: state.sortDir,
        date_start: current.length ? current[0] : null,
        date_end: current.length ? current[current.length - 1] : null,
      },
      kpis,
      repositories: rows.map((row) => ({
        repository: row.name,
        language: row.language || null,
        description: row.description,
        stars: row.stars,
        forks: row.forks,
        open_issues: row.open_issues,
        downloads: row.downloads,
        views: row.views,
        clones: row.clones,
        url: row.html_url || null,
      })),
    };
  }

  function formatExportCsv(repositories) {
    const columns = [
      "repository",
      "language",
      "description",
      "stars",
      "forks",
      "open_issues",
      "downloads",
      "views",
      "clones",
      "url",
    ];
    const lines = [columns.join(",")];
    for (const repo of repositories) {
      lines.push(columns.map((col) => escapeCsvField(repo[col])).join(","));
    }
    return `${lines.join("\r\n")}\r\n`;
  }

  function buildExportFilename(ext) {
    const repoPart =
      state.selectedRepo === "all"
        ? "all"
        : state.selectedRepo.replace(/[^a-zA-Z0-9._-]+/g, "-");
    const rangePart = state.selectedRange === "all" ? "all" : `${state.selectedRange}d`;
    return `gh-stats-${repoPart}-${rangePart}.${ext}`;
  }

  function triggerDownload(content, mimeType, filename) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportFilteredData(format) {
    if (!state.data) return;
    const snapshot = buildExportSnapshot();
    if (format === "csv") {
      triggerDownload(
        formatExportCsv(snapshot.repositories),
        "text/csv;charset=utf-8",
        buildExportFilename("csv")
      );
      return;
    }
    if (format === "json") {
      triggerDownload(
        `${JSON.stringify(snapshot, null, 2)}\n`,
        "application/json;charset=utf-8",
        buildExportFilename("json")
      );
    }
  }

  function showUnlockedDashboard(decryptedData) {
    state.data = decryptedData;
    els.emptyState.hidden = true;
    els.unlockOverlay.hidden = true;
    els.dashboardMain.hidden = false;
    els.exportGroup.hidden = false;
    els.lockBtn.hidden = !state.encrypted;
    renderDashboard();
  }

  function showUnlockScreen() {
    els.emptyState.hidden = true;
    els.dashboardMain.hidden = true;
    els.exportGroup.hidden = true;
    els.lockBtn.hidden = true;
    els.unlockOverlay.hidden = false;
    els.unlockError.textContent = "";
    els.passphraseInput.value = "";
    els.passphraseInput.focus();
  }

  function showEmptyState() {
    els.unlockOverlay.hidden = true;
    els.dashboardMain.hidden = true;
    els.exportGroup.hidden = true;
    els.lockBtn.hidden = true;
    els.emptyState.hidden = false;
    els.updatedAt.textContent = "No data";
  }

  async function tryUnlockWithPassphrase(passphrase) {
    const decrypted = await decryptEnvelope(state.rawPayload, passphrase);
    try {
      sessionStorage.setItem(PASSPHRASE_STORAGE_KEY, passphrase);
    } catch {
      // Ignore storage errors
    }
    showUnlockedDashboard(decrypted);
  }

  async function loadData() {
    try {
      const resp = await fetch("./data/stats.json", { cache: "no-store" });
      if (!resp.ok) {
        showEmptyState();
        return;
      }
      const payload = await resp.json();
      state.rawPayload = payload;
      state.encrypted = Boolean(payload && payload.encrypted);

      if (payload && payload.title) {
        els.title.textContent = payload.title;
      }
      if (payload && payload.updated_at) {
        els.updatedAt.textContent = `Updated ${payload.updated_at}`;
      }

      if (!state.encrypted) {
        if (!payload || !payload.repos) {
          showEmptyState();
          return;
        }
        showUnlockedDashboard(payload);
        return;
      }

      let cachedPass = null;
      try {
        cachedPass = sessionStorage.getItem(PASSPHRASE_STORAGE_KEY);
      } catch {
        cachedPass = null;
      }

      if (cachedPass) {
        try {
          await tryUnlockWithPassphrase(cachedPass);
          return;
        } catch {
          try {
            sessionStorage.removeItem(PASSPHRASE_STORAGE_KEY);
          } catch {
            // Ignore
          }
        }
      }

      showUnlockScreen();
    } catch {
      showEmptyState();
    }
  }

  function bindEvents() {
    els.repoSelect.addEventListener("change", () => {
      state.selectedRepo = els.repoSelect.value;
      state.releasesLimit = RELEASES_PAGE_SIZE;
      syncUrlState();
      renderDashboard();
    });

    for (const btn of els.rangeButtons) {
      btn.addEventListener("click", () => {
        state.selectedRange = btn.dataset.range;
        syncUrlState();
        renderDashboard();
      });
    }

    els.exportCsvBtn.addEventListener("click", () => exportFilteredData("csv"));
    els.exportJsonBtn.addEventListener("click", () => exportFilteredData("json"));

    els.themeToggle.addEventListener("click", () => {
      const next =
        document.documentElement.dataset.theme === "latte" ? "mocha" : "latte";
      applyTheme(next);
      if (state.data) {
        renderDashboard();
      }
    });

    els.lockBtn.addEventListener("click", () => {
      try {
        sessionStorage.removeItem(PASSPHRASE_STORAGE_KEY);
      } catch {
        // Ignore
      }
      state.data = null;
      state.selectedLanguage = "";
      syncLangFilterControls();
      state.releaseSearchQuery = "";
      els.releaseSearch.value = "";
      state.releasesLimit = RELEASES_PAGE_SIZE;
      showUnlockScreen();
    });

    els.unlockForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      els.unlockError.textContent = "";
      const passphrase = els.passphraseInput.value;
      try {
        await tryUnlockWithPassphrase(passphrase);
      } catch {
        els.unlockError.textContent = "Incorrect passphrase or corrupted payload.";
      }
    });

    els.repoSearch.addEventListener("input", () => {
      state.searchQuery = els.repoSearch.value;
      refreshReposOverview();
    });

    els.langFilter.addEventListener("change", () => {
      state.selectedLanguage = els.langFilter.value;
      refreshReposOverview();
    });

    els.langFilterClear.addEventListener("click", () => {
      state.selectedLanguage = "";
      refreshReposOverview();
    });

    els.releaseSearch.addEventListener("input", () => {
      state.releaseSearchQuery = els.releaseSearch.value;
      state.releasesLimit = RELEASES_PAGE_SIZE;
      if (state.data) {
        renderReleases(getSelectedReposMap());
      }
    });

    els.releasesMoreBtn.addEventListener("click", () => {
      if (state.data) {
        loadMoreReleases();
      }
    });

    for (const th of els.overviewHeaders) {
      th.addEventListener("click", () => {
        const key = th.dataset.sort;
        if (state.sortKey === key) {
          state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
        } else {
          state.sortKey = key;
          state.sortDir = key === "name" ? "asc" : "desc";
        }
        refreshReposOverview();
      });
    }

    document.addEventListener("click", (event) => {
      const langBtn = event.target.closest("[data-filter-lang]");
      if (langBtn) {
        const lang = langBtn.dataset.filterLang;
        state.selectedLanguage = state.selectedLanguage === lang ? "" : lang;
        refreshReposOverview();
        return;
      }

      const repoBtn = event.target.closest("[data-select-repo]");
      if (repoBtn) {
        state.selectedRepo = repoBtn.dataset.selectRepo;
        state.releasesLimit = RELEASES_PAGE_SIZE;
        syncUrlState();
        renderDashboard();
        return;
      }

      const toggleBtn = event.target.closest("[data-toggle-target]");
      if (toggleBtn) {
        const target = document.getElementById(toggleBtn.dataset.toggleTarget);
        if (target) {
          const willShow = target.hidden;
          target.hidden = !willShow;
          toggleBtn.setAttribute("aria-expanded", String(willShow));
        }
      }
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    cacheElements();
    initTheme();
    readUrlState();
    bindEvents();
    loadData();
  });
})();
