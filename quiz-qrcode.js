/**
 * Zero-Dependency Pure-JS ISO/IEC 18004 Vector SVG QR Code Generator
 * Encodes UTF-8 URLs (Versions 1-10, ECC Level L/M) into crisp <svg> elements
 * for offline & firewall-proof classroom projector scanning.
 */
(function (global) {
  "use strict";

  // ECC Level M capacities & block tables for Versions 1..10
  // [totalCodewords, ecCodewordsPerBlock, numBlocksGroup1, dataCwGroup1, numBlocksGroup2, dataCwGroup2]
  const V_TABLE_M = [
    null,
    [26, 10, 1, 16, 0, 0],    // V1
    [44, 16, 1, 28, 0, 0],    // V2
    [70, 26, 1, 44, 0, 0],    // V3
    [100, 18, 2, 32, 0, 0],   // V4
    [134, 24, 2, 43, 0, 0],   // V5
    [172, 16, 4, 27, 0, 0],   // V6
    [196, 18, 4, 31, 0, 0],   // V7
    [242, 22, 2, 38, 2, 39],  // V8
    [292, 22, 3, 36, 2, 37],  // V9
    [346, 26, 4, 43, 1, 44]   // V10
  ];

  const ALIGN_POS = [
    [],
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50]
  ];

  // GF(256) tables with primitive polynomial 0x11d
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return EXP[LOG[a] + LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = new Uint8Array([1]);
    for (let i = 0; i < degree; i++) {
      const next = new Uint8Array(poly.length + 1);
      const root = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], root);
      }
      poly = next;
    }
    return poly;
  }

  function rsComputeRemainder(data, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const rem = new Uint8Array(ecLen);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      for (let j = 0; j < ecLen - 1; j++) rem[j] = rem[j + 1];
      rem[ecLen - 1] = 0;
      for (let j = 0; j < ecLen; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
    return rem;
  }

  function pickVersion(byteLen) {
    for (let v = 1; v <= 10; v++) {
      const row = V_TABLE_M[v];
      const totalDataCw = row[2] * row[3] + row[4] * row[5];
      const lenBits = v <= 9 ? 8 : 16;
      const capBytes = Math.floor((totalDataCw * 8 - 4 - lenBits) / 8);
      if (byteLen <= capBytes) return v;
    }
    throw new Error("Teks QR terlalu panjang (maksimal ~210 karakter).");
  }

  function buildCodewords(utf8Bytes, version) {
    const row = V_TABLE_M[version];
    const ecPerBlock = row[1];
    const g1Blocks = row[2];
    const g1Data = row[3];
    const g2Blocks = row[4];
    const g2Data = row[5];
    const totalDataCw = g1Blocks * g1Data + g2Blocks * g2Data;

    const bits = [];
    function pushBits(val, len) {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    }

    // Mode indicator: Byte = 0100
    pushBits(0b0100, 4);
    pushBits(utf8Bytes.length, version <= 9 ? 8 : 16);
    for (let i = 0; i < utf8Bytes.length; i++) pushBits(utf8Bytes[i], 8);

    // Terminator up to 4 zero bits
    const maxBits = totalDataCw * 8;
    const term = Math.min(4, maxBits - bits.length);
    pushBits(0, term);
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCw = new Uint8Array(totalDataCw);
    for (let i = 0; i < bits.length / 8; i++) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j];
      dataCw[i] = b;
    }
    const pads = [0xec, 0x11];
    let padIdx = 0;
    for (let i = bits.length / 8; i < totalDataCw; i++) {
      dataCw[i] = pads[padIdx & 1];
      padIdx++;
    }

    // Split into blocks and compute RS error correction
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let b = 0; b < g1Blocks; b++) {
      const slice = dataCw.slice(offset, offset + g1Data);
      offset += g1Data;
      dataBlocks.push(slice);
      ecBlocks.push(rsComputeRemainder(slice, ecPerBlock));
    }
    for (let b = 0; b < g2Blocks; b++) {
      const slice = dataCw.slice(offset, offset + g2Data);
      offset += g2Data;
      dataBlocks.push(slice);
      ecBlocks.push(rsComputeRemainder(slice, ecPerBlock));
    }

    // Interleave data codewords then EC codewords
    const out = [];
    const maxDataLen = Math.max(g1Data, g2Data);
    for (let i = 0; i < maxDataLen; i++) {
      for (let b = 0; b < dataBlocks.length; b++) {
        if (i < dataBlocks[b].length) out.push(dataBlocks[b][i]);
      }
    }
    for (let i = 0; i < ecPerBlock; i++) {
      for (let b = 0; b < ecBlocks.length; b++) {
        out.push(ecBlocks[b][i]);
      }
    }
    return new Uint8Array(out);
  }

  function createMatrix(version) {
    const size = version * 4 + 17;
    const modules = Array.from({ length: size }, () => new Uint8Array(size));
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

    function setFunc(r, c, dark) {
      if (r < 0 || r >= size || c < 0 || c >= size) return;
      modules[r][c] = dark ? 1 : 0;
      isFunc[r][c] = 1;
    }

    function drawFinder(top, left) {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
          const dark = dist !== 2 && dist !== 4;
          setFunc(top + dr, left + dc, dark);
        }
      }
    }

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      setFunc(6, i, i % 2 === 0);
      setFunc(i, 6, i % 2 === 0);
    }

    // Alignment patterns
    const pos = ALIGN_POS[version];
    for (let i = 0; i < pos.length; i++) {
      for (let j = 0; j < pos.length; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) {
          continue;
        }
        const cr = pos[i];
        const cc = pos[j];
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            setFunc(cr + dr, cc + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
          }
        }
      }
    }

    // Reserve format info modules & dark module
    for (let i = 0; i <= 8; i++) {
      if (i !== 6) {
        isFunc[8][i] = 1;
        isFunc[i][8] = 1;
      }
    }
    for (let i = 0; i < 8; i++) {
      isFunc[8][size - 1 - i] = 1;
      isFunc[size - 1 - i][8] = 1;
    }
    setFunc(size - 8, 8, true);

    // Version info if version >= 7
    if (version >= 7) {
      let rem = version;
      for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      const vBits = (version << 12) | rem;
      for (let i = 0; i < 18; i++) {
        const bit = ((vBits >>> i) & 1) !== 0;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setFunc(b, a, bit);
        setFunc(a, b, bit);
      }
    }

    return { size, modules, isFunc };
  }

  function placeDataBits(mat, codewords) {
    const { size, modules, isFunc } = mat;
    let bitIdx = 0;
    const totalBits = codewords.length * 8;

    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          const upward = ((right + 1) & 2) === 0;
          const r = upward ? size - 1 - vert : vert;
          if (!isFunc[r][c] && bitIdx < totalBits) {
            const bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
            modules[r][c] = bit;
            bitIdx++;
          }
        }
      }
    }
  }

  function maskBit(mask, r, c) {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return false;
    }
  }

  function drawFormatBits(modules, size, mask) {
    // ECC Level M format indicator = 00
    const data = (0b00 << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;

    for (let i = 0; i <= 5; i++) modules[i][8] = (bits >>> i) & 1;
    modules[7][8] = (bits >>> 6) & 1;
    modules[8][8] = (bits >>> 7) & 1;
    modules[8][7] = (bits >>> 8) & 1;
    for (let i = 9; i < 15; i++) modules[8][14 - i] = (bits >>> i) & 1;

    for (let i = 0; i < 8; i++) modules[8][size - 1 - i] = (bits >>> i) & 1;
    for (let i = 8; i < 15; i++) modules[size - 15 + i][8] = (bits >>> i) & 1;
    modules[size - 8][8] = 1;
  }

  function penaltyScore(modules, size) {
    let score = 0;
    // Adjacent runs
    for (let r = 0; r < size; r++) {
      let runColor = modules[r][0];
      let runLen = 1;
      for (let c = 1; c < size; c++) {
        if (modules[r][c] === runColor) {
          runLen++;
          if (runLen === 5) score += 3;
          else if (runLen > 5) score += 1;
        } else {
          runColor = modules[r][c];
          runLen = 1;
        }
      }
    }
    for (let c = 0; c < size; c++) {
      let runColor = modules[0][c];
      let runLen = 1;
      for (let r = 1; r < size; r++) {
        if (modules[r][c] === runColor) {
          runLen++;
          if (runLen === 5) score += 3;
          else if (runLen > 5) score += 1;
        } else {
          runColor = modules[r][c];
          runLen = 1;
        }
      }
    }
    // 2x2 blocks
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = modules[r][c];
        if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
          score += 3;
        }
      }
    }
    return score;
  }

  function encodeMatrix(text) {
    const utf8 = new TextEncoder().encode(String(text || ""));
    const version = pickVersion(utf8.length);
    const codewords = buildCodewords(utf8, version);
    const base = createMatrix(version);
    placeDataBits(base, codewords);

    let bestMask = 0;
    let bestScore = Infinity;
    let bestModules = null;

    for (let m = 0; m < 8; m++) {
      const copy = base.modules.map(row => new Uint8Array(row));
      for (let r = 0; r < base.size; r++) {
        for (let c = 0; c < base.size; c++) {
          if (!base.isFunc[r][c] && maskBit(m, r, c)) {
            copy[r][c] ^= 1;
          }
        }
      }
      drawFormatBits(copy, base.size, m);
      const sc = penaltyScore(copy, base.size);
      if (sc < bestScore) {
        bestScore = sc;
        bestMask = m;
        bestModules = copy;
      }
    }

    return { size: base.size, modules: bestModules, version, mask: bestMask };
  }

  function toSVG(text, opts) {
    const options = opts || {};
    const margin = typeof options.margin === "number" ? options.margin : 3;
    const fg = options.fg || "#14171F";
    const bg = options.bg || "#FFFFFF";
    const pxSize = options.size || 220;
    const label = options.label || "Kode QR Ruang Kuis";

    const qr = encodeMatrix(text);
    const total = qr.size + margin * 2;
    let pathD = "";

    for (let r = 0; r < qr.size; r++) {
      for (let c = 0; c < qr.size; c++) {
        if (qr.modules[r][c]) {
          const x = c + margin;
          const y = r + margin;
          pathD += `M${x},${y}h1v1h-1z`;
        }
      }
    }

    const safeLabel = String(label).replace(/"/g, "&quot;");
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" ` +
      `width="${pxSize}" height="${pxSize}" role="img" aria-label="${safeLabel}" shape-rendering="crispEdges">` +
      `<rect width="${total}" height="${total}" fill="${bg}" rx="1.5"/>` +
      `<path d="${pathD}" fill="${fg}"/>` +
      `</svg>`
    );
  }

  global.QuizQR = {
    encodeMatrix,
    toSVG
  };
})(typeof window !== "undefined" ? window : globalThis);
