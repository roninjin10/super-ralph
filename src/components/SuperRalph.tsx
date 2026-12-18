import { Ralph, Parallel } from "smithers-orchestrator";
import type { SmithersCtx, AgentLike } from "smithers-orchestrator";
import { selectAllTickets, selectReviewTickets, selectProgressSummary, selectLand, selectTicketReport } from "../selectors";
import type { RalphOutputs, Ticket } from "../selectors";
import React, { type ReactNode } from "react";
import { type MergeQueueOrderingStrategy } from "../mergeQueue/coordinator";
import { computePipelineStage, isJobComplete, type TicketSchedule, type TicketState } from "./TicketScheduler";
import { TicketScheduler } from "./TicketScheduler";
import { AgenticMergeQueue } from "./AgenticMergeQueue";
import { Job } from "./Job";
import type { ScheduledJob } from "../scheduledTasks";

/**
 * smithers-orchestrator 0.x serializes numeric JSX props via String() and parses
 * them back with parseNum() which checks Number.isFinite(num), silently falling
 * back to 5 when passed Infinity. Use a finite max safe integer instead.
 */
export const DEFAULT_MAX_ITERATIONS = Number.MAX_SAFE_INTEGER;

export function normalizeMaxIterations(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return DEFAULT_MAX_ITERATIONS;
  }
  return Math.floor(value);
}

// --- Props ---

export type SuperRalphProps = {
  ctx: SmithersCtx<RalphOutputs>;
  focuses: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  outputs: RalphOutputs;

  projectId: string;
  projectName: string;
  specsPath: string;
  referenceFiles: string[];
  buildCmds: Record<string, string>;
  testCmds: Record<string, string>;
  codeStyle: string;
  reviewChecklist: string[];

  maxConcurrency: number;
  maxIterations?: number;
  taskRetries?: number;
  repoRoot?: string;

  agents: Record<string, {
    agent: any;
    description: string;
    isScheduler?: boolean;
    isMergeQueue?: boolean;
  }>;

  progressFile?: string;
  findingsFile?: string;
  commitConfig?: { prefix?: string; mainBranch?: string; emojiPrefixes?: string };
  testSuites?: Array<{ name: string; command: string; description: string }>;
  focusTestSuites?: Record<string, { suites: string[]; setupHints: string[]; testDirs: string[] }>;
  focusDirs?: Record<string, string[]>;
  preLandChecks?: string[];
  postLandChecks?: string[];
  mergeQueueOrdering?: MergeQueueOrderingStrategy;
  maxSpeculativeDepth?: number;
  mergeQueueId?: string;
  children?: ReactNode;
};

export type AgentPoolEntry = {
  agent: any;
  description: string;
  isScheduler?: boolean;
  isMergeQueue?: boolean;
};

type AgentPool = Record<string, AgentPoolEntry>;

export function resolveAgent(pool: AgentPool, agentId: string | undefined): AgentLike {
  const entry = (agentId && pool[agentId]) ? pool[agentId] : Object.values(pool)[0];
  if (!entry) return undefined as any;
  if (typeof entry === "object" && "agent" in entry) return entry.agent;
  return entry as unknown as AgentLike;
}

export function buildAgentPoolDescription(pool: AgentPool): string {
  const entries = Object.entries(pool);
  if (entries.length === 0) return "(no agents registered)";
  const rows = entries.map(([id, entry]) => {
    const description =
      entry && typeof entry === "object" && "description" in entry && entry.description
        ? entry.description
        : id;
    return `| ${id} | ${description} |`;
  });
  return ["| Agent ID | Description |", "|----------|-------------|", ...rows].join("\n");
}

/**
 * Check if there are any tickets that can advance to their next pipeline stage.
 * A ticket can advance if it has completed its current stage but hasn't landed yet.
 */
function hasTicketsReadyToAdvance(ticketStates: TicketState[]): boolean {
  return ticketStates.some(t => {
    // If ticket has landed or report is complete, it's done
    if (t.landed || t.reportComplete) return false;

    // Tickets at any stage can potentially advance to the next stage
    // as long as they haven't completed the entire pipeline
    const stage = t.pipelineStage;
    return stage === "research" ||
           stage === "plan" ||
           stage === "implement" ||
           stage === "test" ||
           stage === "build_verify" ||
           stage === "spec_review" ||
           stage === "code_review" ||
           stage === "review_fix" ||
           stage === "not_started";
  });
}

// --- Main Component ---

