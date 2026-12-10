"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const swarm = require("../src/swarm");

test("sanitization helpers enforce safe bounds and allowlists", () => {
  assert.equal(swarm.sanitizeCasualties(0), 1);
  assert.equal(swarm.sanitizeCasualties(-10), 1);
  assert.equal(swarm.sanitizeCasualties(9999), 500);
  assert.equal(swarm.sanitizeCasualties(12.6), 13);
  assert.equal(swarm.sanitizeCasualties("abc"), 1);

  assert.equal(swarm.sanitizeSeverity("Critical"), "Critical");
  assert.equal(swarm.sanitizeSeverity("__proto__"), "Moderate");
  assert.equal(swarm.sanitizeEmergencyType("Building fire"), "Building fire");
  assert.equal(swarm.sanitizeEmergencyType("Unknown"), "Road accident");
});

test("auto-swarm scales units by casualty count and severity without double-booking", () => {
  const fleet = swarm.createFleet();
  const incidentA = [78.4867, 17.385];

  const chosenHigh = swarm.selectSwarmVehicles(fleet, ["Ambulance", "Rescue Unit"], incidentA, {
    autoSwarm: true,
    peopleCount: 15,
    severity: "Critical"
  });

  const ambulances = chosenHigh.filter((v) => v.type === "Ambulance");
  const rescues = chosenHigh.filter((v) => v.type === "Rescue Unit");
  assert.ok(ambulances.length > 1, "Expected multiple ambulances for 15 Critical casualties");
  assert.ok(rescues.length > 1, "Expected multiple rescue units for 15 Critical casualties");

  // Manual mode selects at most 1 per type
  const chosenManual = swarm.selectSwarmVehicles(fleet, ["Ambulance", "Police"], incidentA, {
    autoSwarm: false,
    peopleCount: 50,
    severity: "Critical"
  });
  assert.equal(chosenManual.length, 2);
});

test("swarm engine supports concurrent incidents, proportional ETA arrival, rescue, and unit return", () => {
  const engine = swarm.createSwarmEngine();
  assert.equal(engine.countAvailable(), 30);

  const vFast = engine.getVehicles()[0]; // AMB-01
  const vSlow = engine.getVehicles()[10]; // FIRE-01

  const routeFast = {
    coordinates: [
      [vFast.lng, vFast.lat],
      [78.47, 17.40]
    ],
    duration: 30,
    distance: 1000,
    start: [vFast.lng, vFast.lat],
    end: [78.47, 17.40],
    isFallback: false
  };
  const routeSlow = {
    coordinates: [
      [vSlow.lng, vSlow.lat],
      [78.47, 17.40]
    ],
    duration: 90,
    distance: 3000,
    start: [vSlow.lng, vSlow.lat],
    end: [78.47, 17.40],
    isFallback: false
  };

  const op1 = engine.assignRoutesToOperation({
    incident: [78.47, 17.40],
    vehicles: [vFast, vSlow],
    routes: [routeFast, routeSlow],
    peopleCount: 4,
    severity: "High",
    emergencyType: "Building fire"
  });

  assert.equal(engine.countAvailable(), 28);
  assert.equal(op1.status, "En route");

  // Concurrent second incident must not pick vFast or vSlow
  const op2Vehicles = swarm.selectSwarmVehicles(
    engine.getVehicles(),
    ["Ambulance", "Fire Engine"],
    [78.48, 17.39],
    { autoSwarm: false }
  );
  assert.ok(!op2Vehicles.some((v) => v.id === vFast.id || v.id === vSlow.id));

  // After 35 simulated seconds, fast unit has arrived (100%) while slow unit is still en route!
  const midStep = engine.stepMovement(op1.id, 35);
  assert.equal(midStep.allArrived, false);
  assert.equal(vFast.status, "On scene");
  assert.equal(vFast.progress, 100);
  assert.equal(vSlow.status, "Responding");
  assert.ok(vSlow.progress < 100);

  // After another 60 simulated seconds, both arrive -> Rescue active
  const endStep = engine.stepMovement(op1.id, 60);
  assert.equal(endStep.allArrived, true);
  assert.equal(op1.status, "Rescue active");

  // Step rescue until complete
  let rescueRes = null;
  for (let i = 0; i < 10; i++) {
    rescueRes = engine.stepRescue(op1.id);
    if (rescueRes.completed) break;
  }
  assert.equal(op1.status, "Completed");
  assert.equal(op1.rescued, 4);
  assert.equal(engine.totalRescued(), 4);

  // Return units to base -> fleet available count restored to 30
  const released = engine.releaseOperationUnits(op1.id);
  assert.equal(released, 2);
  assert.equal(engine.countAvailable(), 30);
  assert.equal(vFast.status, "Available");
});

