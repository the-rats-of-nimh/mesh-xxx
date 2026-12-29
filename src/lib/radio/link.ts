import { deskFromRadio, type HeardNode } from "./adopt.ts";
import { foldNeighbourPage, NEIGHBOUR_ORDER_STRONGEST, NEIGHBOUR_PREFIX_LEN, NEIGHBOUR_REQUEST_COUNT } from "./neighbor-pages.ts";
import { decodePath, FAVORITE_FLAG, isFavorite, packPath, pathHopCount, pathLenToInstall, refloodDirectMiss } from "./path.ts";
import { parseScopeFrame, regionTransportKey, scopeCommand } from "./scope.ts";
import { parseSelfFrame } from "./self.ts";
import { parseLpp } from "./telemetry.ts";
import { readingsFrom, roundTrip, traceBytes, outboundSnrs } from "../pathbook/trace.ts";
import type { RadioSetup } from "./setup.ts";
import type { DeskFile, Hop } from "../pathbook/types.ts";
import type { SnrReading } from "../pathbook/trace.ts";

export type RadioVia = "usb" | "bluetooth";

type MeshContact = {
  publicKey: Uint8Array;
  type: number;
  flags?: number;
  advName: string;
  outPathLen: number;
  outPath: Uint8Array;
  advLat?: number;
  advLon?: number;
  lastAdvert?: number;
};

type MeshConnection = {
  on: (event: number | string, handler: (payload: unknown) => void) => void;
  once: (event: number | string, handler: (payload: unknown) => void) => void;
  off: (event: number | string, handler: (payload: unknown) => void) => void;
  close: () => Promise<void>;
  syncDeviceTime: () => Promise<unknown>;
  getContacts: () => Promise<MeshContact[]>;
  getWaitingMessages: () => Promise<Array<{ contactMessage?: { pubKeyPrefix?: Uint8Array; text?: string; senderTimestamp?: number } }>>;
  sendToRadioFrame: (frame: Uint8Array) => Promise<void>;
  setFloodScope: (key: Uint8Array) => Promise<unknown>;
  resetPath: (publicKey: Uint8Array) => Promise<unknown>;
  addOrUpdateContact: (
    publicKey: Uint8Array,
    type: number,
    flags: number,
    outPathLen: number,
    outPath: Uint8Array,
    advName: string,
    lastAdvert: number,
    advLat: number,
    advLon: number,
  ) => Promise<unknown>;
  sendCommandSendTxtMsg: (txtType: number, attempt: number, timestamp: number, publicKey: Uint8Array, text: string) => Promise<unknown>;
  sendTextMessage: (publicKey: Uint8Array, text: string) => Promise<unknown>;
  getStatus: (publicKey: Uint8Array, timeoutMs?: number) => Promise<{
    batt_milli_volts?: number;
    curr_tx_queue_len?: number;
    noise_floor?: number;
    last_rssi?: number;
    last_snr?: number;
    n_packets_sent?: number;
    n_packets_recv?: number;
    n_sent_flood?: number;
    n_sent_direct?: number;
    n_recv_flood?: number;
    n_recv_direct?: number;
    n_flood_dups?: number;
    n_direct_dups?: number;
    err_events?: number;
    n_recv_errors?: number | null;
    total_up_time_secs?: number;
    total_air_time_secs?: number;
    total_rx_air_time_secs?: number | null;
  } | null>;
  getTelemetry: (publicKey: Uint8Array, timeoutMs?: number) => Promise<{ lppSensorData?: Uint8Array } | null>;
  getNeighbours: (
    publicKey: Uint8Array,
    count?: number,
    offset?: number,
    orderBy?: number,
    pubKeyPrefixLength?: number,
  ) => Promise<{
    totalNeighboursCount: number;
    neighbours: { publicKeyPrefix: Uint8Array; heardSecondsAgo: number; snr: number }[];
  }>;
  login: (publicKey: Uint8Array, password: string, timeoutMs?: number) => Promise<unknown>;
  getSelfInfo: (timeoutMillis?: number) => Promise<{
    publicKey: Uint8Array;
    advLat: number;
    advLon: number;
    name: string;
    txPower: number;
    maxTxPower: number;
    radioFreq: number;
    radioBw: number;
    radioSf: number;
    radioCr: number;
  }>;
  setAdvertName: (name: string) => Promise<unknown>;
  setAdvertLatLong: (latitude: number, longitude: number) => Promise<unknown>;
  setTxPower: (txPower: number) => Promise<unknown>;
  setRadioParams: (freqHz: number, bwHz: number, sf: number, cr: number) => Promise<unknown>;
  sendFloodAdvert: () => Promise<unknown>;
  reboot: () => Promise<unknown>;
};

type MeshModule = {
  Constants: {
    PushCodes: { SendConfirmed: number; PathUpdated: number; MsgWaiting: number; TraceData: number; Advert: number; NewAdvert: number };
    ResponseCodes: { Sent: number; Err: number; Contact: number };
  };
  WebSerialConnection: { open: () => Promise<MeshConnection> };
  WebBleConnection: { open: () => Promise<MeshConnection> };
};

export type RadioEvents = {
  onDrop: () => void;
  onReturn: (publicKeyHex: string, hops: Hop[]) => void;
  onRegion: (name: string | null) => void;
  onText: (prefixHex: string, text: string, at?: number) => void;
  onTrace?: (readings: SnrReading[]) => void;
  onHeard?: (nodes: HeardNode[]) => void;
  /** SEND_CONFIRMED. The payload is only the ack hash. */
  onAck?: (crc: number) => void;
};

export type RepeaterHealth = {
  batteryV: number | null;
  noiseDbm: number | null;
  queue: number | null;
  snr: number | null;
  rssi: number | null;
  uptimeSec: number | null;
  txAirSec: number | null;
  rxAirSec: number | null;
  sent: number | null;
  recv: number | null;
  sentFlood: number | null;
  sentDirect: number | null;
  recvFlood: number | null;
  recvDirect: number | null;
  floodDups: number | null;
  directDups: number | null;
  errors: number | null;
  recvErrors: number | null;
  sensors: { label: string; value: string }[];
};

let active: { connection: MeshConnection; contacts: MeshContact[]; constants: MeshModule["Constants"] } | null = null;
let events: RadioEvents | null = null;
let pollTimer = 0;
let inflight = 0;
/** Contacts whose new path is still to be read. Several can change while the radio is busy. */
const pathsQueued = new Set<string>();
const GET_CONTACT_BY_KEY = 30;
let scopeMisses = 0;
let inboxQueued = false;
let inboxReady = false;
const idleWaiters = new Set<() => void>();
/** Path currently stored on the radio for a contact. "*" means no path (flood). */
const staged = new Map<string, string>();
/** Repeaters whose guest login succeeded on this link. A miss is forgotten so the next read tries again. */
const guestTried = new Set<string>();
/** Callers waiting for the one in-flight radio command to finish. Waking all of them at once lets two requests share the radio, and the companion then drops the first reply. */
const radioQueue: Array<{ grant: () => void; cancel: () => void }> = [];

