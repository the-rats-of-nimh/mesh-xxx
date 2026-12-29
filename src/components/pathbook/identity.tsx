import { useEffect, useRef, useState, type FormEvent } from "react";
import { Clipboard, MapPin, Megaphone, Save } from "lucide-react";
import { PictureField, cropDialogEvent, useAvatar } from "@/components/pathbook/avatar";
import { Button, lit, litIcon } from "@/components/ui/button";
import { ME_AVATAR } from "@/lib/pathbook/avatars";
import { DEFAULT_BUBBLE, bubblePaint, normalizeBubble } from "@/lib/pathbook/bubble";
import { describeRadio } from "@/lib/radio/self";
import { useDesk } from "@/lib/pathbook/store";
import { cn } from "@/lib/utils";

function num(value: string): number | null {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  return parsed;
}

function copySelection(text: string): boolean {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.focus();
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

export function YouButton() {
  const open = useDesk((state) => state.placing === "you");
  const photo = useAvatar(ME_AVATAR);
  const [shown, setShown] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!shown) return;
    const dismiss = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node) || root.current?.contains(target) || cropDialogEvent(target)) return;
      setShown(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [shown]);
  return (
    <div className="relative" ref={root}>
      <button
        type="button"
        aria-expanded={shown}
        aria-label="Me"
        onClick={() => setShown((value) => !value)}
        className={cn(
          "size-11 overflow-hidden rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          shown || open ? "ring-2 ring-foreground/40" : "",
        )}
      >
        {photo ? (
          <img src={photo} alt="" className="size-11 rounded-full object-cover" />
        ) : (
          <span className="block size-11 rounded-full bg-muted" />
        )}
      </button>
      {shown ? <YouPanel onClose={() => setShown(false)} /> : null}
    </div>
  );
}

function YouPanel({ onClose }: { onClose: () => void }) {
  const desk = useDesk((state) => state.desk);
  const linked = useDesk((state) => state.radio.phase === "linked");
  const setUser = useDesk((state) => state.setUser);
  const setUseRadioLocation = useDesk((state) => state.setUseRadioLocation);
  const beginPlace = useDesk((state) => state.beginPlace);
  const readRadioPin = useDesk((state) => state.readRadioPin);
  const advert = useDesk((state) => state.advert);
  const user = desk.user ?? { name: "Me", lat: null, lon: null };
  const [name, setName] = useState(user.name === "You" ? "Me" : user.name);
  const [lat, setLat] = useState(user.lat == null ? "" : String(user.lat));
  const [lon, setLon] = useState(user.lon == null ? "" : String(user.lon));
  const [bubble, setBubble] = useState(user.bubble ?? DEFAULT_BUBBLE);
  const paint = bubblePaint(bubble);
  const radio = desk.self;
  const [copied, setCopied] = useState(false);
  const [copyNote, setCopyNote] = useState("");
  const askedKey = useRef(false);
  const keyField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!linked || radio?.publicKey || askedKey.current) return;
    askedKey.current = true;
    readRadioPin();
  }, [linked, radio?.publicKey, readRadioPin]);
  const copyKey = () => {
    const key = radio?.publicKey;
    if (!key) {
      setCopyNote(linked ? "The radio has not sent its public key yet." : "Link the radio first.");
      if (linked) readRadioPin();
      return;
    }
    const field = keyField.current;
    field?.focus();
    field?.select();
    const copiedNow = copySelection(key);
    if (copiedNow) {
      setCopied(true);
      setCopyNote("");
      window.setTimeout(() => setCopied(false), 1500);
      return;
    }
    void navigator.clipboard
      ?.writeText(key)
      .then(() => {
        setCopied(true);
        setCopyNote("");
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => {
        setCopied(false);
        setCopyNote("Selected. Press Ctrl+C or Cmd+C.");
      });
  };
  const radioText =
    radio?.lat != null && radio.lon != null
      ? `Radio pin ${radio.lat.toFixed(4)}, ${radio.lon.toFixed(4)}`
      : radio?.answered
        ? "The radio answered. It has no pinned location."
        : "The radio has not reported a pin yet.";
  const radioSettings = describeRadio(radio);

  const save = (event: FormEvent) => {
    event.preventDefault();
    setUser({ name: name.trim() || "Me", lat: num(lat), lon: num(lon), bubble: normalizeBubble(bubble) });
    onClose();
  };

  return (
    <form
      onSubmit={save}
      className="absolute top-full right-0 z-30 mt-2 flex w-72 flex-col gap-3 rounded-lg border border-border bg-card p-3 text-sm shadow-lg"
    >
      <div>
        <p className="font-medium">Me</p>
        <p className="text-xs text-pretty text-muted-foreground">{radioText}</p>
        {radioSettings ? <p className="text-xs text-pretty text-foreground">{radioSettings}</p> : null}
      </div>
      <PictureField id={ME_AVATAR} />
      <label className="flex flex-col gap-1 text-xs text-subtle">
        Name
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          className="h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground"
        />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-xs text-subtle">
          Latitude
          <input
            value={lat}
            onChange={(event) => setLat(event.target.value)}
            inputMode="decimal"
            className="h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground tabular-nums"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-subtle">
          Longitude
          <input
            value={lon}
            onChange={(event) => setLon(event.target.value)}
            inputMode="decimal"
            className="h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground tabular-nums"
          />
        </label>
      </div>
      <label className="flex flex-col gap-1 text-xs text-subtle">
        Message color
        <span className="flex items-center gap-2">
          <input
            type="color"
            aria-label="Message color"
            value={bubble}
            onChange={(event) => setBubble(event.target.value)}
            className="h-8 w-12 cursor-pointer rounded border border-border bg-background p-0.5"
          />
          <span className="rounded px-2 py-1 text-xs" style={{ background: paint.fill, color: paint.ink }}>
            Sent
          </span>
          <span className="rounded px-2 py-1 text-xs" style={{ background: paint.flood, color: paint.floodInk }}>
            Flood
          </span>
          {normalizeBubble(bubble) ? (
            <button type="button" className="text-foreground underline-offset-2 hover:underline" onClick={() => setBubble(DEFAULT_BUBBLE)}>
              Default
            </button>
          ) : null}
        </span>
      </label>
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-subtle">Public key</span>
          <button
            type="button"
            aria-label="Copy public key"
            onClick={copyKey}
            className="inline-flex size-7 items-center justify-center rounded-md text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <Clipboard className="size-4" aria-hidden />
          </button>
        </div>
        <input
          ref={keyField}
          readOnly
          value={radio?.publicKey ?? ""}
          placeholder={linked ? "Reading the public key…" : "Link the radio to read it."}
          onFocus={(event) => event.target.select()}
          className="w-full bg-transparent font-mono text-[11px] leading-snug break-all text-foreground outline-none placeholder:font-sans placeholder:text-subtle"
        />
        {copied ? <p className="text-xs text-ok">Copied</p> : null}
        {copyNote ? <p className="text-xs text-subtle">{copyNote}</p> : null}
      </div>
      <button
        type="button"
        aria-pressed={desk.useRadioLocation !== false}
        onClick={() => setUseRadioLocation(desk.useRadioLocation === false)}
        className="flex items-center justify-between gap-3 rounded-md border border-border px-2 py-2 text-left text-xs"
      >
        <span>Use radio location</span>
        <span className="font-medium text-foreground">{desk.useRadioLocation === false ? "Off" : "On"}</span>
      </button>
      <p className="text-xs text-pretty text-muted-foreground">
        On uses the radio pin when it has one, and your saved pin otherwise. Off always uses your saved pin. The radio never overwrites what you save.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="secondary" aria-label="Save" className={cn("size-11 px-0", lit(true))}>
          <Save className={cn("size-5", litIcon(true))} aria-hidden />
        </Button>
        <Button
          type="button"
          variant="secondary"
          aria-label="Drop on map"
          className="size-11 px-0"
          onClick={() => {
            setUser({ name: name.trim() || "Me", bubble: normalizeBubble(bubble) });
            beginPlace("you");
            onClose();
          }}
        >
          <MapPin className="size-5" aria-hidden />
        </Button>
        <Button
          type="button"
          variant="secondary"
          aria-label="Send a flood advert"
          disabled={!linked}
          className="size-11 px-0"
          onClick={() => advert()}
        >
          <Megaphone className="size-5" aria-hidden />
        </Button>
      </div>
    </form>
  );
}

