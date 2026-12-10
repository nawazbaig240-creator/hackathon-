(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.SwarmRelief = Object.assign(root.SwarmRelief || {}, api);
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const EARTH_RADIUS_M = 6371000;

  function clamp(value, min, max) {
    if (!Number.isFinite(value)) return min;
    return Math.max(min, Math.min(max, value));
  }

  function easeRouteProgress(ratio) {
    const t = clamp(ratio, 0, 1);
    // Smooth acceleration and deceleration (cubic ease-in-out blended with linear)
    const smooth = t * t * (3 - 2 * t);
    return clamp(0.65 * smooth + 0.35 * t, 0, 1);
  }

  function radians(degrees) {
    return (degrees * Math.PI) / 180;
  }

  function isValidCoordinate(point) {
    return (
      Array.isArray(point) &&
      point.length >= 2 &&
      Number.isFinite(point[0]) &&
      Number.isFinite(point[1]) &&
      point[0] >= -180 &&
      point[0] <= 180 &&
      point[1] >= -90 &&
      point[1] <= 90
    );
  }

  function isWithinBounds(point, bounds) {
    if (!isValidCoordinate(point) || !bounds) return false;
    return (
      point[0] >= bounds.minLng &&
      point[0] <= bounds.maxLng &&
      point[1] >= bounds.minLat &&
      point[1] <= bounds.maxLat
    );
  }

  function distance(a, b) {
    if (!isValidCoordinate(a) || !isValidCoordinate(b)) {
      throw new Error("Invalid coordinates supplied to distance()");
    }
    if (a[0] === b[0] && a[1] === b[1]) return 0;

    const deltaLat = radians(b[1] - a[1]);
    const deltaLng = radians(b[0] - a[0]);
    const latA = radians(a[1]);
    const latB = radians(b[1]);

    const h =
      Math.sin(deltaLat / 2) ** 2 +
      Math.cos(latA) * Math.cos(latB) * Math.sin(deltaLng / 2) ** 2;

    return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }

  function routeBearing(a, b) {
    if (!isValidCoordinate(a) || !isValidCoordinate(b)) {
      throw new Error("Invalid coordinates supplied to routeBearing()");
    }
    if (a[0] === b[0] && a[1] === b[1]) return 0;

    const latA = radians(a[1]);
    const latB = radians(b[1]);
    const lngDelta = radians(b[0] - a[0]);

    const angle = Math.atan2(
      Math.sin(lngDelta) * Math.cos(latB),
      Math.cos(latA) * Math.sin(latB) -
        Math.sin(latA) * Math.cos(latB) * Math.cos(lngDelta)
    );

    return ((angle * 180) / Math.PI + 360) % 360;
  }

  function prepareRoute(coordinates) {
    if (!Array.isArray(coordinates) || coordinates.length < 2) {
      throw new Error("Route must contain at least two coordinates.");
    }
    for (let i = 0; i < coordinates.length; i++) {
      if (!isValidCoordinate(coordinates[i])) {
        throw new Error(`Invalid coordinate at route index ${i}.`);
      }
    }

    const cumulative = [0];
    let total = 0;

    for (let i = 1; i < coordinates.length; i++) {
      total += distance(coordinates[i - 1], coordinates[i]);
      cumulative.push(total);
    }

    return { coordinates, cumulative, total };
  }

  function sampleRoute(prepared, ratio) {
    if (!prepared || !Array.isArray(prepared.coordinates) || prepared.coordinates.length < 2) {
      throw new Error("Invalid prepared route");
    }

    const clampedRatio = clamp(ratio, 0, 1);
    if (prepared.total === 0) {
      const only = prepared.coordinates[0];
      return { point: [only[0], only[1]], bearing: 0 };
    }

    const target = prepared.total * clampedRatio;
    let low = 1;
    let high = prepared.cumulative.length - 1;

    while (low < high) {
      const middle = (low + high) >> 1;
      if (prepared.cumulative[middle] < target) low = middle + 1;
      else high = middle;
    }

    const endIndex = low;
    const startIndex = endIndex - 1;
    const start = prepared.coordinates[startIndex];
    const end = prepared.coordinates[endIndex];
    const segmentStart = prepared.cumulative[startIndex];
    const segmentLength = prepared.cumulative[endIndex] - segmentStart;
    const local = segmentLength > 0 ? (target - segmentStart) / segmentLength : 0;

    return {
      point: [
        start[0] + (end[0] - start[0]) * local,
        start[1] + (end[1] - start[1]) * local
      ],
      bearing: routeBearing(start, end)
    };
  }

  function sliceRemainingRoute(prepared, ratio) {
    if (!prepared || !Array.isArray(prepared.coordinates) || prepared.coordinates.length < 2) {
      return [];
    }
    const clampedRatio = clamp(ratio, 0, 1);
    if (clampedRatio <= 0) {
      return prepared.coordinates.map((pt) => [pt[0], pt[1]]);
    }
    if (clampedRatio >= 1 || prepared.total === 0) {
      const last = prepared.coordinates[prepared.coordinates.length - 1];
      return [[last[0], last[1]], [last[0], last[1]]];
    }

    const target = prepared.total * clampedRatio;
    let low = 1;
    let high = prepared.cumulative.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (prepared.cumulative[middle] < target) low = middle + 1;
      else high = middle;
    }

    const endIndex = low;
    const startIndex = endIndex - 1;
    const start = prepared.coordinates[startIndex];
    const end = prepared.coordinates[endIndex];
    const segmentStart = prepared.cumulative[startIndex];
    const segmentLength = prepared.cumulative[endIndex] - segmentStart;
    const local = segmentLength > 0 ? (target - segmentStart) / segmentLength : 0;

    const currentPoint = [
      start[0] + (end[0] - start[0]) * local,
      start[1] + (end[1] - start[1]) * local
    ];

    const remaining = [currentPoint];
    for (let i = endIndex; i < prepared.coordinates.length; i++) {
      remaining.push([prepared.coordinates[i][0], prepared.coordinates[i][1]]);
    }
    return remaining;
  }

  function distanceToRoute(point, coordinates) {
    if (!isValidCoordinate(point) || !Array.isArray(coordinates) || coordinates.length === 0) {
      return Infinity;
    }
    if (coordinates.length === 1) {
      return isValidCoordinate(coordinates[0]) ? distance(point, coordinates[0]) : Infinity;
    }
    let minMeters = Infinity;
    const cosLat = Math.cos(radians(point[1]));
    const metersPerDegLat = 111320;
    const metersPerDegLng = 111320 * Math.max(0.1, cosLat);

    for (let i = 1; i < coordinates.length; i++) {
      const a = coordinates[i - 1];
      const b = coordinates[i];
      if (!isValidCoordinate(a) || !isValidCoordinate(b)) continue;

      const ax = (a[0] - point[0]) * metersPerDegLng;
      const ay = (a[1] - point[1]) * metersPerDegLat;
      const bx = (b[0] - point[0]) * metersPerDegLng;
      const by = (b[1] - point[1]) * metersPerDegLat;

      const dx = bx - ax;
      const dy = by - ay;
      const lenSq = dx * dx + dy * dy;
      const proj = lenSq > 0 ? clamp(-(ax * dx + ay * dy) / lenSq, 0, 1) : 0;
      const cx = ax + proj * dx;
      const cy = ay + proj * dy;
      const d = Math.hypot(cx, cy);
      if (d < minMeters) minMeters = d;
    }
    return minMeters;
  }

  function computeBounds(points) {
    if (!Array.isArray(points) || points.length === 0) {
      return null;
    }
    let minLng = Infinity;
    let minLat = Infinity;
    let maxLng = -Infinity;
    let maxLat = -Infinity;

    for (let i = 0; i < points.length; i++) {
      const pt = points[i];
      if (!isValidCoordinate(pt)) continue;
      if (pt[0] < minLng) minLng = pt[0];
      if (pt[1] < minLat) minLat = pt[1];
      if (pt[0] > maxLng) maxLng = pt[0];
      if (pt[1] > maxLat) maxLat = pt[1];
    }

    if (!Number.isFinite(minLng)) return null;
    return [
      [minLng, minLat],
      [maxLng, maxLat]
    ];
  }

  function synthesizeFallbackRoute(start, end, speedKmh) {
    if (!isValidCoordinate(start) || !isValidCoordinate(end)) {
      throw new Error("Invalid coordinates for fallback route");
    }

    const midLng = start[0] + (end[0] - start[0]) * 0.52;
    const midLat = start[1] + (end[1] - start[1]) * 0.48;
    const elbowA = [midLng, start[1] + (end[1] - start[1]) * 0.2];
    const elbowB = [midLng, midLat];
    const elbowC = [start[0] + (end[0] - start[0]) * 0.82, midLat];

    const coordinates = [
      [start[0], start[1]],
      elbowA,
      elbowB,
      elbowC,
      [end[0], end[1]]
    ];

    const prepared = prepareRoute(coordinates);
    const metersPerSec = ((speedKmh || 45) * 1000) / 3600;
    const duration = Math.max(30, prepared.total / metersPerSec);

    return {
      coordinates,
      duration,
      distance: prepared.total,
      start: coordinates[0],
      end: coordinates[coordinates.length - 1],
      isFallback: true
    };
  }

  return {
    clamp,
    easeRouteProgress,
    radians,
    isValidCoordinate,
    isWithinBounds,
    distance,
    distanceToRoute,
    routeBearing,
    prepareRoute,
    sampleRoute,
    sliceRemainingRoute,
    computeBounds,
    synthesizeFallbackRoute
  };
});
