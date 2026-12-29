export type SensorReading = { label: string; value: string };

const SIZES: Record<number, number> = {
  2: 2,
  103: 2,
  104: 1,
  115: 2,
  116: 2,
  117: 2,
  120: 1,
};

function decode(type: number, view: DataView): SensorReading | null {
  if (type === 103) {
    const celsius = view.getInt16(0, false) / 10;
    const fahrenheit = (celsius * 9) / 5 + 32;
    return { label: "Temperature", value: `${celsius.toFixed(1)} °C · ${fahrenheit.toFixed(1)} °F` };
  }
  if (type === 104) return { label: "Humidity", value: `${(view.getUint8(0) / 2).toFixed(0)} %` };
  if (type === 115) return { label: "Pressure", value: `${(view.getUint16(0, false) / 10).toFixed(1)} hPa` };
  if (type === 116) return { label: "Voltage", value: `${(view.getInt16(0, false) / 100).toFixed(2)} V` };
  if (type === 117) return { label: "Current", value: `${(view.getInt16(0, false) / 1000).toFixed(3)} A` };
  if (type === 120) return { label: "Level", value: `${view.getUint8(0)} %` };
  if (type === 2) return { label: "Analog", value: (view.getInt16(0, false) / 100).toFixed(2) };
  return null;
}

/** Cayenne LPP bytes from a repeater telemetry reply. Unknown types stop the parse. */
export function parseLpp(bytes: Uint8Array): SensorReading[] {
  const readings: SensorReading[] = [];
  let index = 0;
  while (index + 2 <= bytes.length) {
    const channel = bytes[index] ?? 0;
    const type = bytes[index + 1] ?? 0;
    if (channel === 0 && type === 0) break;
    const size = SIZES[type];
    if (size == null || index + 2 + size > bytes.length) break;
    const view = new DataView(bytes.buffer, bytes.byteOffset + index + 2, size);
    const reading = decode(type, view);
    if (reading) readings.push(reading);
    index += 2 + size;
  }
  return readings;
}