export function ContactForm({ contactId, onClose }: { contactId: string; onClose: () => void }) {
  const contact = useDesk((state) => state.desk.contacts.find((item) => item.id === contactId));
  const setContactManual = useDesk((state) => state.setContactManual);
  const beginPlace = useDesk((state) => state.beginPlace);
  const [name, setName] = useState(contact?.manualName || contact?.name || "");
  const [lat, setLat] = useState(contact?.manualLat == null ? "" : String(contact.manualLat));
  const [lon, setLon] = useState(contact?.manualLon == null ? "" : String(contact.manualLon));
  if (!contact) return null;

  const save = (event: FormEvent) => {
    event.preventDefault();
    setContactManual(contact.id, { name: name.trim(), lat: num(lat), lon: num(lon) });
    onClose();
  };

  return (
    <form
      onSubmit={save}
      className="flex max-h-[calc(100dvh-6rem)] w-80 flex-col gap-3 overflow-y-auto rounded-lg border border-border bg-card p-3 text-sm shadow-lg"
    >
      <p className="font-medium">{contact.name}</p>
      <p className="text-xs text-pretty text-muted-foreground">
        {contact.lat != null && contact.lon != null
          ? `Radio advert ${contact.lat.toFixed(4)}, ${contact.lon.toFixed(4)}. A position you set is kept.`
          : "This contact has no advert position. A position you set is kept."}
      </p>
      <PictureField id={contact.id} />
      <label className="flex flex-col gap-1 text-xs text-subtle">
        Name
        <input value={name} onChange={(event) => setName(event.target.value)} className="h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground" />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-xs text-subtle">
          Latitude
          <input value={lat} onChange={(event) => setLat(event.target.value)} inputMode="decimal" className="h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground tabular-nums" />
        </label>
        <label className="flex flex-col gap-1 text-xs text-subtle">
          Longitude
          <input value={lon} onChange={(event) => setLon(event.target.value)} inputMode="decimal" className="h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground tabular-nums" />
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="secondary" aria-label="Save" className={cn("size-11 px-0", lit(true))}>
          <Save className={cn("size-5", litIcon(true))} aria-hidden />
        </Button>
        <Button
          type="button"
          variant="secondary"
          aria-label="Drop on map"
          className="size-11 px-0"
          onClick={() => {
            setContactManual(contact.id, { name: name.trim() });
            beginPlace("contact");
            onClose();
          }}
        >
          <MapPin className="size-5" aria-hidden />
        </Button>
      </div>
    </form>
  );
}
