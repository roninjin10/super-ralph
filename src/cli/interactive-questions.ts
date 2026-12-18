#!/usr/bin/env bun
/**
 * Interactive Questions UI - Tabbed Navigation Edition
 *
 * Shows visual tabs at the top for all questions with ←/→ navigation
 */

import { readFile, writeFile } from "node:fs/promises";
import { answerBox, hintRows, questionWidth, removeLastCharacter, renderTabs } from "./question-layout.ts";
import type { ClarificationQuestion, ClarificationAnswer } from "./clarifications.ts";

type AnswerState = {
  index: number;
  isCustom: boolean;
  value: string;
};

async function promptMultipleChoice(params: {
  question: string;
  choices: Array<{ label: string; description: string }>;
  questionIndex: number;
  totalQuestions: number;
  answered: boolean[];
  allowCustom?: boolean;
  previousAnswer?: AnswerState;
}): Promise<{ index: number; isCustom: boolean; customValue?: string; navigateTo?: number }> {
  return await new Promise((resolve) => {
    let selectedIndex = params.previousAnswer?.index ?? 0;
    let needsAnswer = false;
    let customInputValue = params.previousAnswer?.isCustom ? params.previousAnswer.value : "";
    const totalChoices = params.choices.length + (params.allowCustom ? 1 : 0);

    if (selectedIndex >= totalChoices) selectedIndex = 0;

    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true);
    }
    process.stdin.resume();
    process.stdin.setEncoding("utf8");

    const render = () => {
      process.stdout.write("\x1B[2J\x1B[H");

      const width = questionWidth();
      const editing = params.allowCustom && selectedIndex === params.choices.length;
      const compact = width < 56 || (process.stdout.rows || 24) < 24;
      console.log(renderTabs(params.questionIndex, params.answered, width));
      console.log("");

      // Progress
      console.log(`\x1b[1mQuestion ${params.questionIndex + 1} of ${params.totalQuestions}\x1b[0m\n`);

      // Question
      console.log(`${params.question}\n`);

      // Choices
      for (let i = 0; i < params.choices.length; i++) {
        const choice = params.choices[i];
        const prefix = i === selectedIndex ? "→ " : "  ";
        const highlight = i === selectedIndex ? "\x1b[1m\x1b[36m" : "";
        const reset = i === selectedIndex ? "\x1b[0m" : "";
        console.log(`${highlight}${prefix}${i + 1}. ${choice.label}${reset}`);
        if (!compact || i === selectedIndex) console.log(`     ${choice.description}`);
        if (!compact) console.log("");
      }

      if (params.allowCustom) {
        const customIndex = params.choices.length;
        const prefix = editing ? "→ " : "  ";
        const highlight = editing ? "\x1b[1m\x1b[36m" : "";
        const reset = editing ? "\x1b[0m" : "";

        console.log(`${highlight}${prefix}${customIndex + 1}. Custom Answer${reset}`);
        if (!compact && !editing) console.log("     Write your own answer");

        if (editing) {
          console.log("\x1b[1m\x1b[33m✎ Your answer:\x1b[0m");
          console.log(answerBox(customInputValue, width));
          if (needsAnswer) console.log("Type an answer or choose a preset.");
        }
      }

      const hints = [
        "↑↓ Choices", "←→ Questions", "Enter Confirm",
        ...(!editing ? [`1–${Math.min(9, totalChoices)} Select`] : []),
        ...(!editing && params.questionIndex === params.totalQuestions - 1 ? ["F Finish"] : []),
        "Ctrl+C Cancel",
      ];
      console.log("\x1b[90m" + "─".repeat(width) + "\x1b[0m");
      console.log(hintRows(hints, width));
    };

    process.stdout.on("resize", render);
    render();

    const onKeypress = async (key: string) => {
      const isOnCustomOption = params.allowCustom && selectedIndex === params.choices.length;

      if (key === "\u001b[A" || key === "\u001b[B") {
        const step = key === "\u001b[A" ? -1 : 1;
        selectedIndex = (selectedIndex + step + totalChoices) % totalChoices;
        needsAnswer = false;
        render();
      } else if (key === "\u001b[D" || key === "\u001b[C" || (!isOnCustomOption && (key === "," || key === "."))) {
        // Keep punctuation literal in the editor. An empty custom row has
        // no corresponding preset to save when leaving the question.
        if (isOnCustomOption && !customInputValue.trim()) {
          needsAnswer = true;
          render();
          return;
        }
        const direction = (key === "\u001b[D" || key === ",") ? -1 : 1;
        const newIndex = params.questionIndex + direction;
        if (newIndex >= 0 && newIndex < params.totalQuestions) {
          cleanup();
          resolve({
            index: selectedIndex,
            isCustom: !!isOnCustomOption,
            customValue: customInputValue.trim(),
            navigateTo: newIndex
          });
        }
      } else if (!isOnCustomOption && (key === "f" || key === "F")) {
        if (params.questionIndex === params.totalQuestions - 1) {
          cleanup();
          resolve({ index: selectedIndex, isCustom: false });
        }
      } else if (key === "\r" || key === "\n") {
        if (isOnCustomOption) {
          if (customInputValue.trim()) {
            cleanup();
            resolve({ index: params.choices.length, isCustom: true, customValue: customInputValue.trim() });
          } else {
            needsAnswer = true;
            render();
          }
        } else {
          cleanup();
          resolve({ index: selectedIndex, isCustom: false });
        }
      } else if (key === "\u0003") {
        cleanup();
        console.log("\n\nCancelled");
        process.exit(1);
      } else if (key === "\u007f" || key === "\b") {
        if (isOnCustomOption && customInputValue.length > 0) {
          customInputValue = removeLastCharacter(customInputValue);
          needsAnswer = false;
          render();
        }
      } else if (key && !/[\x00-\x1f\x7f-\x9f]/.test(key)) {
        const num = key.length === 1 ? Number(key) : NaN;
        if (!isNaN(num) && num >= 1 && num <= totalChoices && !isOnCustomOption) {
          selectedIndex = num - 1;
          render();
        } else if (isOnCustomOption) {
          customInputValue += key;
          needsAnswer = false;
          render();
        }
      }
    };

    const cleanup = () => {
      process.stdout.removeListener("resize", render);
      process.stdin.removeListener("data", onKeypress);
      if (process.stdin.isTTY) {
        process.stdin.setRawMode(false);
      }
      process.stdin.pause();
    };

    process.stdin.on("data", onKeypress);
  });
}

