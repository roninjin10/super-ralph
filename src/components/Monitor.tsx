import React from "react";
import { Task } from "smithers-orchestrator";
import { z } from "zod";
import type { ClarificationSession } from "../cli/clarifications";

export const monitorOutputSchema = z.object({
  started: z.boolean(),
  status: z.string(),
});

export type MonitorOutput = z.infer<typeof monitorOutputSchema>;

export type MonitorProps = {
  dbPath: string;
  runId: string;
  config: any;
  clarificationSession: ClarificationSession | null;
  prompt: string;
  repoRoot: string;
  pollIntervalMs?: number;
  useAlternateScreen?: boolean;
  onSession?: (session: MonitorSessionHandle) => void;
};

type TaskStatus = "pending" | "running" | "completed" | "failed" | "blocked";

interface TaskInfo {
  id: string;
  nodeId: string;
  status: TaskStatus;
  iteration: number;
  output?: string;
}

export type MonitorSessionOptions = {
  dbPath: string;
  runId: string;
  config: any;
  prompt: string;
  pollIntervalMs?: number;
  useAlternateScreen?: boolean;
};

export type MonitorSessionHandle = {
  started: boolean;
  status: string;
  renderer: any;
  stop: () => void;
};

/**
 * Starts the OpenTUI monitor dashboard and a detached background polling loop.
 * Returns immediately so <Monitor> never blocks sibling tasks or <Ralph> loops
 * inside a <Parallel> container.
 */
