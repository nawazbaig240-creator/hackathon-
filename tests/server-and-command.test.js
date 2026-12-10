"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createCommandServer } = require("../scripts/server");

const ROOT = path.resolve(__dirname, "..");

async function withServer(fn) {
  const server = createCommandServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("command center HTML includes 4-panel layout, 6 inspector tabs, and layer controls", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.match(html, /class="command-bar"/);
  assert.match(html, /id="incidentQueuePanel"/);
  assert.match(html, /class="map-stage"/);
  assert.match(html, /id="inspectorPanel"/);
  assert.match(html, /id="layersPopover"/);

  const tabMatches = html.match(/role="tab"/g) || [];
  assert.equal(tabMatches.length, 6, "Expected 6 inspector tabs");
});

test("backend API health, AI analyze, AI query, GPS auth, and RBAC notify work securely", async () => {
  const prevGpsToken = process.env.GPS_INGEST_TOKEN;
  process.env.GPS_INGEST_TOKEN = "test-secret-gps-token";

  try {
    await withServer(async (baseUrl) => {
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      const health = await healthRes.json();
      assert.equal(health.status, "ok");
      assert.equal(health.gpsAuthConfigured, true);

      const analyzeRes = await fetch(`${baseUrl}/api/ai/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          emergencyType: "Building fire",
          severity: "Critical",
          peopleCount: 12,
          location: "HITEC City"
        })
      });
      assert.equal(analyzeRes.status, 200);
      const analyzed = await analyzeRes.json();
      assert.equal(analyzed.analysis.emergencyType, "Building fire");
      assert.ok(analyzed.analysis.recommendedServices.includes("Fire Engine"));

      const queryRes = await fetch(`${baseUrl}/api/ai/query`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: "Status?", activeCount: 2, criticalCount: 1, availableVehicles: 24 })
      });
      assert.equal(queryRes.status, 200);
      const queried = await queryRes.json();
      assert.match(queried.answer, /2 active incidents/);

      // GPS auth rejection
      const unauthGps = await fetch(`${baseUrl}/api/gps/update`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vehicleId: "AMB-01", lng: 78.4867, lat: 17.385 })
      });
      assert.equal(unauthGps.status, 401);

      // GPS out-of-bounds rejection
      const oobGps = await fetch(`${baseUrl}/api/gps/update`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-gps-token": "test-secret-gps-token" },
        body: JSON.stringify({ vehicleId: "AMB-01", lng: 10.0, lat: 10.0 })
      });
      assert.equal(oobGps.status, 400);

      // Valid GPS update
      const okGps = await fetch(`${baseUrl}/api/gps/update`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-gps-token": "test-secret-gps-token" },
        body: JSON.stringify({ vehicleId: "AMB-01", lng: 78.4867, lat: 17.385, heading: 90, speedKmh: 48 })
      });
      assert.equal(okGps.status, 200);

      // Notify RBAC check
      const forbiddenNotify = await fetch(`${baseUrl}/api/notify`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-operator-role": "viewer" },
        body: JSON.stringify({ title: "Test", message: "Hello" })
      });
      assert.equal(forbiddenNotify.status, 403);

      const okNotify = await fetch(`${baseUrl}/api/notify`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-operator-role": "dispatcher" },
        body: JSON.stringify({ title: "Dispatch", message: "AMB-01 en route" })
      });
      assert.equal(okNotify.status, 200);
    });
  } finally {
    if (prevGpsToken === undefined) delete process.env.GPS_INGEST_TOKEN;
    else process.env.GPS_INGEST_TOKEN = prevGpsToken;
  }
});
