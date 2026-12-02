import clsx from "clsx";
import NextLink from "next/link";

export function SettingsTabs({
  tabs,
}: {
  tabs: { label: string; href: string; active: boolean }[];
}) {
  return (
    <div
      aria-label="Section tabs"
      className="mb-6 inline-flex items-center gap-1 rounded-lg border border-separator bg-surface p-1"
      role="tablist"
    >
      {tabs.map((tab) => (
        <NextLink
          key={tab.href}
          aria-selected={tab.active}
          className={clsx(
            "rounded-md px-3 py-1 text-[12px] font-medium transition-colors",
            tab.active
              ? "bg-background text-foreground shadow-sm"
              : "text-muted hover:text-foreground",
          )}
          href={tab.href}
          role="tab"
        >
          {tab.label}
        </NextLink>
      ))}
    </div>
  );
}
