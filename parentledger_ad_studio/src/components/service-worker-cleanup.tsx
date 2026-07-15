"use client";

import { useEffect } from "react";

/**
 * The main ParentLedger (Flutter) site registers a service worker at scope `/`,
 * which also intercepts `/studio` and can serve stale, offline-cached HTML/JS
 * (causing Auth.js "JSON.parse: unexpected character" errors from old chunks).
 *
 * Ad Studio never uses a service worker, so any registration controlling this
 * page is stale and must be removed. We unregister it, purge Cache Storage, and
 * reload once so the freshly-served bundle takes over.
 */
export function ServiceWorkerCleanup() {
  useEffect(() => {
    if (typeof window === "undefined") return;

    const RELOAD_FLAG = "adstudio-sw-cleaned";

    async function cleanup() {
      let removedSomething = false;

      try {
        if ("serviceWorker" in navigator) {
          const registrations = await navigator.serviceWorker.getRegistrations();
          if (registrations.length > 0) {
            await Promise.all(registrations.map((r) => r.unregister()));
            removedSomething = true;
          }
        }
      } catch {
        // ignore
      }

      try {
        if (typeof caches !== "undefined") {
          const keys = await caches.keys();
          if (keys.length > 0) {
            await Promise.all(keys.map((k) => caches.delete(k)));
            removedSomething = true;
          }
        }
      } catch {
        // ignore
      }

      // Only reload once per session to avoid loops.
      if (removedSomething && !sessionStorage.getItem(RELOAD_FLAG)) {
        sessionStorage.setItem(RELOAD_FLAG, "1");
        window.location.reload();
      }
    }

    void cleanup();
  }, []);

  return null;
}
