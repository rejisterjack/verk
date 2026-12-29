(function () {
  function detectOS() {
    const ua = navigator.userAgent;
    if (/Android|iPhone|iPad|iPod|CrOS/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return null;
    if (/Windows/i.test(ua)) return "windows";
    if (/Macintosh/i.test(ua)) return "macos";
    if (/Linux/i.test(ua) && /x86_64|amd64/i.test(ua)) return "linux";
    return null;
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

  // Use the same reviewed beta links as the platform cards, even without GitHub API access.
  const os = detectOS();
  if (!os) return;
  const card = document.querySelector(`[data-os-card="${os}"]`);
  const installer = card?.querySelector("a[data-asset]");
  if (!installer) return;
  card.classList.add("is-detected");
  card.querySelector(".detected-badge").hidden = false;
  document.getElementById("hero-download-btn").href = installer.href;
  document.getElementById("hero-download-label").textContent =
    `Download beta for ${card.querySelector("h3").textContent}`;
})();
