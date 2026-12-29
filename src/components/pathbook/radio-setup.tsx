import { useEffect, useRef, useState } from "react";
import { Button, lit } from "@/components/ui/button";
import { useDesk } from "@/lib/pathbook/store";
import { US_MESH } from "@/lib/radio/setup";
import { cn } from "@/lib/utils";

function field(value: string, onChange: (value: string) => void, label: string) {
  return (
    <label className="flex flex-col gap-1 text-xs text-subtle">
      {label}
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground"
      />
    </label>
  );
}

export function RadioSetup() {
  const self = useDesk((state) => state.desk.self);
  const region = useDesk((state) => state.desk.trafficRegion);
  const user = useDesk((state) => state.desk.user);
  const linked = useDesk((state) => state.radio.phase === "linked");
  const configure = useDesk((state) => state.configureRadio);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(self?.name && self.name !== "This radio" ? self.name : "");
  const [regionDraft, setRegionDraft] = useState(region || "imw");
  const [mhz, setMhz] = useState("910.525");
  const [bw, setBw] = useState("62.5");
  const [sf, setSf] = useState(String(US_MESH.sf));
  const [cr, setCr] = useState(String(US_MESH.cr));
  const [power, setPower] = useState(String(self?.radio?.txPower || self?.radio?.maxTxPower || 22));
  const [writePin, setWritePin] = useState(user?.lat != null && user.lon != null);
  const [advanced, setAdvanced] = useState(false);
  const [error, setError] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const pin = user?.lat != null && user.lon != null ? user : self?.lat != null && self.lon != null ? self : null;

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
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="text-xs text-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        Set up
      </button>
      {open ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const problem = configure({
              name,
              region: regionDraft,
              mhz,
              bwKhz: bw,
              sf,
              cr,
              txPower: power,
              writePin,
              lat: pin?.lat ?? null,
              lon: pin?.lon ?? null,
              maxTxPower: self?.radio?.maxTxPower ?? 22,
            });
            if (problem) {
              setError(problem);
              return;
            }
            setError("");
            setOpen(false);
          }}
          className="absolute top-full right-0 z-30 mt-2 flex w-80 flex-col gap-3 rounded-lg border border-border bg-card p-3 text-sm shadow-lg"
        >
          <div>
            <p className="font-medium">Set up this radio</p>
            <p className="text-xs text-pretty text-muted-foreground">
              Writes the US mesh settings, then reboots. It is ready only if the radio reports those settings back.
            </p>
          </div>
          {field(name, setName, "Name")}
          {field(regionDraft, setRegionDraft, "Region")}
          {field(power, setPower, `TX power, dBm. Max ${self?.radio?.maxTxPower || 22}.`)}
          <label className="flex items-center justify-between gap-3 text-xs">
            <span>
              {pin ? `Advert pin ${pin.lat?.toFixed(4)}, ${pin.lon?.toFixed(4)}` : "No pin saved yet"}
            </span>
            <input type="checkbox" checked={writePin} onChange={(event) => setWritePin(event.target.checked)} disabled={!pin} />
          </label>
          <div className="flex items-center justify-between gap-2">
            <button type="button" className="text-xs text-foreground underline-offset-2 hover:underline" onClick={() => setAdvanced((value) => !value)}>
              {advanced ? "Hide radio settings" : "Radio settings"}
            </button>
            <button
              type="button"
              className="text-xs text-foreground underline-offset-2 hover:underline"
              onClick={() => {
                setMhz("910.525");
                setBw("62.5");
                setSf("7");
                setCr("5");
                setRegionDraft("imw");
              }}
            >
              US mesh
            </button>
          </div>
          {advanced ? (
            <div className="grid grid-cols-2 gap-2">
              {field(mhz, setMhz, "MHz")}
              {field(bw, setBw, "Bandwidth kHz")}
              {field(sf, setSf, "Spreading factor")}
              {field(cr, setCr, "Coding rate")}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">910.525 MHz · BW 62.5 kHz · SF7 · CR5</p>
          )}
          {error ? <p className="text-xs text-bad">{error}</p> : null}
          <Button type="submit" variant="secondary" disabled={!linked} className={cn("self-start", lit(linked))}>
            Apply
          </Button>
        </form>
      ) : null}
    </div>
  );
}
