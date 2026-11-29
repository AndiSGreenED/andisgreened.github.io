#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const htmlPath = path.join(root, "docs/index.html");
const cssPath = path.join(root, "docs/styles.css");
const html = await fs.readFile(htmlPath, "utf8");
const css = await fs.readFile(cssPath, "utf8");

const inlineScripts = [...html.matchAll(/<script\\b(?![^>]*\\bsrc=)[^>]*>([\\s\\S]*?)<\\/script\\s*>/gi)].map(m => m[1]);
const scriptText = inlineScripts.join("\\n");
const declarations = new Map();
for (const match of scriptText.matchAll(/\\bfunction\\s+([A-Za-z_$][\\w$]*)\\s*\\(/g)) {
  const name = match[1];
  declarations.set(name, (declarations.get(name) ?? 0) + 1);
}
for (const match of scriptText.matchAll(/\\b(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*(?:async\\s*)?(?:function\\b|\\([^)]*\\)\\s*=>|[A-Za-z_$][\\w$]*\\s*=>)/g)) {
  const name = match[1];
  declarations.set(name, (declarations.get(name) ?? 0) + 1);
}
const identifiers = new Map();
for (const name of declarations.keys()) {
  const escaped = name.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&");
  const count = [...scriptText.matchAll(new RegExp(`\\\\b${escaped}\\\\b`, "g"))].length;
  identifiers.set(name, count);
}
const singleUse = [...identifiers].filter(([, count]) => count === 1).map(([name]) => name);

const ids = [...html.matchAll(/\\bid=["']([^"']+)["']/g)].map(m => m[1]);
const duplicateIds = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
const classNames = new Set([...css.matchAll(/\\.([A-Za-z_][\\w-]*)/g)].map(m => m[1]));
const htmlClassText = [...html.matchAll(/\\bclass=["']([^"']+)["']/g)].map(m => m[1]).join(" ");
const htmlIdText = ids.join(" ");
const maybeUnusedClasses = [...classNames].filter(name => !new RegExp(`(^|\\\\s)${name.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&")}($|\\\\s)`).test(htmlClassText));

async function walk(dir) {
  const out = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await walk(full));
    else out.push(full);
  }
  return out;
}
const docsFiles = await walk(path.join(root, "docs"));
const assetFiles = docsFiles.filter(file => /\\.(?:png|jpe?g|gif|webp|svg|ico|woff2?|ttf|otf)$/i.test(file));
const referenceCorpus = html + "\\n" + css + "\\n" + scriptText;
const unreferencedAssets = assetFiles.filter(file => {
  const rel = path.relative(path.join(root, "docs"), file).split(path.sep).join("/");
  const base = path.basename(file);
  return !referenceCorpus.includes(rel) && !referenceCorpus.includes(base);
});
const bytes = value => Buffer.byteLength(value, "utf8");
const kb = value => (value / 1024).toFixed(1);
const rel = file => path.relative(root, file).split(path.sep).join("/");

const lines = [
  "# Deep Code Audit",
  "",
  `Generated: ${new Date().toISOString()}`,
  "",
  "## Scope",
  "",
  "Read only static inventory of docs/index.html, docs/styles.css and assets under docs. No production files are modified.",
  "This is a heuristic scan, not proof of dead code. Dynamic calls, HTML generated at runtime, reflection, string based selectors and cross file behavior can create false positives.",
  "",
  "## Size and structure",
  "",
  "| Metric | Result |",
  "| --- | ---: |",
  `| HTML bytes | ${bytes(html).toLocaleString("en-US")} (${kb(bytes(html))} KiB) |`,
  `| Inline script blocks | ${inlineScripts.length} |`,
  `| Inline JavaScript bytes | ${bytes(scriptText).toLocaleString("en-US")} (${kb(bytes(scriptText))} KiB) |`,
  `| Stylesheet bytes | ${bytes(css).toLocaleString("en-US")} (${kb(bytes(css))} KiB) |`,
  `| Function and arrow variable declarations detected | ${declarations.size} |`,
  `| CSS class selectors detected | ${classNames.size} |`,
  `| Local image and font assets | ${assetFiles.length} |`,
  "",
  "## High confidence structural findings",
  "",
  duplicateIds.length ? `Duplicate HTML IDs: ${duplicateIds.join(", ")}` : "No duplicate literal HTML IDs detected.",
  "",
  "## Review candidates",
  "",
  "### JavaScript declarations with no additional textual reference",
  "",
  singleUse.length ? singleUse.map(name => `- \`${name}\``).join("\\n") : "None detected.",
  "",
  "These are candidates only. Before removal, check event handler registration, global exposure, generated markup, string based invocation and indirect references.",
  "",
  "### CSS class selectors not present in literal HTML class attributes",
  "",
  maybeUnusedClasses.length ? maybeUnusedClasses.map(name => `- \`${name}\``).join("\\n") : "None detected.",
  "",
  "Runtime generated classes and classes added by JavaScript are not represented in literal HTML and must be checked before removal.",
  "",
  "### Local image and font assets with no literal filename/path reference",
  "",
  unreferencedAssets.length ? unreferencedAssets.map(file => `- \`${rel(file)}\``).join("\\n") : "None detected.",
  "",
  "Assets may be loaded by computed URLs, CSS conventions or external consumers. Verify before deletion.",
  "",
  "## Next audit stages",
  "",
  "1. Parse inline JavaScript with a full AST parser and build a scope aware reference graph.",
  "2. Map DOM IDs, data attributes, event listeners and generated markup to their consumers.",
  "3. Analyze CSS selectors against static and runtime DOM states.",
  "4. Trace local assets, fetch endpoints, storage keys, service worker behavior and external dependencies.",
  "5. Add browser coverage and performance measurements before proposing architectural changes.",
  "",
  "## Policy",
  "",
  "No automatic deletion, rewriting, minification or production code changes are performed by this audit."
];
const report = lines.join("\\n");
await fs.mkdir(path.join(root, "artifacts"), { recursive: true });
const out = path.join(root, "artifacts/deep-code-audit.md");
await fs.writeFile(out, report + "\\n");
console.log(report);