function noteIdle() {
  if (inflight > 0 || pathsQueued.size > 0 || radioQueue.length > 0) return;
  for (const waiter of idleWaiters) waiter();
  idleWaiters.clear();
}

export function whenRadioIdle(): Promise<void> {
  if (inflight === 0 && pathsQueued.size === 0 && radioQueue.length === 0) return Promise.resolve();
  return new Promise((resolve) => idleWaiters.add(resolve));
}

/** Take the radio before the caller awaits. Two callers that both check "idle" and then await will otherwise send at the same time. */
function reserveRadio(): Promise<void> {
  if (inflight === 0 && pathsQueued.size === 0 && radioQueue.length === 0) {
    inflight += 1;
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    radioQueue.push({
      grant: () => {
        inflight += 1;
        resolve();
      },
      cancel: () => reject(new Error("Radio not linked")),
    });
  });
}

function withRadio<T>(work: () => Promise<T>): Promise<T> {
  return reserveRadio().then(() => {
    const run = work();
    return run.then(
      (value) => {
        finishFlight();
        return value;
      },
      (error: unknown) => {
        finishFlight();
        throw error;
      },
    );
  });
}

function finishFlight() {
  inflight = Math.max(0, inflight - 1);
  if (inflight > 0) return;
  const [key] = pathsQueued;
  if (key) {
    pathsQueued.delete(key);
    void refreshPath(key);
    return;
  }
  if (inboxQueued) {
    inboxQueued = false;
    void collectMessages();
    return;
  }
  const next = radioQueue.shift();
  if (next) {
    next.grant();
    return;
  }
  noteIdle();
}

export async function collectMessages(): Promise<void> {
  const current = active;
  if (!current || !inboxReady) return;
  if (inflight > 0) {
    inboxQueued = true;
    return;
  }
  inboxQueued = false;
  inflight += 1;
  try {
    const waiting = await current.connection.getWaitingMessages();
    for (const item of waiting) {
      const message = item.contactMessage;
      if (!message?.pubKeyPrefix || !message.text) continue;
      const sent = message.senderTimestamp ?? 0;
      const at = sent > 1_000_000_000 ? sent * 1000 : Date.now();
      events?.onText(hexOf(message.pubKeyPrefix), message.text, at);
    }
  } catch {
    // The queue stays on the radio. The next notice will try again.
  } finally {
    finishFlight();
  }
}

export function radioAvailable(): { usb: boolean; bluetooth: boolean } {
  if (typeof navigator === "undefined") return { usb: false, bluetooth: false };
  return { usb: "serial" in navigator, bluetooth: "bluetooth" in navigator };
}

const RADIO_KEY = "pathbook.radio";

type RadioMemory = { via: RadioVia };

export function rememberedRadio(): RadioMemory | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(RADIO_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RadioMemory;
    if (parsed.via !== "usb" && parsed.via !== "bluetooth") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function forgetRadio() {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(RADIO_KEY);
}

function rememberRadio(via: RadioVia) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(RADIO_KEY, JSON.stringify({ via }));
}

export function radioIsOpen(): boolean {
  return active !== null;
}

function hexOf(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function keyFromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

function degrees(raw: number | undefined): number | null {
  if (!raw) return null;
  return raw / 1_000_000;
}

function heard(contact: MeshContact): HeardNode {
  const hops = pathHopCount(contact.outPathLen);
  return {
    publicKeyHex: hexOf(contact.publicKey),
    type: contact.type,
    name: contact.advName.trim(),
    favorite: isFavorite(contact.flags ?? 0),
    hops: hops && hops > 0 ? decodePath(contact.outPathLen, contact.outPath) : [],
    direct: hops === 0,
    lat: degrees(contact.advLat),
    lon: degrees(contact.advLon),
  };
}

function hopsFrom(contact: MeshContact, contacts: MeshContact[]): Hop[] {
  return decodePath(contact.outPathLen, contact.outPath).map((hash) => {
    const match = contacts.find((item) => item.type === 2 && hexOf(item.publicKey).startsWith(hash));
    return { hash, name: match?.advName.trim() || hash };
  });
}

function pathMark(hops: Hop[], mode: "path" | "flood"): string {
  if (mode === "flood") return "*";
  if (hops.length === 0) return "0";
  return hops.map((hop) => hop.hash.toLowerCase()).join(",");
}

function waitUntilConnected(connection: MeshConnection): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("The radio did not answer.")), 8000);
    connection.once("connected", () => {
      window.clearTimeout(timer);
      resolve();
    });
  });
}

function stopPoll() {
  if (pollTimer) window.clearInterval(pollTimer);
  pollTimer = 0;
}

async function loadMesh(): Promise<MeshModule> {
  return (await import("@liamcottle/meshcore.js")) as unknown as MeshModule;
}

function readDefaultScope(connection: MeshConnection): Promise<{ ok: true; name: string | null } | { ok: false }> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      connection.off("rx", onRx);
      resolve({ ok: false });
    }, 3000);
    const onRx = (frame: unknown) => {
      if (!(frame instanceof Uint8Array)) return;
      const parsed = parseScopeFrame(frame);
      if (!parsed.handled) return;
      window.clearTimeout(timer);
      connection.off("rx", onRx);
      resolve({ ok: true, name: parsed.name });
    };
    connection.on("rx", onRx);
    void connection.sendToRadioFrame(new Uint8Array([0x40])).catch(() => {
      window.clearTimeout(timer);
      connection.off("rx", onRx);
      resolve({ ok: false });
    });
  });
}

function startPoll() {
  stopPoll();
  scopeMisses = 0;
  pollTimer = window.setInterval(() => {
    const current = active;
    if (!current || inflight > 0) return;
    inflight += 1;
    void readDefaultScope(current.connection)
      .then((scope) => {
        if (!scope.ok) {
          scopeMisses += 1;
          if (scopeMisses >= 2) stopPoll();
          return;
        }
        scopeMisses = 0;
        events?.onRegion(scope.name);
      })
      .finally(() => finishFlight());
  }, 20000);
}

