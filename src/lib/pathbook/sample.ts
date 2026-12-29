import { PLACES } from "./places.ts";
import type { Book, DeskFile, Hop, Repeater } from "./types.ts";

export const CONTACT = {
  name: "Jordan Hale",
  place: "Salt Lake City",
  origin: "St. George",
} as const;

const LONG: Hop[] = [
  { name: "Black Ridge", hash: "a4" },
  { name: "Beaver Ridge", hash: "1c" },
  { name: "Nebo", hash: "90" },
  { name: "Point of the Mountain", hash: "77" },
];

const LATEST: Hop[] = [
  { name: "Black Ridge", hash: "a4" },
  { name: "Nebo", hash: "90" },
  { name: "Point of the Mountain", hash: "77" },
];

const SHORT: Hop[] = [
  { name: "Black Ridge", hash: "a4" },
  { name: "Beaver Ridge", hash: "1c" },
  { name: "Nebo", hash: "90" },
];

export const SCRIPTED_RETURNS: Hop[][] = [
  [
    { name: "Cedar Canyon", hash: "3b" },
    { name: "Nebo", hash: "90" },
  ],
  [
    { name: "Black Ridge", hash: "a4" },
    { name: "Scipio", hash: "52" },
    { name: "Nebo", hash: "90" },
    { name: "Point of the Mountain", hash: "77" },
  ],
];

/** What a send on this sample path does, by attempt count. Not a radio. */
export const OUTCOMES: Record<string, Array<"acked" | "timeout">> = {
  "path-a4-1c-90-77": ["timeout", "timeout", "timeout"],
  "path-a4-90-77": ["timeout", "timeout", "acked"],
  "path-a4-1c-90": ["acked", "acked"],
  "path-3b-90": ["timeout", "acked"],
  "path-a4-52-90-77": ["timeout", "acked"],
  "path-1c-2e": ["timeout", "acked"],
  "path-a4-1c-52-2e": ["acked", "timeout"],
  "path-3b-2e": ["acked"],
  "path-3b-1c-2e": ["timeout", "acked"],
  "path-a4-52-2e": ["timeout", "acked"],
};

const T = (hours: number, minutes: number) => Date.UTC(2026, 11, 6, hours + 7, minutes);

export function sampleBook(): Book {
  return {
    radioSlotId: "path-a4-90-77",
    committedId: "path-a4-90-77",
    returnsLogged: 0,
    candidates: [
      {
        id: "path-a4-1c-90-77",
        hops: LONG,
        heardAt: T(16, 12),
        attempts: 1,
        acks: 0,
        lastResult: "timeout",
        lastTriedAt: T(16, 48),
      },
      {
        id: "path-a4-90-77",
        hops: LATEST,
        heardAt: T(18, 5),
        attempts: 0,
        acks: 0,
        lastResult: "untried",
        lastTriedAt: null,
      },
      {
        id: "path-a4-1c-90",
        hops: SHORT,
        heardAt: T(17, 20),
        attempts: 2,
        acks: 2,
        lastResult: "acked",
        lastTriedAt: T(17, 22),
      },
    ],
    messages: [
      {
        id: "m-1",
        from: "them",
        text: "At the house. Radio is up.",
        at: T(16, 40),
        pathId: null,
        result: null,
      },
      {
        id: "m-2",
        from: "me",
        text: "Copy. Black Ridge, Beaver, and Nebo acked. Point of the Mountain did not.",
        at: T(16, 48),
        pathId: "path-a4-1c-90",
        result: "acked",
      },
      {
        id: "m-3",
        from: "them",
        text: "The long one through Point of the Mountain timed out.",
        at: T(18, 6),
        pathId: null,
        result: null,
      },
    ],
  };
}

const IDAHO_LATEST: Hop[] = [
  { name: "Beaver Ridge", hash: "1c" },
  { name: "Malad", hash: "2e" },
];

