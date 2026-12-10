(function (root, factory) {
  const deps =
    typeof module === "object" && module.exports
      ? {
          config: require("./config"),
          geo: require("./geo")
        }
      : {
          config: root.SwarmRelief,
          geo: root.SwarmRelief
        };
  const api = factory(deps.config, deps.geo);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.SwarmRelief = Object.assign(root.SwarmRelief || {}, api);
})(typeof globalThis !== "undefined" ? globalThis : this, function (config, geo) {
  "use strict";

  function sanitizeCasualties(value) {
    const parsed = Math.round(Number(value));
    if (!Number.isFinite(parsed) || parsed < 1) return 1;
    return Math.min(500, parsed);
  }

  function sanitizeSeverity(value) {
    return Object.hasOwn(config.SEVERITY_MULTIPLIERS, value) ? value : "Moderate";
  }

  function sanitizeEmergencyType(value) {
    return Object.hasOwn(config.EMERGENCY_PROFILES, value) ? value : "Road accident";
  }

  function createFleet() {
    return config.FLEET_SEED.map(([id, type, base, lng, lat]) => ({
      id,
      type,
      base,
      lng,
      lat,
      home: [lng, lat],
      status: "Available",
      incidentId: null,
      bearing: 0,
      route: null,
      prepared: null,
      duration: 0,
      distanceMeters: 0,
      progress: 0,
      isFallback: false
    }));
  }

  function computeSwarmPlan(selectedTypes, peopleCount, severity, availableByType, autoSwarm) {
    const people = sanitizeCasualties(peopleCount);
    const sev = sanitizeSeverity(severity);
    const multiplier = config.SEVERITY_MULTIPLIERS[sev];
    const plan = {};

    for (let i = 0; i < selectedTypes.length; i++) {
      const type = selectedTypes[i];
      if (!Object.hasOwn(config.VEHICLE_TYPES, type)) continue;
      const available = Math.max(0, availableByType[type] || 0);
      if (available === 0) {
        plan[type] = 0;
        continue;
      }

      if (!autoSwarm) {
        plan[type] = 1;
        continue;
      }

      const spec = config.VEHICLE_TYPES[type];
      let desired = 1;

      if (type === "Ambulance" || type === "Rescue Unit") {
        desired = Math.ceil((people * multiplier) / (spec.capacity * 2));
      } else if (type === "Fire Engine") {
        desired = sev === "Critical" ? 3 : sev === "High" ? 2 : people >= 20 ? 2 : 1;
      } else if (type === "Police") {
        desired = sev === "Critical" || people >= 25 ? 2 : 1;
      } else if (type === "Supply Truck") {
        desired = Math.ceil(people / spec.capacity);
      }

      plan[type] = geo.clamp(desired, 1, available);
    }

    return plan;
  }

  function selectSwarmVehicles(vehicles, selectedTypes, incidentPoint, options) {
    if (!geo.isValidCoordinate(incidentPoint) || !Array.isArray(selectedTypes)) {
      return [];
    }

    const opts = options || {};
    const autoSwarm = opts.autoSwarm !== false;
    const people = sanitizeCasualties(opts.peopleCount || 8);
    const severity = sanitizeSeverity(opts.severity || "Moderate");

    const availableByType = {};
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      if (v.status === "Available") {
        availableByType[v.type] = (availableByType[v.type] || 0) + 1;
      }
    }

    const plan = computeSwarmPlan(selectedTypes, people, severity, availableByType, autoSwarm);
    const chosen = [];

    for (let i = 0; i < selectedTypes.length; i++) {
      const type = selectedTypes[i];
      const countNeeded = plan[type] || 0;
      if (countNeeded <= 0) continue;

      const candidates = vehicles
        .filter((v) => v.type === type && v.status === "Available")
        .sort(
          (a, b) =>
            geo.distance([a.lng, a.lat], incidentPoint) -
            geo.distance([b.lng, b.lat], incidentPoint)
        );

      for (let j = 0; j < Math.min(countNeeded, candidates.length); j++) {
        chosen.push(candidates[j]);
      }
    }

    return chosen;
  }

  function createSwarmEngine() {
    const vehicles = createFleet();
    const operations = new Map();
    let opSequence = 0;

    function getVehicles() {
      return vehicles;
    }

    function getOperations() {
      return Array.from(operations.values());
    }

    function getOperation(id) {
      return operations.get(id) || null;
    }

    function countAvailable(type) {
      let total = 0;
      for (let i = 0; i < vehicles.length; i++) {
        const v = vehicles[i];
        if (v.status === "Available" && (!type || v.type === type)) {
          total++;
        }
      }
      return total;
    }

    function availableSummary() {
      const counts = {};
      const types = Object.keys(config.VEHICLE_TYPES);
      for (let i = 0; i < types.length; i++) {
        counts[types[i]] = 0;
      }
      for (let i = 0; i < vehicles.length; i++) {
        const v = vehicles[i];
        if (v.status === "Available" && Object.hasOwn(counts, v.type)) {
          counts[v.type]++;
        }
      }
      return counts;
    }

    function assignRoutesToOperation(params) {
      const incidentPoint = params.incident;
      const selectedVehicles = params.vehicles;
      const routes = params.routes;
      const opId = `INC-${++opSequence}`;
      const peopleTotal = sanitizeCasualties(params.peopleCount);
      const severity = sanitizeSeverity(params.severity);
      const emergencyType = sanitizeEmergencyType(params.emergencyType);

      let maxDuration = 0;
      let totalDistance = 0;
      let usedFallback = false;
      const vehicleIds = [];

      for (let i = 0; i < selectedVehicles.length; i++) {
        const vehicle = selectedVehicles[i];
        const route = routes[i];
        const prepared = geo.prepareRoute(route.coordinates);
        const duration = Math.max(10, Number(route.duration) || 60);

        vehicle.route = route.coordinates;
        vehicle.prepared = prepared;
        vehicle.duration = duration;
        vehicle.distanceMeters = Number(route.distance) || prepared.total;
        vehicle.lng = route.start[0];
        vehicle.lat = route.start[1];
        vehicle.status = "Responding";
        vehicle.incidentId = opId;
        vehicle.progress = 0;
        vehicle.isFallback = Boolean(route.isFallback);
        vehicle.bearing = geo.routeBearing(route.coordinates[0], route.coordinates[1]);

        if (duration > maxDuration) maxDuration = duration;
        totalDistance += vehicle.distanceMeters;
        if (route.isFallback) usedFallback = true;
        vehicleIds.push(vehicle.id);
      }

      const op = {
        id: opId,
        emergencyType,
        severity,
        incident: [incidentPoint[0], incidentPoint[1]],
        peopleTotal,
        rescued: 0,
        vehicleIds,
        status: "En route",
        usedFallback,
        maxRouteDuration: maxDuration,
        totalDistanceMeters: totalDistance,
        elapsedSimSeconds: 0,
        progressPct: 15,
        createdAt: new Date().toISOString()
      };

      operations.set(opId, op);
      return op;
    }

    function stepMovement(opId, deltaSimSeconds) {
      const op = operations.get(opId);
      if (!op || op.status !== "En route") return null;

      op.elapsedSimSeconds += Math.max(0, deltaSimSeconds);
      let allArrived = true;
      let remainingMax = 0;
      let progressSum = 0;

      const opVehicles = vehicles.filter((v) => v.incidentId === opId);
      for (let i = 0; i < opVehicles.length; i++) {
        const vehicle = opVehicles[i];
        const ratio = geo.clamp(op.elapsedSimSeconds / Math.max(vehicle.duration, 10), 0, 1);
        const sample = geo.sampleRoute(vehicle.prepared, ratio);

        vehicle.lng = sample.point[0];
        vehicle.lat = sample.point[1];
        vehicle.bearing = sample.bearing;
        vehicle.progress = Math.round(ratio * 100);
        progressSum += ratio;

        if (ratio < 1) {
          allArrived = false;
          const rem = Math.max(0, vehicle.duration - op.elapsedSimSeconds);
          if (rem > remainingMax) remainingMax = rem;
        } else {
          const endpoint = vehicle.route[vehicle.route.length - 1];
          vehicle.lng = endpoint[0];
          vehicle.lat = endpoint[1];
          vehicle.status = "On scene";
          vehicle.progress = 100;
        }
      }

      const avgRatio = opVehicles.length > 0 ? progressSum / opVehicles.length : 1;
      op.progressPct = Math.round(15 + avgRatio * 35);
      op.etaSeconds = allArrived ? 0 : Math.ceil(remainingMax);

      if (allArrived) {
        op.status = "Rescue active";
        op.progressPct = 50;
      }

      return {
        operation: op,
        vehicles: opVehicles,
        allArrived
      };
    }

    function stepRescue(opId) {
      const op = operations.get(opId);
      if (!op || op.status !== "Rescue active") return null;

      const opVehicles = vehicles.filter((v) => v.incidentId === opId);
      const stepPeople = Math.max(1, Math.min(3, Math.ceil(opVehicles.length / 2)));
      op.rescued = Math.min(op.peopleTotal, op.rescued + stepPeople);

      for (let i = 0; i < opVehicles.length; i++) {
        opVehicles[i].status = "Rescuing";
      }

      op.progressPct = Math.round(50 + (op.rescued / op.peopleTotal) * 50);

      if (op.rescued >= op.peopleTotal) {
        op.status = "Completed";
        op.progressPct = 100;
        for (let i = 0; i < opVehicles.length; i++) {
          opVehicles[i].status = "Standby on scene";
        }
      }

      return {
        operation: op,
        completed: op.status === "Completed"
      };
    }

    function releaseOperationUnits(opId) {
      const op = operations.get(opId);
      if (!op) return 0;

      let released = 0;
      for (let i = 0; i < vehicles.length; i++) {
        const v = vehicles[i];
        if (v.incidentId === opId) {
          v.lng = v.home[0];
          v.lat = v.home[1];
          v.status = "Available";
          v.incidentId = null;
          v.route = null;
          v.prepared = null;
          v.duration = 0;
          v.distanceMeters = 0;
          v.progress = 0;
          v.bearing = 0;
          v.isFallback = false;
          released++;
        }
      }
      operations.delete(opId);
      return released;
    }

    function resetAll() {
      operations.clear();
      opSequence = 0;
      for (let i = 0; i < vehicles.length; i++) {
        const v = vehicles[i];
        v.lng = v.home[0];
        v.lat = v.home[1];
        v.status = "Available";
        v.incidentId = null;
        v.route = null;
        v.prepared = null;
        v.duration = 0;
        v.distanceMeters = 0;
        v.progress = 0;
        v.bearing = 0;
        v.isFallback = false;
      }
    }

    function totalRescued() {
      let sum = 0;
      operations.forEach((op) => {
        sum += op.rescued;
      });
      return sum;
    }

    return {
      getVehicles,
      getOperations,
      getOperation,
      countAvailable,
      availableSummary,
      assignRoutesToOperation,
      stepMovement,
      stepRescue,
      releaseOperationUnits,
      resetAll,
      totalRescued
    };
  }

  return {
    sanitizeCasualties,
    sanitizeSeverity,
    sanitizeEmergencyType,
    createFleet,
    computeSwarmPlan,
    selectSwarmVehicles,
    createSwarmEngine
  };
});
