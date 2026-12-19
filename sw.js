const CACHE_NAME = "saving-recorder-v7";
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./firebase-config.js",
  "./manifest.json"
];
const OPTIONAL_ASSETS = [
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png"
];

async function fetchFresh(request) {
  return fetch(request, { cache: "no-cache" });
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        await Promise.all(
          CORE_ASSETS.map(async (asset) => {
            const res = await fetchFresh(asset);
            if (!res || !res.ok) {
              throw new Error(`Failed to precache ${asset}`);
            }
            await cache.put(asset, res);
          })
        );
        // アイコン類は個別キャッシュし、万一未配置でも Service Worker の登録全体を失敗させない
        await Promise.allSettled(
          OPTIONAL_ASSETS.map(async (asset) => {
            const res = await fetchFresh(asset);
            if (res && res.ok) {
              await cache.put(asset, res);
            }
          })
        );
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // HTML ナビゲーションは毎回サーバーへ更新確認（ETag照合）し、オフライン時はキャッシュを返す
  if (request.mode === "navigate") {
    event.respondWith(
      fetchFresh(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put("./index.html", copy));
          }
          return response;
        })
        .catch(() => caches.match("./index.html"))
    );
    return;
  }

  // CSS / JS / manifest もオンライン時はサーバーへ更新確認して即時反映させる
  const isCodeAsset =
    request.destination === "style" ||
    request.destination === "script" ||
    request.destination === "manifest" ||
    /\.(?:css|js|json)$/i.test(url.pathname);

  if (isCodeAsset) {
    event.respondWith(
      fetchFresh(request)
        .then((response) => {
          if (response && response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // 画像・アイコン等はキャッシュ優先＋バックグラウンド更新
  event.respondWith(
    caches.match(request).then((cached) => {
      const fetchPromise = fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);

      return cached || fetchPromise;
    })
  );
});
