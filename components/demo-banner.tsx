import Link from "next/link";

import { isDemoMode } from "@/lib/utils";

export function DemoBanner() {
  if (!isDemoMode()) return null;

  return (
    <div className="shrink-0 border-b border-warning/30 bg-warning-soft px-4 py-2 text-center text-sm text-warning-soft-foreground">
      Public demo — shared playground with fake data. Don&apos;t put secrets
      here.{" "}
      <Link className="underline underline-offset-2" href="/login">
        demo@verk.dev / demo1234
      </Link>
      . Data resets daily. Self-host for private use.
    </div>
  );
}
