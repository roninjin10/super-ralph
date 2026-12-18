import { describe, test, expect } from "bun:test";
import React from "react";
import { SmithersRenderer, Workflow } from "smithers-orchestrator";
import { makeTestCtx } from "./helpers";
import { renderWorkflowFile } from "../src/cli/index";
import {
  SuperRalph,
  resolveAgent,
  buildAgentPoolDescription,
} from "../src/components/SuperRalph";
import { ralphOutputSchemas } from "../src/schemas";

const FALLBACK_CONFIG = {
  projectName: "acme-app",
  projectId: "acme-app",
  focuses: [{ id: "core", name: "Core" }],
  specsPath: "PROMPT.md",
  referenceFiles: ["PROMPT.md"],
  buildCmds: { typecheck: "bun run typecheck" },
  testCmds: { test: "bun test" },
  preLandChecks: ["bun run typecheck"],
  postLandChecks: ["bun test"],
  codeStyle: "Keep code clean",
  reviewChecklist: ["Spec compliance", "Tests"],
  maxConcurrency: 4,
};

function makeFakeAgent(name: string) {
  return {
    id: name,
    generate: async () => ({ text: "{}" }),
  };
}

describe("CLI workflow generation (Issues #1, #5, #8)", () => {
  const generated = renderWorkflowFile({
    promptText: "Build a hello world endpoint",
    promptSpecPath: "/tmp/user-project/.super-ralph/generated/PROMPT.md",
    repoRoot: "/tmp/user-project",
    dbPath: "/tmp/user-project/.super-ralph/workflow.db",
    packageScripts: { test: "bun test", typecheck: "tsc --noEmit" },
    detectedAgents: { claude: true, codex: true },
    fallbackConfig: FALLBACK_CONFIG,
    clarificationSession: null,
  });

  test("Issue #1: wraps all agent entries in { agent, description } objects", () => {
    expect(generated).toContain("planning: {\n                agent: planningAgent,");
    expect(generated).toContain("implementation: {\n                agent: implementationAgent,");
    expect(generated).toContain("testing: {\n                agent: testingAgent,");
    expect(generated).toContain("reviewing: {\n                agent: reviewingAgent,");
    expect(generated).toContain("reporting: {\n                agent: reportingAgent,");
    expect(generated).not.toContain("planning: planningAgent,");
    expect(generated).not.toContain("implementation: implementationAgent,");
  });

  test("Issue #5: uses ctx.latest('interpret_config', 'interpret-config') instead of swapped outputMaybe", () => {
    expect(generated).not.toContain('ctx.outputMaybe("interpret-config", outputs.interpret_config)');
    expect(generated).toContain('ctx.latest("interpret_config", "interpret-config")');
  });

  test("Issue #5: ctx.latest resolves interpret_config across Ralph iterations", () => {
    const customConfig = { ...FALLBACK_CONFIG, projectName: "interpreted-project", projectId: "interpreted-project" };
    const ctxIter0 = makeTestCtx<typeof ralphOutputSchemas>({
      runId: "run-1",
      iteration: 0,
      input: {},
      outputs: {
        interpret_config: [{ nodeId: "interpret-config", iteration: 0, ...customConfig }],
      },
    });
    const ctxIter3 = makeTestCtx<typeof ralphOutputSchemas>({
      runId: "run-1",
      iteration: 3,
      input: {},
      outputs: {
        interpret_config: [{ nodeId: "interpret-config", iteration: 0, ...customConfig }],
      },
    });

    expect((ctxIter0.latest("interpret_config", "interpret-config") as any)?.projectName).toBe("interpreted-project");
    expect((ctxIter3.latest("interpret_config", "interpret-config") as any)?.projectName).toBe("interpreted-project");
    // Confirm the broken pattern from before returns undefined
    expect((ctxIter0 as any).outputMaybe("interpret-config", ralphOutputSchemas.interpret_config)).toBeUndefined();
  });

  test("Issue #8: passes repoRoot={REPO_ROOT} to <SuperRalph>", () => {
    expect(generated).toContain('const REPO_ROOT = "/tmp/user-project";');
    expect(generated).toContain("repoRoot={REPO_ROOT}");
  });
});

