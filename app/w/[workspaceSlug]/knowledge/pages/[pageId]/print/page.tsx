import type { Metadata } from "next";

import { notFound, redirect } from "next/navigation";

import { KnowledgePageBody } from "@/components/knowledge-page-body";
import { PrintControls } from "@/components/knowledge-print";
import { auth } from "@/lib/auth";
import { knowledgeWorkspaceEnabled } from "@/lib/feature-flags";
import { headingAnchor } from "@/lib/knowledge/markdown";
import { getKnowledgePage } from "@/lib/services/knowledge-pages";
import { serverTranslator } from "@/lib/server-locale";

export const metadata: Metadata = { title: "Print" };

/**
 * Print colors are CSS system colors on purpose: light on paper whatever the
 * reader's screen theme, and never a hard-coded palette value.
 */
const PRINT_STYLES = `
  @media print {
    @page { margin: 18mm 16mm; }
    html, body { background: Canvas !important; }
    .verk-print-bar { display: none !important; }
    .verk-print article { max-width: none !important; padding: 0 !important; border: 0 !important; }
    .verk-print, .verk-print * { color: CanvasText !important; background: Canvas !important; border-color: GrayText !important; box-shadow: none !important; }
    .verk-print h1, .verk-print h2, .verk-print h3 { break-after: avoid; }
    .verk-print pre, .verk-print table, .verk-print blockquote, .verk-print img, .verk-print tr, .verk-print li { break-inside: avoid; }
    .verk-print a[href^="http"]::after { content: " (" attr(href) ")"; color: GrayText !important; font-size: 0.85em; word-break: break-all; }
    .verk-print .toc { break-after: page; }
  }
`;

/**
 * A page as a document: title block, table of contents, and the body in print
 * typography. "Save as PDF" is a destination in the browser's print dialog,
 * which this view opens once the body is rendered — the approach Notion and
 * GitHub take, with no server-side PDF renderer to maintain.
 */
export default async function KnowledgePrintView({
  params,
}: {
  params: Promise<{ workspaceSlug: string; pageId: string }>;
}) {
  if (!knowledgeWorkspaceEnabled()) notFound();
  const { workspaceSlug, pageId } = await params;
  const session = await auth();

  if (!session?.user?.id) redirect("/login");

  let detail;

  try {
    detail = await getKnowledgePage(pageId, {
      type: "user",
      userId: session.user.id,
    });
  } catch {
    notFound();
  }

  const { page } = detail;

  if (!page.workspace || page.workspace.slug !== workspaceSlug) notFound();

  const t = await serverTranslator();
  // The same anchors the renderer ids the headings with, so the contents
  // links and their targets can never disagree.
  const anchors = detail.headings.map((heading, index) =>
    headingAnchor(heading.text, index),
  );
  const exported = new Date().toLocaleDateString("en", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  return (
    <div className="verk-print bg-background min-h-screen">
      <style>{PRINT_STYLES}</style>
      <PrintControls
        close={t("knowledge.close")}
        print={t("knowledge.print")}
      />
      <article className="mx-auto max-w-[760px] px-6 py-10">
        <header className="border-b border-separator pb-4">
          <p className="text-[12px] uppercase tracking-wider text-muted">
            {page.workspace.name} · {page.space?.name ?? "Knowledge"} ·{" "}
            {t("knowledge.revision")} {page.revision} · {exported}
          </p>
          <h1 className="mt-2 text-[28px] font-semibold tracking-tight text-foreground">
            {page.title}
          </h1>
        </header>
        {detail.headings.length > 0 ? (
          <nav
            aria-label="Contents"
            className="toc mt-6 rounded-lg border border-separator bg-surface p-4"
          >
            <h2 className="text-[12px] font-semibold uppercase tracking-wider text-muted">
              {t("knowledge.outline")}
            </h2>
            <ol className="mt-2 space-y-1 text-[13px]">
              {detail.headings.map((heading, index) => (
                <li
                  key={index}
                  style={{ paddingLeft: `${(heading.level - 1) * 14}px` }}
                >
                  <a
                    className="text-accent hover:underline"
                    href={`#${anchors[index]}`}
                  >
                    {heading.text}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
        ) : null}
        <div className="mt-6 text-[14px] leading-7 text-foreground">
          <KnowledgePageBody
            embedsAsLinks
            printOnReady
            anchors={anchors}
            label={page.title}
            markdown={page.body}
          />
        </div>
      </article>
    </div>
  );
}