export async function setRadioRegion(name: string): Promise<string> {
  const current = active;
  if (!current) throw new Error("Radio not linked");
  const region = name.trim().replace(/^#+/, "").toLowerCase();
  if (!region) throw new Error("Enter a region name.");
  const key = await regionTransportKey(region);
  try {
    await withRadio(async () => {
      if (!active) throw new Error("Radio not linked");
      await active.connection.sendToRadioFrame(scopeCommand(region, key));
      await active.connection.setFloodScope(key);
    });
  } catch (error) {
    if (error instanceof Error && error.message === "Radio not linked") throw error;
    throw new Error("The radio did not accept that region.");
  }
  events?.onRegion(region);
  return region;
}

function answered<T>(work: Promise<T>, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(label)), 4000);
    work.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      () => {
        window.clearTimeout(timer);
        reject(new Error(label));
      },
    );
  });
}

/** Write the companion setup, then reboot. The caller reconnects and reads it back. */
export async function applyRadioSetup(setup: RadioSetup): Promise<void> {
  const current = active;
  if (!current) throw new Error("Radio not linked");
  const connection = current.connection;
  await withRadio(async () => {
    if (!active) throw new Error("Radio not linked");
    await answered(connection.setAdvertName(setup.name), "The radio did not take the name.");
    if (setup.lat != null && setup.lon != null) {
      await answered(
        connection.setAdvertLatLong(Math.round(setup.lat * 1_000_000), Math.round(setup.lon * 1_000_000)),
        "The radio did not take the pin.",
      );
    }
    await answered(connection.setTxPower(setup.txPower), "The radio did not take the TX power.");
    const key = await regionTransportKey(setup.region);
    await connection.sendToRadioFrame(scopeCommand(setup.region, key));
    await answered(connection.setFloodScope(key), "The radio did not accept that region.");
    await answered(
      connection.setRadioParams(setup.freqHz, setup.bwHz, setup.sf, setup.cr),
      "The radio did not take the radio settings.",
    );
    events = null;
    void connection.reboot().catch(() => undefined);
    await new Promise((resolve) => window.setTimeout(resolve, 1200));
  });
  await closeRadio();
}

function readSelf(connection: MeshConnection): Promise<NonNullable<DeskFile["self"]>> {
  const blank = { name: "This radio", lat: null, lon: null, answered: false as const };
  return connection
    .getSelfInfo(5000)
    .then((info) => {
      const key = hexOf(info.publicKey).toLowerCase();
      const pin = parseSelfFrame(selfFrame(info.advLat, info.advLon, info.name, key));
      return {
      ...pin,
      publicKey: /^0+$/.test(key) ? pin.publicKey : key,
      answered: true as const,
      radio:
        info.radioFreq > 0
          ? {
              freqHz: info.radioFreq,
              bwHz: info.radioBw,
              sf: info.radioSf,
              cr: info.radioCr,
              txPower: info.txPower,
              maxTxPower: info.maxTxPower,
            }
          : undefined,
    };
    })
    .catch(() => readSelfFrame(connection).catch(() => blank));
}

function readSelfFrame(connection: MeshConnection): Promise<NonNullable<DeskFile["self"]>> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      connection.off("rx", onRx);
      reject(new Error("timeout"));
    }, 5000);
    const onRx = (frame: unknown) => {
      if (!(frame instanceof Uint8Array) || frame[0] !== 5) return;
      window.clearTimeout(timer);
      connection.off("rx", onRx);
      resolve(parseSelfFrame(frame));
    };
    connection.on("rx", onRx);
    const name = new TextEncoder().encode("pathbook");
    const request = new Uint8Array(8 + name.length);
    request[0] = 1;
    request[1] = 1;
    request.set(name, 8);
    void connection.sendToRadioFrame(request).catch(() => {
      window.clearTimeout(timer);
      connection.off("rx", onRx);
      reject(new Error("send"));
    });
  });
}

function selfFrame(latMicro: number, lonMicro: number, name: string, keyHex: string): Uint8Array {
  const named = new TextEncoder().encode(name || "");
  const bytes = new Uint8Array(58 + named.length);
  bytes[0] = 5;
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < 32; index += 1) {
    const byte = Number.parseInt(keyHex.slice(index * 2, index * 2 + 2), 16);
    bytes[4 + index] = Number.isFinite(byte) ? byte : 0;
  }
  view.setInt32(36, latMicro, true);
  view.setInt32(40, lonMicro, true);
  bytes.set(named, 58);
  return bytes;
}

export async function sendFloodAdvert(): Promise<void> {
  const current = active;
  if (!current) throw new Error("Radio not linked");
  try {
    await withRadio(async () => {
      if (!active) throw new Error("Radio not linked");
      await Promise.race([
        active.connection.sendFloodAdvert(),
        new Promise((_, reject) => {
          window.setTimeout(() => reject(new Error("The radio did not send the advert.")), 8000);
        }),
      ]);
    });
  } catch (error) {
    if (error instanceof Error && error.message === "The radio did not send the advert.") throw error;
    throw new Error("The radio did not send the advert.");
  }
}

let heardTimer = 0;

function scheduleHeardReload() {
  window.clearTimeout(heardTimer);
  heardTimer = window.setTimeout(() => {
    void reloadHeard();
  }, 1200);
}

async function reloadHeard(): Promise<void> {
  if (!active) return;
  await withRadio(async () => {
    const current = active;
    if (!current) return;
    try {
      const contacts = await Promise.race([
        current.connection.getContacts(),
        new Promise<MeshContact[]>((_, reject) => {
          window.setTimeout(() => reject(new Error("contacts")), 8000);
        }),
      ]);
      if (!active) return;
      active.contacts = contacts;
      events?.onHeard?.(contacts.map(heard));
    } catch {
      // The next advert will try again.
    }
  });
}

function advertContact(payload: unknown): MeshContact | null {
  const node = payload as Partial<MeshContact> | null;
  if (!node?.publicKey || typeof node.type !== "number" || typeof node.advName !== "string" || !node.outPath) return null;
  return {
    publicKey: node.publicKey,
    type: node.type,
    flags: node.flags ?? 0,
    advName: node.advName,
    outPathLen: node.outPathLen ?? 0xff,
    outPath: node.outPath,
    advLat: node.advLat,
    advLon: node.advLon,
    lastAdvert: node.lastAdvert,
  };
}

async function storeHeard(contact: MeshContact): Promise<void> {
  if (!active) return;
  await withRadio(async () => {
    const current = active;
    if (!current) return;
    try {
      await Promise.race([
        current.connection.addOrUpdateContact(
          contact.publicKey,
          contact.type,
          contact.flags ?? 0,
          contact.outPathLen < 0 ? 0xff : contact.outPathLen,
          contact.outPath.length === 64 ? contact.outPath : new Uint8Array(64),
          contact.advName.slice(0, 31),
          contact.lastAdvert ?? 0,
          contact.advLat ?? 0,
          contact.advLon ?? 0,
        ),
        new Promise((_, reject) => {
          window.setTimeout(() => reject(new Error("store")), 4000);
        }),
      ]);
    } catch {
      // The app still has the node. The radio's contact table may be full.
    }
  });
}

