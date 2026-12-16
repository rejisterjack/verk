import { MarketingNavbar } from "@/components/marketing-navbar";
import { isPrivateHost } from "@/lib/auth-allowlist";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden verk-grain">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 verk-grid [mask-image:radial-gradient(ellipse_75%_65%_at_50%_40%,black,transparent)]"
      />
      <MarketingNavbar privateHost={isPrivateHost()} />
      <main className="relative z-10 flex flex-1 items-center justify-center px-6 py-16">
        {children}
      </main>
    </div>
  );
}
