// Offline library stored in IndexedDB: gzipped replays + the images they need (icons, logos).

export interface SavedReplay {
  key: string;              // "r<replayId>" or "g<gameId>" or "f<timestamp>"
  replayId?: number;
  gameId: number;
  title: string;            // "Team A 2 - 1 Team B"
  home: string; away: string;
  homeCoach: string; awayCoach: string;
  scoreHome: number; scoreAway: number;
  date: string;
  size: number;             // bytes (gzipped)
  savedAt: number;
}

const DB = 'fumbbl-viewer';
let dbp: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  return dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('meta', { keyPath: 'key' });
      d.createObjectStore('data');
      d.createObjectStore('assets');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => IDBRequest<T> | void): Promise<T> {
  return db().then(d => new Promise<T>((resolve, reject) => {
    const t = d.transaction(stores, mode);
    const r = fn(t);
    t.oncomplete = () => resolve(r ? r.result : (undefined as T));
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

export const library = {
  list: () => tx<SavedReplay[]>(['meta'], 'readonly', t => t.objectStore('meta').getAll())
    .then(l => l.sort((a, b) => b.savedAt - a.savedAt)),
  get: (key: string) => tx<SavedReplay | undefined>(['meta'], 'readonly', t => t.objectStore('meta').get(key)),
  data: (key: string) => tx<Uint8Array | undefined>(['data'], 'readonly', t => t.objectStore('data').get(key)),
  save: (meta: SavedReplay, gz: Uint8Array) => tx<void>(['meta', 'data'], 'readwrite', t => {
    t.objectStore('meta').put(meta);
    t.objectStore('data').put(gz, meta.key);
  }),
  remove: (key: string) => tx<void>(['meta', 'data'], 'readwrite', t => {
    t.objectStore('meta').delete(key);
    t.objectStore('data').delete(key);
  }),
};

export const assets = {
  get: (url: string) => tx<Blob | undefined>(['assets'], 'readonly', t => t.objectStore('assets').get(url)),
  put: (url: string, blob: Blob) => tx<void>(['assets'], 'readwrite', t => { t.objectStore('assets').put(blob, url); }),
  has: (url: string) => tx<number>(['assets'], 'readonly', t => t.objectStore('assets').count(url)).then(n => n > 0),
};

/** Same cache name as the service worker's image route (vite.config.ts), which serves it offline. */
export const IMAGE_CACHE = 'fumbbl-images';

/**
 * Make sure every image is available offline. cdn.fumbbl.com does not send CORS headers, so images
 * cannot be read as blobs; they are stored as opaque responses in Cache Storage, which <img> and
 * canvas can still use. Failures are ignored (the image just won't show offline).
 */
export async function cacheAssets(urls: string[]): Promise<void> {
  if (!('caches' in window)) return;
  const cache = await caches.open(IMAGE_CACHE);
  await Promise.all(urls.map(async url => {
    try {
      if (await cache.match(url)) return;
      const r = await fetch(url, { mode: 'no-cors' });
      if (r.ok || r.type === 'opaque') await cache.put(url, r);
    } catch { /* offline or blocked */ }
  }));
}

const imageCache = new Map<string, Promise<HTMLImageElement | null>>();

/** Load an image, preferring the offline copy. */
export function loadImage(url: string): Promise<HTMLImageElement | null> {
  let p = imageCache.get(url);
  if (!p) {
    p = (async () => {
      let src = url;
      try { const b = await assets.get(url); if (b) src = URL.createObjectURL(b); } catch { /* ignore */ }
      return new Promise<HTMLImageElement | null>(resolve => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = src;
      });
    })();
    imageCache.set(url, p);
  }
  return p;
}

export async function storageEstimate(): Promise<string> {
  try {
    const e = await navigator.storage.estimate();
    return `${((e.usage ?? 0) / 1e6).toFixed(1)} Mo utilisés`;
  } catch { return ''; }
}

export async function requestPersistence() {
  try { await navigator.storage?.persist?.(); } catch { /* ignore */ }
}