export async function refreshRadioSelf(): Promise<NonNullable<DeskFile["self"]>> {
  if (!active) throw new Error("Radio not linked");
  return withRadio(async () => {
    if (!active) throw new Error("Radio not linked");
    return readSelf(active.connection);
  });
}

function cancelled(error: unknown): boolean {
  return error instanceof DOMException && (error.name === "NotFoundError" || error.name === "AbortError");
}

type GrantedPort = {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open: (options: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
};

function within(ms: number, work: Promise<unknown>): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("timeout")), ms);
    work.then(
      () => {
        window.clearTimeout(timer);
        resolve();
      },
      (error: unknown) => {
        window.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function openGrantedSerial(): Promise<MeshConnection | null> {
  const serial = (navigator as Navigator & { serial?: { getPorts?: () => Promise<GrantedPort[]> } }).serial;
  if (!serial?.getPorts) return null;
  const ports = await serial.getPorts();
  if (ports.length === 0) return null;
  const mod = (await import("@liamcottle/meshcore.js/src/connection/web_serial_connection.js")) as {
    default: new (port: GrantedPort) => MeshConnection;
  };
  for (const port of ports) {
    try {
      if (port.readable || port.writable) await within(1500, port.close()).catch(() => undefined);
      await within(4000, port.open({ baudRate: 115200 }));
      return new mod.default(port);
    } catch {
      continue;
    }
  }
  return null;
}

async function openGrantedBluetooth(): Promise<MeshConnection | null> {
  const bluetooth = (navigator as Navigator & { bluetooth?: { getDevices?: () => Promise<unknown[]> } }).bluetooth;
  if (!bluetooth?.getDevices) return null;
  const devices = await bluetooth.getDevices();
  const device = devices[0];
  if (!device) return null;
  const mod = (await import("@liamcottle/meshcore.js/src/connection/web_ble_connection.js")) as {
    default: new (device: unknown) => MeshConnection;
  };
  return new mod.default(device);
}

export async function openRadio(via: RadioVia, handlers: RadioEvents, restore = false): Promise<DeskFile> {
  const available = radioAvailable();
  if (via === "usb" && !available.usb) throw new Error("This browser has no USB serial. Use Chrome on this computer.");
  if (via === "bluetooth" && !available.bluetooth) throw new Error("This browser has no Bluetooth. Use Chrome on this computer.");
  await closeRadio();
  const mesh = await loadMesh();
  let connection: MeshConnection | null = null;
  if (restore) {
    connection = via === "usb" ? await openGrantedSerial() : await openGrantedBluetooth();
    if (!connection) throw new Error("No granted radio");
  } else {
    try {
      const opened = via === "usb" ? await mesh.WebSerialConnection.open() : await mesh.WebBleConnection.open();
      connection = (opened as MeshConnection | null) ?? null;
      if (!connection) throw new Error("No radio selected");
    } catch (error) {
      if (error instanceof Error && error.message === "No radio selected") throw error;
      if (cancelled(error)) throw new Error("No radio selected");
      throw new Error("The browser blocked the radio. Open this page in Chrome and try again.");
    }
  }
  await waitUntilConnected(connection);
  await connection.syncDeviceTime().catch(() => undefined);
  const contacts = await Promise.race([
    connection.getContacts(),
    new Promise<MeshContact[]>((_, reject) => {
      window.setTimeout(() => reject(new Error("The radio did not send its contacts.")), 12000);
    }),
  ]);
  active = { connection, contacts, constants: mesh.Constants };
  events = handlers;
  staged.clear();
  for (const contact of contacts) {
    if (contact.type !== 1) continue;
    const count = pathHopCount(contact.outPathLen);
    const hops = count != null && count > 0 ? hopsFrom(contact, contacts) : [];
    staged.set(hexOf(contact.publicKey).toLowerCase(), pathMark(hops, count == null ? "flood" : "path"));
  }
  rememberRadio(via);
  connection.on("disconnected", () => {
    stopPoll();
    active = null;
    events?.onDrop();
  });
  connection.on(mesh.Constants.PushCodes.PathUpdated, (payload: unknown) => {
    const publicKey = (payload as { publicKey?: Uint8Array }).publicKey;
    if (!publicKey || !active) return;
    const hex = hexOf(publicKey);
    void refreshPath(hex);
  });
  connection.on(mesh.Constants.PushCodes.SendConfirmed, (payload: unknown) => {
    const code = typeof payload === "object" && payload && "ackCode" in payload ? Number((payload as { ackCode: number }).ackCode) : null;
    if (code == null || Number.isNaN(code)) return;
    events?.onAck?.(code >>> 0);
  });
  connection.on(mesh.Constants.PushCodes.MsgWaiting, () => {
    void collectMessages();
  });
  connection.on(mesh.Constants.PushCodes.TraceData, (payload: unknown) => {
    const frame = payload as { pathHashes?: Uint8Array; pathSnrs?: Uint8Array };
    if (!frame.pathHashes || !frame.pathSnrs) return;
    const hashes: string[] = [];
    for (const byte of frame.pathHashes) hashes.push(byte.toString(16).padStart(2, "0"));
    events?.onTrace?.(readingsFrom(hashes, frame.pathSnrs));
  });
  connection.on(mesh.Constants.PushCodes.Advert, () => {
    scheduleHeardReload();
  });
  connection.on(mesh.Constants.PushCodes.NewAdvert, (payload: unknown) => {
    const contact = advertContact(payload);
    if (!contact || !active) return;
    const key = hexOf(contact.publicKey).toLowerCase();
    const existing = active.contacts.findIndex((item) => hexOf(item.publicKey).toLowerCase() === key);
    if (existing >= 0) active.contacts[existing] = contact;
    else active.contacts.push(contact);
    events?.onHeard?.([heard(contact)]);
    void storeHeard(contact);
  });
  const desk = deskFromRadio(contacts.map(heard), "Pocket");
  desk.self = await readSelf(connection);
  const scope = await readDefaultScope(connection);
  if (scope.ok) desk.trafficRegion = scope.name ?? "";
  startPoll();
  return desk;
}

/** One contact, straight from the radio. Null when it does not answer or does not have it. */
function readContact(connection: MeshConnection, constants: MeshModule["Constants"], publicKeyHex: string): Promise<MeshContact | null> {
  return new Promise((resolve) => {
    const finish = (contact: MeshContact | null) => {
      window.clearTimeout(timer);
      connection.off(constants.ResponseCodes.Contact, onContact);
      connection.off(constants.ResponseCodes.Err, onErr);
      resolve(contact);
    };
    const onContact = (payload: unknown) => {
      const contact = payload as MeshContact;
      if (hexOf(contact.publicKey).toLowerCase() === publicKeyHex) finish(contact);
    };
    const onErr = () => finish(null);
    const timer = window.setTimeout(() => finish(null), 3000);
    connection.on(constants.ResponseCodes.Contact, onContact);
    connection.on(constants.ResponseCodes.Err, onErr);
    const frame = new Uint8Array(33);
    frame[0] = GET_CONTACT_BY_KEY;
    frame.set(keyFromHex(publicKeyHex), 1);
    void connection.sendToRadioFrame(frame).catch(() => finish(null));
  });
}

/** Every contact, for firmware that cannot be asked for one. */
function readContactFromList(connection: MeshConnection, publicKeyHex: string): Promise<MeshContact | null> {
  return Promise.race([
    connection.getContacts().then((contacts) => contacts.find((item) => hexOf(item.publicKey).toLowerCase() === publicKeyHex) ?? null),
    new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 12000)),
  ]);
}

