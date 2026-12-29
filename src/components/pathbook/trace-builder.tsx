import { useEffect, useState } from "react";
import { Info, Trash2 } from "lucide-react";
import { Button, lit } from "@/components/ui/button";
import { nodeAt, repeaterKey } from "@/lib/pathbook/geo";
import { useDesk } from "@/lib/pathbook/store";
import type { RouteTrace, TraceHop } from "@/lib/pathbook/types";
import { cn } from "@/lib/utils";

function previousName(trace: RouteTrace, index: number): string {
  if (index <= 0) return "me";
  return trace.hops[index - 1]?.name ?? "the previous hop";
}

export function RouteBuilder() {
  const desk = useDesk((state) => state.desk);
  const trace = (desk.traces ?? []).find((item) => item.id === desk.activeTraceId);
  const rename = useDesk((state) => state.renameTrace);
  const removeHop = useDesk((state) => state.removeHop);
  const deleteTrace = useDesk((state) => state.deleteTrace);
  const toggleHop = useDesk((state) => state.toggleHop);
  const moveHop = useDesk((state) => state.moveHop);
  const run = useDesk((state) => state.runBuiltTrace);
  const tracing = useDesk((state) => state.tracing);
  const linked = useDesk((state) => state.radio.phase === "linked");
  const [drag, setDrag] = useState<number | null>(null);
  const [draftName, setDraftName] = useState(trace?.name ?? "");
  useEffect(() => {
    setDraftName(trace?.name ?? "");
  }, [trace?.id, trace?.name]);
  const repeaters = [...desk.repeaters].sort((a, b) => a.name.localeCompare(b.name));

  if (!trace) {
    return (
      <section className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto border-t border-border px-4 py-4 lg:border-t-0 lg:border-x lg:px-5">
        <h2 className="text-lg font-medium tracking-tight">Route builder</h2>
        <p className="mt-2 text-sm text-muted-foreground">Create a trace, then add the repeaters you want it to follow.</p>
      </section>
    );
  }

  const shownName = trace.name;
  const canRun = linked && !tracing && trace.hops.length > 0;

  return (
    <section className="flex h-full min-h-0 flex-1 flex-col border-t border-border lg:border-t-0 lg:border-x" aria-label="Route builder">
      <div className="px-4 pt-4 lg:px-5">
        <h2 className="text-lg font-medium tracking-tight">Route builder</h2>
        <p className="text-sm text-muted-foreground">Add repeaters from the list or the map. Drag a row to change the order.</p>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4 lg:px-5">
        <input
          value={draftName}
          aria-label="Trace name"
          onChange={(event) => setDraftName(event.target.value)}
          onBlur={() => {
            const trimmed = draftName.trim();
            if (trimmed) rename(trimmed);
            else setDraftName(trace.name);
          }}
          className="h-11 rounded-md border border-border bg-card px-3 text-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        />
        <label className="text-xs text-subtle" htmlFor="add-repeater">
          Add a repeater
        </label>
        <select
          id="add-repeater"
          value=""
          onChange={(event) => {
            if (event.target.value) toggleHop(event.target.value);
          }}
          className="h-11 rounded-md border border-border bg-card px-3 text-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <option value="">Choose a repeater</option>
          {repeaters.map((repeater) => (
            <option key={repeaterKey(repeater)} value={repeaterKey(repeater)}>
              {repeater.name}
            </option>
          ))}
        </select>
        <ol className="flex flex-col gap-2">
          {trace.hops.length === 0 ? <li className="text-sm text-muted-foreground">No repeaters yet.</li> : null}
          {trace.hops.map((hop, index) => (
            <li
              key={`${index}-${hop.publicKey || hop.hash}`}
              draggable
              onDragStart={() => setDrag(index)}
              onDragOver={(event) => event.preventDefault()}
              onDrop={() => {
                if (drag == null) return;
                moveHop(drag, index);
                setDrag(null);
              }}
              className="rounded-lg border border-border bg-card px-3 py-2"
            >
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 cursor-grab text-sm font-medium">{hop.name}</span>
                <button
                  type="button"
                  aria-label={`Remove ${hop.name}`}
                  onClick={() => removeHop(index)}
                  className="flex size-8 items-center justify-center rounded-md text-subtle hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <Trash2 className="size-3.5" aria-hidden />
                </button>
              </div>
              {hop.sight === "blocked" ? (
                <p className="mt-1 text-xs text-bad">No line of sight from {previousName(trace, index)}.</p>
              ) : null}
            </li>
          ))}
        </ol>
        <Button variant="secondary" onClick={run} disabled={!canRun} className={lit(canRun)}>
          {tracing ? "Tracing" : "Run trace"}
        </Button>
        <Button variant="secondary" onClick={deleteTrace}>
          Delete trace
        </Button>
        <p className="text-xs text-pretty text-subtle">
          {shownName} is sent as one directed trace. The radio only reports a result if the path comes back.
        </p>
      </div>
    </section>
  );
}

