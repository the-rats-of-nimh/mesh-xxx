import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clearAvatar, coverSquare, cropRect, readAvatar, saveAvatar } from "./avatars.ts";

describe("avatars", () => {
  it("crops the long edge so the thumbnail is a center square", () => {
    assert.deepEqual(coverSquare(400, 200), { sx: 100, sy: 0, side: 200 });
    assert.deepEqual(coverSquare(100, 300), { sx: 0, sy: 100, side: 100 });
  });

  it("zooms into a smaller square and slides it across the spare width", () => {
    assert.deepEqual(cropRect(400, 200, 2, 0, 0), { sx: 0, sy: 0, side: 100 });
    assert.deepEqual(cropRect(400, 200, 2, 1, 0), { sx: 300, sy: 0, side: 100 });
  });

  it("keeps a saved picture separate from the desk file", async () => {
    const blob = new Blob(["picture"], { type: "image/jpeg" });
    const original = globalThis.createImageBitmap;
    const originalDocument = globalThis.document;
    globalThis.createImageBitmap = async () => ({
      width: 200,
      height: 100,
      close() {},
    }) as ImageBitmap;
    globalThis.document = {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({ drawImage() {} }),
        toBlob: (done: (blob: Blob | null) => void) => done(new Blob(["thumb"], { type: "image/jpeg" })),
      }),
    } as unknown as Document;
    try {
      await saveAvatar("me", blob);
      const stored = await readAvatar("me");
      assert.equal(stored?.type, "image/jpeg");
      assert.equal(await stored?.text(), "thumb");
      await clearAvatar("me");
      assert.equal(await readAvatar("me"), undefined);
    } finally {
      globalThis.createImageBitmap = original;
      globalThis.document = originalDocument;
    }
  });
});
