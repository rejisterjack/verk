"use client";

import { MoonIcon, SunIcon } from "@heroicons/react/24/solid";
import { Button } from "@heroui/react";
import clsx from "clsx";
import { useTheme } from "next-themes";
import { FC, useEffect, useState } from "react";

export interface ThemeSwitchProps {
  className?: string;
}

export const ThemeSwitch: FC<ThemeSwitchProps> = ({ className }) => {
  const [isMounted, setIsMounted] = useState(false);
  const { setTheme, resolvedTheme } = useTheme();
  const isLight = resolvedTheme === "light";

  useEffect(() => {
    setIsMounted(true);
  }, []);

  if (!isMounted) return <div aria-hidden className="size-8" />;

  return (
    <Button
      isIconOnly
      aria-label={`Switch to ${isLight ? "dark" : "light"} mode`}
      className={clsx(
        "size-8 min-w-0 rounded-md text-muted hover:bg-default hover:text-foreground",
        className,
      )}
      size="sm"
      variant="ghost"
      onPress={() => setTheme(isLight ? "dark" : "light")}
    >
      {isLight ? (
        <SunIcon className="h-4 w-4" />
      ) : (
        <MoonIcon className="h-4 w-4" />
      )}
    </Button>
  );
};
