#!/usr/bin/env bun
// Verifies that every src/prompts/*.mdx file has a matching typed
// `declare module "*/prompts/<Name>.mdx"` entry in src/mdx.d.ts, that no
// untyped `declare module "*.mdx"` wildcard exists, and that the set of
// `props.<name>` references in each MDX file matches the interface in
// src/mdx.d.ts.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = import.meta.dir || dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "..");
const promptsDir = join(repoRoot, "src/prompts");
const mdxDtsPath = join(repoRoot, "src/mdx.d.ts");

export function extractMdxProps(mdxContent: string): string[] {
  const props = new Set<string>();
  const re = /\bprops\.([a-zA-Z_$][a-zA-Z0-9_$]*)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(mdxContent)) !== null) {
    props.add(match[1]);
  }
  return [...props].sort();
}

export function extractDeclaredModules(dtsContent: string): {
  hasUntypedWildcard: boolean;
  modules: Map<string, string[]>;
} {
  const hasUntypedWildcard = /declare\s+module\s+["']\*\.mdx["']/.test(dtsContent);
  const modules = new Map<string, string[]>();

  const modRe = /declare\s+module\s+["']\*\/prompts\/([^"']+\.mdx)["']\s*\{([\s\S]*?)\n\}/g;
  let modMatch: RegExpExecArray | null;
  while ((modMatch = modRe.exec(dtsContent)) !== null) {
    const fileName = modMatch[1];
    const body = modMatch[2];
    const ifaceHeader = body.match(/interface\s+\w+\s*\{/);
    const declaredProps = new Set<string>();
    if (ifaceHeader && ifaceHeader.index != null) {
      const start = ifaceHeader.index + ifaceHeader[0].length;
      let depth = 1;
      let pos = start;
      let lineStart = true;
      let currentLine = "";

      const flushLine = (line: string) => {
        const m = line.match(/^\s*([a-zA-Z_$][a-zA-Z0-9_$]*)\??\s*:/);
        if (m) declaredProps.add(m[1]);
      };

      while (pos < body.length && depth > 0) {
        const ch = body[pos];
        if (ch === "{") {
          if (depth === 1 && currentLine) {
            flushLine(currentLine);
            currentLine = "";
          }
          depth += 1;
        } else if (ch === "}") {
          depth -= 1;
          if (depth === 0) break;
        } else if (depth === 1) {
          if (ch === "\n") {
            flushLine(currentLine);
            currentLine = "";
            lineStart = true;
          } else {
            currentLine += ch;
            if (lineStart && !/\s/.test(ch)) lineStart = false;
          }
        }
        pos += 1;
      }
      if (currentLine) flushLine(currentLine);
    }
    modules.set(fileName, [...declaredProps].sort());
  }

  return { hasUntypedWildcard, modules };
}

export function verifyMdxTypes(root = repoRoot): string[] {
  const errors: string[] = [];
  const dtsContent = readFileSync(join(root, "src/mdx.d.ts"), "utf8");
  const { hasUntypedWildcard, modules } = extractDeclaredModules(dtsContent);

  if (hasUntypedWildcard) {
    errors.push('src/mdx.d.ts must not contain an untyped `declare module "*.mdx"` wildcard.');
  }

  const mdxFiles = readdirSync(join(root, "src/prompts"))
    .filter((f) => f.endsWith(".mdx"))
    .sort();

  for (const file of mdxFiles) {
    const mdxContent = readFileSync(join(root, "src/prompts", file), "utf8");
    const usedProps = extractMdxProps(mdxContent);
    const declaredProps = modules.get(file);

    if (!declaredProps) {
      errors.push(`Missing module declaration in src/mdx.d.ts for src/prompts/${file}`);
      continue;
    }

    const declaredSet = new Set(declaredProps);
    const usedSet = new Set(usedProps);

    for (const prop of usedProps) {
      if (!declaredSet.has(prop)) {
        errors.push(`src/prompts/${file} reads props.${prop}, but it is missing from src/mdx.d.ts`);
      }
    }
    for (const prop of declaredProps) {
      if (!usedSet.has(prop)) {
        errors.push(`src/mdx.d.ts declares prop '${prop}' for ${file}, but ${file} does not reference props.${prop}`);
      }
    }
  }

  for (const declaredFile of modules.keys()) {
    if (!mdxFiles.includes(declaredFile)) {
      errors.push(`src/mdx.d.ts declares module for missing file src/prompts/${declaredFile}`);
    }
  }

  return errors;
}

if (import.meta.main) {
  const errors = verifyMdxTypes();
  if (errors.length > 0) {
    console.error("MDX type check failed:");
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  console.log(`Verified MDX prop declarations in ${mdxDtsPath} against ${promptsDir}.`);
}
