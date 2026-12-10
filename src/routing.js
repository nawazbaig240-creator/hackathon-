(function (root, factory) {
  const deps =
    typeof module === "object" && module.exports
      ? {
          geo: require("./geo"),
          config: require("./config")
        }
      : {
          geo: root.SwarmRelief,
          config: root.SwarmRelief
        };
  const api = factory(deps.geo, deps.config);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.SwarmRelief = Object.assign(root.SwarmRelief || {}, api);
})(typeof globalThis !== "undefined" ? globalThis : this, function (geo, config) {
  "use strict";

  function coordKey(pt) {
    return `${Number(pt[0]).toFixed(5)},${Number(pt[1]).toFixed(5)}`;
  }

  function createRouter(options) {
    const opts = options || {};
    const fetchImpl = opts.fetchImpl || (typeof fetch === "function" ? fetch.bind(globalThis) : null);
    const getToken = opts.getToken || (() => config.getMapboxToken());
    const tracker = opts.tracker || null;
    const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : 8000;
    const maxCacheSize = Number.isInteger(opts.maxCacheSize) ? opts.maxCacheSize : 150;
    const routeCache = new Map();
    const snapCache = new Map();

    function cacheSet(map, key, value) {
      if (map.has(key)) {
        map.delete(key);
      } else if (map.size >= maxCacheSize) {
        const oldestKey = map.keys().next().value;
        map.delete(oldestKey);
      }
      map.set(key, value);
    }

    async function fetchWithTimeout(url, externalSignal) {
      if (!fetchImpl) {
        throw new Error("Fetch API is unavailable in this environment.");
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error("Request timed out")), timeoutMs);

      function onExternalAbort() {
        controller.abort(externalSignal.reason || new Error("Aborted"));
      }

      if (externalSignal) {
        if (externalSignal.aborted) {
          clearTimeout(timer);
          throw externalSignal.reason || new Error("Aborted");
        }
        externalSignal.addEventListener("abort", onExternalAbort, { once: true });
      }

      try {
        return await fetchImpl(url, { signal: controller.signal });
      } finally {
        clearTimeout(timer);
        if (externalSignal) {
          externalSignal.removeEventListener("abort", onExternalAbort);
        }
      }
    }

    async function getRoute(start, end, reqOptions) {
      if (!geo.isValidCoordinate(start) || !geo.isValidCoordinate(end)) {
        const err = new Error("Invalid start or destination coordinates.");
        tracker?.error("routing", err);
        throw err;
      }

      const requestOpts = reqOptions || {};
      const key = `${coordKey(start)}->${coordKey(end)}`;

      if (!requestOpts.bypassCache && routeCache.has(key)) {
        const cached = routeCache.get(key);
        return {
          ...cached,
          coordinates: cached.coordinates.map((pt) => [pt[0], pt[1]]),
          fromCache: true
        };
      }

      const token = getToken();
      if (!config.isValidMapboxPublicToken(token)) {
        const err = new Error("Missing or invalid Mapbox public access token.");
        tracker?.error("routing", err);
        if (requestOpts.allowFallback) {
          tracker?.warn("routing", "Using local arterial fallback route (invalid token).");
          const fb = geo.synthesizeFallbackRoute(start, end, requestOpts.speedKmh);
          return { ...fb, profileUsed: "fallback" };
        }
        throw err;
      }

      const coords = `${start[0]},${start[1]};${end[0]},${end[1]}`;
      const profiles = requestOpts.profile ? [requestOpts.profile] : ["driving-traffic", "driving"];
      let lastError = null;

      for (let p = 0; p < profiles.length; p++) {
        const profile = profiles[p];
        const url =
          `https://api.mapbox.com/directions/v5/mapbox/${profile}/` +
          coords +
          "?geometries=geojson&overview=full&steps=true&alternatives=false&continue_straight=true&access_token=" +
          encodeURIComponent(token);

        try {
          const response = await fetchWithTimeout(url, requestOpts.signal);
          const data = await response.json().catch(() => ({}));
          const route = data?.routes?.[0];
          const geometry = route?.geometry?.coordinates;

          if (!response.ok || !Array.isArray(geometry) || geometry.length < 2) {
            const reason = data?.message || `Mapbox Directions (${profile}) HTTP ${response.status || "error"}`;
            throw new Error(reason);
          }

          const result = {
            coordinates: geometry,
            duration: Number.isFinite(route.duration) ? route.duration : 60,
            distance: Number.isFinite(route.distance) ? route.distance : geo.prepareRoute(geometry).total,
            start: data.waypoints?.[0]?.location || geometry[0],
            end: data.waypoints?.[1]?.location || geometry[geometry.length - 1],
            isFallback: false,
            profileUsed: profile,
            fromCache: false
          };

          cacheSet(routeCache, key, result);
          return result;
        } catch (err) {
          if (requestOpts.signal?.aborted) {
            throw err;
          }
          lastError = err;
          if (p < profiles.length - 1) {
            tracker?.warn(
              "routing",
              `${profile} unavailable; retrying with ${profiles[p + 1]}.`,
              err.message
            );
          }
        }
      }

      tracker?.error("routing", lastError, `route ${coordKey(start)} -> ${coordKey(end)}`);
      if (requestOpts.allowFallback) {
        tracker?.warn(
          "routing",
          "Live road routing failed; switched to local arterial fallback.",
          lastError?.message
        );
        const fb = geo.synthesizeFallbackRoute(start, end, requestOpts.speedKmh);
        return { ...fb, profileUsed: "fallback" };
      }
      throw lastError || new Error("Routing failed.");
    }

    async function matchGpsTrace(coordinates, reqOptions) {
      if (!Array.isArray(coordinates) || coordinates.length < 2) {
        throw new Error("GPS trace requires at least 2 coordinates.");
      }
      const token = getToken();
      if (!config.isValidMapboxPublicToken(token)) {
        throw new Error("Missing or invalid Mapbox public access token.");
      }
      const requestOpts = reqOptions || {};
      const coords = coordinates.slice(-25).map((pt) => `${pt[0]},${pt[1]}`).join(";");
      const url =
        "https://api.mapbox.com/matching/v5/mapbox/driving/" +
        coords +
        "?geometries=geojson&overview=full&steps=true&access_token=" +
        encodeURIComponent(token);

      const response = await fetchWithTimeout(url, requestOpts.signal);
      const data = await response.json().catch(() => ({}));
      const match = data?.matchings?.[0];
      const geometry = match?.geometry?.coordinates;
      if (!response.ok || !Array.isArray(geometry) || geometry.length < 2) {
        throw new Error(data?.message || `Mapbox Map Matching HTTP ${response.status || "error"}`);
      }
      return {
        coordinates: geometry,
        duration: Number.isFinite(match.duration) ? match.duration : 0,
        distance: Number.isFinite(match.distance) ? match.distance : geo.prepareRoute(geometry).total,
        matchedPoint: geometry[geometry.length - 1]
      };
    }

    async function estimateTravelTimes(candidates, destination, reqOptions) {
      const results = new Map();
      if (!Array.isArray(candidates) || candidates.length === 0 || !geo.isValidCoordinate(destination)) {
        return { estimates: results, source: "none" };
      }

      const token = getToken();
      const requestOpts = reqOptions || {};

      function fillEstimatedFallback(reason) {
        for (let i = 0; i < candidates.length; i++) {
          const v = candidates[i];
          const dist = geo.distance([v.lng, v.lat], destination);
          const speedMps = ((config.VEHICLE_TYPES[v.type]?.speedKmh || 45) * 1000) / 3600;
          results.set(v.id, {
            durationSeconds: Math.max(15, Math.round(dist / speedMps)),
            distanceMeters: Math.round(dist),
            source: "estimated",
            reason: reason || "Offline/estimated road speed"
          });
        }
        return { estimates: results, source: "estimated" };
      }

      if (!config.isValidMapboxPublicToken(token) || !fetchImpl) {
        return fillEstimatedFallback("Missing token or fetch");
      }

      // Mapbox Matrix API supports up to 25 coordinates per request (sources + 1 destination).
      const batch = candidates.slice(0, 24);
      const coords = batch
        .map((v) => `${v.lng},${v.lat}`)
        .concat([`${destination[0]},${destination[1]}`])
        .join(";");
      const destIdx = batch.length;
      const sourceIndices = batch.map((_, idx) => idx).join(";");
      const profiles = ["driving-traffic", "driving"];

      for (let p = 0; p < profiles.length; p++) {
        const profile = profiles[p];
        const url =
          `https://api.mapbox.com/directions-matrix/v1/mapbox/${profile}/` +
          coords +
          `?sources=${sourceIndices}&destinations=${destIdx}&annotations=duration,distance&access_token=` +
          encodeURIComponent(token);
        try {
          const response = await fetchWithTimeout(url, requestOpts.signal);
          const data = await response.json().catch(() => ({}));
          if (!response.ok || !Array.isArray(data?.durations)) {
            throw new Error(data?.message || `Matrix HTTP ${response.status || "error"}`);
          }
          const sourceLabel = profile === "driving-traffic" ? "mapbox-matrix-traffic" : "mapbox-matrix-driving";
          for (let i = 0; i < batch.length; i++) {
            const v = batch[i];
            const dur = data.durations?.[i]?.[0];
            const dist = data.distances?.[i]?.[0];
            if (Number.isFinite(dur) && Number.isFinite(dist)) {
              results.set(v.id, {
                durationSeconds: Math.max(1, Math.round(dur)),
                distanceMeters: Math.round(dist),
                source: sourceLabel
              });
            } else {
              const fallbackDist = geo.distance([v.lng, v.lat], destination);
              const speedMps = ((config.VEHICLE_TYPES[v.type]?.speedKmh || 45) * 1000) / 3600;
              results.set(v.id, {
                durationSeconds: Math.max(15, Math.round(fallbackDist / speedMps)),
                distanceMeters: Math.round(fallbackDist),
                source: "estimated"
              });
            }
          }
          return { estimates: results, source: sourceLabel };
        } catch (err) {
          if (requestOpts.signal?.aborted) throw err;
          tracker?.warn("matrix", `Matrix ${profile} failed: ${err.message}`);
        }
      }

      return fillEstimatedFallback("Matrix API unavailable");
    }

    async function snapToRoad(point, reqOptions) {
      if (!geo.isValidCoordinate(point)) {
        throw new Error("Invalid point selected.");
      }

      const requestOpts = reqOptions || {};
      const key = coordKey(point);
      if (snapCache.has(key)) {
        const cached = snapCache.get(key);
        return { point: [cached[0], cached[1]], isFallback: false, fromCache: true };
      }

      const nearby = [geo.clamp(point[0] + 0.00045, -180, 180), point[1]];
      try {
        const shortRoute = await getRoute(point, nearby, {
          signal: requestOpts.signal,
          allowFallback: false
        });
        const snapped = shortRoute.start || point;
        cacheSet(snapCache, key, snapped);
        return { point: [snapped[0], snapped[1]], isFallback: false, fromCache: false };
      } catch (err) {
        if (requestOpts.signal?.aborted) {
          throw err;
        }
        if (requestOpts.allowFallback) {
          tracker?.warn("snap", "Road snapping fell back to exact coordinate.", err.message);
          return { point: [point[0], point[1]], isFallback: true, fromCache: false };
        }
        throw err;
      }
    }

    /**
     * Fetches road routes for all vehicles in a single primary pass, only re-querying
     * vehicles whose snapped endpoint diverges by more than 15m from the canonical incident snap.
     */
    async function fetchSwarmRoutes(vehicles, incidentPoint, reqOptions) {
      if (!Array.isArray(vehicles) || vehicles.length === 0) {
        return { destination: incidentPoint, routes: [] };
      }

      const requestOpts = reqOptions || {};
      const firstPass = await Promise.all(
        vehicles.map((vehicle) => {
          const spec = config.VEHICLE_TYPES[vehicle.type];
          return getRoute([vehicle.lng, vehicle.lat], incidentPoint, {
            signal: requestOpts.signal,
            allowFallback: requestOpts.allowFallback,
            speedKmh: spec?.speedKmh
          });
        })
      );

      const canonicalEnd = firstPass[0].end || incidentPoint;
      const finalRoutes = await Promise.all(
        firstPass.map((route, idx) => {
          if (route.isFallback) return Promise.resolve(route);
          const endDrift = geo.distance(route.end, canonicalEnd);
          if (endDrift <= 15) {
            return Promise.resolve(route);
          }
          const vehicle = vehicles[idx];
          const spec = config.VEHICLE_TYPES[vehicle.type];
          return getRoute([vehicle.lng, vehicle.lat], canonicalEnd, {
            signal: requestOpts.signal,
            allowFallback: requestOpts.allowFallback,
            speedKmh: spec?.speedKmh
          });
        })
      );

      return {
        destination: canonicalEnd,
        routes: finalRoutes
      };
    }

    function clearCache() {
      routeCache.clear();
      snapCache.clear();
    }

    function cacheStats() {
      return { routes: routeCache.size, snaps: snapCache.size };
    }

    return {
      getRoute,
      snapToRoad,
      fetchSwarmRoutes,
      matchGpsTrace,
      estimateTravelTimes,
      clearCache,
      cacheStats
    };
  }

  return { createRouter };
});
