import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { answerBox, hintRows, questionWidth, removeLastCharacter, renderTabs } from "../src/cli/question-layout.ts";

test("question navigation keeps the active tab visible on small terminals", () => {
  const answered = Array.from({ length: 24 }, (_, i) => i % 2 === 0);
  for (const width of [16, 30, 55, 80]) {
    for (const i of answered.keys()) {
      const tabs = renderTabs(i, answered, width);
      expect(tabs).toContain(`[${i + 1}]`);
      expect(Bun.stringWidth(tabs)).toBeLessThanOrEqual(width);
    }
    for (const row of hintRows(["↑↓ Choices", "←→ Questions", "Ctrl+C Cancel"], width).split("\n")) {
      expect(Bun.stringWidth(row)).toBeLessThanOrEqual(width);
    }
  }
  expect(questionWidth(32)).toBe(31);
  expect(questionWidth(140)).toBe(80);
});

test("custom answers scroll with the cursor and delete whole graphemes", () => {
  for (const width of [16, 39, 80]) {
    const box = answerBox("文".repeat(80) + "cafe\u0301", width);
    for (const row of box.split("\n")) expect(Bun.stringWidth(row)).toBe(width);
    expect(box).toContain("…");
    expect(box).toContain("cafe\u0301");
  }
  expect(removeLastCharacter("cafe\u0301")).toBe("caf");
  expect(removeLastCharacter("a👩‍💻")).toBe("a");
});

test("custom answers keep punctuation and F, handle split arrows and accept pasted text with Return", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ralph-questions-"));
  const input = join(dir, "questions.json");
  const output = join(dir, "answers.json");
  const question = { question: "Choose", choices: [{ label: "A", description: "first" }] };
  await Bun.write(input, JSON.stringify({ questions: [question, question, question] }));
  const child = Bun.spawn([process.execPath, "src/cli/interactive-questions.ts", input, output], {
    stdin: "pipe", stdout: "pipe", stderr: "inherit",
  });
  try {
    const reader = child.stdout.getReader();
    const decoder = new TextDecoder();
    async function frame(key = "") {
      if (key) {
        child.stdin.write(key);
        await child.stdin.flush();
      }
      let text = "";
      while (!text.includes("Ctrl+C Cancel")) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error("questionnaire exited early");
        text += decoder.decode(chunk.value, { stream: true });
      }
      return text;
    }
    await frame();
    await frame("2");
    expect(await frame("\x1b[C")).toContain("Type an answer");
    for (const key of ["1", "f", ",", ".", "好"]) await frame(key);
    expect(await frame("\r")).toContain("Question 2");
    // Wait for the redraw from "1" so the arrow has to span two reads.
    await frame("1\x1b[");
    expect(await frame("A")).toContain("Your answer");
    expect(await frame("hello\r")).toContain("Question 3");
    await frame("\x1b[A");
    await frame("F");
    await frame("inal👩‍💻");
    await frame("\x7f");
    child.stdin.write("\r");
    await child.stdin.flush();
    expect(await child.exited).toBe(0);
    const { answers } = await Bun.file(output).json();
    expect(answers.map((a: { answer: string }) => a.answer)).toEqual(["1f,.好", "hello", "Final"]);
  } finally {
    child.kill();
    await rm(dir, { recursive: true, force: true });
  }
});
