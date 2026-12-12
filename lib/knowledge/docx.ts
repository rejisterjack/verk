/**
 * Word import and export for knowledge pages — with zero new dependencies.
 * A .docx file is a ZIP of XML: fflate (already in the bundle for knowledge
 * bundles) zips and unzips it, and a small XML reader in this module walks the
 * parts on import, so the converter behaves identically in the browser, in
 * tests, and on the server. Markdown stays canonical: importing Word is just
 * another way to produce Markdown, and exporting is a rendering of it —
 * headings, emphasis, lists (with task boxes), quotes, code, tables and links
 * survive both ways.
 */
import { strToU8, unzipSync, zipSync } from "fflate";

import { normalizeMarkdown } from "@/lib/knowledge/markdown";

type Run = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  href?: string;
};

type ListItem = { indent: number; checked?: boolean; runs: Run[] };

type Block =
  | { kind: "heading"; level: number; runs: Run[] }
  | { kind: "paragraph"; runs: Run[] }
  | { kind: "quote"; runs: Run[] }
  | { kind: "list"; ordered: boolean; items: ListItem[] }
  | { kind: "code"; text: string }
  | { kind: "table"; rows: Run[][][] }
  | { kind: "rule" }
  | { kind: "image"; alt: string; src: string };

/** Markdown-significant characters that a literal backslash escapes. */
const ESCAPED = /\\([\\`*_{}[\]()#+\-.!|~])/g;
const unescapeMarkdown = (text: string) => text.replace(ESCAPED, "$1");

/**
 * One pass over a run of inline Markdown. Alternation order matters: `**bold**`
 * is tried before `*italic*`, and `_italic_` only counts at a word boundary so
 * snake_case identifiers stay literal.
 */
const INLINE =
  /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\*\*(.+?)\*\*|`([^`\n]+)`|~~(.+?)~~|\*([^*\n]+)\*|(?<=^|[\s(])_([^_\n]+)_(?=$|[\s).,!?:;])/g;

export function inlineRuns(source: string): Run[] {
  const runs: Run[] = [];

  const push = (text: string, flags: Partial<Run> = {}) => {
    if (text) runs.push({ text: unescapeMarkdown(text), ...flags });
  };

  let last = 0;

  for (const match of source.matchAll(INLINE)) {
    push(source.slice(last, match.index));
    const [
      ,
      imageAlt,
      imageSrc,
      linkText,
      linkHref,
      bold,
      code,
      strike,
      emStars,
      emUnderscores,
    ] = match;

    if (imageAlt !== undefined) {
      // An inline image becomes an italic caption that links to the image —
      // the Word file stays readable and the reference is one click away.
      push(imageAlt || "image", { italic: true, href: imageSrc });
    } else if (linkText !== undefined) {
      push(linkText, { href: linkHref });
    } else if (bold !== undefined) {
      push(bold, { bold: true });
    } else if (code !== undefined) {
      push(code, { code: true });
    } else if (strike !== undefined) {
      push(strike, { strike: true });
    } else if (emStars !== undefined) {
      push(emStars, { italic: true });
    } else if (emUnderscores !== undefined) {
      push(emUnderscores, { italic: true });
    }
    last = match.index + match[0].length;
  }
  push(source.slice(last));

  return runs;
}

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.replace(/\\\|/g, "|").trim());
}

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const TASK_ITEM = /^\[([ xX])\]\s+(.*)$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const SEPARATOR_ROW = /^:?-{2,}:?$/;

/** Line-based Markdown → blocks for the canonical subset the editor writes. */
export function parseBlocks(markdown: string): Block[] {
  const blocks: Block[] = [];
  const lines = markdown.split("\n");
  let paragraph: string[] = [];
  let i = 0;

  const flush = () => {
    if (paragraph.length === 0) return;
    blocks.push({ kind: "paragraph", runs: inlineRuns(paragraph.join(" ")) });
    paragraph = [];
  };

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (/^(```|~~~)/.test(trimmed)) {
      flush();
      const fence = trimmed.slice(0, 3);
      const buffer: string[] = [];

      i += 1;
      while (i < lines.length && !lines[i]!.trim().startsWith(fence)) {
        buffer.push(lines[i]!);
        i += 1;
      }
      blocks.push({ kind: "code", text: buffer.join("\n") });
      i += 1;
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);

    if (heading) {
      flush();
      blocks.push({
        kind: "heading",
        level: heading[1]!.length,
        runs: inlineRuns(heading[2]!.replace(/\s+#+\s*$/, "")),
      });
      i += 1;
      continue;
    }

    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flush();
      blocks.push({ kind: "rule" });
      i += 1;
      continue;
    }

    if (/^\s*>/.test(line)) {
      flush();
      const buffer: string[] = [];

      while (i < lines.length && /^\s*>/.test(lines[i]!)) {
        buffer.push(lines[i]!.replace(/^\s*>\s?/, ""));
        i += 1;
      }
      blocks.push({ kind: "quote", runs: inlineRuns(buffer.join(" ")) });
      continue;
    }

    if (TABLE_ROW.test(line)) {
      flush();
      const rows: string[][] = [];

      while (i < lines.length && TABLE_ROW.test(lines[i]!)) {
        rows.push(splitRow(lines[i]!));
        i += 1;
      }
      blocks.push({
        kind: "table",
        rows: rows
          .filter((row) => !row.every((cell) => SEPARATOR_ROW.test(cell)))
          .map((row) => row.map(inlineRuns)),
      });
      continue;
    }

    if (LIST_ITEM.test(line)) {
      flush();
      const ordered = /\d/.test(LIST_ITEM.exec(line)![2]!);
      const items: ListItem[] = [];

      while (i < lines.length) {
        const match = LIST_ITEM.exec(lines[i]!);

        // A different marker type starts a new list (bullets, then numbers).
        if (!match || /\d/.test(match[2]!) !== ordered) break;
        const task = TASK_ITEM.exec(match[3]!);

        items.push({
          indent: Math.min(3, Math.floor(match[1]!.length / 2)),
          checked: task ? task[1] !== " " : undefined,
          runs: inlineRuns(task ? task[2]! : match[3]!),
        });
        i += 1;
      }
      blocks.push({ kind: "list", ordered, items });
      continue;
    }

    const image = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/.exec(trimmed);

    if (image) {
      flush();
      blocks.push({ kind: "image", alt: image[1]!, src: image[2]! });
      i += 1;
      continue;
    }

    if (!trimmed) {
      flush();
      i += 1;
      continue;
    }
    paragraph.push(trimmed);
    i += 1;
  }
  flush();

  return blocks;
}

// ---------------------------------------------------------------------------
// Export: Markdown → .docx
// ---------------------------------------------------------------------------

const XML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};
const xml = (text: string) => text.replace(/[&<>"']/g, (c) => XML_ESCAPES[c]!);

const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R_NS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_REL = "application/vnd.openxmlformats-package.relationships+xml";

/** Word document body from blocks. Links become relationships collected on the way. */
function documentXml(blocks: Block[], title?: string) {
  const links = new Map<string, string>();
  const linkId = (href: string) => {
    const known = links.get(href);

    if (known) return known;
    const id = `rId${links.size + 3}`;

    links.set(href, id);

    return id;
  };
  const run = (r: Run) => {
    const rPr = [
      r.bold ? "<w:b/>" : "",
      r.italic ? "<w:i/>" : "",
      r.strike ? "<w:strike/>" : "",
      r.code ? '<w:rStyle w:val="CodeChar"/>' : "",
      r.href ? '<w:rStyle w:val="Hyperlink"/>' : "",
    ].join("");
    const one = `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}<w:t xml:space="preserve">${xml(r.text)}</w:t></w:r>`;

    return r.href
      ? `<w:hyperlink r:id="${linkId(r.href)}">${one}</w:hyperlink>`
      : one;
  };
  const para = (runs: Run[], pPr = "") =>
    `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${runs.map(run).join("")}</w:p>`;
  const style = (id: string) => `<w:pStyle w:val="${id}"/>`;
  const body: string[] = [];

  if (title) body.push(para([{ text: title }], style("Title")));

  for (const block of blocks) {
    switch (block.kind) {
      case "heading":
        body.push(para(block.runs, style(`Heading${block.level}`)));
        break;
      case "paragraph":
        body.push(para(block.runs));
        break;
      case "quote":
        body.push(para(block.runs, style("Quote")));
        break;
      case "rule":
        body.push(
          '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BFBFBF"/></w:pBdr></w:pPr></w:p>',
        );
        break;
      case "image":
        body.push(
          para([{ text: block.alt || "image", italic: true, href: block.src }]),
        );
        break;
      case "code":
        for (const line of block.text.split("\n")) {
          body.push(
            `<w:p><w:pPr>${style("CodeBlock")}</w:pPr><w:r><w:t xml:space="preserve">${xml(line) || " "}</w:t></w:r></w:p>`,
          );
        }
        break;
      case "list":
        for (const item of block.items) {
          const marker: Run[] =
            item.checked === undefined
              ? []
              : [{ text: item.checked ? "☑ " : "☐ " }];
          const numPr = `<w:numPr><w:ilvl w:val="${item.indent}"/><w:numId w:val="${block.ordered ? 2 : 1}"/></w:numPr>`;

          body.push(
            para(
              [...marker, ...item.runs],
              `${style("ListParagraph")}${numPr}`,
            ),
          );
        }
        break;
      case "table": {
        const border = ["top", "left", "bottom", "right", "insideH", "insideV"]
          .map(
            (side) =>
              `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`,
          )
          .join("");
        const rows = block.rows
          .map(
            (cells, index) =>
              `<w:tr>${index === 0 ? "<w:trPr><w:tblHeader/></w:trPr>" : ""}${cells
                .map(
                  (cell) =>
                    `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr>${para(
                      index === 0
                        ? cell.map((r) => ({ ...r, bold: true }))
                        : cell,
                    )}</w:tc>`,
                )
                .join("")}</w:tr>`,
          )
          .join("");

        body.push(
          `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${border}</w:tblBorders><w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr>${rows}</w:tbl>`,
        );
        break;
      }
    }
  }

  const rels = [...links]
    .map(
      ([href, id]) =>
        `<Relationship Id="${id}" Type="${R_NS}/hyperlink" Target="${xml(href)}" TargetMode="External"/>`,
    )
    .join("");

  return {
    document: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}"><w:body>${body.join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1418" w:right="1418" w:bottom="1418" w:left="1418" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    rels: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${R_NS}"><Relationship Id="rId1" Type="${R_NS}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${R_NS}/numbering" Target="numbering.xml"/>${rels}</Relationships>`,
  };
}

const FONT_BODY = "Calibri";
const FONT_CODE = "Consolas";
const headingStyle = (n: number, size: number, italic = false) =>
  `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${n === 1 ? 240 : 200}" w:after="80"/></w:pPr><w:rPr><w:b/>${italic ? "<w:i/>" : ""}<w:sz w:val="${size}"/></w:rPr></w:style>`;

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W_NS}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${FONT_BODY}" w:hAnsi="${FONT_BODY}" w:eastAsia="${FONT_BODY}" w:cs="${FONT_BODY}"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/></w:rPr></w:style>${headingStyle(1, 32)}${headingStyle(2, 28)}${headingStyle(3, 24)}${headingStyle(4, 22, true)}${headingStyle(5, 22, true)}${headingStyle(6, 22, true)}<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="360"/><w:spacing w:after="0"/></w:pPr><w:rPr><w:i/><w:color w:val="595959"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="CodeBlock"><w:name w:val="Code Block"/><w:basedOn w:val="Normal"/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F3F3F3"/><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="${FONT_CODE}" w:hAnsi="${FONT_CODE}"/><w:sz w:val="18"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720"/></w:pPr></w:style><w:style w:type="character" w:styleId="CodeChar"><w:name w:val="Code Char"/><w:rPr><w:rFonts w:ascii="${FONT_CODE}" w:hAnsi="${FONT_CODE}"/><w:shd w:val="clear" w:color="auto" w:fill="F3F3F3"/></w:rPr></w:style><w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="1F5FBF"/><w:u w:val="single"/></w:rPr></w:style></w:styles>`;

const lvl = (
  ilvl: number,
  fmt: "bullet" | "decimal",
  text: string,
  font: string,
) =>
  `<w:lvl w:ilvl="${ilvl}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 + ilvl * 720}" w:hanging="360"/></w:pPr>${fmt === "bullet" ? `<w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:hint="default"/></w:rPr>` : ""}</w:lvl>`;

const NUMBERING = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="${W_NS}"><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${lvl(0, "bullet", "\u2022", "Symbol")}${lvl(1, "bullet", "\u25E6", "Courier New")}${lvl(2, "bullet", "\u25AA", "Courier New")}${lvl(3, "bullet", "\u25CF", "Symbol")}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${lvl(0, "decimal", "%1.", FONT_BODY)}${lvl(1, "decimal", "%2.", FONT_BODY)}${lvl(2, "decimal", "%3.", FONT_BODY)}${lvl(3, "decimal", "%4.", FONT_BODY)}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`;

const DOC_NS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const OFFICE_DOC =
  "application/vnd.openxmlformats-officedocument.wordprocessingml";

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="${PKG_REL}"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${OFFICE_DOC}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${OFFICE_DOC}.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="${OFFICE_DOC}.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;

const PACKAGE_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${DOC_NS}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${DOC_NS}/extended-properties" Target="docProps/app.xml"/></Relationships>`;

const APP_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>Verk</Application></Properties>`;

const coreXml = (title: string) => {
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(title)}</dc:title><dc:creator>Verk</dc:creator><cp:lastModifiedBy>Verk</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
};

/**
 * A Word document for a page: Markdown → .docx (OOXML). `title` becomes the
 * document title paragraph unless the body already opens with a level-1
 * heading.
 */
export function markdownToDocx(
  markdown: string,
  meta: { title?: string } = {},
): Uint8Array {
  const blocks = parseBlocks(markdown);
  const opensWithHeading =
    blocks[0]?.kind === "heading" && blocks[0].level === 1;
  const title = meta.title && !opensWithHeading ? meta.title : undefined;
  const { document, rels } = documentXml(blocks, title);

  return zipSync({
    "[Content_Types].xml": strToU8(CONTENT_TYPES),
    "_rels/.rels": strToU8(PACKAGE_RELS),
    "docProps/app.xml": strToU8(APP_XML),
    "docProps/core.xml": strToU8(coreXml(meta.title ?? "Document")),
    "word/_rels/document.xml.rels": strToU8(rels),
    "word/document.xml": strToU8(document),
    "word/numbering.xml": strToU8(NUMBERING),
    "word/styles.xml": strToU8(STYLES),
  });
}

/** A file-system-safe file name for a page title. */
export function docxFileName(title: string): string {
  const base = title
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "")
    .replace(/\s+/g, " ")
    .slice(0, 80);

  return `${base || "page"}.docx`;
}

// ---------------------------------------------------------------------------
// Import: .docx → Markdown
// ---------------------------------------------------------------------------

type XNode = {
  name: string;
  attrs: Record<string, string>;
  children: XNode[];
  text: string;
};

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  tab: "\t",
  newline: "\n",
};
const decodeEntities = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity.startsWith("#")) {
      const code =
        entity[1]?.toLowerCase() === "x"
          ? parseInt(entity.slice(2), 16)
          : parseInt(entity.slice(1), 10);

      return Number.isFinite(code) ? String.fromCodePoint(code!) : whole;
    }

    return ENTITIES[entity.toLowerCase()] ?? whole;
  });

/** Local part of a qualified name (`w:val` → `val`; `val` stays `val`). */
const localName = (qualified: string) =>
  qualified.slice(qualified.indexOf(":") + 1);

/**
 * Minimal dependency-free XML reader for the OOXML parts: elements,
 * attributes, text and CDATA; comments and processing instructions are
 * skipped. Namespaces are handled by matching on local names, so a document
 * that uses a different prefix than `w:` still reads correctly.
 */
export function readXml(source: string): XNode | null {
  const root: XNode = { name: "", attrs: {}, children: [], text: "" };
  const stack: XNode[] = [root];
  const token =
    /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([^\s>]+)>|<([^\s/>]+)((?:\s+[^\s=/>]+(?:=(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>|([^<]+)/g;

  for (const match of source.matchAll(token)) {
    const [, cdata, closing, opening, attrText, selfClosing, text] = match;
    const top = stack[stack.length - 1]!;

    if (cdata !== undefined) {
      top.text += cdata;
      continue;
    }
    if (text !== undefined) {
      top.text += decodeEntities(text);
      continue;
    }
    if (closing !== undefined) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    if (opening === undefined) continue;

    const attrs: Record<string, string> = {};

    for (const attr of (attrText ?? "").matchAll(
      /([^\s=/>]+)(?:=(?:"([^"]*)"|'([^']*)'))?/g,
    )) {
      attrs[attr[1]!] = decodeEntities(attr[2] ?? attr[3] ?? "");
    }
    const node: XNode = {
      name: localName(opening),
      attrs,
      children: [],
      text: "",
    };

    top.children.push(node);
    if (!selfClosing) stack.push(node);
  }

  return root.children[0] ?? null;
}

const kids = (node: XNode | null | undefined, name: string): XNode[] =>
  node?.children.filter(
    (child) => child.name.toLowerCase() === name.toLowerCase(),
  ) ?? [];
const kid = (node: XNode | null | undefined, name: string): XNode | null =>
  kids(node, name)[0] ?? null;
/**
 * Attribute value by local name, whatever the document's namespace prefix.
 * Case-insensitive: document parts use lowercase names (`w:val`), while
 * package relationships use PascalCase (`Id`, `Target`).
 */
const attr = (
  node: XNode | null | undefined,
  name: string,
): string | undefined => {
  if (!node) return undefined;
  const wanted = name.toLowerCase();

  for (const [key, value] of Object.entries(node.attrs)) {
    if (localName(key).toLowerCase() === wanted) return value;
  }

  return undefined;
};

type StyleKind =
  | { kind: "heading"; level: number }
  | { kind: "title" }
  | { kind: "quote" }
  | { kind: "code" };

type Flags = { bold: boolean; italic: boolean; strike: boolean; code: boolean };
type ImportContext = {
  styles: Map<string, StyleKind>;
  numbering: Map<string, "bullet" | "decimal">;
  rels: Map<string, string>;
};

function classifyStyle(id: string, name: string): StyleKind | null {
  const heading =
    /heading[ -]?([1-6])/.exec(name) ?? /^heading([1-6])$/i.exec(id);

  if (heading) return { kind: "heading", level: Number(heading[1]) };
  if (name === "title" || /^title$/i.test(id)) return { kind: "title" };
  if (/quote/.test(name) || /^(intense)?quote$/i.test(id))
    return { kind: "quote" };
  if (
    /code|preformatted/.test(name) ||
    /^(codeblock|htmlpreformatted)$/i.test(id)
  ) {
    return { kind: "code" };
  }

  return null;
}

function styleKinds(xmlText: string): Map<string, StyleKind> {
  const map = new Map<string, StyleKind>();

  for (const style of kids(readXml(xmlText), "style")) {
    const id = attr(style, "styleId") ?? "";
    const kind = classifyStyle(
      id,
      attr(kid(style, "name"), "val")?.toLowerCase() ?? "",
    );

    if (id && kind) map.set(id, kind);
  }

  return map;
}

function numberingFormats(xmlText: string): Map<string, "bullet" | "decimal"> {
  const root = readXml(xmlText);
  const abstract = new Map<string, string>();
  const result = new Map<string, "bullet" | "decimal">();

  for (const node of kids(root, "abstractNum")) {
    const format = attr(kid(kid(node, "lvl"), "numFmt"), "val") ?? "bullet";

    abstract.set(attr(node, "abstractNumId") ?? "", format);
  }
  for (const node of kids(root, "num")) {
    const format =
      abstract.get(attr(kid(node, "abstractNumId"), "val") ?? "") ?? "bullet";

    result.set(
      attr(node, "numId") ?? "",
      format === "decimal" ? "decimal" : "bullet",
    );
  }

  return result;
}

function hyperlinkTargets(xmlText: string): Map<string, string> {
  const map = new Map<string, string>();

  for (const rel of kids(readXml(xmlText), "Relationship")) {
    map.set(attr(rel, "id") ?? "", attr(rel, "target") ?? "");
  }

  return map;
}

/** A toggled OOXML property: on when present, unless its value says `0`/`false`. */
const toggled = (rPr: XNode | null, name: string) => {
  const property = kid(rPr, name);

  if (!property) return false;
  const value = attr(property, "val");

  return value === undefined || (value !== "0" && value !== "false");
};

function collectRuns(
  node: XNode,
  ctx: ImportContext,
  flags: Flags,
  out: Run[],
) {
  for (const child of node.children) {
    if (child.name === "pPr") continue;

    if (child.name === "r") {
      const rPr = kid(child, "rPr");
      const font = attr(kid(rPr, "rFonts"), "ascii") ?? "";
      const next: Flags = {
        bold: flags.bold || toggled(rPr, "b"),
        italic: flags.italic || toggled(rPr, "i"),
        strike: flags.strike || toggled(rPr, "strike"),
        code:
          flags.code ||
          attr(kid(rPr, "rStyle"), "val") === "CodeChar" ||
          /consolas|courier/i.test(font),
      };

      for (const part of child.children) {
        if (part.name === "t") out.push({ text: part.text, ...next });
        else if (part.name === "br" || part.name === "cr")
          out.push({ text: "\n", ...next });
        else if (part.name === "tab") out.push({ text: " ", ...next });
      }
    } else if (child.name === "hyperlink") {
      const inner: Run[] = [];

      collectRuns(child, ctx, flags, inner);
      out.push({
        text: inner.map((run) => run.text).join(""),
        href: ctx.rels.get(attr(child, "id") ?? ""),
        bold: flags.bold,
        italic: flags.italic,
        strike: flags.strike,
      });
    } else {
      // smartTag, ins, sdt/sdtContent, fldSimple… — unwrap and keep going.
      collectRuns(child, ctx, flags, out);
    }
  }
}

/** Raw text of a paragraph, for code blocks where Markdown escaping is wrong. */
function plainText(node: XNode): string {
  const parts: string[] = [];
  const walk = (current: XNode) => {
    for (const child of current.children) {
      if (child.name === "t") parts.push(child.text);
      else if (child.name === "br" || child.name === "cr") parts.push("\n");
      else if (child.name === "tab") parts.push(" ");
      else walk(child);
    }
  };

  walk(node);

  return parts.join("");
}

const escapeText = (text: string) => text.replace(/([\\`*_[\]])/g, "\\$1");
const sameFlags = (a: Run, b: Run) =>
  a.bold === b.bold &&
  a.italic === b.italic &&
  a.strike === b.strike &&
  a.code === b.code;

