import { describe, test, expect } from "bun:test";
import React from "react";
import { unlinkSync } from "node:fs";
import { z } from "zod";
import { createSmithers, Parallel, Ralph, runWorkflow } from "smithers-orchestrator";
import { Monitor, monitorOutputSchema, startMonitorSession, type MonitorSessionHandle } from "../src/components/Monitor";

function cleanupDb(dbPath: string) {
  for (const suffix of ["", "-wal", "-shm"]) {
    try {
      unlinkSync(dbPath + suffix);
    } catch {}
  }
}

describe("Monitor OpenTUI input & non-blocking Parallel execution (Issues #2, #6)", () => {
  test("Issue #2: prepends input handler before OpenTUI internal keyHandler so Q and Tab work", async () => {
    const dbPath = `/tmp/super-ralph-monitor-input-${Date.now()}.db`;
    cleanupDb(dbPath);

    const session = await startMonitorSession({
      dbPath,
      runId: "test-run-input",
      config: { projectName: "InputTest" },
      prompt: "Verify OpenTUI keypress handling",
      pollIntervalMs: 60_000,
      useAlternateScreen: false,
    });

    try {
      const renderer = session.renderer;
      // A handled input must be consumed before OpenTUI emits a keypress.
      const unhandled: string[] = [];
      renderer.keyInput.on("keypress", (event: { name: string }) => unhandled.push(event.name));
      const send = (key: string) => renderer.stdin.emit("data", Buffer.from(key));

      // Navigate on empty task list must not crash or produce negative selection
      send("\x1b[B");
      send("\x1b[A");

      // Tab toggles focus between list and detail
      send("\t");
      expect(renderer.isDestroyed).toBe(false);

      // Pressing 'q' must reach Monitor's handler and destroy the renderer
      send("q");
      expect(renderer.isDestroyed).toBe(true);
      expect(unhandled).toEqual([]);
    } finally {
      session.stop();
      await session.renderer.closed;
      cleanupDb(dbPath);
    }
  });

  test("Issue #6: <Monitor> inside <Parallel> does not deadlock sibling <Ralph> iterations", async () => {
    const dbPath = `/tmp/super-ralph-monitor-parallel-${Date.now()}.db`;
    cleanupDb(dbPath);

    const { Workflow, Task, smithers, outputs } = createSmithers(
      {
        step: z.object({ iter: z.number() }),
        monitor: monitorOutputSchema,
      },
      { dbPath },
    );

    const completions: string[] = [];
    let maxIterationSeen = -1;
    const session: { handle?: MonitorSessionHandle } = {};

    const workflow = smithers((ctx) => {
      const iteration = ctx.iteration ?? 0;
      return (
        <Workflow name="monitor-parallel-no-deadlock">
          <Parallel>
            <Ralph until={iteration >= 3} maxIterations={5} onMaxReached="return-last">
              <Task id="fast-step" output={outputs.step}>
                {async () => {
                  const iter = ctx.iteration ?? 0;
                  if (iter > maxIterationSeen) maxIterationSeen = iter;
                  completions.push(`fast-step@iter${iter}`);
                  return { iter };
                }}
              </Task>
            </Ralph>

            <Monitor
              dbPath={dbPath}
              runId={ctx.runId}
              config={{ projectName: "ParallelTest" }}
              clarificationSession={null}
              prompt="Test non-blocking monitor"
              repoRoot="/tmp"
              pollIntervalMs={60_000}
              useAlternateScreen={false}
              onSession={(handle) => {
                session.handle = handle;
              }}
            />
          </Parallel>
        </Workflow>
      );
    });

    const ac = new AbortController();
    const timeout = setTimeout(() => ac.abort(), 8_000);

    try {
      const result = await runWorkflow(workflow, {
        input: {},
        signal: ac.signal,
        maxConcurrency: 4,
        logDir: null,
        rootDir: "/tmp",
      });

      // Monitor uses continueOnFail, so a finished workflow alone can hide a failed renderer.
      expect(session.handle?.started).toBe(true);
      expect(result.status).toBe("finished");
      expect(maxIterationSeen).toBe(2);
      expect(completions).toEqual([
        "fast-step@iter0",
        "fast-step@iter1",
        "fast-step@iter2",
      ]);
    } finally {
      clearTimeout(timeout);
      session.handle?.stop();
      await session.handle?.renderer.closed;
      cleanupDb(dbPath);
    }
  });
});
