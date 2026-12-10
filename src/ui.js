(function (root, factory) {
  const deps =
    typeof module === "object" && module.exports
      ? { config: require("./config") }
      : { config: root.SwarmRelief };
  const api = factory(deps.config);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.SwarmRelief = Object.assign(root.SwarmRelief || {}, api);
})(typeof globalThis !== "undefined" ? globalThis : this, function (config) {
  "use strict";

  function createUIController(doc) {
    const documentRef = doc || (typeof document !== "undefined" ? document : null);
    if (!documentRef) return null;

    function el(tag, props, children) {
      const node = documentRef.createElement(tag);
      if (props) {
        const keys = Object.keys(props);
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          const v = props[k];
          if (k === "className") node.className = v;
          else if (k === "textContent") node.textContent = v;
          else if (k === "dataset" && v && typeof v === "object") {
            Object.keys(v).forEach((dk) => {
              node.dataset[dk] = v[dk];
            });
          } else if (k in node && k !== "list" && k !== "role") {
            node[k] = v;
          } else {
            node.setAttribute(k, v);
          }
        }
      }
      if (Array.isArray(children)) {
        for (let i = 0; i < children.length; i++) {
          if (children[i] != null) node.appendChild(children[i]);
        }
      }
      return node;
    }

    const $ = (id) => documentRef.getElementById(id);
    const unitRowCache = new Map();
    let lastOpsSignature = "";
    let toastTimer = null;

    function showToast(message, variant) {
      const toastEl = $("toast");
      if (!toastEl) return;
      clearTimeout(toastTimer);
      toastEl.textContent = String(message || "");
      toastEl.className = variant === "error" ? "toast show toast-error" : "toast show";
      toastTimer = setTimeout(() => {
        toastEl.classList.remove("show");
      }, 3200);
    }

    function setProgress(pct) {
      const clamped = Math.max(0, Math.min(100, Math.round(pct)));
      const bar = $("bar");
      const track = $("progressTrack");
      if (bar) bar.style.width = `${clamped}%`;
      if (track) track.setAttribute("aria-valuenow", String(clamped));
    }

    function renderQuickChips(onSelectZone) {
      const container = $("quickZoneChips");
      if (!container) return;
      const featuredIds = ["hitec-city", "banjara-hills", "charminar", "secunderabad"];
      const chips = featuredIds
        .map((id) => config.HYDERABAD_ZONES.find((z) => z.id === id))
        .filter(Boolean)
        .map((zone) => {
          const chip = el("button", {
            type: "button",
            className: "zone-chip",
            textContent: zone.name.split(" ")[0] === "HITEC" ? "HITEC City" : zone.name.split(" /")[0].replace(" Road No. 1", "").replace(" Station Road", "")
          });
          chip.addEventListener("click", () => onSelectZone(zone));
          return chip;
        });
      container.replaceChildren(...chips);
    }

    function renderZones() {
      const select = $("zoneSelect");
      if (!select) return;
      const placeholder = el("option", { value: "", textContent: "Choose a Hyderabad landmark…" });
      const items = [placeholder].concat(
        config.HYDERABAD_ZONES.map((zone) =>
          el("option", {
            value: zone.id,
            textContent: zone.name
          })
        )
      );
      select.replaceChildren(...items);
    }

    function renderServices(availableSummary, selectedSet, recommendedSet) {
      const container = $("services");
      if (!container) return;

      const cards = Object.keys(config.VEHICLE_TYPES).map((type) => {
        const spec = config.VEHICLE_TYPES[type];
        const count = availableSummary[type] || 0;
        const isChecked =
          count > 0 && (selectedSet ? selectedSet.has(type) : Boolean(recommendedSet?.has(type)));

        const iconSpan = el("span", { className: "service-icon", "aria-hidden": "true", textContent: spec.icon });
        const metaWrap = el("span", { className: "service-meta" }, [
          el("span", { className: "service-name", textContent: type }),
          el("small", { className: "service-avail", textContent: `${count} available` })
        ]);
        const checkbox = el("input", {
          type: "checkbox",
          value: type,
          checked: isChecked,
          disabled: count === 0,
          "aria-label": `${type} (${count} available)`
        });

        return el("label", { className: count === 0 ? "service disabled" : "service" }, [
          iconSpan,
          metaWrap,
          checkbox
        ]);
      });

      container.replaceChildren(...cards);
    }

    function getCheckedServiceTypes() {
      const container = $("services");
      if (!container) return [];
      const inputs = container.querySelectorAll("input[type='checkbox']:checked");
      const types = [];
      for (let i = 0; i < inputs.length; i++) {
        if (!inputs[i].disabled) types.push(inputs[i].value);
      }
      return types;
    }

    function updateServiceAvailability(availableSummary) {
      const container = $("services");
      if (!container) return;
      const rows = container.querySelectorAll(".service");
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const checkbox = row.querySelector("input[type='checkbox']");
        const small = row.querySelector(".service-avail");
        if (!checkbox || !small) continue;
        const count = availableSummary[checkbox.value] || 0;
        small.textContent = `${count} available`;
        checkbox.disabled = count === 0;
        checkbox.setAttribute("aria-label", `${checkbox.value} (${count} available)`);
        if (count === 0) checkbox.checked = false;
        row.classList.toggle("disabled", count === 0);
      }
    }

    function setLocationSelected(point, labelText) {
      const box = $("locationBox");
      if (!box) return;
      if (!point) {
        box.className = "location-box";
        box.replaceChildren(
          el("span", { textContent: "No location selected." }),
          documentRef.createElement("br"),
          el("span", { textContent: "Click a road on the map or pick a Hyderabad zone." })
        );
        return;
      }

      box.className = "location-box selected";
      box.replaceChildren(
        el("strong", { textContent: labelText || "Road location selected" }),
        documentRef.createElement("br"),
        el("span", { textContent: `${point[1].toFixed(5)}, ${point[0].toFixed(5)}` })
      );

      const latInput = $("latInput");
      const lngInput = $("lngInput");
      if (latInput) latInput.value = point[1].toFixed(5);
      if (lngInput) lngInput.value = point[0].toFixed(5);
    }

    function updateUnitsIncremental(opVehicles) {
      const container = $("units");
      if (!container) return;

      if (!opVehicles || opVehicles.length === 0) {
        unitRowCache.clear();
        container.replaceChildren();
        return;
      }

      const activeIds = new Set(opVehicles.map((v) => v.id));
      unitRowCache.forEach((cached, id) => {
        if (!activeIds.has(id)) {
          cached.row.remove();
          unitRowCache.delete(id);
        }
      });

      for (let i = 0; i < opVehicles.length; i++) {
        const v = opVehicles[i];
        let cached = unitRowCache.get(v.id);

        if (!cached) {
          const idSpan = el("span", { className: "unit-id", textContent: v.id });
          const fillEl = el("i");
          const trackEl = el(
            "span",
            {
              className: "mini",
              role: "progressbar",
              "aria-valuemin": "0",
              "aria-valuemax": "100",
              "aria-valuenow": String(v.progress),
              "aria-label": `${v.id} route progress`
            },
            [fillEl]
          );
          const pctSpan = el("span", { className: "unit-pct", textContent: `${v.progress}%` });
          const row = el("div", { className: "unit" }, [idSpan, trackEl, pctSpan]);
          cached = { row, fillEl, trackEl, pctSpan, lastProgress: -1, lastStatus: "" };
          unitRowCache.set(v.id, cached);
          container.appendChild(row);
        }

        if (cached.lastProgress !== v.progress) {
          cached.lastProgress = v.progress;
          cached.fillEl.style.width = `${v.progress}%`;
          cached.pctSpan.textContent = `${v.progress}%`;
          cached.trackEl.setAttribute("aria-valuenow", String(v.progress));
        }

        if (cached.lastStatus !== v.status) {
          cached.lastStatus = v.status;
          cached.fillEl.className = v.status === "On scene" || v.status === "Rescuing" || v.status === "Standby on scene" ? "arrived" : "";
        }
      }
    }

    function renderActiveOperations(operations, activeOpId, onSelectOp, onReleaseOp) {
      const container = $("activeOps");
      if (!container) return;

      if (!operations || operations.length === 0) {
        if (lastOpsSignature !== "") {
          lastOpsSignature = "";
          container.replaceChildren();
        }
        return;
      }

      const signature = operations
        .map((op) => `${op.id}:${op.status}:${op.id === activeOpId ? 1 : 0}`)
        .join("|");
      if (signature === lastOpsSignature) return;
      lastOpsSignature = signature;

      const cards = operations.map((op) => {
        const isCurrent = op.id === activeOpId;
        const selectBtn = el("button", {
          type: "button",
          className: isCurrent ? "op-pill active" : "op-pill",
          textContent: `${op.id} · ${op.emergencyType} (${op.status})`,
          "aria-pressed": isCurrent ? "true" : "false"
        });
        selectBtn.addEventListener("click", () => onSelectOp(op.id));

        const releaseBtn = el("button", {
          type: "button",
          className: "op-release",
          textContent: "Return units",
          "aria-label": `Return units from ${op.id} to base`
        });
        releaseBtn.addEventListener("click", () => onReleaseOp(op.id));

        return el("div", { className: "op-item" }, [selectBtn, releaseBtn]);
      });

      container.replaceChildren(...cards);
    }

    function renderErrorLog(entries, counts, filterSeverity) {
      const badge = $("errorCountBadge");
      if (badge) {
        const errWarn = counts.error + counts.warn;
        badge.textContent = String(errWarn);
        badge.className = counts.error > 0 ? "count-badge has-errors" : "count-badge";
      }

      const list = $("errorList");
      if (!list) return;

      const filtered =
        !filterSeverity || filterSeverity === "all"
          ? entries
          : entries.filter((e) => e.severity === filterSeverity);

      if (filtered.length === 0) {
        list.replaceChildren(
          el("li", {
            className: "empty-log",
            textContent: "No diagnostic events recorded for this filter."
          })
        );
        return;
      }

      const nodes = filtered.map((item) => {
        const headerRow = el("div", { className: "log-head" }, [
          el("span", { className: `log-sev sev-${item.severity}`, textContent: item.severity.toUpperCase() }),
          el("span", { className: "log-src", textContent: item.source }),
          el("time", { className: "log-time", textContent: item.timestamp.slice(11, 19) })
        ]);
        const msgEl = el("div", { className: "log-msg", textContent: item.message });
        const children = [headerRow, msgEl];
        if (item.details) {
          children.push(el("div", { className: "log-details", textContent: item.details }));
        }
        return el("li", { className: "log-entry" }, children);
      });

      list.replaceChildren(...nodes);
    }

    function updateSwarmPreview(plan, autoSwarm) {
      const box = $("swarmPreview");
      if (!box) return;
      const parts = [];
      let total = 0;
      const types = Object.keys(plan || {});
      for (let i = 0; i < types.length; i++) {
        const count = plan[types[i]] || 0;
        if (count > 0) {
          total += count;
          parts.push(`${count} ${types[i]}`);
        }
      }
      if (total === 0) {
        box.textContent = "Select at least 1 available service to preview swarm allocation.";
        return;
      }
      const modeLabel = autoSwarm ? "Auto-scaled" : "Manual";
      box.textContent = `Planned swarm (${modeLabel}): ${total} ${total === 1 ? "unit" : "units"} (${parts.join(", ")})`;
    }

    function renderRecommendation(rec, analysis, handlers) {
      const box = $("recommendationBox");
      if (!box) return;
      if (!rec || !rec.selectedDetails || rec.selectedDetails.length === 0) {
        box.setAttribute("hidden", "");
        box.replaceChildren();
        return;
      }

      const sourceLabel =
        rec.estimateSource === "mapbox-matrix-traffic"
          ? "Mapbox live traffic Matrix"
          : rec.estimateSource === "mapbox-matrix-driving"
            ? "Mapbox driving Matrix"
            : "Estimated speed/distance";

      const heading = el("h3", {
        textContent: `Dispatch Recommendation · ${analysis.emergencyType} (${analysis.severity})`
      });
      const sub = el("div", {
        textContent: `ETA source: ${sourceLabel} · ${rec.selectedDetails.length} units selected`
      });

      const list = el(
        "ul",
        { className: "rec-list" },
        rec.selectedDetails.map((d) =>
          el("li", {
            textContent: `${d.vehicle.id} (${d.vehicle.type}) — ${d.reason}. Capabilities: ${d.capabilities.join(", ")}.`
          })
        )
      );

      const children = [heading, sub, list];

      if (rec.rejectedDetails && rec.rejectedDetails.length > 0) {
        const previewRejected = rec.rejectedDetails.slice(0, 3);
        const rejText = previewRejected
          .map((r) => `${r.vehicle.id}: ${r.reasons.join("; ")}`)
          .join(" | ");
        const more = rec.rejectedDetails.length > 3 ? ` (+${rec.rejectedDetails.length - 3} more)` : "";
        children.push(
          el("div", {
            className: "rec-rejected",
            textContent: `Excluded candidates: ${rejText}${more}`
          })
        );
      }

      const approveBtn = el("button", {
        type: "button",
        className: "btn primary",
        textContent: "Approve & Dispatch"
      });
      approveBtn.addEventListener("click", () => handlers?.onApprove?.());

      const cancelBtn = el("button", {
        type: "button",
        className: "btn",
        textContent: "Cancel"
      });
      cancelBtn.addEventListener("click", () => handlers?.onCancel?.());

      children.push(el("div", { className: "rec-actions" }, [approveBtn, cancelBtn]));
      box.replaceChildren(...children);
      box.removeAttribute("hidden");
    }

    function updateCommandMetrics(metrics) {
      const m = metrics || {};
      const setTxt = (id, val) => {
        const node = $(id);
        if (node) node.textContent = String(val);
      };
      setTxt("metricActiveIncidents", m.activeIncidents ?? 0);
      setTxt("metricCriticalIncidents", m.criticalIncidents ?? 0);
      setTxt("metricAvailableVehicles", m.availableVehicles ?? 0);
      setTxt("metricEnRouteVehicles", m.enRouteVehicles ?? 0);
      setTxt("metricAvgResponse", m.avgResponseText || "--");
      setTxt("metricWorkload", `${m.workloadPct ?? 0}%`);

      const modeBadge = $("modeBadge");
      if (modeBadge) {
        const isLive = m.mode === "gps";
        modeBadge.textContent = isLive ? "LIVE GPS MODE" : "SIMULATION MODE";
        modeBadge.className = isLive ? "pill-mode live" : "pill-mode sim";
      }
    }

    function renderIncidentQueue(operations, selectedId, filters, onSelect) {
      const container = $("incidentQueueList");
      const countBadge = $("queueCountBadge");
      if (!container) return;

      const f = filters || {};
      const query = String(f.search || "").trim().toLowerCase();
      const statusOrSev = f.filter || "all";
      const category = f.category || "all";

      const filtered = (operations || []).filter((op) => {
        if (statusOrSev === "Critical" && op.severity !== "Critical") return false;
        if (statusOrSev === "High" && op.severity !== "High") return false;
        if (statusOrSev === "active" && op.status === "Completed") return false;
        if (statusOrSev === "completed" && op.status !== "Completed") return false;
        if (category !== "all" && op.emergencyType !== category) return false;
        if (query) {
          const hay = `${op.id} ${op.emergencyType} ${op.label || ""} ${op.severity} ${op.status}`.toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      });

      if (countBadge) countBadge.textContent = String(filtered.length);

      if (filtered.length === 0) {
        const emptyBox = el("div", { className: "empty-queue-state" }, [
          el("strong", { textContent: operations && operations.length > 0 ? "No matching incidents" : "No active incidents" }),
          el("p", { textContent: operations && operations.length > 0 ? "Adjust search or filter chips." : "Click a road on the Hyderabad map or select a Quick Zone below." })
        ]);
        container.replaceChildren(emptyBox);
        return;
      }

      const cards = filtered
        .slice()
        .reverse()
        .map((op) => {
          const card = el("button", {
            type: "button",
            role: "listitem",
            className: `incident-card sev-${op.severity || "Moderate"}${op.id === selectedId ? " selected" : ""}`
          });
          const top = el("div", { className: "inc-card-top" }, [
            el("span", { className: "inc-id", textContent: op.id }),
            el("span", { className: `sev-pill ${op.severity || "Moderate"}`, textContent: op.severity || "Moderate" })
          ]);
          const title = el("div", { className: "inc-title", textContent: op.emergencyType });
          const timeStr = op.createdAt ? new Date(op.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "--";
          const meta = el("div", { className: "inc-meta" }, [
            el("span", { textContent: op.label || "Hyderabad" }),
            el("span", { textContent: `${op.peopleTotal || 0} casualties` }),
            el("span", { textContent: `${op.status} · ${timeStr}` })
          ]);
          card.appendChild(top);
          card.appendChild(title);
          card.appendChild(meta);
          card.addEventListener("click", () => onSelect?.(op.id));
          return card;
        });

      container.replaceChildren(...cards);
    }

    function renderInspector(op, opVehicles, aiData, trackingMode) {
      const titleEl = $("inspectorTitle");
      const idEl = $("inspectorIncidentId");
      const emptyHint = $("inspectorEmptyHint");
      const detailList = $("inspectorDetailList");
      const missingCard = $("missingInfoCard");
      const missingList = $("missingInfoList");
      const routeList = $("routeDetailsList");
      const timelineList = $("incidentTimelineList");
      const gpsList = $("gpsTelemetryList");
      const gpsNotice = $("gpsModeNotice");

      if (gpsNotice) {
        gpsNotice.textContent =
          trackingMode === "gps"
            ? "Operating in LIVE GPS MODE. Displaying authenticated GPS telemetry only."
            : "Operating in SIMULATION MODE. Simulated telemetry is isolated from real GPS devices.";
      }

      if (!op) {
        if (titleEl) titleEl.textContent = "Command Overview";
        if (idEl) idEl.textContent = "No incident selected";
        if (emptyHint) emptyHint.removeAttribute("hidden");
        if (detailList) detailList.setAttribute("hidden", "");
        if (missingCard) missingCard.setAttribute("hidden", "");
        if (routeList) routeList.replaceChildren(el("p", { className: "muted-text", textContent: "Select an incident to inspect active road routes." }));
        if (timelineList) timelineList.replaceChildren(el("li", { className: "muted-text", textContent: "No incident selected." }));
        if (gpsList) gpsList.replaceChildren(el("p", { className: "muted-text", textContent: "Select an incident to inspect unit telemetry." }));
        return;
      }

      if (titleEl) titleEl.textContent = op.emergencyType;
      if (idEl) idEl.textContent = op.id;
      if (emptyHint) emptyHint.setAttribute("hidden", "");

      if (detailList) {
        const rows = [
          ["Incident ID", op.id],
          ["Category", op.emergencyType],
          ["Severity", op.severity],
          ["Status", op.status],
          ["Location", `${op.label || "Hyderabad"} (${op.point[1].toFixed(4)}, ${op.point[0].toFixed(4)})`],
          ["Reported", op.createdAt ? new Date(op.createdAt).toLocaleString() : "--"],
          ["Casualties", `${op.rescued || 0} / ${op.peopleTotal || 0} rescued`],
          ["Assigned Units", String((opVehicles || []).length)]
        ];
        const nodes = [];
        for (let i = 0; i < rows.length; i++) {
          nodes.push(el("dt", { textContent: rows[i][0] }));
          nodes.push(el("dd", { textContent: rows[i][1] }));
        }
        detailList.replaceChildren(...nodes);
        detailList.removeAttribute("hidden");
      }

      if (missingCard && missingList) {
        const missing = [];
        if (!op.reporterPhone) missing.push("Caller / field contact number not verified");
        if (!op.landmarkNotes) missing.push("Exact building/floor access note unconfirmed");
        if ((opVehicles || []).length === 0) missing.push("No vehicles currently assigned");
        if (missing.length > 0) {
          missingList.replaceChildren(...missing.map((m) => el("li", { textContent: m })));
          missingCard.removeAttribute("hidden");
        } else {
          missingCard.setAttribute("hidden", "");
        }
      }

      if (routeList) {
        if (!opVehicles || opVehicles.length === 0) {
          routeList.replaceChildren(el("p", { className: "muted-text", textContent: "No active routes for this incident." }));
        } else {
          const rNodes = opVehicles.map((v) => {
            const remKm = v.distanceMeters ? ((v.distanceMeters * (1 - (v.progress || 0) / 100)) / 1000).toFixed(2) : "0.00";
            return el("div", { className: "error-item" }, [
              el("strong", { textContent: `${v.id} (${v.type})` }),
              el("div", { textContent: `Profile: ${v.profileUsed || "driving"} · Remaining: ${remKm} km · Progress: ${Math.round(v.progress || 0)}%` })
            ]);
          });
          routeList.replaceChildren(...rNodes);
        }
      }

      if (timelineList) {
        const events = op.history || [];
        if (events.length === 0) {
          timelineList.replaceChildren(el("li", { className: "muted-text", textContent: "No timeline events recorded." }));
        } else {
          timelineList.replaceChildren(
            ...events.map((ev) =>
              el("li", {
                textContent: `${new Date(ev.at).toLocaleTimeString()} — ${ev.event}${ev.details ? ` (${ev.details})` : ""}`
              })
            )
          );
        }
      }

      if (gpsList) {
        if (!opVehicles || opVehicles.length === 0) {
          gpsList.replaceChildren(el("p", { className: "muted-text", textContent: "No units assigned." }));
        } else {
          gpsList.replaceChildren(
            ...opVehicles.map((v) =>
              el("div", { className: "error-item" }, [
                el("strong", { textContent: `${v.id} · ${v.trackingMode === "gps" ? "LIVE GPS" : "SIMULATED"}` }),
                el("div", { textContent: `Pos: ${v.lat.toFixed(5)}, ${v.lng.toFixed(5)} · Bearing: ${Math.round(v.bearing || 0)}° · ${v.speedKmh || 0} km/h` })
              ])
            )
          );
        }
      }

      const aiBox = $("aiAnalysisContent");
      if (aiBox && aiData) {
        aiBox.replaceChildren(
          el("p", { textContent: aiData.summary || "AI analysis ready." }),
          el("p", { className: "muted-text", textContent: `Recommended services: ${(aiData.recommendedServices || []).join(", ")}` })
        );
      }
    }

    function renderNotifications(items) {
      const list = $("notificationsList");
      const badge = $("notifCountBadge");
      if (badge) badge.textContent = String((items || []).length);
      if (!list) return;
      if (!items || items.length === 0) {
        list.replaceChildren(el("li", { className: "error-item", textContent: "No command notifications yet." }));
        return;
      }
      list.replaceChildren(
        ...items.slice(0, 40).map((n) =>
          el("li", { className: "error-item" }, [
            el("strong", { textContent: `[${n.level || "INFO"}] ${n.title}` }),
            el("div", { textContent: `${n.message} · ${new Date(n.at).toLocaleTimeString()}` })
          ])
        )
      );
    }

    return {
      $,
      showToast,
      setProgress,
      renderQuickChips,
      renderZones,
      renderServices,
      getCheckedServiceTypes,
      updateServiceAvailability,
      setLocationSelected,
      updateUnitsIncremental,
      renderActiveOperations,
      renderErrorLog,
      updateSwarmPreview,
      renderRecommendation,
      updateCommandMetrics,
      renderIncidentQueue,
      renderInspector,
      renderNotifications
    };
  }

  return { createUIController };
});
