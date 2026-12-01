#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const html = await fs.readFile(path.join(root, "docs/index.html"), "utf8");
const css = await fs.readFile(path.join(root, "docs/styles.css"), "utf8");
const inlineScripts = [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script\s*>/gi)].map(match => match[1]);
const scriptText = inlineScripts.join("\n");
const declarations = new Map();

for (const match of scriptText.matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g)) {
  declarations.set(match[1], (declarations.get(match[1]) ?? 0) + 1);
}
for (const match of scriptText.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/g)) {
  declarations.set(match[1], (declarations.get(match[1]) ?? 0) + 1);
}
const identifiers = new Map();
for (const name of declarations.keys()) {
  const escaped = name.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
  identifiers.set(name, [...scriptText.matchAll(new RegExp("\\b" + escaped + "\\b", "g"))].length);
}
const singleUse = [...identifiers].filter(([, count]) => count === 1).map(([name]) => name);
const ids = [...html.matchAll(/\bid=["']([^"']+)["']/g)].map(match => match[1]);
const duplicateIds = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
const classNames = new Set([...css.matchAll(/\.([A-Za-z_][\w-]*)/g)].map(match => match[1]));
const htmlClassText = [...html.matchAll(/\bclass=["']([^"']+)["']/g)].map(match => match[1]).join(" ");
const maybeUnusedClasses = [...classNames].filter(name => {
  const escaped = name.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
  return !new RegExp("(^|\\s)" + escaped + "($|\\s)").test(htmlClassText);
});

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
const assetFiles = docsFiles.filter(file => /\.(?:png|jpe?g|gif|webp|svg|ico|woff2?|ttf|otf)$/i.test(file));
const referenceCorpus = html + "\n" + css + "\n" + scriptText;
const unreferencedAssets = assetFiles.filter(file => {
  const relativePath = path.relative(path.join(root, "docs"), file).split(path.sep).join("/");
  return !referenceCorpus.includes(relativePath) && !referenceCorpus.includes(path.basename(file));
});
const bytes = value => Buffer.byteLength(value, "utf8");
const kb = value => (value / 1024).toFixed(1);
const relative = file => path.relative(root, file).split(path.sep).join("/");
const quote = String.fromCharCode(96);
const lines = [
  "# Deep Code Audit",
  "",
  "Generated: " + new Date().toISOString(),
  "",
  "## Scope",
  "",
  "Read only static inventory of docs/index.html, docs/styles.css and assets under docs. No production files are modified.",
  "Heuristic scan only. Dynamic calls, generated markup, reflection, string based selectors and cross file behavior can create false positives.",
  "",
  "## Size and structure",
  "",
  "| Metric | Result |",
  "| --- | ---: |",
  "| HTML bytes | " + bytes(html).toLocaleString("en-US") + " (" + kb(bytes(html)) + " KiB) |",
  "| Inline script blocks | " + inlineScripts.length + " |",
  "| Inline JavaScript bytes | " + bytes(scriptText).toLocaleString("en-US") + " (" + kb(bytes(scriptText)) + " KiB) |",
  "| Stylesheet bytes | " + bytes(css).toLocaleString("en-US") + " (" + kb(bytes(css)) + " KiB) |",
  "| Function and arrow variable declarations detected | " + declarations.size + " |",
  "| CSS class selectors detected | " + classNames.size + " |",
  "| Local image and font assets | " + assetFiles.length + " |",
  "",
  "## Structural findings",
  "",
  duplicateIds.length ? "Duplicate HTML IDs: " + duplicateIds.join(", ") : "No duplicate literal HTML IDs detected.",
  "",
  "## Review candidates",
  "",
  "### JavaScript declarations with one textual occurrence",
  "",
  singleUse.length ? singleUse.map(name => "- " + quote + name + quote).join("\n") : "None detected.",
  "",
  "Candidates only. Check event registration, global exposure, generated markup and indirect references before removal.",
  "",
  "### CSS selectors absent from literal HTML class attributes",
  "",
  maybeUnusedClasses.length ? maybeUnusedClasses.map(name => "- " + quote + name + quote).join("\n") : "None detected.",
  "",
  "Runtime generated classes are not represented in literal HTML and require manual review.",
  "",
  "### Local image and font assets without literal references",
  "",
  unreferencedAssets.length ? unreferencedAssets.map(file => "- " + quote + relative(file) + quote).join("\n") : "None detected.",
  "",
  "Computed URLs, CSS conventions and external consumers can create false positives.",
  "",
  "## Next audit stages",
  "",
  "1. Parse inline JavaScript with a full AST parser and build a scope aware reference graph.",
  "2. Map DOM IDs, data attributes, event listeners and generated markup to consumers.",
  "3. Analyze CSS selectors against static and runtime DOM states.",
  "4. Trace assets, fetch endpoints, storage keys, service worker behavior and dependencies.",
  "5. Add browser coverage and performance measurements before proposing architectural changes.",
  "",
  "## Policy",
  "",
  "No automatic deletion, rewriting, minification or production code changes are performed."
];
const report = lines.join("\n");
await fs.mkdir(path.join(root, "artifacts"), { recursive: true });
await fs.writeFile(path.join(root, "artifacts/deep-code-audit.md"), report + "\n");
console.log(report);
