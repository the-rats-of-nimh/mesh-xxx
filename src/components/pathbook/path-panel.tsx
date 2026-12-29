import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Info, Lock, LockOpen, Trash2 } from "lucide-react";
import { Button, lit } from "@/components/ui/button";
import { findCandidate, firstTry, lineUp, reliability, repeaterScore, type Reliability } from "@/lib/pathbook/book";
import { ROUTE_HEX, ROUTE_SWATCH, routeColorIndex } from "@/lib/pathbook/colors";
import { nodeAt } from "@/lib/pathbook/geo";
import { useActiveBook, useDesk } from "@/lib/pathbook/store";
import { TraceResult } from "@/components/pathbook/trace-builder";
import { loadNeighborSnapshot, type NeighborSnapshot } from "@/lib/radio/neighbor-cache";
import { useRepeaterWatch } from "@/lib/radio/repeater-watch";
import type { Candidate, Contact, PathResult, Repeater } from "@/lib/pathbook/types";
import { cn } from "@/lib/utils";

function resultText(result: PathResult): string {
  if (result === "acked") return "Acked";
  if (result === "timeout") return "No ack";
  return "Not tried";
}

function resultClass(result: PathResult): string {
  if (result === "acked") return "text-ok";
  if (result === "timeout") return "text-bad";
  return "text-subtle";
}

