import { useEffect, useState } from "react";

const VERSION_POLL_INTERVAL = 3 * 60 * 1000;
const WORKER_POLL_INTERVAL = 30 * 60 * 1000;
const WORKER_UPDATE_DELAY = 750;
const LOCAL_VERSION = __APP_VERSION__.trim();
export const PWA_BUILD_ID = __APP_BUILD_ID__.trim();

async function unregisterAppWorker(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration();
  const worker = registration?.installing ?? registration?.waiting ?? registration?.active;
  if (!registration || !worker || !new URL(worker.scriptURL).pathname.endsWith("/sw.js")) return;

  await registration.unregister();
  if (!("caches" in window)) return;
  const { scope } = registration;
  await Promise.all([
    caches.delete(`workbox-precache-v2-${scope}`),
    caches.delete(`workbox-runtime-${scope}`),
  ]);
}

export function usePwaUpdate() {
  const [newVersionAvailable, setNewVersionAvailable] = useState(false);
  const [isReloading, setIsReloading] = useState(false);

  useEffect(() => {
    if (PWA_BUILD_ID === "dev") return;

    let activeCheck: AbortController | undefined;
    async function checkVersion(): Promise<void> {
      activeCheck?.abort();
      activeCheck = new AbortController();
      const { signal } = activeCheck;
      const url = new URL("/assets/community-app.version.json", window.location.origin);
      url.searchParams.set("_cb", String(Date.now()));
      const response = await fetch(url.href, { cache: "no-store", credentials: "omit", signal });
      if (!response.ok) return;
      const data = (await response.json()) as { version?: unknown; buildId?: unknown };
      if (signal.aborted) return;
      const remoteBuildId = typeof data.buildId === "string" ? data.buildId.trim() : "";
      const remoteVersion = typeof data.version === "string" ? data.version.trim() : "";
      setNewVersionAvailable(remoteBuildId && PWA_BUILD_ID
        ? remoteBuildId !== PWA_BUILD_ID
        : Boolean(remoteVersion && LOCAL_VERSION && remoteVersion !== LOCAL_VERSION));
    }

    const requestVersionCheck = () => { void checkVersion().catch(() => {}); };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") requestVersionCheck();
    };
    requestVersionCheck();
    const versionPoll = window.setInterval(requestVersionCheck, VERSION_POLL_INTERVAL);
    document.addEventListener("visibilitychange", onVisibilityChange);

    let disposed = false;
    let registration: ServiceWorkerRegistration | undefined;
    let workerPoll: number | undefined;
    let updateDelay: number | undefined;
    const onUpdateFound = () => {
      window.clearTimeout(updateDelay);
      updateDelay = window.setTimeout(requestVersionCheck, WORKER_UPDATE_DELAY);
    };

    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.getRegistration().then((current) => {
        if (disposed || !current) return;
        registration = current;
        registration.addEventListener("updatefound", onUpdateFound);
      }).catch(() => {});

      workerPoll = window.setInterval(() => {
        void navigator.serviceWorker.getRegistration().then((current) => current?.update()).catch(() => {});
      }, WORKER_POLL_INTERVAL);
    }

    return () => {
      disposed = true;
      activeCheck?.abort();
      window.clearInterval(versionPoll);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      registration?.removeEventListener("updatefound", onUpdateFound);
      window.clearInterval(workerPoll);
      window.clearTimeout(updateDelay);
    };
  }, []);

  async function reloadApp(): Promise<void> {
    setIsReloading(true);
    try {
      await unregisterAppWorker();
    } catch {
      // Reload even if the existing worker or cache could not be removed.
    }
    const url = new URL(window.location.href);
    url.searchParams.set("dvc_sw", String(Date.now()));
    window.location.replace(url.href);
  }

  return { newVersionAvailable, isReloading, reloadApp };
}
