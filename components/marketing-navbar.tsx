"use client";

import { Bars3Icon, XMarkIcon } from "@heroicons/react/24/outline";
import { Button } from "@heroui/react";
import NextLink from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";

import { ThemeSwitch } from "@/components/theme-switch";
import { VerkLogo } from "@/components/verk-logo";
import { siteConfig } from "@/config/site";

export function MarketingNavbar({
  privateHost = false,
  signedIn = false,
}: {
  privateHost?: boolean;
  signedIn?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const ctaHref = privateHost ? siteConfig.links.deploy : "/register";
  const ctaLabel = privateHost ? "Deploy your own" : "Start free";
  const openCta = () => {
    if (ctaHref.startsWith("http")) {
      window.location.assign(ctaHref);

      return;
    }

    router.push(ctaHref);
  };

  return (
    <nav className="sticky top-0 z-50 w-full border-b border-separator/60 bg-background/75 backdrop-blur-xl">
      <header className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-6">
        <div className="flex items-center gap-8">
          <NextLink
            className="group flex items-center transition-opacity hover:opacity-85"
            href="/"
          >
            <VerkLogo size={28} />
          </NextLink>
          <ul className="hidden md:flex gap-6">
            {siteConfig.navItems.map((item) => {
              const active =
                pathname === item.href || pathname.startsWith(`${item.href}/`);

              return (
                <li key={item.href}>
                  <NextLink
                    aria-current={active ? "page" : undefined}
                    className={`inline-flex min-h-7 items-center rounded-md px-1.5 text-sm transition-colors ${active ? "font-medium text-foreground" : "text-muted hover:text-foreground"}`}
                    href={item.href}
                  >
                    {item.label}
                  </NextLink>
                </li>
              );
            })}
            <li>
              <a
                className="inline-flex min-h-7 items-center rounded-md px-1.5 text-sm text-muted hover:text-foreground transition-colors"
                href={siteConfig.links.github}
                rel="noopener noreferrer"
                target="_blank"
              >
                GitHub
              </a>
            </li>
          </ul>
        </div>
        <div className="hidden sm:flex items-center gap-2">
          <ThemeSwitch />
          {signedIn ? (
            <Button size="sm" onPress={() => router.push("/t")}>
              Your teams
            </Button>
          ) : (
            <>
              <Button
                size="sm"
                variant="tertiary"
                onPress={() => router.push("/login")}
              >
                Log in
              </Button>
              <Button size="sm" onPress={openCta}>
                {ctaLabel}
              </Button>
            </>
          )}
        </div>
        <div className="flex sm:hidden items-center gap-2">
          <ThemeSwitch />
          <Button
            isIconOnly
            aria-label="Toggle menu"
            className="size-9 min-w-0 rounded-md"
            variant="ghost"
            onPress={() => setOpen((v) => !v)}
          >
            {open ? (
              <XMarkIcon className="h-5 w-5" />
            ) : (
              <Bars3Icon className="h-5 w-5" />
            )}
          </Button>
        </div>
      </header>
      {open && (
        <div className="border-t border-separator bg-background/95 px-6 py-4 sm:hidden flex flex-col gap-3">
          {siteConfig.navMenuItems.map((item) => (
            <NextLink
              key={item.href}
              className="inline-flex min-h-9 items-center py-1 text-sm text-muted transition-colors hover:text-foreground"
              href={item.href}
              onClick={() => setOpen(false)}
            >
              {item.label}
            </NextLink>
          ))}
          <a
            className="inline-flex min-h-9 items-center py-1 text-sm text-muted transition-colors hover:text-foreground"
            href={siteConfig.links.github}
            rel="noopener noreferrer"
            target="_blank"
            onClick={() => setOpen(false)}
          >
            GitHub
          </a>
          <div className="flex flex-col gap-2 border-t border-separator pt-3">
            {signedIn ? (
              <Button
                className="w-full"
                size="sm"
                onPress={() => {
                  setOpen(false);
                  router.push("/t");
                }}
              >
                Your teams
              </Button>
            ) : (
              <>
                <Button
                  className="w-full"
                  size="sm"
                  variant="tertiary"
                  onPress={() => {
                    setOpen(false);
                    router.push("/login");
                  }}
                >
                  Log in
                </Button>
                <Button
                  className="w-full"
                  size="sm"
                  onPress={() => {
                    setOpen(false);
                    openCta();
                  }}
                >
                  {ctaLabel}
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </nav>
  );
}