function heardAgo(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 60 * 60 * 24 * 400) return "Heard a while ago";
  if (seconds < 60) return `Heard ${Math.round(seconds)}s ago`;
  if (seconds < 3600) return `Heard ${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `Heard ${Math.floor(seconds / 3600)}h ago`;
  return `Heard ${Math.floor(seconds / 86400)}d ago`;
}

function snrScore(snr: number): number {
  return Math.max(1, Math.min(100, Math.round(((snr + 15) / 25) * 100)));
}

function namedNeighbor(prefix: string, repeaters: Repeater[], contacts: Contact[]): { name: string; lat: number | null; lon: number | null; id: string } {
  const key = prefix.toLowerCase();
  const repeater = repeaters.find((item) => item.publicKey?.toLowerCase().startsWith(key));
  if (repeater) return { name: repeater.name, lat: repeater.lat ?? null, lon: repeater.lon ?? null, id: repeater.publicKey ?? key };
  const contact = contacts.find((item) => item.publicKey?.toLowerCase().startsWith(key));
  if (contact) return { name: contact.manualName || contact.name, lat: contact.manualLat ?? contact.lat ?? null, lon: contact.manualLon ?? contact.lon ?? null, id: contact.id };
  return { name: prefix.slice(0, 8), lat: null, lon: null, id: key };
}

function formatRetrieved(at: number): string {
  return new Date(at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function NeighborColumn() {
  const repeaters = useDesk((state) => state.desk.repeaters);
  const contacts = useDesk((state) => state.desk.contacts);
  const activeId = useDesk((state) => state.desk.activeRepeaterId);
  const linked = useDesk((state) => state.radio.phase === "linked");
  const showNode = useDesk((state) => state.showNode);
  const focusId = useDesk((state) => state.focus?.id);
  const repeater = repeaters.find((item) => item.publicKey && item.publicKey === activeId);
  const key = repeater?.publicKey ?? "";
  const watch = useRepeaterWatch(key, linked);
  const snapshot: NeighborSnapshot | null = watch?.neighbors ?? (key ? loadNeighborSnapshot(key) : null);
  const note = watch?.neighborNote ?? "";
  const rows = snapshot?.neighbours ?? [];
  const extraSeconds = snapshot ? Math.max(0, Math.round((Date.now() - snapshot.at) / 1000)) : 0;

  return (
    <aside className="flex h-full min-h-0 flex-1 flex-col border-t border-border px-4 lg:border-t-0 lg:px-5">
      <div className="shrink-0 pt-5">
        <h2 className="text-lg font-medium tracking-tight">Neighbors</h2>
        <p className="text-sm text-pretty text-muted-foreground">
          {repeater ? `Who ${repeater.name} has heard, strongest first.` : "Choose a repeater."}
        </p>
        {snapshot ? <p className="mt-1 text-xs text-subtle">Retrieved {formatRetrieved(snapshot.at)}</p> : null}
        {!repeater ? null : !repeater.publicKey ? (
          <p className="mt-2 text-sm text-muted-foreground">This repeater has no identity to ask.</p>
        ) : note ? (
          <p className="mt-2 text-sm text-bad">{note}</p>
        ) : null}
      </div>
      <div className="mt-3 min-h-0 flex-1 overflow-y-auto pb-5">
      {rows.length > 0 ? (
        <ol className="flex flex-col gap-2">
          {rows.map((row, index) => {
            const named = namedNeighbor(row.prefix, repeaters, contacts);
            const score = snrScore(row.snr);
            const tone = scoreTone(score);
            const color = ROUTE_HEX[index % ROUTE_HEX.length] ?? ROUTE_HEX[0];
            const point = named.lat != null && named.lon != null ? { id: `rep-${named.id}`, lat: named.lat, lon: named.lon, name: named.name, color } : null;
            return (
              <li
                key={`${row.prefix}-${index}`}
                className={cn("rounded-lg border px-3 py-3", focusId === point?.id ? "border-foreground/25 bg-muted" : "border-border bg-card")}
              >
                <div className="flex items-start justify-between gap-3">
                  <button
                    type="button"
                    disabled={!point}
                    onClick={() => point && showNode(point)}
                    className="flex min-w-0 items-center gap-2 text-left text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default"
                  >
                    <span className={cn("size-3 shrink-0 rounded-sm", ROUTE_SWATCH[index % ROUTE_SWATCH.length])} aria-hidden />
                    <span className="tabular-nums">{index + 1}.</span>
                    <span className="truncate">{named.name}</span>
                  </button>
                  <span
                    className="rounded-full px-2 py-0.5 text-sm leading-none font-medium tabular-nums"
                    style={{ background: tone.background, color: tone.color }}
                    aria-label={`Signal ${score} of 100`}
                  >
                    {score}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-subtle">
                  <span className="tabular-nums">{row.snr.toFixed(1)} dB</span>
                  <span>{heardAgo(row.heardSecondsAgo + extraSeconds)}</span>
                  {point ? null : <span>No position</span>}
                </div>
              </li>
            );
          })}
        </ol>
      ) : !repeater?.publicKey ? null : !snapshot && !linked ? (
        <p className="text-sm text-muted-foreground">Link the radio to ask who this repeater hears.</p>
      ) : !snapshot && watch?.reading ? (
        <p className="text-sm text-muted-foreground">Asking this repeater.</p>
      ) : snapshot ? (
        <p className="text-sm text-muted-foreground">This repeater reported no neighbors.</p>
      ) : null}
      {snapshot && snapshot.total > rows.length ? (
        <p className="mt-3 text-xs text-subtle">
          Showing {rows.length} of {snapshot.total}, strongest first.
        </p>
      ) : null}
      </div>
    </aside>
  );
}

function scoreTone(score: number): { background: string; color: string } {
  const t = Math.max(0, Math.min(1, (score - 1) / 99));
  const hue = t < 0.5 ? Math.round(t * 2 * 32) : Math.round(32 + (t - 0.5) * 2 * 88);
  return {
    background: `hsl(${hue} 42% 26%)`,
    color: `hsl(${hue} 62% 74%)`,
  };
}

function InfoTip({ label, align = "start", children }: { label: string; align?: "start" | "end"; children: ReactNode }) {
  return (
    <span className="group relative inline-flex shrink-0">
      <button
        type="button"
        aria-label={label}
        className="inline-flex text-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <Info className="size-4" strokeWidth={2} aria-hidden />
      </button>
      <span
        role="tooltip"
        className={cn(
          "absolute top-full z-30 mt-2 hidden w-72 rounded-md border border-border bg-card p-3 text-left text-xs font-normal text-foreground normal-case group-hover:block group-focus-within:block",
          align === "end" ? "right-0" : "left-0",
        )}
      >
        {children}
      </span>
    </span>
  );
}

function ScoreInfo({ report }: { report: Reliability }) {
  return (
    <InfoTip label="How this score was calculated" align="end">
      <span className="block font-medium">Estimated chance that a send on this path is acked.</span>
      <ul className="mt-2 flex flex-col gap-2">
        {report.factors.map((factor) => (
          <li key={factor.label}>
            <span className="font-medium">{factor.label}</span>
            <span className="mt-0.5 block text-pretty text-muted-foreground">{factor.detail}</span>
          </li>
        ))}
      </ul>
    </InfoTip>
  );
}

type Stop = {
  name: string;
  kind: "companion" | "repeater";
  role: "self" | "contact" | "repeater";
  hash?: string;
  score: number | null;
  acked: boolean;
};

function RouteList({ stops, onNode }: { stops: Stop[]; onNode: (stop: Stop) => void }) {
  return (
    <ol className="mt-3 flex w-full flex-col rounded-md border border-border bg-background p-3 text-xs font-normal">
      {stops.map((stop, index) => {
        const tone = stop.score != null ? scoreTone(stop.score) : null;
        const next = stops[index + 1];
        const solid = (stop.kind === "repeater" && stop.acked) || (next?.kind === "repeater" && next.acked);
        return (
          <li key={`${index}-${stop.name}`}>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onNode(stop);
              }}
              className="flex w-full items-center gap-2 text-left hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span
                className={cn(
                  "size-2 shrink-0 rounded-full border",
                  stop.kind === "repeater" ? "" : "border-foreground bg-transparent",
                )}
                style={tone ? { background: tone.color, borderColor: tone.color } : undefined}
                aria-hidden
              />
              <span className="min-w-0 flex-1 leading-none">{stop.name}</span>
              {tone ? (
                <span
                  className="shrink-0 rounded-full px-1.5 py-0.5 text-[11px] leading-none font-medium tabular-nums"
                  style={tone}
                >
                  {stop.score}
                </span>
              ) : null}
            </button>
            {next ? (
              solid ? (
                <span className="flex h-4 w-2 items-center justify-center" aria-hidden>
                  <span className="h-3 w-px bg-foreground" />
                </span>
              ) : (
                <span className="flex w-2 flex-col items-center gap-1 py-1" aria-hidden>
                  <span className="size-0.5 rounded-full bg-subtle" />
                  <span className="size-0.5 rounded-full bg-subtle" />
                </span>
              )
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

function OrderMark({ position, total, onPlace }: { position: number; total: number; onPlace: (position: number) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(position));
  const skip = useRef(false);
  if (!editing) {
    return (
      <button
        type="button"
        className="tabular-nums text-foreground hover:text-route-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        aria-label={`Position ${position}. Change order`}
        onClick={() => {
          setDraft(String(position));
          skip.current = false;
          setEditing(true);
        }}
      >
        {position}.
      </button>
    );
  }
  return (
    <input
      autoFocus
      type="number"
      min={1}
      max={total}
      inputMode="numeric"
      aria-label="Path order"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          skip.current = true;
          setEditing(false);
          event.currentTarget.blur();
        }
        if (event.key === "Enter") event.currentTarget.blur();
      }}
      onBlur={() => {
        setEditing(false);
        if (skip.current) return;
        const next = Number.parseInt(draft, 10);
        if (!Number.isFinite(next)) return;
        onPlace(next);
      }}
      className="h-6 w-12 rounded border border-border bg-background px-1 text-sm tabular-nums outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    />
  );
}

function ConfirmDialog({
  message,
  action,
  onCancel,
  onConfirm,
}: {
  message: string;
  action: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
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
        aria-labelledby="confirm-title"
        className="w-full max-w-sm rounded-lg border border-border bg-card p-4 text-sm shadow-lg"
        onClick={(event) => event.stopPropagation()}
      >
        <p id="confirm-title" className="text-pretty text-foreground">
          {message}
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" variant="secondary" className={lit(true)} onClick={onConfirm}>
            {action}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function CandidateRow({
  candidate,
  position,
  total,
  color,
  lead,
  radio,
  selected,
  fromName,
  toName,
  repeaters,
  candidates,
  onSelect,
  onPlace,
  onLock,
  onReset,
  onDelete,
  onNode,
}: {
  candidate: Candidate;
  position: number;
  total: number;
  color: string;
  lead: boolean;
  radio: boolean;
  selected: boolean;
  fromName: string;
  toName: string;
  repeaters: Repeater[];
  candidates: Candidate[];
  onSelect: (id: string) => void;
  onPlace: (id: string, position: number) => void;
  onLock: (id: string) => void;
  onReset: (id: string) => void;
  onDelete: (id: string) => void;
  onNode: (stop: Stop) => void;
}) {
  const report = reliability(candidate);
  const tone = scoreTone(report.score);
  const [routeOpen, setRouteOpen] = useState(false);
  const [confirm, setConfirm] = useState<"reset" | "delete" | null>(null);
  const stops: Stop[] = [
    { name: fromName, kind: "companion", role: "self", score: null, acked: false },
    ...candidate.hops.map((hop) => {
      const repeater = repeaters.find((item) => item.hash.toLowerCase() === hop.hash.toLowerCase() || item.publicKey?.toLowerCase().startsWith(hop.hash.toLowerCase()));
      const acked = candidates.some(
        (item) => item.acks > 0 && item.hops.some((step) => step.hash.toLowerCase() === hop.hash.toLowerCase()),
      );
      return { name: hop.name, kind: "repeater" as const, role: "repeater" as const, hash: hop.hash, score: repeaterScore(hop.hash, repeater, candidates), acked };
    }),
    { name: toName, kind: "companion", role: "contact", score: null, acked: false },
  ];
  return (
    <li
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onClick={(event) => {
        const target = event.target;
        if (target instanceof Element && target.closest("button, input, label, a")) return;
        onSelect(candidate.id);
      }}
      onKeyDown={(event) => {
        // Keys pressed on a button inside the row belong to that button.
        if (event.target !== event.currentTarget) return;
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onSelect(candidate.id);
      }}
      className={cn(
        "cursor-pointer rounded-lg border px-3 py-3",
        selected ? "border-foreground/25 bg-muted" : "border-border bg-card",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
          <span className="flex min-w-0 items-center gap-2 text-left tabular-nums">
            <span className={cn("size-3 shrink-0 rounded-sm", color)} aria-hidden="true" />
            <OrderMark position={position} total={total} onPlace={(next) => onPlace(candidate.id, next)} />
            <span>
              {candidate.hops.length === 0 ? "Direct" : `${candidate.hops.length} ${candidate.hops.length === 1 ? "hop" : "hops"}`}
            </span>
          </span>
          <button
            type="button"
            aria-pressed={candidate.locked === true}
            aria-label={candidate.locked ? "Unlock position" : "Lock position"}
            onClick={() => onLock(candidate.id)}
            className={cn(
              "inline-flex focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
              candidate.locked ? "text-foreground" : "text-subtle",
            )}
          >
            {candidate.locked ? <Lock className="size-3.5" aria-hidden /> : <LockOpen className="size-3.5" aria-hidden />}
          </button>
          <button
            type="button"
            aria-expanded={routeOpen}
            aria-label={routeOpen ? "Hide route" : "Show route"}
            onClick={() => setRouteOpen((open) => !open)}
            className={cn(
              "inline-flex focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
              routeOpen ? "text-foreground" : "text-subtle",
            )}
          >
            <Info className="size-4" strokeWidth={2} aria-hidden />
          </button>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1 text-sm font-medium">
          <div className="flex items-center gap-1">
            <span
              className="rounded-full px-2 py-0.5 text-sm leading-none font-medium tabular-nums"
              style={{ background: tone.background, color: tone.color }}
              aria-label={`Reliability ${report.score} of 100`}
            >
              {report.score}
            </span>
            <ScoreInfo report={report} />
            <button
              type="button"
              aria-label="Delete route"
              title="Delete route"
              onClick={() => setConfirm("delete")}
              className="-my-2 -mr-2 inline-flex p-2 text-subtle hover:text-bad focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <Trash2 className="size-4" aria-hidden />
            </button>
          </div>
        </div>
      </div>
      {routeOpen ? <RouteList stops={stops} onNode={onNode} /> : null}
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-left text-xs text-subtle">
        <span className={resultClass(candidate.lastResult)}>{resultText(candidate.lastResult)}</span>
        {lead ? <span className="text-foreground">First try</span> : null}
        {radio ? <span>Latest return</span> : null}
        <span className="inline-flex items-center gap-2 tabular-nums">
          <span>
            {candidate.acks}/{candidate.attempts} acked
          </span>
          <button
            type="button"
            onClick={() => setConfirm("reset")}
            className="text-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Reset
          </button>
        </span>
        {candidate.trace && candidate.trace.snrs.length > 0 ? (
          <span className="tabular-nums">Trace {Math.min(...candidate.trace.snrs).toFixed(1)} dB</span>
        ) : null}
      </div>
      {confirm ? (
        <ConfirmDialog
          message={
            confirm === "delete"
              ? "Delete this route and its history? A later flood can find it again."
              : "Resetting the ACK stats will affect this route's ranking. Are you sure?"
          }
          action={confirm === "delete" ? "Delete" : "Reset"}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            setConfirm(null);
            if (confirm === "delete") onDelete(candidate.id);
            else onReset(candidate.id);
          }}
        />
      ) : null}
    </li>
  );
}

export function PathPanel() {
  const book = useActiveBook();
  const repeaters = useDesk((state) => state.desk.repeaters);
  const region = useDesk((state) => state.desk.trafficRegion);
  const hideOutside = useDesk((state) => state.desk.hideOutside);
  const selectPath = useDesk((state) => state.selectPath);
  const placeCandidate = useDesk((state) => state.placeCandidate);
  const togglePathLock = useDesk((state) => state.togglePathLock);
  const resetPathStats = useDesk((state) => state.resetPathStats);
  const deletePath = useDesk((state) => state.deletePath);
  const viewedId = useDesk((state) => state.viewedId);
  const playback = useDesk((state) => state.playback);
  const showNode = useDesk((state) => state.showNode);
  const desk = useDesk((state) => state.desk);
  const toggleOutside = useDesk((state) => state.toggleOutside);
  const setRegion = useDesk((state) => state.setRegion);
  const clearPath = useDesk((state) => state.clearPath);
  const flood = useDesk((state) => state.flood);
  const linked = useDesk((state) => state.radio.phase === "linked");
  const mode = useDesk((state) => state.desk.mode ?? "contacts");
  const contact = useDesk((state) => state.desk.contacts.find((item) => item.id === state.desk.activeId) ?? state.desk.contacts[0]);
  const selfName = useDesk((state) => state.desk.self?.name);
  const fromName = selfName || contact?.origin || "This radio";
  const toName = contact?.name || "Contact";
  const [regionDraft, setRegionDraft] = useState("");

  const ordered = lineUp(book.candidates, book.queue);
  const storedIds = book.candidates.map((candidate) => candidate.id);
  const latest = findCandidate(book, book.radioSlotId);
  const committed = findCandidate(book, book.committedId);
  const diverged = latest && committed && latest.id !== committed.id;
  const highlighted = playback?.phase === "direct" && playback.pathId ? playback.pathId : (viewedId ?? ordered[0]?.id ?? null);
  const firstOpen = firstTry(book);

  if (mode === "repeaters") return <NeighborColumn />;

  if (mode === "traces") return <TraceResult />;

  return (
    <aside className="flex h-full min-h-0 flex-1 flex-col gap-5 overflow-y-auto border-t border-border px-4 py-5 lg:border-t-0 lg:px-5">
      <div>
        <h2 className="text-lg font-medium tracking-tight">Pathbook</h2>
        <p className="text-sm text-pretty text-muted-foreground">
          {diverged
            ? "The return changed what the radio would keep. The next send did not."
            : "The return is also the path the next send will use."}
        </p>
      </div>

      <section className="flex flex-col gap-3">
        <h3 className="text-xs font-medium tracking-wide text-subtle uppercase">Candidates</h3>
        <p className="text-xs text-pretty text-subtle">
          The score is the estimated chance of an ack, out of 100. Recent results count most. Sends start at the top. Click a position to move a path. Lock it to keep that spot. A message gets two tries, then floods once. With no routes stored, it floods up to twice.
        </p>
        <ol className="flex flex-col gap-2">
          {ordered.map((candidate, index) => (
            <CandidateRow
              key={candidate.id}
              candidate={candidate}
              position={index + 1}
              total={ordered.length}
              color={ROUTE_SWATCH[routeColorIndex(storedIds, candidate.id)] ?? ROUTE_SWATCH[0]}
              lead={candidate.id === firstOpen?.id}
              selected={candidate.id === highlighted}
              radio={candidate.id === book.radioSlotId}
              fromName={fromName}
              toName={toName}
              repeaters={repeaters}
              candidates={book.candidates}
              onSelect={selectPath}
              onPlace={placeCandidate}
              onLock={togglePathLock}
              onReset={resetPathStats}
              onDelete={deletePath}
              onNode={(stop) => {
                const point = nodeAt(desk, contact, stop);
                if (point) showNode(point);
              }}
            />
          ))}
        </ol>
      </section>

      <div className="flex flex-col gap-2">
        <Button variant="secondary" onClick={toggleOutside} disabled={!region}>
          {region
            ? hideOutside
              ? "Show every repeater"
              : `Hide repeaters outside ${region}`
            : "Radio is unscoped"}
        </Button>
        <form
          className="flex flex-col gap-2"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            setRegion(regionDraft);
          }}
        >
          <label className="text-xs text-subtle" htmlFor="region">
            {linked
              ? region
                ? `Radio region is ${region}. Checked every 20 seconds.`
                : "The radio is unscoped. Checked every 20 seconds."
              : "Region from the last time the radio was linked."}
          </label>
          <div className="flex gap-2">
            <input
              id="region"
              value={regionDraft}
              onChange={(event) => setRegionDraft(event.target.value)}
              placeholder={region || "imw"}
              disabled={!linked}
              className="h-11 min-w-0 flex-1 rounded-md border border-border bg-card px-3 text-sm outline-none placeholder:text-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              autoComplete="off"
              autoCapitalize="none"
            />
            <Button
              type="submit"
              variant="secondary"
              disabled={!linked || !regionDraft.trim()}
              className={lit(linked && Boolean(regionDraft.trim()))}
            >
              Set on radio
            </Button>
          </div>
        </form>
        <Button variant="secondary" onClick={clearPath} disabled={!linked && !book.radioSlotId}>
          Clear stored path
        </Button>
        <p className="text-xs text-pretty text-subtle">
          Clears the path this radio holds for this contact. Other saved routes stay, and are tried before a flood.
        </p>
        <Button onClick={flood} disabled={!linked}>
          Flood for a path
        </Button>
        <p className="text-xs text-pretty text-subtle">
          Flood sends a one-character probe with no saved path. Repeat it. Each reply can take a different route. Eight are kept.
        </p>
      </div>
    </aside>
  );
}
