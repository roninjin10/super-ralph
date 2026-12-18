const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function removeLastCharacter(text: string) {
  const last = graphemes.segment(text).containing(text.length - 1);
  return last ? text.slice(0, last.index) : "";
}

export function questionWidth(columns = process.stdout.columns) {
  return Math.max(8, Math.min(80, (columns || 81) - 1));
}

export function renderTabs(current: number, answered: boolean[], width: number) {
  const tabs = answered.map((done, i) => {
    if (i === current) return `\x1b[1;36m[${i + 1}]\x1b[0m`;
    if (done) return `\x1b[32m✓${i + 1}\x1b[0m`;
    return String(i + 1);
  });
  let left = current;
  let right = current;
  const frame = (start: number, end: number) =>
    (start > 0 ? "‹ " : "") + tabs.slice(start, end + 1).join(" ") + (end < tabs.length - 1 ? " ›" : "");
  while (left > 0 || right < tabs.length - 1) {
    const addLeft = right === tabs.length - 1 || (left > 0 && current - left <= right - current);
    const start = left - Number(addLeft);
    const end = right + Number(!addLeft);
    if (Bun.stringWidth(frame(start, end)) > width) break;
    left = start;
    right = end;
  }
  return frame(left, right);
}

// Keep the insertion point in view. Terminal cells, code units and graphemes
// have different widths for combining accents, emoji and CJK input.
export function answerBox(value: string, width: number) {
  const room = width - 5;
  const clipped = Bun.stringWidth(value) > room;
  let visible = value;
  if (clipped) {
    visible = "";
    let remaining = room - 1;
    for (const { segment } of Array.from(graphemes.segment(value)).reverse()) {
      remaining -= Bun.stringWidth(segment);
      if (remaining < 0) break;
      visible = segment + visible;
    }
    visible = "…" + visible;
  }
  const bar = "─".repeat(width - 2);
  const pad = " ".repeat(room - Bun.stringWidth(visible));
  return `┌${bar}┐\n│ \x1b[36m${visible}\x1b[7m \x1b[0m${pad} │\n└${bar}┘`;
}

export function hintRows(hints: string[], width: number) {
  const rows: string[] = [];
  let line = "";
  for (const hint of hints) {
    if (line && Bun.stringWidth(line + "   " + hint) > width) {
      rows.push(line);
      line = "";
    }
    line += (line ? "   " : "") + hint;
  }
  return [...rows, line].join("\n");
}
