import { placeOf } from "./places.ts";
import type { Book, Contact, DeskFile, Hop, Repeater } from "./types.ts";

export function repeaterKey(repeater: Repeater): string {
  return (repeater.publicKey || repeater.hash).toLowerCase();
}

export function hopKey(hop: Hop): string {
  return (hop.publicKey || hop.hash).toLowerCase();
}

export function findRepeater(repeaters: Repeater[], hop: Hop): Repeater | undefined {
  if (hop.publicKey) {
    const key = hop.publicKey.toLowerCase();
    return repeaters.find((repeater) => repeater.publicKey?.toLowerCase() === key);
  }
  const hash = hop.hash.toLowerCase();
  const matches = repeaters.filter((repeater) => repeater.hash.toLowerCase() === hash);
  return matches.find((repeater) => repeater.name === hop.name) ?? matches[0];
}

export type MapPin = {
  id: string;
  name: string;
  lat: number;
  lon: number;
  kind: "self" | "contact" | "repeater";
  picked?: boolean;
  labelAlways?: boolean;
  /** Overrides the default marker color. */
  color?: string;
};

export type MapLine = {
  id: string;
  latlngs: Array<[number, number]>;
  committed: boolean;
  radio: boolean;
};

function samplePlace(name: string, sample: boolean): { lat: number; lon: number } | null {
  if (!sample) return null;
  return placeOf(name);
}

export function companionOf(desk: DeskFile): { name: string; lat: number; lon: number } | null {
  const radioLat = desk.self?.lat;
  const radioLon = desk.self?.lon;
  const savedLat = desk.user?.lat;
  const savedLon = desk.user?.lon;
  if (desk.useRadioLocation !== false && radioLat != null && radioLon != null) {
    return { name: desk.self?.name || "This radio", lat: radioLat, lon: radioLon };
  }
  if (savedLat != null && savedLon != null) return { name: desk.user?.name === "You" ? "Me" : desk.user?.name || "Me", lat: savedLat, lon: savedLon };
  if (desk.useRadioLocation === false || desk.source !== "sample") return null;
  const origin = desk.contacts.find((item) => item.id === desk.activeId)?.origin ?? desk.contacts[0]?.origin;
  const place = origin ? placeOf(origin) : null;
  if (!origin || !place) return null;
  return { name: origin, lat: place.lat, lon: place.lon };
}

function repeaterMatch(hop: Hop, repeaters: Repeater[]): Repeater | undefined {
  const key = hop.hash.toLowerCase();
  return repeaters.find(
    (repeater) => repeater.publicKey?.toLowerCase().startsWith(key) || repeater.hash.toLowerCase() === key,
  );
}

function hopPoint(
  hop: Hop,
  repeaters: Repeater[],
  sample: boolean,
): { lat: number; lon: number } | null {
  const match = repeaterMatch(hop, repeaters);
  if (match?.lat != null && match.lon != null) return { lat: match.lat, lon: match.lon };
  return samplePlace(match?.name ?? hop.name, sample) ?? samplePlace(hop.name, sample);
}

function pushPoint(points: Array<[number, number]>, lat: number, lon: number) {
  const last = points[points.length - 1];
  if (last && last[0] === lat && last[1] === lon) return;
  points.push([lat, lon]);
}

function contactPoint(contact: Contact | undefined, sample: boolean): { lat: number; lon: number } | null {
  if (!contact) return null;
  if (contact.manualLat != null && contact.manualLon != null) return { lat: contact.manualLat, lon: contact.manualLon };
  if (contact.lat != null && contact.lon != null) return { lat: contact.lat, lon: contact.lon };
  return samplePlace(contact.place, sample);
}

