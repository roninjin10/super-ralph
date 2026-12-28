import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

test("the selector benchmark emits two JSON lines with the median of nine measured batches", () => {
  const output = execFileSync(process.execPath, ["run", "bench"], {
    cwd: resolve(import.meta.dir, ".."),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const rows = output.trim().split("\n").map(line => JSON.parse(line));
  expect(rows.map(row => row.tickets)).toEqual([64, 2048]);
  for (const row of rows) {
    expect(row.bun).toBe(Bun.version);
    expect(Number.isInteger(row.iterations) && row.iterations > 0).toBe(true);
    const samples: number[] = row.samplesMs;
    expect(samples).toHaveLength(9);
    for (const time of samples) expect(Number.isFinite(time) && time >= 0).toBe(true);
    expect(row.medianMs).toBe([...samples].sort((a, b) => a - b)[4]);
  }
});
