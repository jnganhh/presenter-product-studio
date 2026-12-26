/**
 * Local Offline AI Vision Engine (MediaPipe Tasks Vision)
 * 1. HandLandmarker -> Gesture-Triggered Product Auto-Zoom & Scene Control
 *    - ☝️ Point & Hold (Index finger): Zoom & lock product right at fingertip!
 *    - 👌 OK Pinch (Thumb + Index pinch, middle/ring/pinky extended): Lock & zoom at pinch / toggle zoom!
 *    - ✋ Open Palm (All 5 fingers extended): Smooth zoom-out reset to full view!
 *    - ✌️ V-Sign (Index + Middle extended): Toggle between Product Hero & Presenter+Loupe scenes!
 *
 * 2. ImageSegmenter (Selfie Segmenter) -> Real-Time AI Background Removal
 *    - Floating transparent presenter cutout (borderless Apple-keynote style PiP)
 *    - Portrait DSLR Bokeh background blur
 *    - Virtual dark studio backdrop
 */

import {
  FilesetResolver,
  HandLandmarker,
  ImageSegmenter,
} from '../vendor/mediapipe/vision_bundle.mjs';

const WASM_ROOT = new URL('../vendor/mediapipe/wasm', import.meta.url).href;
const HAND_MODEL_PATH = new URL('../vendor/mediapipe/models/hand_landmarker.task', import.meta.url).href;
const SEG_MODEL_PATH = new URL('../vendor/mediapipe/models/selfie_segmenter.tflite', import.meta.url).href;

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

export class StudioAiEngine {
  constructor() {
    this.vision = null;
    this.handLandmarker = null;
    this.segmenter = null;

    this.handLoading = false;
    this.segLoading = false;
    this.handError = null;
    this.segError = null;

    // Throttle inference slightly so 60fps compositor stays buttery smooth
    this.lastHandTs = 0;
    this.lastSegTs = 0;
    this.monoHandTs = 0;
    this.monoSegTs = 0;

    // Latest hand state
    this.landmarks = null; // Normalized [0..1] after optional mirror
    this.activeGesture = null; // { type, label, x, y, progress }
    this.holdCandidate = null; // { type, startTs, smoothX, smoothY }
    this.cooldownUntil = 0;
    this.toast = null; // { text, until }

    // Downscaled AI input canvases (cuts GPU->CPU readback & pixel loop cost by 25x — prevents WASM freeze!)
    this.handInputCanvas = document.createElement('canvas');
    this.handInputCanvas.width = 384;
    this.handInputCanvas.height = 216;
    this.handInputCtx = this.handInputCanvas.getContext('2d');

    this.segInputCanvas = document.createElement('canvas');
    this.segInputCanvas.width = 256;
    this.segInputCanvas.height = 144;
    this.segInputCtx = this.segInputCanvas.getContext('2d');

    // Reusable canvases for smooth feathered AI person cutout & bokeh
    this.maskSmallCanvas = document.createElement('canvas');
    this.maskSmallCanvas.width = 256;
    this.maskSmallCanvas.height = 144;
    this.maskSmallCtx = this.maskSmallCanvas.getContext('2d');
    this.maskImgData = null;

    this.personCanvas = document.createElement('canvas');
    this.personCanvas.width = 640;
    this.personCanvas.height = 360;
    this.personCtx = this.personCanvas.getContext('2d');

    this.blurBgCanvas = document.createElement('canvas');
    this.blurBgCanvas.width = 480;
    this.blurBgCanvas.height = 270;
    this.blurBgCtx = this.blurBgCanvas.getContext('2d');

    this.hasMask = false;
  }

  async ensureVisionRuntime() {
    if (!this.vision) {
      this.vision = await FilesetResolver.forVisionTasks(WASM_ROOT);
    }
    return this.vision;
  }

