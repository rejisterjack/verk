/* eslint-env browser */
/**
 * Verk UI audit — a read-only page measurement for Chrome DevTools.
 *
 * On any signed-in Verk page, open the DevTools console, paste this file, then:
 *
 *   const report = await verkAudit();      // pass true to walk focus rings too
 *   copy(report)                           // JSON on the clipboard, for the notes
 *
 * With the Chrome DevTools MCP, load the file as the page's init script and
 * evaluate `window.verkAudit()`. Nothing here clicks, submits or navigates:
 * it reads layout, computed styles and accessible names.
 *
 * What each field means (all counts; `*Ex` are up to a few examples):
 *   ovx / ov        horizontal overflow of the document, and what causes it
 *   ctl / ctlEx     heights of visible controls, and any off the 28/32/36 steps
 *   small / tight   user-facing targets under 24px (WCAG 2.5.8) / under 30px
 *   unnamed         controls with no accessible name; phOnly inputs labelled by
 *                   a placeholder alone
 *   cursor          buttons showing the arrow cursor (grab/move are intentional)
 *   rad             border radii in use (the scale is 6 / 8 / 12 / pill)
 *   fs / fsOdd      font sizes in use; the ones off the documented scale
 *   tiny            text elements under 11px
 *   low / lowEx     text under 4.5:1 (3:1 when large), real words only;
 *                   lowAll also counts placeholder dashes
 *   trunc           clipped text with no title or accessible name to read it by
 *   rows / rowEx    one row of controls with heights differing by 3px or more
 *   skip            a skipped heading level; h1 should be exactly one
 *   bar / under     the sticky bar's height, and text that starts beneath it
 *   inScroll        elements with a horizontal scrollbar of their own
 *   nofocus         focused controls that show no ring (only when requested)
 *
 * Hidden form helpers (a native <select> kept for form submission, tabindex -1)
 * are not user targets and are excluded from every count.
 */
