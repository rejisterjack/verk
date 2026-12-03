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

  if (!isMounted) return <div aria-hidden className="w-6 h-6" />;

  return (
    <Button
      isIconOnly
      aria-label={`Switch to ${isLight ? "dark" : "light"} mode`}
      className={clsx("size-6 min-w-0 rounded-lg text-muted", className)}
      size="sm"
      variant="ghost"
      onPress={() => setTheme(isLight ? "dark" : "light")}
    >
      {isLight ? (
        <SunIcon className="h-5 w-5" />
      ) : (
        <MoonIcon className="h-5 w-5" />
      )}
    </Button>
  );
};
