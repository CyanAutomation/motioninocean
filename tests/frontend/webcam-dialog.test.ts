import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const template = readFileSync(
  resolve(process.cwd(), "pi_camera_in_docker/templates/index.html"),
  "utf8",
);
const styles = readFileSync(
  resolve(process.cwd(), "pi_camera_in_docker/static/css/tabs-config.css"),
  "utf8",
);

test("webcam help and changelog use the shared native dialog primitive", () => {
  const utilityDialog = template.match(/<dialog\s+id="utility-modal"[\s\S]*?<\/dialog>/)?.[0];
  assert.ok(utilityDialog);
  assert.match(utilityDialog, /class="[^"]*ui-dialog/);
  assert.match(template, /href="\{\{ url_for\('static', filename='css\/ui-primitives\.css'\) \}\}"/);
  assert.doesNotMatch(utilityDialog, /aria-modal=|\shidden(?:\s|>)/);
  assert.match(styles, /\.utility-modal::backdrop\s*\{/);
});
