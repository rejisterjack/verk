import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { MarkdownView } from "../lib/markdown";
import { IconDocs } from "../components/Icons";
import { Badge } from "../components/UI";

type SharedDocument = {
  documentId: string;
  title: string;
  body: string;
  scope: "VIEW" | "COMMENT";
};

async function loadShare(token: string): Promise<SharedDocument> {
  const response = await fetch(`/api/share/${encodeURIComponent(token)}`, {
    credentials: "omit",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error("This shared document is unavailable.");
  return response.json() as Promise<SharedDocument>;
}

export function PublicSharePage() {
  const token = useParams().token ?? "";
  const share = useQuery({
    queryKey: ["public-share", token],
    queryFn: () => loadShare(token),
    enabled: token.length > 0,
    retry: false,
  });

  return (
    <main className="verk-scroll-thin h-full min-h-0 flex-1 overflow-y-auto px-5 py-10 text-foreground sm:px-8 sm:py-16">
      <div className="mx-auto max-w-3xl">
        <header className="mb-10 flex items-center justify-between border-b border-separator pb-4">
          <div className="flex items-center gap-2.5">
            <img alt="Verk" className="h-6 w-6 rounded-md shadow-card" src="/icon.svg" />
            <div className="text-[16px] font-semibold tracking-tight">Verk</div>
          </div>
          <Badge mono tone="neutral">
            Shared document
          </Badge>
        </header>

        {share.isPending ? (
          <div
            aria-live="polite"
            className="space-y-3 rounded-xl border border-separator bg-overlay p-8 shadow-card"
          >
            <div className="verk-skeleton h-4 w-32 rounded-md" />
            <div className="verk-skeleton h-8 w-2/3 rounded-md" />
            <div className="verk-skeleton h-4 w-full rounded-md" />
            <div className="verk-skeleton h-4 w-5/6 rounded-md" />
            <p className="sr-only">Loading shared document…</p>
          </div>
        ) : share.isError ? (
          <section className="animate-verk-rise rounded-xl border border-separator bg-overlay p-10 text-center shadow-card">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-separator bg-surface text-muted">
              <IconDocs size={20} />
            </div>
            <h1 className="mt-4 text-[20px] font-semibold tracking-tight text-foreground">
              Document unavailable
            </h1>
            <p className="mt-2 text-[13px] text-muted">
              The link may be invalid, expired, or revoked.
            </p>
          </section>
        ) : (
          <article aria-labelledby="shared-document-title" className="animate-verk-rise">
            <div className="mb-3 flex items-center gap-2">
              <Badge dot mono tone="accent">
                {share.data.scope === "VIEW" ? "View only" : "Comments allowed"}
              </Badge>
            </div>
            <h1
              className="text-[28px] font-semibold leading-tight tracking-tight text-foreground sm:text-[32px]"
              id="shared-document-title"
            >
              {share.data.title}
            </h1>
            <div className="mt-8 border-t border-separator pt-7">
              <MarkdownView className="text-[15px] leading-7" content={share.data.body} />
            </div>
          </article>
        )}

        <footer className="mt-12 border-t border-separator pt-4 text-[12px] text-muted">
          Shared with Verk
        </footer>
      </div>
    </main>
  );
}