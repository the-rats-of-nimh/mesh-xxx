export type Hop = {
  name: string;
  hash: string;
  /** Full identity. The hash is only the first byte, and more than one repeater can share it. */
  publicKey?: string;
};

export type PathResult = "untried" | "acked" | "timeout";

export type Candidate = {
  id: string;
  hops: Hop[];
  heardAt: number;
  attempts: number;
  acks: number;
  lastResult: PathResult;
  lastTriedAt: number | null;
  /** Results that still count, already faded to `at`. The totals above never fade and are only shown. */
  recent?: { acks: number; misses: number; at: number };
  /** Seconds to wait for an ack before the next route. Absent means the suggested wait. */
  ackWaitSec?: number;
  /** SNR in dB for each hop, from a completed trace. Same order as hops. */
  trace?: { at: number; snrs: number[] };
  /** Stays in its current slot while the others are re-ranked. */
  locked?: boolean;
};

export type TraceAttempt = {
  id: string;
  hops: Hop[];
  at: number;
  result: "pending" | "answered" | "timeout";
  snr: number | null;
};

export type Delivery = "queued" | "pending" | "acked" | "timeout" | "flooded";

export type DeliveryStep = { kind: "direct"; pathId: string; attempt: number } | { kind: "flood"; attempt: number };

/** One transmission the radio accepted. Each attempt has its own ack hash, so an ack names the try it answers. */
export type SentTry = {
  ackCrc?: number;
  /** Null for a flood, which has no chosen path. */
  pathId: string | null;
  route: "direct" | "flood";
  sentAt: number;
  /** Already scored as a miss. A late ack revises that try instead of adding one. */
  missed?: boolean;
  /** When its ack arrived. Set once, so a repeated ack is not counted again. */
  ackedAt?: number;
};

export type ChatMessage = {
  id: string;
  from: "me" | "them";
  text: string;
  at: number;
  pathId: string | null;
  result: Delivery | null;
  /** Unix seconds packed into the packet. Retries keep it so each attempt hashes on its own. */
  senderTimestamp?: number;
  /** How many times the radio has accepted this text. The next try reads the plan at this index. */
  sentCount?: number;
  /** When this message may next use the radio. A retry moves behind texts typed since. */
  queuedAt?: number;
  /** Routes fixed when the radio first accepts this text. Re-ranking the book does not change them. */
  plan?: DeliveryStep[];
  /** Every accepted transmission of this text, oldest first. Kept so a late ack can still be matched. */
  tries?: SentTry[];
  /** Ack hash of the latest try, while its wait is running. */
  ackCrc?: number;
  /** Absolute time the ack wait ends. */
  ackUntil?: number;
  sentAt?: number;
  attempt?: number;
  route?: "direct" | "flood";
  /** The radio flooded instead of using the stored path. Later routes are not tried. */
  radioFlooded?: boolean;
  /** The command is on the serial link. Cancel is refused until SENT or a refusal. */
  sending?: boolean;
};

export type Book = {
  candidates: Candidate[];
  committedId: string | null;
  radioSlotId: string | null;
  messages: ChatMessage[];
  returnsLogged: number;
  /** Path keys already traced that did not answer. Not offered again. */
  misses?: string[];
  /** Every trace sent for this place, including timeouts. */
  log?: TraceAttempt[];
  /** Display and send order. Absent means rank by score. Locked paths keep their slot. */
  queue?: string[];
};

export type Contact = {
  id: string;
  name: string;
  place: string;
  origin: string;
  publicKey?: string;
  lat?: number | null;
  lon?: number | null;
  /** Kept locally. A later radio advert does not replace these. */
  manualName?: string;
  manualPlace?: string;
  manualLat?: number | null;
  manualLon?: number | null;
  /** Kept in this app only. Not a favorite on the radio. */
  local?: boolean;
  /** Starred on the radio. Absent on sample contacts, which stay in the row. */
  favorite?: boolean;
};

export type Repeater = {
  hash: string;
  name: string;
  regions: string[];
  lat?: number | null;
  lon?: number | null;
  publicKey?: string;
  /** Starred on the radio. The repeaters list is only these, plus any you add by hand. */
  favorite?: boolean;
  /** Added in this app. A later radio sync does not drop it. */
  local?: boolean;
  /** dB from a trace or neighbor report, when we have one. */
  snr?: number | null;
  /** dBm. Worse than about -100 means the site is going deaf. */
  noiseFloor?: number | null;
  queueLen?: number | null;
  /** Transmit budget remaining, 0 to 1. */
  dutyLeft?: number | null;
};

export type RadioSelf = {
  name: string;
  lat: number | null;
  lon: number | null;
  /** The radio answered the position request. A null pin means it has none saved. */
  answered?: boolean;
  /** This companion's identity. Desks are stored separately per key. */
  publicKey?: string;
  /** LoRa settings from the radio. Frequency is kHz (MHz × 1000). Bandwidth is Hz (kHz × 1000). */
  radio?: { freqHz: number; bwHz: number; sf: number; cr: number; txPower?: number; maxTxPower?: number };
};

export type UserPlace = {
  name: string;
  lat: number | null;
  lon: number | null;
  /** Outbound bubble color. Absent means the default. */
  bubble?: string;
};

export type DeskFile = {
  activeId: string;
  contacts: Contact[];
  books: Record<string, Book>;
  repeaters: Repeater[];
  trafficRegion: string;
  hideOutside: boolean;
  source: "sample" | "radio";
  revision?: number;
  self?: RadioSelf;
  user?: UserPlace;
  /** When true, prefer the radio pin and fall back to the saved user pin. When false, always use the user pin. */
  useRadioLocation?: boolean;
  mode?: "contacts" | "traces" | "repeaters";
  traces?: RouteTrace[];
  activeTraceId?: string | null;
  /** Public key of the favorite repeater open in the dashboard. */
  activeRepeaterId?: string | null;
};

export type HopSight = "unknown" | "clear" | "blocked";

export type TraceHop = Hop & { sight: HopSight };

/** A path the user built, then traced. The result is the last run. */
export type RouteTrace = {
  id: string;
  name: string;
  hops: TraceHop[];
  result: {
    at: number;
    status: "pending" | "answered" | "timeout";
    snrs: number[];
  } | null;
};
