/**
 * RuangKuis SMK Bina Bangsa: Zero-Dependency Word (.docx) Importer & Exporter
 * Parses real Indonesian school Microsoft Word (.docx) exam documents into 1-by-1 questions:
 * - Handles Word automatic numbering (<w:numPr>) as well as literal "1. " / "1) " numbering
 * - Supports 4 options (A-D) and 5 options (A-E), uppercase or lowercase, multi-line or inline
 * - Auto-skips school letterheads (kop surat) & separates Essay/Uraian sections
 * - Auto-detects answer keys via "Kunci: X", asterisk (*), bold/highlight formatting, or trailing key table
 * - Supports applying bulk answer keys ("1.B 2.C 3.A" or "BCAD...") or separate .docx key sheets
 * - Generates valid Microsoft Word (.docx) exports & downloadable templates client-side
 */
(function (global) {
  "use strict";

  // ==========================================================================
  // 1. ZERO-DEPENDENCY ZIP READER (STORED + DEFLATE-RAW)
  // ==========================================================================
  async function inflateRawBytes(compressedUint8) {
    if (typeof DecompressionStream !== "undefined") {
      const ds = new DecompressionStream("deflate-raw");
      const writer = ds.writable.getWriter();
      const writePromise = writer.write(compressedUint8).then(() => writer.close());
      const reader = ds.readable.getReader();
      const chunks = [];
      let total = 0;
      while (true) {
        const res = await reader.read();
        if (res.done) break;
        chunks.push(res.value);
        total += res.value.length;
      }
      await writePromise;
      const out = new Uint8Array(total);
      let off = 0;
      for (const ch of chunks) {
        out.set(ch, off);
        off += ch.length;
      }
      return out;
    }
    throw new Error("Browser tidak mendukung DecompressionStream untuk membaca file .docx. Gunakan Chrome/Edge/Firefox/Safari terbaru.");
  }

  async function readZipEntries(arrayBuffer) {
    const u8 = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const dec = new TextDecoder("utf-8");

    // Locate End of Central Directory (EOCD: 0x06054b50)
    let eocdOffset = -1;
    const minPos = Math.max(0, u8.length - 65557);
    for (let i = u8.length - 22; i >= minPos; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset < 0) {
      throw new Error("File bukan arsip Word (.docx) yang valid.");
    }

    const totalEntries = dv.getUint16(eocdOffset + 10, true);
    const cdOffset = dv.getUint32(eocdOffset + 16, true);
    const entries = {};

    let ptr = cdOffset;
    for (let i = 0; i < totalEntries; i++) {
      if (ptr + 46 > u8.length || dv.getUint32(ptr, true) !== 0x02014b50) break;
      const method = dv.getUint16(ptr + 10, true);
      const compSize = dv.getUint32(ptr + 20, true);
      const nameLen = dv.getUint16(ptr + 28, true);
      const extraLen = dv.getUint16(ptr + 30, true);
      const commentLen = dv.getUint16(ptr + 32, true);
      const localOff = dv.getUint32(ptr + 42, true);
      const name = dec.decode(u8.subarray(ptr + 46, ptr + 46 + nameLen));
      ptr += 46 + nameLen + extraLen + commentLen;

      if (name === "word/document.xml" || name === "word/numbering.xml") {
        if (localOff + 30 <= u8.length && dv.getUint32(localOff, true) === 0x04034b50) {
          const lNameLen = dv.getUint16(localOff + 26, true);
          const lExtraLen = dv.getUint16(localOff + 28, true);
          const dataStart = localOff + 30 + lNameLen + lExtraLen;
          const slice = u8.subarray(dataStart, dataStart + compSize);
          if (method === 0) {
            entries[name] = dec.decode(slice);
          } else if (method === 8) {
            const raw = await inflateRawBytes(slice);
            entries[name] = dec.decode(raw);
          }
        }
      }
    }
    return entries;
  }

  // ==========================================================================
  // 2. WORD XML PARSER (DOMParser in Browser + Regex XML Fallback for Node Tests)
  // ==========================================================================
  function decodeXmlEntities(str) {
    return String(str || "")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)));
  }

  function extractParagraphsFromXml(xmlStr) {
    const paragraphs = [];
    const tableRows = [];

    if (typeof DOMParser !== "undefined") {
      const parser = new DOMParser();
      const doc = parser.parseFromString(xmlStr, "application/xml");
      const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
      const body = doc.getElementsByTagNameNS(W_NS, "body")[0] || doc.documentElement;

      function readParaNode(pNode) {
        const numPr = pNode.getElementsByTagNameNS(W_NS, "numPr")[0];
        let numId = null;
        let ilvl = null;
        if (numPr) {
          const nidEl = numPr.getElementsByTagNameNS(W_NS, "numId")[0];
          const lvlEl = numPr.getElementsByTagNameNS(W_NS, "ilvl")[0];
          if (nidEl) numId = nidEl.getAttributeNS(W_NS, "val") || nidEl.getAttribute("w:val");
          if (lvlEl) ilvl = Number(lvlEl.getAttributeNS(W_NS, "val") || lvlEl.getAttribute("w:val") || 0);
        }

        const runs = Array.from(pNode.getElementsByTagNameNS(W_NS, "r"));
        let fullText = "";
        let styledChars = 0;
        let totalChars = 0;

        runs.forEach(r => {
          const rPr = r.getElementsByTagNameNS(W_NS, "rPr")[0];
          let isStyled = false;
          if (rPr) {
            const b = rPr.getElementsByTagNameNS(W_NS, "b")[0];
            const bVal = b ? (b.getAttributeNS(W_NS, "val") || b.getAttribute("w:val") || "true") : "";
            const hasBold = Boolean(b && bVal !== "0" && bVal !== "false");

            const hl = rPr.getElementsByTagNameNS(W_NS, "highlight")[0];
            const hlVal = hl ? (hl.getAttributeNS(W_NS, "val") || hl.getAttribute("w:val") || "") : "";
            const hasHighlight = Boolean(hlVal && hlVal !== "none");

            const col = rPr.getElementsByTagNameNS(W_NS, "color")[0];
            const colVal = col ? (col.getAttributeNS(W_NS, "val") || col.getAttribute("w:val") || "").toUpperCase() : "";
            const hasColor = Boolean(colVal && colVal !== "AUTO" && colVal !== "000000" && colVal !== "111111" && colVal !== "222222" && colVal !== "333333");

            isStyled = hasBold || hasHighlight || hasColor;
          }

          let rText = "";
          Array.from(r.childNodes).forEach(ch => {
            const ln = ch.localName || ch.nodeName.replace(/^w:/, "");
            if (ln === "t") rText += ch.textContent || "";
            else if (ln === "tab") rText += " ";
            else if (ln === "br" || ln === "cr") rText += "\n";
          });

          fullText += rText;
          const cleanLen = rText.replace(/\s+/g, "").length;
          totalChars += cleanLen;
          if (isStyled) styledChars += cleanLen;
        });

        const text = fullText.replace(/\r/g, "").replace(/[ \t]+/g, " ").trim();
        return {
          text,
          numId,
          ilvl,
          isEmphasized: totalChars > 0 && styledChars / totalChars >= 0.72
        };
      }

      Array.from(body.childNodes).forEach(child => {
        const ln = child.localName || child.nodeName.replace(/^w:/, "");
        if (ln === "p") {
          const p = readParaNode(child);
          if (p.text) paragraphs.push(p);
        } else if (ln === "tbl") {
          const trs = Array.from(child.getElementsByTagNameNS(W_NS, "tr"));
          trs.forEach(tr => {
            const tcs = Array.from(tr.getElementsByTagNameNS(W_NS, "tc"));
            const rowCells = tcs.map(tc => {
              const ps = Array.from(tc.getElementsByTagNameNS(W_NS, "p"))
                .map(p => readParaNode(p).text)
                .filter(Boolean);
              return ps.join(" ").trim();
            });
            if (rowCells.some(Boolean)) tableRows.push(rowCells);
          });
        }
      });

      return { paragraphs, tableRows };
    }

    // Fallback XML parser (for Node.js unit testing without DOMParser)
    const bodyMatch = xmlStr.match(/<w:body[^>]*>([\s\S]*?)<\/w:body>/);
    const bodyXml = bodyMatch ? bodyMatch[1] : xmlStr;

    // Extract tables separately for key detection
    const tblRe = /<w:tbl\b[\s\S]*?<\/w:tbl>/g;
    let m;
    while ((m = tblRe.exec(bodyXml))) {
      const trRe = /<w:tr\b[\s\S]*?<\/w:tr>/g;
      let trM;
      while ((trM = trRe.exec(m[0]))) {
        const tcRe = /<w:tc\b[\s\S]*?<\/w:tc>/g;
        const cells = [];
        let tcM;
        while ((tcM = tcRe.exec(trM[0]))) {
          const ts = [];
          const tRe = /<w:t[^>]*>([\s\S]*?)<\/w:t>/g;
          let tM;
          while ((tM = tRe.exec(tcM[0]))) ts.push(decodeXmlEntities(tM[1]));
          cells.push(ts.join("").replace(/\s+/g, " ").trim());
        }
        if (cells.some(Boolean)) tableRows.push(cells);
      }
    }

    const noTables = bodyXml.replace(/<w:tbl\b[\s\S]*?<\/w:tbl>/g, "");
    const pRe = /<w:p\b[\s\S]*?<\/w:p>/g;
    while ((m = pRe.exec(noTables))) {
      const pXml = m[0];
      const numIdM = pXml.match(/<w:numId[^>]*w:val="([^"]+)"/);
      const ilvlM = pXml.match(/<w:ilvl[^>]*w:val="([^"]+)"/);
      const numId = numIdM ? numIdM[1] : null;
      const ilvl = ilvlM ? Number(ilvlM[1]) : null;

      let fullText = "";
      let styledChars = 0;
      let totalChars = 0;

      const rRe = /<w:r\b[\s\S]*?<\/w:r>/g;
      let rM;
      while ((rM = rRe.exec(pXml))) {
        const rXml = rM[0];
        const rPrM = rXml.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/);
        let isStyled = false;
        if (rPrM) {
          const rPr = rPrM[1];
          const hasBold = /<w:b(?:\s*\/>|\s+w:val="(?:true|1)"\s*\/>)/.test(rPr);
          const hasHighlight = /<w:highlight\s+w:val="(?!none)[^"]+"/.test(rPr);
          const colM = rPr.match(/<w:color\s+w:val="([^"]+)"/);
          const colVal = colM ? colM[1].toUpperCase() : "";
          const hasColor = Boolean(colVal && !["AUTO", "000000", "111111", "222222", "333333"].includes(colVal));
          isStyled = hasBold || hasHighlight || hasColor;
        }
        let rText = "";
        const tokRe = /<w:t[^>]*>([\s\S]*?)<\/w:t>|<w:br[^>]*\/>|<w:tab[^>]*\/>/g;
        let tM;
        while ((tM = tokRe.exec(rXml))) {
          if (tM[0].startsWith("<w:br")) rText += "\n";
          else if (tM[0].startsWith("<w:tab")) rText += " ";
          else rText += decodeXmlEntities(tM[1]);
        }
        fullText += rText;
        const cleanLen = rText.replace(/\s+/g, "").length;
        totalChars += cleanLen;
        if (isStyled) styledChars += cleanLen;
      }

      const text = fullText.replace(/\r/g, "").replace(/[ \t]+/g, " ").trim();
      if (text) {
        paragraphs.push({
          text,
          numId,
          ilvl,
          isEmphasized: totalChars > 0 && styledChars / totalChars >= 0.72
        });
      }
    }

    return { paragraphs, tableRows };
  }

  // ==========================================================================
  // 3. INTELLIGENT QUESTION SPLITTER & ANSWER KEY DETECTOR
  // ==========================================================================
  const OPTION_LINE_RE = /^\s*(\*)?\s*([A-Ea-e])\s*[\.\)\:]\s+(.+)$/;
  const QUESTION_NUM_RE = /^\s*(?:NO\.?\s*|SOAL\s*)?(\d{1,3})\s*[\.\)\:]\s+(.+)$/i;
  const KEY_LINE_RE = /^\s*(?:KUNCI(?:\s+JAWABAN)?|JAWABAN(?:\s+BENAR)?|ANSWER|KEY)\s*[:=\-]?\s*([A-Ea-e])(?:\b|$)/i;
  const EXPLAIN_LINE_RE = /^\s*(?:PEMBAHASAN|PENJELASAN|EXPLANATION)\s*[:=\-]\s*(.+)$/i;
  const ESSAY_HEADER_RE = /^\s*(?:(?:II|III|B|C)\s*[\.\)]\s*)?(?:ESSAY|ESAI|URAIAN|URAIAN\s*\/\s*ESAI|SOAL\s+URAIAN|SOAL\s+ESAI)\b/i;
  const KEY_SECTION_HEADER_RE = /^\s*(?:(?:II|III|B|C)\s*[\.\)]\s*)?(?:KUNCI\s+JAWABAN|DAFTAR\s+KUNCI|ANSWER\s+KEY)\b/i;
  const INSTRUCTION_RE = /^(?:SEKOLAH\s+MENENGAH|SMK\s|SMA\s|JL\.?\s|TELP\.?|SUMATIF\s|PENILAIAN\s|ULANGAN\s|UJIAN\s|TAHUN\s+(?:PELAJARAN|AJARAN)|BIDANG\s+STUDI|MATA\s+PELAJARAN|KELAS\s*:|WAKTU\s*:|HARI\s*\/|I\.\s*PILIHAN\s+GANDA|PILIHLAH\s+SALAH\s+SATU|PILIHLAH\s+SATU\s+JAWABAN|BERILAH\s+TANDA|LEMBAR\s+SOAL|PETUNJUK\s+UMUM|JAWABLAH\s+PERTANYAAN)/i;

  function splitInlineOptions(line) {
    // Handle lines like "A. 25%   B. 50%   C. 75%   D. 100%"
    const matches = [];
    const re = /(?:^|\s{2,}|\t)(\*?[A-Ea-e])[\.\)]\s+/g;
    let m;
    while ((m = re.exec(line))) {
      matches.push({ index: m.index, raw: m[0], letter: m[1] });
    }
    if (matches.length >= 2) {
      const out = [];
      for (let i = 0; i < matches.length; i++) {
        const start = matches[i].index;
        const end = i + 1 < matches.length ? matches[i + 1].index : line.length;
        const seg = line.slice(start, end).trim();
        if (seg) out.push(seg);
      }
      return out;
    }
    return [line];
  }

  function extractDocMetadata(paragraphs, filename) {
    const meta = {
      title: filename ? String(filename).replace(/\.docx$/i, "").replace(/[_-]+/g, " ").trim() : "",
      subjectLabel: "",
      gradeLevel: ""
    };

    const headSlice = paragraphs.slice(0, 14);
    for (const p of headSlice) {
      const t = p.text;
      const subjM = t.match(/(?:Bidang\s+Studi|Mata\s+Pelajaran|Mapel)\s*[:=]\s*([^|\n]+?)(?=\s*(?:Waktu|Hari|Kelas|Tanggal|$))/i);
      if (subjM && !meta.subjectLabel) {
        meta.subjectLabel = subjM[1].trim();
      }
      const clsM = t.match(/Kelas(?:\s*\/\s*Jurusan)?\s*[:=]\s*([^|\n]+?)(?=\s*(?:Hari|Tanggal|Waktu|$))/i);
      if (clsM && !meta.gradeLevel) {
        meta.gradeLevel = clsM[1].trim();
      }
      if (/^(?:SUMATIF|ULANGAN|PENILAIAN|KUIS|EVALUASI|ASESMEN)/i.test(t) && t.length < 90) {
        meta.title = t;
      }
    }

    if (meta.subjectLabel && meta.title && !meta.title.toLowerCase().includes(meta.subjectLabel.toLowerCase())) {
      meta.title = `${meta.title}: ${meta.subjectLabel}`;
    } else if (meta.subjectLabel && !meta.title) {
      meta.title = `Kuis ${meta.subjectLabel}`;
    }

    return meta;
  }

  function parseBulkAnswerKeyText(rawText) {
    const map = {};
    const str = String(rawText || "").trim();
    if (!str) return map;

    // Pattern 1: numbered pairs like "1. B", "1) C", "1: A", "1-D", "PG 1: B", "1B"
    const pairRe = /(?:^|[\s,;|]+)(?:PG\s*)?(\d{1,3})\s*[\.\)\:\-\s]\s*([A-Ea-e])(?=$|[\s,;|.])/g;
    let m;
    let pairHits = 0;
    while ((m = pairRe.exec(str))) {
      const num = parseInt(m[1], 10);
      const idx = m[2].toUpperCase().charCodeAt(0) - 65;
      if (num >= 1 && num <= 200 && idx >= 0 && idx <= 4) {
        map[num] = idx;
        pairHits++;
      }
    }
    if (pairHits > 0) return map;

    // Pattern 2: compact letters only like "BCADEA..." or "B, C, A, D, E"
    const letters = str.toUpperCase().replace(/[^A-E]/g, "");
    if (letters.length >= 1) {
      for (let i = 0; i < letters.length; i++) {
        map[i + 1] = letters.charCodeAt(i) - 65;
      }
    }
    return map;
  }

  function extractKeysFromTables(tableRows) {
    const map = {};
    if (!Array.isArray(tableRows)) return map;
    for (const row of tableRows) {
      if (!Array.isArray(row) || row.length < 2) continue;
      // Check pairs across columns (e.g. [1, B, 2, C] or [PG 1, ..., B])
      for (let i = 0; i < row.length - 1; i++) {
        const numM = row[i].match(/^(?:PG\s*)?(\d{1,3})\.?$/i);
        const keyM = row[i + 1].match(/^([A-Ea-e])\.?$/);
        if (numM && keyM) {
          map[parseInt(numM[1], 10)] = keyM[1].toUpperCase().charCodeAt(0) - 65;
        }
      }
      // Also check [PG 1, ..., Kunci B] anywhere in row
      const firstNum = row[0].match(/^(?:PG\s*)?(\d{1,3})\.?$/i);
      if (firstNum) {
        const n = parseInt(firstNum[1], 10);
        for (let c = 1; c < row.length; c++) {
          const single = row[c].trim().match(/^([A-Ea-e])$/);
          if (single) {
            map[n] = single[1].toUpperCase().charCodeAt(0) - 65;
            break;
          }
        }
      }
    }
    return map;
  }

  function parseStructuredParagraphs(paragraphs, tableRows, filename) {
    const meta = extractDocMetadata(paragraphs, filename);

    // Flatten paragraphs with line splits while preserving numId & emphasis
    const expanded = [];
    for (const p of paragraphs) {
      const subLines = p.text.split("\n").map(l => l.trim()).filter(Boolean);
      subLines.forEach((line, lIdx) => {
        const inlineParts = splitInlineOptions(line);
        inlineParts.forEach((seg, sIdx) => {
          expanded.push({
            text: seg,
            numId: lIdx === 0 && sIdx === 0 ? p.numId : null,
            ilvl: lIdx === 0 && sIdx === 0 ? p.ilvl : null,
            isEmphasized: p.isEmphasized
          });
        });
      });
    }

    // Identify the primary question list numId (the numId that immediately precedes option A lines!)
    const questionNumIdScores = {};
    for (let i = 0; i < expanded.length - 1; i++) {
      const cur = expanded[i];
      const nxt = expanded[i + 1];
      if (cur.numId && (cur.ilvl === 0 || cur.ilvl === null) && OPTION_LINE_RE.test(nxt.text)) {
        const optLetter = nxt.text.match(OPTION_LINE_RE)[2].toUpperCase();
        if (optLetter === "A") {
          questionNumIdScores[cur.numId] = (questionNumIdScores[cur.numId] || 0) + 1;
        }
      }
    }
    let primaryQuestionNumId = null;
    let bestScore = 0;
    Object.keys(questionNumIdScores).forEach(nid => {
      if (questionNumIdScores[nid] > bestScore) {
        bestScore = questionNumIdScores[nid];
        primaryQuestionNumId = nid;
      }
    });

    const questions = [];
    const essayPrompts = [];
    let current = null;
    let inEssay = false;
    let inKeySection = false;
    const trailingKeyLines = [];

    function finalizeCurrent() {
      if (!current) return;
      const optList = current.options.filter(o => o && o.text.trim());
      if (current.prompt.trim() && optList.length >= 2) {
        // If explicit key not found, check if EXACTLY ONE option was bold/highlighted/colored
        if (current.correctIndex === null) {
          const emphIndices = optList
            .map((o, idx) => (o.isEmphasized ? idx : -1))
            .filter(idx => idx >= 0);
          if (emphIndices.length === 1) {
            current.correctIndex = emphIndices[0];
            current.keyDetected = true;
          }
        }

        const finalOpts = optList.slice(0, 5).map(o => o.text.trim());
        const hasKey = current.correctIndex !== null && current.correctIndex >= 0 && current.correctIndex < finalOpts.length;
        questions.push({
          id: "q_doc_" + Date.now().toString(36) + "_" + (questions.length + 1),
          type: "mcq",
          prompt: current.prompt.trim(),
          options: finalOpts,
          correctIndex: hasKey ? current.correctIndex : 0,
          correctIndices: [hasKey ? current.correctIndex : 0],
          acceptedAnswers: [],
          timeLimitSec: 30,
          points: 1000,
          explanation: current.explanation.trim(),
          keyDetected: hasKey
        });
      }
      current = null;
    }

    for (let i = 0; i < expanded.length; i++) {
      const item = expanded[i];
      const txt = item.text;

      if (KEY_SECTION_HEADER_RE.test(txt)) {
        finalizeCurrent();
        inKeySection = true;
        inEssay = false;
        continue;
      }

      if (inKeySection) {
        trailingKeyLines.push(txt);
        continue;
      }

      if (ESSAY_HEADER_RE.test(txt)) {
        finalizeCurrent();
        inEssay = true;
        continue;
      }

      if (inEssay) {
        if (!INSTRUCTION_RE.test(txt) && txt.length > 10) {
          essayPrompts.push(txt.replace(/^\d+[\.\)]\s*/, "").trim());
        }
        continue;
      }

      // 1. Check for explanation line
      const expM = txt.match(EXPLAIN_LINE_RE);
      if (expM && current) {
        current.explanation = (current.explanation ? current.explanation + " " : "") + expM[1].trim();
        continue;
      }

      // 2. Check for explicit answer key line
      const keyM = txt.match(KEY_LINE_RE);
      if (keyM && current) {
        const idx = keyM[1].toUpperCase().charCodeAt(0) - 65;
        if (idx >= 0 && idx <= 4) {
          current.correctIndex = idx;
          current.keyDetected = true;
        }
        continue;
      }

      // 3. Check for option line (A. / a. / A) / *A. ...)
      const optM = txt.match(OPTION_LINE_RE);
      if (optM && current) {
        const starPrefix = Boolean(optM[1]);
        const letterIdx = optM[2].toUpperCase().charCodeAt(0) - 65;
        let optBody = optM[3].trim();
        let markedCorrect = starPrefix;

        if (/^\*/.test(optBody)) {
          markedCorrect = true;
          optBody = optBody.replace(/^\*+\s*/, "").trim();
        }
        if (/\*+$/.test(optBody) || /\(\s*benar\s*\)$/i.test(optBody) || /\[\s*benar\s*\]$/i.test(optBody)) {
          markedCorrect = true;
          optBody = optBody
            .replace(/\s*\*+$/, "")
            .replace(/\s*[\(\[]\s*benar\s*[\)\]]$/i, "")
            .trim();
        }

        // Fill slot by letter index to preserve A..E order
        while (current.options.length < letterIdx) {
          current.options.push({ text: "", isEmphasized: false });
        }
        current.options[letterIdx] = {
          text: optBody,
          isEmphasized: item.isEmphasized
        };
        if (markedCorrect) {
          current.correctIndex = letterIdx;
          current.keyDetected = true;
        }
        continue;
      }

      // 4. Skip letterhead/instructions BEFORE any question has started
      if (!current && INSTRUCTION_RE.test(txt)) {
        continue;
      }

      // 5. Check if this line starts a NEW question:
      //    (a) Word automatic numbering matching primaryQuestionNumId (like Soal_SAS.docx!)
      //    (b) Literal number prefix "1. ..." / "12) ..."
      //    (c) Previous question already has >= 2 options and this line is followed by option A
      const isPrimaryWordNum = Boolean(primaryQuestionNumId && item.numId === primaryQuestionNumId && (item.ilvl === 0 || item.ilvl === null));
      const litNumM = txt.match(QUESTION_NUM_RE);
      const nextIsOptA = i + 1 < expanded.length && OPTION_LINE_RE.test(expanded[i + 1].text) && expanded[i + 1].text.match(OPTION_LINE_RE)[2].toUpperCase() === "A";

      if (isPrimaryWordNum || litNumM || (current && current.options.length >= 2 && nextIsOptA) || (!current && nextIsOptA)) {
        if (INSTRUCTION_RE.test(txt)) continue;
        finalizeCurrent();
        const promptText = litNumM ? litNumM[2].trim() : txt;
        current = {
          prompt: promptText,
          options: [],
          correctIndex: null,
          keyDetected: false,
          explanation: ""
        };
        continue;
      }

      // 6. Continuation line of current question prompt or last option
      if (current) {
        if (current.options.length === 0) {
          current.prompt += "\n" + txt;
        } else {
          const lastOpt = current.options[current.options.length - 1];
          if (lastOpt) lastOpt.text += " " + txt;
        }
      }
    }

    finalizeCurrent();

    // Apply trailing answer keys (from text section or tables) if any
    const trailingMap = parseBulkAnswerKeyText(trailingKeyLines.join("\n"));
    const tableMap = extractKeysFromTables(tableRows);
    const mergedKeys = { ...tableMap, ...trailingMap };

    let detectedKeyCount = 0;
    questions.forEach((q, idx) => {
      const qNum = idx + 1;
      if (!q.keyDetected && typeof mergedKeys[qNum] === "number" && mergedKeys[qNum] < q.options.length) {
        q.correctIndex = mergedKeys[qNum];
        q.correctIndices = [mergedKeys[qNum]];
        q.keyDetected = true;
      }
      if (q.keyDetected) detectedKeyCount++;
    });

    return {
      meta,
      questions,
      essayCount: essayPrompts.length,
      essayPrompts,
      detectedKeyCount
    };
  }

  async function parseDocxArrayBuffer(arrayBuffer, filename) {
    const entries = await readZipEntries(arrayBuffer);
    const docXml = entries["word/document.xml"];
    if (!docXml) {
      throw new Error("Struktur word/document.xml tidak ditemukan di dalam file .docx.");
    }
    const { paragraphs, tableRows } = extractParagraphsFromXml(docXml);
    return parseStructuredParagraphs(paragraphs, tableRows, filename);
  }

  async function parseDocxFile(file) {
    if (!file) throw new Error("Pilih file Word (.docx) terlebih dahulu.");
    if (!/\.docx$/i.test(file.name || "")) {
      throw new Error("Format file harus Microsoft Word (.docx). Jika masih .doc lama, simpan ulang sebagai .docx di Word.");
    }
    const buf = await file.arrayBuffer();
    return parseDocxArrayBuffer(buf, file.name);
  }

  async function extractAnswerKeysFromDocxFile(file) {
    const buf = await file.arrayBuffer();
    const entries = await readZipEntries(buf);
    const docXml = entries["word/document.xml"];
    if (!docXml) return {};
    const { paragraphs, tableRows } = extractParagraphsFromXml(docXml);
    const fromTables = extractKeysFromTables(tableRows);
    const fromText = parseBulkAnswerKeyText(paragraphs.map(p => p.text).join("\n"));
    return { ...fromText, ...fromTables };
  }

  function parsePlainTextQuestions(rawText) {
    const lines = String(rawText || "")
      .replace(/\r/g, "")
      .split("\n")
      .map(l => l.trim())
      .filter(Boolean)
      .map(text => ({ text, numId: null, ilvl: null, isEmphasized: false }));
    return parseStructuredParagraphs(lines, [], "");
  }

  // ==========================================================================
  // 4. ZERO-DEPENDENCY WORD (.docx) EXPORTER & TEMPLATE BUILDER
  // ==========================================================================
  const CRC_TABLE = (function () {
    const tbl = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      tbl[n] = c >>> 0;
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

  function buildStoredZip(fileMap) {
    const enc = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;

    Object.keys(fileMap).forEach(name => {
      const nameBytes = enc.encode(name);
      const dataBytes = typeof fileMap[name] === "string" ? enc.encode(fileMap[name]) : fileMap[name];
      const crc = crc32(dataBytes);

      const lh = new Uint8Array(30 + nameBytes.length);
      const ldv = new DataView(lh.buffer);
      ldv.setUint32(0, 0x04034b50, true);
      ldv.setUint16(4, 20, true);
      ldv.setUint16(8, 0, true); // stored
      ldv.setUint32(14, crc, true);
      ldv.setUint32(18, dataBytes.length, true);
      ldv.setUint32(22, dataBytes.length, true);
      ldv.setUint16(26, nameBytes.length, true);
      lh.set(nameBytes, 30);

      parts.push(lh, dataBytes);

      const ch = new Uint8Array(46 + nameBytes.length);
      const cdv = new DataView(ch.buffer);
      cdv.setUint32(0, 0x02014b50, true);
      cdv.setUint16(4, 20, true);
      cdv.setUint16(6, 20, true);
      cdv.setUint16(10, 0, true);
      cdv.setUint32(16, crc, true);
      cdv.setUint32(20, dataBytes.length, true);
      cdv.setUint32(24, dataBytes.length, true);
      cdv.setUint16(28, nameBytes.length, true);
      cdv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);
      central.push(ch);

      offset += lh.length + dataBytes.length;
    });

    const cdStart = offset;
    let cdSize = 0;
    central.forEach(c => {
      parts.push(c);
      cdSize += c.length;
    });

    const eocd = new Uint8Array(22);
    const edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054b50, true);
    edv.setUint16(8, central.length, true);
    edv.setUint16(10, central.length, true);
    edv.setUint32(12, cdSize, true);
    edv.setUint32(16, cdStart, true);
    parts.push(eocd);

    const totalLen = parts.reduce((s, p) => s + p.length, 0);
    const out = new Uint8Array(totalLen);
    let pos = 0;
    parts.forEach(p => {
      out.set(p, pos);
      pos += p.length;
    });
    return out;
  }

  function escapeXml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  function makeWordPara(text, bold, sizeHalfPts) {
    const rPr = `<w:rPr>${bold ? "<w:b/>" : ""}${sizeHalfPts ? `<w:sz w:val="${sizeHalfPts}"/>` : ""}</w:rPr>`;
    return `<w:p><w:r>${rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
  }

  function buildQuizDocxBytes(quiz, includeKeys) {
    const letters = ["A", "B", "C", "D", "E"];
    const paras = [];
    paras.push(makeWordPara(String(quiz.title || "Naskah Soal Kuis"), true, 28));
    paras.push(makeWordPara(`Mata Pelajaran: ${quiz.subjectLabel || "Umum"}`, false, 22));
    paras.push(makeWordPara(`Kelas: ${quiz.gradeLevel || "Semua Kelas"}`, false, 22));
    paras.push(makeWordPara("", false, 22));

    (quiz.questions || []).forEach((q, idx) => {
      paras.push(makeWordPara(`${idx + 1}. ${q.prompt || ""}`, true, 22));
      if (q.type === "short") {
        if (includeKeys) {
          paras.push(makeWordPara(`Kunci: ${(q.acceptedAnswers || []).join(", ")}`, false, 22));
        }
      } else {
        (q.options || []).forEach((opt, oi) => {
          paras.push(makeWordPara(`${letters[oi] || oi + 1}. ${opt}`, false, 22));
        });
        if (includeKeys) {
          const keyLetter = q.type === "multi"
            ? (q.correctIndices || [0]).map(i => letters[i] || "A").join(", ")
            : (letters[Number(q.correctIndex || 0)] || "A");
          paras.push(makeWordPara(`KUNCI: ${keyLetter}`, false, 20));
        }
      }
      if (includeKeys && q.explanation) {
        paras.push(makeWordPara(`Pembahasan: ${q.explanation}`, false, 20));
      }
      paras.push(makeWordPara("", false, 20));
    });

    const documentXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
      `<w:body>${paras.join("")}<w:sectPr/></w:body></w:document>`;

    const contentTypesXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
      `</Types>`;

    const relsXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
      `</Relationships>`;

    return buildStoredZip({
      "[Content_Types].xml": contentTypesXml,
      "_rels/.rels": relsXml,
      "word/document.xml": documentXml
    });
  }

  function triggerDocxDownload(bytes, filename) {
    const blob = new Blob([bytes], {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename || "Naskah_Soal_RuangKuis.docx";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(url);
      if (a.parentNode) a.parentNode.removeChild(a);
    }, 800);
  }

  function downloadTemplateDocx() {
    const sample = {
      title: "Template Naskah Soal RuangKuis",
      subjectLabel: "Isi Nama Mata Pelajaran",
      gradeLevel: "X / XI / XII",
      questions: [
        {
          type: "mcq",
          prompt: "Tuliskan pertanyaan soal nomor 1 di sini. Anda bisa menggunakan 4 opsi (A-D) atau 5 opsi (A-E).",
          options: [
            "Pilihan jawaban A",
            "Pilihan jawaban B (contoh kunci jawaban)",
            "Pilihan jawaban C",
            "Pilihan jawaban D",
            "Pilihan jawaban E (opsional)"
          ],
          correctIndex: 1,
          explanation: "Catatan pembahasan singkat khusus Guru (opsional)."
        },
        {
          type: "mcq",
          prompt: "Tuliskan pertanyaan soal nomor 2 di sini.",
          options: [
            "Pilihan jawaban A (contoh kunci jawaban)",
            "Pilihan jawaban B",
            "Pilihan jawaban C",
            "Pilihan jawaban D"
          ],
          correctIndex: 0,
          explanation: ""
        }
      ]
    };
    const bytes = buildQuizDocxBytes(sample, true);
    triggerDocxDownload(bytes, "Template_Naskah_Soal_RuangKuis.docx");
  }

  function downloadQuizDocx(quiz, includeKeys) {
    const safeTitle = String(quiz.title || "Kuis").replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 48);
    const bytes = buildQuizDocxBytes(quiz, includeKeys !== false);
    triggerDocxDownload(bytes, `Naskah_Soal_${safeTitle}.docx`);
  }

  global.QuizDocx = {
    parseDocxFile,
    parseDocxArrayBuffer,
    extractAnswerKeysFromDocxFile,
    parsePlainTextQuestions,
    parseBulkAnswerKeyText,
    buildQuizDocxBytes,
    downloadQuizDocx,
    downloadTemplateDocx
  };
})(typeof window !== "undefined" ? window : globalThis);
