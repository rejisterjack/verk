// @vitest-environment happy-dom

import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * scripts/ui-audit.js is browser code with no build step, so nothing else would
 * catch a typo in it until someone needs it. This loads the real file into a
 * DOM, runs it, and checks the shape of its report — and that a "read-only"
 * audit really leaves the page alone. happy-dom lays nothing out, so every
 * element is given a box and default computed styles for the exercise.
 */

const SOURCE = readFileSync(path.resolve("scripts/ui-audit.js"), "utf8");
const REPORT_KEYS = [
  "p", "w", "h1", "ovx", "ctl", "ctlEx", "small", "tight", "unnamed", "phOnly", "cursor", "rad",
  "fs", "fsOdd", "tiny", "low", "lowEx", "unparsed", "trunc", "rows", "rowEx", "skip", "bar",
  "under", "inScroll", "nofocus",
];

const DEFAULTS: Record<string, string> = {
  opacity: "1",
  visibility: "visible",
  display: "block",
  position: "static",
  backgroundColor: "rgba(0, 0, 0, 0)",
  fontSize: "12px",
  fontWeight: "400",
  cursor: "pointer",
  textOverflow: "clip",
  overflow: "visible",
  overflowX: "visible",
  whiteSpace: "normal",
  flexDirection: "row",
  borderTopWidth: "0px",
  borderTopLeftRadius: "0px",
  outlineStyle: "auto",
  outlineWidth: "1px",
  boxShadow: "none",
  zIndex: "auto",
};

type Audit = (withFocus?: boolean) => Promise<Record<string, unknown>>;

describe("scripts/ui-audit.js", () => {
  beforeAll(() => {
    const computed = window.getComputedStyle.bind(window);

    window.getComputedStyle = ((element: Element) => {
      const style = computed(element) as CSSStyleDeclaration;

      return new Proxy(style, {
        get(target, property: string) {
          const value = target[property as keyof CSSStyleDeclaration];

          return value === "" || value === undefined ? (DEFAULTS[property] ?? value) : value;
        },
      });
    }) as typeof window.getComputedStyle;

    Element.prototype.getBoundingClientRect = function () {
      const box = { x: 0, y: 0, top: 0, left: 0, right: 120, bottom: 24, width: 120, height: 24 };

      return { ...box, toJSON: () => box } as DOMRect;
    };
  });

  it("loads in a page and returns a complete report without changing the page", async () => {
    document.body.innerHTML = [
      "<main>",
      "<h1>Release notes</h1>",
      `<p>${"word ".repeat(40)}</p>`,
      '<nav style="position: sticky"><a href="/issues">Issues</a></nav>',
      '<button aria-label="Save">S</button>',
      '<input placeholder="Search" />',
      '<select tabindex="-1" aria-hidden="true"><option>Hidden helper</option></select>',
      '<span style="font-size: 9px">tiny</span>',
      '<span class="truncate" style="text-overflow: ellipsis">A long title</span>',
      "</main>",
    ].join("");
    const before = document.body.innerHTML;

    window.eval(SOURCE);
    const audit = (window as unknown as { verkAudit: Audit }).verkAudit;
    const report = await audit(true);

    for (const key of REPORT_KEYS) expect(report, key).toHaveProperty(key);
    expect(report.h1).toBe(1);
    expect(report.tiny).toBe(1);
    // A placeholder is not a label: that input is reported. The hidden native
    // select (tabindex -1, aria-hidden) is a form helper and is not.
    expect(report.unnamed).toEqual(["input \u201c\u201d"]);
    expect(report.phOnly).toEqual(["input \u201c\u201d"]);
    expect(JSON.stringify(report.ctl)).not.toContain("18");
    expect(document.body.innerHTML).toBe(before);
  });
});