async function main() {
  const args = process.argv.slice(2);

  if (args.length !== 2) {
    console.error("Usage: bun interactive-questions.ts <questions-file.json> <answers-output.json>");
    process.exit(1);
  }

  const [questionsPath, answersPath] = args;

  const questionsJson = await readFile(questionsPath, "utf8");
  const questionsData = JSON.parse(questionsJson);
  const questions: ClarificationQuestion[] = questionsData.questions;

  if (!Array.isArray(questions) || questions.length === 0) {
    console.error("Error: Questions file must contain a non-empty 'questions' array");
    process.exit(1);
  }

  const answers: ClarificationAnswer[] = [];
  const answerStates: (AnswerState | undefined)[] = new Array(questions.length).fill(undefined);
  const answered: boolean[] = new Array(questions.length).fill(false);

  let currentQuestionIndex = 0;

  while (currentQuestionIndex < questions.length) {
    const q = questions[currentQuestionIndex];
    const previousState = answerStates[currentQuestionIndex];

    const result = await promptMultipleChoice({
      question: q.question,
      choices: q.choices,
      questionIndex: currentQuestionIndex,
      totalQuestions: questions.length,
      answered,
      allowCustom: true,
      previousAnswer: previousState,
    });

    // Save answer
    if (result.isCustom && result.customValue) {
      answerStates[currentQuestionIndex] = {
        index: result.index,
        isCustom: true,
        value: result.customValue,
      };
    } else {
      answerStates[currentQuestionIndex] = {
        index: result.index,
        isCustom: false,
        value: q.choices[result.index].label,
      };
    }
    answered[currentQuestionIndex] = true;

    // Navigate
    if (result.navigateTo !== undefined) {
      currentQuestionIndex = result.navigateTo;
    } else {
      currentQuestionIndex++;
    }
  }

  // Build final answers
  for (let i = 0; i < questions.length; i++) {
    const state = answerStates[i];
    const q = questions[i];

    if (!state) {
      answers.push({
        question: q.question,
        answer: `${q.choices[0].label}: ${q.choices[0].description}`,
        isCustom: false,
      });
    } else if (state.isCustom) {
      answers.push({
        question: q.question,
        answer: state.value,
        isCustom: true,
      });
    } else {
      const choice = q.choices[state.index];
      answers.push({
        question: q.question,
        answer: `${choice.label}: ${choice.description}`,
        isCustom: false,
      });
    }
  }

  // Summary
  process.stdout.write("\x1B[2J\x1B[H");
  console.log("\n" + "=".repeat(questionWidth()));
  console.log("CLARIFICATION COMPLETE");
  console.log("=".repeat(questionWidth()) + "\n");

  const summary = answers
    .map((a, i) => `${i + 1}. ${a.question}\n   → ${a.answer}`)
    .join("\n\n");

  console.log("Your answers:\n");
  console.log(summary);
  console.log("");

  await writeFile(answersPath, JSON.stringify({ answers }, null, 2), "utf8");
  console.log(`\nAnswers saved to: ${answersPath}\n`);
  process.exit(0);
}

main().catch((error) => {
  console.error("Error:", error.message);
  process.exit(1);
});
