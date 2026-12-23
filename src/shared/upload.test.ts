// Tests for uploads in pieces: order and offsets, small files in one call, existing files, cleanup after an error.
import { expect, test } from "vitest";
import { sendInPieces, type UploadChunk } from "./upload";

const file = (n: number) => new Blob([Uint8Array.from({ length: n }, (_, i) => i % 256)]);
const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

test("a small file goes in one call without a chunk", async () => {
  const calls: (UploadChunk | undefined)[] = [];
  const ok = await sendInPieces(file(10), async (_d, c) => (calls.push(c), true), undefined, 10);
  expect(ok).toBe(true);
  expect(calls).toEqual([undefined]);
});

test("a big file arrives complete and in order, with progress", async () => {
  const got: number[] = [];
  const parts: number[] = [];
  const ids = new Set<string>();
  const send = async (d: string, c?: UploadChunk) => {
    expect(c?.offset).toBe(got.length);
    expect(c?.total).toBe(25);
    ids.add(c?.id ?? "");
    got.push(...bytes(d));
    return true;
  };
  expect(await sendInPieces(file(25), send, (p) => parts.push(p), 10)).toBe(true);
  expect(got).toEqual(Array.from({ length: 25 }, (_, i) => i));
  expect(parts).toEqual([0.4, 0.8, 1]);
  expect(ids.size).toBe(1);
  expect([...ids][0]).toMatch(/^[0-9a-f]{32}$/);
});

test("stops when the file exists", async () => {
  let n = 0;
  expect(await sendInPieces(file(25), async () => (n++, false), undefined, 10)).toBe(false);
  expect(n).toBe(1);
});

test("a failed piece cleans up and keeps its error", async () => {
  const calls: UploadChunk[] = [];
  const send = async (_d: string, c?: UploadChunk) => {
    if (c) calls.push(c);
    if (c?.abort) throw new Error("host gone");
    if (c?.offset === 10) throw new Error("disk full");
    return true;
  };
  await expect(sendInPieces(file(25), send, undefined, 10)).rejects.toThrow("disk full");
  expect(calls.map((c) => c.abort ?? false)).toEqual([false, false, true]);
});