export async function startMonitorSession({
  dbPath,
  runId,
  config,
  prompt,
  pollIntervalMs = 2000,
  useAlternateScreen = true,
}: MonitorSessionOptions): Promise<MonitorSessionHandle> {
  const ot = await import("@opentui/core");
  const { createCliRenderer, BoxRenderable, TextRenderable, ScrollBoxRenderable, RGBA } = ot;
  const { Database } = await import("bun:sqlite");

  const renderer = await createCliRenderer({
    screenMode: useAlternateScreen ? "alternate-screen" : "main-screen",
    useMouse: false,
    exitOnCtrlC: false,
  });

  // State
  let tasks: TaskInfo[] = [];
  let selectedIndex = 0;
  let focus: "list" | "detail" = "list";
  let isRunning = true;
  let pollInFlight = false;
  let pollTimer: ReturnType<typeof setInterval> | null = null;

  // Colors
  const c = {
    running: RGBA.fromInts(59, 130, 246),
    completed: RGBA.fromInts(34, 197, 94),
    failed: RGBA.fromInts(239, 68, 68),
    blocked: RGBA.fromInts(234, 179, 8),
    pending: RGBA.fromInts(128, 128, 128),
    border: RGBA.fromInts(75, 85, 99),
    selected: RGBA.fromInts(6, 182, 212),
  };

  const safeRunId = runId ?? "";
  const safePrompt = prompt ?? "";
  const projectName = config?.projectName || "Workflow";

  // Root
  const root = new BoxRenderable(renderer, {
    id: "root",
    border: true,
    title: ` Super Ralph: ${projectName} `,
    width: "100%",
    height: "100%",
    flexDirection: "column",
  });
  renderer.root.add(root);

  // Header
  const header = new TextRenderable(renderer, {
    id: "header",
    content: `Run: ${safeRunId.slice(0, 20)}... | ${safePrompt.slice(0, 40)}${safePrompt.length > 40 ? "..." : ""}`,
    height: 1,
  });
  root.add(header);

  // Stats line
  const statsText = new TextRenderable(renderer, {
    id: "stats",
    content: "Loading...",
    height: 1,
  });
  root.add(statsText);

  // Main content
  const content = new BoxRenderable(renderer, {
    id: "content",
    border: false,
    flexDirection: "row",
    flexGrow: 1,
    gap: 1,
  });
  root.add(content);

  // Task list
  const listBox = new BoxRenderable(renderer, {
    id: "listBox",
    border: true,
    title: " Tasks ",
    width: "45%",
    flexDirection: "column",
    borderColor: c.border,
  });
  content.add(listBox);

  const listScroll = new ScrollBoxRenderable(renderer, {
    id: "listScroll",
    flexGrow: 1,
    scrollY: true,
  });
  listBox.add(listScroll);

  const listContent = new TextRenderable(renderer, {
    id: "listContent",
    content: "Loading...",
  });
  listScroll.add(listContent);

  // Detail panel
  const detailBox = new BoxRenderable(renderer, {
    id: "detailBox",
    border: true,
    title: " Details ",
    flexGrow: 1,
    flexDirection: "column",
    borderColor: c.border,
  });
  content.add(detailBox);

  const detailScroll = new ScrollBoxRenderable(renderer, {
    id: "detailScroll",
    flexGrow: 1,
    scrollY: true,
  });
  detailBox.add(detailScroll);

  const detailContent = new TextRenderable(renderer, {
    id: "detailContent",
    content: "Select a task",
  });
  detailScroll.add(detailContent);

  // Footer
  const footer = new TextRenderable(renderer, {
    id: "footer",
    content: "↑↓: Navigate | Tab: Switch | Q: Quit",
    height: 1,
  });
  root.add(footer);

  const icon = (s: TaskStatus) => {
    switch (s) {
      case "pending": return "○";
      case "running": return "◐";
      case "completed": return "✓";
      case "failed": return "✗";
      case "blocked": return "⊘";
    }
  };

  function update() {
    if (!isRunning) return;
    listBox.borderColor = focus === "list" ? c.selected : c.border;
    detailBox.borderColor = focus === "detail" ? c.selected : c.border;

    listContent.content = tasks.length
      ? tasks.map((t, i) => {
          const sel = i === selectedIndex ? "> " : "  ";
          const name = t.nodeId.length > 30 ? t.nodeId.slice(0, 27) + "..." : t.nodeId;
          return `${sel}${icon(t.status)} ${name}`;
        }).join("\n")
      : "No tasks yet...";

    const task = tasks[selectedIndex];
    detailContent.content = task
      ? `Task: ${task.nodeId}\nStatus: ${task.status.toUpperCase()}\n\n${task.output || "No output"}`
      : "Select a task";

    const total = tasks.length;
    const running = tasks.filter(t => t.status === "running").length;
    const completed = tasks.filter(t => t.status === "completed").length;
    const failed = tasks.filter(t => t.status === "failed").length;
    statsText.content = `Total: ${total} | Running: ${running} | Completed: ${completed} | Failed: ${failed}`;

    renderer.requestRender();
  }

  async function poll() {
    try {
      const db = new Database(dbPath, { readonly: true });
      const taskMap = new Map<string, TaskInfo>();

      try {
        const rows = db.query(`SELECT node_id, status, summary FROM report WHERE run_id = ?`).all(safeRunId) as any[];
        for (const row of rows) {
          const status: TaskStatus = row.status === "complete" ? "completed" :
                                    row.status === "blocked" ? "blocked" : "running";
          taskMap.set(row.node_id, {
            id: row.node_id,
            nodeId: row.node_id,
            status,
            iteration: 0,
            output: row.summary,
          });
        }
      } catch {}

      try {
        const rows = db.query(`SELECT node_id, merged, evicted, summary FROM land WHERE run_id = ?`).all(safeRunId) as any[];
        for (const row of rows) {
          const status: TaskStatus = row.merged ? "completed" : row.evicted ? "failed" : "running";
          taskMap.set(row.node_id, {
            id: row.node_id,
            nodeId: row.node_id,
            status,
            iteration: 0,
            output: row.summary,
          });
        }
      } catch {}

      db.close();

      tasks = Array.from(taskMap.values()).sort((a, b) => {
        if (a.status === "running" && b.status !== "running") return -1;
        if (a.status !== "running" && b.status === "running") return 1;
        return a.nodeId.localeCompare(b.nodeId);
      });

      if (selectedIndex >= tasks.length) selectedIndex = Math.max(0, tasks.length - 1);
    } catch {}
  }

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    isRunning = false;
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    process.off("exit", stop);
    process.off("beforeExit", stop);
    try {
      renderer.destroy();
    } catch {}
  };

  // Prepend input handler so it runs before OpenTUI's internal _keyHandler.processInput,
  // which otherwise consumes all parseable keypresses first.
  renderer.prependInputHandler((seq: string) => {
    if (!isRunning) return false;

    if (seq === "q" || seq === "Q" || seq === "\x03") {
      stop();
      return true;
    }

    if (seq === "\t") {
      focus = focus === "list" ? "detail" : "list";
      update();
      return true;
    }

    if (focus === "list") {
      switch (seq) {
        case "\x1b[A": // Up
          selectedIndex = Math.max(0, selectedIndex - 1);
          update();
          return true;
        case "\x1b[B": // Down
          selectedIndex = Math.min(Math.max(0, tasks.length - 1), selectedIndex + 1);
          update();
          return true;
        case "\r":
        case "\n":
          focus = "detail";
          update();
          return true;
      }
    } else {
      switch (seq) {
        case "\x1b[A":
          detailScroll.scrollBy(-3, "step");
          return true;
        case "\x1b[B":
          detailScroll.scrollBy(3, "step");
          return true;
        case "\x1b":
          focus = "list";
          update();
          return true;
      }
    }
    return false;
  });

  // Initial render
  await poll();
  update();
  renderer.start();

  // Poll in background without blocking the Smithers Task (avoids <Parallel>/<Ralph> deadlock)
  pollTimer = setInterval(() => {
    if (!isRunning || pollInFlight) return;
    pollInFlight = true;
    poll()
      .then(() => {
        if (isRunning) update();
      })
      .catch(() => {})
      .finally(() => {
        pollInFlight = false;
      });
  }, pollIntervalMs);
  pollTimer.unref?.();

  process.once("exit", stop);
  process.once("beforeExit", stop);
  if (typeof (renderer as any).once === "function") {
    (renderer as any).once("destroy", stop);
  }

  return {
    started: true,
    status: "running",
    renderer,
    stop,
  };
}

/**
 * Monitor Smithers Component - OpenTUI Dashboard
 *
 * Features:
 * - Real-time task list with status indicators
 * - Navigate tasks with arrow keys
 * - View task details
 * - Overall workflow progress
 * - Non-blocking Task execution so sibling <Ralph> loops iterate freely
 */
export function Monitor({
  dbPath,
  runId,
  config,
  prompt,
  pollIntervalMs = 2000,
  useAlternateScreen = true,
  onSession,
}: MonitorProps) {
  return (
    <Task
      id="monitor"
      output={monitorOutputSchema}
      continueOnFail={true}
    >
      {async () => {
        const session = await startMonitorSession({
          dbPath,
          runId,
          config,
          prompt,
          pollIntervalMs,
          useAlternateScreen,
        });
        onSession?.(session);
        return { started: session.started, status: session.status };
      }}
    </Task>
  );
}
