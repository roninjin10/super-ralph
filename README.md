# super-ralph

> Reusable Ralph workflow - ticket-driven development with multi-agent review loops

An opinionated [Smithers](https://smithers.sh) workflow. Provide a spec to generate a ticket workflow. The dry run writes files locally. Completing tickets requires configured agents and a running workflow.

## Installation

Use Bun 1.4.5 or later. This release uses Smithers 0.15's promise-based workflow API and generic `SmithersCtx`. Smithers 0.16 and later changed both interfaces.

```bash
bun add super-ralph smithers-orchestrator@^0.15.1
```

## CLI

`super-ralph` can wrap this workflow directly from a prompt string or prompt file:

```bash
super-ralph "Build a merge queue dashboard with jj-native workflows"
super-ralph ./PROMPT.md
```

What the CLI does:
- Preflight checks for `jj` and gives install/setup instructions if missing
- Auto-detects `claude` and `codex` CLIs on startup
- Runs a first planning pass that interprets your prompt into `SuperRalph` props (focuses, test/build commands, checks, etc.)
- Generates a runnable workflow at `.super-ralph/generated/workflow.tsx`
- Runs Smithers with a built-in OpenTUI monitor
- Uses built-in clarifying questions if neither the Anthropic API nor the Claude CLI is available

A dry run still asks questions and writes the workflow. Select **Custom Answer**
to type or paste your own response, including numbers and punctuation. After
generation, look for `CLARIFICATION_SESSION` in the workflow to review your
answers. The [questionnaire guide](docs/CLI_CLARIFICATIONS.md) covers keyboard
navigation and the saved session format.

Use `--max-concurrency` to override both the runner and workflow limits with an integer from 1 to 64. Use `--skip-questions` with `--dry-run` to generate files without requesting clarifications. Put `--` before a prompt that starts with two hyphens. The [CLI tests](tests/review-regressions.test.ts) check that 1 and 64 reach the generated workflow and that 0, 65 and fractional limits fail before generation.

```bash
super-ralph ./PROMPT.md --max-concurrency 12
super-ralph ./PROMPT.md --dry-run --skip-questions
```

## Usage

```tsx
import {
  SuperRalph,
  ralphOutputSchemas,
} from "super-ralph";
import {
  createSmithers,
  ClaudeCodeAgent,
  CodexAgent,
  GeminiAgent,
  KimiAgent,
} from "smithers-orchestrator";
import PRD from "./specs/PRD.mdx";
import EngineeringSpec from "./specs/Engineering.mdx";

const { smithers, outputs } = createSmithers(ralphOutputSchemas, {
  dbPath: "./workflow.db",
});

export default smithers((ctx) => (
  <SuperRalph
    ctx={ctx}
    outputs={outputs}
    focuses={[
      { id: "auth", name: "Authentication" },
      { id: "api", name: "API Server" },
    ]}
    projectId="my-project"
    projectName="My Project"
    specsPath="docs/specs/"
    referenceFiles={["docs/reference/"]}
    buildCmds={{ go: "go build ./...", rust: "cargo build" }}
    testCmds={{ go: "go test ./...", rust: "cargo test" }}
    postLandChecks={["make e2e"]}
    codeStyle="Go: snake_case, Rust: snake_case"
    reviewChecklist={["Spec compliance", "Test coverage", "Security"]}
    maxConcurrency={12}
    agents={{
      planning: {
        agent: new CodexAgent({ model: "gpt-5.3-codex", cwd: process.cwd(), yolo: true }),
        description: "Plan and research next tickets.",
        isScheduler: true,
      },
      implementation: {
        agent: new ClaudeCodeAgent({ model: "claude-sonnet-4-6", cwd: process.cwd() }),
        description: "Implement with TDD and jj workflows.",
      },
      testing: {
        agent: new ClaudeCodeAgent({ model: "claude-sonnet-4-6", cwd: process.cwd() }),
        description: "Run tests and validate behavior changes.",
      },
      reviewing: {
        agent: new CodexAgent({ model: "gpt-5.3-codex", cwd: process.cwd(), yolo: true }),
        description: "Review for regressions, spec drift, and correctness.",
      },
      reporting: {
        agent: new GeminiAgent({ model: "gemini-2.5-pro", cwd: process.cwd(), yolo: true }),
        description: "Write concise, accurate ticket status reports.",
      },
      mergeQueue: {
        agent: new KimiAgent({ model: "kimi-code/kimi-for-coding", cwd: process.cwd(), yolo: true, thinking: true }),
        description: "Land completed tickets onto main via speculative merge queue.",
        isMergeQueue: true,
      },
    }}
  >
    <PRD />
    <EngineeringSpec />
  </SuperRalph>
));
```

That's it! 30 lines of configuration for a complete workflow.

## The Pattern

Under the hood this opinionated workflow is the following steps all in parallel in a pipeline

```
Ralph (infinite loop)
  ├─ UpdateProgress → PROGRESS.md
  ├─ CodebaseReview → per-focus reviews → tickets
  ├─ Discover → new feature tickets
  ├─ IntegrationTest → per-focus test runs
  └─ Per Ticket × N (parallel)
     ├─ Phase 1: Development (in worktree, on branch ticket/<id>)
     │  ├─ Research → gather context
     │  ├─ Plan → TDD plan
     │  ├─ ValidationLoop (loops until approved)
     │  │  ├─ Implement → write tests + code
     │  │  ├─ Test → run fast tests (pre-land checks)
     │  │  ├─ BuildVerify → check compilation
     │  │  ├─ SpecReview + CodeReview (parallel)
     │  │  └─ ReviewFix → fix issues
     │  └─ Report → completion summary
     └─ Phase 2: Landing (speculative merge queue)
        └─ Land → speculative rebase stack, parallel post-land CI, eviction + cascade re-test, fast-forward main, push
```

### Real speculative merge queue

Each ticket gets its own jj bookmark (`ticket/<id>`) in a dedicated worktree. Development happens in parallel across tickets, and landing uses a **stateful speculative queue**:

1. Queue order is computed from completed tickets
2. Tickets are speculatively rebased as a stack (`A <- B <- C`)
3. Post-land CI runs in parallel for the speculative window
4. Passing prefix is landed by fast-forwarding `main` to the furthest passing ticket
5. Failed ticket is evicted with context; downstream speculative tickets are re-rebased/re-tested
6. Ticket bookmark/worktree cleanup happens on merge and eviction

This means **no code lands on main without passing reviews AND post-rebase CI on speculative state**.

### Dedicated merge queue agent

`SuperRalph` now supports a dedicated coordinator agent:

```tsx
<SuperRalph
  agents={{
    planning: { agent: planningAgent, description: "Plan and research next tickets.", isScheduler: true },
    implementation: { agent: implementationAgent, description: "Implement tickets with TDD." },
    testing: { agent: testingAgent, description: "Run tests and validate changes." },
    reviewing: { agent: reviewingAgent, description: "Review code quality and spec compliance." },
    reporting: { agent: reportingAgent, description: "Write ticket completion reports." },
    mergeQueue: {
      agent: new KimiAgent({ model: "kimi-code/kimi-for-coding", cwd: process.cwd(), yolo: true, thinking: true }),
      description: "Coordinate speculative merge queue and land completed tickets.",
      isMergeQueue: true,
    },
  }}
  mergeQueueOrdering="report-complete-fifo"
  maxSpeculativeDepth={3}
  postLandChecks={["make e2e", "bun test tests/integration/"]}
  {...otherProps}
/>
```

### Pre-land vs post-land checks

Configure which CI checks run in each phase:

```tsx
<SuperRalph
  // Fast checks run in the worktree during development (driven by testCmds/buildCmds/testSuites)
  testCmds={{ go: "go test ./...", rust: "cargo test" }}
  buildCmds={{ go: "go build ./..." }}

  // Slow checks run after rebase in the merge queue
  postLandChecks={["make e2e", "bun test tests/integration/"]}
  {...otherProps}
/>
```

If `postLandChecks` is not provided, it falls back to `testCmds`.

### jj-native workflow

All agents use jj commands instead of git:
- `jj describe` + `jj new` instead of `git commit`
- `jj bookmark set ticket/<id>` + `jj git push --bookmark` instead of `git push`
- `jj rebase` for landing instead of `git merge`

Requires a jj-colocated repo (`jj git init --colocate`).

This opinionated workflow is optimized in following ways:

- Observability: multiple reporting steps and lots of data stored in sqlite
- Quality: via CI checks, review loops, and context-engineered research-plan-implement steps
- Planning: Optimizes ralph by in real time generating tickets rather than hardcoding them up front
- Parallelization: All tickets implemented in a JJ Workspace in parallel with branch-per-ticket isolation
- Safe landing: Serialized merge queue with semantic conflict detection and post-rebase CI

## Advanced: Custom Components

Override any step with a custom component:

```tsx
<SuperRalph
  {...props}
  discover={<MyCustomDiscover agent={...} />}
/>
```

Or run additional logic in parallel:

```tsx
<SuperRalph
  {...props}
  discover={
    <Parallel>
      <SuperRalph.Discover agent={...} specsPath="..." referenceFiles={[...]} />
      <MyAdditionalDiscovery agent={...} />
    </Parallel>
  }
/>
```

These steps default to <SuperRalph.Component when not provided.

## License

MIT

## Tested behavior

The [iteration tests](tests/max-iterations.test.tsx) check that a limit of one stays at one and that nonfinite inputs fall back to a finite default. The [layout tests](tests/question-layout.test.ts) check that the active tab and the cursor remain visible on small terminals.

Run the linked tests from the repository root after installing dependencies.

```sh
bun test tests/max-iterations.test.tsx tests/selectors.test.ts tests/mdx-prompts.test.tsx tests/question-layout.test.ts tests/review-regressions.test.ts tests/benchmark-output.test.ts tests/cli-workflow-generation.test.tsx tests/monitor.test.tsx
```

If you change a linked test, update this page in the same change. [How Smithers checks the links](https://github.com/smithersai/action/blob/2c1ef951d3fdb397325333f7c3a26429e5a315af/docs/impact.md)

## Ticket selection benchmark

Run `bun run bench` from the checkout. It times `selectAllTickets` with
64 and 2,048 discovered tickets, half already merged, and a duplicate from
review. The in-memory index excludes database reads. Each JSON line reports
milliseconds per selection for nine batches after warmup, plus their median.
The script checks review precedence, ordering and both partitions. Compare
medians and the sample spread on the same host and Bun version. The
[output test](tests/benchmark-output.test.ts) runs the benchmark and independently
recomputes each median from the nine samples. It does not prescribe a speed threshold.