test("curved intersection movement, route slicing, recalculation, completion cleanup, and real GPS isolation", () => {
  const geo = require("../src/geo");
  const engine = swarm.createSwarmEngine();
  const amb = swarm.selectSwarmVehicles(engine.getVehicles(), ["Ambulance"], [78.48, 17.41], {
    autoSwarm: false
  })[0];

  // L-shaped road turn (East then North)
  const curvedCoords = [
    [78.45, 17.41],
    [78.46, 17.41],
    [78.46, 17.42]
  ];
  const op = engine.assignRoutesToOperation({
    incident: [78.46, 17.42],
    vehicles: [amb],
    routes: [
      {
        coordinates: curvedCoords,
        duration: 100,
        distance: 2100,
        start: curvedCoords[0],
        end: curvedCoords[2],
        isFallback: false,
        profileUsed: "driving-traffic"
      }
    ],
    peopleCount: 2,
    severity: "Low",
    emergencyType: "Medical emergency"
  });

  // At 25s (first leg, heading East ~90 deg)
  engine.stepMovement(op.id, 25);
  assert.ok(amb.bearing > 75 && amb.bearing < 105, `Expected East bearing, got ${amb.bearing}`);

  // Remaining route should start near current vehicle position and end at destination
  const remaining = geo.sliceRemainingRoute(amb.prepared, amb.progress / 100);
  assert.ok(remaining.length >= 2);
  assert.deepEqual(remaining[remaining.length - 1], [78.46, 17.42]);

  // At 75s (second leg after intersection, heading North ~0 deg)
  engine.stepMovement(op.id, 50);
  assert.ok(amb.bearing < 15 || amb.bearing > 345, `Expected North bearing, got ${amb.bearing}`);

  // Recalculate route when destination changes
  engine.recalculateOperationRoutes(op.id, [78.47, 17.43], [
    {
      coordinates: [
        [amb.lng, amb.lat],
        [78.47, 17.43]
      ],
      duration: 60,
      distance: 1400,
      start: [amb.lng, amb.lat],
      end: [78.47, 17.43],
      isFallback: false,
      profileUsed: "driving"
    }
  ]);
  assert.deepEqual(op.incident, [78.47, 17.43]);
  assert.equal(op.profileUsed, "driving");

  // Real GPS position must NOT be overwritten by simulated stepMovement
  engine.ingestGpsPosition(amb.id, 78.465, 17.425, { speedKmh: 64, bearing: 45 });
  engine.stepMovement(op.id, 10);
  assert.equal(amb.lng, 78.465);
  assert.equal(amb.lat, 17.425);
  assert.equal(amb.speedKmh, 64);

  // Switch back to sim, finish movement + rescue -> route cleared on completion
  engine.setVehicleTrackingMode(amb.id, "sim");
  engine.stepMovement(op.id, 120);
  assert.equal(op.status, "Rescue active");
  engine.stepRescue(op.id);
  engine.stepRescue(op.id);
  assert.equal(op.status, "Completed");
  assert.equal(amb.route, null, "Completed incident route should be cleared/archived");
});

test("intelligent dispatch ranks by road ETA, enforces eligibility, detects deviation, and records history", () => {
  const geo = require("../src/geo");
  const engine = swarm.createSwarmEngine();
  const vehicles = engine.getVehicles();

  // Mark closest ambulance unavailable (maintenance) and another with stale GPS
  const amb1 = vehicles.find((v) => v.id === "AMB-01");
  const amb2 = vehicles.find((v) => v.id === "AMB-02");
  const amb3 = vehicles.find((v) => v.id === "AMB-03");
  amb1.condition = "Maintenance";
  amb2.trackingMode = "gps";
  amb2.gpsFresh = false;

  const analysis = swarm.analyzeIncident({
    emergencyType: "Building collapse",
    severity: "Critical",
    peopleCount: 18,
    selectedTypes: ["Ambulance"],
    incidentPoint: [78.45, 17.42]
  });
  assert.equal(analysis.specialRequirements.needsExtrication, true);
  assert.equal(analysis.specialRequirements.highCasualty, true);

  // Give AMB-03 the fastest road ETA in the matrix
  const estimates = new Map([
    ["AMB-03", { durationSeconds: 45, distanceMeters: 1500, source: "mapbox-matrix-traffic" }]
  ]);

  const rec = swarm.recommendDispatch(vehicles, [78.45, 17.42], analysis, estimates, { autoSwarm: false });
  assert.equal(rec.chosen.length, 1);
  assert.equal(rec.chosen[0].id, amb3.id);
  assert.equal(rec.estimateSource, "mapbox-matrix-traffic");
  assert.ok(rec.selectedDetails[0].reason.includes("Lowest road ETA"));
  assert.ok(rec.rejectedDetails.some((r) => r.vehicle.id === "AMB-01" && r.reasons[0].includes("Maintenance")));
  assert.ok(rec.rejectedDetails.some((r) => r.vehicle.id === "AMB-02" && r.reasons[0].includes("Stale GPS")));

  // Easing & deviation checks
  assert.equal(geo.easeRouteProgress(0), 0);
  assert.equal(geo.easeRouteProgress(1), 1);
  const dev = swarm.checkRouteDeviation(
    { lng: 78.48, lat: 17.45, route: [[78.45, 17.41], [78.46, 17.41]] },
    65
  );
  assert.equal(dev.deviated, true);
  assert.ok(dev.distanceMeters > 65);

  engine.recordDispatchDecision({ incidentId: "INC-1", mode: "recommend", vehicleIds: [amb3.id] });
  assert.equal(engine.getDispatchHistory().length, 1);
});
