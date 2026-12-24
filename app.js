(function (root) {
  "use strict";

  var ALLOWED_KEYS = {
    trace: true,
    span: true,
    parent: true,
    service: true,
    at_ms: true,
    duration_ms: true,
    status: true,
  };

  var SAMPLE_LOG = [
    '{"trace":"req-checkout-7f2","span":"edge","service":"gateway","at_ms":1710000000000,"duration_ms":428,"status":"error","auth_header":"Bearer demo-token-not-real","user_email":"alex.chen@example.invalid","payload":{"cart_id":"c_9182","coupon":"SPRING"}}',
    '{"trace":"req-search-11a","span":"search","service":"catalog","at_ms":1710000000012,"duration_ms":41,"status":"ok","user_email":"sam.lee@example.invalid","payload":{"q":"desk lamp"}}',
    '{"trace":"req-checkout-7f2","span":"api","parent":"edge","service":"checkout","at_ms":1710000000024,"duration_ms":390,"status":"error","auth_header":"Bearer demo-token-not-real","payload":{"order":"pending"}}',
    '{"trace":"req-checkout-7f2","span":"inv","parent":"api","service":"inventory","at_ms":1710000000031,"duration_ms":18,"status":"ok","payload":{"sku":"LAMP-04"}}',
    '{"trace":"req-health-03","span":"ping","service":"gateway","at_ms":1710000000040,"duration_ms":6,"status":"ok","auth_header":"Bearer health-probe"}',
    '{"trace":"req-checkout-7f2","span":"pay-1","parent":"api","service":"payments","at_ms":1710000000118,"duration_ms":92,"status":"error","auth_header":"Bearer demo-token-not-real","user_email":"alex.chen@example.invalid","payload":{"amount":48}}',
    '{"trace":"req-checkout-7f2","span":"pay-2","parent":"api","service":"payments","at_ms":1710000000225,"duration_ms":88,"status":"error","auth_header":"Bearer demo-token-not-real","payload":{"amount":48,"retry":true}}',
  ].join("\n");

  function isPlainObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  }

  function parseJsonl(source) {
    var lines = String(source).split(/\n/);
    var records = [];
    var i;

    for (i = 0; i < lines.length; i += 1) {
      var rawLine = lines[i].replace(/\r$/, "");
      if (!rawLine.trim()) {
        continue;
      }

      var parsed;
      try {
        parsed = JSON.parse(rawLine);
      } catch (error) {
        throw new Error("Line " + (i + 1) + " is not valid JSON.");
      }

      if (!isPlainObject(parsed)) {
        throw new Error("Line " + (i + 1) + " must be a JSON object.");
      }

      if (typeof parsed.trace !== "string" || !parsed.trace) {
        throw new Error("Line " + (i + 1) + " is missing a trace id.");
      }
      if (typeof parsed.span !== "string" || !parsed.span) {
        throw new Error("Line " + (i + 1) + " is missing a span id.");
      }
      if (typeof parsed.service !== "string" || !parsed.service) {
        throw new Error("Line " + (i + 1) + " is missing a service name.");
      }
      if (!Number.isInteger(parsed.at_ms) || parsed.at_ms < 0) {
        throw new Error("Line " + (i + 1) + " needs a non-negative integer at_ms.");
      }
      if (!Number.isInteger(parsed.duration_ms) || parsed.duration_ms < 0) {
        throw new Error("Line " + (i + 1) + " needs a non-negative integer duration_ms.");
      }
      if (parsed.status !== "ok" && parsed.status !== "error" && parsed.status !== "unset") {
        throw new Error("Line " + (i + 1) + " has an unsupported status.");
      }
      if (
        parsed.parent != null &&
        (typeof parsed.parent !== "string" || !parsed.parent)
      ) {
        throw new Error("Line " + (i + 1) + " has an invalid parent.");
      }

      records.push({
        line: i + 1,
        raw: parsed,
        trace: parsed.trace,
        span: parsed.span,
        parent: parsed.parent == null ? null : parsed.parent,
        service: parsed.service,
        at_ms: parsed.at_ms,
        duration_ms: parsed.duration_ms,
        status: parsed.status,
      });
    }

    if (!records.length) {
      throw new Error("Paste at least one JSONL record.");
    }

    return records;
  }

  function collectStrippedKeys(records) {
    var keys = {};
    records.forEach(function (record) {
      Object.keys(record.raw).forEach(function (key) {
        if (!ALLOWED_KEYS[key]) {
          keys[key] = true;
        }
      });
    });
    return Object.keys(keys).sort();
  }

  function defaultFocusLine(records) {
    var i;
    for (i = 0; i < records.length; i += 1) {
      if (records[i].status === "error") {
        return records[i].line;
      }
    }
    return records[0].line;
  }

  function findRecordByLine(records, line) {
    var i;
    for (i = 0; i < records.length; i += 1) {
      if (records[i].line === line) {
        return records[i];
      }
    }
    return null;
  }

  function quantizeStart(relativeMs, quantum) {
    return Math.floor(relativeMs / quantum) * quantum;
  }

  function quantizeDuration(durationMs, quantum) {
    return Math.ceil(durationMs / quantum) * quantum;
  }

  function projectTimeline(records, focusLine, quantum) {
    if (quantum !== 1 && quantum !== 10 && quantum !== 100) {
      throw new Error("Quantization must be 1, 10, or 100 ms.");
    }

    var focus = findRecordByLine(records, focusLine);
    if (!focus) {
      throw new Error("Focus line " + focusLine + " is not a parsed record.");
    }

    var focused = records
      .filter(function (record) {
        return record.trace === focus.trace;
      })
      .slice()
      .sort(function (a, b) {
        if (a.at_ms !== b.at_ms) {
          return a.at_ms - b.at_ms;
        }
        return a.line - b.line;
      });

    var origin = focused.reduce(function (min, record) {
      return Math.min(min, record.at_ms);
    }, focused[0].at_ms);

    var serviceIds = {};
    var nextService = 1;
    var spanIds = {};
    focused.forEach(function (record, index) {
      spanIds[record.span] = index + 1;
      if (!serviceIds[record.service]) {
        serviceIds[record.service] = nextService;
        nextService += 1;
      }
    });

    var spans = focused.map(function (record) {
      var parentId = 0;
      if (record.parent) {
        parentId = spanIds[record.parent] || -1;
      }
      var relative = record.at_ms - origin;
      return {
        id: spanIds[record.span],
        parent: parentId,
        service: "S" + serviceIds[record.service],
        start_ms: quantizeStart(relative, quantum),
        duration_ms: quantizeDuration(record.duration_ms, quantum),
        status: record.status,
        source_line: record.line,
      };
    });

    var dropped = records.length - focused.length;
    var horizon = spans.reduce(function (max, span) {
      return Math.max(max, span.start_ms + span.duration_ms);
    }, 0);

    return {
      quantum_ms: quantum,
      focus_line: focus.line,
      request_span_count: spans.length,
      dropped_other_request_lines: dropped,
      stripped_keys: collectStrippedKeys(records),
      horizon_ms: horizon,
      spans: spans,
    };
  }

  function outputContainsSensitiveLeak(projection, records) {
    var serialized = JSON.stringify(projection);
    var leaked = [];
    records.forEach(function (record) {
      Object.keys(record.raw).forEach(function (key) {
        if (ALLOWED_KEYS[key]) {
          return;
        }
        var value = record.raw[key];
        if (typeof value === "string" && value && serialized.indexOf(value) !== -1) {
          leaked.push(key);
        }
      });
      if (serialized.indexOf(record.trace) !== -1 || serialized.indexOf(record.service) !== -1) {
        leaked.push("identity");
      }
    });
    return leaked;
  }

  var api = {
    SAMPLE_LOG: SAMPLE_LOG,
    parseJsonl: parseJsonl,
    collectStrippedKeys: collectStrippedKeys,
    defaultFocusLine: defaultFocusLine,
    projectTimeline: projectTimeline,
    outputContainsSensitiveLeak: outputContainsSensitiveLeak,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.LogLoomSandbox = api;

  if (typeof document === "undefined") {
    return;
  }

  var navToggle = document.querySelector(".nav-toggle");
  var nav = document.getElementById("site-nav");
  var rawLog = document.getElementById("raw-log");
  var focusSelect = document.getElementById("focus-line");
  var generateBtn = document.getElementById("generate-btn");
  var output = document.getElementById("sandbox-output");
  var statusEl = document.getElementById("sandbox-status");

  function selectedQuantum() {
    var checked = document.querySelector('input[name="quantum"]:checked');
    return checked ? Number(checked.value) : 10;
  }

  function refreshFocusOptions() {
    var previous = focusSelect.value;
    focusSelect.innerHTML = "";
    try {
      var records = parseJsonl(rawLog.value);
      records.forEach(function (record) {
        var option = document.createElement("option");
        option.value = String(record.line);
        option.textContent = "Line " + record.line + " · " + record.status;
        focusSelect.appendChild(option);
      });
      var fallback = String(defaultFocusLine(records));
      var hasPrevious = Array.prototype.some.call(focusSelect.options, function (option) {
        return option.value === previous;
      });
      focusSelect.value = hasPrevious ? previous : fallback;
    } catch (error) {
      var empty = document.createElement("option");
      empty.value = "";
      empty.textContent = "Fix the JSONL input";
      focusSelect.appendChild(empty);
    }
  }

  function renderError(message) {
    statusEl.textContent = message;
    output.innerHTML = "";
    var error = document.createElement("p");
    error.className = "error-state";
    error.textContent = message;
    output.appendChild(error);
  }

  function renderProjection(projection) {
    var leaksNote =
      projection.stripped_keys.length > 0
        ? "Stripped keys: " + projection.stripped_keys.join(", ") + "."
        : "No extra keys were present on the input records.";

    var spanLabel = projection.request_span_count === 1 ? "span" : "spans";
    var lineLabel = projection.dropped_other_request_lines === 1 ? "line" : "lines";
    statusEl.textContent =
      "Projected " +
      projection.request_span_count +
      " " +
      spanLabel +
      " at " +
      projection.quantum_ms +
      " ms. Dropped " +
      projection.dropped_other_request_lines +
      " " +
      lineLabel +
      " from other requests.";

    output.innerHTML = "";

    var summary = document.createElement("div");
    summary.className = "summary-row";
    [
      "Quantum " + projection.quantum_ms + " ms",
      projection.request_span_count + (projection.request_span_count === 1 ? " span" : " spans"),
      projection.dropped_other_request_lines +
        (projection.dropped_other_request_lines === 1
          ? " other-request line dropped"
          : " other-request lines dropped"),
      "Focus line " + projection.focus_line,
    ].forEach(function (label) {
      var pill = document.createElement("span");
      pill.className = "summary-pill";
      pill.textContent = label;
      summary.appendChild(pill);
    });
    output.appendChild(summary);

    var stripped = document.createElement("p");
    stripped.className = "stripped-keys";
    stripped.textContent = leaksNote + " Service names and trace ids are replaced with local aliases.";
    output.appendChild(stripped);

    var waterfall = document.createElement("div");
    waterfall.className = "waterfall";
    projection.spans.forEach(function (span) {
      var row = document.createElement("div");
      row.className = "span-row";

      var meta = document.createElement("div");
      meta.className = "span-meta";
      var title = document.createElement("strong");
      title.textContent = "#" + span.id + " · " + span.service;
      var detail = document.createElement("span");
      detail.textContent =
        span.status +
        " · parent " +
        span.parent +
        " · " +
        span.start_ms +
        "–" +
        (span.start_ms + span.duration_ms) +
        " ms";
      meta.appendChild(title);
      meta.appendChild(detail);

      var track = document.createElement("div");
      track.className = "span-track";
      var bar = document.createElement("div");
      bar.className = "span-bar " + span.status;
      var horizon = Math.max(projection.horizon_ms, 1);
      bar.style.left = (span.start_ms / horizon) * 100 + "%";
      bar.style.width = Math.max((span.duration_ms / horizon) * 100, 1.5) + "%";
      track.appendChild(bar);

      row.appendChild(meta);
      row.appendChild(track);
      waterfall.appendChild(row);
    });
    output.appendChild(waterfall);

    var table = document.createElement("table");
    table.className = "timeline-table";
    table.innerHTML =
      "<thead><tr><th>Span</th><th>Service</th><th>Parent</th><th>Start</th><th>Duration</th><th>Status</th></tr></thead>";
    var tbody = document.createElement("tbody");
    projection.spans.forEach(function (span) {
      var tr = document.createElement("tr");
      tr.innerHTML =
        "<td>#" +
        span.id +
        "</td><td>" +
        span.service +
        "</td><td>" +
        span.parent +
        "</td><td>" +
        span.start_ms +
        " ms</td><td>" +
        span.duration_ms +
        " ms</td><td class=\"status-" +
        span.status +
        "\">" +
        span.status +
        "</td>";
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    output.appendChild(table);

    var exportBlock = document.createElement("pre");
    exportBlock.className = "export-json";
    exportBlock.textContent = JSON.stringify(
      {
        quantum_ms: projection.quantum_ms,
        spans: projection.spans.map(function (span) {
          return {
            id: span.id,
            parent: span.parent,
            service: span.service,
            start_ms: span.start_ms,
            duration_ms: span.duration_ms,
            status: span.status,
          };
        }),
      },
      null,
      2
    );
    output.appendChild(exportBlock);
  }

  function generateTimeline() {
    try {
      var records = parseJsonl(rawLog.value);
      var focusLine = Number(focusSelect.value || defaultFocusLine(records));
      var projection = projectTimeline(records, focusLine, selectedQuantum());
      var leaks = outputContainsSensitiveLeak(projection, records);
      if (leaks.length) {
        throw new Error("Sanitization check failed; sensitive values remained in the projection.");
      }
      renderProjection(projection);
    } catch (error) {
      renderError(error.message || "Unable to generate the timeline.");
    }
  }

  if (navToggle && nav) {
    navToggle.addEventListener("click", function () {
      var open = nav.classList.toggle("is-open");
      navToggle.setAttribute("aria-expanded", open ? "true" : "false");
    });
    nav.querySelectorAll("a").forEach(function (link) {
      link.addEventListener("click", function () {
        nav.classList.remove("is-open");
        navToggle.setAttribute("aria-expanded", "false");
      });
    });
  }

  if (rawLog && focusSelect && generateBtn && output && statusEl) {
    rawLog.value = SAMPLE_LOG;
    refreshFocusOptions();
    rawLog.addEventListener("input", refreshFocusOptions);
    generateBtn.addEventListener("click", generateTimeline);
    document.querySelectorAll('input[name="quantum"]').forEach(function (input) {
      input.addEventListener("change", function () {
        if (output.querySelector(".waterfall")) {
          generateTimeline();
        }
      });
    });
    generateTimeline();
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
