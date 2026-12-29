import { Eye, Send } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, lit, litIcon } from "@/components/ui/button";
import { findCandidate } from "@/lib/pathbook/book";
import { firstTry } from "@/lib/pathbook/regions";
import { bubblePaint } from "@/lib/pathbook/bubble";
import { useActiveBook, useDesk } from "@/lib/pathbook/store";
import type { ChatMessage } from "@/lib/pathbook/types";
import type { Playback } from "@/lib/pathbook/store";
import { cn } from "@/lib/utils";

function resultText(message: ChatMessage, playback: Playback | null): string {
  if (message.result === "queued") return message.sending ? "Sending" : "Queued";
  const live = message.result === "pending" && playback?.messageId === message.id ? playback : null;
  if (message.result === "pending" && live?.phase === "flood") return live.steps === 0 ? "Flooding." : "Stored routes missed. Flooding.";
  if (message.result === "pending" && live?.phase === "direct") return `Route ${live.step} of ${live.steps}`;
  if (message.result === "pending") return "Waiting";
  if (message.result === "acked") return "Ack";
  if (message.result === "flooded") return "Flooded";
  if (message.result === "timeout") return "No ack";
  return "";
}

function clock(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function Thread() {
  const book = useActiveBook();
  const contact = useDesk(
    (state) => state.desk.contacts.find((item) => item.id === state.desk.activeId) ?? state.desk.contacts[0],
  );
  const send = useDesk((state) => state.send);
  const cancel = useDesk((state) => state.cancel);
  const selectPath = useDesk((state) => state.selectPath);
  const playback = useDesk((state) => state.playback);
  const linked = useDesk((state) => state.radio.phase === "linked");
  const offline = !linked;
  const paint = bubblePaint(useDesk((state) => state.desk.user?.bubble));
  const repeaters = useDesk((state) => state.desk.repeaters);
  const region = useDesk((state) => state.desk.trafficRegion);
  const [draft, setDraft] = useState("");
  const end = useRef<HTMLLIElement>(null);
  const lead = firstTry(book, repeaters, region);
  const hopCount = lead?.hops.length ?? 0;

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [book.messages.length, contact?.id]);

  const ordered = [...book.messages].sort((a, b) => a.at - b.at);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!send(draft)) return;
    setDraft("");
  }

  const canSend = !offline && Boolean(draft.trim()) && Boolean(contact?.publicKey);

  return (
    <section className="flex h-full min-h-0 flex-1 flex-col border-t border-border lg:border-t-0 lg:border-x" aria-label="Messages">
      <div className="px-4 pt-4 lg:px-5">
        <h2 className="text-lg font-medium tracking-tight">{contact?.name ?? "Messages"}</h2>
        <p className="text-sm text-muted-foreground">
          {offline ? "Not linked. A message stays in this box until the radio is connected." : contact ? "Direct messages" : "Choose a contact"}
        </p>
      </div>
      <ol className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4 lg:px-5" role="log" aria-live="polite">
        {ordered.length === 0 ? (
          <li className="text-sm text-muted-foreground">No messages yet.</li>
        ) : (
          ordered.map((message) => {
            const mine = message.from === "me";
            const flooded = mine && message.result === "flooded";
            const path = findCandidate(book, message.pathId);
            const status = resultText(message, playback);
            const queued = mine && message.result === "queued" && !message.sending;
            return (
              <li key={message.id} className={cn("flex max-w-[85%] flex-col gap-1", mine ? "self-end items-end" : "self-start items-start")}>
                <p
                  className={cn("rounded-lg px-3 py-2 text-sm text-pretty", !mine && "bg-muted text-foreground")}
                  style={mine ? { background: flooded ? paint.flood : paint.fill, color: flooded ? paint.floodInk : paint.ink } : undefined}
                >
                  {message.text}
                </p>
                <p className="flex flex-wrap items-center gap-1 text-xs text-subtle" suppressHydrationWarning>
                  <time dateTime={new Date(message.at).toISOString()}>{clock(message.at)}</time>
                  <button
                    type="button"
                    aria-label={path ? "Show this path in the pathbook" : "No path was recorded for this message"}
                    disabled={!path}
                    onClick={() => path && selectPath(path.id)}
                    className={cn(
                      "inline-flex size-4 items-center justify-center rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                      path ? "text-foreground hover:text-route-0" : "cursor-default text-subtle/40",
                    )}
                  >
                    <Eye className="size-3" aria-hidden />
                  </button>
                  {path ? <span>· {path.hops.length} {path.hops.length === 1 ? "hop" : "hops"}</span> : null}
                  {status ? <span>· {status}</span> : null}
                  {queued ? (
                    <button
                      type="button"
                      onClick={() => cancel(message.id)}
                      className="text-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      Cancel
                    </button>
                  ) : null}
                  {flooded ? (
                    <button
                      type="button"
                      disabled={offline}
                      onClick={() => send(message.text)}
                      className="text-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-40"
                    >
                      Retry
                    </button>
                  ) : null}
                </p>
              </li>
            );
          })
        )}
        <li ref={end} className="h-0" aria-hidden />
      </ol>
      <form onSubmit={onSubmit} className="flex items-center gap-2 border-t border-border px-4 py-3 lg:px-5">
        <label className="sr-only" htmlFor="draft">
          Message
        </label>
        <input
          id="draft"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={
            offline
              ? "Radio is not linked"
              : lead
                ? hopCount === 0
                  ? "Send direct"
                  : `Send on ${hopCount} ${hopCount === 1 ? "hop" : "hops"}`
                : "Flood. No stored path."
          }
          disabled={offline}
          className="h-11 min-w-0 flex-1 rounded-md border border-border bg-card px-3 text-sm text-foreground outline-none placeholder:text-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
          autoComplete="off"
          suppressHydrationWarning
        />
        <Button
          type="submit"
          variant="secondary"
          disabled={!canSend}
          aria-label="Send"
          className={cn("size-11 px-0", lit(canSend))}
        >
          <Send className={cn("size-5", litIcon(canSend))} aria-hidden />
        </Button>
      </form>
    </section>
  );
}
