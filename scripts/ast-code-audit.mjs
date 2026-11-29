#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { parse } from "acorn";
import * as eslintScope from "eslint-scope";

const root = process.cwd();
const htmlPath = path.join(root, "docs/index.html");
const html = await fs.readFile(htmlPath, "utf8");
const blocks = [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script\s*>/gi)];
const ids = [...html.matchAll(/\bid=["']([^"']+)["']/g)].map(match => match[1]);
const literalIds = ids.filter(id => !id.includes("$"));
const duplicateIds = [...new Set(literalIds.filter((id, index) => literalIds.indexOf(id) !== index))];
const htmlInlineHandlers = [...html.matchAll(/\bon[a-z]+\s*=\s*["']([^"']+)["']/gi)].map(match => match[1]);
const selectorCalls = new Set(["getElementById", "querySelector", "querySelectorAll", "getElementsByClassName", "getElementsByName"]);
const domReferences = new Set();
const scriptFindings = [];
const parseErrors = [];
const unused = [];
const bytes = value => Buffer.byteLength(value, "utf8");
const quote = String.fromCharCode(96);
const ignoredExternalNames = new Set(["saveWaveStarDialog", "closeWaveStarDialog", "toggle"]);
const dynamicallyCreatedIds = new Set(["toast", "spotupdbanner", "updatebanner"]);

for (let index = 0; index < blocks.length; index++) {
  const source = blocks[index][1];
  if (!source.trim()) continue;
  let ast;
  try {
    ast = parse(source, { ecmaVersion: "latest", sourceType: "script", locations: true, ranges: true, allowHashBang: true });
  } catch (error) {
    parseErrors.push({ block: index + 1, message: error.message, line: error.loc?.line ?? null });
    continue;
  }

  let scopeManager;
  try {
    scopeManager = eslintScope.analyze(ast, {
      ecmaVersion: 2022,
      sourceType: "script",
      optimistic: true,
      ignoreEval: true,
      impliedStrict: false
    });
  } catch (error) {
    parseErrors.push({ block: index + 1, message: "Scope analysis: " + error.message, line: null });
    continue;
  }

  let declarations = 0;
  let references = 0;
  for (const scope of scopeManager.scopes) {
    for (const variable of scope.variables) {
      if (!variable.defs.length) continue;
      declarations++;
      const reads = variable.references.filter(reference => reference.isRead());
      references += reads.length;
      if (reads.length === 0 && !ignoredExternalNames.has(variable.name) && !["Parameter", "CatchClause"].includes(variable.defs[0].type)) {
        const def = variable.defs[0];
        const node = def.name ?? def.node?.id ?? def.node;
        const name = variable.name;
        const line = node?.loc?.start?.line ?? null;
        const kind = def.type;
        unused.push({ name, line, kind, scope: scope.type, block: index + 1 });
      }
    }
  }

  const visit = node => {
    if (!node || typeof node !== "object") return;
    if (node.type === "CallExpression" && node.callee?.type === "MemberExpression" && !node.callee.computed && selectorCalls.has(node.callee.property?.name)) {
      const arg = node.arguments?.[0];
      if (arg?.type === "Literal" && typeof arg.value === "string") {
        const value = arg.value;
        if (node.callee.property.name === "getElementById") domReferences.add(value);
        else if (node.callee.property.name === "querySelector" || node.callee.property.name === "querySelectorAll") {
          for (const match of value.matchAll(/#([A-Za-z_][\w-]*)/g)) domReferences.add(match[1]);
        }
      }
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "loc" || key === "start" || key === "end") continue;
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === "object" && typeof value.type === "string") visit(value);
    }
  };
  visit(ast);
  scriptFindings.push({ block: index + 1, bytes: bytes(source), declarations, reads: references });
}

const htmlIdSet = new Set(literalIds);
const missingDomIds = [...domReferences].filter(id => !htmlIdSet.has(id) && !dynamicallyCreatedIds.has(id));
const inlineHandlerNames = new Set();
for (const handler of htmlInlineHandlers) {
  for (const match of handler.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) inlineHandlerNames.add(match[1]);
}
const report = [
  "# AST Reference Audit",
  "",
  "Generated: " + new Date().toISOString(),
  "",
  "## Scope",
  "",
  "Parsed inline JavaScript blocks in docs/index.html with Acorn and performed lexical scope analysis with eslint-scope. This is a static candidate report, not proof that code is safe to remove.",
  "",
  "## Parse and scope results",
  "",
  "| Script block | JavaScript bytes | Declarations | Read references |",
  "| ---: | ---: | ---: | ---: |",
  ...scriptFindings.map(item => "| " + item.block + " | " + item.bytes.toLocaleString("en-US") + " | " + item.declarations + " | " + item.reads + " |"),
  "",
  "Parse or scope errors: " + parseErrors.length,
  ...parseErrors.map(item => "- Block " + item.block + (item.line ? ", line " + item.line : "") + ": " + item.message),
  "",
  "## Variables and functions with no lexical read references",
  "",
  unused.length ? unused.map(item => "- " + quote + item.name + quote + " (" + item.kind + ", " + item.scope + " scope, block " + item.block + (item.line ? ", line " + item.line : "") + ")").join("\n") : "None detected.",
  "",
  "These are review candidates only. Runtime string lookups, reflection, browser globals, generated markup, and external integrations may not be visible to lexical analysis.",
  "",
  "## DOM reference checks",
  "",
  "Literal IDs in HTML: " + literalIds.length,
  "Literal ID references found in selector calls: " + domReferences.size,
  "Missing literal ID targets: " + (missingDomIds.length ? missingDomIds.map(id => quote + id + quote).join(", ") : "None detected."),
  "Inline HTML event handler attributes: " + htmlInlineHandlers.length,
  "Identifiers called by inline handlers: " + (inlineHandlerNames.size ? [...inlineHandlerNames].join(", ") : "None detected."),
  "Duplicate literal IDs: " + (duplicateIds.length ? duplicateIds.join(", ") : "None detected."),
  "Dynamically created IDs recognized: " + [...dynamicallyCreatedIds].join(", "),
  "",
  "## Limits",
  "",
  "This pass does not prove CSS selector reachability, dynamic selector construction, fetch endpoint usage, storage key reachability, service worker behavior, or runtime event paths. No source files are modified."
].join("\n");
await fs.mkdir(path.join(root, "artifacts"), { recursive: true });
await fs.writeFile(path.join(root, "artifacts/ast-code-audit.md"), report + "\n");
console.log(report);
