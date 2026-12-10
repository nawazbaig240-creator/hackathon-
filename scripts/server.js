"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const swarm = require("../src/swarm");
const geo = require("../src/geo");
const config = require("../src/config");

const ROOT_DIR = path.resolve(__dirname, "..");
const DEFAULT_PORT = Number(process.env.PORT) || 4173;
const MAX_BODY_BYTES = 32 * 1024;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png"
};

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer"
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("Request payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch (_) {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

async function callGemini(promptText) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  const endpoint =
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=" +
    encodeURIComponent(apiKey);
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: promptText }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 256 }
    })
  });
  if (!res.ok) {
    throw new Error(`Gemini API HTTP ${res.status}`);
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  return typeof text === "string" && text.trim() ? text.trim() : null;
}

function createCommandServer(options) {
  const opts = options || {};
  const auditLog = [];
  const gpsStore = new Map();

  function recordAudit(event, actor, details) {
    auditLog.unshift({
      at: new Date().toISOString(),
      event,
      actor: actor || "system",
      details: details || {}
    });
    if (auditLog.length > 200) auditLog.length = 200;
  }

  return http.createServer(async (req, res) => {
    const reqPath = (req.url || "/").split("?")[0];

    // API Routes
    if (reqPath === "/api/health" && req.method === "GET") {
      sendJson(res, 200, {
        status: "ok",
        geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
        fcmConfigured: Boolean(process.env.FIREBASE_SERVER_KEY),
        gpsAuthConfigured: Boolean(process.env.GPS_INGEST_TOKEN),
        auditCount: auditLog.length
      });
      return;
    }

    if (reqPath === "/api/ai/analyze" && req.method === "POST") {
      try {
        const body = await readJsonBody(req);
        const analysis = swarm.analyzeIncident({
          emergencyType: body.emergencyType,
          severity: body.severity,
          peopleCount: body.peopleCount
        });
        const location = typeof body.location === "string" ? body.location.slice(0, 120) : "Hyderabad";

        let summary = `Deterministic triage: ${analysis.emergencyType} (${analysis.severity}) at ${location} for ${analysis.peopleCount} casualties. Recommended services: ${analysis.recommendedServices.join(", ")}.`;
        let provider = "deterministic";

        if (process.env.GEMINI_API_KEY) {
          try {
            const aiText = await callGemini(
              `You are an emergency dispatch assistant for Hyderabad, India. Summarize this incident in 2 concise operational sentences without inventing unverified facts: Type=${analysis.emergencyType}, Severity=${analysis.severity}, Casualties=${analysis.peopleCount}, Location=${location}, RecommendedServices=${analysis.recommendedServices.join(", ")}.`
            );
            if (aiText) {
              summary = aiText;
              provider = "gemini";
            }
          } catch (_) {
            // Fall back cleanly to deterministic summary
          }
        }

        recordAudit("ai_analyze", req.headers["x-operator-role"] || "dispatcher", {
          emergencyType: analysis.emergencyType,
          severity: analysis.severity,
          provider
        });

        sendJson(res, 200, { provider, analysis, summary });
      } catch (err) {
        sendJson(res, 400, { error: err.message });
      }
      return;
    }

    if (reqPath === "/api/ai/query" && req.method === "POST") {
      try {
        const body = await readJsonBody(req);
        const query = String(body.query || "").trim().slice(0, 300);
        if (!query) {
          sendJson(res, 400, { error: "Query text is required." });
          return;
        }
        const activeCount = Number(body.activeCount) || 0;
        const criticalCount = Number(body.criticalCount) || 0;
        const availableVehicles = Number(body.availableVehicles) || 0;

        let answer = `Command snapshot: ${activeCount} active incidents (${criticalCount} critical), ${availableVehicles} vehicles available.`;
        let provider = "deterministic";

        if (process.env.GEMINI_API_KEY) {
          try {
            const aiText = await callGemini(
              `Answer this Hyderabad emergency command query in 2 concise sentences using only these verified metrics (Active=${activeCount}, Critical=${criticalCount}, AvailableVehicles=${availableVehicles}): "${query}"`
            );
            if (aiText) {
              answer = aiText;
              provider = "gemini";
            }
          } catch (_) {
            // Keep deterministic answer
          }
        }

        sendJson(res, 200, { provider, answer });
      } catch (err) {
        sendJson(res, 400, { error: err.message });
      }
      return;
    }

    if (reqPath === "/api/gps/update" && req.method === "POST") {
      const expectedToken = process.env.GPS_INGEST_TOKEN;
      if (expectedToken && req.headers["x-gps-token"] !== expectedToken) {
        sendJson(res, 401, { error: "Unauthorized GPS telemetry token." });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const vehicleId = String(body.vehicleId || "").trim();
        const pt = [Number(body.lng), Number(body.lat)];
        if (!vehicleId || !geo.isWithinBounds(pt, config.HYDERABAD_BOUNDS)) {
          sendJson(res, 400, { error: "Valid vehicleId and Hyderabad coordinates required." });
          return;
        }
        const telemetry = {
          vehicleId,
          lng: pt[0],
          lat: pt[1],
          heading: Number.isFinite(Number(body.heading)) ? Number(body.heading) : 0,
          speedKmh: Number.isFinite(Number(body.speedKmh)) ? Number(body.speedKmh) : 0,
          updatedAt: new Date().toISOString()
        };
        gpsStore.set(vehicleId, telemetry);
        recordAudit("gps_update", vehicleId, { lng: pt[0], lat: pt[1] });
        sendJson(res, 200, { ok: true, telemetry });
      } catch (err) {
        sendJson(res, 400, { error: err.message });
      }
      return;
    }

    if (reqPath === "/api/notify" && req.method === "POST") {
      const role = String(req.headers["x-operator-role"] || "").toLowerCase();
      if (role !== "admin" && role !== "dispatcher") {
        sendJson(res, 403, { error: "Dispatcher or Administrator role required for notifications." });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const title = String(body.title || "Emergency Alert").slice(0, 100);
        const message = String(body.message || "").slice(0, 300);
        recordAudit("notify", role, { title, fcmConfigured: Boolean(process.env.FIREBASE_SERVER_KEY) });
        sendJson(res, 200, {
          ok: true,
          deliveredVia: process.env.FIREBASE_SERVER_KEY ? "fcm-ready" : "local-audit",
          title,
          message
        });
      } catch (err) {
        sendJson(res, 400, { error: err.message });
      }
      return;
    }

    // Static File Serving
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8", Allow: "GET, HEAD" });
      res.end("Method Not Allowed");
      return;
    }

    const relative = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
    const resolved = path.resolve(ROOT_DIR, relative);

    if (!resolved.startsWith(ROOT_DIR + path.sep) && resolved !== path.join(ROOT_DIR, "index.html")) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }

    fs.readFile(resolved, (err, data) => {
      if (err) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not found");
        return;
      }
      const ext = path.extname(resolved).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer"
      });
      res.end(req.method === "HEAD" ? undefined : data);
    });
  });
}

if (require.main === module) {
  const server = createCommandServer();
  server.listen(DEFAULT_PORT, "127.0.0.1", () => {
    console.log(`SwarmRelief serving at http://127.0.0.1:${DEFAULT_PORT}`);
  });
}

module.exports = { createCommandServer };
