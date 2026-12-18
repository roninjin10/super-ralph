import { describe, test, expect } from "bun:test";
import React from "react";
import { unlinkSync } from "node:fs";
import { z } from "zod";
import {
  createSmithers,
  Ralph,
  runWorkflow,
  SmithersRenderer,
  Workflow,
} from "smithers-orchestrator";
import {
  SuperRalph,
  DEFAULT_MAX_ITERATIONS,
  normalizeMaxIterations,
} from "../src/components/SuperRalph";
import { ralphOutputSchemas } from "../src/schemas";
import { makeTestCtx, findXmlElements } from "./helpers";

function cleanupDb(dbPath: string) {
  for (const suffix of ["", "-wal", "-shm"]) {
    try {
      unlinkSync(dbPath + suffix);
    } catch {}
  }
}

// Mirrors smithers-orchestrator 0.x src/utils/parse.ts parseNum()
function smithersParseNum(value: string | undefined, fallback: number): number {
  const num = value ? Number(value) : NaN;
  return Number.isFinite(num) ? num : fallback;
}

describe("Ralph maxIterations serialization & unbounded loop fix (Issue #7)", () => {
  test("normalizeMaxIterations converts Infinity / non-finite / invalid values to finite DEFAULT_MAX_ITERATIONS", () => {
    expect(Number.isFinite(DEFAULT_MAX_ITERATIONS)).toBe(true);
    expect(DEFAULT_MAX_ITERATIONS).toBeGreaterThan(5);
    expect(smithersParseNum(String(DEFAULT_MAX_ITERATIONS), 5)).toBe(DEFAULT_MAX_ITERATIONS);

    // Confirm upstream smithers-orchestrator 0.x parseNum clamps Infinity to 5
    expect(smithersParseNum(String(Infinity), 5)).toBe(5);

    expect(normalizeMaxIterations(undefined)).toBe(DEFAULT_MAX_ITERATIONS);
    expect(normalizeMaxIterations(Infinity)).toBe(DEFAULT_MAX_ITERATIONS);
    expect(normalizeMaxIterations(NaN)).toBe(DEFAULT_MAX_ITERATIONS);
    expect(normalizeMaxIterations(0)).toBe(DEFAULT_MAX_ITERATIONS);
    expect(normalizeMaxIterations(-10)).toBe(DEFAULT_MAX_ITERATIONS);
    expect(normalizeMaxIterations(42)).toBe(42);
    expect(normalizeMaxIterations(42.9)).toBe(42);
  });

  test("SuperRalph renders all 3 <Ralph> loops with finite DEFAULT_MAX_ITERATIONS (never clamped to 5)", async () => {
    const ctx = makeTestCtx<typeof ralphOutputSchemas>({
      runId: "run-max-iter",
      iteration: 0,
    });

    const renderer = new SmithersRenderer();
    const extracted = await renderer.render(
      <Workflow name="test-max-iter">
        <SuperRalph
          ctx={ctx}
          outputs={ralphOutputSchemas}
          projectId="test"
          projectName="Test"
          specsPath="PROMPT.md"
          referenceFiles={[]}
          buildCmds={{}}
          testCmds={{}}
          codeStyle=""
          reviewChecklist={[]}
          maxConcurrency={2}
          maxIterations={Infinity}
          focuses={[{ id: "core", name: "Core" }]}
          agents={{
            planning: {
              agent: { id: "a", generate: async () => ({ text: "{}" }) },
              description: "Planner",
            },
          }}
        />
      </Workflow>,
    );

    const ralphNodes = findXmlElements(extracted.xml, "smithers:ralph");
    expect(ralphNodes).toHaveLength(3);
    for (const ralph of ralphNodes) {
      expect(ralph.props.maxIterations).toBe(String(DEFAULT_MAX_ITERATIONS));
      expect(smithersParseNum(ralph.props.maxIterations, 5)).toBe(DEFAULT_MAX_ITERATIONS);
    }
  });

  test("runWorkflow advances a <Ralph> with DEFAULT_MAX_ITERATIONS past iteration 5", async () => {
    const dbPath = `/tmp/super-ralph-max-iter-${Date.now()}.db`;
    cleanupDb(dbPath);

    const { Workflow: Wf, Task, smithers, outputs } = createSmithers(
      { tick: z.object({ iter: z.number() }) },
      { dbPath },
    );

    const seenIterations: number[] = [];

    const workflow = smithers((ctx) => {
      const iter = ctx.iteration ?? 0;
      return (
        <Wf name="repro-max-iterations">
          <Ralph until={iter >= 7} maxIterations={DEFAULT_MAX_ITERATIONS} onMaxReached="return-last">
            <Task id="tick" output={outputs.tick}>
              {async () => {
                const current = ctx.iteration ?? 0;
                seenIterations.push(current);
                return { iter: current };
              }}
            </Task>
          </Ralph>
        </Wf>
      );
    });

    try {
      const result = await runWorkflow(workflow, {
        input: {},
        maxConcurrency: 2,
        logDir: null,
        rootDir: "/tmp",
      });

      expect(result.status).toBe("finished");
      // Iterations 0..6 run (7 iterations total — strictly past the clamped limit of 5)
      expect(seenIterations).toEqual([0, 1, 2, 3, 4, 5, 6]);
    } finally {
      cleanupDb(dbPath);
    }
  });

  test("confirms raw maxIterations={Infinity} in smithers-orchestrator 0.x is clamped to 5 iterations", async () => {
    const dbPath = `/tmp/super-ralph-max-iter-inf-${Date.now()}.db`;
    cleanupDb(dbPath);

    const { Workflow: Wf, Task, smithers, outputs } = createSmithers(
      { tick: z.object({ iter: z.number() }) },
      { dbPath },
    );

    const seenIterations: number[] = [];

    const workflow = smithers((ctx) => {
      const iter = ctx.iteration ?? 0;
      return (
        <Wf name="repro-infinity-clamped">
          <Ralph until={iter >= 7} maxIterations={Infinity} onMaxReached="return-last">
            <Task id="tick" output={outputs.tick}>
              {async () => {
                const current = ctx.iteration ?? 0;
                seenIterations.push(current);
                return { iter: current };
              }}
            </Task>
          </Ralph>
        </Wf>
      );
    });

    try {
      const result = await runWorkflow(workflow, {
        input: {},
        maxConcurrency: 2,
        logDir: null,
        rootDir: "/tmp",
      });

      expect(result.status).toBe("finished");
      // Raw Infinity is clamped to 5 iterations (0..4) by smithers-orchestrator 0.x
      expect(seenIterations).toEqual([0, 1, 2, 3, 4]);
    } finally {
      cleanupDb(dbPath);
    }
  });
});
