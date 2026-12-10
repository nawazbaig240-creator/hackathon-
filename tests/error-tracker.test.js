"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createErrorTracker } = require("../src/error-tracker");

test("error tracker records entries, maintains counts, and enforces maxEntries", () => {
  const tracker = createErrorTracker({ maxEntries: 3 });

  tracker.info("system", "Booted");
  tracker.warn("location", "Outside zone");
  tracker.error("routing", new Error("Timeout"), "route A->B");
  tracker.error("mapbox", "Style failed");

  const all = tracker.list("all");
  assert.equal(all.length, 3);
  assert.equal(all[0].message, "Style failed");

  const c = tracker.counts();
  assert.deepEqual(c, { total: 3, error: 2, warn: 1, info: 0 });
  assert.equal(tracker.list("warn").length, 1);
});

test("error tracker notifies subscribers, isolates throwing listeners, and exports JSON", () => {
  const tracker = createErrorTracker();
  let calls = 0;

  tracker.subscribe(() => {
    throw new Error("Broken UI listener");
  });
  const unsub = tracker.subscribe((entries) => {
    calls = entries.length;
  });

  tracker.error("network", "Offline");
  assert.equal(calls, 1);

  const parsed = JSON.parse(tracker.toJSON());
  assert.equal(parsed.counts.error, 1);
  assert.equal(parsed.entries[0].source, "network");

  unsub();
  tracker.clear();
  assert.equal(tracker.counts().total, 0);
  assert.equal(calls, 1);
});

test("attachGlobalHandlers captures error and unhandledrejection events", () => {
  const tracker = createErrorTracker();
  const handlers = {};
  const fakeWindow = {
    addEventListener(name, fn) {
      handlers[name] = fn;
    }
  };

  assert.equal(tracker.attachGlobalHandlers(fakeWindow), true);
  assert.equal(tracker.attachGlobalHandlers(fakeWindow), false);

  handlers.error({ error: new Error("Boom"), filename: "main.js", lineno: 12 });
  handlers.unhandledrejection({ reason: new Error("Rejected fetch") });

  const entries = tracker.list();
  assert.equal(entries.length, 2);
  assert.equal(entries[0].source, "promise");
  assert.equal(entries[1].source, "runtime");
});
