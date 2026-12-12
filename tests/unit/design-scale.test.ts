import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * The measurable rules of the design system (styles/globals.css), enforced where
 * they are written. Type comes from one scale, secondary ink keeps AA contrast,
 * and a label on a tinted badge uses the soft token pair — a new `text-[10px]`
 * or `text-muted/60` fails here instead of reaching a page.
 */

const ILLUSTRATIONS = path.join("components", "landing");

function sources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (full.startsWith(ILLUSTRATIONS)) continue; // product mockups drawn at reduced scale
      sources(full, out);
    } else if (entry.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
}

const FILES = [...sources("components"), ...sources("app")];

/** Monogram initials inside fixed avatar circles: glyphs, not reading text. */
const MONOGRAM = [
  /size-4 text-\[8px\]/,
  /size-5 text-\[9px\]/,
  /rounded-full bg-accent-(?:15|soft) text-\[9\.5px\]/,
  /flex size-5 shrink-0 items-center justify-center rounded-md/,
];

/** styles/globals.css, TYPE: 11px labels, 12px controls, 13px rows, 14px forms, 16px+ headings. */
const SCALE = new Set(["11", "12", "13", "14", "16", "18", "20", "22", "24", "28", "32", "40", "48"]);

function lines() {
  return FILES.flatMap((file) =>
    readFileSync(file, "utf8")
      .split("\n")
      .map((text, index) => ({ file, line: index + 1, text })),
  );
}

describe("design scale", () => {
  it("covers the component and route sources", () => {
    expect(FILES.length).toBeGreaterThan(100);
  });

  it("uses only the documented type sizes", () => {
    const violations: string[] = [];

    for (const { file, line, text } of lines()) {
      if (MONOGRAM.some((pattern) => pattern.test(text))) continue;
      for (const match of text.matchAll(/text-\[(\d+(?:\.\d+)?)px\]/g)) {
        if (!SCALE.has(match[1]!)) {
          violations.push(`${file}:${line} text-[${match[1]}px]`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("keeps secondary ink at full strength (muted at any opacity step lowers contrast)", () => {
    const violations = lines()
      .filter(({ text }) => /\btext-muted\/\d+\b/.test(text))
      .map(({ file, line }) => `${file}:${line}`);

    expect(violations).toEqual([]);
  });

  it("uses semantic tokens instead of Tailwind palette classes or white text on accent", () => {
    const palette =
      /\b(?:bg|text|border|ring)-(?:gray|slate|zinc|neutral|stone|red|blue|green|yellow|amber|emerald|teal|cyan|indigo|purple|pink|orange|rose)-(?:50|100|200|300|400|500|600|700|800|900|950)\b/;
    const violations: string[] = [];

    for (const { file, line, text } of lines()) {
      if (palette.test(text)) violations.push(`${file}:${line} palette`);
      if (/\bbg-accent\b/.test(text) && /\btext-white\b/.test(text)) {
        violations.push(`${file}:${line} text-white on bg-accent`);
      }
    }

    expect(violations).toEqual([]);
  });

  it("labels a tinted badge with the soft pair, not the raw hue on its own tint", () => {
    // `text-warning` on `bg-warning/15` measures 3.9:1; bg-warning-soft with
    // text-warning-soft-foreground measures 5.6:1 (see docs/accessibility.md).
    const violations: string[] = [];

    for (const { file, line, text } of lines()) {
      for (const match of text.matchAll(/className="([^"]*)"/g)) {
        const classes = match[1]!;
        const tint = /bg-(accent|success|warning|danger)\/(10|12|15|20)\b/.exec(classes);
        if (!tint) continue;
        const raw = new RegExp(`(?<![\\w:-])text-${tint[1]}(?![\\w-])`);
        if (raw.test(classes)) violations.push(`${file}:${line} ${tint[0]}`);
      }
    }

    expect(violations).toEqual([]);
  });

  it("keeps SVG chart labels on the scale (plain SVG has no utilities to inherit)", () => {
    const violations = lines()
      .filter(({ text }) => /fontSize=\{(\d+)\}/.test(text) && Number(/fontSize=\{(\d+)\}/.exec(text)![1]) < 11)
      .map(({ file, line }) => `${file}:${line}`);

    expect(violations).toEqual([]);
  });

  it("defines the soft token pair in both themes (the tinted labels depend on it)", () => {
    const css = readFileSync("styles/globals.css", "utf8");

    for (const color of ["accent", "success", "warning", "danger"]) {
      expect(css.match(new RegExp(`--${color}-soft-foreground:`, "g"))?.length, color).toBe(2);
    }
  });
});