window.verkAudit = async (withFocus = false) => {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  for (let i = 0; i < 40; i++) {
    const words = ((document.body.innerText || "").match(/\S+/g) || []).length;
    if (!document.querySelector('[aria-busy="true"]') && words > 25) break;
    await sleep(500);
  }
  await sleep(900);

  const D = document;
  const CS = (e) => getComputedStyle(e);
  const R = (e) => e.getBoundingClientRect();
  const visible = (e) => {
    const r = R(e);
    const c = CS(e);
    return r.width > 0 && r.height > 0 && c.visibility !== "hidden" && Number(c.opacity) > 0.05;
  };
  const own = (e) =>
    [...e.childNodes]
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  const name = (e) =>
    (e.getAttribute("aria-label") || e.getAttribute("title") || e.textContent || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 30);
  const describe = (e) =>
    e.tagName.toLowerCase() +
    (typeof e.className === "string" && e.className
      ? "." + e.className.trim().split(/\s+/).slice(0, 2).join(".")
      : "") +
    " \u201c" +
    name(e) +
    "\u201d";
  const E = [...D.querySelectorAll("body *")].filter(visible);
  const o = {
    p: location.pathname,
    w: innerWidth,
    h1: D.querySelectorAll("h1").length,
    dark: D.documentElement.classList.contains("dark"),
  };

  const de = D.documentElement;
  o.ovx = de.scrollWidth > de.clientWidth + 1 ? de.scrollWidth - de.clientWidth : 0;
  o.ov = E.filter((e) => R(e).right > innerWidth + 1).slice(0, 2).map(describe);

  const CONTROL =
    'a[href],button,input,select,textarea,summary,[role="button"],[role="tab"],[role="menuitem"],[role="option"],[role="switch"],[role="checkbox"],[role="combobox"],[role="link"]';
  const userFacing = (e) => e.tabIndex >= 0 || e.tagName === "BUTTON" || e.tagName === "SUMMARY";
  const I = E.filter((e) => e.matches(CONTROL) && userFacing(e));
  const C = I.filter((e) =>
    e.matches('button,input:not([type=hidden]):not([type=checkbox]):not([type=radio]),select,textarea'),
  );

  o.ctl = {};
  const firstAt = {};
  for (const e of C) {
    const h = Math.round(R(e).height);
    if (!h) continue;
    o.ctl[h] = (o.ctl[h] || 0) + 1;
    if (!firstAt[h]) firstAt[h] = describe(e);
  }
  o.ctlEx = Object.keys(firstAt)
    .filter((h) => Number(h) < 26 || [30, 31].includes(Number(h)) || Number(h) > 36)
    .sort((a, b) => a - b)
    .map((h) => h + "px " + firstAt[h])
    .slice(0, 4);

  const box = I.filter((e) => !e.matches("a,input") && CS(e).display !== "inline");
  const small = box.filter((e) => R(e).height < 24 || R(e).width < 24);
  o.small = small.length;
  o.smallEx = small
    .slice(0, 4)
    .map((e) => Math.round(R(e).width) + "x" + Math.round(R(e).height) + " " + describe(e));
  o.tight = box.filter((e) => R(e).height >= 24 && R(e).height < 30).length;

  const labeled = (e) =>
    e.getAttribute("aria-label") ||
    e.getAttribute("title") ||
    e.getAttribute("aria-labelledby") ||
    (e.textContent || "").trim() ||
    (e.id && D.querySelector('label[for="' + CSS.escape(e.id) + '"]')) ||
    e.closest("label") ||
    e.querySelector('img[alt]:not([alt=""])');
  o.unnamed = I.filter((e) => !labeled(e)).slice(0, 3).map(describe);
  o.phOnly = I.filter(
    (e) => e.matches("input,textarea") && e.getAttribute("placeholder") && !labeled(e),
  )
    .slice(0, 2)
    .map(describe);
  o.cursor = I.filter(
    (e) => e.matches('button,[role="button"]') && /^(default|auto)$/.test(CS(e).cursor),
  ).length;

  o.rad = {};
  for (const e of E) {
    const c = CS(e);
    if (Math.min(R(e).width, R(e).height) < 8) continue;
    if (!(parseFloat(c.borderTopWidth) > 0) && c.backgroundColor === "rgba(0, 0, 0, 0)") continue;
    const v = Math.round(parseFloat(c.borderTopLeftRadius));
    if (v >= 100) o.rad.pill = (o.rad.pill || 0) + 1;
    else if (v) o.rad[v] = (o.rad[v] || 0) + 1;
  }

  const text = [];
  o.fs = {};
  for (const e of E) {
    if (!own(e)) continue;
    text.push(e);
    const f = parseFloat(CS(e).fontSize);
    o.fs[f] = (o.fs[f] || 0) + 1;
  }
  o.tiny = text.filter((e) => parseFloat(CS(e).fontSize) < 11).length;
  o.fsOdd = Object.keys(o.fs)
    .filter((f) => ![11, 12, 13, 14, 16, 18, 20, 22, 24, 28, 32, 40, 48].includes(Number(f)))
    .sort((a, b) => o.fs[b] - o.fs[a])
    .map((f) => f + "px:" + o.fs[f])
    .slice(0, 6);
  // Contrast. Computed colors arrive as oklch(), lab() (Tailwind's color-mix) or
  // rgb(); translucent ink and tints are composited over the first opaque background.
  const gamma = (v) => {
    v = Math.max(0, Math.min(1, v));
    return 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
  };
  const toRgb = (l, m, s, a) => [
    gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    a,
  ];
  const cube = (v) => Math.pow(v, 3);
  const ok = (L, a, b, alpha) =>
    toRgb(
      cube(L + 0.3963377774 * a + 0.2158037573 * b),
      cube(L - 0.1055613458 * a - 0.0638541728 * b),
      cube(L - 0.0894841775 * a - 1.291485548 * b),
      alpha,
    );
  const cie = (L, a, b, alpha) => {
    const finv = (t) => (t > 6 / 29 ? Math.pow(t, 3) : 3 * Math.pow(6 / 29, 2) * (t - 4 / 29));
    const y = (L + 16) / 116;
    const X = finv(y + a / 500) * 0.95047;
    const Y = finv(y);
    const Z = finv(y - b / 200) * 1.08883;
    return toRgb(
      3.2406 * X - 1.5372 * Y - 0.4986 * Z,
      -0.9689 * X + 1.8758 * Y + 0.0415 * Z,
      0.0557 * X - 0.204 * Y + 1.057 * Z,
      alpha,
    );
  };
  const alpha = (m) => (m[4] === undefined ? 1 : Number(m[4]));
  const parse = (s) => {
    if (!s) return null;
    let m;
    if ((m = s.match(/^oklch\(([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)/))) {
      const h = (Number(m[3]) * Math.PI) / 180;
      return ok(Number(m[1]), Number(m[2]) * Math.cos(h), Number(m[2]) * Math.sin(h), alpha(m));
    }
    if ((m = s.match(/^oklab\(([\d.]+) ([\d.-]+) ([\d.-]+)(?: \/ ([\d.]+))?\)/))) {
      return ok(Number(m[1]), Number(m[2]), Number(m[3]), alpha(m));
    }
    if ((m = s.match(/^lab\(([\d.]+) ([\d.-]+) ([\d.-]+)(?: \/ ([\d.]+))?\)/))) {
      return cie(Number(m[1]), Number(m[2]), Number(m[3]), alpha(m));
    }
    if ((m = s.match(/^color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)/))) {
      return [Number(m[1]) * 255, Number(m[2]) * 255, Number(m[3]) * 255, alpha(m)];
    }
    if ((m = s.match(/^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)/))) {
      return [Number(m[1]), Number(m[2]), Number(m[3]), alpha(m)];
    }
    if ((m = s.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i))) {
      return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16), 1];
    }
    return null;
  };
  const lum = (c) => {
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  };
  const over = (top, base) => [
    top[0] * top[3] + base[0] * (1 - top[3]),
    top[1] * top[3] + base[1] * (1 - top[3]),
    top[2] * top[3] + base[2] * (1 - top[3]),
  ];
  const backgroundOf = (e) => {
    const layers = [];
    for (let n = e; n && n.nodeType === 1; n = n.parentElement) {
      const c = parse(CS(n).backgroundColor);
      if (c && c[3] > 0) {
        if (c[3] >= 0.99) {
          let base = c;
          for (const layer of layers.slice().reverse()) base = [...over(layer, base), 1];
          return base;
        }
        layers.push(c);
      }
    }
    return [255, 255, 255, 1];
  };
  const low = [];
  const lowAll = [];
  let unparsed = 0;
  for (const e of text.slice(0, 420)) {
    const ink = parse(CS(e).color);
    if (!ink) {
      unparsed++;
      continue;
    }
    const bg = backgroundOf(e);
    const fg = ink[3] < 1 ? [...over(ink, bg), 1] : ink;
    const a = lum(fg);
    const b = lum(bg);
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const size = parseFloat(CS(e).fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(CS(e).fontWeight) >= 700);
    if (ratio < (large ? 3 : 4.5)) {
      const entry = ratio.toFixed(1) + ":1 " + own(e).slice(0, 24) + " [" + e.tagName.toLowerCase() + "]";
      lowAll.push(entry);
      if (!/^[\s\u2014\u2013\-\u00b7\u2022\u2026*|:]+$/.test(own(e))) low.push(entry);
    }
  }
  o.unparsed = unparsed;
  o.low = low.length;
  o.lowEx = low.slice(0, 4);

  o.trunc = E.filter((e) => {
    if (e.classList.contains("sr-only") || !own(e)) return false;
    const c = CS(e);
    if (!/ellipsis/.test(c.textOverflow) || e.scrollWidth <= e.clientWidth + 2) return false;
    for (let n = e.parentElement, i = 0; n && i < 4; n = n.parentElement, i++) {
      if (/auto|scroll/.test(CS(n).overflowX)) return false; // a scrolled region, not a clip
    }
    return true;
  })
    .slice(0, 3)
    .map(describe);

  const rows = [];
  for (const e of E) {
    const c = CS(e);
    if (!/flex/.test(c.display) || /column/.test(c.flexDirection)) continue;
    const kids = [...e.children].filter((k) => visible(k) && C.includes(k));
    const heights = [...new Set(kids.map((k) => Math.round(R(k).height)))];
    if (kids.length >= 2 && heights.length > 1 && Math.max(...heights) - Math.min(...heights) >= 3) {
      rows.push(heights.join("/") + "px " + kids.map((k) => name(k) || k.tagName.toLowerCase()).join(" | "));
    }
  }
  o.rows = rows.length;
  o.rowEx = rows.slice(0, 3);

  const levels = [...D.querySelectorAll("h1,h2,h3,h4,h5,h6")]
    .filter(visible)
    .map((h) => Number(h.tagName[1]));
  o.skip = "";
  for (let i = 1; i < levels.length; i++) {
    if (levels[i] - levels[i - 1] > 1) {
      o.skip = "h" + levels[i - 1] + "\u2192h" + levels[i];
      break;
    }
  }

  const bar = [...D.querySelectorAll("header,nav,[class*='sticky']")].find((e) => {
    const c = CS(e);
    const r = R(e);
    return visible(e) && r.top <= 1 && r.height >= 28 && r.height < 160 && /sticky|fixed/.test(c.position);
  });
  o.bar = bar ? Math.round(R(bar).height) : 0;
  o.under = "";
  if (bar) {
    const bottom = R(bar).bottom;
    const main = D.querySelector("main") || D.body;
    const first = [...main.querySelectorAll("*")].find(
      (e) =>
        own(e) &&
        visible(e) &&
        !bar.contains(e) &&
        R(e).top >= 0 &&
        R(e).top < bottom - 2 &&
        !/sticky|fixed/.test(CS(e).position),
    );
    if (first) o.under = own(first).slice(0, 24) + " top=" + Math.round(R(first).top);
  }

  o.inScroll = E.filter((e) => {
    const c = CS(e);
    return /auto|scroll/.test(c.overflowX) && e.scrollWidth > e.clientWidth + 4 && !e.matches("table,pre,code");
  })
    .slice(0, 3)
    .map((e) => describe(e) + " " + e.clientWidth + "<" + e.scrollWidth);

  o.nofocus = -1;
  if (withFocus) {
    // Focus rings only render for :focus-visible, which needs keyboard modality:
    // press a key in the page before calling verkAudit(true).
    const previous = D.activeElement;
    let missing = 0;
    const examples = [];
    for (const e of I.filter((x) => !x.hasAttribute("disabled")).slice(0, 40)) {
      e.focus({ preventScroll: true });
      const c = CS(e);
      const ring = (c.outlineStyle !== "none" && parseFloat(c.outlineWidth) > 0) || c.boxShadow !== "none";
      if (!ring) {
        missing++;
        if (examples.length < 4) examples.push(describe(e));
      }
    }
    if (previous && previous.focus) previous.focus({ preventScroll: true });
    o.nofocus = missing;
    o.nofocusEx = examples;
  }
  return o;
};
