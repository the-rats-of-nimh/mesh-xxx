import { pathIdFor } from "../pathbook/book.ts";
import type { Book, DeskFile, Hop, Repeater } from "../pathbook/types.ts";

export type HeardNode = {
  publicKeyHex: string;
  type: number;
  name: string;
  favorite: boolean;
  hops: string[];
  /** The radio has a stored direct path, as opposed to no path at all. */
  direct?: boolean;
  lat: number | null;
  lon: number | null;
};

function named(hash: string, repeaters: Repeater[]): Hop {
  const key = hash.toLowerCase();
  const match = repeaters.find((repeater) => repeater.publicKey?.toLowerCase().startsWith(key) || repeater.hash.toLowerCase() === key);
  return { hash: key, name: match?.name ?? key };
}

function bookFor(hops: Hop[], direct = false): Book {
  if (hops.length === 0 && !direct) {
    return { candidates: [], committedId: null, radioSlotId: null, messages: [], returnsLogged: 0 };
  }
  const id = pathIdFor(hops);
  return {
    radioSlotId: id,
    committedId: id,
    returnsLogged: 0,
    messages: [],
    candidates: [
      {
        id,
        hops,
        heardAt: Date.now(),
        attempts: 0,
        acks: 0,
        lastResult: "untried",
        lastTriedAt: null,
      },
    ],
  };
}

/** Every chat contact and every repeater. The header row shows favorites; search opens the rest. */
export function deskFromRadio(nodes: HeardNode[], origin: string): DeskFile {
  const repeaters: Repeater[] = nodes
    .filter((node) => node.type === 2 && node.name)
    .map((node) => ({
      hash: node.publicKeyHex.slice(0, 2).toLowerCase(),
      publicKey: node.publicKeyHex.toLowerCase(),
      name: node.name,
      regions: ["imw"],
      lat: node.lat,
      lon: node.lon,
      favorite: node.favorite,
    }));
  const people = nodes.filter((node) => node.type === 1 && node.name);
  const contacts = people.map((node) => ({
    id: `pk-${node.publicKeyHex.slice(0, 8)}`,
    name: node.name,
    place: node.name,
    origin,
    publicKey: node.publicKeyHex,
    lat: node.lat,
    lon: node.lon,
    favorite: node.favorite,
  }));
  const books: Record<string, Book> = {};
  for (const node of people) {
    const id = `pk-${node.publicKeyHex.slice(0, 8)}`;
    books[id] = bookFor(
      node.hops.map((hash) => named(hash, repeaters)),
      node.direct,
    );
  }
  const first = people.find((node) => node.favorite) ?? people[0];
  return {
    activeId: first ? `pk-${first.publicKeyHex.slice(0, 8)}` : "",
    contacts,
    books,
    repeaters,
    trafficRegion: "imw",
    hideOutside: false,
    source: "radio",
    revision: 2,
  };
}

/** Adds nodes heard from adverts. Favorites and saved paths stay put. */
export function absorbNodes(desk: DeskFile, nodes: HeardNode[]): { desk: DeskFile; added: string[] } {
  let contacts = desk.contacts;
  let repeaters = desk.repeaters;
  const books = { ...desk.books };
  const added: string[] = [];
  const selfKey = desk.self?.publicKey?.toLowerCase();
  for (const node of nodes) {
    const key = node.publicKeyHex.toLowerCase();
    if (!key || key === selfKey || !node.name) continue;
    if (node.type === 2) {
      const existing = repeaters.find((item) => item.publicKey?.toLowerCase() === key);
      if (existing) {
        repeaters = repeaters.map((item) =>
          item.publicKey?.toLowerCase() === key
            ? { ...item, name: node.name || item.name, lat: node.lat ?? item.lat, lon: node.lon ?? item.lon }
            : item,
        );
        continue;
      }
      repeaters = [
        ...repeaters,
        {
          hash: key.slice(0, 2),
          publicKey: key,
          name: node.name,
          regions: [desk.trafficRegion || "imw"],
          lat: node.lat,
          lon: node.lon,
          favorite: false,
        },
      ];
      added.push(node.name);
      continue;
    }
    if (node.type !== 1 && node.type !== 3) continue;
    const existing = contacts.find((item) => item.publicKey?.toLowerCase() === key);
    if (existing) {
      contacts = contacts.map((item) =>
        item.publicKey?.toLowerCase() === key
          ? { ...item, name: item.manualName || node.name || item.name, lat: node.lat ?? item.lat, lon: node.lon ?? item.lon }
          : item,
      );
      continue;
    }
    const id = `pk-${key.slice(0, 8)}`;
    contacts = [
      ...contacts,
      {
        id,
        name: node.name,
        place: "",
        origin: node.type === 3 ? "Room" : "Heard",
        publicKey: key,
        lat: node.lat,
        lon: node.lon,
        favorite: false,
      },
    ];
    const hops = node.hops.map((hash) => named(hash, repeaters));
    books[id] = books[id] ?? bookFor(hops, node.direct);
    added.push(node.name);
  }
  return { desk: { ...desk, contacts, repeaters, books }, added };
}
