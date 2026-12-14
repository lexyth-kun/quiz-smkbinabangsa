/* ============================================================================
 * SMK BINA BANGSA — OFFICIAL STYLED EXCEL (.XLSX) REPORT EXPORTER
 * Zero-dependency pure-JS OOXML SpreadsheetML (.xlsx) generator
 * Follows official school format (FORMAT PENILAIAN + WALI KELAS + DAFTAR ABSENSI)
 * Compatible with Microsoft Excel, Google Sheets, LibreOffice Calc & WPS Office
 * ============================================================================ */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.DKVExcelExporter = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // ==========================================================================
  // 1. LOW-LEVEL BINARY & ZIP WRITER (PKZIP 2.0 STORE + IEEE 802.3 CRC-32)
  // ==========================================================================
  const CRC_TABLE = (() => {
    const tbl = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      tbl[i] = c >>> 0;
    }
    return tbl;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function encodeUtf8(str) {
    if (typeof TextEncoder !== "undefined") {
      return new TextEncoder().encode(String(str));
    }
    const s = unescape(encodeURIComponent(String(str)));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  function getDosDateTime(date) {
    const d = date instanceof Date ? date : new Date();
    const year = Math.max(1980, d.getFullYear());
    const dosTime = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f);
    const dosDate = (((year - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
    return { dosTime, dosDate };
  }

  function buildZipBytes(entries) {
    const { dosTime, dosDate } = getDosDateTime(new Date());
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (let i = 0; i < entries.length; i++) {
      const nameBytes = encodeUtf8(entries[i].name);
      const dataBytes = entries[i].data instanceof Uint8Array
        ? entries[i].data
        : encodeUtf8(entries[i].data);
      const crc = crc32(dataBytes);
      const size = dataBytes.length;

      // Local File Header (30 bytes + name)
      const lfh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lfh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);           // version needed: 2.0
      lv.setUint16(6, 0x0800, true);       // UTF-8 filename flag
      lv.setUint16(8, 0, true);            // compression: STORE (0)
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      lfh.set(nameBytes, 30);

      localParts.push(lfh, dataBytes);

      // Central Directory Header (46 bytes + name)
      const cdh = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(cdh.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);           // version made by
      cv.setUint16(6, 20, true);           // version needed
      cv.setUint16(8, 0x0800, true);       // UTF-8 flag
      cv.setUint16(10, 0, true);           // STORE
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      cdh.set(nameBytes, 46);

      centralParts.push(cdh);
      offset += lfh.length + dataBytes.length;
    }

    const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    const totalLen = offset + centralSize + eocd.length;
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (let i = 0; i < localParts.length; i++) {
      out.set(localParts[i], pos);
      pos += localParts[i].length;
    }
    for (let i = 0; i < centralParts.length; i++) {
      out.set(centralParts[i], pos);
      pos += centralParts[i].length;
    }
    out.set(eocd, pos);
    return out;
  }

  // ==========================================================================
  // 2. OOXML UTILITIES
  // ==========================================================================
  function xmlEsc(str) {
    return String(str == null ? "" : str)
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  function colLetter(n) {
    let num = Number(n);
    let res = "";
    while (num > 0) {
      const rem = (num - 1) % 26;
      res = String.fromCharCode(65 + rem) + res;
      num = Math.floor((num - 1) / 26);
    }
    return res || "A";
  }

  function cellRef(r, c) {
    return colLetter(c) + String(r);
  }

  function sanitizeSheetName(raw, usedSet) {
    let base = String(raw || "Sheet")
      .replace(/[\\/*?:[\]]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^'+|'+$/g, "");
    if (!base) base = "Sheet";
    if (base.length > 31) base = base.slice(0, 31).trim();
    let cand = base;
    let suffix = 2;
    while (usedSet && usedSet.has(cand.toLowerCase())) {
      const tag = " (" + suffix + ")";
      cand = base.slice(0, Math.max(1, 31 - tag.length)) + tag;
      suffix++;
    }
    if (usedSet) usedSet.add(cand.toLowerCase());
    return cand;
  }

  function formatIndonesianDate(d) {
    const dt = d instanceof Date ? d : new Date();
    const months = [
      "Januari", "Februari", "Maret", "April", "Mei", "Juni",
      "Juli", "Agustus", "September", "Oktober", "November", "Desember"
    ];
    return `${dt.getDate()} ${months[dt.getMonth()]} ${dt.getFullYear()}`;
  }

  function formatClassDotLabel(cls) {
    const s = String(cls || "").trim();
    return s.replace(/^(X|XI|XII)\s+([A-Z]+)\s+(\d+)$/i, "$1 $2. $3");
  }

  function quoteSheetForFormula(sheetName) {
    return "'" + String(sheetName || "Sheet1").replace(/'/g, "''") + "'";
  }

  function safeFilename(str) {
    return String(str || "Laporan")
      .replace(/[^A-Za-z0-9._-]+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_|_$/g, "");
  }

  // ==========================================================================
  // 3. OOXML STYLE REGISTRY (FONTS, FILLS, BORDERS, NUMFMTS, CELLXFS)
  // ==========================================================================
  const BUILTIN_NUMFMTS = {
    "General": 0,
    "0": 1,
    "0.00": 2,
    "#,##0": 3,
    "0%": 9,
    "0.00%": 10,
    "@": 49
  };

  function createStyleRegistry() {
    const fonts = [];
    const fontMap = new Map();
    const fills = [];
    const fillMap = new Map();
    const borders = [];
    const borderMap = new Map();
    const customNumFmts = [];
    const numFmtMap = new Map();
    const xfs = [];
    const xfMap = new Map();

    // Mandatory OOXML default entries
    function addFont(spec) {
      const f = Object.assign({ name: "Calibri", size: 11, bold: false, italic: false, underline: false, color: "0F172A" }, spec || {});
      const key = JSON.stringify(f);
      if (fontMap.has(key)) return fontMap.get(key);
      const id = fonts.length;
      fonts.push(f);
      fontMap.set(key, id);
      return id;
    }

    // Fill 0 = none, Fill 1 = gray125 (MANDATORY in Excel!)
    fills.push({ type: "none" });
    fillMap.set("none", 0);
    fills.push({ type: "gray125" });
    fillMap.set("gray125", 1);

    function addFill(hexRgb) {
      if (!hexRgb) return 0;
      const clean = String(hexRgb).replace(/^#/, "").toUpperCase();
      const rgb = clean.length === 6 ? ("FF" + clean) : clean;
      if (fillMap.has(rgb)) return fillMap.get(rgb);
      const id = fills.length;
      fills.push({ type: "solid", rgb });
      fillMap.set(rgb, id);
      return id;
    }

    function normalizeBorderSide(side) {
      if (!side) return null;
      if (typeof side === "string") return { style: side, color: "334155" };
      const col = String(side.color || "334155").replace(/^#/, "").toUpperCase();
      return { style: side.style || "thin", color: col.length === 6 ? col : "334155" };
    }

    function addBorder(spec) {
      let b = { left: null, right: null, top: null, bottom: null };
      if (spec === "thin") {
        b = {
          left: { style: "thin", color: "475569" },
          right: { style: "thin", color: "475569" },
          top: { style: "thin", color: "475569" },
          bottom: { style: "thin", color: "475569" }
        };
      } else if (spec === "thinBlack") {
        b = {
          left: { style: "thin", color: "1E293B" },
          right: { style: "thin", color: "1E293B" },
          top: { style: "thin", color: "1E293B" },
          bottom: { style: "thin", color: "1E293B" }
        };
      } else if (spec === "mediumHeader") {
        b = {
          left: { style: "thin", color: "1E293B" },
          right: { style: "thin", color: "1E293B" },
          top: { style: "medium", color: "1E293B" },
          bottom: { style: "medium", color: "1E293B" }
        };
      } else if (spec === "totalRow") {
        b = {
          left: { style: "thin", color: "1E293B" },
          right: { style: "thin", color: "1E293B" },
          top: { style: "medium", color: "1E293B" },
          bottom: { style: "double", color: "1E293B" }
        };
      } else if (spec && typeof spec === "object") {
        b = {
          left: normalizeBorderSide(spec.left),
          right: normalizeBorderSide(spec.right),
          top: normalizeBorderSide(spec.top),
          bottom: normalizeBorderSide(spec.bottom)
        };
      }
      const key = JSON.stringify(b);
      if (borderMap.has(key)) return borderMap.get(key);
      const id = borders.length;
      borders.push(b);
      borderMap.set(key, id);
      return id;
    }

    function addNumFmt(code) {
      if (!code || code === "General") return 0;
      if (Object.prototype.hasOwnProperty.call(BUILTIN_NUMFMTS, code)) {
        return BUILTIN_NUMFMTS[code];
      }
      if (numFmtMap.has(code)) return numFmtMap.get(code);
      const id = 164 + customNumFmts.length;
      customNumFmts.push({ id, code });
      numFmtMap.set(code, id);
      return id;
    }

    // Seed defaults at index 0
    addFont({ name: "Calibri", size: 11, color: "0F172A" });
    addBorder(null);
    xfs.push({ fontId: 0, fillId: 0, borderId: 0, numFmtId: 0, align: null });
    xfMap.set("DEFAULT", 0);

    function register(spec) {
      const s = spec || {};
      const fontId = addFont(s.font);
      const fillId = addFill(s.fill);
      const borderId = addBorder(s.border);
      const numFmtId = addNumFmt(s.numFmt);
      const align = s.align ? {
        h: s.align.h || null,
        v: s.align.v || "center",
        wrap: !!s.align.wrap,
        rot: Number.isFinite(s.align.rot) ? s.align.rot : null,
        indent: Number.isFinite(s.align.indent) ? s.align.indent : null
      } : null;

      const obj = { fontId, fillId, borderId, numFmtId, align };
      const key = JSON.stringify(obj);
      if (xfMap.has(key)) return xfMap.get(key);
      const id = xfs.length;
      xfs.push(obj);
      xfMap.set(key, id);
      return id;
    }

    function toXml() {
      const numFmtsXml = customNumFmts.length
        ? `<numFmts count="${customNumFmts.length}">` +
          customNumFmts.map(nf => `<numFmt numFmtId="${nf.id}" formatCode="${xmlEsc(nf.code)}"/>`).join("") +
          `</numFmts>`
        : "";

      const fontsXml = `<fonts count="${fonts.length}">` + fonts.map(f => {
        const col = String(f.color || "0F172A").replace(/^#/, "").toUpperCase();
        const argb = col.length === 6 ? ("FF" + col) : col;
        return `<font>` +
          (f.bold ? `<b/>` : "") +
          (f.italic ? `<i/>` : "") +
          (f.underline ? `<u/>` : "") +
          `<sz val="${f.size}"/>` +
          `<color rgb="${argb}"/>` +
          `<name val="${xmlEsc(f.name)}"/>` +
          `<family val="2"/>` +
          `</font>`;
      }).join("") + `</fonts>`;

      const fillsXml = `<fills count="${fills.length}">` + fills.map(fl => {
        if (fl.type === "none") return `<fill><patternFill patternType="none"/></fill>`;
        if (fl.type === "gray125") return `<fill><patternFill patternType="gray125"/></fill>`;
        return `<fill><patternFill patternType="solid"><fgColor rgb="${fl.rgb}"/><bgColor indexed="64"/></patternFill></fill>`;
      }).join("") + `</fills>`;

      const sideXml = (tag, side) => {
        if (!side) return `<${tag}/>`;
        return `<${tag} style="${side.style}"><color rgb="FF${side.color}"/></${tag}>`;
      };

      const bordersXml = `<borders count="${borders.length}">` + borders.map(b =>
        `<border>${sideXml("left", b.left)}${sideXml("right", b.right)}${sideXml("top", b.top)}${sideXml("bottom", b.bottom)}<diagonal/></border>`
      ).join("") + `</borders>`;

      const xfsXml = `<cellXfs count="${xfs.length}">` + xfs.map(x => {
        let attrs = `numFmtId="${x.numFmtId}" fontId="${x.fontId}" fillId="${x.fillId}" borderId="${x.borderId}" xfId="0"`;
        if (x.numFmtId !== 0) attrs += ` applyNumberFormat="1"`;
        if (x.fontId !== 0) attrs += ` applyFont="1"`;
        if (x.fillId !== 0) attrs += ` applyFill="1"`;
        if (x.borderId !== 0) attrs += ` applyBorder="1"`;
        if (x.align) {
          attrs += ` applyAlignment="1"`;
          let alAttrs = "";
          if (x.align.h) alAttrs += ` horizontal="${x.align.h}"`;
          if (x.align.v) alAttrs += ` vertical="${x.align.v}"`;
          if (x.align.wrap) alAttrs += ` wrapText="1"`;
          if (x.align.rot !== null) alAttrs += ` textRotation="${x.align.rot}"`;
          if (x.align.indent !== null) alAttrs += ` indent="${x.align.indent}"`;
          return `<xf ${attrs}><alignment${alAttrs}/></xf>`;
        }
        return `<xf ${attrs}/>`;
      }).join("") + `</cellXfs>`;

      return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
        numFmtsXml +
        fontsXml +
        fillsXml +
        bordersXml +
        `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
        xfsXml +
        `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
        `</styleSheet>`;
    }

    return { register, toXml };
  }

  // ==========================================================================
  // 4. WORKBOOK & SHEET BUILDER
  // ==========================================================================
  function createWorkbook(meta) {
    const styles = createStyleRegistry();
    const sheets = [];
    const usedSheetNames = new Set();

    function addSheet(rawName) {
      const name = sanitizeSheetName(rawName, usedSheetNames);
      const rows = new Map(); // rowNum -> { height, cells: Map(colNum -> cellObj) }
      const colWidths = new Map();
      const merges = [];
      const hyperlinks = [];
      let maxRow = 1;
      let maxCol = 1;
      let freezeSpec = null;
      let printSpec = {
        orientation: "landscape",
        paperSize: 9, // A4
        fitToWidth: 1,
        fitToHeight: 0,
        repeatRows: null
      };
      let tabColor = null;

      function ensureRow(r) {
        if (!rows.has(r)) rows.set(r, { height: null, cells: new Map() });
        if (r > maxRow) maxRow = r;
        return rows.get(r);
      }

      function setCell(r, c, value, styleId, opts) {
        const row = ensureRow(r);
        if (c > maxCol) maxCol = c;
        const o = opts || {};
        row.cells.set(c, {
          r,
          c,
          value,
          styleId: Number.isFinite(styleId) ? styleId : 0,
          formula: o.formula || null,
          resultType: o.resultType || null,
          forceText: !!o.forceText
        });
        if (o.hyperlink && /^https?:\/\//i.test(String(o.hyperlink))) {
          hyperlinks.push({ ref: cellRef(r, c), url: String(o.hyperlink) });
        }
      }

      function setStyleRange(r1, c1, r2, c2, styleId) {
        for (let r = r1; r <= r2; r++) {
          const row = ensureRow(r);
          for (let c = c1; c <= c2; c++) {
            if (c > maxCol) maxCol = c;
            if (!row.cells.has(c)) {
              row.cells.set(c, { r, c, value: null, styleId, formula: null, resultType: null, forceText: false });
            } else {
              row.cells.get(c).styleId = styleId;
            }
          }
        }
      }

      function merge(r1, c1, r2, c2, styleId) {
        if (r1 !== r2 || c1 !== c2) {
          merges.push(`${cellRef(r1, c1)}:${cellRef(r2, c2)}`);
        }
        if (Number.isFinite(styleId)) {
          setStyleRange(r1, c1, r2, c2, styleId);
        }
      }

      function setMergedValue(r1, c1, r2, c2, value, styleId, opts) {
        merge(r1, c1, r2, c2, styleId);
        setCell(r1, c1, value, styleId, opts);
      }

      function setRowHeight(r, h) {
        ensureRow(r).height = h;
      }

      function setColWidth(c, w) {
        colWidths.set(c, w);
        if (c > maxCol) maxCol = c;
      }

      function setColWidths(widthsArray) {
        for (let i = 0; i < widthsArray.length; i++) {
          if (widthsArray[i] != null) setColWidth(i + 1, widthsArray[i]);
        }
      }

      function freeze(xSplit, ySplit) {
        freezeSpec = { xSplit: xSplit || 0, ySplit: ySplit || 0 };
      }

      function setPrint(spec) {
        Object.assign(printSpec, spec || {});
      }

      function setTabColor(hex) {
        tabColor = hex ? String(hex).replace(/^#/, "").toUpperCase() : null;
      }

      function toXml(sheetIndex) {
        const dimRef = `A1:${cellRef(maxRow, maxCol)}`;

        // sheetPr
        let sheetPrInner = "";
        if (tabColor) sheetPrInner += `<tabColor rgb="FF${tabColor}"/>`;
        sheetPrInner += `<pageSetUpPr fitToPage="1"/>`;
        const sheetPrXml = `<sheetPr>${sheetPrInner}</sheetPr>`;

        // sheetViews (freeze panes)
        let viewInner = "";
        if (freezeSpec && (freezeSpec.xSplit > 0 || freezeSpec.ySplit > 0)) {
          const topLeft = cellRef(freezeSpec.ySplit + 1, freezeSpec.xSplit + 1);
          const activePane = (freezeSpec.xSplit > 0 && freezeSpec.ySplit > 0)
            ? "bottomRight"
            : (freezeSpec.ySplit > 0 ? "bottomLeft" : "topRight");
          let paneAttrs = `topLeftCell="${topLeft}" activePane="${activePane}" state="frozen"`;
          if (freezeSpec.xSplit > 0) paneAttrs = `xSplit="${freezeSpec.xSplit}" ` + paneAttrs;
          if (freezeSpec.ySplit > 0) paneAttrs = `ySplit="${freezeSpec.ySplit}" ` + paneAttrs;
          viewInner = `<pane ${paneAttrs}/><selection pane="${activePane}" activeCell="${topLeft}" sqref="${topLeft}"/>`;
        }
        const sheetViewsXml = `<sheetViews><sheetView showGridLines="1"${sheetIndex === 0 ? ` tabSelected="1"` : ""} workbookViewId="0">${viewInner}</sheetView></sheetViews>`;

        // cols
        let colsXml = "";
        if (colWidths.size > 0) {
          const sortedCols = Array.from(colWidths.keys()).sort((a, b) => a - b);
          colsXml = `<cols>` + sortedCols.map(c =>
            `<col min="${c}" max="${c}" width="${colWidths.get(c)}" customWidth="1"/>`
          ).join("") + `</cols>`;
        }

        // sheetData
        const sortedRowNums = Array.from(rows.keys()).sort((a, b) => a - b);
        const rowsXml = sortedRowNums.map(rNum => {
          const row = rows.get(rNum);
          const htAttr = row.height != null ? ` ht="${row.height}" customHeight="1"` : "";
          const sortedCells = Array.from(row.cells.keys()).sort((a, b) => a - b);
          const cellsXml = sortedCells.map(cNum => {
            const cell = row.cells.get(cNum);
            const ref = cellRef(rNum, cNum);
            const sAttr = cell.styleId ? ` s="${cell.styleId}"` : "";

            if (cell.formula) {
              const fText = xmlEsc(String(cell.formula).replace(/^=/, ""));
              const isStrResult = cell.resultType === "str" || (typeof cell.value === "string");
              if (isStrResult) {
                return `<c r="${ref}"${sAttr} t="str"><f>${fText}</f><v>${xmlEsc(cell.value == null ? "" : cell.value)}</v></c>`;
              }
              if (typeof cell.value === "number" && Number.isFinite(cell.value)) {
                return `<c r="${ref}"${sAttr}><f>${fText}</f><v>${cell.value}</v></c>`;
              }
              return `<c r="${ref}"${sAttr} t="str"><f>${fText}</f><v></v></c>`;
            }

            if (cell.value === null || cell.value === undefined || cell.value === "") {
              return `<c r="${ref}"${sAttr}/>`;
            }

            if (!cell.forceText && typeof cell.value === "number" && Number.isFinite(cell.value)) {
              return `<c r="${ref}"${sAttr}><v>${cell.value}</v></c>`;
            }

            return `<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(cell.value)}</t></is></c>`;
          }).join("");

          return `<row r="${rNum}"${htAttr}>${cellsXml}</row>`;
        }).join("");

        const mergeXml = merges.length
          ? `<mergeCells count="${merges.length}">` + merges.map(m => `<mergeCell ref="${m}"/>`).join("") + `</mergeCells>`
          : "";

        let hyperXml = "";
        let relsXml = null;
        if (hyperlinks.length) {
          hyperXml = `<hyperlinks>` + hyperlinks.map((hl, idx) =>
            `<hyperlink ref="${hl.ref}" r:id="rIdHl${idx + 1}"/>`
          ).join("") + `</hyperlinks>`;
          relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
            `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
            hyperlinks.map((hl, idx) =>
              `<Relationship Id="rIdHl${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xmlEsc(hl.url)}" TargetMode="External"/>`
            ).join("") +
            `</Relationships>`;
        }

        const pageMarginsXml = `<pageMargins left="0.35" right="0.35" top="0.45" bottom="0.45" header="0.25" footer="0.25"/>`;
        const pageSetupXml = `<pageSetup paperSize="${printSpec.paperSize || 9}" orientation="${printSpec.orientation || "landscape"}" fitToWidth="${printSpec.fitToWidth != null ? printSpec.fitToWidth : 1}" fitToHeight="${printSpec.fitToHeight != null ? printSpec.fitToHeight : 0}"/>`;

        const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
          sheetPrXml +
          `<dimension ref="${dimRef}"/>` +
          sheetViewsXml +
          `<sheetFormatPr defaultRowHeight="20"/>` +
          colsXml +
          `<sheetData>${rowsXml}</sheetData>` +
          mergeXml +
          hyperXml +
          pageMarginsXml +
          pageSetupXml +
          `</worksheet>`;

        return { xml, relsXml };
      }

      const sheetApi = {
        name,
        printSpec,
        setCell,
        setStyleRange,
        merge,
        setMergedValue,
        setRowHeight,
        setColWidth,
        setColWidths,
        freeze,
        setPrint,
        setTabColor,
        toXml
      };
      sheets.push(sheetApi);
      return sheetApi;
    }

    function toBytes() {
      const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
      const title = (meta && meta.title) || "Laporan Akademik SMK Bina Bangsa";
      const creator = (meta && meta.creator) || "SMK Bina Bangsa — Portal DKV";

      const entries = [];

      // Content Types
      const sheetOverrides = sheets.map((_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
      ).join("");
      entries.push({
        name: "[Content_Types].xml",
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
          `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
          `<Default Extension="xml" ContentType="application/xml"/>` +
          `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
          `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
          `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
          `<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>` +
          sheetOverrides +
          `</Types>`
      });

      // Root rels
      entries.push({
        name: "_rels/.rels",
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
          `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` +
          `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>` +
          `</Relationships>`
      });

      // docProps
      entries.push({
        name: "docProps/core.xml",
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
          `<dc:title>${xmlEsc(title)}</dc:title>` +
          `<dc:creator>${xmlEsc(creator)}</dc:creator>` +
          `<cp:lastModifiedBy>${xmlEsc(creator)}</cp:lastModifiedBy>` +
          `<dcterms:created xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:created>` +
          `<dcterms:modified xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:modified>` +
          `</cp:coreProperties>`
      });

      entries.push({
        name: "docProps/app.xml",
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">` +
          `<Application>SMK Bina Bangsa Portal DKV</Application>` +
          `</Properties>`
      });

      // Workbook + Print Titles definedNames
      const sheetsXml = sheets.map((sh, i) =>
        `<sheet name="${xmlEsc(sh.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
      ).join("");

      const definedNames = [];
      sheets.forEach((sh, i) => {
        if (sh.printSpec && sh.printSpec.repeatRows) {
          const rng = sh.printSpec.repeatRows; // e.g. "$1:$8"
          definedNames.push(`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${xmlEsc(quoteSheetForFormula(sh.name))}!${rng}</definedName>`);
        }
      });
      const definedNamesXml = definedNames.length ? `<definedNames>${definedNames.join("")}</definedNames>` : "";

      entries.push({
        name: "xl/workbook.xml",
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
          `<workbookPr defaultThemeVersion="166925"/>` +
          `<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="14000"/></bookViews>` +
          `<sheets>${sheetsXml}</sheets>` +
          definedNamesXml +
          `<calcPr calcId="191029" fullCalcOnLoad="1"/>` +
          `</workbook>`
      });

      // Workbook rels
      const wbRels = sheets.map((_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
      ).join("") +
        `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`;

      entries.push({
        name: "xl/_rels/workbook.xml.rels",
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${wbRels}</Relationships>`
      });

      // Styles
      entries.push({
        name: "xl/styles.xml",
        data: styles.toXml()
      });

      // Worksheets
      sheets.forEach((sh, i) => {
        const rendered = sh.toXml(i);
        entries.push({
          name: `xl/worksheets/sheet${i + 1}.xml`,
          data: rendered.xml
        });
        if (rendered.relsXml) {
          entries.push({
            name: `xl/worksheets/_rels/sheet${i + 1}.xml.rels`,
            data: rendered.relsXml
          });
        }
      });

      return buildZipBytes(entries);
    }

    return { styles, sheets, addSheet, toBytes };
  }

  // ==========================================================================
  // 5. OFFICIAL SMK BINA BANGSA PALETTE & SHARED STYLE PRESETS
  //    Faithfully aligned with format_penilaian_kelas_XI_DKV._1_26-27.xlsx
  // ==========================================================================
  function createOfficialPaletteStyles(S) {
    return {
      // Top dark green banner (#548235)
      banner: S.register({
        font: { name: "Calibri", size: 24, bold: true, color: "FFFFFF" },
        fill: "548235",
        border: { bottom: { style: "medium", color: "1E293B" } },
        align: { h: "center", v: "center" }
      }),
      // Metadata label & value (#DBDBDB)
      metaLabel: S.register({
        font: { name: "Calibri", size: 11, bold: true, color: "0F172A" },
        fill: "DBDBDB",
        border: "thinBlack",
        align: { h: "right", v: "center" }
      }),
      metaValue: S.register({
        font: { name: "Calibri", size: 11, bold: true, italic: true, color: "0F172A" },
        fill: "DBDBDB",
        border: "thinBlack",
        align: { h: "left", v: "center", indent: 1 }
      }),
      infoStrip: S.register({
        font: { name: "Calibri", size: 10, italic: true, color: "334155" },
        fill: "F1F5F9",
        border: "thin",
        align: { h: "left", v: "center", indent: 1, wrap: true }
      }),
      // Weight bar (Row 4-5)
      orangeBar: S.register({
        font: { name: "Calibri", size: 11, bold: true, color: "FFFFFF" },
        fill: "C55A11",
        border: "thinBlack",
        align: { h: "right", v: "center", indent: 1 }
      }),
      bobotFormatifLbl: S.register({
        font: { name: "Calibri", size: 9, bold: true, color: "0F172A" },
        fill: "00B0F0",
        border: "thinBlack",
        align: { h: "center", v: "center", wrap: true }
      }),
      bobotFormatifVal: S.register({
        font: { name: "Calibri", size: 20, bold: true, italic: true, color: "0F172A" },
        fill: "00B0F0",
        border: "thinBlack",
        numFmt: "0",
        align: { h: "center", v: "center" }
      }),
      bobotPlus: S.register({
        font: { name: "Calibri", size: 16, bold: true, color: "475569" },
        fill: "FFFFFF",
        border: "thinBlack",
        align: { h: "center", v: "center" }
      }),
      bobotSumatifLbl: S.register({
        font: { name: "Calibri", size: 9, bold: true, color: "0F172A" },
        fill: "92D050",
        border: "thinBlack",
        align: { h: "center", v: "center", wrap: true }
      }),
      bobotSumatifVal: S.register({
        font: { name: "Calibri", size: 20, bold: true, italic: true, color: "0F172A" },
        fill: "92D050",
        border: "thinBlack",
        numFmt: "0",
        align: { h: "center", v: "center" }
      }),
      bobotTotalLbl: S.register({
        font: { name: "Calibri", size: 9, bold: true, color: "FFFFFF" },
        fill: "7030A0",
        border: "thinBlack",
        align: { h: "center", v: "center", wrap: true }
      }),
      bobotTotalVal: S.register({
        font: { name: "Calibri", size: 20, bold: true, italic: true, color: "FFFFFF" },
        fill: "7030A0",
        border: "thinBlack",
        numFmt: "0",
        align: { h: "center", v: "center" }
      }),
      // Table Headers
      thGray: S.register({
        font: { name: "Calibri", size: 11, bold: true, color: "0F172A" },
        fill: "DBDBDB",
        border: "thinBlack",
        align: { h: "center", v: "center", wrap: true }
      }),
      thGreenGroup: S.register({
        font: { name: "Times New Roman", size: 13, bold: true, color: "0F172A" },
        fill: "C5E0B4",
        border: "thinBlack",
        align: { h: "center", v: "center", wrap: true }
      }),
      thGreenSub: S.register({
        font: { name: "Times New Roman", size: 11, bold: true, color: "0F172A" },
        fill: "C5E0B4",
        border: "thinBlack",
        align: { h: "center", v: "center", wrap: true }
      }),
      thSumatifBig: S.register({
        font: { name: "Times New Roman", size: 16, bold: true, color: "0F172A" },
        fill: "C5E0B4",
        border: "thinBlack",
        align: { h: "center", v: "center", wrap: true }
      }),
      thTpYellow: S.register({
        font: { name: "Times New Roman", size: 10, bold: true, color: "0F172A" },
        fill: "FFFF00",
        border: "thinBlack",
        align: { h: "center", v: "center", wrap: true }
      }),
      thWeekGold: S.register({
        font: { name: "Calibri", size: 10, bold: true, color: "0F172A" },
        fill: "FFF2CC",
        border: "thinBlack",
        align: { h: "center", v: "center", wrap: true }
      }),
      thDescRed: S.register({
        font: { name: "Times New Roman", size: 11, bold: true, color: "7F1D1D" },
        fill: "F4CCCC",
        border: "thinBlack",
        align: { h: "center", v: "center", wrap: true }
      }),
      thDescNote: S.register({
        font: { name: "Calibri", size: 9.5, italic: true, color: "7F1D1D" },
        fill: "FFF5F5",
        border: "thinBlack",
        align: { h: "center", v: "center", wrap: true }
      }),
      // Vertical Rotated KLS Column (90 deg, bold red 16pt)
      klsVertical: S.register({
        font: { name: "Calibri", size: 16, bold: true, color: "C00000" },
        fill: "FFFFFF",
        border: "thinBlack",
        align: { h: "center", v: "center", rot: 90 }
      }),
      // Body Cells (Even & Zebra Odd)
      tdNo: S.register({
        font: { name: "Calibri", size: 10.5, color: "0F172A" },
        fill: "FFFFFF",
        border: "thin",
        numFmt: "0",
        align: { h: "center", v: "center" }
      }),
      tdNoAlt: S.register({
        font: { name: "Calibri", size: 10.5, color: "0F172A" },
        fill: "F8FAFC",
        border: "thin",
        numFmt: "0",
        align: { h: "center", v: "center" }
      }),
      tdNis: S.register({
        font: { name: "Calibri", size: 10.5, color: "1E293B" },
        fill: "FFFFFF",
        border: "thin",
        numFmt: "@",
        align: { h: "center", v: "center" }
      }),
      tdNisAlt: S.register({
        font: { name: "Calibri", size: 10.5, color: "1E293B" },
        fill: "F8FAFC",
        border: "thin",
        numFmt: "@",
        align: { h: "center", v: "center" }
      }),
      tdName: S.register({
        font: { name: "Calibri", size: 10.5, color: "0F172A" },
        fill: "FFFFFF",
        border: "thin",
        align: { h: "left", v: "center", indent: 1 }
      }),
      tdNameAlt: S.register({
        font: { name: "Calibri", size: 10.5, color: "0F172A" },
        fill: "F8FAFC",
        border: "thin",
        align: { h: "left", v: "center", indent: 1 }
      }),
      tdNameMuted: S.register({
        font: { name: "Calibri", size: 10.5, italic: true, color: "64748B" },
        fill: "F1F5F9",
        border: "thin",
        align: { h: "left", v: "center", indent: 1 }
      }),
      tdCenter: S.register({
        font: { name: "Calibri", size: 10.5, color: "0F172A" },
        fill: "FFFFFF",
        border: "thin",
        align: { h: "center", v: "center" }
      }),
      tdCenterAlt: S.register({
        font: { name: "Calibri", size: 10.5, color: "0F172A" },
        fill: "F8FAFC",
        border: "thin",
        align: { h: "center", v: "center" }
      }),
      tdWrap: S.register({
        font: { name: "Calibri", size: 10, color: "1E293B" },
        fill: "FFFFFF",
        border: "thin",
        align: { h: "left", v: "center", wrap: true }
      }),
      tdWrapAlt: S.register({
        font: { name: "Calibri", size: 10, color: "1E293B" },
        fill: "F8FAFC",
        border: "thin",
        align: { h: "left", v: "center", wrap: true }
      }),
      // Score Cells
      tdScore: S.register({
        font: { name: "Times New Roman", size: 11, color: "0F172A" },
        fill: "FFFFFF",
        border: "thin",
        numFmt: "0",
        align: { h: "center", v: "center" }
      }),
      tdScoreAlt: S.register({
        font: { name: "Times New Roman", size: 11, color: "0F172A" },
        fill: "F8FAFC",
        border: "thin",
        numFmt: "0",
        align: { h: "center", v: "center" }
      }),
      tdScoreRemedial: S.register({
        font: { name: "Times New Roman", size: 11, bold: true, color: "C00000" },
        fill: "FFF1F2",
        border: "thin",
        numFmt: "0",
        align: { h: "center", v: "center" }
      }),
      tdNr: S.register({
        font: { name: "Times New Roman", size: 11.5, bold: true, color: "14532D" },
        fill: "E2EFDA",
        border: "thinBlack",
        numFmt: "0",
        align: { h: "center", v: "center" }
      }),
      tdNrRemedial: S.register({
        font: { name: "Times New Roman", size: 11.5, bold: true, color: "991B1B" },
        fill: "FCE4D6",
        border: "thinBlack",
        numFmt: "0",
        align: { h: "center", v: "center" }
      }),
      tdDesc: S.register({
        font: { name: "Times New Roman", size: 9.5, color: "1E293B" },
        fill: "FFF5F5",
        border: "thin",
        align: { h: "left", v: "center", wrap: true }
      }),
      // Attendance Status Badges
      attH: S.register({
        font: { name: "Calibri", size: 10.5, bold: true, color: "166534" },
        fill: "E2EFDA",
        border: "thin",
        align: { h: "center", v: "center" }
      }),
      attS: S.register({
        font: { name: "Calibri", size: 10.5, bold: true, color: "92400E" },
        fill: "FFF2CC",
        border: "thin",
        align: { h: "center", v: "center" }
      }),
      attI: S.register({
        font: { name: "Calibri", size: 10.5, bold: true, color: "1E40AF" },
        fill: "DDEBF7",
        border: "thin",
        align: { h: "center", v: "center" }
      }),
      attA: S.register({
        font: { name: "Calibri", size: 10.5, bold: true, color: "991B1B" },
        fill: "FCE4D6",
        border: "thin",
        align: { h: "center", v: "center" }
      }),
      attEmpty: S.register({
        font: { name: "Calibri", size: 10.5, color: "94A3B8" },
        fill: "FFFFFF",
        border: "thin",
        align: { h: "center", v: "center" }
      }),
      attEmptyAlt: S.register({
        font: { name: "Calibri", size: 10.5, color: "94A3B8" },
        fill: "F8FAFC",
        border: "thin",
        align: { h: "center", v: "center" }
      }),
      attNumH: S.register({
        font: { name: "Calibri", size: 10.5, bold: true, color: "166534" },
        fill: "F0FDF4",
        border: "thin",
        numFmt: "0",
        align: { h: "center", v: "center" }
      }),
      attNumS: S.register({
        font: { name: "Calibri", size: 10.5, bold: true, color: "92400E" },
        fill: "FFFBEB",
        border: "thin",
        numFmt: "0",
        align: { h: "center", v: "center" }
      }),
      attNumI: S.register({
        font: { name: "Calibri", size: 10.5, bold: true, color: "1E40AF" },
        fill: "EFF6FF",
        border: "thin",
        numFmt: "0",
        align: { h: "center", v: "center" }
      }),
      attNumA: S.register({
        font: { name: "Calibri", size: 10.5, bold: true, color: "991B1B" },
        fill: "FEF2F2",
        border: "thin",
        numFmt: "0",
        align: { h: "center", v: "center" }
      }),
      attPctGood: S.register({
        font: { name: "Calibri", size: 10.5, bold: true, color: "14532D" },
        fill: "E2EFDA",
        border: "thinBlack",
        numFmt: "0%",
        align: { h: "center", v: "center" }
      }),
      attPctWarn: S.register({
        font: { name: "Calibri", size: 10.5, bold: true, color: "991B1B" },
        fill: "FCE4D6",
        border: "thinBlack",
        numFmt: "0%",
        align: { h: "center", v: "center" }
      }),
      // Summary Footer Rows
      sumLabel: S.register({
        font: { name: "Calibri", size: 10.5, bold: true, color: "0F172A" },
        fill: "E2E8F0",
        border: "thinBlack",
        align: { h: "right", v: "center", indent: 1 }
      }),
      sumNum: S.register({
        font: { name: "Calibri", size: 10.5, bold: true, color: "0F172A" },
        fill: "E2E8F0",
        border: "thinBlack",
        numFmt: "0",
        align: { h: "center", v: "center" }
      }),
      sumDec: S.register({
        font: { name: "Calibri", size: 10.5, bold: true, color: "0F172A" },
        fill: "E2E8F0",
        border: "thinBlack",
        numFmt: "0.0",
        align: { h: "center", v: "center" }
      }),
      sumPct: S.register({
        font: { name: "Calibri", size: 10.5, bold: true, color: "14532D" },
        fill: "C5E0B4",
        border: "thinBlack",
        numFmt: "0%",
        align: { h: "center", v: "center" }
      }),
      sumHighlight: S.register({
        font: { name: "Calibri", size: 11, bold: true, color: "14532D" },
        fill: "C5E0B4",
        border: "thinBlack",
        numFmt: "0.0",
        align: { h: "center", v: "center" }
      }),
      sumHighlightInt: S.register({
        font: { name: "Calibri", size: 11, bold: true, color: "14532D" },
        fill: "C5E0B4",
        border: "thinBlack",
        numFmt: "0",
        align: { h: "center", v: "center" }
      }),
      // Hyperlink
      tdLink: S.register({
        font: { name: "Calibri", size: 10, underline: true, color: "1D4ED8" },
        fill: "FFFFFF",
        border: "thin",
        align: { h: "center", v: "center" }
      }),
      tdLinkAlt: S.register({
        font: { name: "Calibri", size: 10, underline: true, color: "1D4ED8" },
        fill: "F8FAFC",
        border: "thin",
        align: { h: "center", v: "center" }
      }),
      // Signature block
      sigText: S.register({
        font: { name: "Calibri", size: 11, color: "0F172A" },
        align: { h: "center", v: "center" }
      }),
      sigName: S.register({
        font: { name: "Calibri", size: 11, bold: true, underline: true, color: "0F172A" },
        align: { h: "center", v: "center" }
      }),
      sigSub: S.register({
        font: { name: "Calibri", size: 10, italic: true, color: "475569" },
        align: { h: "center", v: "center" }
      })
    };
  }

  // ==========================================================================
  // 6. DEFAULT TP DESCRIPTIONS (MATCHING OFFICIAL SMK BINA BANGSA TEMPLATE)
  // ==========================================================================
  const DEFAULT_TP_BY_SUBJECT = {
    editing_audio_video: [
      "Merancang konsep Pra-Produksi (Ide, Tema, Konsep & Storyboard)",
      "Menerapkan manajemen file (Foldering), Rough Cut pada Premiere Pro",
      "Mempelajari teknik Restorasi Audio & Mengurangi Kebisingan Suara dalam Video",
      "Membuat Desain Elemen Grafis (Lower Third) untuk Video Berita",
      "Mereview Materi dan Pelajaran dengan melakukan Ulangan Harian (Quiz)"
    ],
    video_editing: [
      "Merancang konsep Pra-Produksi (Ide, Tema, Konsep & Storyboard)",
      "Menerapkan manajemen file (Foldering), Rough Cut pada Premiere Pro",
      "Mempelajari teknik Restorasi Audio & Mengurangi Kebisingan Suara dalam Video",
      "Membuat Desain Elemen Grafis (Lower Third) untuk Video Berita",
      "Mereview Materi dan Pelajaran dengan melakukan Ulangan Harian (Quiz)"
    ],
    perangkat_lunak: [
      "Memahami Workspace, Composition & Dasar Keyframe pada After Effects",
      "Membuat 10 Teknik Teks Animasi Motion Graphics di After Effects",
      "Merancang Aset Logo Studio (.PNG / Vektor) Siap Animasi",
      "Menerapkan Konsep & Animasi Logo Motion (Easy Ease & Graph Editor)",
      "Menyusun Komposisi 3D, Lighting & Final Render Bumper Video"
    ],
    after_effects: [
      "Memahami Workspace, Composition & Dasar Keyframe pada After Effects",
      "Membuat 10 Teknik Teks Animasi Motion Graphics di After Effects",
      "Merancang Aset Logo Studio (.PNG / Vektor) Siap Animasi",
      "Menerapkan Konsep & Animasi Logo Motion (Easy Ease & Graph Editor)",
      "Menyusun Komposisi 3D, Lighting & Final Render Bumper Video"
    ],
    dkv_x: [
      "Memahami Dasar-Dasar Desain Komunikasi Visual & Prinsip Komposisi",
      "Menerapkan Tipografi & Tata Letak Media Visual",
      "Membuat Karya Ilustrasi Digital & Harmoni Warna",
      "Menerapkan Teknik Dasar Fotografi & Pencahayaan",
      "Menyusun Proyek Akhir Portofolio Dasar DKV"
    ],
    kelas_x_dkv: [
      "Memahami Dasar-Dasar Desain Komunikasi Visual & Prinsip Komposisi",
      "Menerapkan Tipografi & Tata Letak Media Visual",
      "Membuat Karya Ilustrasi Digital & Harmoni Warna",
      "Menerapkan Teknik Dasar Fotografi & Pencahayaan",
      "Menyusun Proyek Akhir Portofolio Dasar DKV"
    ]
  };

  function getDefaultTpDescriptions(subjectKey) {
    return DEFAULT_TP_BY_SUBJECT[String(subjectKey || "").toLowerCase()] || DEFAULT_TP_BY_SUBJECT.editing_audio_video;
  }

  function normalizeAttendanceCode(raw) {
    const v = String(raw || "").trim().toUpperCase();
    if (v === "." || v === "H" || v === "HADIR") return "H";
    if (v === "S" || v === "SAKIT") return "S";
    if (v === "I" || v === "IZIN") return "I";
    if (v === "A" || v === "ALFA" || v === "ALPHA") return "A";
    return "";
  }

  function addSignatureBlock(sh, P, startRow, leftCol, rightCol, teacherName, roleLabel) {
    const dateStr = formatIndonesianDate(new Date());
    sh.setRowHeight(startRow, 18);
    sh.setRowHeight(startRow + 1, 18);
    sh.setRowHeight(startRow + 2, 18);
    sh.setRowHeight(startRow + 3, 22);
    sh.setRowHeight(startRow + 4, 20);
    sh.setRowHeight(startRow + 5, 18);

    sh.setMergedValue(startRow, leftCol, startRow, rightCol, `Dicetak: ${dateStr}`, P.sigSub);
    sh.setMergedValue(startRow + 1, leftCol, startRow + 1, rightCol, roleLabel || "Guru Mata Pelajaran,", P.sigText);
    sh.setMergedValue(startRow + 5, leftCol, startRow + 5, rightCol, teacherName || "Adrian Ali Muthi, S.Ds", P.sigName);
  }

  // ==========================================================================
  // 7. SHEET BUILDER A — WALI KELAS (EXACT MATCH TO TEMPLATE SHEET 1)
  // ==========================================================================
  function addWaliKelasSheet(wb, P, opts) {
    const sh = wb.addSheet(opts.sheetName || "Wali Kelas");
    sh.setTabColor("548235");

    const teacherName = opts.teacherName || "Adrian Ali Muthi, S.Ds";
    const subjectLabel = opts.subjectLabel || "Desain Komunikasi Visual";
    const academicYear = opts.academicYear || "2026/2027";
    const classGroups = Array.isArray(opts.classGroups) ? opts.classGroups : [];
    const absensiRefMap = opts.absensiRefMap || {}; // className -> { sheetName, sCol, iCol, aCol, startRow }

    sh.setColWidths([
      7.5,  // A: KLS
      5.5,  // B: NO
      14,   // C: NIS
      36,   // D: NAMA SISWA
      7.5,  // E: S
      7.5,  // F: I
      7.5,  // G: A
      12,   // H: ESKUL 1
      8,    // I: NILAI
      15,   // J: DESKRIPSI
      12,   // K: ESKUL 2
      8,    // L: NILAI
      15,   // M: DESKRIPSI
      12,   // N: ESKUL 3
      8,    // O: NILAI
      15    // P: DESKRIPSI
    ]);

    // Row 1: Banner
    sh.setRowHeight(1, 44);
    sh.setMergedValue(1, 1, 1, 16, "FORMAT PENILAIAN", P.banner);

    // Row 2: Nama Guru
    sh.setRowHeight(2, 22);
    sh.setMergedValue(2, 1, 2, 3, "Nama Guru  :", P.metaLabel);
    sh.setMergedValue(2, 4, 2, 16, `${teacherName}   •   ${subjectLabel}   •   Tahun Pembelajaran ${academicYear}`, P.metaValue);

    // Row 3-4: Table Headers
    sh.setRowHeight(3, 24);
    sh.setRowHeight(4, 22);
    sh.setMergedValue(3, 1, 4, 1, "KLS", P.thGray);
    sh.setMergedValue(3, 2, 4, 2, "NO", P.thGray);
    sh.setMergedValue(3, 3, 4, 3, "NIS", P.thGray);
    sh.setMergedValue(3, 4, 4, 4, "NAMA SISWA", P.thGray);
    sh.setMergedValue(3, 5, 3, 7, "ABSENSI KEHADIRAN", P.thGreenGroup);
    sh.setCell(4, 5, "S", P.attS);
    sh.setCell(4, 6, "I", P.attI);
    sh.setCell(4, 7, "A", P.attA);

    sh.setMergedValue(3, 8, 3, 16, "EXTRA KURIKULER", P.thGray);
    const eskulHeaders = ["ESKUL 1", "NILAI", "DESKRIPSI", "ESKUL 2", "NILAI", "DESKRIPSI", "ESKUL 3", "NILAI", "DESKRIPSI"];
    for (let i = 0; i < eskulHeaders.length; i++) {
      sh.setCell(4, 8 + i, eskulHeaders[i], P.thGray);
    }

    let r = 5;
    const dataStartRow = 5;
    let totalS = 0;
    let totalI = 0;
    let totalA = 0;

    classGroups.forEach(group => {
      const students = Array.isArray(group.students) ? group.students : [];
      if (!students.length) return;
      const grpStart = r;
      const absRef = absensiRefMap[group.className] || null;

      students.forEach((st, idx) => {
        sh.setRowHeight(r, 21);
        const alt = idx % 2 === 1;
        const isOut = st.status === "keluar";

        sh.setCell(r, 2, idx + 1, alt ? P.tdNoAlt : P.tdNo);
        sh.setCell(r, 3, String(st.nis || ""), alt ? P.tdNisAlt : P.tdNis, { forceText: true });
        sh.setCell(r, 4, isOut ? `${st.name} (Keluar)` : String(st.name || ""), isOut ? P.tdNameMuted : (alt ? P.tdNameAlt : P.tdName));

        const sVal = Number(st.countS || 0);
        const iVal = Number(st.countI || 0);
        const aVal = Number(st.countA || 0);
        totalS += sVal;
        totalI += iVal;
        totalA += aVal;

        if (absRef) {
          const absRow = absRef.startRow + idx;
          const qSheet = quoteSheetForFormula(absRef.sheetName);
          sh.setCell(r, 5, sVal, sVal > 0 ? P.attNumS : (alt ? P.tdCenterAlt : P.tdCenter), {
            formula: `${qSheet}!${colLetter(absRef.sCol)}${absRow}`
          });
          sh.setCell(r, 6, iVal, iVal > 0 ? P.attNumI : (alt ? P.tdCenterAlt : P.tdCenter), {
            formula: `${qSheet}!${colLetter(absRef.iCol)}${absRow}`
          });
          sh.setCell(r, 7, aVal, aVal > 0 ? P.attNumA : (alt ? P.tdCenterAlt : P.tdCenter), {
            formula: `${qSheet}!${colLetter(absRef.aCol)}${absRow}`
          });
        } else {
          sh.setCell(r, 5, sVal, sVal > 0 ? P.attNumS : (alt ? P.tdCenterAlt : P.tdCenter));
          sh.setCell(r, 6, iVal, iVal > 0 ? P.attNumI : (alt ? P.tdCenterAlt : P.tdCenter));
          sh.setCell(r, 7, aVal, aVal > 0 ? P.attNumA : (alt ? P.tdCenterAlt : P.tdCenter));
        }

        for (let c = 8; c <= 16; c++) {
          sh.setCell(r, c, "", alt ? P.tdCenterAlt : P.tdCenter);
        }
        r++;
      });

      sh.setMergedValue(grpStart, 1, r - 1, 1, String(group.className || ""), P.klsVertical);
    });

    const dataEndRow = Math.max(dataStartRow, r - 1);
    if (r > dataStartRow) {
      sh.setRowHeight(r, 24);
      sh.setMergedValue(r, 1, r, 4, "TOTAL KETIDAKHADIRAN", P.sumLabel);
      sh.setCell(r, 5, totalS, P.sumNum, { formula: `SUM(E${dataStartRow}:E${dataEndRow})` });
      sh.setCell(r, 6, totalI, P.sumNum, { formula: `SUM(F${dataStartRow}:F${dataEndRow})` });
      sh.setCell(r, 7, totalA, P.sumNum, { formula: `SUM(G${dataStartRow}:G${dataEndRow})` });
      sh.setMergedValue(r, 8, r, 16, "", P.sumLabel);
      r += 2;
    }

    addSignatureBlock(sh, P, r, 11, 16, teacherName, "Wali Kelas / Guru Mata Pelajaran,");

    sh.freeze(4, 4);
    const totalWaliRows = Math.max(0, dataEndRow - dataStartRow + 1);
    sh.setPrint({ orientation: "landscape", fitToWidth: 1, fitToHeight: totalWaliRows <= 40 ? 1 : 0, repeatRows: "$1:$4" });
    return sh;
  }

  // ==========================================================================
  // 8. SHEET BUILDER B — FORMAT PENILAIAN (EXACT MATCH TO TEMPLATE SHEET 2)
  // ==========================================================================
  function addFormatPenilaianSheet(wb, P, opts) {
    const className = opts.className || "XI DKV 1";
    const sh = wb.addSheet(opts.sheetName || className);
    sh.setTabColor("70AD47");

    const teacherName = opts.teacherName || "Adrian Ali Muthi, S.Ds";
    const subjectLabel = opts.subjectLabel || "Editing Audio & Video";
    const academicYear = opts.academicYear || "2026/2027";
    const kkm = Number.isFinite(Number(opts.kkm)) ? Number(opts.kkm) : 75;
    const formatifWeight = Number.isFinite(Number(opts.formatifWeight)) ? Number(opts.formatifWeight) : 60;
    const sumatifWeight = Number.isFinite(Number(opts.sumatifWeight)) ? Number(opts.sumatifWeight) : 40;
    const tpLabels = Array.isArray(opts.tpLabels) ? opts.tpLabels : [];
    const students = Array.isArray(opts.students) ? opts.students : [];

    // Ensure exactly 10 TP headers
    const tp10 = [];
    for (let i = 0; i < 10; i++) {
      const txt = tpLabels[i] && String(tpLabels[i]).trim();
      tp10.push(txt || "(Tuliskan TP disini dengan awalan kata kerja operasional sesuai mapel)");
    }

    sh.setColWidths([
      7.5,  // A: KLS
      5.5,  // B: NO
      14,   // C: NIS
      35,   // D: NAMA SISWA
      14,   // E: TP 1
      14,   // F: TP 2
      14,   // G: TP 3
      14,   // H: TP 4
      14,   // I: TP 5
      14,   // J: TP 6
      14,   // K: TP 7
      14,   // L: TP 8
      14,   // M: TP 9
      14,   // N: TP 10
      13.5, // O: PTS
      13.5, // P: PAS
      13.5, // Q: Nilai Rapor (NR)
      36,   // R: Menunjukkan pemahaman dalam
      36    // S: Membutuhkan bimbingan dalam
    ]);

    // Row 1: Banner
    sh.setRowHeight(1, 46);
    sh.setMergedValue(1, 1, 1, 19, "FORMAT PENILAIAN", P.banner);

    // Row 2-3: Guru & Mata Pelajaran
    sh.setRowHeight(2, 22);
    sh.setMergedValue(2, 1, 2, 3, "Nama Guru Mata Pelajaran  :", P.metaLabel);
    sh.setMergedValue(2, 4, 2, 19, teacherName, P.metaValue);

    sh.setRowHeight(3, 22);
    sh.setMergedValue(3, 1, 3, 3, "Mata Pelajaran  :", P.metaLabel);
    sh.setMergedValue(3, 4, 3, 19, `${subjectLabel}   •   Kelas ${className}   •   Tahun Pembelajaran ${academicYear}`, P.metaValue);

    // Row 4: Bobot Labels
    sh.setRowHeight(4, 48);
    sh.setMergedValue(
      4, 1, 4, 13,
      `KKM: ${kkm}   •   Nilai Rapor (NR) otomatis menghitung bobot Formatif (N5) & Sumatif (P5). Ubah angka bobot di kanan kapan saja.`,
      P.infoStrip
    );
    sh.setCell(4, 14, "PERSENTASE (%) BOBOT NILAI FORMATIF", P.bobotFormatifLbl);
    sh.setCell(4, 15, "+", P.bobotPlus);
    sh.setCell(4, 16, "PERSENTASE (%) BOBOT NILAI SUMATIF", P.bobotSumatifLbl);
    sh.setCell(4, 17, "TOTAL BOBOT (%)", P.bobotTotalLbl);
    sh.setMergedValue(4, 18, 4, 19, "DESKRIPSI CAPAIAN KOMPETENSI OTOMATIS", P.thDescRed);

    // Row 5: Bobot Values
    sh.setRowHeight(5, 38);
    sh.setMergedValue(5, 1, 5, 13, "PERSENTASE (%) BOBOT NILAI", P.orangeBar);
    sh.setCell(5, 14, formatifWeight, P.bobotFormatifVal);
    sh.setCell(5, 15, "+", P.bobotPlus);
    sh.setCell(5, 16, sumatifWeight, P.bobotSumatifVal);
    sh.setCell(5, 17, formatifWeight + sumatifWeight, P.bobotTotalVal, { formula: "N5+P5" });
    sh.setMergedValue(5, 18, 5, 19, "Otomatis membaca TP nilai tertinggi & TP nilai terendah tiap siswa", P.thDescNote);

    // Row 6: Group Headers
    sh.setRowHeight(6, 28);
    sh.setMergedValue(6, 1, 6, 4, "IDENTITAS SISWA", P.thGray);
    sh.setMergedValue(6, 5, 6, 14, "FORMATIF", P.thGreenGroup);
    sh.setMergedValue(6, 15, 6, 16, "SUMATIF", P.thGreenGroup);
    sh.setCell(6, 17, "RAPOR", P.thGreenGroup);
    sh.setMergedValue(6, 18, 6, 19, "DESKRIPSI RAPOR", P.thDescRed);

    // Row 7: Column Titles
    sh.setRowHeight(7, 34);
    sh.setMergedValue(7, 1, 8, 1, "KLS", P.thGray);
    sh.setMergedValue(7, 2, 8, 2, "NO", P.thGray);
    sh.setMergedValue(7, 3, 8, 3, "NIS", P.thGray);
    sh.setMergedValue(7, 4, 8, 4, "NAMA SISWA", P.thGray);
    for (let i = 0; i < 10; i++) {
      sh.setCell(7, 5 + i, `TP ${i + 1}`, P.thGreenSub);
    }
    sh.setCell(7, 15, "Asesmen Sumatif 1", P.thGreenSub);
    sh.setCell(7, 16, "Asesmen Sumatif 2", P.thGreenSub);
    sh.setMergedValue(7, 17, 8, 17, "Nilai Rapor (NR)", P.thGreenGroup);
    sh.setCell(7, 18, "Capaian Tertinggi", P.thDescRed);
    sh.setCell(7, 19, "Perlu Bimbingan", P.thDescRed);

    // Row 8: TP Descriptions (Yellow #FFFF00) + PTS / PAS + Deskripsi Prefixes
    sh.setRowHeight(8, 72);
    for (let i = 0; i < 10; i++) {
      sh.setCell(8, 5 + i, tp10[i], P.thTpYellow);
    }
    sh.setCell(8, 15, "PTS", P.thSumatifBig);
    sh.setCell(8, 16, "PAS", P.thSumatifBig);
    sh.setCell(8, 18, "Menunjukkan pemahaman dalam", P.thDescRed);
    sh.setCell(8, 19, "Membutuhkan bimbingan dalam", P.thDescRed);

    // Rows 9..: Students
    const dataStartRow = 9;
    let r = dataStartRow;
    const colValues = Array.from({ length: 13 }, () => []); // E..Q (13 cols)

    students.forEach((st, idx) => {
      const alt = idx % 2 === 1;
      const isOut = st.status === "keluar";
      const tpScores = Array.isArray(st.tpScores) ? st.tpScores : [];
      const pts = (st.pts !== null && st.pts !== undefined && st.pts !== "" && Number.isFinite(Number(st.pts))) ? Number(st.pts) : null;
      const pas = (st.pas !== null && st.pas !== undefined && st.pas !== "" && Number.isFinite(Number(st.pas))) ? Number(st.pas) : null;

      sh.setCell(r, 2, idx + 1, alt ? P.tdNoAlt : P.tdNo);
      sh.setCell(r, 3, String(st.nis || ""), alt ? P.tdNisAlt : P.tdNis, { forceText: true });
      sh.setCell(r, 4, isOut ? `${st.name} (Keluar)` : String(st.name || ""), isOut ? P.tdNameMuted : (alt ? P.tdNameAlt : P.tdName));

      const validTp = [];
      let maxTpVal = -Infinity;
      let minTpVal = Infinity;
      let maxTpIdx = -1;
      let minTpIdx = -1;

      for (let i = 0; i < 10; i++) {
        const raw = tpScores[i];
        const hasNum = raw !== null && raw !== undefined && raw !== "" && Number.isFinite(Number(raw));
        if (hasNum) {
          const val = Number(raw);
          validTp.push(val);
          colValues[i].push(val);
          if (val > maxTpVal) { maxTpVal = val; maxTpIdx = i; }
          if (val < minTpVal) { minTpVal = val; minTpIdx = i; }
          const scStyle = val < kkm ? P.tdScoreRemedial : (alt ? P.tdScoreAlt : P.tdScore);
          sh.setCell(r, 5 + i, val, scStyle);
        } else {
          sh.setCell(r, 5 + i, null, alt ? P.tdScoreAlt : P.tdScore);
        }
      }

      if (pts !== null) {
        colValues[10].push(pts);
        sh.setCell(r, 15, pts, pts < kkm ? P.tdScoreRemedial : (alt ? P.tdScoreAlt : P.tdScore));
      } else {
        sh.setCell(r, 15, null, alt ? P.tdScoreAlt : P.tdScore);
      }

      if (pas !== null) {
        colValues[11].push(pas);
        sh.setCell(r, 16, pas, pas < kkm ? P.tdScoreRemedial : (alt ? P.tdScoreAlt : P.tdScore));
      } else {
        sh.setCell(r, 16, null, alt ? P.tdScoreAlt : P.tdScore);
      }

      // Compute cached NR matching our live Excel formula
      const validSum = [];
      if (pts !== null) validSum.push(pts);
      if (pas !== null) validSum.push(pas);

      let nrCached = "";
      if (validTp.length > 0 && validSum.length > 0) {
        const avgF = validTp.reduce((a, b) => a + b, 0) / validTp.length;
        const avgS = validSum.reduce((a, b) => a + b, 0) / validSum.length;
        nrCached = Math.round((formatifWeight / 100) * avgF + (sumatifWeight / 100) * avgS);
      } else if (validTp.length > 0) {
        nrCached = Math.round(validTp.reduce((a, b) => a + b, 0) / validTp.length);
      } else if (validSum.length > 0) {
        nrCached = Math.round(validSum.reduce((a, b) => a + b, 0) / validSum.length);
      }
      if (typeof nrCached === "number") colValues[12].push(nrCached);

      const nrFormula = `IF(AND(COUNT(E${r}:N${r})=0,COUNT(O${r}:P${r})=0),"",IF(COUNT(O${r}:P${r})=0,ROUND(AVERAGE(E${r}:N${r}),0),IF(COUNT(E${r}:N${r})=0,ROUND(AVERAGE(O${r}:P${r}),0),ROUND((N$5/100)*AVERAGE(E${r}:N${r})+(P$5/100)*AVERAGE(O${r}:P${r}),0))))`;
      const nrStyle = (typeof nrCached === "number" && nrCached < kkm) ? P.tdNrRemedial : P.tdNr;
      sh.setCell(r, 17, nrCached, nrStyle, {
        formula: nrFormula,
        resultType: typeof nrCached === "number" ? "num" : "str"
      });

      // Live Deskripsi Kompetensi Formulas (R = Highest TP, S = Lowest TP)
      const tpCols = ["E", "F", "G", "H", "I", "J", "K", "L", "M", "N"];
      const buildExtremeLookup = (fnName) => {
        let expr = '""';
        for (let i = tpCols.length - 1; i >= 0; i--) {
          const cl = tpCols[i];
          expr = `IF(AND(ISNUMBER(${cl}${r}),${fnName}(E${r}:N${r})=${cl}${r}),${cl}$8,${expr})`;
        }
        return expr;
      };
      const maxFormula = `IF(COUNT(E${r}:N${r})=0,"",CONCATENATE(R$8," ",${buildExtremeLookup("MAX")}))`;
      const minFormula = `IF(COUNT(E${r}:N${r})=0,"",CONCATENATE(S$8," ",${buildExtremeLookup("MIN")}))`;

      const maxCached = maxTpIdx >= 0 ? `Menunjukkan pemahaman dalam ${tp10[maxTpIdx]}` : "";
      const minCached = minTpIdx >= 0 ? `Membutuhkan bimbingan dalam ${tp10[minTpIdx]}` : "";

      sh.setCell(r, 18, maxCached, P.tdDesc, { formula: maxFormula, resultType: "str" });
      sh.setCell(r, 19, minCached, P.tdDesc, { formula: minFormula, resultType: "str" });

      // Adjust row height cleanly when descriptions wrap
      const maxDescLen = Math.max(maxCached.length, minCached.length);
      sh.setRowHeight(r, maxDescLen > 75 ? 36 : (maxDescLen > 40 ? 28 : 22));
      r++;
    });

    const dataEndRow = Math.max(dataStartRow, r - 1);
    if (students.length > 0) {
      sh.setMergedValue(dataStartRow, 1, dataEndRow, 1, formatClassDotLabel(className), P.klsVertical);

      // Summary Footer Rows (Rata-rata, Tertinggi, Terendah, Tuntas KKM)
      const avgRow = r;
      const maxRow = r + 1;
      const minRow = r + 2;
      const kkmRow = r + 3;
      sh.setRowHeight(avgRow, 23);
      sh.setRowHeight(maxRow, 22);
      sh.setRowHeight(minRow, 22);
      sh.setRowHeight(kkmRow, 23);

      sh.setMergedValue(avgRow, 1, avgRow, 4, "RATA-RATA KELAS", P.sumLabel);
      sh.setMergedValue(maxRow, 1, maxRow, 4, "NILAI TERTINGGI", P.sumLabel);
      sh.setMergedValue(minRow, 1, minRow, 4, "NILAI TERENDAH", P.sumLabel);
      sh.setMergedValue(kkmRow, 1, kkmRow, 4, `JUMLAH TUNTAS KKM (>= ${kkm})`, P.sumLabel);

      for (let idx = 0; idx < 13; idx++) {
        const c = 5 + idx;
        const cl = colLetter(c);
        const vals = colValues[idx];
        const isNrCol = c === 17;

        const avgCached = vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : "";
        const maxCached = vals.length ? Math.max(...vals) : "";
        const minCached = vals.length ? Math.min(...vals) : "";
        const passCached = vals.filter(v => v >= kkm).length;

        sh.setCell(avgRow, c, avgCached, isNrCol ? P.sumHighlight : P.sumDec, {
          formula: `IF(COUNT(${cl}${dataStartRow}:${cl}${dataEndRow})=0,"",ROUND(AVERAGE(${cl}${dataStartRow}:${cl}${dataEndRow}),1))`,
          resultType: vals.length ? "num" : "str"
        });
        sh.setCell(maxRow, c, maxCached, P.sumNum, {
          formula: `IF(COUNT(${cl}${dataStartRow}:${cl}${dataEndRow})=0,"",MAX(${cl}${dataStartRow}:${cl}${dataEndRow}))`,
          resultType: vals.length ? "num" : "str"
        });
        sh.setCell(minRow, c, minCached, P.sumNum, {
          formula: `IF(COUNT(${cl}${dataStartRow}:${cl}${dataEndRow})=0,"",MIN(${cl}${dataStartRow}:${cl}${dataEndRow}))`,
          resultType: vals.length ? "num" : "str"
        });
        sh.setCell(kkmRow, c, passCached, isNrCol ? P.sumHighlightInt : P.sumNum, {
          formula: `COUNTIF(${cl}${dataStartRow}:${cl}${dataEndRow},">=${kkm}")`
        });
      }

      // Summary side metrics in columns R & S
      const gradedTotal = colValues[12].length;
      const passTotal = colValues[12].filter(v => v >= kkm).length;
      const failTotal = colValues[12].filter(v => v < kkm).length;
      const passRate = gradedTotal > 0 ? passTotal / gradedTotal : 0;

      sh.setCell(avgRow, 18, "Jumlah Siswa Terdaftar", P.sumLabel);
      sh.setCell(avgRow, 19, students.length, P.sumNum, { formula: `COUNTA(D${dataStartRow}:D${dataEndRow})` });

      sh.setCell(maxRow, 18, "Siswa Sudah Memiliki Nilai Rapor", P.sumLabel);
      sh.setCell(maxRow, 19, gradedTotal, P.sumNum, { formula: `COUNT(Q${dataStartRow}:Q${dataEndRow})` });

      sh.setCell(minRow, 18, `Perlu Remedial (< ${kkm})`, P.sumLabel);
      sh.setCell(minRow, 19, failTotal, P.sumNum, { formula: `COUNTIF(Q${dataStartRow}:Q${dataEndRow},"<${kkm}")` });

      sh.setCell(kkmRow, 18, "Persentase Ketuntasan KKM", P.sumLabel);
      sh.setCell(kkmRow, 19, passRate, P.sumPct, {
        formula: `IF(COUNT(Q${dataStartRow}:Q${dataEndRow})=0,0,COUNTIF(Q${dataStartRow}:Q${dataEndRow},">=${kkm}")/COUNT(Q${dataStartRow}:Q${dataEndRow}))`
      });

      r = kkmRow + 2;
    }

    addSignatureBlock(sh, P, r, 16, 19, teacherName, "Guru Mata Pelajaran,");

    sh.freeze(4, 8);
    sh.setPrint({ orientation: "landscape", fitToWidth: 1, fitToHeight: students.length <= 40 ? 1 : 0, repeatRows: "$1:$8" });
    return sh;
  }

  // ==========================================================================
  // 9. SHEET BUILDER C — DAFTAR ABSENSI / PRESENSI KEHADIRAN
  // ==========================================================================
  function addDaftarAbsensiSheet(wb, P, opts) {
    const className = opts.className || "XI DKV 1";
    const sh = wb.addSheet(opts.sheetName || `Absensi ${className}`);
    sh.setTabColor("2563EB");

    const teacherName = opts.teacherName || "Adrian Ali Muthi, S.Ds";
    const subjectLabel = opts.subjectLabel || "Editing Audio & Video";
    const academicYear = opts.academicYear || "2026/2027";
    const sessions = Array.isArray(opts.sessions) && opts.sessions.length
      ? opts.sessions
      : [
        { key: "M01", label: "M1" }, { key: "M02", label: "M2" }, { key: "M03", label: "M3" },
        { key: "M04", label: "M4" }, { key: "M05", label: "M5" }, { key: "M06", label: "M6" },
        { key: "M07", label: "M7" }
      ];
    const students = Array.isArray(opts.students) ? opts.students : [];

    const sessCount = sessions.length;
    const firstSessCol = 6; // F
    const lastSessCol = firstSessCol + sessCount - 1;
    const hCol = lastSessCol + 1;
    const sCol = lastSessCol + 2;
    const iCol = lastSessCol + 3;
    const aCol = lastSessCol + 4;
    const pctCol = lastSessCol + 5;
    const totalCols = pctCol;

    const widths = [
      7.5,  // A: KLS
      5.5,  // B: NO
      14,   // C: NIS
      36,   // D: NAMA SISWA
      6.5   // E: L/P
    ];
    for (let i = 0; i < sessCount; i++) {
      const lbl = String(sessions[i].label || "");
      widths.push(lbl.length > 5 ? 11 : 7.5);
    }
    widths.push(7.5, 7.5, 7.5, 7.5, 11.5); // H, S, I, A, % HADIR
    sh.setColWidths(widths);

    // Row 1: Banner
    sh.setRowHeight(1, 44);
    sh.setMergedValue(1, 1, 1, totalCols, "DAFTAR HADIR / ABSENSI SISWA", P.banner);

    // Row 2-4: Metadata
    sh.setRowHeight(2, 22);
    sh.setMergedValue(2, 1, 2, 3, "Nama Guru Mata Pelajaran  :", P.metaLabel);
    sh.setMergedValue(2, 4, 2, totalCols, teacherName, P.metaValue);

    sh.setRowHeight(3, 22);
    sh.setMergedValue(3, 1, 3, 3, "Mata Pelajaran  :", P.metaLabel);
    sh.setMergedValue(3, 4, 3, totalCols, `${subjectLabel}   •   Kelas ${className}   •   Tahun Pembelajaran ${academicYear}`, P.metaValue);

    sh.setRowHeight(4, 22);
    sh.setMergedValue(4, 1, 4, 3, "Keterangan Kode  :", P.metaLabel);
    sh.setMergedValue(4, 4, 4, totalCols, `H = Hadir   |   S = Sakit   |   I = Izin   |   A = Alfa   |   - = Belum Tercatat   •   Diekspor: ${formatIndonesianDate(new Date())}`, P.infoStrip);

    // Row 5: Slim spacer
    sh.setRowHeight(5, 8);

    // Row 6-7: Grouped Headers
    sh.setRowHeight(6, 26);
    sh.setRowHeight(7, 24);
    sh.setMergedValue(6, 1, 7, 1, "KLS", P.thGray);
    sh.setMergedValue(6, 2, 7, 2, "NO", P.thGray);
    sh.setMergedValue(6, 3, 7, 3, "NIS", P.thGray);
    sh.setMergedValue(6, 4, 7, 4, "NAMA SISWA", P.thGray);
    sh.setMergedValue(6, 5, 7, 5, "L/P", P.thGray);

    sh.setMergedValue(6, firstSessCol, 6, lastSessCol, "PERTEMUAN / SESI KEHADIRAN", P.thGreenGroup);
    for (let i = 0; i < sessCount; i++) {
      sh.setCell(7, firstSessCol + i, sessions[i].label || sessions[i].key, P.thWeekGold);
    }

    sh.setMergedValue(6, hCol, 6, pctCol, "REKAP KEHADIRAN", P.thGreenGroup);
    sh.setCell(7, hCol, "H", P.attH);
    sh.setCell(7, sCol, "S", P.attS);
    sh.setCell(7, iCol, "I", P.attI);
    sh.setCell(7, aCol, "A", P.attA);
    sh.setCell(7, pctCol, "% HADIR", P.thGreenSub);

    // Rows 8..: Students
    const dataStartRow = 8;
    let r = dataStartRow;
    const sessStats = Array.from({ length: sessCount }, () => ({ H: 0, S: 0, I: 0, A: 0 }));
    let grandH = 0, grandS = 0, grandI = 0, grandA = 0;
    const pctList = [];

    const firstSessLet = colLetter(firstSessCol);
    const lastSessLet = colLetter(lastSessCol);
    const hLet = colLetter(hCol);
    const aLet = colLetter(aCol);

    students.forEach((st, idx) => {
      sh.setRowHeight(r, 21);
      const alt = idx % 2 === 1;
      const isOut = st.status === "keluar";

      sh.setCell(r, 2, idx + 1, alt ? P.tdNoAlt : P.tdNo);
      sh.setCell(r, 3, String(st.nis || ""), alt ? P.tdNisAlt : P.tdNis, { forceText: true });
      sh.setCell(r, 4, isOut ? `${st.name} (Keluar)` : String(st.name || ""), isOut ? P.tdNameMuted : (alt ? P.tdNameAlt : P.tdName));
      sh.setCell(r, 5, String(st.gender || "-"), alt ? P.tdCenterAlt : P.tdCenter);

      const rec = st.sessions || {};
      let cH = 0, cS = 0, cI = 0, cA = 0;

      for (let i = 0; i < sessCount; i++) {
        const code = normalizeAttendanceCode(rec[sessions[i].key]);
        if (code === "H") {
          cH++; sessStats[i].H++;
          sh.setCell(r, firstSessCol + i, "H", P.attH);
        } else if (code === "S") {
          cS++; sessStats[i].S++;
          sh.setCell(r, firstSessCol + i, "S", P.attS);
        } else if (code === "I") {
          cI++; sessStats[i].I++;
          sh.setCell(r, firstSessCol + i, "I", P.attI);
        } else if (code === "A") {
          cA++; sessStats[i].A++;
          sh.setCell(r, firstSessCol + i, "A", P.attA);
        } else {
          sh.setCell(r, firstSessCol + i, "-", alt ? P.attEmptyAlt : P.attEmpty);
        }
      }

      grandH += cH; grandS += cS; grandI += cI; grandA += cA;
      const recorded = cH + cS + cI + cA;
      const pctVal = recorded > 0 ? (cH / recorded) : 0;
      if (recorded > 0) pctList.push(pctVal);

      sh.setCell(r, hCol, cH, P.attNumH, { formula: `COUNTIF(${firstSessLet}${r}:${lastSessLet}${r},"H")` });
      sh.setCell(r, sCol, cS, P.attNumS, { formula: `COUNTIF(${firstSessLet}${r}:${lastSessLet}${r},"S")` });
      sh.setCell(r, iCol, cI, P.attNumI, { formula: `COUNTIF(${firstSessLet}${r}:${lastSessLet}${r},"I")` });
      sh.setCell(r, aCol, cA, P.attNumA, { formula: `COUNTIF(${firstSessLet}${r}:${lastSessLet}${r},"A")` });
      sh.setCell(r, pctCol, pctVal, (recorded > 0 && pctVal < 0.75) ? P.attPctWarn : P.attPctGood, {
        formula: `IF(SUM(${hLet}${r}:${aLet}${r})=0,0,${hLet}${r}/SUM(${hLet}${r}:${aLet}${r}))`
      });
      r++;
    });

    const dataEndRow = Math.max(dataStartRow, r - 1);
    if (students.length > 0) {
      sh.setMergedValue(dataStartRow, 1, dataEndRow, 1, formatClassDotLabel(className), P.klsVertical);

      const summaryDefs = [
        { label: "TOTAL HADIR (H)", code: "H", style: P.attNumH, grand: grandH, targetCol: hCol },
        { label: "TOTAL SAKIT (S)", code: "S", style: P.attNumS, grand: grandS, targetCol: sCol },
        { label: "TOTAL IZIN (I)", code: "I", style: P.attNumI, grand: grandI, targetCol: iCol },
        { label: "TOTAL ALFA (A)", code: "A", style: P.attNumA, grand: grandA, targetCol: aCol }
      ];

      summaryDefs.forEach((def, sIdx) => {
        const sr = r + sIdx;
        sh.setRowHeight(sr, 22);
        sh.setMergedValue(sr, 1, sr, 5, def.label, P.sumLabel);
        for (let i = 0; i < sessCount; i++) {
          const cl = colLetter(firstSessCol + i);
          sh.setCell(sr, firstSessCol + i, sessStats[i][def.code], def.style, {
            formula: `COUNTIF(${cl}${dataStartRow}:${cl}${dataEndRow},"${def.code}")`
          });
        }
        sh.setCell(sr, hCol, sIdx === 0 ? grandH : null, sIdx === 0 ? P.sumNum : P.sumLabel, sIdx === 0 ? { formula: `SUM(${hLet}${dataStartRow}:${hLet}${dataEndRow})` } : undefined);
        sh.setCell(sr, sCol, sIdx === 1 ? grandS : null, sIdx === 1 ? P.sumNum : P.sumLabel, sIdx === 1 ? { formula: `SUM(${colLetter(sCol)}${dataStartRow}:${colLetter(sCol)}${dataEndRow})` } : undefined);
        sh.setCell(sr, iCol, sIdx === 2 ? grandI : null, sIdx === 2 ? P.sumNum : P.sumLabel, sIdx === 2 ? { formula: `SUM(${colLetter(iCol)}${dataStartRow}:${colLetter(iCol)}${dataEndRow})` } : undefined);
        sh.setCell(sr, aCol, sIdx === 3 ? grandA : null, sIdx === 3 ? P.sumNum : P.sumLabel, sIdx === 3 ? { formula: `SUM(${aLet}${dataStartRow}:${aLet}${dataEndRow})` } : undefined);

        if (sIdx === 0) {
          const avgPct = pctList.length ? (pctList.reduce((a, b) => a + b, 0) / pctList.length) : 0;
          sh.setCell(sr, pctCol, avgPct, P.sumPct, {
            formula: `IF(COUNT(${colLetter(pctCol)}${dataStartRow}:${colLetter(pctCol)}${dataEndRow})=0,0,AVERAGE(${colLetter(pctCol)}${dataStartRow}:${colLetter(pctCol)}${dataEndRow}))`
          });
        } else {
          sh.setCell(sr, pctCol, "", P.sumLabel);
        }
      });

      r += summaryDefs.length + 2;
    }

    const sigLeft = Math.max(4, totalCols - 4);
    addSignatureBlock(sh, P, r, sigLeft, totalCols, teacherName, "Guru Mata Pelajaran,");

    sh.freeze(5, 7);
    sh.setPrint({ orientation: "landscape", fitToWidth: 1, fitToHeight: students.length <= 40 ? 1 : 0, repeatRows: "$1:$7" });

    return {
      sheet: sh,
      sheetName: sh.name,
      hCol,
      sCol,
      iCol,
      aCol,
      pctCol,
      startRow: dataStartRow
    };
  }

  // ==========================================================================
  // 10. SHEET BUILDER D — DETAIL SESI PRESENSI AKTIF (QR / WAKTU / CATATAN)
  // ==========================================================================
  function addDetailSesiAbsensiSheet(wb, P, opts) {
    const className = opts.className || "XI DKV 1";
    const sessionLabel = opts.sessionLabel || "Minggu 1";
    const sh = wb.addSheet(opts.sheetName || `Detail ${sessionLabel}`);
    sh.setTabColor("0EA5E9");

    const teacherName = opts.teacherName || "Adrian Ali Muthi, S.Ds";
    const subjectLabel = opts.subjectLabel || "Editing Audio & Video";
    const rows = Array.isArray(opts.rows) ? opts.rows : [];

    sh.setColWidths([7.5, 5.5, 14, 34, 6.5, 15, 28, 16, 30]);

    sh.setRowHeight(1, 42);
    sh.setMergedValue(1, 1, 1, 9, `DETAIL PRESENSI SESI — ${sessionLabel.toUpperCase()}`, P.banner);

    sh.setRowHeight(2, 22);
    sh.setMergedValue(2, 1, 2, 3, "Nama Guru  :", P.metaLabel);
    sh.setMergedValue(2, 4, 2, 9, teacherName, P.metaValue);

    sh.setRowHeight(3, 22);
    sh.setMergedValue(3, 1, 3, 3, "Mata Pelajaran & Kelas  :", P.metaLabel);
    sh.setMergedValue(3, 4, 3, 9, `${subjectLabel}   •   ${className}   •   Sesi: ${sessionLabel}`, P.metaValue);

    sh.setRowHeight(4, 8);

    sh.setRowHeight(5, 26);
    const headers = ["KLS", "NO", "NIS", "NAMA SISWA", "L/P", "STATUS", "METODE PRESENSI", "WAKTU (WIB)", "CATATAN / ALASAN"];
    headers.forEach((h, i) => sh.setCell(5, i + 1, h, i < 5 ? P.thGray : P.thGreenSub));

    const dataStartRow = 6;
    let r = dataStartRow;
    let cH = 0, cS = 0, cI = 0, cA = 0, cWait = 0;

    rows.forEach((row, idx) => {
      sh.setRowHeight(r, 21);
      const alt = idx % 2 === 1;
      const stCode = normalizeAttendanceCode(row.status);
      let statusLabel = "Belum Scan";
      let statusStyle = alt ? P.attEmptyAlt : P.attEmpty;
      if (stCode === "H") { statusLabel = "Hadir"; statusStyle = P.attH; cH++; }
      else if (stCode === "S") { statusLabel = "Sakit"; statusStyle = P.attS; cS++; }
      else if (stCode === "I") { statusLabel = "Izin"; statusStyle = P.attI; cI++; }
      else if (stCode === "A") { statusLabel = "Alfa"; statusStyle = P.attA; cA++; }
      else { cWait++; }

      sh.setCell(r, 2, idx + 1, alt ? P.tdNoAlt : P.tdNo);
      sh.setCell(r, 3, String(row.nis || ""), alt ? P.tdNisAlt : P.tdNis, { forceText: true });
      sh.setCell(r, 4, String(row.name || ""), alt ? P.tdNameAlt : P.tdName);
      sh.setCell(r, 5, String(row.gender || "-"), alt ? P.tdCenterAlt : P.tdCenter);
      sh.setCell(r, 6, statusLabel, statusStyle);
      sh.setCell(r, 7, String(row.method || "-"), alt ? P.tdWrapAlt : P.tdWrap);
      sh.setCell(r, 8, String(row.timeLabel || "-"), alt ? P.tdCenterAlt : P.tdCenter);
      sh.setCell(r, 9, String(row.note || "-"), alt ? P.tdWrapAlt : P.tdWrap);
      r++;
    });

    const dataEndRow = Math.max(dataStartRow, r - 1);
    if (rows.length > 0) {
      sh.setMergedValue(dataStartRow, 1, dataEndRow, 1, formatClassDotLabel(className), P.klsVertical);
      sh.setRowHeight(r, 24);
      sh.setMergedValue(r, 1, r, 4, "RINGKASAN SESI AKTIF", P.sumLabel);
      sh.setCell(r, 5, rows.length, P.sumNum, { formula: `COUNTA(D${dataStartRow}:D${dataEndRow})` });
      sh.setMergedValue(r, 6, r, 9, `Hadir: ${cH}   |   Sakit: ${cS}   |   Izin: ${cI}   |   Alfa: ${cA}   |   Belum Scan: ${cWait}`, P.infoStrip);
      r += 2;
    }

    addSignatureBlock(sh, P, r, 7, 9, teacherName, "Guru Mata Pelajaran,");
    sh.freeze(4, 5);
    sh.setPrint({ orientation: "landscape", fitToWidth: 1, fitToHeight: rows.length <= 40 ? 1 : 0, repeatRows: "$1:$5" });
    return sh;
  }

  // ==========================================================================
  // 11. SHEET BUILDER E — PENILAIAN SIKAP & KARAKTER
  // ==========================================================================
  function addSikapSheet(wb, P, opts) {
    const className = opts.className || "XI DKV 1";
    const sh = wb.addSheet(opts.sheetName || `Sikap ${className}`);
    sh.setTabColor("7030A0");

    const teacherName = opts.teacherName || "Adrian Ali Muthi, S.Ds";
    const subjectLabel = opts.subjectLabel || "Editing Audio & Video";
    const academicYear = opts.academicYear || "2026/2027";
    const students = Array.isArray(opts.students) ? opts.students : [];

    sh.setColWidths([7.5, 5.5, 14, 36, 6.5, 13, 13, 16, 20, 34]);

    sh.setRowHeight(1, 44);
    sh.setMergedValue(1, 1, 1, 10, "PENILAIAN SIKAP & KARAKTER SISWA", P.banner);

    sh.setRowHeight(2, 22);
    sh.setMergedValue(2, 1, 2, 3, "Nama Guru Mata Pelajaran  :", P.metaLabel);
    sh.setMergedValue(2, 4, 2, 10, teacherName, P.metaValue);

    sh.setRowHeight(3, 22);
    sh.setMergedValue(3, 1, 3, 3, "Mata Pelajaran  :", P.metaLabel);
    sh.setMergedValue(3, 4, 3, 10, `${subjectLabel}   •   Kelas ${className}   •   Tahun Pembelajaran ${academicYear}`, P.metaValue);

    sh.setRowHeight(4, 8);
    sh.setRowHeight(5, 28);
    const headers = ["KLS", "NO", "NIS", "NAMA SISWA", "L/P", "DISIPLIN", "KEAKTIFAN", "TANGGUNG JAWAB", "PREDIKAT SIKAP", "CATATAN PERILAKU"];
    headers.forEach((h, i) => sh.setCell(5, i + 1, h, i < 5 ? P.thGray : P.thGreenSub));

    const badgeStyle = (g) => {
      const u = String(g || "A").toUpperCase();
      if (u.startsWith("A")) return P.attH;
      if (u.startsWith("B")) return P.attI;
      if (u.startsWith("C")) return P.attS;
      return P.attA;
    };

    const dataStartRow = 6;
    let r = dataStartRow;
    let cntA = 0, cntB = 0, cntC = 0, cntD = 0;

    students.forEach((st, idx) => {
      sh.setRowHeight(r, 22);
      const alt = idx % 2 === 1;
      const isOut = st.status === "keluar";
      const pred = String(st.predicate || "A (Sangat Baik)");
      if (pred.startsWith("A")) cntA++;
      else if (pred.startsWith("B")) cntB++;
      else if (pred.startsWith("C")) cntC++;
      else cntD++;

      sh.setCell(r, 2, idx + 1, alt ? P.tdNoAlt : P.tdNo);
      sh.setCell(r, 3, String(st.nis || ""), alt ? P.tdNisAlt : P.tdNis, { forceText: true });
      sh.setCell(r, 4, isOut ? `${st.name} (Keluar)` : String(st.name || ""), isOut ? P.tdNameMuted : (alt ? P.tdNameAlt : P.tdName));
      sh.setCell(r, 5, String(st.gender || "-"), alt ? P.tdCenterAlt : P.tdCenter);
      sh.setCell(r, 6, String(st.discipline || "A"), badgeStyle(st.discipline));
      sh.setCell(r, 7, String(st.activity || "A"), badgeStyle(st.activity));
      sh.setCell(r, 8, String(st.teamwork || "A"), badgeStyle(st.teamwork));
      sh.setCell(r, 9, pred, badgeStyle(pred));
      sh.setCell(r, 10, String(st.note || "-"), alt ? P.tdWrapAlt : P.tdWrap);
      r++;
    });

    const dataEndRow = Math.max(dataStartRow, r - 1);
    if (students.length > 0) {
      sh.setMergedValue(dataStartRow, 1, dataEndRow, 1, formatClassDotLabel(className), P.klsVertical);
      sh.setRowHeight(r, 24);
      sh.setMergedValue(r, 1, r, 4, "REKAP PREDIKAT SIKAP", P.sumLabel);
      sh.setCell(r, 5, students.length, P.sumNum, { formula: `COUNTA(D${dataStartRow}:D${dataEndRow})` });
      sh.setMergedValue(r, 6, r, 10, `A (Sangat Baik): ${cntA}   |   B (Baik): ${cntB}   |   C (Cukup): ${cntC}   |   D (Kurang): ${cntD}`, P.infoStrip);
      r += 2;
    }

    addSignatureBlock(sh, P, r, 8, 10, teacherName, "Guru Mata Pelajaran,");
    sh.freeze(5, 5);
    sh.setPrint({ orientation: "landscape", fitToWidth: 1, fitToHeight: students.length <= 40 ? 1 : 0, repeatRows: "$1:$5" });
    return sh;
  }

  // ==========================================================================
  // 12. SHEET BUILDER F — REKAP PENGUMPULAN KARYA / TUGAS SISWA
  // ==========================================================================
  function addRekapTugasSheet(wb, P, opts) {
    const sh = wb.addSheet(opts.sheetName || "Rekap Tugas Karya");
    sh.setTabColor("D97706");

    const teacherName = opts.teacherName || "Adrian Ali Muthi, S.Ds";
    const subjectLabel = opts.subjectLabel || "Desain Komunikasi Visual";
    const classLabel = opts.classLabel || "Semua Kelas DKV";
    const rows = Array.isArray(opts.rows) ? opts.rows : [];

    sh.setColWidths([5.5, 23, 12, 14, 28, 28, 32, 14, 10, 26, 20]);

    sh.setRowHeight(1, 44);
    sh.setMergedValue(1, 1, 1, 11, "REKAP PENGUMPULAN KARYA & TUGAS SISWA", P.banner);

    sh.setRowHeight(2, 22);
    sh.setMergedValue(2, 1, 2, 3, "Guru Pengampu  :", P.metaLabel);
    sh.setMergedValue(2, 4, 2, 11, teacherName, P.metaValue);

    sh.setRowHeight(3, 22);
    sh.setMergedValue(3, 1, 3, 3, "Mata Pelajaran & Kelas  :", P.metaLabel);
    sh.setMergedValue(3, 4, 3, 11, `${subjectLabel}   •   ${classLabel}   •   Diekspor: ${formatIndonesianDate(new Date())}`, P.metaValue);

    sh.setRowHeight(4, 8);
    sh.setRowHeight(5, 28);
    const headers = [
      "NO", "WAKTU KIRIM", "KELAS", "NIS", "NAMA SISWA / PERWAKILAN",
      "KELOMPOK / ANGGOTA", "JUDUL TUGAS", "STATUS", "NILAI", "CATATAN / FEEDBACK", "TAUTAN KARYA"
    ];
    headers.forEach((h, i) => sh.setCell(5, i + 1, h, i < 5 ? P.thGray : P.thGreenSub));

    const dataStartRow = 6;
    let r = dataStartRow;
    const scores = [];

    rows.forEach((item, idx) => {
      const alt = idx % 2 === 1;
      const hasScore = item.score !== null && item.score !== undefined && item.score !== "" && Number.isFinite(Number(item.score));
      const sc = hasScore ? Number(item.score) : null;
      if (sc !== null) scores.push(sc);

      const members = String(item.members || "").replace(/\r?\n/g, " | ").trim();
      const groupInfo = [item.groupNum, members].filter(Boolean).join(" — ") || "-";
      const url = String(item.fileUrl || "").trim();
      const validHttp = /^https?:\/\//i.test(url);

      sh.setCell(r, 1, idx + 1, alt ? P.tdNoAlt : P.tdNo);
      sh.setCell(r, 2, String(item.submittedAt || "-"), alt ? P.tdCenterAlt : P.tdCenter);
      sh.setCell(r, 3, String(item.className || "-"), alt ? P.tdCenterAlt : P.tdCenter);
      sh.setCell(r, 4, String(item.nis || "-"), alt ? P.tdNisAlt : P.tdNis, { forceText: true });
      sh.setCell(r, 5, String(item.studentName || "-"), alt ? P.tdNameAlt : P.tdName);
      sh.setCell(r, 6, groupInfo, alt ? P.tdWrapAlt : P.tdWrap);
      sh.setCell(r, 7, String(item.taskTitle || "-"), alt ? P.tdWrapAlt : P.tdWrap);
      sh.setCell(r, 8, hasScore ? "Sudah Dinilai" : (item.status || "Menunggu"), hasScore ? P.attH : P.attS);
      sh.setCell(r, 9, sc, sc !== null ? (sc < 75 ? P.tdScoreRemedial : P.tdNr) : (alt ? P.tdCenterAlt : P.tdCenter));
      sh.setCell(r, 10, String(item.feedback || "-"), alt ? P.tdWrapAlt : P.tdWrap);
      sh.setCell(r, 11, validHttp ? "Buka File Drive" : "-", validHttp ? (alt ? P.tdLinkAlt : P.tdLink) : (alt ? P.tdCenterAlt : P.tdCenter), validHttp ? { hyperlink: url } : undefined);

      const tall = groupInfo.length > 42 || String(item.taskTitle || "").length > 42;
      sh.setRowHeight(r, tall ? 30 : 22);
      r++;
    });

    const dataEndRow = Math.max(dataStartRow, r - 1);
    if (rows.length > 0) {
      sh.setRowHeight(r, 24);
      sh.setMergedValue(r, 1, r, 7, "TOTAL KARYA & RATA-RATA NILAI", P.sumLabel);
      sh.setCell(r, 8, rows.length, P.sumNum, { formula: `COUNTA(E${dataStartRow}:E${dataEndRow})` });
      const avgVal = scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : "";
      sh.setCell(r, 9, avgVal, P.sumHighlight, {
        formula: `IF(COUNT(I${dataStartRow}:I${dataEndRow})=0,"",ROUND(AVERAGE(I${dataStartRow}:I${dataEndRow}),1))`,
        resultType: scores.length ? "num" : "str"
      });
      sh.setMergedValue(r, 10, r, 11, `Dinilai: ${scores.length}   |   Menunggu: ${rows.length - scores.length}`, P.infoStrip);
      r += 2;
    }

    addSignatureBlock(sh, P, r, 9, 11, teacherName, "Guru Mata Pelajaran,");
    sh.freeze(5, 5);
    sh.setPrint({ orientation: "landscape", fitToWidth: 1, fitToHeight: 0, repeatRows: "$1:$5" });
    return sh;
  }

  // ==========================================================================
  // 13. BROWSER DOWNLOAD TRIGGER & HIGH-LEVEL EXPORT API
  // ==========================================================================
  function triggerXlsxDownload(bytes, filename) {
    const cleanName = String(filename || "Laporan_SMK_Bina_Bangsa.xlsx").endsWith(".xlsx")
      ? String(filename)
      : (String(filename) + ".xlsx");

    if (typeof document === "undefined" || typeof Blob === "undefined") {
      return { bytes, filename: cleanName };
    }
    const blob = new Blob([bytes], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = cleanName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => {
      try { URL.revokeObjectURL(url); } catch (e) {}
    }, 4000);
    return { bytes, filename: cleanName };
  }

  /**
   * 1) Export Daftar Nilai (Format Penilaian Resmi SMK Bina Bangsa)
   *    Sheets: [Wali Kelas] + [1 Format Penilaian sheet per class]
   */
  function buildDaftarNilaiWorkbook(payload) {
    const p = payload || {};
    const wb = createWorkbook({
      title: `Format Penilaian — ${p.subjectLabel || "DKV"}`,
      creator: p.teacherName || "SMK Bina Bangsa — Portal DKV"
    });
    const P = createOfficialPaletteStyles(wb.styles);
    const classes = Array.isArray(p.classes) ? p.classes : [];

    // Sheet 1: Wali Kelas (with real S/I/A attendance summary)
    addWaliKelasSheet(wb, P, {
      sheetName: "Wali Kelas",
      teacherName: p.teacherName,
      subjectLabel: p.subjectLabel,
      academicYear: p.academicYear || "2026/2027",
      classGroups: classes.map(c => ({ className: c.className, students: c.students }))
    });

    // Sheet 2+: Format Penilaian per class
    classes.forEach(cls => {
      addFormatPenilaianSheet(wb, P, {
        sheetName: cls.sheetName || cls.className,
        className: cls.className,
        teacherName: p.teacherName,
        subjectLabel: cls.subjectLabel || p.subjectLabel,
        academicYear: p.academicYear || "2026/2027",
        kkm: cls.kkm != null ? cls.kkm : (p.kkm != null ? p.kkm : 75),
        formatifWeight: cls.formatifWeight != null ? cls.formatifWeight : (p.formatifWeight != null ? p.formatifWeight : 60),
        sumatifWeight: cls.sumatifWeight != null ? cls.sumatifWeight : (p.sumatifWeight != null ? p.sumatifWeight : 40),
        tpLabels: cls.tpLabels || p.tpLabels || getDefaultTpDescriptions(cls.subjectKey || p.subjectKey),
        students: cls.students
      });
    });

    return wb;
  }

  function exportDaftarNilaiXlsx(payload) {
    const wb = buildDaftarNilaiWorkbook(payload);
    const p = payload || {};
    const clsSlug = (p.classes && p.classes.length === 1)
      ? safeFilename(p.classes[0].className)
      : "Semua_Kelas_DKV";
    const filename = p.filename || `Format_Penilaian_${safeFilename(p.subjectCode || p.subjectLabel || "DKV")}_${clsSlug}_26-27.xlsx`;
    return triggerXlsxDownload(wb.toBytes(), filename);
  }

  /**
   * 2) Export Daftar Absensi (Presensi Mingguan + Rekap Wali Kelas + Opsional Detail Sesi)
   */
  function buildDaftarAbsensiWorkbook(payload) {
    const p = payload || {};
    const wb = createWorkbook({
      title: `Daftar Absensi — ${p.subjectLabel || "DKV"}`,
      creator: p.teacherName || "SMK Bina Bangsa — Portal DKV"
    });
    const P = createOfficialPaletteStyles(wb.styles);
    const classes = Array.isArray(p.classes) ? p.classes : [];
    const absensiRefMap = {};

    // First create Daftar Absensi sheets so Wali Kelas can link S/I/A live via formula
    classes.forEach(cls => {
      const ref = addDaftarAbsensiSheet(wb, P, {
        sheetName: cls.sheetName || (classes.length === 1 ? "Daftar Absensi" : `Absensi ${cls.className}`),
        className: cls.className,
        teacherName: p.teacherName,
        subjectLabel: cls.subjectLabel || p.subjectLabel,
        academicYear: p.academicYear || "2026/2027",
        sessions: cls.sessions || p.sessions,
        students: cls.students
      });
      absensiRefMap[cls.className] = ref;
    });

    // Wali Kelas summary sheet (linked to Daftar Absensi S/I/A columns!)
    addWaliKelasSheet(wb, P, {
      sheetName: "Wali Kelas",
      teacherName: p.teacherName,
      subjectLabel: p.subjectLabel,
      academicYear: p.academicYear || "2026/2027",
      classGroups: classes.map(c => ({ className: c.className, students: c.students })),
      absensiRefMap
    });

    // Optional Active Session Detail Sheet (QR Scan method, timestamp, reason)
    if (p.activeSessionDetail && Array.isArray(p.activeSessionDetail.rows) && p.activeSessionDetail.rows.length) {
      addDetailSesiAbsensiSheet(wb, P, {
        sheetName: `Detail ${p.activeSessionDetail.sessionLabel || "Sesi"}`,
        className: p.activeSessionDetail.className,
        teacherName: p.teacherName,
        subjectLabel: p.activeSessionDetail.subjectLabel || p.subjectLabel,
        sessionLabel: p.activeSessionDetail.sessionLabel,
        rows: p.activeSessionDetail.rows
      });
    }

    return wb;
  }

  function exportDaftarAbsensiXlsx(payload) {
    const wb = buildDaftarAbsensiWorkbook(payload);
    const p = payload || {};
    const clsSlug = (p.classes && p.classes.length === 1)
      ? safeFilename(p.classes[0].className)
      : "Semua_Kelas_DKV";
    const filename = p.filename || `Daftar_Absensi_${safeFilename(p.subjectCode || p.subjectLabel || "DKV")}_${clsSlug}_26-27.xlsx`;
    return triggerXlsxDownload(wb.toBytes(), filename);
  }

  /**
   * 3) Export Laporan Lengkap All-in-One (Wali Kelas + Format Penilaian + Daftar Absensi + Opsional Sikap)
   */
  function buildLaporanLengkapWorkbook(payload) {
    const p = payload || {};
    const wb = createWorkbook({
      title: `Laporan Lengkap Nilai & Absensi — ${p.subjectLabel || "DKV"}`,
      creator: p.teacherName || "SMK Bina Bangsa — Portal DKV"
    });
    const P = createOfficialPaletteStyles(wb.styles);
    const classes = Array.isArray(p.classes) ? p.classes : [];
    const absensiRefMap = {};

    // We add Format Penilaian, Daftar Absensi, Wali Kelas, (optional) Sikap
    // To allow Wali Kelas to link live to Daftar Absensi, compute refs cleanly:
    const single = classes.length === 1;

    classes.forEach(cls => {
      addFormatPenilaianSheet(wb, P, {
        sheetName: single ? `Nilai ${cls.className}` : `Nilai ${cls.className}`,
        className: cls.className,
        teacherName: p.teacherName,
        subjectLabel: cls.subjectLabel || p.subjectLabel,
        academicYear: p.academicYear || "2026/2027",
        kkm: cls.kkm != null ? cls.kkm : (p.kkm != null ? p.kkm : 75),
        formatifWeight: cls.formatifWeight != null ? cls.formatifWeight : (p.formatifWeight != null ? p.formatifWeight : 60),
        sumatifWeight: cls.sumatifWeight != null ? cls.sumatifWeight : (p.sumatifWeight != null ? p.sumatifWeight : 40),
        tpLabels: cls.tpLabels || p.tpLabels || getDefaultTpDescriptions(cls.subjectKey || p.subjectKey),
        students: cls.students
      });
    });

    classes.forEach(cls => {
      const ref = addDaftarAbsensiSheet(wb, P, {
        sheetName: single ? `Absensi ${cls.className}` : `Absensi ${cls.className}`,
        className: cls.className,
        teacherName: p.teacherName,
        subjectLabel: cls.subjectLabel || p.subjectLabel,
        academicYear: p.academicYear || "2026/2027",
        sessions: cls.sessions || p.sessions,
        students: cls.students
      });
      absensiRefMap[cls.className] = ref;
    });

    addWaliKelasSheet(wb, P, {
      sheetName: "Wali Kelas",
      teacherName: p.teacherName,
      subjectLabel: p.subjectLabel,
      academicYear: p.academicYear || "2026/2027",
      classGroups: classes.map(c => ({ className: c.className, students: c.students })),
      absensiRefMap
    });

    if (p.includeSikap) {
      classes.forEach(cls => {
        if (Array.isArray(cls.sikapStudents) && cls.sikapStudents.length) {
          addSikapSheet(wb, P, {
            sheetName: single ? "Penilaian Sikap" : `Sikap ${cls.className}`,
            className: cls.className,
            teacherName: p.teacherName,
            subjectLabel: cls.subjectLabel || p.subjectLabel,
            academicYear: p.academicYear || "2026/2027",
            students: cls.sikapStudents
          });
        }
      });
    }

    return wb;
  }

  function exportLaporanLengkapXlsx(payload) {
    const wb = buildLaporanLengkapWorkbook(payload);
    const p = payload || {};
    const clsSlug = (p.classes && p.classes.length === 1)
      ? safeFilename(p.classes[0].className)
      : "Semua_Kelas_DKV";
    const filename = p.filename || `Laporan_Lengkap_${safeFilename(p.subjectCode || p.subjectLabel || "DKV")}_${clsSlug}_26-27.xlsx`;
    return triggerXlsxDownload(wb.toBytes(), filename);
  }

  /**
   * 4) Export Penilaian Sikap (.xlsx)
   */
  function buildSikapWorkbook(payload) {
    const p = payload || {};
    const wb = createWorkbook({
      title: `Penilaian Sikap — ${p.subjectLabel || "DKV"}`,
      creator: p.teacherName || "SMK Bina Bangsa — Portal DKV"
    });
    const P = createOfficialPaletteStyles(wb.styles);
    addSikapSheet(wb, P, p);
    return wb;
  }

  function exportSikapXlsx(payload) {
    const wb = buildSikapWorkbook(payload);
    const p = payload || {};
    const filename = p.filename || `Penilaian_Sikap_${safeFilename(p.subjectCode || p.subjectLabel || "DKV")}_${safeFilename(p.className || "DKV")}_26-27.xlsx`;
    return triggerXlsxDownload(wb.toBytes(), filename);
  }

  /**
   * 5) Export Rekap Tugas Karya (.xlsx) with clickable Drive hyperlinks
   */
  function buildRekapTugasWorkbook(payload) {
    const p = payload || {};
    const wb = createWorkbook({
      title: `Rekap Tugas Karya — ${p.subjectLabel || "DKV"}`,
      creator: p.teacherName || "SMK Bina Bangsa — Portal DKV"
    });
    const P = createOfficialPaletteStyles(wb.styles);
    addRekapTugasSheet(wb, P, p);
    return wb;
  }

  function exportRekapTugasXlsx(payload) {
    const wb = buildRekapTugasWorkbook(payload);
    const p = payload || {};
    const dateSlug = new Date().toISOString().slice(0, 10);
    const filename = p.filename || `Rekap_Tugas_Karya_${safeFilename(p.subjectCode || p.subjectLabel || "DKV")}_${dateSlug}.xlsx`;
    return triggerXlsxDownload(wb.toBytes(), filename);
  }

  /**
   * 6) Export Hasil Quiz Arena & Log Pengawas Anti-Curang (.xlsx)
   */
  function addHasilQuizSheet(wb, P, opts) {
    const sh = wb.addSheet(opts.sheetName || "Hasil Nilai Kuis");
    sh.setTabColor("6538E8");

    const teacherName = opts.teacherName || "Guru Mata Pelajaran";
    const quizTitle = opts.quizTitle || "Evaluasi RuangKuis";
    const subjectLabel = opts.subjectLabel || "Mata Pelajaran Umum";
    const kkm = Number(opts.kkm ?? 75);
    const pin = opts.pin || "-";
    const players = Array.isArray(opts.players) ? opts.players : [];

    sh.setColWidths([7, 11, 14, 30, 10, 10, 11, 13, 13, 13, 15, 16, 24]);

    sh.setRowHeight(1, 44);
    sh.setMergedValue(1, 1, 1, 13, `DAFTAR NILAI RUANGKUIS (${quizTitle.toUpperCase()})`, P.banner);

    sh.setRowHeight(2, 22);
    sh.setMergedValue(2, 1, 2, 3, "Guru & Kode Ruang  :", P.metaLabel);
    sh.setMergedValue(2, 4, 2, 13, `${teacherName}   |   Kode PIN: ${pin}   |   KKM: ${kkm}`, P.metaValue);

    sh.setRowHeight(3, 22);
    sh.setMergedValue(3, 1, 3, 3, "Mata Pelajaran  :", P.metaLabel);
    sh.setMergedValue(3, 4, 3, 13, `${subjectLabel}   |   Diekspor: ${formatIndonesianDate(new Date())}`, P.metaValue);

    sh.setRowHeight(4, 8);
    sh.setRowHeight(5, 28);
    const headers = [
      "RANK", "NO. ABSEN", "KELAS", "NAMA PESERTA",
      "BENAR", "SALAH", "TOTAL SOAL", "NILAI (0-100)", "KETUNTASAN", "POIN", "PELANGGARAN", "STATUS",
      "KODE BUKTI NILAI"
    ];
    headers.forEach((h, i) => sh.setCell(5, i + 1, h, i < 4 ? P.thGray : P.thGreenSub));

    const dataStartRow = 6;
    let r = dataStartRow;
    const scores = [];

    players.forEach((p, idx) => {
      sh.setRowHeight(r, 22);
      const alt = idx % 2 === 1;
      const sc = Number(p.academicScore || 0);
      scores.push(sc);
      const warns = Number(p.warningCount || 0);
      const stLabel = p.status === "locked" ? "TERKUNCI" : (p.status === "finished" ? "Selesai" : "Aktif");
      const ketuntasan = sc >= kkm ? "Tuntas" : "Remedial";
      const wrong = typeof p.wrongCount === "number"
        ? p.wrongCount
        : Math.max(0, Number(p.answeredCount || 0) - Number(p.correctCount || 0));

      sh.setCell(r, 1, idx + 1, alt ? P.tdNoAlt : P.tdNo);
      sh.setCell(r, 2, String(p.absentNumber || "-"), alt ? P.tdCenterAlt : P.tdCenter);
      sh.setCell(r, 3, String(p.classCode || "-"), alt ? P.tdCenterAlt : P.tdCenter);
      sh.setCell(r, 4, String(p.name || "-"), alt ? P.tdNameAlt : P.tdName);
      sh.setCell(r, 5, Number(p.correctCount || 0), alt ? P.tdCenterAlt : P.tdCenter);
      sh.setCell(r, 6, wrong, alt ? P.tdCenterAlt : P.tdCenter);
      sh.setCell(r, 7, Number(p.totalQuestions || 0), alt ? P.tdCenterAlt : P.tdCenter);
      sh.setCell(r, 8, sc, sc < kkm ? P.tdScoreRemedial : P.tdNr);
      sh.setCell(r, 9, ketuntasan, sc < kkm ? P.attA : P.attH);
      sh.setCell(r, 10, Number(p.totalPoints || 0), alt ? P.tdCenterAlt : P.tdCenter);
      sh.setCell(r, 11, warns, warns > 2 ? P.attA : (warns > 0 ? P.attS : P.attH));
      sh.setCell(r, 12, stLabel, p.status === "locked" ? P.attA : P.attH);
      sh.setCell(r, 13, String(p.receiptCode || "-"), alt ? P.tdCenterAlt : P.tdCenter);
      r++;
    });

    const dataEndRow = Math.max(dataStartRow, r - 1);
    if (players.length > 0) {
      sh.setRowHeight(r, 24);
      sh.setMergedValue(r, 1, r, 7, "RATA-RATA NILAI KELAS & REKAP PESERTA", P.sumLabel);
      const avgVal = Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10;
      sh.setCell(r, 8, avgVal, P.sumHighlight, {
        formula: `IF(COUNT(H${dataStartRow}:H${dataEndRow})=0,"",ROUND(AVERAGE(H${dataStartRow}:H${dataEndRow}),1))`,
        resultType: "num"
      });
      sh.setMergedValue(r, 9, r, 13, `Total Peserta: ${players.length}`, P.infoStrip);
      r += 2;
    }

    addSignatureBlock(sh, P, r, 11, 13, teacherName, "Guru Mata Pelajaran,");
    sh.freeze(5, 4);
    sh.setPrint({ orientation: "landscape", fitToWidth: 1, fitToHeight: players.length <= 40 ? 1 : 0, repeatRows: "$1:$5" });
    return sh;
  }

  function addAnalisisDanLogQuizSheet(wb, P, opts) {
    const sh = wb.addSheet("Analisis & Log Pengawas");
    sh.setTabColor("4D20C0");

    const items = Array.isArray(opts.itemAnalysis) ? opts.itemAnalysis : [];
    const players = Array.isArray(opts.players) ? opts.players : [];

    sh.setColWidths([7, 46, 26, 12, 12, 14, 28]);
    sh.setRowHeight(1, 38);
    sh.setMergedValue(1, 1, 1, 7, "ANALISIS BUTIR SOAL & LOG PENGAWAS ANTI-CURANG", P.banner);

    sh.setRowHeight(3, 26);
    ["NO", "PERTANYAAN", "KUNCI JAWABAN (GURU)", "MENJAWAB", "BENAR", "KETEPATAN %", "TIPE SOAL"].forEach((h, i) => {
      sh.setCell(3, i + 1, h, i < 3 ? P.thGray : P.thGreenSub);
    });

    let r = 4;
    items.forEach((it, idx) => {
      const alt = idx % 2 === 1;
      let keyText = "-";
      if (it.type === "short") {
        keyText = (it.acceptedAnswers || []).join(" / ");
      } else if (it.type === "multi") {
        keyText = (it.correctIndices || []).map(ci => (it.options || [])[ci] || ci).join("; ");
      } else {
        keyText = (it.options || [])[it.correctIndex] || String(it.correctIndex ?? "-");
      }
      sh.setRowHeight(r, 24);
      sh.setCell(r, 1, it.number || idx + 1, alt ? P.tdNoAlt : P.tdNo);
      sh.setCell(r, 2, String(it.prompt || ""), alt ? P.tdWrapAlt : P.tdWrap);
      sh.setCell(r, 3, String(keyText), alt ? P.tdWrapAlt : P.tdWrap);
      sh.setCell(r, 4, Number(it.attempts || 0), alt ? P.tdCenterAlt : P.tdCenter);
      sh.setCell(r, 5, Number(it.correct || 0), alt ? P.tdCenterAlt : P.tdCenter);
      sh.setCell(r, 6, Number(it.accuracyPct || 0), Number(it.accuracyPct || 0) < 60 ? P.tdScoreRemedial : P.tdNr);
      sh.setCell(r, 7, String(it.type || "mcq").toUpperCase(), alt ? P.tdCenterAlt : P.tdCenter);
      r++;
    });

    r += 2;
    sh.setRowHeight(r, 26);
    ["NO", "NAMA PESERTA", "NO. ABSEN", "KELAS", "KE-N", "WAKTU (WIB)", "JENIS PELANGGARAN TERDETEKSI"].forEach((h, i) => {
      sh.setCell(r, i + 1, h, P.thGray);
    });
    r++;

    let vSeq = 0;
    players.forEach(p => {
      (p.violations || []).forEach((v, vIdx) => {
        vSeq++;
        const alt = vSeq % 2 === 0;
        sh.setRowHeight(r, 22);
        sh.setCell(r, 1, vSeq, alt ? P.tdNoAlt : P.tdNo);
        sh.setCell(r, 2, String(p.name || "-"), alt ? P.tdNameAlt : P.tdName);
        sh.setCell(r, 3, String(p.absentNumber || "-"), alt ? P.tdCenterAlt : P.tdCenter);
        sh.setCell(r, 4, String(p.classCode || "-"), alt ? P.tdCenterAlt : P.tdCenter);
        sh.setCell(r, 5, vIdx + 1, P.attA);
        sh.setCell(r, 6, String(v.at || "").replace("T", " ").slice(0, 19), alt ? P.tdCenterAlt : P.tdCenter);
        sh.setCell(r, 7, String(v.label || v.type || "-"), alt ? P.tdWrapAlt : P.tdWrap);
        r++;
      });
    });

    if (vSeq === 0) {
      sh.setRowHeight(r, 22);
      sh.setMergedValue(r, 1, r, 7, "Tidak ada pelanggaran layar yang tercatat pada sesi kuis ini.", P.infoStrip);
    }

    sh.setPrint({ orientation: "landscape", fitToWidth: 1, fitToHeight: 0 });
    return sh;
  }

  function buildHasilQuizWorkbook(payload) {
    const p = payload || {};
    const wb = createWorkbook({
      title: `Hasil RuangKuis (${p.quizTitle || "Kuis"})`,
      creator: p.teacherName || "SMK Bina Bangsa"
    });
    const P = createOfficialPaletteStyles(wb.styles);
    addHasilQuizSheet(wb, P, p);
    addAnalisisDanLogQuizSheet(wb, P, p);
    return wb;
  }

  function exportHasilQuizXlsx(payload) {
    const wb = buildHasilQuizWorkbook(payload);
    const p = payload || {};
    const filename = p.filename || `Hasil_RuangKuis_${safeFilename(p.pin || "SESI")}_${safeFilename(p.quizTitle || "Kuis")}.xlsx`;
    return triggerXlsxDownload(wb.toBytes(), filename);
  }

  return {
    version: "1.1.0",
    getDefaultTpDescriptions,
    normalizeAttendanceCode,
    buildDaftarNilaiWorkbook,
    buildDaftarAbsensiWorkbook,
    buildLaporanLengkapWorkbook,
    buildSikapWorkbook,
    buildRekapTugasWorkbook,
    buildHasilQuizWorkbook,
    exportDaftarNilaiXlsx,
    exportDaftarAbsensiXlsx,
    exportLaporanLengkapXlsx,
    exportSikapXlsx,
    exportRekapTugasXlsx,
    exportHasilQuizXlsx
  };
});
