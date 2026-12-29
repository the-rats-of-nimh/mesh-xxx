const DB_NAME = "pathbook";
const STORE = "avatars";

export const ME_AVATAR = "me";

const listeners = new Set<() => void>();
let version = 0;

export function subscribeAvatars(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function avatarVersion(): number {
  return version;
}

function changed() {
  version += 1;
  for (const listener of listeners) listener();
}

/** Square taken from a picture. `zoom` 1 is the largest square. `x` and `y` run from 0 to 1 across the leftover room. */
export function cropRect(
  width: number,
  height: number,
  zoom = 1,
  x = 0.5,
  y = 0.5,
): { sx: number; sy: number; side: number } {
  const z = Math.min(4, Math.max(1, zoom));
  const side = Math.min(width, height) / z;
  const spanX = Math.max(0, width - side);
  const spanY = Math.max(0, height - side);
  const nx = Math.min(1, Math.max(0, x));
  const ny = Math.min(1, Math.max(0, y));
  return { sx: spanX * nx, sy: spanY * ny, side };
}

/** Center crop that fills a square. */
export function coverSquare(width: number, height: number): { sx: number; sy: number; side: number } {
  return cropRect(width, height, 1, 0.5, 0.5);
}

const memory = new Map<string, Blob>();

function memoryStore() {
  return {
    get: async (id: string) => memory.get(id),
    put: async (id: string, blob: Blob) => {
      memory.set(id, blob);
    },
    drop: async (id: string) => {
      memory.delete(id);
    },
  };
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open picture storage."));
  });
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Picture storage failed."));
  });
}

function idbStore() {
  return {
    get: async (id: string) => {
      const db = await openDb();
      try {
        const result = await requestToPromise(db.transaction(STORE, "readonly").objectStore(STORE).get(id));
        return result instanceof Blob ? result : undefined;
      } finally {
        db.close();
      }
    },
    put: async (id: string, blob: Blob) => {
      const db = await openDb();
      try {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).put(blob, id);
        await new Promise<void>((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error("Could not save that picture."));
        });
      } finally {
        db.close();
      }
    },
    drop: async (id: string) => {
      const db = await openDb();
      try {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).delete(id);
        await new Promise<void>((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error("Could not remove that picture."));
        });
      } finally {
        db.close();
      }
    },
  };
}

function store() {
  return typeof indexedDB === "undefined" ? memoryStore() : idbStore();
}

export async function readAvatar(id: string): Promise<Blob | undefined> {
  return store().get(id);
}

export type AvatarFrame = { zoom: number; x: number; y: number };

export async function saveAvatar(id: string, file: Blob, frame?: AvatarFrame): Promise<void> {
  const blob = await thumbnail(file, frame);
  await store().put(id, blob);
  changed();
}

export async function clearAvatar(id: string): Promise<void> {
  await store().drop(id);
  changed();
}

const THUMB = 96;
const MAX_BYTES = 12 * 1024 * 1024;

export async function thumbnail(file: Blob, frame?: AvatarFrame): Promise<Blob> {
  if (file.size > MAX_BYTES) throw new Error("That picture is larger than 12 MB.");
  if (typeof createImageBitmap !== "function") throw new Error("This browser cannot shrink pictures.");
  const bitmap = await createImageBitmap(file);
  try {
    const crop = cropRect(bitmap.width, bitmap.height, frame?.zoom, frame?.x, frame?.y);
    const canvas = document.createElement("canvas");
    canvas.width = THUMB;
    canvas.height = THUMB;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot shrink pictures.");
    context.drawImage(bitmap, crop.sx, crop.sy, crop.side, crop.side, 0, 0, THUMB, THUMB);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
    if (!blob) throw new Error("That picture could not be read.");
    return blob;
  } finally {
    bitmap.close();
  }
}
