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
      updateSwarmPreview
    };
  }

  return { createUIController };
});