const IDAHO_LONG: Hop[] = [
  { name: "Black Ridge", hash: "a4" },
  { name: "Beaver Ridge", hash: "1c" },
  { name: "Scipio", hash: "52" },
  { name: "Malad", hash: "2e" },
];

const IDAHO_SHORT: Hop[] = [
  { name: "Cedar Canyon", hash: "3b" },
  { name: "Malad", hash: "2e" },
];

export const IDAHO_RETURNS: Hop[][] = [
  [
    { name: "Cedar Canyon", hash: "3b" },
    { name: "Beaver Ridge", hash: "1c" },
    { name: "Malad", hash: "2e" },
  ],
  [
    { name: "Black Ridge", hash: "a4" },
    { name: "Scipio", hash: "52" },
    { name: "Malad", hash: "2e" },
  ],
];

export const RETURN_SCRIPTS: Record<string, Hop[][]> = {
  jordan: SCRIPTED_RETURNS,
  casey: IDAHO_RETURNS,
};

function idahoBook(): Book {
  return {
    radioSlotId: "path-1c-2e",
    committedId: "path-1c-2e",
    returnsLogged: 0,
    candidates: [
      {
        id: "path-a4-1c-52-2e",
        hops: IDAHO_LONG,
        heardAt: T(15, 40),
        attempts: 1,
        acks: 1,
        lastResult: "acked",
        lastTriedAt: T(15, 44),
      },
      {
        id: "path-1c-2e",
        hops: IDAHO_LATEST,
        heardAt: T(17, 55),
        attempts: 0,
        acks: 0,
        lastResult: "untried",
        lastTriedAt: null,
      },
      {
        id: "path-3b-2e",
        hops: IDAHO_SHORT,
        heardAt: T(16, 10),
        attempts: 0,
        acks: 0,
        lastResult: "untried",
        lastTriedAt: null,
      },
    ],
    messages: [
      {
        id: "c-1",
        from: "them",
        text: "At the shop. Radio is up.",
        at: T(17, 50),
        pathId: null,
        result: null,
      },
    ],
  };
}

export function sampleRepeaters(): Repeater[] {
  return [
    { hash: "a4", name: "Black Ridge", regions: ["imw", "ut"], snr: 8, noiseFloor: -118, queueLen: 0, dutyLeft: 0.8 },
    { hash: "1c", name: "Beaver Ridge", regions: ["imw", "ut"], snr: 4, noiseFloor: -112, queueLen: 0, dutyLeft: 0.7 },
    { hash: "90", name: "Nebo", regions: ["imw", "ut"], snr: 1, noiseFloor: -104, queueLen: 2, dutyLeft: 0.4 },
    { hash: "77", name: "Point of the Mountain", regions: ["imw", "ut"], snr: -8, noiseFloor: -96, queueLen: 4, dutyLeft: 0.15 },
    { hash: "3b", name: "Cedar Canyon", regions: ["ut"], snr: 6, noiseFloor: -114, queueLen: 0, dutyLeft: 0.75 },
    { hash: "52", name: "Scipio", regions: ["imw", "ut"], snr: 2, noiseFloor: -108, queueLen: 1, dutyLeft: 0.55 },
    { hash: "2e", name: "Malad", regions: ["imw", "ut"], snr: -2, noiseFloor: -102, queueLen: 1, dutyLeft: 0.5 },
  ];
}

export function sampleDesk(): DeskFile {
  return {
    activeId: "jordan",
    contacts: [
      { id: "jordan", name: "Jordan Hale", place: "Salt Lake City", origin: "St. George" },
      { id: "casey", name: "Casey Brennan", place: "Pocatello", origin: "St. George" },
    ],
    books: {
      jordan: sampleBook(),
      casey: idahoBook(),
    },
    repeaters: sampleRepeaters(),
    trafficRegion: "imw",
    hideOutside: false,
    source: "sample",
    revision: 3,
    mode: "contacts",
    traces: [],
    activeTraceId: null,
    self: { name: "St. George", lat: PLACES["St. George"].lat, lon: PLACES["St. George"].lon },
  };
}
