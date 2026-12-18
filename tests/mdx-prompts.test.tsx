import { describe, test, expect } from "bun:test";
import React from "react";
import { SmithersRenderer, Workflow } from "smithers-orchestrator";
import { makeTestCtx } from "./helpers";
import { Job, type JobProps } from "../src/components/Job";
import { ralphOutputSchemas } from "../src/schemas";
import { verifyMdxTypes } from "../scripts/check-mdx-types";
import type { Ticket } from "../src/selectors";

const fakeAgent = { id: "test-agent", generate: async () => ({ text: "{}" }) } as any;

const sampleTicket: Ticket = {
  id: "feat-42",
  title: "Add billing webhook",
  description: "Handle invoice.paid webhook events",
  category: "api",
  priority: "high",
  acceptanceCriteria: ["Signature verified", "Idempotent handling"],
  relevantFiles: ["src/webhooks.ts"],
  referenceFiles: ["docs/billing.md"],
};

function makeBaseJobProps(): Omit<JobProps, "job"> {
  const ctx = makeTestCtx<typeof ralphOutputSchemas>({
    runId: "run-mdx-test",
    iteration: 1,
    input: {},
    outputs: {
      implement: [
        {
          nodeId: "feat-42:implement",
          iteration: 0,
          whatWasDone: "Added HMAC signature verification and handler",
          filesCreated: ["src/webhooks.ts"],
          filesModified: ["src/router.ts"],
          nextSteps: null,
        },
      ],
      test_results: [
        {
          nodeId: "feat-42:test",
          iteration: 0,
          goTestsPassed: true,
          rustTestsPassed: false,
          e2eTestsPassed: true,
          sqlcGenPassed: true,
          failingSummary: "rust cargo test failed",
        },
      ],
      spec_review: [
        {
          nodeId: "feat-42:spec-review",
          iteration: 0,
          severity: "none",
          feedback: "Looks good",
          issues: null,
        },
      ],
      code_review: [
        {
          nodeId: "feat-42:code-review",
          iteration: 0,
          severity: "minor",
          feedback: "Minor cleanup",
          issues: ["Extract helper"],
        },
      ],
      review_fix: [
        {
          nodeId: "feat-42:review-fix",
          iteration: 0,
          allIssuesResolved: true,
          summary: "Extracted helper",
        },
      ],
    },
  });

  return {
    ctx,
    outputs: ralphOutputSchemas,
    agent: fakeAgent,
    retries: 2,
    ticketMap: new Map([[sampleTicket.id, sampleTicket]]),
    focusMap: new Map([["api", { id: "api", name: "API Server" }]]),
    projectName: "Acme Platform",
    specsPath: "docs/specs/",
    referenceFiles: ["docs/arch.md"],
    buildCmds: { ts: "bun run typecheck", app: "bun run build" },
    testCmds: { unit: "bun test" },
    codeStyle: "Strict TypeScript, no any",
    reviewChecklist: ["Check signature validation", "Check idempotency"],
    progressFile: "PROGRESS.md",
    findingsFile: "docs/findings.md",
    prefix: "✨",
    mainBranch: "main",
    emojiPrefixes: "✨ feat, 🐛 fix",
    testSuites: [],
    focusTestSuites: {},
    focusDirs: { api: ["src/api"] },
    completedTicketIds: [],
    progressSummary: null,
    reviewFindings: null,
    focuses: [{ id: "api", name: "API Server" }],
  };
}

describe("MDX prompt type safety and prop wiring (Issue #4)", () => {
  test("src/mdx.d.ts matches every src/prompts/*.mdx with no untyped wildcard", () => {
    expect(verifyMdxTypes()).toEqual([]);
  });

  test("CodeReviewPrompt receives qualityChecks from codeStyle and reviewChecklist", async () => {
    const renderer = new SmithersRenderer();
    const res = await renderer.render(
      <Workflow name="test-code-review">
        <Job
          {...makeBaseJobProps()}
          job={{
            jobId: "feat-42:code-review",
            jobType: "ticket:code-review",
            agentId: "reviewing",
            ticketId: "feat-42",
            focusId: null,
            createdAtMs: Date.now(),
          }}
        />
      </Workflow>,
    );

    const task = res.tasks.find((t) => t.nodeId === "feat-42:code-review");
    expect(task?.prompt).toContain("Code Style");
    expect(task?.prompt).toContain("Strict TypeScript, no any");
    expect(task?.prompt).toContain("Review Checklist");
    expect(task?.prompt).toContain("Check signature validation");
    expect(task?.prompt).toContain("Check idempotency");
  });

  test("ReportPrompt receives structured testResults array", async () => {
    const renderer = new SmithersRenderer();
    const res = await renderer.render(
      <Workflow name="test-report">
        <Job
          {...makeBaseJobProps()}
          job={{
            jobId: "feat-42:report",
            jobType: "ticket:report",
            agentId: "reporting",
            ticketId: "feat-42",
            focusId: null,
            createdAtMs: Date.now(),
          }}
        />
      </Workflow>,
    );

    const task = res.tasks.find((t) => t.nodeId === "feat-42:report");
    expect(task?.prompt).toContain("- Go tests: PASS");
    expect(task?.prompt).toContain("- Rust tests: FAIL");
    expect(task?.prompt).toContain("- E2E tests: PASS");
    expect(task?.prompt).toContain("- sqlc gen: PASS");
    expect(task?.prompt).not.toContain("No test results provided");
  });

  test("BuildVerifyPrompt receives projectName and buildSteps from buildCmds", async () => {
    const renderer = new SmithersRenderer();
    const res = await renderer.render(
      <Workflow name="test-build-verify">
        <Job
          {...makeBaseJobProps()}
          job={{
            jobId: "feat-42:build-verify",
            jobType: "ticket:build-verify",
            agentId: "testing",
            ticketId: "feat-42",
            focusId: null,
            createdAtMs: Date.now(),
          }}
        />
      </Workflow>,
    );

    const task = res.tasks.find((t) => t.nodeId === "feat-42:build-verify");
    expect(task?.prompt).toContain("Acme Platform");
    expect(task?.prompt).toContain("Build ts");
    expect(task?.prompt).toContain("bun run typecheck");
    expect(task?.prompt).toContain("Build app");
    expect(task?.prompt).toContain("bun run build");
    expect(task?.prompt).not.toContain("Run all build commands for this project.");
  });

  test("CategoryReviewPrompt receives specsPath and omits unset optional specs", async () => {
    const renderer = new SmithersRenderer();
    const res = await renderer.render(
      <Workflow name="test-category-review">
        <Job
          {...makeBaseJobProps()}
          job={{
            jobId: "codebase-review:api",
            jobType: "codebase-review",
            agentId: "reviewing",
            ticketId: null,
            focusId: "api",
            createdAtMs: Date.now(),
          }}
        />
      </Workflow>,
    );

    const task = res.tasks.find((t) => t.nodeId === "codebase-review:api");
    expect(task?.prompt).toContain("docs/specs/");
    expect(task?.prompt).not.toContain("Read  for master decisions");
  });
});
