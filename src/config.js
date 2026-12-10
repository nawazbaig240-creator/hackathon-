(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.SwarmRelief = Object.assign(root.SwarmRelief || {}, api);
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Publishable Mapbox client token (URL/scope-restricted public token; overridable at runtime).
  const DEFAULT_PUBLIC_TOKEN =
    "pk.eyJ1IjoibmF3YXpiYWlnMjQwIiwiYSI6ImNteGg2NjB3YzBkZWQyeHFyb2p4dDU3bG0ifQ.fh33Ns0QB5F-z2Tgf80ucA";

  const TOKEN_STORAGE_KEY = "swarmrelief_mapbox_token";
  const CENTER = Object.freeze([78.4867, 17.385]);

  const HYDERABAD_BOUNDS = Object.freeze({
    minLng: 78.22,
    maxLng: 78.66,
    minLat: 17.22,
    maxLat: 17.58
  });

  const HYDERABAD_MAP_CONSTRAINTS = Object.freeze({
    minZoom: 10.8,
    maxZoom: 18,
    renderWorldCopies: false,
    maxBounds: Object.freeze([
      Object.freeze([HYDERABAD_BOUNDS.minLng, HYDERABAD_BOUNDS.minLat]),
      Object.freeze([HYDERABAD_BOUNDS.maxLng, HYDERABAD_BOUNDS.maxLat])
    ])
  });

  const HYDERABAD_ZONES = Object.freeze([
    { id: "banjara-hills", name: "Banjara Hills Road No. 1", lng: 78.4483, lat: 17.4156 },
    { id: "hitec-city", name: "HITEC City Cyber Towers", lng: 78.3816, lat: 17.4504 },
    { id: "charminar", name: "Charminar / Laad Bazaar", lng: 78.4747, lat: 17.3616 },
    { id: "secunderabad", name: "Secunderabad Station Road", lng: 78.5011, lat: 17.4344 },
    { id: "tank-bund", name: "Tank Bund / Hussain Sagar", lng: 78.4774, lat: 17.4159 },
    { id: "gachibowli", name: "Gachibowli ORR Junction", lng: 78.3489, lat: 17.4401 },
    { id: "kukatpally", name: "Kukatpally NH-65", lng: 78.4017, lat: 17.4849 },
    { id: "nampally", name: "Nampally Station Road", lng: 78.4674, lat: 17.3862 }
  ]);

  const HYDERABAD_HOSPITALS = Object.freeze([
    { id: "HOSP-NIMS", name: "NIMS Punjagutta", lng: 78.4507, lat: 17.4240, type: "Tertiary Trauma & Cardiac" },
    { id: "HOSP-GANDHI", name: "Gandhi Hospital", lng: 78.4983, lat: 17.4239, type: "Government Trauma Center" },
    { id: "HOSP-APOLLO", name: "Apollo Hospitals Jubilee Hills", lng: 78.4128, lat: 17.4152, type: "Multi-Specialty Emergency" },
    { id: "HOSP-OSMANIA", name: "Osmania General Hospital", lng: 78.4747, lat: 17.3715, type: "Government Emergency & Burns" },
    { id: "HOSP-YASHODA", name: "Yashoda Hospital Secunderabad", lng: 78.5004, lat: 17.4407, type: "Critical Care & Trauma" },
    { id: "HOSP-CARE", name: "CARE Hospitals Banjara Hills", lng: 78.4394, lat: 17.4120, type: "Cardiac & Trauma" },
    { id: "HOSP-KIMS", name: "KIMS Secunderabad", lng: 78.4874, lat: 17.4375, type: "Multi-Specialty Emergency" },
    { id: "HOSP-CONT", name: "Continental Hospitals Gachibowli", lng: 78.3390, lat: 17.4173, type: "Level-1 Trauma" },
    { id: "HOSP-AIG", name: "AIG Hospitals Gachibowli", lng: 78.3675, lat: 17.4421, type: "Emergency & Critical Care" }
  ]);

  const VEHICLE_TYPES = Object.freeze({
    Ambulance: Object.freeze({
      icon: "🚑",
      short: "AMB",
      colour: "#22d3ee",
      capacity: 3,
      speedKmh: 52,
      equipment: Object.freeze(["ALS Defibrillator", "Oxygen", "Trauma Kit"])
    }),
    "Fire Engine": Object.freeze({
      icon: "🚒",
      short: "FIRE",
      colour: "#ff4b60",
      capacity: 4,
      speedKmh: 45,
      equipment: Object.freeze(["High-Pressure Pump", "Aerial Ladder", "Thermal Camera"])
    }),
    Police: Object.freeze({
      icon: "🚓",
      short: "POL",
      colour: "#5ea8ff",
      capacity: 2,
      speedKmh: 58,
      equipment: Object.freeze(["Traffic Barricade", "Perimeter Comms", "First Aid"])
    }),
    "Rescue Unit": Object.freeze({
      icon: "🚐",
      short: "RES",
      colour: "#ffc458",
      capacity: 6,
      speedKmh: 46,
      equipment: Object.freeze(["Hydraulic Cutter", "Inflatable Boat", "Search Lights"])
    }),
    "Supply Truck": Object.freeze({
      icon: "🚚",
      short: "SUP",
      colour: "#43ed96",
      capacity: 12,
      speedKmh: 40,
      equipment: Object.freeze(["Medical Supplies", "Potable Water", "Portable Generator"])
    })
  });

  const EMERGENCY_PROFILES = Object.freeze({
    "Road accident": Object.freeze(["Ambulance", "Police"]),
    "Building fire": Object.freeze(["Fire Engine", "Ambulance", "Police"]),
    "Medical emergency": Object.freeze(["Ambulance"]),
    "Urban flood": Object.freeze(["Rescue Unit", "Ambulance", "Supply Truck"]),
    "Building collapse": Object.freeze(["Rescue Unit", "Ambulance", "Fire Engine", "Police"]),
    "Security incident": Object.freeze(["Police", "Ambulance"])
  });

  const SEVERITY_MULTIPLIERS = Object.freeze({
    Low: 1,
    Moderate: 1.25,
    High: 1.6,
    Critical: 2.2
  });

  const FLEET_SEED = Object.freeze([
    ["AMB-01", "Ambulance", "NIMS Punjagutta", 78.4507, 17.4240],
    ["AMB-02", "Ambulance", "Gandhi Hospital", 78.4983, 17.4239],
    ["AMB-03", "Ambulance", "Apollo Jubilee Hills", 78.4128, 17.4152],
    ["AMB-04", "Ambulance", "Osmania Hospital", 78.4747, 17.3715],
    ["AMB-05", "Ambulance", "Yashoda Hospital", 78.5004, 17.4407],
    ["AMB-06", "Ambulance", "CARE Banjara Hills", 78.4394, 17.4120],
    ["AMB-07", "Ambulance", "KIMS Secunderabad", 78.4874, 17.4375],
    ["AMB-08", "Ambulance", "Continental Gachibowli", 78.3390, 17.4173],
    ["AMB-09", "Ambulance", "AIG Gachibowli", 78.3675, 17.4421],
    ["AMB-10", "Ambulance", "Sunshine Gachibowli", 78.3568, 17.4381],

    ["FIRE-01", "Fire Engine", "Secunderabad Fire Station", 78.5010, 17.4392],
    ["FIRE-02", "Fire Engine", "Madhapur Fire Station", 78.3915, 17.4483],
    ["FIRE-03", "Fire Engine", "Gowliguda Fire Station", 78.4820, 17.3792],
    ["FIRE-04", "Fire Engine", "Film Nagar Fire Station", 78.4055, 17.4168],
    ["FIRE-05", "Fire Engine", "Musheerabad Fire Station", 78.4990, 17.4148],

    ["POL-01", "Police", "Banjara Hills Police", 78.4483, 17.4126],
    ["POL-02", "Police", "Abids Police", 78.4744, 17.3930],
    ["POL-03", "Police", "Charminar Police", 78.4747, 17.3616],
    ["POL-04", "Police", "Gachibowli Police", 78.3489, 17.4401],
    ["POL-05", "Police", "Madhapur Police", 78.3914, 17.4498],
    ["POL-06", "Police", "Begumpet Police", 78.4677, 17.4435],
    ["POL-07", "Police", "Jubilee Hills Police", 78.4077, 17.4300],
    ["POL-08", "Police", "Nampally Police", 78.4674, 17.3862],

    ["RES-01", "Rescue Unit", "Tank Bund Rescue", 78.4809, 17.4156],
    ["RES-02", "Rescue Unit", "Mehdipatnam Rescue", 78.4398, 17.3956],
    ["RES-03", "Rescue Unit", "Kukatpally Rescue", 78.3990, 17.4930],
    ["RES-04", "Rescue Unit", "HITEC City Rescue", 78.3762, 17.4474],

    ["SUP-01", "Supply Truck", "Sanath Nagar Supply", 78.4437, 17.4564],
    ["SUP-02", "Supply Truck", "Malakpet Supply", 78.5006, 17.3734],
    ["SUP-03", "Supply Truck", "Secunderabad Supply", 78.4920, 17.4310]
  ]);

  function isValidMapboxPublicToken(token) {
    return typeof token === "string" && /^pk\.[A-Za-z0-9._-]{16,}$/.test(token.trim());
  }

  function resolveStorage(storage) {
    if (storage) return storage;
    if (typeof window !== "undefined" && typeof window.localStorage !== "undefined") {
      return window.localStorage;
    }
    return null;
  }

  function getMapboxToken(storage) {
    const store = resolveStorage(storage);
    try {
      const saved = store ? store.getItem(TOKEN_STORAGE_KEY) : null;
      if (isValidMapboxPublicToken(saved)) {
        return saved.trim();
      }
    } catch (_) {
      // Ignore storage access restrictions (e.g., private browsing).
    }
    return DEFAULT_PUBLIC_TOKEN;
  }

  function setMapboxToken(token, storage) {
    const cleaned = typeof token === "string" ? token.trim() : "";
    if (!isValidMapboxPublicToken(cleaned)) {
      throw new Error("Invalid Mapbox public token format (expected pk.*).");
    }
    const store = resolveStorage(storage);
    if (store) {
      store.setItem(TOKEN_STORAGE_KEY, cleaned);
    }
    return cleaned;
  }

  function clearMapboxToken(storage) {
    const store = resolveStorage(storage);
    if (store) {
      store.removeItem(TOKEN_STORAGE_KEY);
    }
  }

  return {
    CENTER,
    HYDERABAD_BOUNDS,
    HYDERABAD_MAP_CONSTRAINTS,
    HYDERABAD_ZONES,
    HYDERABAD_HOSPITALS,
    VEHICLE_TYPES,
    EMERGENCY_PROFILES,
    SEVERITY_MULTIPLIERS,
    FLEET_SEED,
    TOKEN_STORAGE_KEY,
    isValidMapboxPublicToken,
    getMapboxToken,
    setMapboxToken,
    clearMapboxToken
  };
});
