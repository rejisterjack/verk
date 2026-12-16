import type { Metadata } from "next";

import { redirect } from "next/navigation";

import { MarketingNavbar } from "@/components/marketing-navbar";
import { OnboardingForm } from "@/components/onboarding-form";
import { VerkIcon } from "@/components/verk-logo";
import { createTeamAction } from "@/lib/actions/teams";
import { auth } from "@/lib/auth";
import { isPrivateHost } from "@/lib/auth-allowlist";
import { listUserTeams } from "@/lib/rbac";

export const metadata: Metadata = { title: "Create team" };

export default async function OnboardingPage() {
  const session = await auth();

  if (!session?.user?.id) redirect("/login");

  const memberships = await listUserTeams(session.user.id);

  if (memberships.length > 0) {
    redirect(`/t/${memberships[0].team.slug}/issues`);
  }

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden verk-grain">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 verk-grid [mask-image:radial-gradient(ellipse_75%_65%_at_50%_40%,black,transparent)]"
      />
      <MarketingNavbar signedIn privateHost={isPrivateHost()} />
      <main className="relative z-10 flex flex-1 items-center justify-center px-6 py-16">
        <div className="mx-auto w-full max-w-[420px]">
          <div className="rounded-xl border border-separator bg-overlay p-6 shadow-xl sm:p-8">
            <VerkIcon glow={false} size={44} />
            <div className="mt-5">
              <h1 className="font-display text-3xl font-semibold tracking-tight text-foreground">
                Create your team
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-muted">
                Teams are the workspace for issues, cycles, and members.
              </p>
            </div>
            <div className="mt-6">
              <OnboardingForm action={createTeamAction} />
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
