"use strict";
// Offline use (offline-worker.js), on every page and for every visitor: registers the worker once the
// page has loaded, so it never holds the page up. A page opened before the worker was running, as on
// a first visit, went past it, so this hands the worker the page's address and every file the page
// loaded, and the worker keeps them. A recipe opened once then opens without a connection, the very
// first one too.
(() => {
  if (!("serviceWorker" in navigator)) return;
  const base = new URL(document.documentElement.dataset.base ?? "./", location.href);
  const uncontrolled = !navigator.serviceWorker.controller;
  const start = () =>
    navigator.serviceWorker
      .register(new URL("offline-worker.js", base).href)
      .then(() => navigator.serviceWorker.ready)
      .then((registration) => {
        if (!uncontrolled) return;
        const files = performance.getEntriesByType("resource").map((entry) => entry.name);
        registration.active?.postMessage({ keep: [location.href, ...files] });
      })
      .catch(() => {});
  if (document.readyState === "complete") start();
  else addEventListener("load", start, { once: true });
})();
