# Super Ralph CLI clarification questions

Super Ralph asks about your goals and preferences before generating a workflow.
To answer the questions and inspect the workflow without running it, use a dry run.

```bash
super-ralph "Build user authentication" --dry-run
```

A dry run still requests questions and writes files. Add `--skip-questions` to
generate the workflow without requesting or answering questions. Both commands
require [the CLI prerequisites](../README.md#installation), `jj`, and at least
one of `claude` or `codex` on your path.

```bash
super-ralph "Build user authentication" --dry-run --skip-questions
```

## Which questions to expect

The CLI asks the Anthropic API or the Claude CLI to generate **10–15 questions**
about your request, with **2–6 presets** per question. The actual counts can
vary. Each question also offers **Custom Answer** as the last choice.

If the API is unavailable and there is no Claude CLI, Super Ralph uses
**12 built-in questions**, each with **4 presets** plus **Custom Answer**. It also
uses this fallback if it cannot parse a generated question list. The built-in
questions cover goals, test coverage, review, development pace, pre- and
post-landing checks, failure handling, architecture, spec compliance,
documentation, merge priority and speculative execution.

## Keyboard navigation

| Key | Action |
| --- | --- |
| ↑ / ↓ | Highlight the previous or next choice. |
| Number in the displayed range | Highlight that choice. With two presets, press **1** or **2** for a preset or **3** for **Custom Answer**. |
| Enter | Confirm the highlighted choice and advance. On the last question, finish. |
| ← / → | Save the current answer and move to the previous or next question. |
| Backspace | Delete the last character of a custom answer. |
| Ctrl+C | Cancel the questionnaire. |

Selecting **Custom Answer** opens the editor immediately. Type or paste a
nonblank answer and press **Enter**. Numbers and punctuation are literal text
while editing. Use **↑** or **↓** to return to the presets.

On a narrow terminal the answer box scrolls to keep the cursor visible. The
ellipsis means part of your answer is off screen. Backspace removes one visible
character at a time, including a letter and its combining accent together.
The [questionnaire tests](../tests/question-layout.test.ts) cover scrolling,
pasted text and keyboard navigation.

## Where to find your answers

Open `.super-ralph/generated/workflow.tsx` under the repository root and search
for `CLARIFICATION_SESSION`. The CLI embeds the answers and a summary there
and removes the temporary question and answer files after reading them.
With `--skip-questions`, the session is `null`.

For example, choosing **2** and pressing **Enter** for a question with
**Anyone** and **Members** as its presets could produce this session.

```json
{
  "answers": [
    {
      "question": "Who can sign in?",
      "answer": "Members: By invitation only",
      "isCustom": false
    }
  ],
  "summary": "1. Who can sign in?\n   → Members: By invitation only"
}
```

A preset stores its label and description together. A custom answer stores
your trimmed text and sets `isCustom` to `true`. When the workflow runs,
`InterpretConfig` gives the planning agent the summary alongside your prompt
and repository scripts. The agent uses these preferences to choose settings
such as validation commands and concurrency. To set a specific concurrency
limit, pass `--max-concurrency` with an integer from 1 to 64.

## Reuse the built-in questions

The [clarifications module](../src/cli/clarifications.ts) exports the fallback
questions and an agent prompt based on them. Use `parseClarificationSession`
with a JSON string containing the session object.

```typescript
import {
  buildAgentClarificationPrompt,
  getClarificationQuestions,
  parseClarificationSession,
} from "super-ralph/cli/clarifications";

const questions = getClarificationQuestions();
const prompt = buildAgentClarificationPrompt();
const session = parseClarificationSession('{"answers":[],"summary":""}');
```