/** Runs → inline Markdown, merging neighbours so emphasis wraps a phrase once. */
function runsToMarkdown(runs: Run[]): string {
  const merged: Run[] = [];

  for (const run of runs) {
    const last = merged[merged.length - 1];

    if (last && !last.href && !run.href && sameFlags(last, run))
      last.text += run.text;
    else merged.push({ ...run });
  }

  return merged
    .map((run) => {
      const lead = run.text.match(/^\s*/)?.[0] ?? "";
      const trail = run.text.match(/\s*$/)?.[0] ?? "";
      const core = run.text.slice(lead.length, run.text.length - trail.length);

      if (!core) return run.text;
      if (run.code) return `${lead}\`${core}\`${trail}`;

      let out = escapeText(core);

      if (run.bold) out = `**${out}**`;
      if (run.italic) out = `*${out}*`;
      if (run.strike) out = `~~${out}~~`;
      if (run.href) {
        const href = run.href
          .replace(/\s+/g, "%20")
          .replace(/\(/g, "%28")
          .replace(/\)/g, "%29");

        return `${lead}[${escapeText(core).replace(/([[\]])/g, "\\$1")}](${href})${trail}`;
      }

      return `${lead}${out}${trail}`;
    })
    .join("");
}

/** A line that would be re-read as a block marker keeps its literal meaning. */
const escapeLineStart = (text: string) =>
  text
    .replace(/^([#>*+-])(\s)/, "\\$1$2")
    .replace(/^(\d+)([.)])(\s)/, "$1\\$2$3")
    .replace(/^([-*_])(\1{2,})$/, "\\$1$2");

/**
 * Word writes headings with explicit bold runs; the Markdown marker already
 * carries that meaning, so the emphasis would only be noise (`## **Heading**`).
 * Code, links and strikethrough still come through.
 */
const structural = (runs: Run[]) =>
  runsToMarkdown(runs.map((run) => ({ ...run, bold: false, italic: false })));

const BASE_FLAGS: Flags = {
  bold: false,
  italic: false,
  strike: false,
  code: false,
};

function tableToMarkdown(tbl: XNode, ctx: ImportContext): string {
  const rows = kids(tbl, "tr").map((row, rowIndex) =>
    kids(row, "tc").map((cell) =>
      kids(cell, "p")
        .map((p) => {
          const runs: Run[] = [];

          collectRuns(p, ctx, BASE_FLAGS, runs);

          // The header row's bold belongs to the table, not to the text.
          return runsToMarkdown(
            rowIndex === 0
              ? runs.map((run) => ({ ...run, bold: false }))
              : runs,
          ).trim();
        })
        .filter(Boolean)
        .join("<br>")
        .replace(/(?<!\\)\|/g, "\\|"),
    ),
  );

  if (rows.length === 0) return "";
  const width = Math.max(...rows.map((row) => row.length));
  const pad = (row: string[]) => [
    ...row,
    ...Array(width - row.length).fill(""),
  ];
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const header = pad(rows[0]!);

  return [
    line(header),
    `| ${header.map(() => "---").join(" | ")} |`,
    ...rows.slice(1).map((row) => line(pad(row))),
  ].join("\n");
}

const LIST_LINE = /^(\s*)(- |1\. )/;
const QUOTE_LINE = /^> /;

/**
 * Markdown for a Word document. Headings, emphasis, lists (with task boxes),
 * quotes, code, tables and links come through; images are kept as their alt
 * captions with a link. Anything Word can express that Markdown cannot
 * (fonts, colours, columns) is dropped rather than approximated.
 */
export function docxToMarkdown(bytes: Uint8Array): string {
  let files: Record<string, Uint8Array>;

  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error(
      "That file could not be opened as a Word document (.docx).",
    );
  }
  const part = (name: string) => {
    const file = files[name];

    return file ? new TextDecoder().decode(file) : "";
  };
  const document = readXml(part("word/document.xml"));

  if (!document) {
    throw new Error(
      "Not a Word document: word/document.xml is missing. Legacy .doc files are not supported — save as .docx first.",
    );
  }

  const ctx: ImportContext = {
    styles: styleKinds(part("word/styles.xml")),
    numbering: numberingFormats(part("word/numbering.xml")),
    rels: hyperlinkTargets(part("word/_rels/document.xml.rels")),
  };
  const out: string[] = [];
  let codeLines: string[] = [];

  const flushCode = () => {
    if (codeLines.length === 0) return;
    out.push(`\`\`\`\n${codeLines.join("\n")}\n\`\`\``);
    codeLines = [];
  };

  for (const block of kid(document, "body")?.children ?? []) {
    if (block.name === "tbl") {
      flushCode();
      out.push(tableToMarkdown(block, ctx));
      continue;
    }
    if (block.name !== "p") continue;

    const pPr = kid(block, "pPr");
    const styleId = attr(kid(pPr, "pStyle"), "val");
    const style = styleId ? ctx.styles.get(styleId) : undefined;

    if (style?.kind === "code") {
      codeLines.push(plainText(block));
      continue;
    }
    flushCode();

    const runs: Run[] = [];

    collectRuns(block, ctx, BASE_FLAGS, runs);
    const text = runsToMarkdown(runs).trim();

    if (!text) continue;

    const numPr = kid(pPr, "numPr");

    if (numPr) {
      const level = Math.min(3, Number(attr(kid(numPr, "ilvl"), "val") ?? 0));
      const format =
        ctx.numbering.get(attr(kid(numPr, "numId"), "val") ?? "") ?? "bullet";
      // A task box is a text glyph in Word; give it back its Markdown syntax.
      const task = text.replace(/^[☐◽]\s/, "[ ] ").replace(/^[☑✔✓]\s/, "[x] ");

      out.push(
        `${"  ".repeat(level)}${format === "decimal" ? "1. " : "- "}${task}`,
      );
      continue;
    }
    if (style?.kind === "title") {
      out.push(`# ${structural(runs).trim()}`);
      continue;
    }
    if (style?.kind === "heading") {
      out.push(`${"#".repeat(style.level)} ${structural(runs).trim()}`);
      continue;
    }
    if (style?.kind === "quote") {
      // Word writes quotes in italic; the `>` marker carries that meaning.
      const quoted = runsToMarkdown(
        runs.map((run) => ({ ...run, italic: false })),
      ).trim();

      out.push(
        quoted
          .split("\n")
          .map((line) => `> ${line}`.trimEnd())
          .join("\n"),
      );
      continue;
    }
    out.push(escapeLineStart(text));
  }
  flushCode();

  // Tight lists and quotes: neighbours of the same kind share one block.
  const merged: string[] = [];

  for (const line of out) {
    const previous = merged[merged.length - 1];
    const previousTail = previous?.split("\n").pop() ?? "";

    if (previous && LIST_LINE.test(line) && LIST_LINE.test(previousTail)) {
      merged[merged.length - 1] = `${previous}\n${line}`;
    } else if (
      previous &&
      QUOTE_LINE.test(line) &&
      QUOTE_LINE.test(previousTail)
    ) {
      merged[merged.length - 1] = `${previous}\n${line}`;
    } else {
      merged.push(line);
    }
  }

  return normalizeMarkdown(merged.join("\n\n"));
}