function ResultRoute({ trace }: { trace: RouteTrace }) {
  const desk = useDesk((state) => state.desk);
  const showNode = useDesk((state) => state.showNode);
  const [open, setOpen] = useState(false);
  const result = trace.result;
  const timedOut = result?.status === "timeout";
  const hops = trace.hops.length;
  return (
    <li className={cn("rounded-lg border px-3 py-3", timedOut ? "border-bad/70" : "border-border bg-card")}>
      <div className="flex items-start justify-between gap-3">
        <div className={cn("flex min-w-0 items-center gap-2 text-sm font-medium", timedOut ? "text-bad" : "")}>
          <span className="tabular-nums">
            {hops} {hops === 1 ? "hop" : "hops"}
          </span>
          <button
            type="button"
            aria-expanded={open}
            aria-label={open ? "Hide route" : "Show route"}
            onClick={() => setOpen((current) => !current)}
            className="inline-flex text-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <Info className="size-4" strokeWidth={2} aria-hidden />
          </button>
        </div>
        <span className={cn("text-sm font-medium", timedOut ? "text-bad" : result?.status === "answered" ? "text-ok" : "text-subtle")}>
          {result?.status === "pending" ? "Tracing" : result?.status === "timeout" ? "Timed out" : "Answered"}
        </span>
      </div>
      {open ? (
        <ol className="mt-3 flex flex-col rounded-md border border-border bg-background p-3 text-xs">
          {[{ name: "Me", hash: "" }, ...trace.hops].map((stop, index) => {
            const hop = index === 0 ? null : (stop as TraceHop);
            const snr = hop && result ? result.snrs[index - 1] : undefined;
            return (
              <li key={`${trace.id}-${index}`}>
                <button
                  type="button"
                  onClick={() => {
                    const point = nodeAt(
                      desk,
                      undefined,
                      index === 0 ? { role: "self", name: "Me" } : { role: "repeater", name: stop.name, hash: hop?.hash },
                    );
                    if (point) showNode(point);
                  }}
                  className="flex w-full items-center gap-2 text-left hover:text-foreground"
                >
                  <span className={cn("size-2 shrink-0 rounded-full border", index === 0 ? "bg-transparent" : "bg-foreground")} aria-hidden />
                  <span className="min-w-0 flex-1 leading-none">{stop.name}</span>
                  {snr != null ? <span className="tabular-nums text-subtle">{snr.toFixed(1)} dB</span> : null}
                </button>
              </li>
            );
          })}
        </ol>
      ) : null}
    </li>
  );
}

export function TraceResult() {
  const desk = useDesk((state) => state.desk);
  const trace = (desk.traces ?? []).find((item) => item.id === desk.activeTraceId);
  return (
    <aside className="flex h-full min-h-0 flex-1 flex-col gap-5 overflow-y-auto border-t border-border px-4 py-5 lg:border-t-0 lg:px-5">
      <div>
        <h2 className="text-lg font-medium tracking-tight">Pathbook</h2>
        <p className="text-sm text-pretty text-muted-foreground">
          {trace ? `The last result for ${trace.name}.` : "Select a trace to see its result."}
        </p>
      </div>
      {trace?.result ? (
        <ol>
          <ResultRoute trace={trace} />
        </ol>
      ) : (
        <p className="text-sm text-muted-foreground">This trace has not been run.</p>
      )}
    </aside>
  );
}