async function refreshPath(publicKeyHex: string) {
  const current = active;
  if (!current) return;
  const key = publicKeyHex.toLowerCase();
  // The radio changed this path itself, so what we last wrote no longer says what it holds.
  staged.delete(key);
  if (inflight > 0) {
    pathsQueued.add(key);
    return;
  }
  inflight += 1;
  try {
    const contact = (await readContact(current.connection, current.constants, key)) ?? (await readContactFromList(current.connection, key));
    if (!contact || active !== current) return;
    const index = current.contacts.findIndex((item) => hexOf(item.publicKey).toLowerCase() === key);
    if (index >= 0) current.contacts[index] = contact;
    else current.contacts.push(contact);
    const count = pathHopCount(contact.outPathLen);
    if (count == null) return;
    const hops = count === 0 ? [] : hopsFrom(contact, current.contacts);
    staged.set(key, pathMark(hops, "path"));
    events?.onReturn(key, hops);
  } catch {
    // The path is still on the radio. The next return will read it.
  } finally {
    finishFlight();
  }
}

export function releaseInbox() {
  inboxReady = true;
  void collectMessages();
}

export function hashModeFromReply(text: string): 0 | 1 | 2 | null {
  const trimmed = text.trim();
  if (trimmed === "0" || trimmed === "1" || trimmed === "2") return Number(trimmed) as 0 | 1 | 2;
  const match = trimmed.match(/path\.hash\.mode[^\d]*([012])\b/);
  if (!match) return null;
  return Number(match[1]) as 0 | 1 | 2;
}

function asFrame(payload: unknown): Uint8Array | null {
  if (payload instanceof Uint8Array) return payload;
  if (Array.isArray(payload)) return Uint8Array.from(payload as number[]);
  return null;
}

function waitForFrame(connection: MeshConnection, match: (frame: Uint8Array) => boolean, timeoutMs = 4000): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const seen: number[] = [];
    let timer = 0;
    const finish = (run: () => void) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      connection.off("rx", onRx);
      run();
    };
    const onRx = (payload: unknown) => {
      const frame = asFrame(payload);
      if (!frame || frame.length === 0) return;
      const code = frame[0] ?? 0;
      if (!seen.includes(code)) seen.push(code);
      if (!match(frame)) return;
      finish(() => resolve(frame));
    };
    timer = window.setTimeout(() => {
      finish(() => reject(new Error(seen.length ? `The radio did not answer (saw ${seen.join(", ")}).` : "The radio did not answer.")));
    }, timeoutMs);
    connection.on("rx", onRx);
  });
}

/** The hash size this companion stamps on messages it sends. Null if the firmware is too old to say. */
export async function readPathHashMode(): Promise<0 | 1 | 2 | null> {
  if (!active) throw new Error("Radio not linked");
  return withRadio(async () => {
    const connection = active?.connection;
    if (!connection) throw new Error("Radio not linked");
    const pending = waitForFrame(connection, (frame) => frame[0] === 13);
    await connection.sendToRadioFrame(new Uint8Array([22, 10]));
    const frame = await pending;
    if (frame.length < 82) return null;
    const mode = frame[81] ?? 0;
    return mode === 1 || mode === 2 ? mode : 0;
  });
}

/** mode 0 is 1 byte, 1 is 2 bytes, 2 is 3 bytes. */
export async function setPathHashMode(mode: 0 | 1 | 2): Promise<void> {
  if (!active) throw new Error("Radio not linked");
  await withRadio(async () => {
    const connection = active?.connection;
    if (!connection) throw new Error("Radio not linked");
    const pending = waitForFrame(connection, (frame) => frame[0] === 0 || frame[0] === 1);
    await connection.sendToRadioFrame(new Uint8Array([61, 0, mode]));
    const frame = await pending;
    if (frame[0] === 1) {
      const code = frame[1] ?? 0;
      throw new Error(code === 1 ? "This firmware cannot change the hash size." : `The radio rejected the hash size (${code}).`);
    }
  });
}

/** Sends one companion CLI line. The library has no command for this. */
export async function runRadioCli(line: string): Promise<string> {
  const command = line.trim();
  if (!command) throw new Error("Empty command");
  if (!active) throw new Error("Radio not linked");
  return withRadio(async () => {
    const connection = active?.connection;
    if (!connection) throw new Error("Radio not linked");
    const bytes = new TextEncoder().encode(command);
    const frame = new Uint8Array(bytes.length + 2);
    frame[0] = 66;
    frame.set(bytes, 1);
    const pending = waitForFrame(connection, (item) => item[0] === 29 || item[0] === 1);
    await connection.sendToRadioFrame(frame);
    const reply = await pending;
    if (reply[0] === 1) {
      const code = reply[1] ?? 0;
      throw new Error(code === 1 ? "This firmware has no command line." : `The radio rejected that command (${code}).`);
    }
    return new TextDecoder().decode(reply.subarray(1)).replace(/\0+$/, "");
  });
}

export async function closeRadio() {
  stopPoll();
  inboxReady = false;
  staged.clear();
  pathsQueued.clear();
  guestTried.clear();
  const waiting = radioQueue.splice(0);
  for (const waiter of waiting) waiter.cancel();
  const current = active;
  active = null;
  events = null;
  if (!current) return;
  await Promise.race([current.connection.close(), new Promise((resolve) => window.setTimeout(resolve, 1500))]);
}

