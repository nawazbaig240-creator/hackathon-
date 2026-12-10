(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.SwarmRelief = Object.assign(root.SwarmRelief || {}, api);
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const VALID_SEVERITIES = new Set(["error", "warn", "info"]);

  function createErrorTracker(options) {
    const opts = options || {};
    const maxEntries = Number.isInteger(opts.maxEntries) && opts.maxEntries > 0 ? opts.maxEntries : 100;
    const entries = [];
    const listeners = new Set();
    let sequence = 0;
    let globalHandlersAttached = false;

    function notify() {
      const snapshot = entries.slice();
      listeners.forEach((listener) => {
        try {
          listener(snapshot);
        } catch (_) {
          // Listener failure must never crash the tracker itself.
        }
      });
    }

    function record(severity, source, message, details) {
      const level = VALID_SEVERITIES.has(severity) ? severity : "error";
      const entry = {
        id: ++sequence,
        timestamp: new Date().toISOString(),
        severity: level,
        source: String(source || "app").slice(0, 64),
        message: String(message || "Unknown event").slice(0, 400),
        details: details ? String(details).slice(0, 500) : ""
      };

      entries.unshift(entry);
      if (entries.length > maxEntries) {
        entries.length = maxEntries;
      }
      notify();
      return entry;
    }

    function error(source, errOrMessage, details) {
      const msg =
        errOrMessage instanceof Error
          ? errOrMessage.message
          : String(errOrMessage || "Unknown error");
      const stackInfo =
        details || (errOrMessage instanceof Error && errOrMessage.name ? errOrMessage.name : "");
      return record("error", source, msg, stackInfo);
    }

    function warn(source, message, details) {
      return record("warn", source, message, details);
    }

    function info(source, message, details) {
      return record("info", source, message, details);
    }

    function list(filterSeverity) {
      if (!filterSeverity || filterSeverity === "all") {
        return entries.slice();
      }
      return entries.filter((item) => item.severity === filterSeverity);
    }

    function counts() {
      let errorCount = 0;
      let warnCount = 0;
      let infoCount = 0;
      for (let i = 0; i < entries.length; i++) {
        const sev = entries[i].severity;
        if (sev === "error") errorCount++;
        else if (sev === "warn") warnCount++;
        else infoCount++;
      }
      return {
        total: entries.length,
        error: errorCount,
        warn: warnCount,
        info: infoCount
      };
    }

    function clear() {
      entries.length = 0;
      notify();
    }

    function subscribe(listener) {
      if (typeof listener !== "function") {
        return function noop() {};
      }
      listeners.add(listener);
      try {
        listener(entries.slice());
      } catch (_) {
        // Initial listener failure must never break subscription.
      }
      return function unsubscribe() {
        listeners.delete(listener);
      };
    }

    function toJSON() {
      return JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          counts: counts(),
          entries
        },
        null,
        2
      );
    }

    function attachGlobalHandlers(win) {
      const target = win || (typeof window !== "undefined" ? window : null);
      if (!target || globalHandlersAttached || typeof target.addEventListener !== "function") {
        return false;
      }
      globalHandlersAttached = true;

      target.addEventListener("error", (event) => {
        const msg = event?.error?.message || event?.message || "Uncaught runtime error";
        const loc = event?.filename ? `${event.filename}:${event.lineno || 0}` : "window";
        error("runtime", msg, loc);
      });

      target.addEventListener("unhandledrejection", (event) => {
        const reason = event?.reason;
        const msg =
          reason instanceof Error
            ? reason.message
            : typeof reason === "string"
              ? reason
              : "Unhandled promise rejection";
        error("promise", msg, "");
      });

      return true;
    }

    return {
      record,
      error,
      warn,
      info,
      list,
      counts,
      clear,
      subscribe,
      toJSON,
      attachGlobalHandlers
    };
  }

  return { createErrorTracker };
});
