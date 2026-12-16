const cache = "stagesync-02-zero1";
self.oninstall = (e) =>
  e.waitUntil(
    caches
      .open(cache)
      .then((c) =>
        c.addAll([
          "./",
          "index.html",
          "app.js",
          "ble.js",
          "protocol.js",
          "mock.js",
          "audio.js",
          "pcm.js",
          "soundcheck.js",
          "style.css",
          "manifest.json",
          "icon-192.png",
          "icon-512.png",
        ]),
      ),
  );
self.onactivate = (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k.startsWith("stagesync-") && k !== cache).map((k) => caches.delete(k)),
        ),
      ),
  );
self.onfetch = (e) => {
  if (e.request.url.startsWith(self.registration.scope))
    e.respondWith(
      caches
        .open(cache)
        .then((c) => c.match(e.request))
        .then((r) => r || fetch(e.request)),
    );
};







