import { Fragment, type ReactNode } from "react";

function safeUrl(raw: string): string | null {
  try {
    const trimmed = raw.trim();
    if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      parsed.protocol === "mailto:"
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/** Safe inline Markdown parser — produces React nodes directly (zero dangerouslySetInnerHTML). */
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern =
    /(`[^`]+`|\*\*[^*]+\*\*|~~[^~]+~~|\*[^*\n]+\*|\[([^\]]+)\]\(([^)\s]+)\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let i = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-${i++}`;
    if (token.startsWith("`")) {
      nodes.push(
        <code
          key={key}
          className="rounded-md border border-separator bg-surface px-1 py-0.5 font-mono text-[12px] text-foreground"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("**")) {
      nodes.push(
        <strong key={key} className="font-semibold text-foreground">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("~~")) {
      nodes.push(
        <del key={key} className="text-muted line-through">
          {token.slice(2, -2)}
        </del>,
      );
    } else if (token.startsWith("*")) {
      nodes.push(
        <em key={key} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    } else if (token.startsWith("[")) {
      const label = match[2] ?? "";
      const href = safeUrl(match[3] ?? "");
      if (href) {
        nodes.push(
          <a
            key={key}
            className="font-medium text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
            href={href}
            rel="noreferrer noopener"
            target="_blank"
          >
            {label}
          </a>,
        );
      } else {
        nodes.push(label);
      }
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

/** Lightweight, XSS-safe Markdown renderer tailored for Verk's design system. */
export function MarkdownView({
  content,
  className = "",
  emptyLabel = "No content yet.",
}: {
  content: string;
  className?: string;
  emptyLabel?: string;
}) {
  const trimmed = content.trim();
  if (!trimmed) {
    return <p className="text-xs italic text-muted">{emptyLabel}</p>;
  }

  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trim().startsWith("```")) {
      const lang = line.trim().slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing fence
      blocks.push(
        <div
          key={`code-${i}`}
          className="my-3 overflow-hidden rounded-lg border border-separator bg-surface"
        >
          {lang && (
            <div className="border-b border-separator px-3 py-1 font-mono text-[11px] uppercase tracking-wide text-muted">
              {lang}
            </div>
          )}
          <pre className="verk-scroll-thin overflow-x-auto p-3 font-mono text-[12px] leading-relaxed text-foreground">
            <code>{codeLines.join("\n")}</code>
          </pre>
        </div>,
      );
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      blocks.push(<hr key={`hr-${i}`} className="my-4 border-separator" />);
      i++;
      continue;
    }

    // Heading
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const text = heading[2];
      const headingClasses: Record<number, string> = {
        1: "mt-4 mb-2 text-lg font-semibold tracking-tight text-foreground",
        2: "mt-4 mb-1.5 text-[15px] font-semibold tracking-tight text-foreground",
        3: "mt-3 mb-1 text-sm font-semibold text-foreground",
        4: "mt-2 mb-1 text-xs font-semibold uppercase tracking-wider text-muted",
      };
      const Tag = (`h${level}` as "h1" | "h2" | "h3" | "h4");
      blocks.push(
        <Tag key={`h-${i}`} className={headingClasses[level]}>
          {renderInline(text, `h-${i}`)}
        </Tag>,
      );
      i++;
      continue;
    }

    // Blockquote
    if (line.trim().startsWith("> ")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith("> ")) {
        quoteLines.push(lines[i].trim().slice(2));
        i++;
      }
      blocks.push(
        <blockquote
          key={`q-${i}`}
          className="my-2.5 border-l-2 border-accent/60 bg-surface/60 px-3 py-1.5 text-[13px] italic text-muted"
        >
          {quoteLines.map((ql, idx) => (
            <Fragment key={idx}>
              {idx > 0 && <br />}
              {renderInline(ql, `q-${i}-${idx}`)}
            </Fragment>
          ))}
        </blockquote>,
      );
      continue;
    }

    // Unordered or task list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: Array<{ checked: boolean | null; text: string }> = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const body = lines[i].replace(/^\s*[-*]\s+/, "");
        const task = /^\[([ xX])\]\s+(.*)$/.exec(body);
        if (task) {
          items.push({ checked: task[1].toLowerCase() === "x", text: task[2] });
        } else {
          items.push({ checked: null, text: body });
        }
        i++;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-2 space-y-1 pl-1">
          {items.map((item, idx) => (
            <li
              key={idx}
              className="flex items-start gap-2 text-[13px] leading-relaxed text-foreground"
            >
              {item.checked !== null ? (
                <span
                  aria-hidden="true"
                  className={`mt-0.5 inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm border text-[11px] ${
                    item.checked
                      ? "border-accent bg-accent text-accent-foreground"
                      : "border-separator bg-field-background"
                  }`}
                >
                  {item.checked ? "✓" : ""}
                </span>
              ) : (
                <span
                  aria-hidden="true"
                  className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-muted/60"
                />
              )}
              <span className={item.checked ? "text-muted line-through" : ""}>
                {renderInline(item.text, `ul-${i}-${idx}`)}
              </span>
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i++;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="my-2 list-decimal space-y-1 pl-5 text-[13px] leading-relaxed">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item, `ol-${i}-${idx}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Empty line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Paragraph (preserve single newlines cleanly)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trim().startsWith("```") &&
      !/^(#{1,4})\s+/.test(lines[i]) &&
      !lines[i].trim().startsWith("> ") &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !/^(-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={`p-${i}`} className="my-2 text-[13px] leading-relaxed text-foreground">
        {paraLines.map((pl, idx) => (
          <Fragment key={idx}>
            {idx > 0 && <br />}
            {renderInline(pl, `p-${i}-${idx}`)}
          </Fragment>
        ))}
      </p>,
    );
  }

  return <div className={`min-w-0 break-words ${className}`}>{blocks}</div>;
}
