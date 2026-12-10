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
