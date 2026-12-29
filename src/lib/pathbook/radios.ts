import type { Book, Contact, DeskFile, UserPlace } from "./types.ts";

const VAULT_KEY = "pathbook.radios";

type Vault = {
  radios: Record<string, DeskFile>;
  active: string | null;
};

function emptyVault(): Vault {
  return { radios: {}, active: null };
}

export function loadVault(): Vault {
  if (typeof window === "undefined") return emptyVault();
  try {
    const raw = window.localStorage.getItem(VAULT_KEY);
    if (!raw) return emptyVault();
    const parsed = JSON.parse(raw) as Partial<Vault>;
    const radios = parsed.radios && typeof parsed.radios === "object" ? parsed.radios : {};
    return { radios, active: typeof parsed.active === "string" ? parsed.active : null };
  } catch {
    return emptyVault();
  }
}

function saveVault(vault: Vault) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(VAULT_KEY, JSON.stringify(vault));
}

export function clearVault() {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(VAULT_KEY);
}

/** Keep this radio's desk. A radio with no public key cannot be filed. */
export function archiveRadio(desk: DeskFile) {
  const key = desk.self?.publicKey;
  if (!key || desk.source !== "radio") return;
  const vault = loadVault();
  vault.radios[key] = desk;
  vault.active = key;
  saveVault(vault);
}

export function storedRadio(publicKey: string): DeskFile | null {
  return loadVault().radios[publicKey] ?? null;
}

function keptBook(previous: DeskFile, contact: Contact, fresh: Book | undefined): Book | undefined {
  const old = previous.contacts.find((item) => item.publicKey && item.publicKey === contact.publicKey);
  const kept = (old ? previous.books[old.id] : undefined) ?? previous.books[contact.id];
  if (!kept) return fresh;
  return kept.candidates.length > 0 ? { ...kept, messages: kept.messages } : { ...(fresh ?? kept), messages: kept.messages };
}

/**
 * The live radio supplies who is on it. The saved desk for this same radio supplies
 * pathbooks, manual names, and traces. Another radio's desk is never passed in.
 */
export function mergeRadioDesk(
  saved: DeskFile | null,
  incoming: DeskFile,
  shared: { user?: UserPlace; useRadioLocation?: boolean },
): DeskFile {
  const previous = saved && saved.self?.publicKey === incoming.self?.publicKey ? saved : null;
  const contacts = incoming.contacts.map((contact) => {
    if (!previous) return contact;
    const old = previous.contacts.find((item) => item.publicKey && item.publicKey === contact.publicKey);
    if (!old) return contact;
    return {
      ...contact,
      name: old.manualName || contact.name,
      place: old.manualPlace || contact.place,
      manualName: old.manualName,
      manualPlace: old.manualPlace,
      manualLat: old.manualLat,
      manualLon: old.manualLon,
    };
  });
  const locals = (previous?.contacts ?? []).filter(
    (contact) => contact.local && !contacts.some((item) => item.publicKey?.toLowerCase() === contact.publicKey?.toLowerCase()),
  );
  const listed = [...contacts, ...locals];
  const books: Record<string, Book> = { ...incoming.books };
  if (previous) {
    for (const contact of listed) {
      const kept = keptBook(previous, contact, books[contact.id]);
      if (kept) books[contact.id] = kept;
    }
  }
  const localRepeaters = (previous?.repeaters ?? []).filter(
    (repeater) => repeater.local && !incoming.repeaters.some((item) => item.publicKey?.toLowerCase() === repeater.publicKey?.toLowerCase()),
  );
  const activeId = listed.some((item) => item.id === previous?.activeId) ? previous!.activeId : incoming.activeId || locals[0]?.id || "";
  return {
    ...incoming,
    contacts: listed,
    books,
    repeaters: [...incoming.repeaters, ...localRepeaters],
    activeId,
    user: shared.user ?? previous?.user ?? incoming.user,
    useRadioLocation: shared.useRadioLocation !== false,
    mode: previous?.mode ?? "contacts",
    traces: previous?.traces ?? [],
    activeTraceId: previous?.activeTraceId ?? null,
    hideOutside: previous?.hideOutside ?? false,
    activeRepeaterId: incoming.repeaters.some((repeater) => repeater.publicKey === previous?.activeRepeaterId)
      ? (previous?.activeRepeaterId ?? null)
      : (incoming.repeaters.find((repeater) => repeater.favorite && repeater.publicKey)?.publicKey ?? null),
  };
}
