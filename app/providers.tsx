"use client";

import type { ThemeProviderProps } from "next-themes";

import * as React from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider as NextThemesProvider } from "next-themes";
import { Toast } from "@heroui/react";
import { useState } from "react";

import { DevWarningFilters } from "@/components/dev-warning-filters";
import { PwaProvider } from "@/components/pwa/pwa-provider";
import { ConnectionStatus } from "@/components/ui/connection-status";
import { createQueryClient } from "@/lib/query-client";

export interface ProvidersProps {
  children: React.ReactNode;
  themeProps?: ThemeProviderProps;
}

export function Providers({ children, themeProps }: ProvidersProps) {
  // One query cache per browser tab. It is never shared across requests.
  const [queryClient] = useState(createQueryClient);

  return (
    <NextThemesProvider {...themeProps}>
      <QueryClientProvider client={queryClient}>
        <PwaProvider>
          <DevWarningFilters />
          <ConnectionStatus />
          {children}
          {/* Mounted beside the app, not around it: with children the provider
              would render those instead of the toasts. */}
          <Toast.Provider placement="bottom end" />
        </PwaProvider>
      </QueryClientProvider>
    </NextThemesProvider>
  );
}
