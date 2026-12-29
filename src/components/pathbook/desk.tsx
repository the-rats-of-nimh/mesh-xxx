import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CorridorMap } from "@/components/pathbook/corridor-map";
import { PathPanel } from "@/components/pathbook/path-panel";
import { RouteBuilder } from "@/components/pathbook/trace-builder";
import { RepeaterBoard } from "@/components/pathbook/repeater-board";
import { Thread } from "@/components/pathbook/thread";
import { ContactForm, YouButton } from "@/components/pathbook/identity";
import { RadioCli } from "@/components/pathbook/radio-cli";
import { RadioSetup } from "@/components/pathbook/radio-setup";
import { AvatarPhoto, cropDialogEvent } from "@/components/pathbook/avatar";
import { Button, lit, litIcon } from "@/components/ui/button";
import { armChime } from "@/lib/pathbook/chime";
import { DEFAULT_BUBBLE } from "@/lib/pathbook/bubble";
import { onUsFrequency } from "@/lib/radio/self";
import { useDesk } from "@/lib/pathbook/store";
import { radioAvailable } from "@/lib/radio/link";
import type { Contact, Repeater, RouteTrace } from "@/lib/pathbook/types";
import { cn } from "@/lib/utils";
import { Bluetooth, Pencil, Plus, Search, Star, Usb } from "lucide-react";

const EMPTY_TRACES: RouteTrace[] = [];

function RemoveFavoriteDialog({ name, onCancel, onConfirm }: { name: string; onCancel: () => void; onConfirm: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onCancel}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="remove-favorite-title"
        className="w-full max-w-sm rounded-lg border border-border bg-card p-4 text-sm shadow-lg"
        onClick={(event) => event.stopPropagation()}
      >
        <p id="remove-favorite-title" className="text-pretty text-foreground">
          Remove {name} from the radio's favorites?
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" variant="secondary" className={lit(true)} onClick={onConfirm}>
            Remove
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function FavoriteStar({
  on,
  label,
  onToggle,
  confirmRemove = false,
}: {
  on: boolean;
  label: string;
  onToggle: () => void;
  confirmRemove?: boolean;
}) {
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-pressed={on}
        aria-label={on ? `Remove ${label} from favorites` : `Add ${label} to favorites`}
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          event.stopPropagation();
          if (on && confirmRemove) setConfirm(true);
          else onToggle();
        }}
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          on ? "text-sky-400" : "text-subtle hover:text-foreground",
        )}
      >
        <Star className={cn("size-4", on ? "fill-current" : "")} aria-hidden />
      </button>
      {confirm ? (
        <RemoveFavoriteDialog
          name={label}
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
            onToggle();
          }}
        />
      ) : null}
    </>
  );
}

