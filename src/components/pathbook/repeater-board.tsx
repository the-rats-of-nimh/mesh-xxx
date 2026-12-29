import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { refreshRepeater, useRepeaterWatch } from "@/lib/radio/repeater-watch";
import { loadStatsSnapshot } from "@/lib/radio/stats-cache";
import { useDesk } from "@/lib/pathbook/store";
import { cn } from "@/lib/utils";

function clock(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function formatRetrieved(at: number): string {
  return new Date(at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function duration(seconds: number | null): string {
  if (seconds == null) return "—";
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function air(seconds: number | null): string {
  if (seconds == null) return "—";
  if (seconds < 90) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes}m`;
  return `${(seconds / 3600).toFixed(1)}h`;
}

function Meter({ label, value, unit, width, tone }: { label: string; value: string; unit?: string; width: number; tone?: string }) {
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-3">
      <p className="text-xs text-subtle">{label}</p>
      <p className={`mt-1 text-2xl font-medium tabular-nums ${tone ?? "text-foreground"}`}>
        {value}
        {unit ? <span className="ml-1 text-sm font-normal text-subtle">{unit}</span> : null}
      </p>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-foreground/70" style={{ width: `${Math.max(0, Math.min(100, width))}%` }} />
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-3">
      <p className="text-xs text-subtle">{label}</p>
      <p className="mt-1 text-lg font-medium tabular-nums text-foreground">{value}</p>
    </div>
  );
}

export function RepeaterBoard() {
  const repeater = useDesk((state) =>
    state.desk.repeaters.find((item) => item.publicKey && item.publicKey === state.desk.activeRepeaterId),
  );
  const linked = useDesk((state) => state.radio.phase === "linked");
  const key = repeater?.publicKey ?? "";
  const watch = useRepeaterWatch(key, linked);
  const stats = watch?.stats ?? (key ? loadStatsSnapshot(key) : null);
  const health = stats?.health ?? null;

  if (!repeater) {
    return (
      <section className="flex h-full min-h-0 flex-1 flex-col px-4 py-5 lg:px-5" aria-label="Repeater">
        <h2 className="text-lg font-medium tracking-tight">Repeater</h2>
        <p className="mt-1 text-sm text-muted-foreground">Choose a favorite repeater.</p>
      </section>
    );
  }

  const battery = health?.batteryV ?? null;
  const noise = health?.noiseDbm ?? null;
  const queue = health?.queue ?? null;
  const sensors = (health?.sensors ?? []).filter((sensor) => sensor.label !== "Voltage" || battery == null);
  const when = watch?.nextAt ? `Refreshing at ${clock(watch.nextAt)}` : "Waiting for the radio.";
  const status = !linked
    ? "Connect the radio to read this repeater."
    : watch?.reading && !health
      ? "Reading the repeater…"
      : watch
        ? `${watch.error ? `${watch.error} ` : ""}${when}`
        : "Waiting for the radio.";

  return (
    <section key={key} className="flex h-full min-h-0 flex-1 flex-col px-4 lg:px-5" aria-label={repeater.name}>
      <div className="flex shrink-0 items-start justify-between gap-3 pt-5">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-medium tracking-tight">{repeater.name}</h2>
          <p className="text-sm text-muted-foreground">{status}</p>
          {stats ? <p className="mt-1 text-xs text-subtle">Retrieved {formatRetrieved(stats.at)}</p> : null}
        </div>
        <Button
          type="button"
          variant="secondary"
          aria-label="Refresh repeater"
          aria-busy={watch?.reading ?? false}
          disabled={!linked || !watch || watch.busy}
          className="size-11 shrink-0 px-0"
          onClick={() => refreshRepeater(key)}
        >
          <RefreshCw className={cn("size-5", watch?.reading && "motion-safe:animate-spin")} aria-hidden />
        </Button>
      </div>
      <div className="mt-4 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pb-5">
      <div className="grid grid-cols-2 gap-3">
        <Meter
          label="Battery"
          value={battery == null ? "—" : battery.toFixed(2)}
          unit={battery == null ? undefined : "V"}
          width={battery == null ? 0 : ((battery - 3.2) / 1) * 100}
        />
        <Meter
          label="Noise floor"
          value={noise == null ? "—" : String(noise)}
          unit={noise == null ? undefined : "dBm"}
          width={noise == null ? 0 : ((noise + 140) / 60) * 100}
          tone={noise != null && noise > -100 ? "text-bad" : undefined}
        />
        <Meter
          label="Transmit queue"
          value={queue == null ? "—" : String(queue)}
          width={queue == null ? 0 : Math.min(100, queue * 20)}
          tone={queue != null && queue > 3 ? "text-bad" : undefined}
        />
        <Meter
          label="Last SNR"
          value={health?.snr == null ? "—" : health.snr.toFixed(1)}
          unit={health?.snr == null ? undefined : "dB"}
          width={health?.snr == null ? 0 : ((health.snr + 10) / 20) * 100}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Stat label="Uptime" value={duration(health?.uptimeSec ?? null)} />
        <Stat label="TX airtime" value={air(health?.txAirSec ?? null)} />
        <Stat label="RX airtime" value={air(health?.rxAirSec ?? null)} />
        <Stat label="Last RSSI" value={health?.rssi == null ? "—" : `${health.rssi} dBm`} />
        <Stat label="Packets sent" value={health?.sent == null ? "—" : health.sent.toLocaleString()} />
        <Stat label="Packets heard" value={health?.recv == null ? "—" : health.recv.toLocaleString()} />
        <Stat label="Sent flood / direct" value={health ? `${health.sentFlood ?? "—"} / ${health.sentDirect ?? "—"}` : "—"} />
        <Stat label="Heard flood / direct" value={health ? `${health.recvFlood ?? "—"} / ${health.recvDirect ?? "—"}` : "—"} />
        <Stat label="Duplicates flood / direct" value={health ? `${health.floodDups ?? "—"} / ${health.directDups ?? "—"}` : "—"} />
        <Stat label="Errors" value={health ? `${health.errors ?? 0} flag · ${health.recvErrors ?? 0} rx` : "—"} />
      </div>
      {sensors.length > 0 ? (
        <div className="grid grid-cols-2 gap-3">
          {sensors.map((sensor) => (
            <Stat key={`${sensor.label}-${sensor.value}`} label={sensor.label} value={sensor.value} />
          ))}
        </div>
      ) : null}
      </div>
    </section>
  );
}

