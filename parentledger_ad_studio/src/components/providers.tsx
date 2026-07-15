"use client";

import { SessionProvider } from "next-auth/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { Toaster } from "sonner";

/**
 * Inlined at build time from NEXT_PUBLIC_BASE_PATH so Auth.js never falls
 * back to bare `/api/auth` on parentledger.org (which returns Flutter HTML).
 */
const PUBLIC_BASE = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "");
const AUTH_BASE_PATH = PUBLIC_BASE ? `${PUBLIC_BASE}/api/auth` : "/api/auth";

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(() => new QueryClient());

  return (
    <SessionProvider basePath={AUTH_BASE_PATH} refetchOnWindowFocus={false}>
      <QueryClientProvider client={client}>
        {children}
        <Toaster richColors position="top-right" />
      </QueryClientProvider>
    </SessionProvider>
  );
}