function routeOf(
  hops: Hop[],
  desk: DeskFile,
  contact: Contact | undefined,
  lineToContact = true,
): { pins: MapPin[]; latlngs: Array<[number, number]> } {
  const sample = desk.source === "sample";
  const pins: MapPin[] = [];
  const latlngs: Array<[number, number]> = [];
  const self = companionOf(desk);
  if (self) {
    pins.push({ id: "self", name: self.name, lat: self.lat, lon: self.lon, kind: "self" });
    pushPoint(latlngs, self.lat, self.lon);
  }
  for (const hop of hops) {
    const repeater = repeaterMatch(hop, desk.repeaters);
    if (desk.hideOutside && desk.trafficRegion && repeater && !repeater.regions.includes(desk.trafficRegion)) continue;
    const point = hopPoint(hop, desk.repeaters, sample);
    if (!point) continue;
    const id = `rep-${(repeater?.hash ?? hop.hash).toLowerCase()}`;
    if (!pins.some((pin) => pin.id === id)) {
      pins.push({ id, name: repeater?.name ?? hop.name, lat: point.lat, lon: point.lon, kind: "repeater" });
    }
    pushPoint(latlngs, point.lat, point.lon);
  }
  const far = contactPoint(contact, sample);
  if (contact && far) {
    pins.push({ id: `contact-${contact.id}`, name: contact.manualName || contact.name, lat: far.lat, lon: far.lon, kind: "contact" });
    if (lineToContact) pushPoint(latlngs, far.lat, far.lon);
  }
  return { pins, latlngs };
}

function boxArea(latlngs: Array<[number, number]>): number {
  if (latlngs.length < 2) return 0;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const [lat, lon] of latlngs) {
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
    minLon = Math.min(minLon, lon);
    maxLon = Math.max(maxLon, lon);
  }
  return (maxLat - minLat) * (maxLon - minLon);
}

/** The stored path whose bounding box covers the most ground. */
export function widestPath(
  desk: DeskFile,
  book: Book,
  contact: Contact | undefined,
): { id: string; latlngs: Array<[number, number]> } | null {
  let best: { id: string; latlngs: Array<[number, number]>; area: number } | null = null;
  for (const candidate of book.candidates) {
    const { latlngs } = routeOf(candidate.hops, desk, contact);
    const area = boxArea(latlngs);
    if (latlngs.length < 2) continue;
    if (!best || area > best.area) best = { id: candidate.id, latlngs, area };
  }
  return best ? { id: best.id, latlngs: best.latlngs } : null;
}

export type NodeFocus = { id: string; lat: number; lon: number; name?: string; color?: string };

export function nodeAt(
  desk: DeskFile,
  contact: Contact | undefined,
  node: { role: "self" | "contact" | "repeater"; name: string; hash?: string },
): NodeFocus | null {
  if (node.role === "self") {
    const self = companionOf(desk);
    return self ? { id: "self", lat: self.lat, lon: self.lon } : null;
  }
  if (node.role === "contact") {
    const pin = routeOf([], desk, contact).pins.find((item) => item.kind === "contact");
    return pin ? { id: pin.id, lat: pin.lat, lon: pin.lon } : null;
  }
  const hop = { name: node.name, hash: node.hash ?? "" };
  const point = hopPoint(hop, desk.repeaters, desk.source === "sample");
  if (!point) return null;
  const match = repeaterMatch(hop, desk.repeaters);
  return { id: `rep-${(match?.hash ?? hop.hash).toLowerCase()}`, lat: point.lat, lon: point.lon };
}

/** The one active route, plus the two companions. Other stored routes stay off the map. */
export function mapScene(
  desk: DeskFile,
  book: Book,
  contact: Contact | undefined,
  activeId: string | null,
): { pins: MapPin[]; lines: MapLine[] } {
  const attempt = activeId ? book.log?.find((item) => item.id === activeId) : undefined;
  const candidate = !attempt && activeId ? book.candidates.find((item) => item.id === activeId) : undefined;
  const route = routeOf(attempt?.hops ?? candidate?.hops ?? [], desk, contact, !attempt);
  const lineId = attempt?.id ?? candidate?.id;
  const lines: MapLine[] =
    lineId && route.latlngs.length >= 2
      ? [{ id: lineId, latlngs: route.latlngs, committed: true, radio: candidate?.id === book.radioSlotId }]
      : [];
  return { pins: route.pins, lines };
}