function ContactTab({
  contact,
  selected,
  unread,
  editing,
  onSelect,
  onEdit,
  onClose,
  onFavorite,
}: {
  contact: Contact;
  selected: boolean;
  unread: boolean;
  editing: boolean;
  onSelect: () => void;
  onEdit: () => void;
  onClose: () => void;
  onFavorite: (favorite: boolean) => void;
}) {
  const pencil = useRef<HTMLButtonElement>(null);
  const tab = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (unread) tab.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [unread]);
  const panel = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ top: number; left: number } | null>(null);
  useEffect(() => {
    if (!editing) return;
    const place = () => {
      const rect = pencil.current?.getBoundingClientRect();
      if (!rect) return;
      setBox({ top: rect.bottom + 8, left: Math.max(8, rect.right - 320) });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [editing]);
  useEffect(() => {
    if (!editing) return;
    const dismiss = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (pencil.current?.contains(target) || panel.current?.contains(target) || cropDialogEvent(target)) return;
      onClose();
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [editing, onClose]);
  return (
    <div ref={tab} className="relative shrink-0">
      <div
        className={cn(
          "flex h-11 items-center rounded-lg border",
          selected ? "border-foreground/25 bg-muted" : "border-border bg-card",
          unread && "unread-flash",
        )}
      >
        <button
          type="button"
          role="tab"
          aria-selected={selected}
          onClick={onSelect}
          className="flex h-11 items-center gap-2 px-3 text-left text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <AvatarPhoto id={contact.id} className="size-6" />
          {contact.manualName || contact.name}
          {unread ? <span className="sr-only">, new message</span> : null}
        </button>
        <FavoriteStar
          on={contact.favorite === true}
          label={contact.manualName || contact.name}
          confirmRemove
          onToggle={() => onFavorite(contact.favorite !== true)}
        />
        <button
          ref={pencil}
          type="button"
          aria-label={`Edit ${contact.name}`}
          onClick={onEdit}
          className="mr-1 flex size-8 items-center justify-center rounded-md text-subtle hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Pencil className="size-4" aria-hidden />
        </button>
      </div>
      {editing && box
        ? createPortal(
            <div ref={panel} className="fixed z-30" style={{ top: box.top, left: box.left }}>
              <ContactForm contactId={contact.id} onClose={onClose} />
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

function NodeSearch({
  mode,
  contacts,
  repeaters,
  onContact,
  onRepeater,
}: {
  mode: "contacts" | "repeaters";
  contacts: Contact[];
  repeaters: Repeater[];
  onContact: (id: string) => void;
  onRepeater: (id: string) => void;
}) {
  const setFavorite = useDesk((state) => state.setFavorite);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const needle = query.trim().toLowerCase();
  const matches =
    needle.length === 0
      ? []
      : mode === "repeaters"
        ? repeaters
            .filter((repeater) => repeater.publicKey && repeater.name.toLowerCase().includes(needle))
            .slice(0, 8)
            .map((repeater) => ({
              id: repeater.publicKey ?? repeater.hash,
              name: repeater.name,
              favorite: repeater.favorite === true,
              kind: "repeater" as const,
            }))
        : contacts
            .filter((contact) => contact.name.toLowerCase().includes(needle))
            .slice(0, 8)
            .map((contact) => ({
              id: contact.id,
              name: contact.name,
              favorite: contact.favorite === true,
              kind: "contact" as const,
            }));

  return (
    <div className="relative">
      <label className="sr-only" htmlFor="node-search">
        {mode === "repeaters" ? "Search repeaters" : "Search contacts"}
      </label>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" aria-hidden />
      <input
        id="node-search"
        value={query}
        placeholder={mode === "repeaters" ? "Search repeaters" : "Search contacts"}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        className="h-11 w-44 rounded-md border border-border bg-card pr-3 pl-9 text-sm outline-none placeholder:text-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      />
      {open && needle ? (
        <ul className="absolute top-full left-0 z-30 mt-2 w-64 overflow-hidden rounded-lg border border-border bg-card py-1 text-sm shadow-lg">
          {matches.length === 0 ? (
            <li className="px-3 py-2 text-muted-foreground">No matches</li>
          ) : (
            matches.map((match) => (
              <li key={match.id} className="flex items-center pr-1">
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center px-3 py-2 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    if (match.kind === "repeater") onRepeater(match.id);
                    else onContact(match.id);
                    setQuery("");
                    setOpen(false);
                  }}
                >
                  <span className="truncate">{match.name}</span>
                </button>
                <FavoriteStar
                  on={match.favorite}
                  label={match.name}
                  confirmRemove
                  onToggle={() => setFavorite(match.kind, match.id, !match.favorite)}
                />
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}

function AddByKey({ mode }: { mode: "contacts" | "repeaters" }) {
  const addManual = useDesk((state) => state.addManual);
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [favorite, setFavorite] = useState(true);
  const [error, setError] = useState("");
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node) || root.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);
  return (
    <div className="relative" ref={root}>
      <Button
        type="button"
        variant="secondary"
        aria-label={mode === "repeaters" ? "Add repeater" : "Add contact"}
        aria-expanded={open}
        className="size-11 px-0"
        onClick={() => setOpen((value) => !value)}
      >
        <Plus className="size-5" aria-hidden />
      </Button>
      {open ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!addManual(mode === "repeaters" ? "repeater" : "contact", key, favorite)) {
              setError("Enter a 64-character public key.");
              return;
            }
            setKey("");
            setError("");
            setOpen(false);
          }}
          className="absolute top-full right-0 z-30 mt-2 flex w-72 flex-col gap-3 rounded-lg border border-border bg-card p-3 text-sm shadow-lg"
        >
          <label className="flex flex-col gap-1 text-xs text-subtle">
            Public key
            <input
              value={key}
              autoFocus
              spellCheck={false}
              onChange={(event) => {
                setKey(event.target.value);
                setError("");
              }}
              className="h-8 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground"
            />
          </label>
          <div className="flex items-center justify-between gap-3 text-xs">
            <span>Favorite</span>
            <FavoriteStar on={favorite} label="this node" onToggle={() => setFavorite((value) => !value)} />
          </div>
          {error ? <p className="text-xs text-bad">{error}</p> : null}
          <Button type="submit" variant="secondary" className={cn("self-start", lit(true))}>
            Add
          </Button>
        </form>
      ) : null}
    </div>
  );
}

export function Desk() {
  const hydrate = useDesk((state) => state.hydrate);
  const contacts = useDesk((state) => state.desk.contacts);
  const activeId = useDesk((state) => state.desk.activeId);
  const select = useDesk((state) => state.select);
  const setFavorite = useDesk((state) => state.setFavorite);
  const addTrace = useDesk((state) => state.createTrace);
  const setMode = useDesk((state) => state.setMode);
  const selectRoute = useDesk((state) => state.selectRoute);
  const mode = useDesk((state) => state.desk.mode ?? "contacts");
  const allRepeaters = useDesk((state) => state.desk.repeaters);
  const activeRepeaterId = useDesk((state) => state.desk.activeRepeaterId);
  const repeaters = allRepeaters.filter(
    (repeater) => repeater.publicKey && (repeater.favorite || repeater.publicKey === activeRepeaterId),
  );
  const shownContacts = contacts.filter(
    (contact) =>
      contact.favorite === true ||
      contact.id === activeId ||
      (contact.local && contact.origin !== "Heard"),
  );
  const selectRepeater = useDesk((state) => state.selectRepeater);
  const traceList = useDesk((state) => state.desk.traces);
  const traces = traceList ?? EMPTY_TRACES;
  const activeTraceId = useDesk((state) => state.desk.activeTraceId);
  const radio = useDesk((state) => state.radio);
  const unread = useDesk((state) => state.unread);
  // The contact tabs are hidden in the other views, so the way back to them flashes instead.
  const unreadElsewhere = mode !== "contacts" && contacts.some((contact) => contact.favorite && unread.includes(contact.id));
  const self = useDesk((state) => state.desk.self);
  const connect = useDesk((state) => state.connect);
  const disconnect = useDesk((state) => state.disconnect);
  const [ports, setPorts] = useState({ usb: false, bluetooth: false });
  const [editingId, setEditingId] = useState<string | null>(null);
  const usbOn = radio.phase === "linked" && radio.via === "usb";
  const bluetoothOn = radio.phase === "linked" && radio.via === "bluetooth";

  useEffect(() => {
    hydrate();
    setPorts(radioAvailable());
  }, [hydrate]);
  useEffect(() => armChime(), []);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      <header className="relative z-20 shrink-0 border-b border-border">
        <div className="mx-auto flex w-full flex-wrap items-center justify-between gap-4 px-4 py-4 lg:px-5">
          <div>
            <h1 className="text-xl font-medium tracking-tight">MeshXXX</h1>
          </div>
          <label className="sr-only" htmlFor="desk-mode">
            Show
          </label>
          <select
            id="desk-mode"
            value={mode}
            onChange={(event) => {
              const value = event.target.value;
              setMode(value === "traces" || value === "repeaters" ? value : "contacts");
            }}
            className={cn(
              "h-11 rounded-md border border-border bg-card px-3 text-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
              unreadElsewhere && "unread-flash",
            )}
          >
            <option value="contacts">{unreadElsewhere ? "Contacts (new message)" : "Contacts"}</option>
            <option value="traces">Traces</option>
            <option value="repeaters">Repeaters</option>
          </select>
          {mode === "traces" ? null : (
            <div className="flex items-center gap-2">
              <NodeSearch
                mode={mode === "repeaters" ? "repeaters" : "contacts"}
                contacts={contacts}
                repeaters={allRepeaters}
                onContact={select}
                onRepeater={selectRepeater}
              />
              <AddByKey mode={mode === "repeaters" ? "repeaters" : "contacts"} />
            </div>
          )}
          <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto" role="tablist" aria-label={mode === "traces" ? "Traces" : mode === "repeaters" ? "Repeaters" : "Contacts"}>
            {mode === "traces" ? (
              traces.length === 0 ? (
                <p className="text-sm text-muted-foreground">No traces yet.</p>
              ) : (
                traces.map((trace) => (
                  <button
                    key={trace.id}
                    type="button"
                    role="tab"
                    aria-selected={trace.id === activeTraceId}
                    onClick={() => selectRoute(trace.id)}
                    className={cn(
                      "flex h-11 shrink-0 items-center rounded-lg border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                      trace.id === activeTraceId ? "border-foreground/25 bg-muted" : "border-border bg-card",
                    )}
                  >
                    {trace.name}
                  </button>
                ))
              )
            ) : mode === "repeaters" ? (
              repeaters.length === 0 ? (
                <p className="text-sm text-muted-foreground">No favorite repeaters. Search to open another.</p>
              ) : (
                repeaters.map((repeater) => (
                  <div
                    key={repeater.publicKey}
                    className={cn(
                      "flex h-11 shrink-0 items-center rounded-lg border pr-1",
                      repeater.publicKey === activeRepeaterId ? "border-foreground/25 bg-muted" : "border-border bg-card",
                    )}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={repeater.publicKey === activeRepeaterId}
                      onClick={() => repeater.publicKey && selectRepeater(repeater.publicKey)}
                      className="flex h-11 items-center px-3 text-left text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      {repeater.name}
                    </button>
                    {repeater.publicKey ? (
                      <FavoriteStar
                        on={repeater.favorite === true}
                        label={repeater.name}
                        confirmRemove
                        onToggle={() => setFavorite("repeater", repeater.publicKey ?? "", repeater.favorite !== true)}
                      />
                    ) : null}
                  </div>
                ))
              )
            ) : shownContacts.length === 0 ? (
              <p className="text-sm text-muted-foreground">No favorite contacts. Search to open another.</p>
            ) : (
              shownContacts.map((contact) => (
                <ContactTab
                  key={contact.id}
                  contact={contact}
                  selected={contact.id === activeId}
                  unread={unread.includes(contact.id)}
                  editing={contact.id === editingId}
                  onSelect={() => select(contact.id)}
                  onEdit={() => {
                    select(contact.id);
                    setEditingId((current) => (current === contact.id ? null : contact.id));
                  }}
                  onClose={() => setEditingId(null)}
                  onFavorite={(favorite) => setFavorite("contact", contact.id, favorite)}
                />
              ))
            )}
          </div>
          {mode === "traces" ? (
            <Button variant="secondary" onClick={addTrace}>
              New trace
            </Button>
          ) : null}
          <div className="flex gap-2">
            <RadioCli />
            <Button
              variant="secondary"
              aria-label={usbOn ? "Disconnect USB" : "Connect over USB"}
              aria-pressed={usbOn}
              onClick={() => (usbOn ? disconnect() : connect("usb", { manual: true }))}
              disabled={!ports.usb || (radio.phase === "linked" && radio.via !== "usb")}
              className={cn("size-11 px-0", lit(usbOn))}
            >
              <Usb className={cn("size-5", litIcon(usbOn))} aria-hidden />
            </Button>
            <Button
              variant="secondary"
              aria-label={bluetoothOn ? "Disconnect Bluetooth" : "Connect over Bluetooth"}
              aria-pressed={bluetoothOn}
              onClick={() => (bluetoothOn ? disconnect() : connect("bluetooth", { manual: true }))}
              disabled={!ports.bluetooth || (radio.phase === "linked" && radio.via !== "bluetooth")}
              className={cn("size-11 px-0", lit(bluetoothOn))}
            >
              <Bluetooth className={cn("size-5", litIcon(bluetoothOn))} aria-hidden />
            </Button>
          </div>
          <YouButton />
        </div>
      </header>
      <div
        className={cn(
          "flex w-full shrink-0 items-center justify-end gap-3 border-b border-border px-4 text-xs lg:px-5",
          radio.phase === "failed" ? "text-bad" : "",
        )}
        style={radio.phase === "failed" ? { paddingTop: 2, paddingBottom: 2 } : { color: DEFAULT_BUBBLE, paddingTop: 2, paddingBottom: 2 }}
      >
        <p className="text-right">{radio.message}</p>
        {radio.phase === "linked" && self?.radio?.freqHz != null && !onUsFrequency(self) ? <RadioSetup /> : null}
      </div>
      <div className="desk-columns grid h-full min-h-0 w-full flex-1 grid-rows-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] lg:grid-cols-[minmax(0,1.35fr)_minmax(18rem,1fr)_minmax(18rem,0.95fr)] lg:grid-rows-[minmax(0,1fr)]">
        <div className="desk-column flex h-full min-h-0 flex-col overflow-hidden">
          <CorridorMap />
        </div>
        <div className="desk-column flex h-full min-h-0 flex-col overflow-hidden">
          {mode === "traces" ? <RouteBuilder /> : mode === "repeaters" ? <RepeaterBoard /> : <Thread />}
        </div>
        <div className="desk-column flex h-full min-h-0 flex-col overflow-hidden">
          <PathPanel />
        </div>
      </div>
    </div>
  );
}
