import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";

const template = readFileSync(
  resolve(process.cwd(), "pi_camera_in_docker/templates/index.html"),
  "utf8",
);
const styles = readFileSync(
  resolve(process.cwd(), "pi_camera_in_docker/static/css/tabs-config.css"),
  "utf8",
);
const appSource = readFileSync(resolve(process.cwd(), "frontend/src/app.ts"), "utf8");

test("webcam help and changelog use the shared native dialog primitive", () => {
  const utilityDialog = template.match(/<dialog\s+id="utility-modal"[\s\S]*?<\/dialog>/)?.[0];
  assert.ok(utilityDialog);
  assert.match(utilityDialog, /class="[^"]*ui-dialog/);
  assert.match(template, /href="\{\{ url_for\('static', filename='css\/ui-primitives\.css'\) \}\}"/);
  assert.doesNotMatch(utilityDialog, /aria-modal=|\shidden(?:\s|>)/);
  assert.match(styles, /\.utility-modal::backdrop\s*\{/);
});

test("utility modal sanitizes content at the final rendering boundary", () => {
  const transpiledApp = ts.transpileModule(appSource, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const start = transpiledApp.indexOf("function renderUtilityModalContent");
  const end = transpiledApp.indexOf("\n}", start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const renderer = transpiledApp.slice(start, end + 2);

  const unsanitized = '<img src=x onerror="alert(1)">';
  const sanitizedInputs: string[] = [];
  const parsedInputs: string[] = [];
  let appendedFragment: { childNodes: unknown[] } | undefined;
  const childNode = { cloneNode: () => ({ textContent: "safe" }) };
  const context = {
    state: {
      elements: {
        utilityModalTitle: { textContent: "" },
        utilityModalContent: { textContent: "", appendChild: (node: unknown) => (appendedFragment = node as { childNodes: unknown[] }) },
      },
    },
    sanitizeUtilityHtml: (html: string) => {
      sanitizedInputs.push(html);
      return "<p>safe</p>";
    },
    DOMParser: class {
      parseFromString(html: string) {
        parsedInputs.push(html);
        return { body: { childNodes: [childNode] } };
      }
    },
    document: {
      createDocumentFragment: () => {
        const childNodes: unknown[] = [];
        return { childNodes, appendChild: (node: unknown) => childNodes.push(node) };
      },
      createTextNode: (text: string) => ({ text }),
    },
  };

  vm.runInNewContext(`${renderer};`, context);
  (context as unknown as {
    renderUtilityModalContent(payload: { title: string; htmlContent: string }): void;
  }).renderUtilityModalContent({ title: "Help", htmlContent: unsanitized });

  assert.deepEqual(sanitizedInputs, [unsanitized]);
  assert.deepEqual(parsedInputs, ["<p>safe</p>"]);
  assert.equal(appendedFragment?.childNodes.length, 1);
});