describe("SuperRalph agent pool & repoRoot plumbing (Issues #1, #8)", () => {
  test("Issue #1: resolveAgent and buildAgentPoolDescription handle wrapped and raw entries safely", () => {
    const planner = makeFakeAgent("planner");
    const coder = makeFakeAgent("coder");

    const wrappedPool = {
      planning: { agent: planner, description: "Plans tickets", isScheduler: true },
      implementation: { agent: coder, description: "Implements tickets" },
    };
    expect(resolveAgent(wrappedPool, "planning")).toBe(planner);
    expect(resolveAgent(wrappedPool, "implementation")).toBe(coder);
    expect(resolveAgent(wrappedPool, "unknown")).toBe(planner);

    const desc = buildAgentPoolDescription(wrappedPool);
    expect(desc).toContain("| planning | Plans tickets |");
    expect(desc).toContain("| implementation | Implements tickets |");
    expect(desc).not.toContain("undefined");

    // Defensive fallback if a caller passes raw agents via `as any`
    const rawPool = { planning: planner } as any;
    expect(resolveAgent(rawPool, "planning")).toBe(planner);
    expect(buildAgentPoolDescription(rawPool)).toContain("| planning | planning |");
  });

  test("Issue #1: ticket-scheduler task receives a real agent (not staticPayload)", async () => {
    const planner = makeFakeAgent("planner");
    const ctx = makeTestCtx<typeof ralphOutputSchemas>({
      runId: "run-agent-test",
      iteration: 0,
      input: {},
      outputs: {},
    });

    const renderer = new SmithersRenderer();
    const result = await renderer.render(
      <Workflow name="test-agent-wrap">
        <SuperRalph
          ctx={ctx}
          outputs={ralphOutputSchemas}
          {...FALLBACK_CONFIG}
          repoRoot="/tmp/custom-repo-root"
          agents={{
            planning: { agent: planner, description: "Plans tickets", isScheduler: true },
          }}
        />
      </Workflow>,
    );

    const schedulerTask = result.tasks.find((t) => t.nodeId === "ticket-scheduler");
    expect(schedulerTask).toBeDefined();
    expect(schedulerTask?.agent).toBe(planner);
    expect(schedulerTask?.staticPayload).toBeUndefined();
    expect(schedulerTask?.prompt).toContain("| planning | Plans tickets |");
  });

  test("Issue #8: AgenticMergeQueue receives explicit repoRoot instead of process.cwd()", async () => {
    const planner = makeFakeAgent("planner");
    const merger = makeFakeAgent("merger");

    const ctx = makeTestCtx<typeof ralphOutputSchemas>({
      runId: "run-reporoot-test",
      iteration: 0,
      input: {},
      outputs: {
        discover: [
          {
            nodeId: "discover",
            iteration: 0,
            tickets: [
              {
                id: "t-1",
                title: "Add health endpoint",
                description: "Add /health",
                category: "core",
                priority: "high",
                acceptanceCriteria: ["GET /health returns 200"],
                relevantFiles: null,
                referenceFiles: null,
              },
            ],
            reasoning: "Initial ticket",
            completionEstimate: "1h",
          },
        ],
        report: [
          {
            nodeId: "t-1:report",
            iteration: 0,
            ticketId: "t-1",
            status: "complete",
            summary: "Done",
            filesChanged: ["src/health.ts"],
            testsAdded: ["tests/health.test.ts"],
            reviewRounds: 1,
            struggles: null,
            lessonsLearned: null,
          },
        ],
      },
    });

    const renderer = new SmithersRenderer();
    const result = await renderer.render(
      <Workflow name="test-repo-root">
        <SuperRalph
          ctx={ctx}
          outputs={ralphOutputSchemas}
          {...FALLBACK_CONFIG}
          repoRoot="/tmp/external-user-repo"
          agents={{
            planning: { agent: planner, description: "Plans", isScheduler: true },
            merge: { agent: merger, description: "Merges", isMergeQueue: true },
          }}
        />
      </Workflow>,
    );

    const mergeTask = result.tasks.find((t) => t.nodeId === "agentic-merge-queue");
    expect(mergeTask).toBeDefined();
    expect(mergeTask?.agent).toBe(merger);
    expect(mergeTask?.prompt).toContain("- Root: `/tmp/external-user-repo`");
    expect(mergeTask?.prompt).not.toContain(`- Root: \`${process.cwd()}\``);
  });
});