  async ensureHandLandmarker() {
    if (this.handLandmarker || this.handLoading) return this.handLandmarker;
    this.handLoading = true;
    this.handError = null;
    try {
      const vision = await this.ensureVisionRuntime();
      try {
        this.handLandmarker = await HandLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: HAND_MODEL_PATH, delegate: 'GPU' },
          runningMode: 'VIDEO',
          numHands: 1,
          minHandDetectionConfidence: 0.55,
          minHandPresenceConfidence: 0.55,
          minTrackingConfidence: 0.5,
        });
      } catch {
        // Fallback to CPU delegate if WebGL delegate isn't available
        this.handLandmarker = await HandLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: HAND_MODEL_PATH, delegate: 'CPU' },
          runningMode: 'VIDEO',
          numHands: 1,
        });
      }
    } catch (err) {
      console.error('HandLandmarker init failed:', err);
      this.handError = String(err.message || err);
    } finally {
      this.handLoading = false;
    }
    return this.handLandmarker;
  }

  async ensureSegmenter() {
    if (this.segmenter || this.segLoading) return this.segmenter;
    this.segLoading = true;
    this.segError = null;
    try {
      const vision = await this.ensureVisionRuntime();
      try {
        this.segmenter = await ImageSegmenter.createFromOptions(vision, {
          baseOptions: { modelAssetPath: SEG_MODEL_PATH, delegate: 'GPU' },
          runningMode: 'VIDEO',
          outputCategoryMask: false,
          outputConfidenceMasks: true,
        });
      } catch {
        this.segmenter = await ImageSegmenter.createFromOptions(vision, {
          baseOptions: { modelAssetPath: SEG_MODEL_PATH, delegate: 'CPU' },
          runningMode: 'VIDEO',
          outputCategoryMask: false,
          outputConfidenceMasks: true,
        });
      }
    } catch (err) {
      console.error('ImageSegmenter init failed:', err);
      this.segError = String(err.message || err);
    } finally {
      this.segLoading = false;
    }
    return this.segmenter;
  }

  /* =========================================================================
   * 1. Hand Gesture Recognition & Trigger Engine
   * ========================================================================= */
  processHandFrame(videoEl, mirror = false, onTrigger = null, rotate180 = false) {
    const now = performance.now();
    if (!this.handLandmarker || !videoEl || videoEl.readyState < 2) {
      if (!this.handLoading) this.ensureHandLandmarker();
      return null;
    }

    // Run hand inference at ~18fps (every ~55ms) on compact 384x216 frame for zero lag
    if (now - this.lastHandTs < 55) {
      return this.activeGesture;
    }
    this.lastHandTs = now;

    this.handInputCtx.drawImage(videoEl, 0, 0, 384, 216);
    this.monoHandTs = Math.max(this.monoHandTs + 1, Math.floor(now));

    let res;
    try {
      res = this.handLandmarker.detectForVideo(this.handInputCanvas, this.monoHandTs);
    } catch {
      return this.activeGesture;
    }

    if (!res || !res.landmarks || res.landmarks.length === 0) {
      this.landmarks = null;
      this.holdCandidate = null;
      this.activeGesture = null;
      return null;
    }

    // Transform coordinates to match mirror & 180-degree document cam rotation
    const raw = res.landmarks[0];
    const flipX = Boolean(mirror) !== Boolean(rotate180);
    const flipY = Boolean(rotate180);
    this.landmarks = raw.map((pt) => ({
      x: flipX ? 1 - pt.x : pt.x,
      y: flipY ? 1 - pt.y : pt.y,
      z: pt.z,
    }));

    const classified = this._classifyGesture(this.landmarks);
    if (!classified) {
      this.holdCandidate = null;
      this.activeGesture = null;
      return null;
    }

    // Cooldown guard right after an action fires
    if (now < this.cooldownUntil) {
      this.activeGesture = { ...classified, progress: 0, cooling: true };
      return this.activeGesture;
    }

    const dwellMs = classified.dwellMs || 580;

    if (!this.holdCandidate || this.holdCandidate.type !== classified.type) {
      this.holdCandidate = {
        type: classified.type,
        startTs: now,
        smoothX: classified.x,
        smoothY: classified.y,
      };
    } else {
      this.holdCandidate.smoothX = this.holdCandidate.smoothX * 0.7 + classified.x * 0.3;
      this.holdCandidate.smoothY = this.holdCandidate.smoothY * 0.7 + classified.y * 0.3;
    }

    const elapsed = now - this.holdCandidate.startTs;
    const progress = Math.max(0, Math.min(1, elapsed / dwellMs));

    this.activeGesture = {
      type: classified.type,
      label: classified.label,
      x: this.holdCandidate.smoothX,
      y: this.holdCandidate.smoothY,
      progress,
    };

    if (progress >= 1) {
      const fired = { ...this.activeGesture };
      this.holdCandidate = null;
      this.cooldownUntil = now + 1350;
      if (typeof onTrigger === 'function') {
        const toastMsg = onTrigger(fired);
        if (toastMsg) {
          this.showToast(toastMsg, 1900);
        }
      }
    }

    return this.activeGesture;
  }

  showToast(text, durationMs = 1800) {
    this.toast = { text, until: performance.now() + durationMs };
  }

  _classifyGesture(lm) {
    const wrist = lm[0];
    const indexMcp = lm[5];
    const middleMcp = lm[9];
    const pinkyMcp = lm[17];

    const palmSize = Math.max(
      0.04,
      Math.hypot(middleMcp.x - wrist.x, middleMcp.y - wrist.y),
      Math.hypot(indexMcp.x - pinkyMcp.x, indexMcp.y - pinkyMcp.y)
    );

    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

    // Finger extension check: tip is meaningfully farther from wrist than PIP joint
    const isExtended = (tipIdx, pipIdx, ratio = 1.16) =>
      dist(lm[tipIdx], wrist) > dist(lm[pipIdx], wrist) * ratio;

    const indexExt = isExtended(8, 6, 1.18);
    const middleExt = isExtended(12, 10, 1.18);
    const ringExt = isExtended(16, 14, 1.16);
    const pinkyExt = isExtended(20, 18, 1.15);

    // Thumb extended outward from index MCP & pinky MCP
    const thumbExt = dist(lm[4], lm[17]) > dist(lm[3], lm[17]) * 1.1 && dist(lm[4], lm[5]) > palmSize * 0.55;

    const pinchDist = dist(lm[4], lm[8]) / palmSize;

    // 1. 👌 OK Pinch Gesture: Thumb tip (#4) + Index tip (#8) touching, while Middle & Ring are extended
    if (pinchDist < 0.36 && middleExt && ringExt) {
      const cx = (lm[4].x + lm[8].x) / 2;
      const cy = (lm[4].y + lm[8].y) / 2;
      return {
        type: 'ok-zoom',
        label: '👌 OK 鎖定放大',
        x: cx,
        y: cy,
        dwellMs: 520,
      };
    }

    // 2. ✋ Open Palm (5 fingers open): Reset Zoom / Full View
    if (thumbExt && indexExt && middleExt && ringExt && pinkyExt && pinchDist > 0.55) {
      return {
        type: 'open-palm',
        label: '✋ 全景回中 Reset',
        x: lm[9].x,
        y: lm[9].y,
        dwellMs: 580,
      };
    }

    // 3. ✌️ V-Sign / Peace (Index + Middle extended, Ring + Pinky curled): Switch Scene
    if (indexExt && middleExt && !ringExt && !pinkyExt && dist(lm[8], lm[12]) > palmSize * 0.28) {
      return {
        type: 'v-scene',
        label: '✌️ 切換導播鏡頭',
        x: (lm[8].x + lm[12].x) / 2,
        y: (lm[8].y + lm[12].y) / 2,
        dwellMs: 650,
      };
    }

    // 4. ☝️ Single Index Point (Only Index extended, Middle + Ring + Pinky curled): Point-to-Zoom!
    if (indexExt && !middleExt && !ringExt && !pinkyExt && pinchDist > 0.42) {
      // Offset target slightly ahead of index fingertip direction so the product pointed AT is centered
      const dirX = lm[8].x - lm[6].x;
      const dirY = lm[8].y - lm[6].y;
      const targetX = Math.max(0.06, Math.min(0.94, lm[8].x + dirX * 0.85));
      const targetY = Math.max(0.06, Math.min(0.94, lm[8].y + dirY * 0.85));
      return {
        type: 'point-zoom',
        label: '☝️ 指尖對焦放大',
        x: targetX,
        y: targetY,
        fingertipX: lm[8].x,
        fingertipY: lm[8].y,
        dwellMs: 640,
      };
    }

    return null;
  }

  /**
   * Draw sleek hand skeleton, dwell progress ring, and trigger toast onto a viewport
   */
  drawGestureHud(ctx, mapNormToScreen, showSkeleton = true) {
    const now = performance.now();

    if (this.landmarks && showSkeleton) {
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        const pa = mapNormToScreen(this.landmarks[a].x, this.landmarks[a].y);
        const pb = mapNormToScreen(this.landmarks[b].x, this.landmarks[b].y);
        if (!pa || !pb) continue;
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
      }
      ctx.stroke();

      for (let i = 0; i < this.landmarks.length; i++) {
        const p = mapNormToScreen(this.landmarks[i].x, this.landmarks[i].y);
        if (!p) continue;
        const isTip = i === 4 || i === 8 || i === 12;
        ctx.beginPath();
        ctx.arc(p.x, p.y, isTip ? 5.5 : 3.2, 0, Math.PI * 2);
        ctx.fillStyle = isTip ? '#38bdf8' : 'rgba(248, 250, 252, 0.85)';
        ctx.fill();
      }
      ctx.restore();
    }

    // Draw dwell progress ring when holding a recognized gesture
    if (this.activeGesture && this.activeGesture.progress > 0.06) {
      const pt = mapNormToScreen(this.activeGesture.x, this.activeGesture.y);
      if (pt) {
        const radius = 34;
        ctx.save();
        // Background track
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.65)';
        ctx.lineWidth = 7;
        ctx.stroke();

        // Animated progress arc
        ctx.beginPath();
        ctx.arc(
          pt.x,
          pt.y,
          radius,
          -Math.PI / 2,
          -Math.PI / 2 + Math.PI * 2 * this.activeGesture.progress
        );
        ctx.strokeStyle = '#10b981';
        ctx.lineWidth = 5.5;
        ctx.lineCap = 'round';
        ctx.stroke();

        // Label badge
        const text = this.activeGesture.label;
        ctx.font = '700 19px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
        const tw = ctx.measureText(text).width;
        const bx = pt.x - (tw + 26) / 2;
        const by = pt.y - radius - 46;
        ctx.beginPath();
        ctx.roundRect(bx, by, tw + 26, 34, 17);
        ctx.fillStyle = 'rgba(9, 14, 26, 0.88)';
        ctx.fill();
        ctx.strokeStyle = '#10b981';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(text, bx + 13, by + 23);
        ctx.restore();
      }
    }

    // Draw action confirmation toast at top-center of stage
    if (this.toast && now < this.toast.until) {
      const remain = Math.min(1, (this.toast.until - now) / 300);
      ctx.save();
      ctx.globalAlpha = remain;
      ctx.font = '700 24px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
      const tw = ctx.measureText(this.toast.text).width;
      const w = tw + 44;
      const h = 48;
      const x = (ctx.canvas.width - w) / 2;
      const y = 32;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 24);
      ctx.fillStyle = 'rgba(16, 185, 129, 0.92)';
      ctx.fill();
      ctx.fillStyle = '#04131f';
      ctx.fillText(this.toast.text, x + 22, y + 32);
      ctx.restore();
    }
  }

  /* =========================================================================
   * 2. Real-Time AI Presenter Background Removal & Bokeh
   * ========================================================================= */
  updateSegmentation(presenterVideo, mirror = true) {
    const now = performance.now();
    if (!this.segmenter || !presenterVideo || presenterVideo.readyState < 2) {
      if (!this.segLoading) this.ensureSegmenter();
      return this.hasMask;
    }

    // Run segmentation at ~24fps (every ~42ms) on compact 256x144 input (36K pixels instead of 921K!)
    if (now - this.lastSegTs < 42 && this.hasMask) {
      this._compositePersonCutout(presenterVideo, mirror);
      return true;
    }
    this.lastSegTs = now;

    this.segInputCtx.drawImage(presenterVideo, 0, 0, 256, 144);
    this.monoSegTs = Math.max(this.monoSegTs + 1, Math.floor(now));

    try {
      this.segmenter.segmentForVideo(this.segInputCanvas, this.monoSegTs, (result) => {
        const mask = result.confidenceMasks?.[0];
        if (!mask) return;

        try {
          const mw = mask.width;
          const mh = mask.height;
          if (this.maskSmallCanvas.width !== mw || this.maskSmallCanvas.height !== mh || !this.maskImgData) {
            this.maskSmallCanvas.width = mw;
            this.maskSmallCanvas.height = mh;
            this.maskImgData = this.maskSmallCtx.createImageData(mw, mh);
          }

          const floatArr = mask.getAsFloat32Array();
          const pixels = this.maskImgData.data;

          // Fast S-curve contrast on compact 256x144 mask (only 36,864 iterations!)
          for (let i = 0; i < floatArr.length; i++) {
            const p = floatArr[i];
            const alpha = p <= 0.34 ? 0 : p >= 0.66 ? 255 : ((p - 0.34) * 796.875) | 0;
            const p4 = i << 2;
            pixels[p4] = 255;
            pixels[p4 + 1] = 255;
            pixels[p4 + 2] = 255;
            pixels[p4 + 3] = alpha;
          }

          this.maskSmallCtx.putImageData(this.maskImgData, 0, 0);
          this.hasMask = true;
        } finally {
          // CRITICAL: Explicitly release WASM MPMask memory every frame so heap never leaks or freezes!
          if (typeof mask.close === 'function') mask.close();
        }
      });
    } catch {
      return this.hasMask;
    }

    if (this.hasMask) {
      this._compositePersonCutout(presenterVideo, mirror);
    }
    return this.hasMask;
  }

  _compositePersonCutout(videoEl, mirror) {
    const pw = this.personCanvas.width;
    const ph = this.personCanvas.height;
    const pctx = this.personCtx;

    pctx.clearRect(0, 0, pw, ph);

    // 1. Draw presenter video
    pctx.save();
    if (mirror) {
      pctx.translate(pw, 0);
      pctx.scale(-1, 1);
    }
    pctx.drawImage(videoEl, 0, 0, pw, ph);
    pctx.restore();

    // 2. Apply feathered AI alpha mask with GPU blur
    pctx.save();
    pctx.globalCompositeOperation = 'destination-in';
    pctx.filter = 'blur(3.5px)';
    if (mirror) {
      pctx.translate(pw, 0);
      pctx.scale(-1, 1);
    }
    pctx.drawImage(this.maskSmallCanvas, 0, 0, pw, ph);
    pctx.restore();
  }

  /**
   * Draw AI-segmented presenter into destination box { dx, dy, dw, dh }
   * Modes:
   * - 'cutout-pip': Transparent floating person (with subtle drop shadow) when in PiP, or Studio backdrop when fullscreen
   * - 'bokeh': Optical DSLR blurred background + crisp foreground person
   * - 'studio-bg': Sleek Apple-style dark radial studio backdrop + foreground person
   */
  drawSegmentedPresenter(ctx, videoEl, dx, dy, dw, dh, mirror, mode, isFloatingPip = false) {
    if (!this.hasMask) {
      return false;
    }

    // Cover-crop math matching drawVideoCover
    const pw = this.personCanvas.width;
    const ph = this.personCanvas.height;
    const srcAspect = pw / ph;
    const destAspect = dw / dh;

    let sw = pw;
    let sh = ph;
    let sx = 0;
    let sy = 0;
    if (srcAspect > destAspect) {
      sw = ph * destAspect;
      sx = (pw - sw) / 2;
    } else {
      sh = pw / destAspect;
      sy = (ph - sh) / 2;
    }

    if (mode === 'cutout-pip' && isFloatingPip) {
      // Pure borderless transparent cutout floating over the product!
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
      ctx.shadowBlur = 26;
      ctx.shadowOffsetY = 8;
      ctx.drawImage(this.personCanvas, sx, sy, sw, sh, dx, dy, dw, dh);
      ctx.restore();
      return true;
    }

    if (mode === 'bokeh') {
      // Render fast downscaled blurred background first
      const bw = this.blurBgCanvas.width;
      const bh = this.blurBgCanvas.height;
      this.blurBgCtx.save();
      this.blurBgCtx.filter = 'blur(11px)';
      if (mirror) {
        this.blurBgCtx.translate(bw, 0);
        this.blurBgCtx.scale(-1, 1);
      }
      // Slightly overscan by 6% to hide blur edge bleed
      this.blurBgCtx.drawImage(videoEl, -bw * 0.03, -bh * 0.03, bw * 1.06, bh * 1.06);
      this.blurBgCtx.restore();

      const bSrcAspect = bw / bh;
      let bsw = bw, bsh = bh, bsx = 0, bsy = 0;
      if (bSrcAspect > destAspect) {
        bsw = bh * destAspect;
        bsx = (bw - bsw) / 2;
      } else {
        bsh = bw / destAspect;
        bsy = (bh - bsh) / 2;
      }

      ctx.drawImage(this.blurBgCanvas, bsx, bsy, bsw, bsh, dx, dy, dw, dh);
      ctx.drawImage(this.personCanvas, sx, sy, sw, sh, dx, dy, dw, dh);
      return true;
    }

    // 'studio-bg' or fullscreen fallback for 'cutout-pip'
    ctx.save();
    const grad = ctx.createRadialGradient(
      dx + dw * 0.5,
      dy + dh * 0.42,
       Math.min(dw, dh) * 0.1,
      dx + dw * 0.5,
      dy + dh * 0.5,
      Math.max(dw, dh) * 0.75
    );
    grad.addColorStop(0, '#1e293b');
    grad.addColorStop(0.55, '#0f172a');
    grad.addColorStop(1, '#050811');
    ctx.fillStyle = grad;
    ctx.fillRect(dx, dy, dw, dh);

    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 32;
    ctx.drawImage(this.personCanvas, sx, sy, sw, sh, dx, dy, dw, dh);
    ctx.restore();
    return true;
  }
}
