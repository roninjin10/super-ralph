import { describe, test, expect } from "bun:test";
import { makeTestCtx } from "./helpers";
import {
  selectAllTickets,
  selectDiscoverTickets,
  selectProgressSummary,
  selectInterpretConfig,
} from "../src/selectors";
import { jobNodeId, isJobComplete } from "../src/components/TicketScheduler";
import type { ralphOutputSchemas } from "../src/schemas";

describe("Selectors and global job nodeId alignment (Issue #3)", () => {
  test("jobNodeId maps discovery and progress-update jobs to selector nodeIds", () => {
    expect(jobNodeId({ jobId: "discovery", jobType: "discovery" })).toBe("discover");
    expect(jobNodeId({ jobId: "discovery-2", jobType: "discovery" })).toBe("discover");
    expect(jobNodeId({ jobId: "progress-update", jobType: "progress-update" })).toBe("update-progress");
    expect(jobNodeId({ jobId: "progress-update-2", jobType: "progress-update" })).toBe("update-progress");
    expect(jobNodeId({ jobId: "T-1:research", jobType: "ticket:research" })).toBe("T-1:research");
  });

  test("selectDiscoverTickets reads outputs across Ralph iterations and handles both nodeIds", () => {
    const ticket = {
      id: "auth-login",
      title: "Add login page",
      description: "Implement login flow",
      category: "core",
      priority: "high",
      acceptanceCriteria: ["Users can sign in"],
      relevantFiles: null,
      referenceFiles: null,
    };

    // Stored under canonical 'discover' at iteration 0, queried at iteration 4
    const ctxCanonical = makeTestCtx<typeof ralphOutputSchemas>({
      runId: "run-1",
      iteration: 4,
      input: {},
      outputs: {
        discover: [{ nodeId: "discover", iteration: 0, tickets: [ticket] }],
      },
    });
    const ticketsCanonical = selectDiscoverTickets(ctxCanonical);
    expect(ticketsCanonical).toHaveLength(1);
    expect(ticketsCanonical[0].id).toBe("auth-login");

    // isJobComplete matches discovery job across iterations
    expect(
      isJobComplete(ctxCanonical, {
        jobId: "discovery",
        jobType: "discovery",
        agentId: "planning",
        ticketId: null,
        focusId: null,
        createdAtMs: Date.now(),
      }),
    ).toBe(true);

    // Fallback: outputs stored under legacy nodeId 'discovery'
    const ctxLegacy = makeTestCtx<typeof ralphOutputSchemas>({
      runId: "run-1",
      iteration: 2,
      input: {},
      outputs: {
        discover: [{ nodeId: "discovery", iteration: 0, tickets: [ticket] }],
      },
    });
    const ticketsLegacy = selectDiscoverTickets(ctxLegacy);
    expect(ticketsLegacy).toHaveLength(1);
    expect(ticketsLegacy[0].id).toBe("auth-login");
  });

  test("selectProgressSummary reads outputs across Ralph iterations and handles both nodeIds", () => {
    const ctxCanonical = makeTestCtx<typeof ralphOutputSchemas>({
      runId: "run-1",
      iteration: 3,
      input: {},
      outputs: {
        progress: [{ nodeId: "update-progress", iteration: 0, summary: "3/5 tickets done" }],
      },
    });
    expect(selectProgressSummary(ctxCanonical)).toBe("3/5 tickets done");

    const ctxLegacy = makeTestCtx<typeof ralphOutputSchemas>({
      runId: "run-1",
      iteration: 3,
      input: {},
      outputs: {
        progress: [{ nodeId: "progress-update", iteration: 1, summary: "4/5 tickets done" }],
      },
    });
    expect(selectProgressSummary(ctxLegacy)).toBe("4/5 tickets done");
  });

  test("selectInterpretConfig reads interpret-config output across iterations", () => {
    const ctx = makeTestCtx<typeof ralphOutputSchemas>({
      runId: "run-1",
      iteration: 5,
      input: {},
      outputs: {
        interpret_config: [{ nodeId: "interpret-config", iteration: 0, projectName: "MyApp" }],
      },
    });
    expect((selectInterpretConfig(ctx) as any)?.projectName).toBe("MyApp");
  });
});

describe("selectDiscoverTickets invalid ticket filtering", () => {
  test("drops tickets with blank IDs and keeps valid tickets", () => {
    const ctx = makeTestCtx<typeof ralphOutputSchemas>({
      runId: "run-1",
      iteration: 0,
      input: {},
      outputs: {
        discover: [{
          nodeId: "discover",
          iteration: 0,
          tickets: [
            { id: "  ", title: "Invalid", description: "", category: "core", priority: "high" },
            { id: "valid", title: "Valid", description: "", category: "core", priority: "high" },
          ],
        }],
      },
    });

    expect(selectDiscoverTickets(ctx).map((ticket) => ticket.id)).toEqual(["valid"]);
  });
});

test("selectAllTickets partitions the deduplicated queue in priority order", () => {
  const ctx = makeTestCtx<typeof ralphOutputSchemas>({
    runId: "queue",
    iteration: 1,
    outputs: {
      category_review: [{
        nodeId: "codebase-review:docs",
        suggestedTickets: [{ id: "docs", priority: "low", title: "Review" }],
      }],
      discover: [{
        nodeId: "discover",
        tickets: [
          { id: "todo", priority: "low" },
          { id: "done", priority: "medium" },
          { id: "docs", priority: "critical" },
          { id: "retry", priority: "high" },
        ],
      }],
      land: [
        { nodeId: "docs:land", merged: true },
        { nodeId: "done:land", merged: true },
        { nodeId: "retry:land", merged: false },
      ],
    },
  });
  const { all, completed, unfinished } = selectAllTickets(ctx, [{ id: "docs" }]);
  expect(all.map(ticket => ticket.id)).toEqual(["docs", "retry", "done", "todo"]);
  expect(all[0]?.title).toBe("Review");
  expect(completed).toEqual(["docs", "done"]);
  expect(unfinished.map(ticket => ticket.id)).toEqual(["retry", "todo"]);
});
