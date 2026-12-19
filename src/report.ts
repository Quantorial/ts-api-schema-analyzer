import type { Suggestion, SuggestionKind } from "./analyze";

export interface ReportOptions {
  /** force ANSI colours on/off. Default: on for TTYs unless NO_COLOR is set */
  color?: boolean;
  /** hide the code hints */
  hints?: boolean;
}

const STYLE: Record<SuggestionKind, { label: string; color: number }> = {
  identical: { label: "IDENTICAL", color: 31 },
  "use-existing": { label: "USE EXISTING", color: 31 },
  "extract-nested": { label: "EXTRACT", color: 35 },
  subset: { label: "SUBSET", color: 36 },
  overlap: { label: "OVERLAP", color: 33 },
  optionality: { label: "OPTIONALITY", color: 34 },
  similar: { label: "SIMILAR", color: 90 },
};

const bar = (score: number, width = 10) => {
  const n = Math.round(score * width);
  return "█".repeat(n) + "░".repeat(width - n);
};

export function formatSuggestions(
  suggestions: Suggestion[],
  opts: ReportOptions = {},
): string {
  const color = opts.color ?? (!!process.stdout.isTTY && !process.env.NO_COLOR);
  const showHints = opts.hints ?? true;
  const c = (code: number | string, s: string) =>
    color ? `\x1b[${code}m${s}\x1b[0m` : s;
  const bold = (s: string) => c(1, s);
  const dim = (s: string) => c(2, s);

  if (!suggestions.length)
    return c(32, "✔ No similar schemas found — nothing to deduplicate.");

  const lines: string[] = [];
  const schemaCount = new Set(suggestions.flatMap((s) => s.schemas)).size;
  lines.push(
    bold("Schema reuse report") +
      dim(
        `  ${suggestions.length} suggestion(s) touching ${schemaCount} schema(s)`,
      ),
  );
  lines.push("");

  suggestions.forEach((s, i) => {
    const st = STYLE[s.kind];
    const pct = `${Math.round(s.score * 100)}%`.padStart(4);
    const names =
      s.kind === "extract-nested" || s.kind === "use-existing"
        ? s.schemas.join(", ")
        : s.schemas.join(" ↔ ");
    lines.push(
      `${dim(String(i + 1).padStart(2) + ".")} ${c(st.color, "●")} ${c(`1;${st.color}`, st.label.padEnd(12))} ${c(st.color, bar(s.score))} ${pct}  ${bold(names)}`,
    );
    lines.push(`    ${s.message}`);
    if (s.shared?.length)
      lines.push(
        `    ${dim("shared")}     ${c(32, s.shared.join(", "))} ${dim(`(${s.shared.length})`)}`,
      );
    for (const [name, keys] of Object.entries(s.onlyIn ?? {}))
      lines.push(`    ${dim("only in")} ${name}: ${keys.join(", ")}`);
    if (s.conflicts?.length)
      lines.push(`    ${c(33, "⚠ differ")}    ${s.conflicts.join(", ")}`);
    if (s.paths?.length)
      lines.push(`    ${dim("at")}         ${s.paths.join(", ")}`);
    if (showHints && s.hint) {
      lines.push(`    ${dim("┌─ suggestion")}`);
      for (const l of s.hint.split("\n"))
        lines.push(`    ${dim("│")} ${l.startsWith("//") ? dim(l) : l}`);
      lines.push(`    ${dim("└─")}`);
    }
    lines.push("");
  });

  const counts = new Map<SuggestionKind, number>();
  for (const s of suggestions)
    counts.set(s.kind, (counts.get(s.kind) ?? 0) + 1);
  lines.push(
    dim(
      "Summary: " +
        [...counts]
          .map(([k, n]) => `${n} ${STYLE[k].label.toLowerCase()}`)
          .join(" · "),
    ),
  );
  return lines.join("\n");
}

export function logSuggestions(
  suggestions: Suggestion[],
  opts: ReportOptions = {},
): void {
  console.log(formatSuggestions(suggestions, opts));
}
