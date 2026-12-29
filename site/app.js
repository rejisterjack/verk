(function () {
  const REPO = "rejisterjack/verk";
  const RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;
  const FALLBACK_URL = `https://github.com/${REPO}/releases/latest`;

  function detectOS() {
    const ua = navigator.userAgent || "";
    const platform = navigator.platform || "";
    if (/Win/i.test(platform) || /Windows/i.test(ua)) return "windows";
    if (/Mac/i.test(platform) || /Macintosh|Mac OS X/i.test(ua)) return "macos";
    if (/Linux/i.test(platform) || /Linux/i.test(ua)) return "linux";
    return "windows";
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return "";
    const mb = bytes / (1024 * 1024);
    return `${mb.toFixed(1)} MB`;
  }

  function setTheme(isDark) {
    document.documentElement.classList.toggle("dark", isDark);
    document.documentElement.setAttribute("data-theme", isDark ? "dark" : "light");
    try {
      localStorage.setItem("verk.site.theme", isDark ? "dark" : "light");
    } catch {}
    syncShowcaseImage();
  }

  const SHOTS = {
    today: () => "./assets/screenshots/today.png",
    board: () =>
      document.documentElement.classList.contains("dark")
        ? "./assets/screenshots/board-dark.png"
        : "./assets/screenshots/board.png",
    issues: () => "./assets/screenshots/issues-list.png",
    palette: () => "./assets/screenshots/command-palette.png",
    cycles: () => "./assets/screenshots/cycles.png",
    insights: () => "./assets/screenshots/insights.png",
  };

  let activeShot = "today";

  function syncShowcaseImage() {
    const img = document.getElementById("showcase-img");
    if (!img) return;
    const resolver = SHOTS[activeShot] || SHOTS.board;
    img.src = resolver();
    const label = document.querySelector(".tab-btn.is-active")?.textContent.trim();
    img.alt = activeShot === "today" ? "Today with a pending review, an active claim and work across two sample products" : "Verk desktop · " + label;
  }

  document.getElementById("theme-toggle")?.addEventListener("click", () => {
    setTheme(!document.documentElement.classList.contains("dark"));
  });

  document.querySelectorAll(".tab-btn[data-shot]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeShot = btn.getAttribute("data-shot") || "board";
      document.querySelectorAll(".tab-btn[data-shot]").forEach((el) => {
        const selected = el === btn;
        el.classList.toggle("is-active", selected);
        el.setAttribute("aria-selected", String(selected));
      });
      syncShowcaseImage();
    });
  });

  syncShowcaseImage();

  const os = detectOS();
  const osLabel = os === "macos" ? "macOS" : os === "linux" ? "Linux" : "Windows";

  // Highlight visitor's detected OS card
  const detectedCard = document.querySelector(`[data-os-card="${os}"]`);
  if (detectedCard) {
    detectedCard.classList.add("is-detected");
    const badge = detectedCard.querySelector(".detected-badge");
    if (badge) badge.hidden = false;
  }

  const heroLabel = document.getElementById("hero-download-label");
  if (heroLabel) {
    heroLabel.textContent = `Download Verk for ${osLabel}`;
  }

  const CACHE_KEY = "verk.site.latestRelease.v1";
  const CACHE_TTL_MS = 10 * 60 * 1000;
  let hydrated = false;

  function applyAsset(key, asset, fallbackHref) {
    const el = document.querySelector(`[data-asset="${key}"]`);
    const sizeEl = document.querySelector(`[data-size="${key}"]`);
    if (el) {
      if (asset?.browser_download_url) {
        el.setAttribute("href", asset.browser_download_url);
        el.setAttribute("download", asset.name || "");
      } else {
        el.setAttribute("href", fallbackHref);
      }
    }
    if (sizeEl && asset?.size) {
      sizeEl.textContent = formatBytes(asset.size);
    }
  }

  async function fetchLatestRelease() {
    try {
      const raw = sessionStorage.getItem(CACHE_KEY);
      if (raw) {
        const cached = JSON.parse(raw);
        if (cached && Date.now() - cached.ts < CACHE_TTL_MS && cached.release) {
          return cached.release;
        }
      }
    } catch {}

    const res = await fetch(RELEASE_API, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!res.ok) return null;
    const release = await res.json();
    try {
      sessionStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), release }));
    } catch {}
    return release;
  }

  async function hydrateLatestRelease() {
    try {
      const release = await fetchLatestRelease();
      if (!release) return;
      const tag = release.tag_name || "";
      const version = tag.replace(/^v/i, "") || "0.2.0";
      const releaseUrl = release.html_url || FALLBACK_URL;
      const assets = Array.isArray(release.assets) ? release.assets : [];

      const bySuffix = (suffix) =>
        assets.find((a) => String(a.name || "").toLowerCase().endsWith(suffix));

      const winExe = bySuffix("-setup.exe") || bySuffix(".exe");
      const winMsi = bySuffix(".msi");
      const macDmg =
        assets.find((a) => {
          const n = String(a.name || "").toLowerCase();
          return n.includes("universal") && n.endsWith(".dmg");
        }) || bySuffix(".dmg");
      const linuxAppImage = bySuffix(".appimage");
      const linuxDeb = bySuffix(".deb");
      const checksums = assets.find((a) => a.name === "SHA256SUMS");

      document.querySelectorAll("[data-release-version]").forEach((el) => {
        el.textContent = `v${version}`;
      });

      document.querySelectorAll("[data-release-link]").forEach((el) => {
        el.setAttribute("href", releaseUrl);
      });

      const chipText = document.querySelector("[data-release-chip-text]");
      if (chipText) {
        chipText.textContent = `Verk v${version} is out · Direct installer download from GitHub`;
      }

      const titleEl = document.querySelector("[data-release-title]");
      if (titleEl) {
        titleEl.textContent = release.name || `Verk v${version}`;
      }

      const dateEl = document.querySelector("[data-release-date]");
      if (dateEl && release.published_at) {
        const dt = new Date(release.published_at);
        dateEl.textContent = `Released ${dt.toLocaleDateString(undefined, {
          year: "numeric",
          month: "short",
          day: "numeric",
        })}`;
      }

      applyAsset("win-exe", winExe, releaseUrl);
      applyAsset("win-msi", winMsi, releaseUrl);
      applyAsset("mac-dmg", macDmg, releaseUrl);
      applyAsset("linux-appimage", linuxAppImage, releaseUrl);
      applyAsset("linux-deb", linuxDeb, releaseUrl);
      applyAsset("checksums", checksums, releaseUrl);

      const primaryAsset =
        os === "macos" ? macDmg : os === "linux" ? linuxAppImage || linuxDeb : winExe || winMsi;

      document.querySelectorAll("[data-primary-download]").forEach((el) => {
        if (primaryAsset?.browser_download_url) {
          el.setAttribute("href", primaryAsset.browser_download_url);
          el.setAttribute("download", primaryAsset.name || "");
        } else {
          el.setAttribute("href", releaseUrl);
        }
      });

      if (heroLabel) {
        heroLabel.textContent = `Download Verk v${version} for ${osLabel}`;
      }

      const heroMeta = document.getElementById("hero-download-meta");
      if (heroMeta && primaryAsset) {
        heroMeta.textContent = `${primaryAsset.name} (${formatBytes(primaryAsset.size)}) · Direct download · GitHub Releases`;
      }
      hydrated = true;
    } catch {
      // Offline or GitHub API rate limit — fallback links already point to /releases/latest.
    }
  }

  const releaseReady = hydrateLatestRelease();

  // If the visitor clicks a download button before the GitHub API response finishes,
  // wait briefly so the browser starts the direct installer download immediately.
  document.querySelectorAll("[data-primary-download], [data-asset]").forEach((link) => {
    if (link.getAttribute("data-asset") === "checksums") return;
    link.addEventListener("click", (event) => {
      if (hydrated) return;
      event.preventDefault();
      void releaseReady.finally(() => {
        const href = link.getAttribute("href") || FALLBACK_URL;
        window.location.assign(href);
      });
    });
  });
})();