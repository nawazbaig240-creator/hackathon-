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

test("getRoute falls back from driving-traffic to driving and matchGpsTrace snaps GPS traces", async () => {
  const tracker = createErrorTracker();
  const calledUrls = [];

  const router = createRouter({
    tracker,
    getToken: () => config.getMapboxToken(),
    fetchImpl: async (url) => {
      calledUrls.push(url);
      if (url.includes("/directions/v5/mapbox/driving-traffic/")) {
        return mockResponse(false, 422, { message: "Traffic profile unavailable" });
      }
      if (url.includes("/directions/v5/mapbox/driving/")) {
        return mockResponse(true, 200, {
          routes: [
            {
              duration: 95,
              distance: 1100,
              geometry: {
                type: "LineString",
                coordinates: [
                  [78.45, 17.42],
                  [78.46, 17.42],
                  [78.46, 17.43]
                ]
              }
            }
          ],
          waypoints: [{ location: [78.45, 17.42] }, { location: [78.46, 17.43] }]
        });
      }
      if (url.includes("/matching/v5/mapbox/driving/")) {
        return mockResponse(true, 200, {
          matchings: [
            {
              duration: 40,
              distance: 500,
              geometry: {
                type: "LineString",
                coordinates: [
                  [78.4501, 17.4201],
                  [78.455, 17.4201]
                ]
              }
            }
          ]
        });
      }
      return mockResponse(false, 404, {});
    }
  });

  const route = await router.getRoute([78.45, 17.42], [78.46, 17.43], { allowFallback: false });
  assert.equal(route.profileUsed, "driving");
  assert.equal(route.isFallback, false);
  assert.ok(calledUrls.some((u) => u.includes("geometries=geojson&overview=full&steps=true")));

  const matched = await router.matchGpsTrace([
    [78.45, 17.42],
    [78.455, 17.42]
  ]);
  assert.deepEqual(matched.matchedPoint, [78.455, 17.4201]);
});

test("estimateTravelTimes uses Mapbox Matrix API and falls back cleanly when offline", async () => {
  const tracker = createErrorTracker();
  const candidates = [
    { id: "AMB-01", type: "Ambulance", lng: 78.45, lat: 17.42 },
    { id: "AMB-02", type: "Ambulance", lng: 78.49, lat: 17.43 }
  ];

  const matrixRouter = createRouter({
    tracker,
    getToken: () => config.getMapboxToken(),
    fetchImpl: async (url) => {
      assert.match(url, /\/directions-matrix\/v1\/mapbox\/driving-traffic\//);
      return mockResponse(true, 200, {
        durations: [[180], [95]],
        distances: [[2100], [1200]]
      });
    }
  });

  const res = await matrixRouter.estimateTravelTimes(candidates, [78.48, 17.41]);
  assert.equal(res.source, "mapbox-matrix-traffic");
  assert.equal(res.estimates.get("AMB-02").durationSeconds, 95);
  assert.equal(res.estimates.get("AMB-01").distanceMeters, 2100);

  const offlineRouter = createRouter({
    tracker,
    getToken: () => "invalid",
    fetchImpl: async () => {
      throw new Error("Offline");
    }
  });
  const fallbackRes = await offlineRouter.estimateTravelTimes(candidates, [78.48, 17.41]);
  assert.equal(fallbackRes.source, "estimated");
  assert.ok(fallbackRes.estimates.get("AMB-01").durationSeconds >= 15);
});