function healthFrom(
  status: {
    batt_milli_volts?: number;
    curr_tx_queue_len?: number;
    noise_floor?: number;
    last_rssi?: number;
    last_snr?: number;
    n_packets_sent?: number;
    n_packets_recv?: number;
    n_sent_flood?: number;
    n_sent_direct?: number;
    n_recv_flood?: number;
    n_recv_direct?: number;
    n_flood_dups?: number;
    n_direct_dups?: number;
    err_events?: number;
    n_recv_errors?: number | null;
    total_up_time_secs?: number;
    total_air_time_secs?: number;
    total_rx_air_time_secs?: number | null;
  } | null,
  sensors: { label: string; value: string }[],
): RepeaterHealth {
  const battery = status?.batt_milli_volts != null ? status.batt_milli_volts / 1000 : null;
  return {
    batteryV: battery && battery > 0 ? battery : null,
    noiseDbm: status?.noise_floor ?? null,
    queue: status?.curr_tx_queue_len ?? null,
    snr: status?.last_snr != null ? status.last_snr / 4 : null,
    rssi: status?.last_rssi ?? null,
    uptimeSec: status?.total_up_time_secs ?? null,
    txAirSec: status?.total_air_time_secs ?? null,
    rxAirSec: status?.total_rx_air_time_secs ?? null,
    sent: status?.n_packets_sent ?? null,
    recv: status?.n_packets_recv ?? null,
    sentFlood: status?.n_sent_flood ?? null,
    sentDirect: status?.n_sent_direct ?? null,
    recvFlood: status?.n_recv_flood ?? null,
    recvDirect: status?.n_recv_direct ?? null,
    floodDups: status?.n_flood_dups ?? null,
    directDups: status?.n_direct_dups ?? null,
    errors: status?.err_events ?? null,
    recvErrors: status?.n_recv_errors ?? null,
    sensors,
  };
}

export type RadioNeighbor = {
  prefix: string;
  heardSecondsAgo: number;
  snr: number;
};

/** A repeater answers status only for a radio already on its client list. An empty password is the stock guest login. */
async function admitRepeater(keyHex: string, publicKey: Uint8Array): Promise<void> {
  if (guestTried.has(keyHex)) return;
  const connection = active?.connection;
  if (!connection) return;
  try {
    await connection.login(publicKey, "", 8000);
    guestTried.add(keyHex);
  } catch {
    // A lost login is tried on the next read. A repeater that already lists this radio still answers status.
  }
}

/** A stored zero-hop path never reaches a repeater that is not next to this radio. Flood once so it can answer. */
async function reviveDirectPath(keyHex: string): Promise<boolean> {
  const current = active;
  if (!current) return false;
  const contact = current.contacts.find((item) => hexOf(item.publicKey).toLowerCase() === keyHex);
  if (!contact || !refloodDirectMiss(contact.outPathLen)) return false;
  await current.connection.resetPath(contact.publicKey);
  contact.outPathLen = 0xff;
  staged.set(keyHex, pathMark([], "flood"));
  guestTried.delete(keyHex);
  return true;
}

/** Make sure the repeater is stored. An unknown path stays a flood. Writing zero hops would drop every repeater that is not adjacent. */
async function ensureKnownPath(publicKeyHex: string): Promise<void> {
  const current = active;
  if (!current) return;
  const key = publicKeyHex.toLowerCase();
  let contact = current.contacts.find((item) => hexOf(item.publicKey).toLowerCase() === key);
  if (!contact) {
    const contacts = await current.connection.getContacts().catch(() => current.contacts);
    current.contacts = contacts;
    contact = current.contacts.find((item) => hexOf(item.publicKey).toLowerCase() === key);
  }
  if (pathLenToInstall(contact ? contact.outPathLen : null) == null) return;
  const pub = keyFromHex(key);
  if (pub.length !== 32) return;
  const packed = packPath([]);
  await current.connection.addOrUpdateContact(pub, 2, 0, packed.len, packed.bytes, "Repeater", 0, 0, 0);
  current.contacts.push({
    publicKey: pub,
    type: 2,
    flags: 0,
    advName: "Repeater",
    outPathLen: packed.len,
    outPath: packed.bytes,
    lastAdvert: 0,
    advLat: 0,
    advLon: 0,
  });
  staged.set(key, pathMark([], "flood"));
}

function mapNeighbours(
  neighbours: { publicKeyPrefix: Uint8Array; heardSecondsAgo: number; snr: number }[],
): RadioNeighbor[] {
  return neighbours.map((neighbour) => ({
    prefix: hexOf(neighbour.publicKeyPrefix).toLowerCase(),
    heardSecondsAgo: neighbour.heardSecondsAgo,
    snr: neighbour.snr,
  }));
}

/** Strongest neighbors first. One reply holds about ten; the rest of the table follows by offset. */
export async function readNeighbours(publicKeyHex: string): Promise<{ total: number; neighbours: RadioNeighbor[] }> {
  if (!active) throw new Error("Radio not linked");
  try {
    return await withRadio(async () => {
      const current = active;
      if (!current) throw new Error("Radio not linked");
      await ensureKnownPath(publicKeyHex);
      const keyHex = publicKeyHex.toLowerCase();
      const key = keyFromHex(publicKeyHex);
      await admitRepeater(keyHex, key);
      const ask = (offset: number) =>
        current.connection.getNeighbours(key, NEIGHBOUR_REQUEST_COUNT, offset, NEIGHBOUR_ORDER_STRONGEST, NEIGHBOUR_PREFIX_LEN);
      let result;
      try {
        result = await ask(0);
      } catch (error) {
        if (!(await reviveDirectPath(keyHex))) {
          guestTried.delete(keyHex);
          throw error;
        }
        await admitRepeater(keyHex, key);
        try {
          result = await ask(0);
        } catch (again) {
          guestTried.delete(keyHex);
          throw again;
        }
      }
      let step = foldNeighbourPage(
        { neighbours: [], offset: 0, pages: 0 },
        { total: result.totalNeighboursCount, neighbours: mapNeighbours(result.neighbours) },
      );
      while (step.offset != null) {
        try {
          result = await ask(step.offset);
        } catch {
          break;
        }
        step = foldNeighbourPage(
          { neighbours: step.neighbours, offset: step.offset, pages: step.pages },
          { total: result.totalNeighboursCount, neighbours: mapNeighbours(result.neighbours) },
        );
      }
      return { total: step.total, neighbours: step.neighbours };
    });
  } catch (error) {
    if (error instanceof Error && error.message === "Radio not linked") throw error;
    throw new Error("This repeater did not send a neighbor list.");
  }
}

