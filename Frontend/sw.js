self.addEventListener("install", function () {
    self.skipWaiting();
});

self.addEventListener("activate", function (event) {
    event.waitUntil(self.clients.claim());
});

// Network pass-through listener enabling standalone PWA installability without stale-cache issues
self.addEventListener("fetch", function () {});
