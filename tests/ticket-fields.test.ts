import { expect, test } from "bun:test";
import { selectAllTickets } from "../src/selectors";

function tickets(raw: unknown) {
  const ctx = {
    latest: (_: string, key: string) => {
      if (key === "discover") return { tickets: [raw] };
      if (key === "codebase-review:docs") return { overallSeverity: "none", suggestedTickets: [raw] };
    },
  } as unknown as Parameters<typeof selectAllTickets>[0];
  return selectAllTickets(ctx, [{ id: "docs" }]);
}

test("malformed generated lists do not become paths or acceptance criteria", () => {
  const result = tickets({
    id: " T-1 ",
    relevantFiles: [null, " docs/a.md ", {}, undefined, false, " "],
    referenceFiles: [42, [], { path: "b.md" }],
    acceptanceCriteria: [" examples pass ", null, ["ignored"]],
  });
  expect(result.all).toHaveLength(1);
  expect(result.unfinished[0].relevantFiles).toEqual(["docs/a.md"]);
  expect(result.unfinished[0].referenceFiles).toBeUndefined();
  expect(result.unfinished[0].acceptanceCriteria).toEqual(["examples pass"]);
});

test("text-form lists still accept numbered and bulleted lines", () => {
  const { all } = tickets({ id: "T-2", acceptanceCriteria: "1. First\r\n- Second\n* Third" });
  expect(all[0].acceptanceCriteria).toEqual(["First", "Second", "Third"]);
});