export async function readRepeater(publicKeyHex: string): Promise<RepeaterHealth> {
  if (!active) throw new Error("Radio not linked");
  return withRadio(async () => {
    const current = active;
    if (!current) throw new Error("Radio not linked");
    const key = keyFromHex(publicKeyHex);
    const keyHex = publicKeyHex.toLowerCase();
    await ensureKnownPath(publicKeyHex);
    await admitRepeater(keyHex, key);
    let status = await current.connection.getStatus(key, 8000).catch(() => null);
    if (!status && (await reviveDirectPath(keyHex))) {
      await admitRepeater(keyHex, key);
      status = await current.connection.getStatus(key, 8000).catch(() => null);
    }
    // A status miss means the guest login may not have stuck (lost reply, or the repeater rebooted).
    if (!status) guestTried.delete(keyHex);
    const telem = await current.connection.getTelemetry(key, 8000).catch(() => null);
    const sensors = parseLpp(telem?.lppSensorData ?? new Uint8Array());
    if (!status && sensors.length === 0) throw new Error("The repeater did not answer.");
    return healthFrom(status, sensors);
  });
}

/** Store a contact or repeater on the linked radio. A favorite is starred there too. */
export async function saveContactOnRadio(
  publicKeyHex: string,
  kind: "contact" | "repeater",
  name: string,
  favorite: boolean,
): Promise<void> {
  if (!active) throw new Error("Radio not linked");
  const keyHex = publicKeyHex.toLowerCase();
  try {
    await withRadio(async () => {
      const current = active;
      if (!current) throw new Error("Radio not linked");
      const contacts = await current.connection.getContacts().catch(() => current.contacts);
      current.contacts = contacts;
      const existing = current.contacts.find((item) => hexOf(item.publicKey).toLowerCase() === keyHex);
      const flags = favorite ? (existing?.flags ?? 0) | FAVORITE_FLAG : (existing?.flags ?? 0) & ~FAVORITE_FLAG;
      const outPath = existing?.outPath?.length === 64 ? existing.outPath : new Uint8Array(64);
      const outPathLen = existing == null ? 0xff : existing.outPathLen < 0 ? 0xff : existing.outPathLen;
      await Promise.race([
        current.connection.addOrUpdateContact(
          keyFromHex(keyHex),
          kind === "repeater" ? 2 : 1,
          flags,
          outPathLen,
          outPath,
          (existing?.advName || name).slice(0, 31),
          existing?.lastAdvert ?? 0,
          existing?.advLat ?? 0,
          existing?.advLon ?? 0,
        ),
        new Promise((_, reject) => {
          window.setTimeout(() => reject(new Error("The radio did not store that contact.")), 4000);
        }),
      ]);
      if (existing) {
        existing.flags = flags;
        existing.type = kind === "repeater" ? 2 : 1;
        existing.outPathLen = outPathLen;
      } else {
        current.contacts.push({
          publicKey: keyFromHex(keyHex),
          type: kind === "repeater" ? 2 : 1,
          flags,
          advName: name.slice(0, 31),
          outPathLen,
          outPath,
          lastAdvert: 0,
          advLat: 0,
          advLon: 0,
        });
      }
    });
  } catch (error) {
    if (error instanceof Error && error.message === "Radio not linked") throw error;
    throw new Error("The radio did not store that contact.");
  }
}
/** Caller already holds the radio. A matching path is left as it is. */
async function stageLocked(publicKeyHex: string, hops: Hop[], mode: "path" | "flood"): Promise<void> {
  const key = publicKeyHex.toLowerCase();
  const mark = pathMark(hops, mode);
  const current = active;
  if (!current) throw new Error("Radio not linked");
  if (staged.get(key) === mark) return;
  const contact = current.contacts.find((item) => hexOf(item.publicKey).toLowerCase() === key);
  if (!contact) throw new Error("That contact is not on the radio");
  if (mode === "flood") {
    await current.connection.resetPath(contact.publicKey);
    contact.outPathLen = 0xff;
  } else if (hops.length === 0) {
    const packed = packPath([], true);
    await current.connection.addOrUpdateContact(
      contact.publicKey,
      contact.type,
      contact.flags ?? 0,
      packed.len,
      packed.bytes,
      contact.advName.slice(0, 31),
      contact.lastAdvert ?? 0,
      contact.advLat ?? 0,
      contact.advLon ?? 0,
    );
    contact.outPathLen = 0;
  } else {
    const packed = packPath(hops);
    contact.outPathLen = packed.len;
    contact.outPath = packed.bytes;
    await current.connection.addOrUpdateContact(
      contact.publicKey,
      contact.type,
      contact.flags ?? 0,
      packed.len,
      packed.bytes,
      contact.advName,
      contact.lastAdvert ?? 0,
      contact.advLat ?? 0,
      contact.advLon ?? 0,
    );
  }
  staged.set(key, mark);
}

export async function stageContactPath(publicKeyHex: string, hops: Hop[], mode: "path" | "flood" = "path"): Promise<void> {
  const key = publicKeyHex.toLowerCase();
  const mark = pathMark(hops, mode);
  if (staged.get(key) === mark) return;
  if (!active) throw new Error("Radio not linked");
  if (!active.contacts.some((item) => hexOf(item.publicKey).toLowerCase() === key)) throw new Error("That contact is not on the radio");
  await withRadio(async () => {
    await stageLocked(publicKeyHex, hops, mode);
  });
}

export type SendAccept =
  | { status: "sent"; flooded: boolean; ackCrc: number | null; estTimeout: number }
  | { status: "full" }
  | { status: "rejected" };

