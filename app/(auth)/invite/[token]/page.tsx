import type { Metadata } from "next";

import { redirect } from "next/navigation";

import { SubmitButton as Button } from "@/components/submit-button";
import { VerkIcon } from "@/components/verk-logo";
import { auth } from "@/lib/auth";
import { acceptInviteAction } from "@/lib/actions/teams";

export const metadata: Metadata = { title: "Team invite" };

export default async function InvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const session = await auth();

  if (!session?.user) {
    redirect(`/login?callbackUrl=${encodeURIComponent(`/invite/${token}`)}`);
  }

  return (
    <div className="mx-auto w-full max-w-[420px] rounded-xl border border-separator bg-overlay p-6 shadow-xl sm:p-8">
      <VerkIcon glow={false} size={44} />
      <div className="mt-5">
        <h1 className="font-display text-3xl font-semibold tracking-tight text-foreground">
          Team invite
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Signed in as{" "}
          <span className="font-medium text-foreground">
            {session.user.email}
          </span>
          . Accept this invitation to join the team.
        </p>
      </div>
      <form
        action={async () => {
          "use server";
          await acceptInviteAction(token);
        }}
        className="mt-6"
      >
        <Button className="h-11 w-full" type="submit">
          Accept invite
        </Button>
      </form>
    </div>
  );
}
