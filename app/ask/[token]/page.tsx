import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";

import {
  Button,
  Input,
  Label,
  TextArea,
  TextField,
} from "@/components/ui/form-controls";
import { VerkIcon } from "@/components/verk-logo";
import { validateAsk, LIMITS } from "@/lib/asks";
import { rateLimitShared } from "@/lib/rate-limit";
import { findTeamByAskToken, submitAsk } from "@/lib/services/asks";

export const metadata = {
  title: "Ask the team",
  robots: { index: false, follow: false },
};

/**
 * A public page for sending a request to a team. No account needed. A wrong or switched-off
 * token is a plain 404, so the page does not reveal whether a team exists.
 */
export default async function AskPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ sent?: string; error?: string }>;
}) {
  const { token } = await params;
  const query = await searchParams;
  const found = await findTeamByAskToken(token);

  if (!found) notFound();
  const { team, heading } = found;

  async function send(formData: FormData) {
    "use server";
    const h = await headers();
    const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    // Per visitor and per team, so one noisy link can't flood a team's triage queue.
    const perIp = await rateLimitShared(`ask:ip:${ip}`, 5, 10 * 60_000);
    const perTeam = await rateLimitShared(
      `ask:team:${team.id}`,
      60,
      60 * 60_000,
    );

    if (!perIp.ok || !perTeam.ok) {
      redirect(
        `/ask/${token}?error=${encodeURIComponent("Too many requests. Please try again later.")}`,
      );
    }
    const result = validateAsk(Object.fromEntries(formData));

    if (!result.ok) {
      // A bot gets the same "sent" page as a person, and nothing is stored.
      if (result.reason === "spam") redirect(`/ask/${token}?sent=1`);
      redirect(`/ask/${token}?error=${encodeURIComponent(result.message)}`);
    }
    await submitAsk(team.id, result.value);
    redirect(`/ask/${token}?sent=1`);
  }

  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-6 py-12 verk-grain">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 verk-grid [mask-image:radial-gradient(ellipse_75%_65%_at_50%_40%,black,transparent)]"
      />
      <div className="relative z-10 w-full max-w-lg rounded-xl border border-separator bg-overlay p-6 shadow-xl sm:p-8">
        <VerkIcon glow={false} size={40} />
        <h1 className="mt-5 font-display text-2xl font-semibold tracking-tight text-foreground">
          {heading || `Ask ${team.name}`}
        </h1>
        <p className="mt-1.5 text-sm leading-relaxed text-muted">
          Send a request or report a problem. The team will see it in their
          queue.
        </p>
        {query.sent ? (
          <p className="mt-6 rounded-lg border border-success/30 bg-success-soft p-4 text-sm text-success-soft-foreground">
            Thank you. Your request was sent.
          </p>
        ) : (
          <form action={send} className="mt-6 space-y-4 text-sm">
            {query.error ? (
              <p className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger-soft-foreground">
                {query.error}
              </p>
            ) : null}
            <TextField isRequired name="title">
              <Label>Title</Label>
              <Input maxLength={LIMITS.title} minLength={4} />
            </TextField>
            <TextField name="details">
              <Label>Details</Label>
              <TextArea maxLength={LIMITS.details} rows={6} />
            </TextField>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField name="name">
                <Label>Your name (optional)</Label>
                <Input maxLength={LIMITS.name} />
              </TextField>
              <TextField name="email">
                <Label>Your email (optional)</Label>
                <Input maxLength={LIMITS.email} type="email" />
              </TextField>
            </div>
            {/* Honeypot: hidden from people and from assistive tech; only bots fill it. */}
            <div
              aria-hidden
              className="absolute -left-[9999px] h-0 w-0 overflow-hidden"
            >
              <label>
                Website
                <input autoComplete="off" name="website" tabIndex={-1} />
              </label>
            </div>
            <Button className="h-10 w-full" type="submit">
              Send request
            </Button>
          </form>
        )}
      </div>
    </main>
  );
}
