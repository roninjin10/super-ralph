import type { SmithersCtx, OutputKey, XmlNode } from "smithers-orchestrator";

/**
 * Mirrors smithers-orchestrator's buildContext() behavior (from src/context.ts)
 * using only public types so tests stay compatible with package.json `exports`.
 */
export function makeTestCtx<Schema>(opts: {
  runId: string;
  iteration: number;
  iterations?: Record<string, number>;
  input?: any;
  outputs?: Record<string, Array<any>>;
}): SmithersCtx<Schema> {
  const { runId, iteration, iterations, input = {}, outputs = {} } = opts;

  const outputsFn: any = (table: string) => outputs[table] ?? [];
  for (const [name, rows] of Object.entries(outputs)) {
    outputsFn[name] = rows;
  }

  function resolveRow(table: any, key: OutputKey) {
    const tableName = typeof table === "string" ? table : String(table);
    const rows = outputs[tableName] ?? [];
    return rows.find((row) => {
      if (row.nodeId !== key?.nodeId) return false;
      return (row.iteration ?? 0) === (key.iteration ?? iteration);
    });
  }

  return {
    runId,
    auth: null,
    iteration,
    iterations,
    input,
    outputs: outputsFn,
    output(table: any, key: OutputKey): any {
      const row = resolveRow(table, key);
      if (!row) {
        throw new Error(`Missing output for nodeId=${key?.nodeId} iteration=${key?.iteration ?? 0}`);
      }
      return row;
    },
    outputMaybe(table: any, key: OutputKey): any {
      return resolveRow(table, key);
    },
    latest(table: string, nodeId: string): any {
      const tableRows = outputs[table] ?? [];
      let best: any = undefined;
      let bestIteration = -Infinity;
      for (const row of tableRows) {
        if (!row || row.nodeId !== nodeId) continue;
        const iter = Number.isFinite(Number(row.iteration)) ? Number(row.iteration) : 0;
        if (!best || iter >= bestIteration) {
          best = row;
          bestIteration = iter;
        }
      }
      return best;
    },
    latestArray(value: unknown, schema: any): any[] {
      const arr = Array.isArray(value) ? value : [];
      return arr
        .map((item) => schema.safeParse(item))
        .filter((r: any) => r.success)
        .map((r: any) => r.data);
    },
    iterationCount(table: string, nodeId: string): number {
      const tableRows = outputs[table] ?? [];
      const seen = new Set<number>();
      for (const row of tableRows) {
        if (!row || row.nodeId !== nodeId) continue;
        seen.add(Number.isFinite(Number(row.iteration)) ? Number(row.iteration) : 0);
      }
      return seen.size;
    },
  };
}

export function findXmlElements(node: XmlNode | null, tag: string): Array<Extract<XmlNode, { kind: "element" }>> {
  const out: Array<Extract<XmlNode, { kind: "element" }>> = [];
  if (!node || node.kind !== "element") return out;
  if (node.tag === tag) out.push(node);
  for (const child of node.children) {
    out.push(...findXmlElements(child, tag));
  }
  return out;
}
