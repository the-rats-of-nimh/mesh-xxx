import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseLpp } from "./telemetry.ts";

describe("repeater telemetry", () => {
  it("reads temperature and voltage from a Cayenne LPP payload", () => {
    const bytes = new Uint8Array([
      1, 116, 0x01, 0x90, // 4.00 V
      1, 103, 0x00, 0xF0, // 24.0 °C
    ]);
    assert.deepEqual(parseLpp(bytes), [
      { label: "Voltage", value: "4.00 V" },
      { label: "Temperature", value: "24.0 °C · 75.2 °F" },
    ]);
  });
});
