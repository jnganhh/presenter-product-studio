/**
 * Compact Zero-Dependency QR Code SVG Generator (Byte Mode, ECC Level L, Versions 1..6)
 * Sufficient for encoding any local LAN URL up to 134 bytes cleanly offline.
 */

const CAPACITIES_L = [0, 17, 32, 53, 78, 106, 134];
const EC_CODEWORDS_L = [0, 7, 10, 15, 20, 26, 18]; // Note: v6 has 2 blocks of 9 = 18 each
const NUM_BLOCKS_L = [0, 1, 1, 1, 1, 1, 2];
const ALIGNMENT_POS = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34]];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (const byte of data) {
    const factor = byte ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    for (let i = 0; i < ecLen; i++) {
      rem[i] ^= gfMul(gen[i + 1], factor);
    }
  }
  return rem;
}

export function renderQrSvg(text, size = 168) {
  const bytes = new TextEncoder().encode(text);
  let ver = 1;
  while (ver <= 6 && bytes.length > CAPACITIES_L[ver]) ver++;
  if (ver > 6) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 100 100"><text x="10" y="50" font-size="10">URL too long</text></svg>`;
  }

  const dim = ver * 4 + 17;
  const totalCodewords = getNumRawDataModules(ver) >> 3;
  const numBlocks = NUM_BLOCKS_L[ver];
  const ecPerBlock = EC_CODEWORDS_L[ver];
  const dataCodewordsTotal = totalCodewords - ecPerBlock * numBlocks;

  // Build bit buffer: Mode 0100 (Byte), 8-bit char count (v1..9)
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  const maxBits = dataCodewordsTotal * 8;
  pushBits(0, Math.min(4, maxBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
    dataBytes.push(val);
  }
  let padToggle = true;
  while (dataBytes.length < dataCodewordsTotal) {
    dataBytes.push(padToggle ? 0xec : 0x11);
    padToggle = !padToggle;
  }

  // Split into blocks & compute RS ECC
  const blockSize = Math.floor(dataCodewordsTotal / numBlocks);
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let b = 0; b < numBlocks; b++) {
    const chunk = dataBytes.slice(offset, offset + blockSize);
    offset += blockSize;
    dataBlocks.push(chunk);
    ecBlocks.push(rsEncode(chunk, ecPerBlock));
  }

  const finalCodewords = [];
  for (let i = 0; i < blockSize; i++) {
    for (let b = 0; b < numBlocks; b++) finalCodewords.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (let b = 0; b < numBlocks; b++) finalCodewords.push(ecBlocks[b][i]);
  }

  // Matrix setup
  const modules = Array.from({ length: dim }, () => new Uint8Array(dim));
  const isFunc = Array.from({ length: dim }, () => new Uint8Array(dim));

  const setFunc = (x, y, dark) => {
    if (x >= 0 && x < dim && y >= 0 && y < dim) {
      modules[y][x] = dark ? 1 : 0;
      isFunc[y][x] = 1;
    }
  };

  const drawFinder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        setFunc(cx + dx, cy + dy, dist !== 2 && dist !== 4);
      }
    }
  };

  drawFinder(3, 3);
  drawFinder(dim - 4, 3);
  drawFinder(3, dim - 4);

  for (let i = 0; i < dim; i++) {
    if (!isFunc[6][i]) setFunc(i, 6, i % 2 === 0);
    if (!isFunc[i][6]) setFunc(6, i, i % 2 === 0);
  }

  const align = ALIGNMENT_POS[ver];
  for (let i = 0; i < align.length; i++) {
    for (let j = 0; j < align.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === align.length - 1) || (i === align.length - 1 && j === 0)) continue;
      const cx = align[i];
      const cy = align[j];
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          setFunc(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }

  // Reserve format info bits
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      if (!isFunc[8][i]) isFunc[8][i] = 1;
      if (!isFunc[i][8]) isFunc[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i++) {
    isFunc[8][dim - 1 - i] = 1;
    isFunc[dim - 1 - i][8] = 1;
  }
  setFunc(8, dim - 8, true);

  // Zigzag data placement
  let bitIdx = 0;
  const totalBits = finalCodewords.length * 8;
  for (let right = dim - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < dim; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? dim - 1 - vert : vert;
        if (!isFunc[y][x] && bitIdx < totalBits) {
          const bit = (finalCodewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          modules[y][x] = bit;
          bitIdx++;
        }
      }
    }
  }

  // Apply Mask 0: (x + y) % 2 === 0
  for (let y = 0; y < dim; y++) {
    for (let x = 0; x < dim; x++) {
      if (!isFunc[y][x] && (x + y) % 2 === 0) {
        modules[y][x] ^= 1;
      }
    }
  }

  // Format bits for ECC Level L (01) + Mask 0 (000) => data = 0b01000
  let rem = 0b01000 << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  const formatBits = ((0b01000 << 10) | rem) ^ 0x5412;
  const getFmtBit = (i) => ((formatBits >>> i) & 1) === 1;

  for (let i = 0; i <= 5; i++) setFunc(8, i, getFmtBit(i));
  setFunc(8, 7, getFmtBit(6));
  setFunc(8, 8, getFmtBit(7));
  setFunc(7, 8, getFmtBit(8));
  for (let i = 9; i < 15; i++) setFunc(14 - i, 8, getFmtBit(i));

  for (let i = 0; i < 8; i++) setFunc(dim - 1 - i, 8, getFmtBit(i));
  for (let i = 8; i < 15; i++) setFunc(8, dim - 15 + i, getFmtBit(i));
  setFunc(8, dim - 8, true);

  // Build SVG path
  const margin = 3;
  const view = dim + margin * 2;
  let path = '';
  for (let y = 0; y < dim; y++) {
    for (let x = 0; x < dim; x++) {
      if (modules[y][x]) {
        path += `M${x + margin},${y + margin}h1v1h-1z`;
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${view} ${view}" shape-rendering="crispEdges" role="img" aria-label="QR Code for iPhone Remote">
    <rect width="100%" height="100%" fill="#ffffff" rx="2"/>
    <path d="${path}" fill="#090d16"/>
  </svg>`;
}

function getNumRawDataModules(ver) {
  let result = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const numAlign = Math.floor(ver / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
  }
  return result;
}
