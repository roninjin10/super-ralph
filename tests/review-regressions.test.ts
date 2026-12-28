import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import manifest from "../package.json";
import { getClarificationQuestions, type ClarificationQuestion, parseClarificationSession } from "../src/cli/clarifications";
import { getResumableTickets, loadCrossRunTicketState } from "../src/durability";
import { selectReviewTickets } from "../src/selectors";

const cliPath = join(import.meta.dir, "../src/cli/index.ts");
const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "super-ralph-test-"));
  tempDirs.push(dir);
  return dir;
}

function write(path: string, content: string, mode = 0o644) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  chmodSync(path, mode);
}

// Only the stubs and the questionnaire's Bun runtime are available on PATH.
function runCli(
  args: string[],
  repoFiles: Record<string, string> = {},
  options: { missingSmithers?: boolean; questions?: ClarificationQuestion[] } = {},
) {
  const root = tempDir();
  const repo = join(root, "repo");
  const bin = join(root, "bin");
  const questionsPath = join(root, "questions.json");
  const stub = (name: string, body: string) => write(join(bin, name), `#!/bin/sh\n${body}\n`, 0o755);
  stub("which", `[ -x "${bin}/$1" ]`);
  stub("jj", "exit 0");
  stub("codex", "exit 0");
  if (options.questions) {
    const response = join(root, "generated-questions.json");
    write(response, JSON.stringify({ questions: options.questions }));
    stub("claude", `/bin/cat "${response}"`);
  }
  stub("bun", `/bin/cp "$2" "${questionsPath}"\nexec "${process.execPath}" --no-install "$@"`);
  let entry = cliPath;
  if (options.missingSmithers) {
    // Isolate the CLI from the checkout's own installed peer as well as HOME.
    entry = join(repo, "src/cli/index.ts");
    write(entry, readFileSync(cliPath, "utf8"));
    write(join(repo, "package.json"), JSON.stringify(manifest));
  } else {
    write(join(repo, "node_modules/smithers-orchestrator/src/cli/index.ts"), "");
  }
  for (const [name, content] of Object.entries(repoFiles)) write(join(repo, name), content);

  // Select the second preset, then accept the defaults for any remaining questions.
  const questions = options.questions ?? getClarificationQuestions();
  const proc = Bun.spawnSync([process.execPath, "--no-install", entry, ...args], {
    cwd: repo,
    env: { PATH: bin, HOME: root },
    stdin: Buffer.from("2" + "\r".repeat(questions.length)),
    stdout: "pipe",
    stderr: "pipe",
    timeout: 4000,
  });
  return {
    exitCode: proc.exitCode,
    stderr: proc.stderr.toString(),
    generated: join(repo, ".super-ralph/generated"),
    questionsPath,
  };
}

test("missing Smithers recommends the supported peer range", () => {
  const { exitCode, stderr, generated } = runCli(["Add auth", "--dry-run"], {}, { missingSmithers: true });
  expect(exitCode).toBe(1);
  expect(stderr.trim().split("\n").at(-1)?.trim()).toBe(
    `bun add smithers-orchestrator@${manifest.peerDependencies["smithers-orchestrator"]}`,
  );
  expect(existsSync(generated)).toBe(false);
});

const twoChoices = [{
  question: "Who can sign in?",
  choices: [
    { label: "Anyone", description: "Open registration", value: "open" },
    { label: "Members", description: "By invitation only", value: "members" },
  ],
}];

for (const questions of [twoChoices, undefined]) {
  const source = questions ? "generated two-choice" : "built-in fallback";
  test(`dry run embeds the selected ${source} answers in workflow.tsx`, () => {
    const { exitCode, stderr, generated, questionsPath } = runCli(["Add auth", "--dry-run"], {}, { questions });
    expect(exitCode, stderr).toBe(0);
    const expected = questions ?? getClarificationQuestions();
    expect(JSON.parse(readFileSync(questionsPath, "utf8")).questions).toEqual(expected);
    const workflow = readFileSync(join(generated, "workflow.tsx"), "utf8");
    const session = parseClarificationSession(workflow.match(/^const CLARIFICATION_SESSION = (.+);$/m)?.[1] ?? "");
    const choice = expected[0].choices[1];
    expect(session?.answers).toHaveLength(expected.length);
    expect(session?.answers[0]).toEqual({
      question: expected[0].question,
      answer: `${choice.label}: ${choice.description}`,
      isCustom: false,
    });
    expect(session?.summary).toContain(choice.label);
    expect(readdirSync(join(generated, "../temp"))).toEqual([]);
  });
}

for (const args of [
  ["--skip-questions", "--dry-run", "Add auth"],
  ["--skip-questions", "Add auth", "--dry-run"],
  ["--dry-run", "Add auth", "--skip-questions"],
  ["Add auth", "--skip-questions", "--dry-run"],
]) {
  test(`boolean flags do not consume the prompt: ${args.join(" ")}`, () => {
    const { exitCode, generated } = runCli(args);
    expect(exitCode).toBe(0);
    expect(readFileSync(join(generated, "PROMPT.md"), "utf8")).toBe("Add auth\n");
  });
}