export function SuperRalph({
  ctx, focuses, outputs,
  projectId, projectName, specsPath, referenceFiles, buildCmds, testCmds,
  codeStyle, reviewChecklist, maxConcurrency, maxIterations, taskRetries = 3,
  repoRoot = process.cwd(),
  agents: agentPool,
  progressFile = "PROGRESS.md",
  findingsFile = "docs/test-suite-findings.md",
  commitConfig = {},
  testSuites = [],
  focusTestSuites = {},
  focusDirs = {},
  preLandChecks = [],
  postLandChecks = [],
  maxSpeculativeDepth = 3,
}: SuperRalphProps) {

  const { findings: reviewFindings } = selectReviewTickets(ctx, focuses);
  const { completed: completedTicketIds, unfinished: unfinishedTickets } = selectAllTickets(ctx, focuses);
  const progressSummary = selectProgressSummary(ctx);
  const { prefix = "📝", mainBranch = "main", emojiPrefixes = "✨ feat, 🐛 fix, ♻️ refactor, 📝 docs, 🧪 test" } = commitConfig;
  const effectiveMaxIterations = normalizeMaxIterations(maxIterations);

  // Resolve scheduler + merge queue agents from pool flags
  const agentIds = Object.keys(agentPool);
  const defaultAgentId = agentIds[0];
  const schedulerAgentId = Object.entries(agentPool).find(([, e]) => e?.isScheduler)?.[0] ?? defaultAgentId;
  const mergeQueueAgentId = Object.entries(agentPool).find(([, e]) => e?.isMergeQueue)?.[0] ?? schedulerAgentId;
  const schedulerAgent = resolveAgent(agentPool, schedulerAgentId);
  const agentPoolContext = buildAgentPoolDescription(agentPool);
  const ciCommands = postLandChecks.length > 0 ? postLandChecks : Object.values(testCmds);

  // Lookups
  const ticketMap = new Map<string, Ticket>(unfinishedTickets.map(t => [t.id, t]));
  const focusMap = new Map(focuses.map(f => [f.id, f]));

  // Ticket pipeline states (for scheduler context)
  const ticketStates: TicketState[] = unfinishedTickets.map(ticket => ({
    ticket,
    pipelineStage: computePipelineStage(ctx, ticket.id),
    landed: selectLand(ctx, ticket.id)?.merged === true,
    reportComplete: (() => {
      const land = selectLand(ctx, ticket.id);
      const report = selectTicketReport(ctx, ticket.id);
      const evicted = land?.evicted === true && land?.merged !== true;
      return report?.status === "complete" && !evicted;
    })(),
  }));

  // Merge queue tickets
  const mergeQueueTickets = ticketStates
    .filter(t => t.reportComplete && !t.landed)
    .map(t => ({
      ticketId: t.ticket.id, ticketTitle: t.ticket.title,
      ticketCategory: t.ticket.category, priority: t.ticket.priority,
      reportComplete: t.reportComplete, landed: t.landed,
      worktreePath: `/tmp/workflow-wt-${t.ticket.id}`,
    }));

  // --- Derive active jobs from ALL scheduler outputs (not just the latest) ---
  // This ensures jobs from earlier scheduler iterations aren't lost when
  // a new schedule is produced before previous jobs complete.
  const allSchedules = ctx.outputs("ticket_schedule") as Array<any>;
  const jobsByJobId = new Map<string, ScheduledJob>();
  for (const schedule of allSchedules) {
    const jobs = Array.isArray(schedule?.jobs) ? schedule.jobs : [];
    for (const job of jobs) {
      if (!job?.jobId) continue;
      jobsByJobId.set(job.jobId, {
        jobId: job.jobId,
        jobType: job.jobType,
        agentId: job.agentId,
        ticketId: job.ticketId ?? null,
        focusId: job.focusId ?? null,
        createdAtMs: Date.now(),
      });
    }
  }
  const activeJobs: ScheduledJob[] = [...jobsByJobId.values()]
    .filter(job => !isJobComplete(ctx, job));
  const activeCount = activeJobs.length;

  // Shared props for <Job /> components
  const jobProps = {
    ctx, outputs, retries: taskRetries,
    ticketMap, focusMap,
    projectName, specsPath, referenceFiles, buildCmds, testCmds,
    codeStyle, reviewChecklist, progressFile, findingsFile,
    prefix, mainBranch, emojiPrefixes, testSuites, focusTestSuites, focusDirs,
    completedTicketIds, progressSummary, reviewFindings, focuses,
  };

  return (
    <Parallel>
      {/* Scheduler loop - runs continuously, schedules jobs whenever there's capacity */}
      <Ralph id="scheduler" until={false} maxIterations={effectiveMaxIterations} onMaxReached="return-last">
        {activeCount < maxConcurrency && (
          <TicketScheduler
            ctx={ctx} ticketStates={ticketStates} activeJobs={activeJobs}
            agentPoolContext={agentPoolContext} focuses={focuses}
            maxConcurrency={maxConcurrency} agent={schedulerAgent}
            output={outputs.ticket_schedule} completedTicketIds={completedTicketIds}
          />
        )}
      </Ralph>

      {/* Execution loop - runs scheduled jobs in parallel */}
      <Ralph id="execution" until={false} maxIterations={effectiveMaxIterations} onMaxReached="return-last">
        <Parallel maxConcurrency={maxConcurrency}>
          {activeJobs.map(job => (
            <Job key={job.jobId} job={job} agent={resolveAgent(agentPool, job.agentId)} {...jobProps} />
          ))}
        </Parallel>
      </Ralph>

      {/* Merge queue loop - runs independently */}
      <Ralph id="merge-queue" until={false} maxIterations={effectiveMaxIterations} onMaxReached="return-last">
        <AgenticMergeQueue
          ctx={ctx} outputs={outputs} tickets={mergeQueueTickets}
          agent={resolveAgent(agentPool, mergeQueueAgentId)}
          postLandChecks={ciCommands} preLandChecks={preLandChecks}
          repoRoot={repoRoot} mainBranch={mainBranch}
          maxSpeculativeDepth={maxSpeculativeDepth} output={outputs.land}
        />
      </Ralph>
    </Parallel>
  );
}
