"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createUIController } = require("../src/ui");

const ROOT = path.resolve(__dirname, "..");

test("index.html meets accessibility, semantic HTML, and CSP security standards", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");

  assert.match(html, /<h1\b[^>]*>Swarm<span>Relief<\/span><\/h1>/);
  assert.match(html, /class="skip-link"/);
  assert.match(html, /<main\b/);
  assert.match(html, /<fieldset\b[^>]*>[\s\S]*<legend>/);
  assert.match(html, /role="progressbar"/);
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /aria-live="assertive"/);
  assert.match(html, /http-equiv="Content-Security-Policy"/);

  // Meta CSP must not include frame-ancestors (browsers ignore & warn)
  assert.doesNotMatch(html, /frame-ancestors/);
  // No inline JS handlers or inline styles
  assert.doesNotMatch(html, /\son(load|click|change|error)=/i);
  assert.doesNotMatch(html, /\sstyle="/i);
});

test("styles/main.css uses readable font sizes (>= 12px) and reduced-motion support", () => {
  const css = fs.readFileSync(path.join(ROOT, "styles", "main.css"), "utf8");
  const fontSizes = [...css.matchAll(/font(?:-size)?:\s*(?:[^;]*?\s)?(\d+(?:\.\d+)?)px/g)].map((m) =>
    Number(m[1])
  );
  assert.ok(fontSizes.length > 0);
  for (const sz of fontSizes) {
    assert.ok(sz >= 12, `Found font size below 12px: ${sz}px`);
  }
  assert.match(css, /:focus-visible/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
});

test("source files do not use innerHTML or eval", () => {
  const srcFiles = fs.readdirSync(path.join(ROOT, "src")).filter((f) => f.endsWith(".js"));
  for (const file of srcFiles) {
    const content = fs.readFileSync(path.join(ROOT, "src", file), "utf8");
    assert.doesNotMatch(content, /\.innerHTML\b/, `${file} must not use innerHTML`);
    assert.doesNotMatch(content, /\beval\s*\(/, `${file} must not use eval`);
  }
});

test("UI controller updates unit progress rows incrementally without recreating nodes", () => {
  const createdNodes = [];
  function makeMockNode(tag) {
    const node = {
      tagName: tag.toUpperCase(),
      children: [],
      attributes: {},
      style: {},
      className: "",
      textContent: "",
      dataset: {},
      setAttribute(k, v) {
        this.attributes[k] = String(v);
      },
      appendChild(child) {
        this.children.push(child);
        return child;
      },
      replaceChildren(...items) {
        this.children = items;
      },
      remove() {}
    };
    createdNodes.push(node);
    return node;
  }

  const unitsContainer = makeMockNode("div");
  const mockDoc = {
    createElement: makeMockNode,
    getElementById(id) {
      return id === "units" ? unitsContainer : null;
    }
  };

  const ui = createUIController(mockDoc);
  const unitList = [{ id: "AMB-01", progress: 10, status: "Responding" }];

  ui.updateUnitsIncremental(unitList);
  assert.equal(unitsContainer.children.length, 1);
  const firstRowRef = unitsContainer.children[0];

  unitList[0].progress = 55;
  ui.updateUnitsIncremental(unitList);
  assert.equal(unitsContainer.children[0], firstRowRef, "Row DOM node should be reused");
  assert.equal(firstRowRef.children[1].attributes["aria-valuenow"], "55");
  assert.equal(firstRowRef.children[2].textContent, "55%");
});
