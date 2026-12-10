"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const geo = require("../src/geo");
const config = require("../src/config");

test("clamp handles boundaries and non-finite inputs", () => {
  assert.equal(geo.clamp(5, 0, 10), 5);
  assert.equal(geo.clamp(-3, 0, 10), 0);
  assert.equal(geo.clamp(42, 0, 10), 10);
  assert.equal(geo.clamp(Number.NaN, 1, 10), 1);
});

test("isValidCoordinate validates lng/lat ranges and rejects malformed inputs", () => {
  assert.equal(geo.isValidCoordinate([78.4867, 17.385]), true);
  assert.equal(geo.isValidCoordinate([-180, -90]), true);
  assert.equal(geo.isValidCoordinate([181, 17]), false);
  assert.equal(geo.isValidCoordinate([78, 91]), false);
  assert.equal(geo.isValidCoordinate([Number.NaN, 17]), false);
  assert.equal(geo.isValidCoordinate(null), false);
  assert.equal(geo.isValidCoordinate([78]), false);
});

test("isWithinBounds identifies Hyderabad coordinates accurately", () => {
  assert.equal(geo.isWithinBounds([78.4867, 17.385], config.HYDERABAD_BOUNDS), true);
  assert.equal(geo.isWithinBounds([72.8777, 19.076], config.HYDERABAD_BOUNDS), false);
});

test("distance computes accurate Haversine meters and throws on invalid input", () => {
  assert.equal(geo.distance([78.4867, 17.385], [78.4867, 17.385]), 0);
  const d = geo.distance([78.4507, 17.424], [78.4983, 17.4239]);
  assert.ok(d > 4900 && d < 5200, `Expected ~5.05km, got ${d}`);
  assert.throws(() => geo.distance([999, 17], [78.4, 17.4]));
});

test("routeBearing returns cardinal directions correctly", () => {
  const north = geo.routeBearing([78.48, 17.38], [78.48, 17.48]);
  const east = geo.routeBearing([78.48, 17.38], [78.58, 17.38]);
  const south = geo.routeBearing([78.48, 17.48], [78.48, 17.38]);
  const west = geo.routeBearing([78.58, 17.38], [78.48, 17.38]);

  assert.ok(north < 1 || north > 359);
  assert.ok(Math.abs(east - 90) < 1);
  assert.ok(Math.abs(south - 180) < 1);
  assert.ok(Math.abs(west - 270) < 1);
});

test("prepareRoute and sampleRoute interpolate start, midpoint, and end", () => {
  const coords = [
    [78.4, 17.4],
    [78.41, 17.4],
    [78.42, 17.4]
  ];
  const prepared = geo.prepareRoute(coords);
  assert.ok(prepared.total > 2000);

  const start = geo.sampleRoute(prepared, 0);
  const mid = geo.sampleRoute(prepared, 0.5);
  const end = geo.sampleRoute(prepared, 1);

  assert.deepEqual(start.point, [78.4, 17.4]);
  assert.ok(Math.abs(mid.point[0] - 78.41) < 1e-4);
  assert.ok(Math.abs(end.point[0] - 78.42) < 1e-6);

  assert.throws(() => geo.prepareRoute([[78.4, 17.4]]));
  assert.throws(() => geo.sampleRoute(null, 0.5));
});

test("synthesizeFallbackRoute generates valid multi-point corridor", () => {
  const fb = geo.synthesizeFallbackRoute([78.45, 17.42], [78.49, 17.38], 50);
  assert.equal(fb.isFallback, true);
  assert.ok(fb.coordinates.length >= 4);
  assert.ok(fb.distance > 0);
  assert.ok(fb.duration >= 30);
});

test("Hyderabad map constraints lock viewport and cover all fleet bases and zones", () => {
  assert.equal(config.HYDERABAD_MAP_CONSTRAINTS.renderWorldCopies, false);
  assert.ok(config.HYDERABAD_MAP_CONSTRAINTS.minZoom >= 10);
  assert.deepEqual(config.HYDERABAD_MAP_CONSTRAINTS.maxBounds, [
    [config.HYDERABAD_BOUNDS.minLng, config.HYDERABAD_BOUNDS.minLat],
    [config.HYDERABAD_BOUNDS.maxLng, config.HYDERABAD_BOUNDS.maxLat]
  ]);

  for (const [, , , lng, lat] of config.FLEET_SEED) {
    assert.equal(
      geo.isWithinBounds([lng, lat], config.HYDERABAD_BOUNDS),
      true,
      `Fleet coordinate [${lng}, ${lat}] must be inside HYDERABAD_BOUNDS`
    );
  }

  for (const zone of config.HYDERABAD_ZONES) {
    assert.equal(
      geo.isWithinBounds([zone.lng, zone.lat], config.HYDERABAD_BOUNDS),
      true,
      `Zone ${zone.id} must be inside HYDERABAD_BOUNDS`
    );
  }
});
