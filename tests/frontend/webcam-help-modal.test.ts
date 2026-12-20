import test from "node:test";
import assert from "node:assert/strict";
import {
  showWebcamHelpModal,
  type HelpModalPayload,
  type WebcamHelpModalDependencies,
} from "../../frontend/src/webcam-help-modal.ts";

function createDependencies(overrides: Partial<WebcamHelpModalDependencies> = {}) {
  const calls: HelpModalPayload[] = [];
  const opened: HelpModalPayload[] = [];
  const updated: HelpModalPayload[] = [];
  let nextSession = 1;
  const dependencies: WebcamHelpModalDependencies = {
    fetchReadme: async () => ({ content: "# Help" }),
    openModal: (payload) => {
      calls.push(payload);
      opened.push(payload);
      return nextSession++;
    },
    updateModal: (payload) => {
      calls.push(payload);
      updated.push(payload);
    },
    renderMarkdown: (content) => `<article>${content}</article>`,
    sanitizeHtml: (html) => html,
    escapeHtml: (value) => String(value),
    warn: () => {},
    ...overrides,
  };
  return {
    calls,
    opened,
    updated,
    dependencies,
  };
}

test("showWebcamHelpModal renders sanitized README content", async () => {
  let sanitizedInput = "";
  const { dependencies, calls, opened, updated } = createDependencies({
    fetchReadme: async () => ({ content: "# Help\nDetails" }),
    renderMarkdown: () => '<article><a onclick="evil()">safe</a></article>',
    sanitizeHtml: (html) => {
      sanitizedInput = html;
      return "<article><a>safe</a></article>";
    },
  });

  await showWebcamHelpModal(dependencies);

  assert.equal(calls.length, 2);
  assert.equal(opened.length, 1);
  assert.equal(updated.length, 1);
  assert.match(calls[0].htmlContent, /Loading help documentation/);
  assert.equal(sanitizedInput, '<article><a onclick="evil()">safe</a></article>');
  assert.equal(calls[1].htmlContent, "<article><a>safe</a></article>");
});

test("showWebcamHelpModal links to documentation when content is unavailable", async () => {
  const { dependencies, calls } = createDependencies({
    fetchReadme: async () => ({
      status: "degraded",
      content: "",
      message: "README unavailable in container image",
      documentation_url: "https://example.com/docs",
    }),
  });

  await showWebcamHelpModal(dependencies);

  assert.match(calls[1].htmlContent, /README unavailable in container image/);
  assert.match(calls[1].htmlContent, /href="https:\/\/example.com\/docs"/);
  assert.match(calls[1].htmlContent, />Open documentation</);
});

test("showWebcamHelpModal escapes content when rendering or sanitizing fails", async () => {
  const warnings: Array<[string, unknown]> = [];
  const { dependencies, calls } = createDependencies({
    fetchReadme: async () => ({ content: "<script>alert(1)</script>" }),
    renderMarkdown: () => {
      throw new Error("renderer failed");
    },
    escapeHtml: (value) => String(value).replace(/</g, "&lt;").replace(/>/g, "&gt;"),
    warn: (message: string, error: unknown) => {
      warnings.push([message, error]);
    },
  });

  await showWebcamHelpModal(dependencies);

  assert.equal(warnings.length, 1);
  assert.match(calls[1].htmlContent, /^<pre>/);
  assert.match(calls[1].htmlContent, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test("showWebcamHelpModal falls back when sanitization fails", async () => {
  const { dependencies, calls } = createDependencies({
    fetchReadme: async () => ({ content: "# Header" }),
    sanitizeHtml: () => {
      throw new Error("sanitizer failed");
    },
  });

  await showWebcamHelpModal(dependencies);

  assert.equal(calls[1].htmlContent, "<pre># Header</pre>");
});

test("showWebcamHelpModal reports fetch failures", async () => {
  const { dependencies, calls, opened, updated } = createDependencies({
    fetchReadme: async () => {
      throw new Error("network down");
    },
  });

  await showWebcamHelpModal(dependencies);

  assert.equal(calls.length, 2);
  assert.equal(opened.length, 1);
  assert.equal(updated.length, 1);
  assert.equal(calls[1].htmlContent, "<p>network down</p>");
});

test("showWebcamHelpModal stops when the utility modal cannot open", async () => {
  let fetchCalls = 0;
  let updateCalls = 0;
  const { dependencies } = createDependencies({
    openModal: () => null,
    fetchReadme: async () => {
      fetchCalls += 1;
      throw new Error("network down");
    },
    updateModal: () => {
      updateCalls += 1;
    },
  });

  await showWebcamHelpModal(dependencies);

  assert.equal(fetchCalls, 0);
  assert.equal(updateCalls, 0);
});
