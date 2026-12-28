import assert from "node:assert/strict";
import { selectAllTickets } from "../src/selectors.ts";

for (const [size, iterations] of [[64, 300], [2048, 8]]) {
  const tickets = Array.from({ length: size }, (_, i) => ({ id: `ticket-${i}`, priority: "medium" }));
  const ids = tickets.map(ticket => ticket.id);
  const completed = ids.filter((_, i) => i % 2 === 0);
  const unfinished = ids.filter((_, i) => i % 2 === 1);
  // An indexed context isolates the selector from persistence and lookup costs.
  const rows = new Map(completed.map(id => [`${id}:land`, { merged: true }]));
  rows.set("discover", { tickets });
  rows.set("codebase-review:docs", {
    overallSeverity: "none",
    suggestedTickets: [{ id: ids[0], title: "From review", priority: "low" }],
  });
  const ctx = { latest: (_, nodeId) => rows.get(nodeId) };
  const focuses = [{ id: "docs" }];
  const select = () => selectAllTickets(ctx, focuses);
  function verify(result) {
    assert.equal(result.all[0].title, "From review");
    assert.deepEqual(result.all.map(ticket => ticket.id), ids);
    assert.deepEqual(result.completed, completed);
    assert.deepEqual(result.unfinished.map(ticket => ticket.id), unfinished);
  }

  verify(select());
  function sample() {
    const start = performance.now();
    let result;
    for (let i = 0; i < iterations; i++) result = select();
    const elapsed = performance.now() - start;
    verify(result);
    return elapsed / iterations;
  }

  sample();
  const samplesMs = Array.from({ length: 9 }, sample);
  const medianMs = [...samplesMs].sort((a, b) => a - b)[4];
  console.log(JSON.stringify({ bun: Bun.version, tickets: size, iterations, medianMs, samplesMs }));
}