test("--max-concurrency overrides the interpreted workflow config", () => {
  const { generated } = runCli(["Add auth", "--skip-questions", "--dry-run", "--max-concurrency", "12"]);
  const workflow = readFileSync(join(generated, "workflow.tsx"), "utf8");
  expect(workflow).toContain('const CONFIG_OVERRIDES = {"maxConcurrency":12};');
  expect(workflow).toMatch(/\|\| FALLBACK_CONFIG\),\s+\.\.\.CONFIG_OVERRIDES,/);
});

test("without --max-concurrency the interpreted config is left alone", () => {
  const { generated } = runCli(["Add auth", "--skip-questions", "--dry-run"]);
  expect(readFileSync(join(generated, "workflow.tsx"), "utf8")).toContain("const CONFIG_OVERRIDES = {};");
});

test("does not invent a typecheck script for bun repos", () => {
  const { exitCode, generated } = runCli(["Add auth", "--skip-questions", "--dry-run"], {
    "bun.lock": "",
    "package.json": JSON.stringify({ scripts: { test: "bun test" } }),
  });
  expect(exitCode).toBe(0);
  const workflow = readFileSync(join(generated, "workflow.tsx"), "utf8");
  expect(workflow).not.toContain("bun run typecheck");
  expect(workflow).toContain('"preLandChecks": []');
});

test("generated bunfig.toml points at a preload that exists", () => {
  const { generated } = runCli(["Add auth", "--skip-questions", "--dry-run"]);
  expect(readFileSync(join(generated, "bunfig.toml"), "utf8")).toContain("./preload.ts");
  expect(existsSync(join(generated, "preload.ts"))).toBe(true);
});

function landDb(rows: Array<[runId: string, iteration: number, merged: number]>): string {
  const path = join(tempDir(), "workflow.db");
  const db = new Database(path);
  db.exec("CREATE TABLE land (run_id TEXT, node_id TEXT, iteration INTEGER, merged INTEGER, PRIMARY KEY (run_id, node_id, iteration))");
  for (const [runId, iteration, merged] of rows) {
    db.prepare("INSERT INTO land VALUES (?, 'T-1:land', ?, ?)").run(runId, iteration, merged);
  }
  db.close();
  return path;
}

test("a ticket merged by any run is landed, whatever its iteration number", () => {
  const path = landDb([["run-a", 3, 0], ["run-b", 0, 1]]);
  expect(loadCrossRunTicketState(path)).toEqual([
    { ticketId: "T-1", latestRunId: "run-b", pipelineStage: "land", landed: true, iteration: 0 },
  ]);
  expect(getResumableTickets(path, "run-c")).toEqual([]);
});

test("within one run the latest land iteration still decides", () => {
  const path = landDb([["run-a", 0, 1], ["run-a", 1, 0]]);
  expect(getResumableTickets(path, "run-b").map((t) => t.ticketId)).toEqual(["T-1"]);
});

const reviewCategories = [
  "specCompliance",
  "architectureAlignment",
  "testCoverage",
  "codeQuality",
  "testing",
  "jjNativeCompliance",
];

for (const failing of reviewCategories) {
  test(`review findings report the ${failing} problem`, () => {
    const review: Record<string, unknown> = { overallSeverity: "critical", suggestedTickets: [] };
    for (const key of reviewCategories) {
      review[key] = key === failing
        ? { severity: "critical", feedback: "broken", issues: null }
        : { severity: "none", feedback: "fine", issues: null };
    }
    const ctx = { latest: () => review } as any;
    expect(selectReviewTickets(ctx, [{ id: "auth" }]).findings).toBe("auth (critical): broken");
  });
}

for (const flags of [
  ["--typo"],
  ["--report-interval-minutes", "5"],
  ["--max-concurrency"],
  ["--max-concurrency", "3.5"],
  ["--max-concurrency", "65"],
  ["--max-concurrency", "0"],
  ["--run-id"],
  ["--cwd"],
]) {
  test(`rejects invalid option ${flags.join(" ")} before generating a workflow`, () => {
    const { exitCode, generated } = runCli(["Add auth", "--skip-questions", "--dry-run", ...flags]);
    expect(exitCode).not.toBe(0);
    expect(existsSync(generated)).toBe(false);
  });
}

test("later runs outrank old high iteration numbers for pending work", () => {
  const path = landDb([["old", 8, 0], ["new", 0, 0]]);
  const db = new Database(path);
  db.exec("CREATE TABLE _smithers_runs (run_id TEXT PRIMARY KEY, created_at_ms INTEGER)");
  db.exec("INSERT INTO _smithers_runs VALUES ('old', 1000), ('new', 2000)");
  db.close();
  expect(loadCrossRunTicketState(path)[0].latestRunId).toBe("new");
  expect(getResumableTickets(path, "new")).toEqual([]);
});

test("literal terminator protects prompts that look like options", () => {
  const { exitCode, generated } = runCli(["--dry-run", "--skip-questions", "--", "--draft"]);
  expect(exitCode).toBe(0);
  expect(readFileSync(join(generated, "PROMPT.md"), "utf8")).toBe("--draft\n");
});

test("dry-run preserves both concurrency limits in the generated workflow", () => {
  for (const n of [1, 64]) {
    const { exitCode, generated } = runCli(["--skip-questions", "--dry-run", "--max-concurrency", String(n), "Add auth"]);
    expect(exitCode).toBe(0);
    const workflow = readFileSync(join(generated, "workflow.tsx"), "utf8");
    expect(workflow).toContain(`const CONFIG_OVERRIDES = {"maxConcurrency":${n}};`);
  }
});
