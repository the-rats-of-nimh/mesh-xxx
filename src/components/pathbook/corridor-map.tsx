import { MeshMap } from "@/components/pathbook/mesh-map";
import { companionOf, findRepeater, hopKey, mapScene, repeaterKey, widestPath } from "@/lib/pathbook/geo";
import { useActiveBook, useDesk } from "@/lib/pathbook/store";
import type { MapLine, MapPin } from "@/lib/pathbook/geo";
import type { DeskFile, RouteTrace } from "@/lib/pathbook/types";

function traceScene(desk: DeskFile, trace: RouteTrace | undefined): { pins: MapPin[]; lines: MapLine[] } {
  const pins: MapPin[] = [];
  const self = companionOf(desk);
  if (self) pins.push({ id: "self", name: self.name, lat: self.lat, lon: self.lon, kind: "self", labelAlways: true });
  const chosen = new Set((trace?.hops ?? []).map((hop) => hopKey(hop)));
  for (const repeater of desk.repeaters) {
    if (repeater.lat == null || repeater.lon == null) continue;
    const picked = chosen.has(repeaterKey(repeater));
    pins.push({
      id: `rep-${repeaterKey(repeater)}`,
      name: repeater.name,
      lat: repeater.lat,
      lon: repeater.lon,
      kind: "repeater",
      picked,
      labelAlways: picked,
    });
  }
  const latlngs: Array<[number, number]> = [];
  if (self) latlngs.push([self.lat, self.lon]);
  for (const hop of trace?.hops ?? []) {
    const repeater = findRepeater(desk.repeaters, hop);
    if (repeater?.lat == null || repeater.lon == null) continue;
    latlngs.push([repeater.lat, repeater.lon]);
  }
  const lines = trace && latlngs.length >= 2 ? [{ id: trace.id, latlngs, committed: true, radio: false }] : [];
  return { pins, lines };
}

function repeaterScene(desk: DeskFile): { pins: MapPin[]; lines: MapLine[] } {
  const pins: MapPin[] = [];
  const self = companionOf(desk);
  if (self) pins.push({ id: "self", name: self.name, lat: self.lat, lon: self.lon, kind: "self", labelAlways: true });
  for (const repeater of desk.repeaters) {
    if (!repeater.favorite || repeater.lat == null || repeater.lon == null) continue;
    const picked = repeater.publicKey === desk.activeRepeaterId;
    pins.push({
      id: `rep-${repeater.publicKey ?? repeater.hash}`,
      name: repeater.name,
      lat: repeater.lat,
      lon: repeater.lon,
      kind: "repeater",
      picked,
      labelAlways: picked,
    });
  }
  return { pins, lines: [] };
}

function withFocusedNeighbor(pins: MapPin[], focus: { id: string; lat: number; lon: number; name?: string; color?: string } | null): MapPin[] {
  if (!focus?.name || !focus.color) return pins;
  return [
    ...pins.filter((pin) => pin.id !== focus.id),
    { id: focus.id, name: focus.name, lat: focus.lat, lon: focus.lon, kind: "repeater", labelAlways: true, color: focus.color },
  ];
}

export function CorridorMap() {
  const book = useActiveBook();
  const desk = useDesk((state) => state.desk);
  const playback = useDesk((state) => state.playback);
  const viewedId = useDesk((state) => state.viewedId);
  const focus = useDesk((state) => state.focus);
  const fitToken = useDesk((state) => state.fitToken);
  const placing = useDesk((state) => state.placing);
  const placeAt = useDesk((state) => state.placeAt);
  const toggleHop = useDesk((state) => state.toggleHop);
  const tracing = (desk.mode ?? "contacts") === "traces";
  const browsing = (desk.mode ?? "contacts") === "repeaters";
  const trace = (desk.traces ?? []).find((item) => item.id === desk.activeTraceId);
  const contact = desk.contacts.find((item) => item.id === desk.activeId) ?? desk.contacts[0];
  const activeId = tracing ? null : playback?.phase === "flood" ? null : (playback?.pathId ?? viewedId ?? book.committedId);
  const scene = browsing ? repeaterScene(desk) : tracing ? traceScene(desk, trace) : mapScene(desk, book, contact, activeId);
  const pins = browsing ? withFocusedNeighbor(scene.pins, focus) : scene.pins;
  const widest = widestPath(desk, book, contact);
  const self = companionOf(desk);
  const fitPoints = browsing
    ? []
    : tracing
      ? scene.pins.map((pin) => [pin.lat, pin.lon] as [number, number])
      : (widest?.latlngs ?? scene.pins.map((pin) => [pin.lat, pin.lon] as [number, number]));

  return (
    <section className="flex h-full min-h-0 flex-1 flex-col gap-3 px-4 pt-4 lg:px-5" aria-label="Map">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h2 className="text-lg font-medium tracking-tight">Map</h2>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {browsing
              ? focus?.name
                ? focus.name
                : "Centered on the selected repeater."
              : tracing
              ? "Every repeater this radio has heard. Click one to add it, or click it again to take it off."
              : placing === "you"
                ? "Click the map to set your position."
                : placing === "contact"
                  ? `Click the map to place ${contact?.manualName || contact?.name || "this contact"}.`
                  : playback?.phase === "flood"
                    ? "Stored routes missed. Flooding."
                    : playback
                      ? `Route ${playback.step} of ${playback.steps}`
                      : self
                        ? self.name === "You" || self.name === "Me"
                          ? "Me is on the map."
                          : `Me at ${self.name}`
                        : desk.self?.answered
                          ? "The radio has no pinned location. Set one on Me."
                          : "This radio has no position set."}
          </p>
        </div>
        <p className="text-xs text-subtle">{browsing ? "Favorite repeaters" : tracing ? "Known repeaters" : "One route at a time"}</p>
      </div>
      <div className="bg-card min-h-0 flex-1 overflow-hidden rounded-xl">
        <MeshMap
          pins={pins}
          lines={scene.lines}
          paletteIds={tracing && trace ? [trace.id] : book.candidates.map((candidate) => candidate.id)}
          litId={playback?.pathId ?? null}
          lit={playback?.lit ?? 0}
          flooding={!tracing && playback?.phase === "flood"}
          fitKey={browsing ? "repeaters" : tracing ? `trace:${trace?.id ?? "none"}:${scene.pins.length}` : `${fitToken}:${widest?.id ?? "ends"}`}
          fitPoints={fitPoints}
          focus={focus}
          onPick={tracing ? undefined : placing ? placeAt : undefined}
          onPin={tracing ? (id) => toggleHop(id.slice(4)) : undefined}
        />
      </div>
    </section>
  );
}