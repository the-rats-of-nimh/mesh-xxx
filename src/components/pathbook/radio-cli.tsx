import { Terminal } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { hashModeFromReply, readPathHashMode, runRadioCli, setPathHashMode } from "@/lib/radio/link";
import { useDesk } from "@/lib/pathbook/store";
import { cn } from "@/lib/utils";

const SIZES = [
  { mode: 0, label: "1 byte" },
  { mode: 1, label: "2 bytes" },
  { mode: 2, label: "3 bytes" },
] as const;

type Line = { id: number; kind: "in" | "out" | "err"; text: string };

export function RadioCli() {
  const linked = useDesk((state) => state.radio.phase === "linked");
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<0 | 1 | 2 | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const nextId = useRef(1);
  const log = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);

  const push = (kind: Line["kind"], text: string) => {
    const id = nextId.current;
    nextId.current += 1;
    setLines((current) => [...current, { id, kind, text }]);
  };

  const run = async (command: string) => {
    const trimmed = command.trim();
    if (!trimmed || busy) return;
    push("in", trimmed);
    setBusy(true);
    try {
      const reply = await runRadioCli(trimmed);
      push("out", reply.trim() || "(no reply)");
      if (trimmed === "get path.hash.mode" || trimmed.startsWith("set path.hash.mode")) {
        const found = hashModeFromReply(reply);
        if (found != null) setMode(found);
      }
    } catch (error) {
      push("err", error instanceof Error ? error.message : "The command failed.");
    } finally {
      setBusy(false);
    }
  };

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

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [lines.length]);

  useEffect(() => {
    if (!open || !linked) return;
    let cancel = false;
    void readPathHashMode()
      .then((current) => {
        if (!cancel) setMode(current);
      })
      .catch((error: unknown) => {
        if (!cancel) push("err", error instanceof Error ? error.message : "The radio did not report its hash size.");
      });
    return () => {
      cancel = true;
    };
    // Read once when the console opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, linked]);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const command = draft;
    setDraft("");
    void run(command);
  };

  return (
    <div className="relative" ref={root}>
      <Button
        variant="secondary"
        aria-label="Radio command line"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={cn("size-11 px-0", open ? "ring-2 ring-foreground/40" : "")}
      >
        <Terminal className="size-5" aria-hidden />
      </Button>
      {open ? (
        <div className="absolute top-full right-0 z-30 mt-2 flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-3 rounded-lg border border-border bg-card p-3 text-sm shadow-lg">
          <div>
            <p className="font-medium">Radio</p>
            <p className="text-xs text-pretty text-muted-foreground">
              Hash size on messages this radio sends. 2 bytes is <span className="font-mono">set path.hash.mode 1</span>.
            </p>
          </div>
          <div className="flex gap-2">
            {SIZES.map((size) => (
              <button
                key={size.mode}
                type="button"
                disabled={!linked || busy}
                aria-pressed={mode === size.mode}
                onClick={() => {
                  void (async () => {
                    push("in", `set path.hash.mode ${size.mode}`);
                    setBusy(true);
                    try {
                      await setPathHashMode(size.mode);
                      const next = await readPathHashMode();
                      setMode(next);
                      push("out", next == null ? "Set. This firmware did not report the size back." : String(next));
                    } catch (error) {
                      push("err", error instanceof Error ? error.message : "The radio did not change the hash size.");
                    } finally {
                      setBusy(false);
                    }
                  })();
                }}
                className={cn(
                  "h-11 flex-1 rounded-md border border-border px-2 text-xs disabled:opacity-40",
                  mode === size.mode ? "border-sky-400/80 text-sky-300" : "text-foreground",
                )}
              >
                {size.label}
              </button>
            ))}
          </div>
          <div ref={log} className="flex max-h-56 min-h-24 flex-col gap-1 overflow-y-auto rounded-md border border-border bg-background p-2 font-mono text-xs">
            {lines.length === 0 ? <p className="text-subtle">{linked ? "Reading the radio…" : "Link the radio first."}</p> : null}
            {lines.map((line) => (
              <p key={line.id} className={line.kind === "err" ? "text-bad" : line.kind === "in" ? "text-subtle" : "text-foreground"}>
                {line.kind === "in" ? `> ${line.text}` : line.text}
              </p>
            ))}
          </div>
          <form onSubmit={onSubmit} className="flex gap-2">
            <input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              disabled={!linked || busy}
              placeholder={linked ? "get name" : "Radio is not linked"}
              className="h-11 min-w-0 flex-1 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground outline-none placeholder:font-sans placeholder:text-subtle disabled:opacity-50"
              autoComplete="off"
              spellCheck={false}
            />
          </form>
        </div>
      ) : null}
    </div>
  );
}
