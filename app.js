(() => {
  "use strict";

  const PREVIEW_ROW_LIMIT = 200;
  const BLANK_TOKENS = new Set(["", "na", "n/a", "null", "none", "-", "--", "#n/a", "nan"]);

  const state = {
    workbook: null,
    fileName: null,
    sheetName: null,
    rawRows: null,
    cleanedRows: null,
    cleanedHeaders: null,
    columnTypes: null,
  };

  const $ = (id) => document.getElementById(id);

  const els = {
    dropZone: $("drop-zone"),
    fileInput: $("file-input"),
    browseBtn: $("browse-btn"),
    workspace: $("workspace"),
    fileName: $("file-name"),
    sheetInfo: $("sheet-info"),
    sheetSelect: $("sheet-select"),
    resetBtn: $("reset-btn"),
    loadOtherBtn: $("load-other-btn"),
    exportCsv: $("export-csv"),
    exportXlsx: $("export-xlsx"),
    preview: $("preview"),
    previewInfo: $("preview-info"),
    stats: $("stats"),
    ops: {
      promoteHeader: $("op-promote-header"),
      normalizeHeaders: $("op-normalize-headers"),
      dropEmptyRows: $("op-drop-empty-rows"),
      dropEmptyCols: $("op-drop-empty-cols"),
      dedupe: $("op-dedupe"),
      trim: $("op-trim"),
      blanks: $("op-blanks"),
      coerceNumbers: $("op-coerce-numbers"),
      coerceDates: $("op-coerce-dates"),
      coerceBools: $("op-coerce-bools"),
      fill: $("op-fill"),
    },
  };

  // ─── File loading ─────────────────────────────────────────────────
  function bindDropZone() {
    els.dropZone.addEventListener("click", () => els.fileInput.click());
    els.browseBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      els.fileInput.click();
    });
    els.fileInput.addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) loadFile(file);
      els.fileInput.value = "";
    });

    ["dragenter", "dragover"].forEach((ev) => {
      els.dropZone.addEventListener(ev, (e) => {
        e.preventDefault();
        els.dropZone.classList.add("dragover");
      });
    });
    ["dragleave", "drop"].forEach((ev) => {
      els.dropZone.addEventListener(ev, (e) => {
        e.preventDefault();
        els.dropZone.classList.remove("dragover");
      });
    });
    els.dropZone.addEventListener("drop", (e) => {
      const file = e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) loadFile(file);
    });
  }

  async function loadFile(file) {
    state.fileName = file.name;
    const buf = await file.arrayBuffer();
    let wb;
    try {
      wb = XLSX.read(buf, { type: "array", cellDates: true, cellNF: false });
    } catch (err) {
      alert("Could not read that file: " + err.message);
      return;
    }
    state.workbook = wb;
    populateSheetSelector(wb);
    selectSheet(wb.SheetNames[0]);
    showWorkspace();
  }

  function populateSheetSelector(wb) {
    const sel = els.sheetSelect;
    sel.innerHTML = "";
    wb.SheetNames.forEach((name) => {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = name;
      sel.appendChild(opt);
    });
    sel.classList.toggle("hidden", wb.SheetNames.length <= 1);
    sel.onchange = () => selectSheet(sel.value);
  }

  function selectSheet(name) {
    state.sheetName = name;
    const ws = state.workbook.Sheets[name];
    state.rawRows = XLSX.utils.sheet_to_json(ws, {
      header: 1,
      defval: "",
      blankrows: true,
      raw: true,
    });
    autoDetectHeader();
    runPipeline();
  }

  function autoDetectHeader() {
    if (!state.rawRows || state.rawRows.length < 2) return;
    const first = state.rawRows[0] || [];
    const rest = state.rawRows.slice(1, 20);
    const firstHasText = first.some((v) => typeof v === "string" && v.trim().length > 0);
    const firstHasNoNumbers = first.every((v) => typeof v !== "number");
    const restHasNumbers = rest.some((r) =>
      r.some((v) => typeof v === "number" || (typeof v === "string" && /^-?\d/.test(v.trim())))
    );
    els.ops.promoteHeader.checked = !!(firstHasText && firstHasNoNumbers && restHasNumbers);
  }

  function showWorkspace() {
    els.dropZone.classList.add("hidden");
    els.workspace.classList.remove("hidden");
    els.fileName.textContent = state.fileName;
    els.sheetInfo.textContent = state.workbook.SheetNames.length > 1 ? "" : `· sheet: ${state.sheetName}`;
  }

  // ─── Cleaning pipeline ────────────────────────────────────────────
  function runPipeline() {
    if (!state.rawRows) return;
    const ops = readOps();
    const original = state.rawRows.map((r) => r.slice());

    let rows = original.map((r) => r.slice());

    // Step 1: derive headers
    let headers;
    if (ops.promoteHeader && rows.length > 0) {
      headers = rows.shift().map((h) => (h == null ? "" : String(h)));
    } else {
      const width = rows.reduce((m, r) => Math.max(m, r.length), 0);
      headers = Array.from({ length: width }, (_, i) => `column_${i + 1}`);
    }

    // Pad rows to header width
    const width = Math.max(headers.length, rows.reduce((m, r) => Math.max(m, r.length), 0));
    headers = padTo(headers, width, "");
    rows = rows.map((r) => padTo(r, width, ""));

    // Step 2: trim & normalize blanks at the cell level
    if (ops.trim || ops.blanks) {
      rows = rows.map((r) => r.map((v) => cleanCell(v, ops)));
    }

    // Step 3: drop empty rows
    if (ops.dropEmptyRows) {
      rows = rows.filter((r) => r.some((v) => !isBlank(v)));
    }

    // Step 4: drop empty columns
    if (ops.dropEmptyCols) {
      const keep = [];
      for (let c = 0; c < width; c++) {
        const headerBlank = isBlank(headers[c]);
        const colBlank = rows.every((r) => isBlank(r[c]));
        if (!(headerBlank && colBlank)) keep.push(c);
      }
      headers = keep.map((c) => headers[c]);
      rows = rows.map((r) => keep.map((c) => r[c]));
    }

    // Step 5: normalize header names
    if (ops.normalizeHeaders) {
      headers = normalizeHeaders(headers);
    }

    // Step 6: detect column types & coerce
    const types = headers.map(() => "string");
    const colCount = headers.length;

    for (let c = 0; c < colCount; c++) {
      const samples = rows.map((r) => r[c]).filter((v) => !isBlank(v));
      if (samples.length === 0) continue;

      if (ops.coerceBools && samples.every(isBoolLike)) {
        types[c] = "bool";
        for (const r of rows) if (!isBlank(r[c])) r[c] = toBool(r[c]);
        continue;
      }
      if (ops.coerceNumbers && samples.every(isNumberLike)) {
        types[c] = "number";
        for (const r of rows) if (!isBlank(r[c])) r[c] = toNumber(r[c]);
        continue;
      }
      if (ops.coerceDates && samples.every(isDateLike)) {
        types[c] = "date";
        for (const r of rows) if (!isBlank(r[c])) r[c] = toIsoDate(r[c]);
        continue;
      }
    }

    // Step 7: dedupe
    if (ops.dedupe) {
      const seen = new Set();
      rows = rows.filter((r) => {
        const key = JSON.stringify(r);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }

    // Step 8: fill blanks
    if (ops.fill && ops.fill !== "none") {
      rows = applyFill(rows, types, ops.fill);
    }

    state.cleanedHeaders = headers;
    state.cleanedRows = rows;
    state.columnTypes = types;

    renderPreview();
    renderStats(original, rows, headers);
  }

  function readOps() {
    return {
      promoteHeader: els.ops.promoteHeader.checked,
      normalizeHeaders: els.ops.normalizeHeaders.checked,
      dropEmptyRows: els.ops.dropEmptyRows.checked,
      dropEmptyCols: els.ops.dropEmptyCols.checked,
      dedupe: els.ops.dedupe.checked,
      trim: els.ops.trim.checked,
      blanks: els.ops.blanks.checked,
      coerceNumbers: els.ops.coerceNumbers.checked,
      coerceDates: els.ops.coerceDates.checked,
      coerceBools: els.ops.coerceBools.checked,
      fill: els.ops.fill.value,
    };
  }

  function padTo(arr, n, val) {
    const out = arr.slice();
    while (out.length < n) out.push(val);
    return out;
  }

  function cleanCell(v, ops) {
    if (v instanceof Date) return v;
    if (typeof v !== "string") return v;
    let s = v;
    if (ops.trim) {
      s = s.replace(/\s+/g, " ").trim();
    }
    if (ops.blanks && BLANK_TOKENS.has(s.toLowerCase())) {
      s = "";
    }
    return s;
  }

  function isBlank(v) {
    if (v == null) return true;
    if (typeof v === "string") return v.length === 0;
    return false;
  }

  function normalizeHeaders(headers) {
    const seen = new Map();
    return headers.map((h, i) => {
      let s = (h == null ? "" : String(h)).trim().toLowerCase();
      s = s.replace(/[^\w\s]+/g, " ").replace(/\s+/g, "_").replace(/^_+|_+$/g, "");
      if (!s) s = `column_${i + 1}`;
      const n = seen.get(s) || 0;
      seen.set(s, n + 1);
      return n === 0 ? s : `${s}_${n + 1}`;
    });
  }

  // ─── Type detection ───────────────────────────────────────────────
  const NUMBER_RE = /^-?\$?\s*\d{1,3}(,\d{3})*(\.\d+)?\s*%?$|^-?\$?\s*\d+(\.\d+)?\s*%?$/;

  function isNumberLike(v) {
    if (typeof v === "number") return Number.isFinite(v);
    if (typeof v !== "string") return false;
    return NUMBER_RE.test(v.trim());
  }

  function toNumber(v) {
    if (typeof v === "number") return v;
    let s = String(v).trim();
    const isPercent = s.endsWith("%");
    s = s.replace(/[$,\s%]/g, "");
    const n = parseFloat(s);
    if (!Number.isFinite(n)) return v;
    return isPercent ? n / 100 : n;
  }

  const BOOL_TRUE = new Set(["true", "yes", "y", "1", "t"]);
  const BOOL_FALSE = new Set(["false", "no", "n", "0", "f"]);

  function isBoolLike(v) {
    if (typeof v === "boolean") return true;
    if (typeof v === "number") return v === 0 || v === 1;
    if (typeof v !== "string") return false;
    const s = v.trim().toLowerCase();
    return BOOL_TRUE.has(s) || BOOL_FALSE.has(s);
  }

  function toBool(v) {
    if (typeof v === "boolean") return v;
    if (typeof v === "number") return v !== 0;
    const s = String(v).trim().toLowerCase();
    if (BOOL_TRUE.has(s)) return true;
    if (BOOL_FALSE.has(s)) return false;
    return v;
  }

  function isDateLike(v) {
    if (v instanceof Date) return !isNaN(v.getTime());
    if (typeof v !== "string") return false;
    return parseLooseDate(v) != null;
  }

  function toIsoDate(v) {
    const d = v instanceof Date ? v : parseLooseDate(v);
    if (!d || isNaN(d.getTime())) return v;
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function parseLooseDate(s) {
    const str = String(s).trim();
    if (!str) return null;
    // ISO YYYY-MM-DD
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(str);
    if (m) return mkDate(+m[1], +m[2], +m[3]);
    // M/D/YYYY or D/M/YYYY — assume US M/D/YYYY when month <= 12
    m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/.exec(str);
    if (m) {
      let a = +m[1], b = +m[2], y = +m[3];
      if (y < 100) y += 2000;
      const mo = a <= 12 ? a : b;
      const d = a <= 12 ? b : a;
      return mkDate(y, mo, d);
    }
    // Fallback Date.parse for things like "Jan 5, 2024"
    const t = Date.parse(str);
    if (!isNaN(t)) {
      const d = new Date(t);
      // Reject obviously-not-a-date passes (e.g. plain integers)
      if (/[a-zA-Z]/.test(str) || str.includes("-") || str.includes("/")) return d;
    }
    return null;
  }

  function mkDate(y, m, d) {
    const date = new Date(y, m - 1, d);
    return isNaN(date.getTime()) ? null : date;
  }

  // ─── Fill blanks ──────────────────────────────────────────────────
  function applyFill(rows, types, mode) {
    const colCount = types.length;
    if (mode === "forward") {
      const prev = new Array(colCount);
      return rows.map((r) => r.map((v, c) => {
        if (isBlank(v)) return prev[c] == null ? v : prev[c];
        prev[c] = v;
        return v;
      }));
    }
    return rows.map((r) => r.map((v, c) => {
      if (!isBlank(v)) return v;
      if (mode === "empty") return "";
      if (mode === "zero" && types[c] === "number") return 0;
      return v;
    }));
  }

  // ─── Preview ──────────────────────────────────────────────────────
  function renderPreview() {
    const headers = state.cleanedHeaders || [];
    const rows = state.cleanedRows || [];
    const types = state.columnTypes || [];

    const shown = rows.slice(0, PREVIEW_ROW_LIMIT);
    const table = document.createElement("table");

    const thead = document.createElement("thead");
    const tr = document.createElement("tr");
    headers.forEach((h, i) => {
      const th = document.createElement("th");
      th.textContent = h;
      th.title = `${h} · ${types[i] || "string"}`;
      tr.appendChild(th);
    });
    thead.appendChild(tr);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    shown.forEach((r) => {
      const row = document.createElement("tr");
      for (let c = 0; c < headers.length; c++) {
        const td = document.createElement("td");
        const v = r[c];
        if (isBlank(v)) {
          td.textContent = "—";
          td.classList.add("blank");
        } else if (typeof v === "number") {
          td.textContent = formatNumber(v);
          td.classList.add("num");
        } else if (v instanceof Date) {
          td.textContent = toIsoDate(v);
        } else if (typeof v === "boolean") {
          td.textContent = v ? "true" : "false";
        } else {
          td.textContent = String(v);
        }
        row.appendChild(td);
      }
      tbody.appendChild(row);
    });
    table.appendChild(tbody);

    els.preview.innerHTML = "";
    els.preview.appendChild(table);
    els.previewInfo.textContent =
      rows.length > shown.length
        ? `Showing first ${shown.length.toLocaleString()} of ${rows.length.toLocaleString()} rows`
        : `${rows.length.toLocaleString()} rows`;
  }

  function formatNumber(n) {
    if (Number.isInteger(n)) return n.toLocaleString();
    return n.toLocaleString(undefined, { maximumFractionDigits: 6 });
  }

  function renderStats(originalRows, cleanedRows, cleanedHeaders) {
    const origRowCount = originalRows.length;
    const origColCount = originalRows.reduce((m, r) => Math.max(m, r.length), 0);
    const cleanRowCount = cleanedRows.length;
    const cleanColCount = cleanedHeaders.length;

    const blanksBefore = countBlanks(originalRows);
    const blanksAfter = countBlanks(cleanedRows);

    els.stats.innerHTML = "";
    addStat("Rows", `${origRowCount.toLocaleString()} → ${cleanRowCount.toLocaleString()}`);
    addStat("Columns", `${origColCount.toLocaleString()} → ${cleanColCount.toLocaleString()}`);
    addStat("Blank cells", `${blanksBefore.toLocaleString()} → ${blanksAfter.toLocaleString()}`);
  }

  function addStat(label, value) {
    const row = document.createElement("div");
    row.className = "stat-row";
    const l = document.createElement("span");
    l.textContent = label;
    const v = document.createElement("span");
    v.textContent = value;
    row.appendChild(l);
    row.appendChild(v);
    els.stats.appendChild(row);
  }

  function countBlanks(rows) {
    let n = 0;
    for (const r of rows) for (const v of r) if (isBlank(v)) n++;
    return n;
  }

  // ─── Export ───────────────────────────────────────────────────────
  function buildAOA() {
    const headers = state.cleanedHeaders || [];
    const rows = state.cleanedRows || [];
    return [headers].concat(rows);
  }

  function exportCSV() {
    const aoa = buildAOA();
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const csv = XLSX.utils.sheet_to_csv(ws);
    download(csv, suggestedName("csv"), "text/csv;charset=utf-8");
  }

  function exportXLSX() {
    const aoa = buildAOA();
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, state.sheetName || "Sheet1");
    XLSX.writeFile(wb, suggestedName("xlsx"));
  }

  function suggestedName(ext) {
    const base = (state.fileName || "spreadsheet").replace(/\.[^.]+$/, "");
    return `${base}.cleaned.${ext}`;
  }

  function download(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // ─── Wiring ───────────────────────────────────────────────────────
  function bindOps() {
    Object.values(els.ops).forEach((el) => {
      const ev = el.tagName === "SELECT" ? "change" : "change";
      el.addEventListener(ev, runPipeline);
    });
  }

  function resetOps() {
    els.ops.promoteHeader.checked = false;
    els.ops.normalizeHeaders.checked = true;
    els.ops.dropEmptyRows.checked = true;
    els.ops.dropEmptyCols.checked = true;
    els.ops.dedupe.checked = false;
    els.ops.trim.checked = true;
    els.ops.blanks.checked = true;
    els.ops.coerceNumbers.checked = true;
    els.ops.coerceDates.checked = false;
    els.ops.coerceBools.checked = false;
    els.ops.fill.value = "none";
  }

  function init() {
    bindDropZone();
    bindOps();
    // First-row-as-header is usually correct, but enabling it by default
    // would silently consume real data when it isn't. Auto-detect instead.
    els.ops.promoteHeader.checked = false;

    els.resetBtn.addEventListener("click", () => {
      resetOps();
      runPipeline();
    });
    els.loadOtherBtn.addEventListener("click", () => {
      els.fileInput.click();
    });
    els.exportCsv.addEventListener("click", exportCSV);
    els.exportXlsx.addEventListener("click", exportXLSX);
  }

  init();
})();
