import { useEffect, useRef, useState } from "react";
import type { LayerGroup, Map as LeafletMap } from "leaflet";
import { ROUTE_HEX, routeColorIndex } from "@/lib/pathbook/colors";
import type { MapLine, MapPin, NodeFocus } from "@/lib/pathbook/geo";
import { cn } from "@/lib/utils";
import "leaflet/dist/leaflet.css";

const TILES =
  "https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}.png?key=cb1_5mi3_1_162369206709eb05ed7a722a";
const ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>';

export function MeshMap({
  pins,
  lines,
  paletteIds,
  litId,
  lit: _lit,
  flooding,
  fitKey,
  fitPoints,
  focus,
  onPick,
  onPin,
}: {
  pins: MapPin[];
  lines: MapLine[];
  paletteIds: string[];
  litId: string | null;
  lit: number;
  flooding: boolean;
  fitKey: string;
  fitPoints: Array<[number, number]>;
  focus: NodeFocus | null;
  onPick?: (lat: number, lon: number) => void;
  onPin?: (id: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const groupRef = useRef<LayerGroup | null>(null);
  const pulseRef = useRef<LayerGroup | null>(null);
  const fitted = useRef("");
  const [ready, setReady] = useState(false);
  const lineKey = lines.map((line) => `${line.id}:${line.committed ? 1 : 0}:${line.radio ? 1 : 0}:${line.latlngs.map((point) => point.join(",")).join(";")}`).join("|");
  const pinKey = pins.map((pin) => `${pin.id}:${pin.lat}:${pin.lon}:${pin.kind}:${pin.picked ? 1 : 0}:${pin.color ?? ""}:${pin.name}`).join("|");
  const pulseKey = [
    flooding ? "flood" : (litId ?? ""),
    flooding ? pins.filter((pin) => pin.kind === "self" || pin.kind === "contact").map((pin) => `${pin.kind}:${pin.lat},${pin.lon}`).join("|") : (lines.find((line) => line.id === litId)?.latlngs.map((point) => point.join(",")).join(";") ?? ""),
    paletteIds.join(","),
  ].join("#");

  useEffect(() => {
    const node = host.current;
    if (!node) return;
    let cancelled = false;
    let map: LeafletMap | null = null;
    void import("leaflet").then((mod) => {
      if (cancelled || !host.current) return;
      const L = mod.default ?? mod;
      map = L.map(host.current, { zoomControl: true, attributionControl: true }).setView([39.4, -112.2], 6);
      L.tileLayer(TILES, { attribution: ATTRIBUTION, maxZoom: 20 }).addTo(map);
      groupRef.current = L.layerGroup().addTo(map);
      pulseRef.current = L.layerGroup().addTo(map);
      mapRef.current = map;
      setReady(true);
      window.setTimeout(() => map?.invalidateSize(), 0);
    });
    return () => {
      cancelled = true;
      map?.remove();
      mapRef.current = null;
      groupRef.current = null;
      pulseRef.current = null;
      fitted.current = "";
      setReady(false);
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = groupRef.current;
    if (!map || !group || !ready) return;
    let cancelled = false;
    void import("leaflet").then((mod) => {
      if (cancelled || mapRef.current !== map) return;
      const L = mod.default ?? mod;
      group.clearLayers();
      for (const line of lines) {
        const color = ROUTE_HEX[routeColorIndex(paletteIds, line.id)] ?? ROUTE_HEX[0];
        L.polyline(line.latlngs, {
          color,
          weight: line.id === litId ? 6 : line.committed ? 5 : 3,
          opacity: line.id === litId ? 1 : line.committed ? 0.95 : 0.7,
          dashArray: line.radio && !line.committed ? "7 6" : undefined,
        }).addTo(group);
      }
      const self = pins.find((pin) => pin.kind === "self");
      const contact = pins.find((pin) => pin.kind === "contact");
      if (flooding && self && contact) {
        L.polyline(
          [
            [self.lat, self.lon],
            [contact.lat, contact.lon],
          ],
          { color: "#e7e6e1", weight: 4, dashArray: "2 10", opacity: 0.95 },
        ).addTo(group);
      }
      for (const pin of pins) {
        const markerColor = pin.color ?? (pin.picked ? "#d08a5a" : pin.kind === "self" ? "#8aa384" : "#e7e6e1");
        const marker = L.circleMarker([pin.lat, pin.lon], {
          radius: pin.color ? 8 : pin.kind === "self" ? 9 : pin.picked ? 8 : pin.kind === "contact" ? 7 : 5,
          color: markerColor,
          weight: pin.color || pin.kind !== "repeater" || pin.picked ? 2 : 1,
          fillColor: pin.color ?? (pin.picked ? "#d08a5a" : pin.kind === "self" ? "#8aa384" : "#181a17"),
          fillOpacity: 1,
        }).addTo(group);
        marker.bindTooltip(pin.kind === "self" ? (pin.name === "Me" || pin.name === "You" ? "Me" : `Me · ${pin.name}`) : pin.name, {
          permanent: pin.labelAlways !== false,
          direction: "top",
          className: "mesh-tip",
          offset: [0, -8],
        });
        if (onPin && pin.kind === "repeater") {
          marker.on("click", (event) => {
            L.DomEvent.stopPropagation(event);
            onPin(pin.id);
          });
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [ready, lineKey, pinKey, paletteIds, litId, flooding, onPin]);

  useEffect(() => {
    const map = mapRef.current;
    const pulses = pulseRef.current;
    if (!map || !pulses || !ready) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let cancelled = false;
    let frame = 0;
    void import("leaflet").then((mod) => {
      if (cancelled || mapRef.current !== map) return;
      const L = mod.default ?? mod;
      pulses.clearLayers();
      if (reduce) return;
      const active = lines.find((line) => line.id === litId);
      const self = pins.find((pin) => pin.kind === "self");
      const contact = pins.find((pin) => pin.kind === "contact");
      const points =
        flooding && self && contact
          ? [
              [self.lat, self.lon] as [number, number],
              [contact.lat, contact.lon] as [number, number],
            ]
          : active && active.latlngs.length >= 2
            ? active.latlngs
            : null;
      if (!points) return;
      const color = flooding ? "#f4f1ea" : (ROUTE_HEX[routeColorIndex(paletteIds, active?.id ?? "")] ?? ROUTE_HEX[0]);
      const latlngs = points.map(([lat, lon]) => L.latLng(lat, lon));
      const spans: number[] = [];
      let total = 0;
      for (let index = 1; index < latlngs.length; index += 1) {
        const span = latlngs[index - 1]?.distanceTo(latlngs[index]!) ?? 0;
        spans.push(span);
        total += span;
      }
      if (total <= 0) return;
      const at = (distance: number) => {
        let remain = distance;
        for (let index = 0; index < spans.length; index += 1) {
          const span = spans[index] ?? 0;
          const from = latlngs[index];
          const to = latlngs[index + 1];
          if (!from || !to) break;
          if (remain <= span || index === spans.length - 1) {
            const fraction = span === 0 ? 0 : Math.min(1, remain / span);
            return L.latLng(from.lat + (to.lat - from.lat) * fraction, from.lng + (to.lng - from.lng) * fraction);
          }
          remain -= span;
        }
        return latlngs[latlngs.length - 1]!;
      };
      const dash = L.polyline(latlngs, {
        color: "#f7f4ee",
        weight: 5,
        opacity: 1,
        dashArray: "6 18",
        dashOffset: "0",
        interactive: false,
      }).addTo(pulses);
      const cometCount = 3;
      const tailCount = 4;
      const heads = Array.from({ length: cometCount }, () =>
        L.circleMarker(latlngs[0]!, {
          radius: 8,
          color: "#ffffff",
          weight: 2,
          fillColor: color,
          fillOpacity: 1,
          opacity: 1,
          interactive: false,
          className: "mesh-pulse",
        }).addTo(pulses),
      );
      const tails = Array.from({ length: cometCount }, () =>
        Array.from({ length: tailCount }, (_, index) =>
          L.circleMarker(latlngs[0]!, {
            radius: 6 - index,
            color: color,
            weight: 0,
            fillColor: "#f7f4ee",
            fillOpacity: 0.8 - index * 0.16,
            opacity: 1,
            interactive: false,
          }).addTo(pulses),
        ),
      );
      const started = performance.now();
      const tripMs = 780;
      const tick = (now: number) => {
        if (cancelled) return;
        const cycle = ((now - started) % tripMs) / tripMs;
        dash.setStyle({ dashOffset: String(-cycle * 72) });
        for (let comet = 0; comet < cometCount; comet += 1) {
          const head = (cycle + comet / cometCount) % 1;
          heads[comet]?.setLatLng(at(head * total));
          for (let index = 0; index < tailCount; index += 1) {
            const marker = tails[comet]?.[index];
            const behind = head - (index + 1) * 0.045;
            if (!marker) continue;
            if (behind <= 0) {
              marker.setStyle({ opacity: 0, fillOpacity: 0 });
              continue;
            }
            marker.setStyle({ opacity: 1, fillOpacity: 0.8 - index * 0.16 });
            marker.setLatLng(at(behind * total));
          }
        }
        frame = window.requestAnimationFrame(tick);
      };
      frame = window.requestAnimationFrame(tick);
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
      pulses.clearLayers();
    };
  }, [ready, pulseKey]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || fitPoints.length === 0) return;
    if (fitted.current === fitKey) return;
    let cancelled = false;
    void import("leaflet").then((mod) => {
      if (cancelled || mapRef.current !== map) return;
      const L = mod.default ?? mod;
      const bounds = L.latLngBounds(fitPoints);
      if (!bounds.isValid()) return;
      fitted.current = fitKey;
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 12 });
    });
    return () => {
      cancelled = true;
    };
  }, [ready, fitKey, fitPoints]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !focus) return;
    map.panTo([focus.lat, focus.lon], { animate: true });
  }, [ready, focus]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !onPick) return;
    const handler = (event: { latlng: { lat: number; lng: number } }) => onPick(event.latlng.lat, event.latlng.lng);
    map.on("click", handler);
    return () => {
      map.off("click", handler);
    };
  }, [ready, onPick]);

  return <div ref={host} className={cn("mesh-map leaflet-container h-full min-h-0 w-full", onPick ? "cursor-crosshair" : "")} />;
}