/** Stage the path and wait until the radio accepts the text. The ack arrives later. */
export async function sendOnRadio(
  publicKeyHex: string,
  hops: Hop[],
  text: string,
  options?: { attempt?: number; timestamp?: number; mode?: "path" | "flood" },
): Promise<SendAccept> {
  const current = active;
  if (!current) throw new Error("Radio not linked");
  const contact = current.contacts.find((item) => hexOf(item.publicKey).toLowerCase() === publicKeyHex.toLowerCase());
  if (!contact) throw new Error("That contact is not on the radio");
  const mode = options?.mode ?? "path";
  return withRadio(async () => {
    if (!active) throw new Error("Radio not linked");
    const live = active.contacts.find((item) => hexOf(item.publicKey).toLowerCase() === publicKeyHex.toLowerCase());
    if (!live) throw new Error("That contact is not on the radio");
    await stageLocked(publicKeyHex, hops, mode);
    const connection = active.connection;
    const codes = active.constants;
    return await new Promise<SendAccept>((resolve) => {
      let settled = false;
      let timer = 0;
      const finish = (result: SendAccept) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        connection.off(codes.ResponseCodes.Sent, onSent);
        connection.off(codes.ResponseCodes.Err, onErr);
        resolve(result);
      };
      const onSent = (payload: unknown) => {
        const sent = (payload ?? {}) as { result?: number; estTimeout?: number; expectedAckCrc?: number };
        const ackCrc = typeof sent.expectedAckCrc === "number" ? sent.expectedAckCrc >>> 0 : null;
        finish({
          status: "sent",
          flooded: sent.result === 1,
          ackCrc,
          estTimeout: typeof sent.estTimeout === "number" ? sent.estTimeout : 0,
        });
      };
      const onErr = (payload: unknown) => {
        const code = typeof payload === "object" && payload && "errCode" in payload ? Number((payload as { errCode: number }).errCode) : null;
        finish(code === 3 ? { status: "full" } : { status: "rejected" });
      };
      connection.on(codes.ResponseCodes.Sent, onSent);
      connection.on(codes.ResponseCodes.Err, onErr);
      timer = window.setTimeout(() => finish({ status: "rejected" }), 8000);
      const attempt = (options?.attempt ?? 0) & 3;
      const timestamp = options?.timestamp ?? Math.floor(Date.now() / 1000);
      void connection.sendCommandSendTxtMsg(0, attempt, timestamp, live.publicKey, text).catch(() => finish({ status: "rejected" }));
    });
  });
}

export type TraceOutcome =
  | { ok: true; snrs: number[]; readings: { hash: string; snr: number }[] }
  | { ok: false; reason: string };

export async function traceRoute(outbound: string[]): Promise<TraceOutcome> {
  const current = active;
  if (!current) return { ok: false, reason: "radio not linked" };
  const path = traceBytes(outbound);
  if (path.length === 0) return { ok: false, reason: "empty path" };
  const tag = Math.floor(Math.random() * 0x7fffffff);
  const frame = new Uint8Array(10 + path.length);
  const view = new DataView(frame.buffer);
  frame[0] = 36;
  view.setUint32(1, tag, true);
  view.setUint32(5, 0, true);
  frame.set(path, 10);
  return withRadio(async () => {
    if (!active) return { ok: false, reason: "radio not linked" };
    const connection = active.connection;
    const codes = active.constants;
    return new Promise<TraceOutcome>((resolve) => {
      let settled = false;
      let timer = 0;
      const finish = (outcome: TraceOutcome) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        connection.off(codes.ResponseCodes.Sent, onSent);
        connection.off(codes.ResponseCodes.Err, onErr);
        connection.off(codes.PushCodes.TraceData, onTrace);
        resolve(outcome);
      };
      const onSent = (payload: unknown) => {
        const estimate = (payload as { estTimeout?: number })?.estTimeout ?? 0;
        const wait = Math.max(estimate > 1000 ? estimate : estimate > 0 ? estimate * 1000 : 0, 10000 + roundTrip(outbound).length * 6000);
        window.clearTimeout(timer);
        timer = window.setTimeout(() => finish({ ok: false, reason: "timed out" }), wait);
      };
      const onErr = () => finish({ ok: false, reason: "the radio refused it" });
      const onTrace = (payload: unknown) => {
        const response = payload as { tag?: number; pathSnrs?: Uint8Array };
        if (response.tag !== tag) return;
        const raw = response.pathSnrs ?? new Uint8Array();
        finish({ ok: true, snrs: outboundSnrs(outbound.length, raw), readings: readingsFrom(roundTrip(outbound), raw) });
      };
      timer = window.setTimeout(() => finish({ ok: false, reason: "the radio did not accept it" }), 8000);
      connection.on(codes.ResponseCodes.Sent, onSent);
      connection.on(codes.ResponseCodes.Err, onErr);
      connection.on(codes.PushCodes.TraceData, onTrace);
      void connection.sendToRadioFrame(frame).catch(() => finish({ ok: false, reason: "the radio did not accept it" }));
    });
  });
}

export async function clearContactPath(publicKeyHex: string): Promise<void> {
  const key = publicKeyHex.toLowerCase();
  if (!active) throw new Error("Radio not linked");
  await withRadio(async () => {
    const current = active;
    if (!current) throw new Error("Radio not linked");
    const known = current.contacts.find((item) => hexOf(item.publicKey).toLowerCase() === key);
    if (!known) throw new Error("That contact is not on the radio");
    // Always ask. What we last staged can be wrong if a path change was missed.
    staged.delete(key);
    await answered(current.connection.resetPath(known.publicKey), "The radio did not clear its path.");
    const contact = (await readContact(current.connection, current.constants, key)) ?? (await readContactFromList(current.connection, key).catch(() => null));
    if (!contact) throw new Error("The radio took the reset, but its path could not be checked.");
    known.outPathLen = contact.outPathLen;
    known.outPath = contact.outPath;
    // Length 0 is a zero-hop send. Unknown (0xFF) is what the firmware floods.
    if (pathHopCount(contact.outPathLen) != null) throw new Error("The radio still has a path for this contact.");
    staged.set(key, pathMark([], "flood"));
  });
}

export async function floodContact(publicKeyHex: string): Promise<void> {
  const current = active;
  if (!current) throw new Error("Radio not linked");
  const key = publicKeyHex.toLowerCase();
  let contact = current.contacts.find((item) => hexOf(item.publicKey).toLowerCase() === key);
  if (!contact) {
    await saveContactOnRadio(publicKeyHex, "contact", publicKeyHex.slice(0, 8), false);
    contact = active?.contacts.find((item) => hexOf(item.publicKey).toLowerCase() === key);
  }
  if (!contact) throw new Error("That contact is not on the radio");
  const known = contact;
  try {
    await withRadio(async () => {
      if (!active) throw new Error("Radio not linked");
      const live = active.contacts.find((item) => hexOf(item.publicKey).toLowerCase() === key) ?? known;
      // Reset and send under one lock. A zero-hop path here would probe direct, not flood.
      if (pathHopCount(live.outPathLen) != null) {
        await active.connection.resetPath(live.publicKey);
        live.outPathLen = 0xff;
      }
      staged.set(key, pathMark([], "flood"));
      await Promise.race([
        active.connection.sendTextMessage(live.publicKey, "."),
        new Promise((_, reject) => {
          window.setTimeout(() => reject(new Error("The radio did not send the flood.")), 8000);
        }),
      ]);
    });
  } catch (error) {
    if (error instanceof Error && error.message === "The radio did not send the flood.") throw error;
    if (error instanceof Error && error.message === "Radio not linked") throw error;
    if (error instanceof Error && error.message === "That contact is not on the radio") throw error;
    throw new Error("The radio did not send the flood.");
  }
}
