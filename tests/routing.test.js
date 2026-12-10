"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRouter } = require("../src/routing");
const { createErrorTracker } = require("../src/error-tracker");
const config = require("../src/config");

function mockResponse(ok, status, body) {
  return {
    ok,
    status,
    async json() {
      return body;
    }
  };
}

test("fetchSwarmRoutes avoids duplicate API calls when endpoints align and caches routes", async () => {
  let fetchCalls = 0;
  const tracker = createErrorTracker();

  const router = createRouter({
    tracker,
    getToken: () => config.getMapboxToken(),
    fetchImpl: async (url) => {
      fetchCalls++;
      assert.ok(url.includes("api.mapbox.com/directions/v5/mapbox/driving-traffic/"));
      return mockResponse(true, 200, {
        routes: [
          {
            duration: 240,
            distance: 2100,
            geometry: {
              coordinates: [
                [78.4507, 17.424],
                [78.47, 17.40],
                [78.4867, 17.385]
              ]
            }
          }
        ],
        waypoints: [{ location: [78.4507, 17.424] }, { location: [78.4867, 17.385] }]
      });
    }
  });

  const vehicles = [
    { id: "AMB-01", type: "Ambulance", lng: 78.4507, lat: 17.424 },
    { id: "POL-01", type: "Police", lng: 78.4483, lat: 17.4126 }
  ];

  // Single-pass: 2 vehicles should produce exactly 2 calls (not 4!)
  const result = await router.fetchSwarmRoutes(vehicles, [78.4867, 17.385]);
  assert.equal(fetchCalls, 2);
  assert.equal(result.routes.length, 2);
  assert.deepEqual(result.destination, [78.4867, 17.385]);

  // Second call for same routes hits cache -> still 2 total fetch calls
  await router.fetchSwarmRoutes(vehicles, [78.4867, 17.385]);
  assert.equal(fetchCalls, 2);
  assert.equal(router.cacheStats().routes, 2);
});

test("getRoute tracks HTTP errors and uses fallback only when allowFallback is true", async () => {
  const tracker = createErrorTracker();
  const router = createRouter({
    tracker,
    getToken: () => config.getMapboxToken(),
    fetchImpl: async () => mockResponse(false, 429, { message: "Too Many Requests" })
  });

  await assert.rejects(
    () => router.getRoute([78.45, 17.42], [78.48, 17.38], { allowFallback: false }),
    /Too Many Requests/
  );
  assert.equal(tracker.counts().error, 1);

  const fallback = await router.getRoute([78.45, 17.42], [78.48, 17.38], {
    allowFallback: true,
    speedKmh: 50
  });
  assert.equal(fallback.isFallback, true);
  assert.ok(tracker.counts().warn >= 1);
});

test("getRoute handles invalid token and aborted signals cleanly", async () => {
  const tracker = createErrorTracker();
  const router = createRouter({
    tracker,
    getToken: () => "invalid-token",
    fetchImpl: async () => {
      throw new Error("Should not fetch with invalid token");
    }
  });

  await assert.rejects(() => router.getRoute([78.45, 17.42], [78.48, 17.38]), /Invalid/i);

  const controller = new AbortController();
  controller.abort(new Error("User clicked elsewhere"));
  const validRouter = createRouter({
    tracker,
    getToken: () => config.getMapboxToken(),
    fetchImpl: async () => mockResponse(true, 200, {})
  });
  await assert.rejects(
    () => validRouter.snapToRoad([78.45, 17.42], { signal: controller.signal }),
    /User clicked elsewhere/
  );
});
