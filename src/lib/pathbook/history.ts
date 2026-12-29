import type { ChatMessage, DeskFile } from "./types.ts";

const HISTORY_KEY = "pathbook.history";

function isMessage(value: unknown): value is ChatMessage {
  if (!value || typeof value !== "object") return false;
  const message = value as ChatMessage;
  return (
    typeof message.id === "string" &&
    (message.from === "me" || message.from === "them") &&
    typeof message.text === "string" &&
    typeof message.at === "number"
  );
}

export function unionMessages(saved: ChatMessage[], current: ChatMessage[]): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  for (const message of saved) if (isMessage(message)) byId.set(message.id, message);
  for (const message of current) if (isMessage(message)) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.at - b.at);
}

function readHistory(): Record<string, ChatMessage[]> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const history: Record<string, ChatMessage[]> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!Array.isArray(value)) continue;
      history[key] = value.filter(isMessage);
    }
    return history;
  } catch {
    return {};
  }
}

export function rememberHistory(desk: DeskFile) {
  if (typeof window === "undefined" || desk.source !== "radio") return;
  const prior = readHistory();
  const next = { ...prior };
  for (const contact of desk.contacts) {
    const key = contact.publicKey || contact.id;
    const messages = desk.books[contact.id]?.messages ?? [];
    next[key] = unionMessages(prior[key] ?? [], messages);
  }
  window.localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
}

export function restoreHistory(desk: DeskFile): DeskFile {
  if (desk.source !== "radio") return desk;
  const history = readHistory();
  let changed = false;
  const books = { ...desk.books };
  for (const contact of desk.contacts) {
    const key = contact.publicKey || contact.id;
    const saved = history[key];
    const book = books[contact.id];
    if (!saved || !book || saved.length === 0) continue;
    const messages = unionMessages(saved, book.messages);
    if (messages.length === book.messages.length) continue;
    books[contact.id] = { ...book, messages };
    changed = true;
  }
  return changed ? { ...desk, books } : desk;
}

export function forgetHistory() {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(HISTORY_KEY);
}
