"use client";

import { ArrowDownTrayIcon } from "@heroicons/react/24/outline";
import { Button } from "@heroui/react";
import { useEffect, useState } from "react";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
};

export function InstallPrompt() {
  const [event, setEvent] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    function onPrompt(e: Event) {
      e.preventDefault();
      setEvent(e as BeforeInstallPromptEvent);
    }

    window.addEventListener("beforeinstallprompt", onPrompt);

    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  if (!event) return null;

  return (
    <Button
      className="h-7 w-full justify-start gap-2 rounded-md px-2 text-left text-[12px] font-medium text-muted hover:text-foreground"
      size="sm"
      variant="secondary"
      onPress={() => {
        void event.prompt();
        setEvent(null);
      }}
    >
      <ArrowDownTrayIcon className="size-3.5 shrink-0" />
      <span>Install Verk</span>
    </Button>
  );
}
