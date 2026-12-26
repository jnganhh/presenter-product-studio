/**
 * Hybrid ZNCC + Chromaticity Real-Time Visual Object Tracker
 * + Virtual Gimbal Critically-Damped Camera Framing
 *
 * Coordinates are normalized [0..1] relative to the video source dimensions.
 */

const WORK_W = 320;
const WORK_H = 180;
const GRID_N = 16; // 16x16 feature descriptor grid (256 sample points per candidate)

export class ProductTracker {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = WORK_W;
    this.canvas.height = WORK_H;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });

    this.active = false;
    this.hasTarget = false;
    this.lostFrames = 0;
    this.confidence = 0;

    // Normalized target bounding box { cx, cy, w, h }
    this.box = { cx: 0.5, cy: 0.5, w: 0.2, h: 0.28 };
    this.initialSize = { w: 0.2, h: 0.28 };
    this.velocity = { vx: 0, vy: 0 };

    // Reference template & adaptive template
    this.anchorDesc = null;
    this.adaptDesc = null;

    // Virtual gimbal camera viewport { cx, cy, zoom }
    this.gimbal = {
      cx: 0.5,
      cy: 0.5,
      zoom: 1.0,
      vx: 0,
      vy: 0,
      vzoom: 0,
    };
  }

  /**
   * Initialize tracking target from normalized rect { x, y, w, h } or click point.
   */
  selectTarget(videoEl, rect, mirror = false, rotate180 = false) {
    if (!videoEl || videoEl.readyState < 2) return false;

    this._captureFrame(videoEl, mirror, rotate180);
    const imgData = this.ctx.getImageData(0, 0, WORK_W, WORK_H).data;

    const w = Math.max(0.06, Math.min(0.65, rect.w));
    const h = Math.max(0.08, Math.min(0.75, rect.h));
    const cx = Math.max(w / 2, Math.min(1 - w / 2, rect.x + rect.w / 2));
    const cy = Math.max(h / 2, Math.min(1 - h / 2, rect.y + rect.h / 2));

    this.box = { cx, cy, w, h };
    this.initialSize = { w, h };
    this.velocity = { vx: 0, vy: 0 };

    const desc = this._extractDescriptor(imgData, cx * WORK_W, cy * WORK_H, w * WORK_W, h * WORK_H);
    if (!desc) return false;

    this.anchorDesc = desc;
    this.adaptDesc = {
      luma: new Float32Array(desc.luma),
      c1: new Float32Array(desc.c1),
      c2: new Float32Array(desc.c2),
      hist: new Float32Array(desc.hist),
    };

    this.hasTarget = true;
    this.active = true;
    this.confidence = 1.0;
    this.lostFrames = 0;
    return true;
  }

  clearTarget() {
    this.active = false;
    this.hasTarget = false;
    this.anchorDesc = null;
    this.adaptDesc = null;
    this.confidence = 0;
    this.lostFrames = 0;
    this.velocity = { vx: 0, vy: 0 };
  }

  /**
   * Process current video frame, update tracked bounding box and virtual gimbal viewport.
   */
  update(videoEl, options = {}) {
    const {
      mirror = false,
      rotate180 = false,
      targetZoom = 2.0,
      smoothness = 0.14, // 0.04 (ultra cinematic) -> 0.35 (snappy)
      autoScaleZoom = true,
    } = options;

    if (this.active && this.hasTarget && videoEl && videoEl.readyState >= 2) {
      this._captureFrame(videoEl, mirror, rotate180);
      const imgData = this.ctx.getImageData(0, 0, WORK_W, WORK_H).data;
      this._trackStep(imgData);
    }

    // Determine desired gimbal target
    let desiredCx = 0.5;
    let desiredCy = 0.5;
    let desiredZoom = 1.0;

    if (this.active && this.hasTarget) {
      desiredCx = this.box.cx;
      desiredCy = this.box.cy;
      if (autoScaleZoom) {
        // Adapt zoom subtly with object size while respecting user's targetZoom multiplier
        const sizeRatio = Math.sqrt(
          (this.initialSize.w * this.initialSize.h) / Math.max(0.002, this.box.w * this.box.h)
        );
        const clampedRatio = Math.max(0.78, Math.min(1.32, sizeRatio));
        desiredZoom = Math.max(1.05, Math.min(4.2, targetZoom * clampedRatio));
      } else {
        desiredZoom = Math.max(1.0, Math.min(4.2, targetZoom));
      }
    }

    // Clamp desired center so zoomed viewport never goes outside [0..1] video bounds
    const halfViewW = 0.5 / desiredZoom;
    const halfViewH = 0.5 / desiredZoom;
    desiredCx = Math.max(halfViewW, Math.min(1 - halfViewW, desiredCx));
    desiredCy = Math.max(halfViewH, Math.min(1 - halfViewH, desiredCy));

    // Deadzone filter to eliminate micro-jitter when product is held still
    const dx = desiredCx - this.gimbal.cx;
    const dy = desiredCy - this.gimbal.cy;
    const dist = Math.hypot(dx, dy);
    const deadzone = 0.0035;

    const alpha = Math.max(0.03, Math.min(0.45, smoothness));
    if (dist > deadzone || !this.active) {
      this.gimbal.cx += dx * alpha;
      this.gimbal.cy += dy * alpha;
    }
    this.gimbal.zoom += (desiredZoom - this.gimbal.zoom) * (alpha * 0.85);

    // Final safety clamp on current gimbal state
    const curHalfW = 0.5 / Math.max(1, this.gimbal.zoom);
    const curHalfH = 0.5 / Math.max(1, this.gimbal.zoom);
    this.gimbal.cx = Math.max(curHalfW, Math.min(1 - curHalfW, this.gimbal.cx));
    this.gimbal.cy = Math.max(curHalfH, Math.min(1 - curHalfH, this.gimbal.cy));

    return {
      gimbal: this.gimbal,
      box: this.box,
      confidence: this.confidence,
      isTracking: this.active && this.hasTarget,
      isLost: this.lostFrames > 12,
    };
  }

  _captureFrame(videoEl, mirror, rotate180 = false) {
    this.ctx.save();
    this.ctx.translate(WORK_W / 2, WORK_H / 2);
    if (rotate180) {
      this.ctx.scale(-1, -1);
    }
    if (mirror) {
      this.ctx.scale(-1, 1);
    }
    this.ctx.drawImage(videoEl, -WORK_W / 2, -WORK_H / 2, WORK_W, WORK_H);
    this.ctx.restore();
  }

  _trackStep(imgData) {
    const bw = this.box.w * WORK_W;
    const bh = this.box.h * WORK_H;
    const predX = Math.max(bw * 0.4, Math.min(WORK_W - bw * 0.4, (this.box.cx + this.velocity.vx * 0.65) * WORK_W));
    const predY = Math.max(bh * 0.4, Math.min(WORK_H - bh * 0.4, (this.box.cy + this.velocity.vy * 0.65) * WORK_H));

    let bestScore = -2;
    let bestX = predX;
    let bestY = predY;
    let bestW = bw;
    let bestH = bh;

    // 1. Coarse local search around predicted location
    const radiusX = this.lostFrames > 6 ? 78 : 44;
    const radiusY = this.lostFrames > 6 ? 56 : 32;
    const coarseStep = this.lostFrames > 6 ? 4 : 3;

    for (let dy = -radiusY; dy <= radiusY; dy += coarseStep) {
      const cy = predY + dy;
      if (cy < bh * 0.35 || cy > WORK_H - bh * 0.35) continue;
      for (let dx = -radiusX; dx <= radiusX; dx += coarseStep) {
        const cx = predX + dx;
        if (cx < bw * 0.35 || cx > WORK_W - bw * 0.35) continue;

        const desc = this._extractDescriptor(imgData, cx, cy, bw, bh);
        if (!desc) continue;

        // Slight motion continuity prior prevents jumping to identical background patches
        const distPenalty = Math.hypot(dx, dy) * 0.0012;
        const score = this._compareDescriptors(desc) - distPenalty;
        if (score > bestScore) {
          bestScore = score;
          bestX = cx;
          bestY = cy;
        }
      }
    }

    // 2. Global recovery scan if target was occluded or moved super fast across screen
    if (bestScore < 0.44) {
      for (let cy = bh * 0.5; cy <= WORK_H - bh * 0.5; cy += 10) {
        for (let cx = bw * 0.5; cx <= WORK_W - bw * 0.5; cx += 12) {
          const desc = this._extractDescriptor(imgData, cx, cy, bw, bh);
          if (!desc) continue;
          const score = this._compareDescriptors(desc);
          if (score > bestScore) {
            bestScore = score;
            bestX = cx;
            bestY = cy;
          }
        }
      }
    }

    // 3. Fine sub-region + Multi-scale search
    const fineCenterX = bestX;
    const fineCenterY = bestY;
    const scales = [0.96, 1.0, 1.04];

    for (const s of scales) {
      const sw = Math.max(WORK_W * 0.06, Math.min(WORK_W * 0.7, bw * s));
      const sh = Math.max(WORK_H * 0.08, Math.min(WORK_H * 0.78, bh * s));
      // Constrain scale drift relative to initial box size (0.6x .. 1.8x)
      const relW = sw / (this.initialSize.w * WORK_W);
      if (relW < 0.6 || relW > 1.85) continue;

      for (let dy = -3; dy <= 3; dy += 1) {
        const cy = fineCenterY + dy;
        if (cy < sh * 0.35 || cy > WORK_H - sh * 0.35) continue;
        for (let dx = -3; dx <= 3; dx += 1) {
          const cx = fineCenterX + dx;
          if (cx < sw * 0.35 || cx > WORK_W - sw * 0.35) continue;

          const desc = this._extractDescriptor(imgData, cx, cy, sw, sh);
          if (!desc) continue;
          const scaleBias = s === 1.0 ? 0.006 : 0; // Prefer keeping scale stable unless clear improvement
          const score = this._compareDescriptors(desc) + scaleBias;
          if (score > bestScore) {
            bestScore = score;
            bestX = cx;
            bestY = cy;
            bestW = sw;
            bestH = sh;
          }
        }
      }
    }

    this.confidence = Math.max(0, Math.min(1, bestScore));

    if (bestScore >= 0.38) {
      const newCx = bestX / WORK_W;
      const newCy = bestY / WORK_H;
      this.velocity.vx = (newCx - this.box.cx) * 0.6 + this.velocity.vx * 0.4;
      this.velocity.vy = (newCy - this.box.cy) * 0.6 + this.velocity.vy * 0.4;

      this.box.cx = newCx;
      this.box.cy = newCy;
      this.box.w = this.box.w * 0.75 + (bestW / WORK_W) * 0.25;
      this.box.h = this.box.h * 0.75 + (bestH / WORK_H) * 0.25;
      this.lostFrames = 0;

      // Conservative adaptive update when confidence is high (handles 3D rotation & lighting smoothly)
      if (bestScore > 0.68) {
        const winningDesc = this._extractDescriptor(imgData, bestX, bestY, bestW, bestH);
        if (winningDesc) {
          const lr = 0.045;
          for (let i = 0; i < winningDesc.luma.length; i++) {
            this.adaptDesc.luma[i] = this.adaptDesc.luma[i] * (1 - lr) + winningDesc.luma[i] * lr;
            this.adaptDesc.c1[i] = this.adaptDesc.c1[i] * (1 - lr) + winningDesc.c1[i] * lr;
            this.adaptDesc.c2[i] = this.adaptDesc.c2[i] * (1 - lr) + winningDesc.c2[i] * lr;
          }
          for (let i = 0; i < winningDesc.hist.length; i++) {
            this.adaptDesc.hist[i] = this.adaptDesc.hist[i] * (1 - lr) + winningDesc.hist[i] * lr;
          }
        }
      }
    } else {
      this.lostFrames++;
      this.velocity.vx *= 0.7;
      this.velocity.vy *= 0.7;
    }
  }

  _extractDescriptor(data, cx, cy, w, h) {
    const x0 = cx - w / 2;
    const y0 = cy - h / 2;
    const len = GRID_N * GRID_N;
    const luma = new Float32Array(len);
    const c1 = new Float32Array(len);
    const c2 = new Float32Array(len);
    // 4x4x4 = 64-bin compact RGB color histogram weighted toward center
    const hist = new Float32Array(64);

    let meanL = 0;
    let histSum = 0;
    let idx = 0;

    for (let gy = 0; gy < GRID_N; gy++) {
      const py = Math.max(0, Math.min(WORK_H - 1, Math.round(y0 + ((gy + 0.5) / GRID_N) * h)));
      const ny = (gy + 0.5) / GRID_N - 0.5;
      for (let gx = 0; gx < GRID_N; gx++) {
        const px = Math.max(0, Math.min(WORK_W - 1, Math.round(x0 + ((gx + 0.5) / GRID_N) * w)));
        const nx = (gx + 0.5) / GRID_N - 0.5;
        const p = (py * WORK_W + px) * 4;

        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];

        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        const sum = r + g + b + 12;
        luma[idx] = l;
        // Illumination-normalized opponent color channels
        c1[idx] = (r - g) / sum;
        c2[idx] = (r + g - 2 * b) / sum;

        meanL += l;

        // Epanechnikov center kernel weight so object center matters more than background corners
        const r2 = (nx * nx + ny * ny) * 2;
        const weight = Math.max(0.15, 1 - r2);
        const bin = ((r >> 6) << 4) | ((g >> 6) << 2) | (b >> 6);
        hist[bin] += weight;
        histSum += weight;
        idx++;
      }
    }

    meanL /= len;
    let normL = 0;
    for (let i = 0; i < len; i++) {
      const d = luma[i] - meanL;
      luma[i] = d;
      normL += d * d;
    }

    // Reject completely flat/blank patches
    normL = Math.sqrt(normL);
    if (normL < 1e-3) return null;
    for (let i = 0; i < len; i++) {
      luma[i] /= normL;
    }
    if (histSum > 0) {
      for (let i = 0; i < 64; i++) hist[i] /= histSum;
    }

    return { luma, c1, c2, hist };
  }

  _compareDescriptors(cand) {
    // Compare against 55% original anchor + 45% adaptive template to prevent drift
    const anchorScore = this._similarity(cand, this.anchorDesc);
    const adaptScore = this._similarity(cand, this.adaptDesc);
    return anchorScore * 0.55 + adaptScore * 0.45;
  }

  _similarity(a, b) {
    const len = a.luma.length;
    let zncc = 0;
    let chromaDiff = 0;

    for (let i = 0; i < len; i++) {
      zncc += a.luma[i] * b.luma[i];
      chromaDiff += Math.abs(a.c1[i] - b.c1[i]) + Math.abs(a.c2[i] - b.c2[i]);
    }

    const chromaSim = Math.max(0, 1 - (chromaDiff / len) * 2.2);

    // Bhattacharyya coefficient on color histogram
    let bhatt = 0;
    for (let i = 0; i < 64; i++) {
      bhatt += Math.sqrt(a.hist[i] * b.hist[i]);
    }

    // Weighted fusion: texture structure (45%) + spatial color (25%) + color distribution (30%)
    return zncc * 0.45 + chromaSim * 0.25 + bhatt * 0.30;
  }
}
