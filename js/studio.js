import { ProductTracker } from './tracker.js';
import { renderQrSvg } from './qrcode.js';
import { StudioAiEngine } from './ai-engine.js';
import { WebCodecsMp4Recorder } from './mp4-recorder.js';

const CANVAS_W = 1920;
const CANVAS_H = 1080;

const tracker = new ProductTracker();
const aiEngine = new StudioAiEngine();

// Hidden source video elements
const presenterVideo = document.createElement('video');
presenterVideo.autoplay = true;
presenterVideo.playsInline = true;
presenterVideo.muted = true;

const productVideo = document.createElement('video');
productVideo.autoplay = true;
productVideo.playsInline = true;
productVideo.muted = true;

const state = {
  scene: 'product-hero', // 'product-hero' | 'presenter-loupe' | 'side-by-side' | 'product-solo' | 'presenter-solo'
  presenterDeviceId: '',
  productDeviceId: '',
  productResMode: 'auto', // 'auto' | 'doc-4-3' | 'doc-hd' | '720p' | '1080p' | 'native'
  mirrorPresenter: true,
  mirrorProduct: false,
  rotateProduct180: false,
  includeMic: true,
  audioDeviceId: '',
  micGain: 1.0, // 0.0 .. 2.5
  audioCleanMode: true, // echoCancellation + noiseSuppression + 85Hz highpass + compressor
  countdownEnabled: true,

  // Tutorial Recording Mode Features
  interactionMode: 'track', // 'track' | 'draw'
  penColor: '#ef4444',
  vanishingPen: true,
  stepBannerVisible: false,
  currentStepIdx: 0,

  trackingActive: false,
  hasTarget: false,
  zoomLevel: 2.0,
  smoothness: 0.14,
  showHud: true,
  spotlight: false,

  // New Local AI Features
  gestureEnabled: true,
  showHandSkeleton: false, // Default hidden so writing/teaching hands stay clean without blue lines!
  gestureCamera: 'product', // 'product' | 'presenter'
  bgMode: 'cutout-pip', // 'none' | 'cutout-pip' | 'bokeh' | 'studio-bg'

  pipPosition: 'bottom-right', // 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left'
  pipShape: 'circle', // 'circle' | 'rounded'

  lowerThirdVisible: false,
  productTitle: 'Product Demo',
  productSubtitle: 'Live Feature Showcase',
  teleprompterText:
    '1. 準備工具與材料介紹\n2. 核心結構與重點細節拆解\n3. 實操示範與常見錯誤提醒\n4. 重點總結與練習建議',

  isRecording: false,
  isPaused: false,
};

let presenterStream = null;
let productStream = null;
let audioStream = null;
let audioCtx = null;
let micSourceNode = null;
let highPassNode = null;
let compressorNode = null;
let micGainNode = null;
let analyserNode = null;
let recordDestNode = null;
let vuTimeData = null;
let webrtcAecSink = null;
let isTestingMic = false;
let mediaRecorder = null;
let wcRecorder = null;
let hasLocalBackend = false;
let recordedChunks = [];
let recordStartTime = 0;
let totalPausedMs = 0;
let pauseStartedAt = 0;
let countdownActive = false;
let cleanOutputWin = null;

// Tutorial Annotation Pen Strokes: [{ points: [{x,y}], color, vanishing, endedAt }]
let strokes = [];
let activeStroke = null;

// Interactive drag-to-select state
let dragState = null;
let lastProductViewportOnStage = null;
let lastPresenterViewportOnStage = null;

// DOM Elements
const stageCanvas = document.getElementById('stageCanvas');
const stageCtx = stageCanvas.getContext('2d');
const radarCanvas = document.getElementById('radarCanvas');
const radarCtx = radarCanvas.getContext('2d');

const presenterSelect = document.getElementById('presenterCamSelect');
const productSelect = document.getElementById('productCamSelect');
const productResSelect = document.getElementById('productResSelect');
const productCamStatus = document.getElementById('productCamStatus');
const mirrorPresenterChk = document.getElementById('mirrorPresenter');
const mirrorProductChk = document.getElementById('mirrorProduct');
const rotateProduct180Chk = document.getElementById('rotateProduct180');
const refreshCamsBtn = document.getElementById('refreshCamsBtn');
const swapCamsBtn = document.getElementById('swapCamsBtn');

const includeMicChk = document.getElementById('includeMicChk');
const audioInputSelect = document.getElementById('audioInputSelect');
const vuMeterBox = document.getElementById('vuMeterBox');
const vuMeterFill = document.getElementById('vuMeterFill');
const audioLevelText = document.getElementById('audioLevelText');
const micGainSlider = document.getElementById('micGainSlider');
const micGainVal = document.getElementById('micGainVal');
const audioCleanModeChk = document.getElementById('audioCleanModeChk');
const countdownChk = document.getElementById('countdownChk');
const testMicBtn = document.getElementById('testMicBtn');
const topMicToggleBtn = document.getElementById('topMicToggleBtn');
const topMicDot = document.getElementById('topMicDot');
const topMicLabel = document.getElementById('topMicLabel');
const pauseRecordBtn = document.getElementById('pauseRecordBtn');

const stageFrame = document.getElementById('stageFrame');
const camPermOverlay = document.getElementById('camPermOverlay');
const camPermTitle = document.getElementById('camPermTitle');
const camPermDesc = document.getElementById('camPermDesc');
const grantCamPermBtn = document.getElementById('grantCamPermBtn');
const copyCloudUrlOverlayBtn = document.getElementById('copyCloudUrlOverlayBtn');
const modeTrackBtn = document.getElementById('modeTrackBtn');
const modeDrawBtn = document.getElementById('modeDrawBtn');
const vanishingPenChk = document.getElementById('vanishingPenChk');
const undoDrawBtn = document.getElementById('undoDrawBtn');
const clearDrawBtn = document.getElementById('clearDrawBtn');
const stepBannerChk = document.getElementById('stepBannerChk');
const prevStepBtn = document.getElementById('prevStepBtn');
const nextStepBtn = document.getElementById('nextStepBtn');
const stepIndicatorText = document.getElementById('stepIndicatorText');

const gestureEnableChk = document.getElementById('gestureEnableChk');
const showHandSkeletonChk = document.getElementById('showHandSkeletonChk');
const gestureCamSelect = document.getElementById('gestureCamSelect');
const bgModeSelect = document.getElementById('bgModeSelect');
const aiStatusBadge = document.getElementById('aiStatusBadge');

const zoomSlider = document.getElementById('zoomSlider');
const zoomVal = document.getElementById('zoomVal');
const smoothSlider = document.getElementById('smoothSlider');
const smoothVal = document.getElementById('smoothVal');
const showHudChk = document.getElementById('showHudChk');
const spotlightChk = document.getElementById('spotlightChk');
const toggleTrackBtn = document.getElementById('toggleTrackBtn');
const clearTrackBtn = document.getElementById('clearTrackBtn');
const trackStatusBadge = document.getElementById('trackStatusBadge');
const confidenceFill = document.getElementById('confidenceFill');

const pipPosSelect = document.getElementById('pipPosSelect');
const pipShapeSelect = document.getElementById('pipShapeSelect');
const lowerThirdChk = document.getElementById('lowerThirdChk');
const titleInput = document.getElementById('productTitleInput');
const subtitleInput = document.getElementById('productSubtitleInput');

const cleanOutputBtn = document.getElementById('cleanOutputBtn');
const floatPipBtn = document.getElementById('floatPipBtn');
const fullscreenStageBtn = document.getElementById('fullscreenStageBtn');
const snapshotBtn = document.getElementById('snapshotBtn');
const repairVideoBtn = document.getElementById('repairVideoBtn');
const repairVideoInput = document.getElementById('repairVideoInput');
const recordBtn = document.getElementById('recordBtn');
const recordTimerEl = document.getElementById('recordTimer');

const remoteModal = document.getElementById('remoteDialog');
const guideModal = document.getElementById('iphoneGuideDialog');
const qrContainer = document.getElementById('qrContainer');
const remoteUrlText = document.getElementById('remoteUrlText');
const copyRemoteBtn = document.getElementById('copyRemoteBtn');
const teleprompterInput = document.getElementById('teleprompterInput');

// Expose live stream getter for Clean Output popup window
window.__getStudioCanvasStream = () => stageCanvas.captureStream(60);

/* =========================================================================
 * Modern Web Guidance Progressive Enhancement Fallbacks
 * ========================================================================= */
function setupModernWebFallbacks() {
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      const isOutside = (e) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = isOutside(e);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && isOutside(e)) dialog.close();
      });
    }
  }

  if (!CSS.supports('accent-color', 'auto')) {
    for (const slider of document.querySelectorAll('input[type="range"]')) {
      const syncProgress = () => {
        const min = Number(slider.min || 0);
        const max = Number(slider.max || 100);
        const val = Number(slider.value || 0);
        const pct = ((val - min) / (max - min)) * 100;
        slider.style.setProperty('--progress', `${pct}%`);
      };
      slider.addEventListener('input', syncProgress);
      syncProgress();
    }
  }
}

/* =========================================================================
 * Camera Discovery & Dual-Stream Management (MacBook + iPhone Continuity)
 * ========================================================================= */
function showCamPermOverlay(err = null) {
  if (!camPermOverlay) return;
  camPermOverlay.hidden = false;
  const name = err?.name || '';
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    camPermTitle.textContent = '鏡頭正被另一個分頁或軟件佔用中';
    camPermDesc.innerHTML =
      '請先關閉舊的 <code>localhost:4321</code> 分頁或正在使用鏡頭的軟件（如 CZUR / Zoom），然後點擊下方按鈕重試。';
  } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    camPermTitle.textContent = '這部電腦未偵測到任何鏡頭';
    camPermDesc.textContent = '請確認 Webcam 或高拍儀 USB 線已插穩，再點擊下方按鈕重新偵測。';
  } else {
    camPermTitle.textContent = '點擊啟動相機與麥克風';
    camPermDesc.innerHTML =
      '首次在此電腦打開雲端網址，請點擊下方按鈕並按「允許 (Allow)」。<br>⚠️ 如你剛才直接點擊連結在<strong>編輯器內置預覽窗</strong>打開，請複製網址去外部 <strong>Edge / Chrome / Safari</strong> 開啟！';
  }
}

function hideCamPermOverlay() {
  if (camPermOverlay) camPermOverlay.hidden = true;
}

async function initCameras() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showCamPermOverlay();
    camPermTitle.textContent = '當前瀏覽器環境不支援開啟相機';
    camPermDesc.innerHTML =
      '請確保使用 <code>https://</code> 網址，並在外部 <strong>Edge / Chrome / Safari</strong> 瀏覽器打開。';
    return;
  }

  let camUnlocked = false;
  let lastCamErr = null;
  try {
    // Request video + audio together so both camera and microphone labels unlock immediately
    const tempStream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: true,
    });
    tempStream.getTracks().forEach((t) => t.stop());
    camUnlocked = true;
    await new Promise((r) => setTimeout(r, 120));
  } catch (err1) {
    // Fallback: try video-only if computer has no microphone or user denied mic
    try {
      const vOnly = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      vOnly.getTracks().forEach((t) => t.stop());
      camUnlocked = true;
      await new Promise((r) => setTimeout(r, 120));
    } catch (err2) {
      lastCamErr = err2 || err1;
      console.warn('Camera permission warning:', lastCamErr);
    }
  }

  if (camUnlocked) {
    hideCamPermOverlay();
  } else {
    showCamPermOverlay(lastCamErr);
  }

  await refreshCameraList(true);
}

function isDocScannerLabel(label = '') {
  return /et13|et16|et18|et24|czur|scanner|shine|aura|visual|doc\s*cam/i.test(label);
}

async function refreshCameraList(autoAssign = false) {
  const devices = await navigator.mediaDevices.enumerateDevices();
  const cams = devices.filter((d) => d.kind === 'videoinput');
  const mics = devices.filter((d) => d.kind === 'audioinput');

  // Populate Microphone List
  audioInputSelect.innerHTML = '';
  if (mics.length === 0) {
    audioInputSelect.add(new Option('未偵測到麥克風 (請允許收音權限)', ''));
  } else {
    mics.forEach((mic, i) => {
      const label = mic.label || `Microphone ${i + 1}`;
      audioInputSelect.add(new Option(label, mic.deviceId));
    });

    const stillExists = mics.some((m) => m.deviceId === state.audioDeviceId);
    if (autoAssign || !state.audioDeviceId || !stillExists) {
      // Smart mic selection: avoid document scanner (ET13R) far-field mic; prefer AirPods/USB Mic or MacBook Pro Built-in Mic
      const nonScannerMics = mics.filter((m) => !isDocScannerLabel(m.label) && !/virtual/i.test(m.label));
      const pool = nonScannerMics.length > 0 ? nonScannerMics : mics;
      const preferredMic =
        pool.find((m) => /airpods|usb|rode|yeti|shure|dji|lark|headset|external/i.test(m.label)) ||
        pool.find((m) => /macbook|built-in|內置|default/i.test(m.label)) ||
        pool[0];
      state.audioDeviceId = preferredMic?.deviceId || '';
    }
    audioInputSelect.value = state.audioDeviceId;
  }

  await startAudioPipeline();

  presenterSelect.innerHTML = '';
  productSelect.innerHTML = '';

  const validCams = cams.filter((c) => Boolean(c.deviceId));
  if (validCams.length === 0) {
    const opt = new Option('未授權或未偵測到鏡頭 (請點擊畫面中央按鈕開啟)', '');
    presenterSelect.add(opt.cloneNode(true));
    productSelect.add(opt);
    showCamPermOverlay();
    return;
  }

  hideCamPermOverlay();

  validCams.forEach((cam, i) => {
    const label = cam.label || `Camera ${i + 1}`;
    presenterSelect.add(new Option(label, cam.deviceId));
    productSelect.add(new Option(label, cam.deviceId));
  });

  if (autoAssign || !state.presenterDeviceId || !state.productDeviceId) {
    const macCam =
      validCams.find((c) => /facetime|built-in|內置|macbook|integrated|front/i.test(c.label)) || validCams[0];
    const prodCam =
      validCams.find((c) => isDocScannerLabel(c.label) && c.deviceId !== macCam.deviceId) ||
      validCams.find((c) => /iphone|continuity|desk\s*view|接續互通/i.test(c.label) && c.deviceId !== macCam.deviceId) ||
      validCams.find((c) => c.deviceId !== macCam.deviceId) ||
      macCam;

    state.presenterDeviceId = macCam.deviceId;
    state.productDeviceId = prodCam.deviceId;

    const isSingleCam = macCam.deviceId === prodCam.deviceId;
    state.mirrorProduct = isSingleCam;
    mirrorProductChk.checked = isSingleCam;
  }

  presenterSelect.value = state.presenterDeviceId;
  productSelect.value = state.productDeviceId;

  await startStreams();
}

const probeCanvas = document.createElement('canvas');
probeCanvas.width = 32;
probeCanvas.height = 18;
const probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true });

async function waitForNonBlackVideo(videoEl, timeoutMs = 1350) {
  const start = performance.now();
  while (performance.now() - start < timeoutMs) {
    if (videoEl.readyState >= 2 && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
      probeCtx.drawImage(videoEl, 0, 0, 32, 18);
      const data = probeCtx.getImageData(0, 0, 32, 18).data;
      let maxChannel = 0;
      for (let i = 0; i < data.length; i += 4) {
        const m = Math.max(data[i], data[i + 1], data[i + 2]);
        if (m > maxChannel) maxChannel = m;
        if (maxChannel > 4) return true; // Real non-black image signal detected!
      }
    }
    await new Promise((r) => setTimeout(r, 90));
  }
  return false;
}

function buildProductCandidates(deviceId, label, mode) {
  const exact = { exact: deviceId };
  const c1280x960 = { deviceId: exact, width: { ideal: 1280, max: 1600 }, height: { ideal: 960, max: 1200 } };
  const c1600x1200 = { deviceId: exact, width: { ideal: 1600, max: 2048 }, height: { ideal: 1200, max: 1536 } };
  const c1024x768 = { deviceId: exact, width: { ideal: 1024, max: 1280 }, height: { ideal: 768, max: 960 } };
  const c720p = { deviceId: exact, width: { ideal: 1280, max: 1280 }, height: { ideal: 720, max: 720 } };
  const c1080p = { deviceId: exact, width: { ideal: 1920 }, height: { ideal: 1080 } };
  const c640 = { deviceId: exact, width: { ideal: 640 }, height: { ideal: 480 } };
  const cNative = { deviceId: exact };

  switch (mode) {
    case 'doc-4-3':
      return [c1280x960, c1024x768, c640, cNative];
    case 'doc-hd':
      return [c1600x1200, c1280x960, c1024x768, cNative];
    case '720p':
      return [c720p, c1024x768, cNative];
    case '1080p':
      return [c1080p, c1600x1200, c720p, cNative];
    case 'native':
      return [cNative];
    case 'auto':
    default:
      // For ET13R / CZUR / UVC Document Scanners: avoid 13MP (4160x3120) MJPEG black-frame stall and NEVER set min frameRate!
      if (isDocScannerLabel(label) || !/facetime|iphone|continuity/i.test(label)) {
        return [c1280x960, c1600x1200, c720p, c1024x768, c1080p, c640, cNative];
      }
      return [c1080p, c720p, c1280x960, cNative];
  }
}

let streamOpenToken = 0;

async function startStreams() {
  const myToken = ++streamOpenToken;

  // 1. Cleanly release previous USB / UVC camera handles first
  presenterVideo.srcObject = null;
  productVideo.srcObject = null;
  if (presenterStream && presenterStream !== productStream) {
    presenterStream.getTracks().forEach((t) => t.stop());
  }
  if (productStream) {
    productStream.getTracks().forEach((t) => t.stop());
  }
  presenterStream = null;
  productStream = null;

  if (!state.presenterDeviceId && !state.productDeviceId) return;

  if (productCamStatus) {
    productCamStatus.textContent = '⏳ 正在啟動鏡頭並檢測視訊訊號...';
    productCamStatus.style.color = 'var(--muted)';
  }

  // Give macOS UVC driver 140ms to release USB bandwidth cleanly
  await new Promise((r) => setTimeout(r, 140));
  if (myToken !== streamOpenToken) return;

  // Single-camera shared mode
  if (state.presenterDeviceId === state.productDeviceId) {
    const label = productSelect.options[productSelect.selectedIndex]?.text || '';
    const stream = await openVerifiedProductStream(state.productDeviceId, label, myToken);
    if (myToken !== streamOpenToken || !stream) return;
    presenterStream = stream;
    productStream = stream;
    presenterVideo.srcObject = stream;
    await presenterVideo.play().catch(() => {});
    return;
  }

  // Dual-camera independent startup (so one camera error NEVER blacks out the other!)
  // Start Presenter Camera (MacBook FaceTime HD)
  if (state.presenterDeviceId) {
    try {
      const sA = await navigator.mediaDevices
        .getUserMedia({
          video: { deviceId: { exact: state.presenterDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        })
        .catch(() =>
          navigator.mediaDevices.getUserMedia({
            video: { deviceId: { exact: state.presenterDeviceId } },
            audio: false,
          })
        );
      if (myToken === streamOpenToken) {
        presenterStream = sA;
        presenterVideo.srcObject = sA;
        await presenterVideo.play().catch(() => {});
      } else {
        sA.getTracks().forEach((t) => t.stop());
      }
    } catch (err) {
      console.error('Presenter camera failed:', err);
    }
  }

  // Start Product Camera (ET13R Document Scanner / iPhone 11 Continuity Cam) with black-frame auto-healing
  if (state.productDeviceId && myToken === streamOpenToken) {
    const label = productSelect.options[productSelect.selectedIndex]?.text || '';
    await openVerifiedProductStream(state.productDeviceId, label, myToken);
  }
}

async function openVerifiedProductStream(deviceId, label, token) {
  const candidates = buildProductCandidates(deviceId, label, state.productResMode);
  let lastValidStream = null;
  let lastError = null;

  for (let i = 0; i < candidates.length; i++) {
    if (token !== streamOpenToken) return null;
    const videoConstraint = candidates[i];
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraint,
        audio: false,
      });
      if (token !== streamOpenToken) {
        stream.getTracks().forEach((t) => t.stop());
        return null;
      }

      productStream = stream;
      productVideo.srcObject = stream;
      await productVideo.play().catch(() => {});

      const hasSignal = await waitForNonBlackVideo(productVideo, i === 0 ? 1500 : 1200);
      const track = stream.getVideoTracks()[0];
      const settings = track?.getSettings?.() || {};
      const resStr = `${productVideo.videoWidth || settings.width || '?'}×${productVideo.videoHeight || settings.height || '?'}`;
      const fpsStr = settings.frameRate ? ` @ ${Math.round(settings.frameRate)}fps` : '';

      if (hasSignal) {
        if (productCamStatus) {
          productCamStatus.textContent = `🟢 訊號正常：${resStr}${fpsStr}`;
          productCamStatus.style.color = 'var(--success)';
        }
        return stream;
      }

      // Stream opened, but all frames were pitch-black (0,0,0) — try next resolution tier!
      if (i < candidates.length - 1) {
        if (productCamStatus) {
          productCamStatus.textContent = `⚡ ${resStr} 收到黑畫面，自動切換兼容解像度重試 (${i + 2}/${candidates.length})...`;
        }
        stream.getTracks().forEach((t) => t.stop());
        productVideo.srcObject = null;
        await new Promise((r) => setTimeout(r, 120));
      } else {
        lastValidStream = stream;
      }
    } catch (err) {
      lastError = err;
    }
  }

  if (lastValidStream) {
    if (productCamStatus) {
      productCamStatus.textContent =
        '⚠️ 鏡頭已連線但畫面全黑：請關閉 CZUR Scanner 等官方軟件(避免獨佔 USB)、確認高拍儀處於 UVC 展台模式，或重插 USB 再試。';
      productCamStatus.style.color = 'var(--warning)';
    }
    return lastValidStream;
  }

  if (productCamStatus) {
    const reason =
      lastError?.name === 'NotReadableError'
        ? '鏡頭正被其他軟件 (如 CZUR App / Zoom) 獨佔中，請先關閉該軟件再撳「↻ 重新掃描」'
        : `無法開啟鏡頭 (${lastError?.name || '未知錯誤'})`;
    productCamStatus.textContent = `🔴 ${reason}`;
    productCamStatus.style.color = 'var(--danger)';
  }
  return null;
}

/* =========================================================================
 * Zero-Echo Broadcast Web Audio Mixer Pipeline + Safe 3s Mic Check
 * ========================================================================= */
function ensureAudioGraph() {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AC();

    // 85Hz High-Pass Filter removes desk thumps, HVAC rumble & boomy room resonance
    highPassNode = audioCtx.createBiquadFilter();
    highPassNode.type = 'highpass';
    highPassNode.frequency.value = 85;
    highPassNode.Q.value = 0.7;

    // Gentle Vocal Compressor keeps tutorial speech clear & consistent without clipping
    compressorNode = audioCtx.createDynamicsCompressor();
    compressorNode.threshold.value = -22;
    compressorNode.knee.value = 18;
    compressorNode.ratio.value = 3.2;
    compressorNode.attack.value = 0.004;
    compressorNode.release.value = 0.18;

    micGainNode = audioCtx.createGain();
    analyserNode = audioCtx.createAnalyser();
    analyserNode.fftSize = 512;
    analyserNode.smoothingTimeConstant = 0.65;
    vuTimeData = new Uint8Array(analyserNode.fftSize);

    // IMPORTANT: Never connect mic to audioCtx.destination! Zero live speaker passthrough = 0% speaker echo!
    recordDestNode = audioCtx.createMediaStreamDestination();

    highPassNode.connect(compressorNode);
    compressorNode.connect(micGainNode);
    micGainNode.connect(analyserNode);
    micGainNode.connect(recordDestNode);
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  syncAudioGainValues();
}

function syncAudioGainValues() {
  const effectiveGain = state.includeMic ? state.micGain : 0.0;
  if (micGainNode && audioCtx) {
    micGainNode.gain.setTargetAtTime(effectiveGain, audioCtx.currentTime, 0.02);
  }
  if (highPassNode && audioCtx) {
    highPassNode.frequency.setTargetAtTime(state.audioCleanMode ? 85 : 20, audioCtx.currentTime, 0.02);
  }

  includeMicChk.checked = state.includeMic;
  vuMeterBox.classList.toggle('muted', !state.includeMic);
  topMicToggleBtn.classList.toggle('muted', !state.includeMic);
  topMicLabel.textContent = state.includeMic ? '🎙️ 收音開' : '🔇 已靜音';
}

async function startAudioPipeline() {
  ensureAudioGraph();

  if (micSourceNode) {
    try {
      micSourceNode.disconnect();
    } catch {}
    micSourceNode = null;
  }
  if (audioStream) {
    audioStream.getTracks().forEach((t) => t.stop());
    audioStream = null;
  }

  if (!state.audioDeviceId && audioInputSelect.options.length === 0) return;

  try {
    const audioConstraints = {
      ...(state.audioDeviceId ? { deviceId: { exact: state.audioDeviceId } } : {}),
      echoCancellation: { ideal: state.audioCleanMode },
      noiseSuppression: { ideal: state.audioCleanMode },
      autoGainControl: { ideal: state.audioCleanMode },
      channelCount: { ideal: 1 },
    };

    audioStream = await navigator.mediaDevices
      .getUserMedia({ audio: audioConstraints, video: false })
      .catch(() => navigator.mediaDevices.getUserMedia({ audio: true, video: false }));

    // Attach to a muted hidden <audio> element so Chromium's hardware WebRTC AEC engine stays active
    if (!webrtcAecSink) {
      webrtcAecSink = document.createElement('audio');
      webrtcAecSink.muted = true;
      webrtcAecSink.volume = 0;
    }
    webrtcAecSink.srcObject = audioStream;

    micSourceNode = audioCtx.createMediaStreamSource(audioStream);
    if (state.audioCleanMode) {
      micSourceNode.connect(highPassNode);
    } else {
      micSourceNode.connect(micGainNode);
    }
    syncAudioGainValues();
  } catch (err) {
    console.warn('Microphone stream unavailable:', err);
    audioLevelText.textContent = '無麥克風權限';
  }
}

async function runSafe3SecMicTest() {
  if (isTestingMic || state.isRecording) return;
  ensureAudioGraph();
  if (!audioStream || !recordDestNode) {
    await startAudioPipeline();
  }
  if (!recordDestNode || !audioStream) return;

  isTestingMic = true;
  const prevIncludeMic = state.includeMic;
  state.includeMic = true;
  syncAudioGainValues();

  const origText = testMicBtn.textContent;
  testMicBtn.disabled = true;

  const chunks = [];
  const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((m) => MediaRecorder.isTypeSupported(m)) || '';
  const rec = new MediaRecorder(recordDestNode.stream, mime ? { mimeType: mime } : {});
  rec.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  rec.start();
  for (let s = 3; s >= 1; s--) {
    testMicBtn.textContent = `⏺ 請講幾句嘢試音... (${s}s)`;
    await new Promise((r) => setTimeout(r, 1000));
  }

  const blob = await new Promise((resolve) => {
    rec.onstop = () => resolve(new Blob(chunks, { type: rec.mimeType || 'audio/webm' }));
    rec.stop();
  });

  // Mute mic during playback so speaker output CANNOT feed back into mic!
  if (micGainNode && audioCtx) {
    micGainNode.gain.setValueAtTime(0, audioCtx.currentTime);
  }
  testMicBtn.textContent = '🔊 正在播放你剛才嘅收音...';

  const url = URL.createObjectURL(blob);
  const player = new Audio(url);
  await new Promise((resolve) => {
    player.onended = resolve;
    player.onerror = resolve;
    player.play().catch(resolve);
  });
  URL.revokeObjectURL(url);

  state.includeMic = prevIncludeMic;
  syncAudioGainValues();
  testMicBtn.disabled = false;
  testMicBtn.textContent = origText;
  isTestingMic = false;
}

function updateAudioVuMeter() {
  if (!analyserNode || !vuTimeData || !audioStream) {
    vuMeterFill.style.width = '0%';
    return;
  }
  if (!state.includeMic) {
    vuMeterFill.style.width = '0%';
    audioLevelText.textContent = '🔇 已靜音';
    topMicDot.style.transform = 'scale(1)';
    return;
  }

  if (audioCtx && audioCtx.state === 'suspended') {
    audioLevelText.textContent = '點擊畫面喚醒收音';
    return;
  }

  analyserNode.getByteTimeDomainData(vuTimeData);
  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < vuTimeData.length; i++) {
    const v = (vuTimeData[i] - 128) / 128;
    sumSq += v * v;
    const av = Math.abs(v);
    if (av > peak) peak = av;
  }
  const rms = Math.sqrt(sumSq / vuTimeData.length);

  // Map RMS + Peak to smooth visual 0..100% meter & dBFS readout
  const db = rms > 0.0001 ? 20 * Math.log10(rms) : -60;
  const norm = Math.max(0, Math.min(100, ((db + 52) / 52) * 100));
  vuMeterFill.style.width = `${norm.toFixed(1)}%`;

  if (db <= -50) {
    audioLevelText.textContent = '-∞ dB';
    audioLevelText.style.color = 'var(--muted)';
  } else {
    audioLevelText.textContent = `${Math.round(db)} dB`;
    audioLevelText.style.color = peak > 0.92 ? 'var(--danger)' : 'var(--text)';
  }

  const pulse = 1 + Math.min(0.65, rms * 2.4);
  topMicDot.style.transform = `scale(${pulse.toFixed(2)})`;
}

/* =========================================================================
 * AI Gesture Action Handler
 * ========================================================================= */
function handleGestureTrigger(gesture) {
  const fromProductCam = state.gestureCamera === 'product';

  if (gesture.type === 'point-zoom' || gesture.type === 'ok-zoom') {
    const defW = 0.21;
    const defH = 0.28;
    const targetRect = fromProductCam
      ? { x: gesture.x - defW / 2, y: gesture.y - defH / 2, w: defW, h: defH }
      : { x: 0.5 - defW / 2, y: 0.5 - defH / 2, w: defW, h: defH };

    // If user already had a paused target and triggered OK from presenter cam, resume it; otherwise lock fresh target!
    if (!fromProductCam && tracker.hasTarget && !tracker.active) {
      tracker.active = true;
    } else {
      tracker.selectTarget(productVideo, targetRect, state.mirrorProduct, state.rotateProduct180);
    }

    // Ensure a product-visible scene is active so user sees the zoom immediately
    if (state.scene === 'presenter-solo') {
      setScene('presenter-loupe', false);
    }

    state.trackingActive = tracker.active;
    state.hasTarget = tracker.hasTarget;
    syncStateToServer();
    return gesture.type === 'point-zoom'
      ? `☝️ 指尖對焦鎖定 · ${state.zoomLevel.toFixed(1)}x 放大！`
      : `👌 OK 手勢鎖定 · ${state.zoomLevel.toFixed(1)}x 放大！`;
  }

  if (gesture.type === 'open-palm') {
    if (tracker.active) {
      tracker.active = false;
      state.trackingActive = false;
      syncStateToServer();
      return '✋ 手掌觸發：平滑回到全景';
    }
    return '✋ 已在全景模式';
  }

  if (gesture.type === 'v-scene') {
    const nextScene = state.scene === 'product-hero' ? 'presenter-loupe' : 'product-hero';
    setScene(nextScene, true);
    return nextScene === 'product-hero'
      ? '✌️ 已切換至：Product 主鏡 + 人像'
      : '✌️ 已切換至：講者主鏡 + 特寫放大鏡';
  }

  return null;
}

/* =========================================================================
 * Real-Time 60fps Compositor, AI Cutout & Virtual Gimbal Renderer
 * ========================================================================= */
function renderLoop() {
  requestAnimationFrame(renderLoop);

  // 1. Run AI Hand Gesture Detection if enabled
  if (state.gestureEnabled) {
    const gVideo = state.gestureCamera === 'product' ? productVideo : presenterVideo;
    const gMirror = state.gestureCamera === 'product' ? state.mirrorProduct : state.mirrorPresenter;
    const gRot180 = state.gestureCamera === 'product' ? state.rotateProduct180 : false;
    aiEngine.processHandFrame(gVideo, gMirror, handleGestureTrigger, gRot180);
  } else {
    aiEngine.landmarks = null;
    aiEngine.activeGesture = null;
  }

  // 2. Run AI Presenter Background Segmentation if enabled
  const useSeg = state.bgMode !== 'none';
  if (useSeg) {
    aiEngine.updateSegmentation(presenterVideo, state.mirrorPresenter);
  }

  updateAiStatusUi();
  updateAudioVuMeter();

  // 3. Run Product Visual Tracker & Virtual Gimbal
  const trackInfo = tracker.update(productVideo, {
    mirror: state.mirrorProduct,
    rotate180: state.rotateProduct180,
    targetZoom: state.zoomLevel,
    smoothness: state.smoothness,
    autoScaleZoom: true,
  });

  updateTrackingUi(trackInfo);

  // Clear Master Stage
  stageCtx.fillStyle = '#070a12';
  stageCtx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  lastProductViewportOnStage = null;
  lastPresenterViewportOnStage = null;

  switch (state.scene) {
    case 'product-hero': {
      drawProductFeed(stageCtx, 0, 0, CANVAS_W, CANVAS_H, trackInfo, true);
      drawPresenterPiP(stageCtx);
      break;
    }
    case 'presenter-loupe': {
      drawPresenterFeed(stageCtx, 0, 0, CANVAS_W, CANVAS_H, false);
      drawProductLoupeCard(stageCtx, trackInfo);
      break;
    }
    case 'side-by-side': {
      const pad = 28;
      const gap = 24;
      const cardW = (CANVAS_W - pad * 2 - gap) / 2;
      const cardH = CANVAS_H - pad * 2;

      // Left: Presenter (with optional Bokeh / Studio BG)
      stageCtx.save();
      roundRectPath(stageCtx, pad, pad, cardW, cardH, 24);
      stageCtx.clip();
      drawPresenterFeed(stageCtx, pad, pad, cardW, cardH, false);
      drawCornerLabel(
        stageCtx,
        pad + 20,
        pad + 20,
        state.bgMode !== 'none' ? 'PRESENTER · AI BG' : 'PRESENTER'
      );
      stageCtx.restore();
      strokeRoundedBorder(stageCtx, pad, pad, cardW, cardH, 24, 'rgba(255,255,255,0.14)', 2);

      // Right: Tracked Product
      const rx = pad + cardW + gap;
      stageCtx.save();
      roundRectPath(stageCtx, rx, pad, cardW, cardH, 24);
      stageCtx.clip();
      drawProductFeed(stageCtx, rx, pad, cardW, cardH, trackInfo, true);
      drawCornerLabel(
        stageCtx,
        rx + 20,
        pad + 20,
        trackInfo.isTracking ? `PRODUCT · ${trackInfo.gimbal.zoom.toFixed(1)}x TRACK` : 'PRODUCT CAM'
      );
      stageCtx.restore();
      strokeRoundedBorder(stageCtx, rx, pad, cardW, cardH, 24, 'rgba(56, 189, 248, 0.45)', 2.5);
      break;
    }
    case 'product-solo': {
      drawProductFeed(stageCtx, 0, 0, CANVAS_W, CANVAS_H, trackInfo, true);
      break;
    }
    case 'presenter-solo': {
      drawPresenterFeed(stageCtx, 0, 0, CANVAS_W, CANVAS_H, false);
      break;
    }
  }

  // Draw Gesture HUD & Dwell Ring on Stage
  if (state.gestureEnabled) {
    const activeVp =
      state.gestureCamera === 'product' ? lastProductViewportOnStage : lastPresenterViewportOnStage;
    aiEngine.drawGestureHud(
      stageCtx,
      (nx, ny) => {
        if (!activeVp) return { x: nx * CANVAS_W, y: ny * CANVAS_H };
        const x = activeVp.dx + ((nx - activeVp.sxNorm) / activeVp.swNorm) * activeVp.dw;
        const y = activeVp.dy + ((ny - activeVp.syNorm) / activeVp.shNorm) * activeVp.dh;
        if (x < activeVp.dx || x > activeVp.dx + activeVp.dw || y < activeVp.dy || y > activeVp.dy + activeVp.dh) {
          return null;
        }
        return { x, y };
      },
      state.showHandSkeleton
    );
  }

  // Tutorial Step-by-Step Chapter Overlay (top-left)
  if (state.stepBannerVisible) {
    drawStepChapterCard(stageCtx);
  }

  // Optional Lower-Third Product Info Banner
  if (state.lowerThirdVisible) {
    drawLowerThird(stageCtx);
  }

  // Tutorial Live Annotation Pen Strokes (recorded into video & shown on Clean Output!)
  drawAnnotationStrokes(stageCtx);

  // Selection drag overlay on Stage
  if (dragState && dragState.surface === 'stage' && dragState.rectNorm) {
    const r = dragState.rectNorm;
    drawSelectionMarquee(stageCtx, r.x * CANVAS_W, r.y * CANVAS_H, r.w * CANVAS_W, r.h * CANVAS_H);
  }

  // Render Uncropped Product Radar Preview in Sidebar
  renderRadar(trackInfo);
}

/**
 * Draw Presenter Feed with AI Background Removal / Bokeh / Studio BG fallback
 */
function drawPresenterFeed(ctx, dx, dy, dw, dh, isFloatingPip = false) {
  if (!presenterVideo || presenterVideo.readyState < 2) {
    drawPlaceholder(ctx, dx, dy, dw, dh, '等待 Presenter 鏡頭...');
    return;
  }

  // Record viewport mapping for presenter-cam gesture overlay
  const vw = presenterVideo.videoWidth || 1280;
  const vh = presenterVideo.videoHeight || 720;
  const srcAspect = vw / vh;
  const destAspect = dw / dh;
  let swNorm = 1.0;
  let shNorm = 1.0;
  if (srcAspect > destAspect) swNorm = destAspect / srcAspect;
  else shNorm = srcAspect / destAspect;
  lastPresenterViewportOnStage = {
    dx,
    dy,
    dw,
    dh,
    sxNorm: (1 - swNorm) / 2,
    syNorm: (1 - shNorm) / 2,
    swNorm,
    shNorm,
  };

  if (state.bgMode !== 'none') {
    const rendered = aiEngine.drawSegmentedPresenter(
      ctx,
      presenterVideo,
      dx,
      dy,
      dw,
      dh,
      state.mirrorPresenter,
      state.bgMode,
      isFloatingPip
    );
    if (rendered) return;
  }

  drawVideoCover(ctx, presenterVideo, dx, dy, dw, dh, state.mirrorPresenter);
}

/**
 * Draw Product Camera with Virtual Gimbal Pan & Zoom + Optional HUD / Spotlight
 */
function drawProductFeed(ctx, dx, dy, dw, dh, trackInfo, recordStageMapping = false) {
  if (!productVideo || productVideo.readyState < 2) {
    drawPlaceholder(ctx, dx, dy, dw, dh, '等待 Product 鏡頭訊號 (iPhone 11 / Webcam)...');
    return;
  }

  const vw = productVideo.videoWidth || 1920;
  const vh = productVideo.videoHeight || 1080;
  const destAspect = dw / dh;
  const srcAspect = vw / vh;

  let baseW = 1.0;
  let baseH = 1.0;
  if (srcAspect > destAspect) {
    baseW = destAspect / srcAspect;
  } else {
    baseH = srcAspect / destAspect;
  }

  const z = Math.max(1.0, trackInfo.gimbal.zoom);
  const swNorm = baseW / z;
  const shNorm = baseH / z;

  const cx = Math.max(swNorm / 2, Math.min(1 - swNorm / 2, trackInfo.gimbal.cx));
  const cy = Math.max(shNorm / 2, Math.min(1 - shNorm / 2, trackInfo.gimbal.cy));
  const sxNorm = cx - swNorm / 2;
  const syNorm = cy - shNorm / 2;

  if (recordStageMapping) {
    lastProductViewportOnStage = { dx, dy, dw, dh, sxNorm, syNorm, swNorm, shNorm };
  }

  const flipX = Boolean(state.mirrorProduct) !== Boolean(state.rotateProduct180);
  const flipY = Boolean(state.rotateProduct180);

  const rawSxNorm = flipX ? 1 - (sxNorm + swNorm) : sxNorm;
  const rawSyNorm = flipY ? 1 - (syNorm + shNorm) : syNorm;
  const sx = rawSxNorm * vw;
  const sy = rawSyNorm * vh;
  const sw = swNorm * vw;
  const sh = shNorm * vh;

  ctx.save();
  ctx.translate(dx + (flipX ? dw : 0), dy + (flipY ? dh : 0));
  ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
  ctx.drawImage(productVideo, sx, sy, sw, sh, 0, 0, dw, dh);
  ctx.restore();

  if (trackInfo.isTracking) {
    const bx = dx + ((trackInfo.box.cx - trackInfo.box.w / 2 - sxNorm) / swNorm) * dw;
    const by = dy + ((trackInfo.box.cy - trackInfo.box.h / 2 - syNorm) / shNorm) * dh;
    const bw = (trackInfo.box.w / swNorm) * dw;
    const bh = (trackInfo.box.h / shNorm) * dh;

    if (state.spotlight) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(dx, dy, dw, dh);
      const spotCx = bx + bw / 2;
      const spotCy = by + bh / 2;
      const rx = Math.max(bw * 0.72, 90);
      const ry = Math.max(bh * 0.72, 90);
      const grad = ctx.createRadialGradient(
        spotCx,
        spotCy,
        Math.min(rx, ry) * 0.55,
        spotCx,
        spotCy,
        Math.max(rx, ry) * 1.55
      );
      grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
      grad.addColorStop(1, 'rgba(4, 7, 15, 0.62)');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();
    }

    if (state.showHud) {
      drawTrackingReticle(ctx, bx, by, bw, bh, trackInfo);
    }
  }
}

function drawProductLoupeCard(ctx, trackInfo) {
  const cardW = 640;
  const cardH = 540;
  const margin = 44;
  const isLeft = state.pipPosition.includes('left');
  const isTop = state.pipPosition.includes('top');
  const x = isLeft ? margin : CANVAS_W - cardW - margin;
  const y = isTop ? margin : CANVAS_H - cardH - margin - (state.lowerThirdVisible ? 90 : 0);

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 36;
  ctx.shadowOffsetY = 14;
  roundRectPath(ctx, x, y, cardW, cardH, 28);
  ctx.fillStyle = '#0b1120';
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundRectPath(ctx, x, y, cardW, cardH, 28);
  ctx.clip();
  drawProductFeed(ctx, x, y, cardW, cardH, trackInfo, true);
  drawCornerLabel(
    ctx,
    x + 18,
    y + 18,
    trackInfo.isTracking ? `CLOSE-UP · ${trackInfo.gimbal.zoom.toFixed(1)}x` : 'PRODUCT LOUPE'
  );
  ctx.restore();

  strokeRoundedBorder(ctx, x, y, cardW, cardH, 28, '#38bdf8', 3.5);
}

function drawPresenterPiP(ctx) {
  const isLeft = state.pipPosition.includes('left');
  const isTop = state.pipPosition.includes('top');

  // Special Keynote-style Floating Borderless AI Cutout Mode!
  if (state.bgMode === 'cutout-pip' && aiEngine.hasMask) {
    const w = 620;
    const h = 420;
    const x = isLeft ? 10 : CANVAS_W - w - 10;
    // Flush against bottom edge when bottom-aligned so torso looks naturally grounded
    const y = isTop ? 24 : CANVAS_H - h;
    drawPresenterFeed(ctx, x, y, w, h, true);
    return;
  }

  // Standard Framed PiP (Circle or 16:9 Rounded, optionally with Bokeh / Studio BG inside!)
  const margin = 44;
  const isCircle = state.pipShape === 'circle';
  const w = isCircle ? 330 : 440;
  const h = isCircle ? 330 : 260;

  const x = isLeft ? margin : CANVAS_W - w - margin;
  const y = isTop ? margin : CANVAS_H - h - margin;

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.52)';
  ctx.shadowBlur = 28;
  ctx.shadowOffsetY = 10;
  if (isCircle) {
    ctx.beginPath();
    ctx.arc(x + w / 2, y + h / 2, w / 2, 0, Math.PI * 2);
  } else {
    roundRectPath(ctx, x, y, w, h, 24);
  }
  ctx.fillStyle = '#0f172a';
  ctx.fill();
  ctx.restore();

  ctx.save();
  if (isCircle) {
    ctx.beginPath();
    ctx.arc(x + w / 2, y + h / 2, w / 2, 0, Math.PI * 2);
  } else {
    roundRectPath(ctx, x, y, w, h, 24);
  }
  ctx.clip();
  drawPresenterFeed(ctx, x, y, w, h, false);
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
  ctx.lineWidth = 3.5;
  if (isCircle) {
    ctx.beginPath();
    ctx.arc(x + w / 2, y + h / 2, w / 2, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    roundRectPath(ctx, x, y, w, h, 24);
    ctx.stroke();
  }
  ctx.restore();
}

function drawVideoCover(ctx, video, dx, dy, dw, dh, mirror) {
  if (!video || video.readyState < 2) {
    drawPlaceholder(ctx, dx, dy, dw, dh, '等待 Presenter 鏡頭...');
    return;
  }
  const vw = video.videoWidth || 1280;
  const vh = video.videoHeight || 720;
  const srcAspect = vw / vh;
  const destAspect = dw / dh;

  let sw = vw;
  let sh = vh;
  let sx = 0;
  let sy = 0;

  if (srcAspect > destAspect) {
    sw = vh * destAspect;
    sx = (vw - sw) / 2;
  } else {
    sh = vw / destAspect;
    sy = (vh - sh) / 2;
  }

  ctx.save();
  if (mirror) {
    ctx.translate(dx + dw, dy);
    ctx.scale(-1, 1);
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, dw, dh);
  } else {
    ctx.drawImage(video, sx, sy, sw, sh, dx, dy, dw, dh);
  }
  ctx.restore();
}

function drawTrackingReticle(ctx, x, y, w, h, trackInfo) {
  const color = trackInfo.isLost ? '#f59e0b' : '#38bdf8';
  const corner = Math.max(16, Math.min(34, Math.min(w, h) * 0.2));

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 3.5;
  ctx.lineCap = 'round';

  ctx.beginPath();
  ctx.moveTo(x, y + corner);
  ctx.lineTo(x, y);
  ctx.lineTo(x + corner, y);
  ctx.moveTo(x + w - corner, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + corner);
  ctx.moveTo(x + w, y + h - corner);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w - corner, y + h);
  ctx.moveTo(x + corner, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + h - corner);
  ctx.stroke();

  ctx.strokeStyle = trackInfo.isLost ? 'rgba(245, 158, 11, 0.25)' : 'rgba(56, 189, 248, 0.22)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x, y, w, h);

  const tagText = trackInfo.isLost
    ? 'RE-ACQUIRING...'
    : `${state.productTitle || 'LOCKED'} · ${trackInfo.gimbal.zoom.toFixed(1)}x`;
  ctx.font = '600 20px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
  const textW = ctx.measureText(tagText).width;
  const pillW = textW + 28;
  const pillH = 34;
  const pillY = y > 48 ? y - pillH - 10 : y + h + 10;

  roundRectPath(ctx, x, pillY, pillW, pillH, 10);
  ctx.fillStyle = 'rgba(9, 14, 26, 0.82)';
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.fillText(tagText, x + 14, pillY + 23);
  ctx.restore();
}

function drawLowerThird(ctx) {
  const x = 56;
  const y = CANVAS_H - 154;
  const h = 104;

  ctx.save();
  ctx.font = '700 34px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
  const titleW = ctx.measureText(state.productTitle || '').width;
  ctx.font = '500 22px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
  const subW = ctx.measureText(state.productSubtitle || '').width;
  const w = Math.max(380, Math.min(920, Math.max(titleW, subW) + 84));

  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 24;
  roundRectPath(ctx, x, y, w, h, 20);
  ctx.fillStyle = 'rgba(11, 17, 32, 0.86)';
  ctx.fill();

  roundRectPath(ctx, x + 16, y + 18, 7, h - 36, 4);
  ctx.fillStyle = '#38bdf8';
  ctx.fill();

  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 34px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
  ctx.fillText(state.productTitle || 'Product Title', x + 38, y + 48);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 22px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
  ctx.fillText(state.productSubtitle || '', x + 38, y + 82);
  ctx.restore();
}

function getTutorialSteps() {
  const lines = (state.teleprompterText || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.length > 0 ? lines : ['Step 1: 開始教學示範'];
}

function updateStepUi() {
  const steps = getTutorialSteps();
  if (state.currentStepIdx >= steps.length) state.currentStepIdx = steps.length - 1;
  if (state.currentStepIdx < 0) state.currentStepIdx = 0;
  stepIndicatorText.textContent = `Step ${state.currentStepIdx + 1}/${steps.length}`;
  stepBannerChk.checked = state.stepBannerVisible;
}

function changeTutorialStep(delta) {
  const steps = getTutorialSteps();
  state.currentStepIdx = (state.currentStepIdx + delta + steps.length) % steps.length;
  if (!state.stepBannerVisible) {
    state.stepBannerVisible = true;
  }
  updateStepUi();
  syncStateToServer();
}

function drawStepChapterCard(ctx) {
  const steps = getTutorialSteps();
  const idx = Math.max(0, Math.min(steps.length - 1, state.currentStepIdx));
  const rawTitle = steps[idx].replace(/^\d+[\.\、\)\s-]+/, '').trim() || steps[idx];

  const x = 48;
  const y = 44;
  const h = 98;

  ctx.save();
  ctx.font = '700 30px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
  const titleW = ctx.measureText(rawTitle).width;
  const w = Math.max(360, Math.min(1050, titleW + 64));

  ctx.shadowColor = 'rgba(0, 0, 0, 0.48)';
  ctx.shadowBlur = 24;
  roundRectPath(ctx, x, y, w, h, 20);
  ctx.fillStyle = 'rgba(9, 14, 26, 0.86)';
  ctx.fill();

  strokeRoundedBorder(ctx, x, y, w, h, 20, 'rgba(56, 189, 248, 0.45)', 2);

  // Step Pill Badge
  const badge = `STEP ${idx + 1} / ${steps.length}`;
  ctx.font = '800 16px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
  const bw = ctx.measureText(badge).width + 20;
  roundRectPath(ctx, x + 22, y + 15, bw, 24, 8);
  ctx.fillStyle = '#38bdf8';
  ctx.fill();
  ctx.fillStyle = '#04131f';
  ctx.fillText(badge, x + 32, y + 32);

  // Step Title
  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 30px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
  ctx.fillText(rawTitle, x + 22, y + 74);

  // Bottom Progress Bar inside card
  const progW = ((idx + 1) / steps.length) * (w - 40);
  roundRectPath(ctx, x + 20, y + h - 8, w - 40, 4, 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.fill();
  roundRectPath(ctx, x + 20, y + h - 8, progW, 4, 2);
  ctx.fillStyle = '#38bdf8';
  ctx.fill();
  ctx.restore();
}

function drawAnnotationStrokes(ctx) {
  const now = performance.now();
  // Prune expired vanishing strokes
  strokes = strokes.filter((s) => !s.vanishing || !s.endedAt || now - s.endedAt < 4200);

  const all = activeStroke ? [...strokes, activeStroke] : strokes;
  if (all.length === 0) return;

  for (const s of all) {
    if (s.points.length < 2) continue;
    let alpha = 1.0;
    if (s.vanishing && s.endedAt) {
      const age = now - s.endedAt;
      if (age > 2800) {
        alpha = Math.max(0, 1 - (age - 2800) / 1400);
      }
    }

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Outer soft glow for high visibility on both dark & bright products
    ctx.strokeStyle = s.color;
    ctx.shadowColor = s.color;
    ctx.shadowBlur = 14;
    ctx.lineWidth = 8.5;

    ctx.beginPath();
    ctx.moveTo(s.points[0].x * CANVAS_W, s.points[0].y * CANVAS_H);
    for (let i = 1; i < s.points.length - 1; i++) {
      const midX = ((s.points[i].x + s.points[i + 1].x) / 2) * CANVAS_W;
      const midY = ((s.points[i].y + s.points[i + 1].y) / 2) * CANVAS_H;
      ctx.quadraticCurveTo(s.points[i].x * CANVAS_W, s.points[i].y * CANVAS_H, midX, midY);
    }
    const last = s.points[s.points.length - 1];
    ctx.lineTo(last.x * CANVAS_W, last.y * CANVAS_H);
    ctx.stroke();
    ctx.restore();
  }
}

function renderRadar(trackInfo) {
  const rw = radarCanvas.width;
  const rh = radarCanvas.height;
  radarCtx.fillStyle = '#070a12';
  radarCtx.fillRect(0, 0, rw, rh);

  if (!productVideo || productVideo.readyState < 2) {
    drawPlaceholder(radarCtx, 0, 0, rw, rh, 'Product 全景雷達');
    return;
  }

  const flipX = Boolean(state.mirrorProduct) !== Boolean(state.rotateProduct180);
  const flipY = Boolean(state.rotateProduct180);
  radarCtx.save();
  radarCtx.translate(flipX ? rw : 0, flipY ? rh : 0);
  radarCtx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
  radarCtx.drawImage(productVideo, 0, 0, rw, rh);
  radarCtx.restore();

  if (lastProductViewportOnStage) {
    const vp = lastProductViewportOnStage;
    radarCtx.save();
    radarCtx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    radarCtx.setLineDash([5, 4]);
    radarCtx.lineWidth = 1.5;
    radarCtx.strokeRect(vp.sxNorm * rw, vp.syNorm * rh, vp.swNorm * rw, vp.shNorm * rh);
    radarCtx.restore();
  }

  if (trackInfo.isTracking) {
    const bx = (trackInfo.box.cx - trackInfo.box.w / 2) * rw;
    const by = (trackInfo.box.cy - trackInfo.box.h / 2) * rh;
    const bw = trackInfo.box.w * rw;
    const bh = trackInfo.box.h * rh;
    radarCtx.save();
    radarCtx.strokeStyle = '#38bdf8';
    radarCtx.lineWidth = 2.5;
    radarCtx.strokeRect(bx, by, bw, bh);
    radarCtx.restore();
  }

  // Also preview hand landmarks on radar when product camera is the gesture source
  if (state.gestureEnabled && state.gestureCamera === 'product' && aiEngine.landmarks) {
    radarCtx.save();
    radarCtx.fillStyle = '#10b981';
    for (const pt of aiEngine.landmarks) {
      radarCtx.beginPath();
      radarCtx.arc(pt.x * rw, pt.y * rh, 2.5, 0, Math.PI * 2);
      radarCtx.fill();
    }
    radarCtx.restore();
  }

  if (dragState && dragState.surface === 'radar' && dragState.rectNorm) {
    const r = dragState.rectNorm;
    drawSelectionMarquee(radarCtx, r.x * rw, r.y * rh, r.w * rw, r.h * rh);
  }
}

/* =========================================================================
 * Click & Drag-Box-to-Track Pointer Interaction (Stage + Full-View Radar)
 * ========================================================================= */
function attachPointerTracking(canvasEl, surfaceName) {
  const getNormPoint = (e) => {
    const rect = canvasEl.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  canvasEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;

    // Tutorial Annotation Pen Mode (on Stage when Draw mode active OR Shift key held!)
    if (surfaceName === 'stage' && (state.interactionMode === 'draw' || e.shiftKey)) {
      canvasEl.setPointerCapture(e.pointerId);
      const pt = getNormPoint(e);
      activeStroke = {
        pointerId: e.pointerId,
        color: state.penColor,
        vanishing: state.vanishingPen,
        points: [pt, pt],
        endedAt: 0,
      };
      return;
    }

    if (surfaceName === 'stage' && !lastProductViewportOnStage) return;

    canvasEl.setPointerCapture(e.pointerId);
    const pt = getNormPoint(e);
    dragState = {
      surface: surfaceName,
      pointerId: e.pointerId,
      startX: pt.x,
      startY: pt.y,
      curX: pt.x,
      curY: pt.y,
      rectNorm: null,
    };
  });

  canvasEl.addEventListener('pointermove', (e) => {
    if (surfaceName === 'stage' && activeStroke && activeStroke.pointerId === e.pointerId) {
      const pt = getNormPoint(e);
      const prev = activeStroke.points[activeStroke.points.length - 1];
      if (Math.hypot(pt.x - prev.x, pt.y - prev.y) > 0.002) {
        activeStroke.points.push(pt);
      }
      return;
    }

    if (!dragState || dragState.surface !== surfaceName || dragState.pointerId !== e.pointerId) return;
    const pt = getNormPoint(e);
    dragState.curX = pt.x;
    dragState.curY = pt.y;
    const x = Math.min(dragState.startX, dragState.curX);
    const y = Math.min(dragState.startY, dragState.curY);
    const w = Math.abs(dragState.curX - dragState.startX);
    const h = Math.abs(dragState.curY - dragState.startY);
    if (w > 0.015 || h > 0.015) {
      dragState.rectNorm = { x, y, w, h };
    }
  });

  const finishSelect = (e) => {
    if (surfaceName === 'stage' && activeStroke && activeStroke.pointerId === e.pointerId) {
      activeStroke.endedAt = performance.now();
      strokes.push(activeStroke);
      activeStroke = null;
      return;
    }

    if (!dragState || dragState.surface !== surfaceName || dragState.pointerId !== e.pointerId) return;
    const pt = getNormPoint(e);
    const rawX = Math.min(dragState.startX, pt.x);
    const rawY = Math.min(dragState.startY, pt.y);
    const rawW = Math.abs(pt.x - dragState.startX);
    const rawH = Math.abs(pt.y - dragState.startY);
    dragState = null;

    const isSingleClick = rawW < 0.025 && rawH < 0.025;
    let videoRect = null;

    if (surfaceName === 'radar') {
      if (isSingleClick) {
        const defW = 0.18;
        const defH = 0.25;
        videoRect = { x: pt.x - defW / 2, y: pt.y - defH / 2, w: defW, h: defH };
      } else {
        videoRect = { x: rawX, y: rawY, w: rawW, h: rawH };
      }
    } else if (surfaceName === 'stage' && lastProductViewportOnStage) {
      const vp = lastProductViewportOnStage;
      const vpX = vp.dx / CANVAS_W;
      const vpY = vp.dy / CANVAS_H;
      const vpW = vp.dw / CANVAS_W;
      const vpH = vp.dh / CANVAS_H;

      const centerX = isSingleClick ? pt.x : rawX + rawW / 2;
      const centerY = isSingleClick ? pt.y : rawY + rawH / 2;
      if (centerX < vpX || centerX > vpX + vpW || centerY < vpY || centerY > vpY + vpH) {
        return;
      }

      if (isSingleClick) {
        const localX = (pt.x - vpX) / vpW;
        const localY = (pt.y - vpY) / vpH;
        const vidCx = vp.sxNorm + localX * vp.swNorm;
        const vidCy = vp.syNorm + localY * vp.shNorm;
        const defW = 0.18;
        const defH = 0.25;
        videoRect = { x: vidCx - defW / 2, y: vidCy - defH / 2, w: defW, h: defH };
      } else {
        const lx = Math.max(0, (rawX - vpX) / vpW);
        const ly = Math.max(0, (rawY - vpY) / vpH);
        const lw = Math.min(1 - lx, rawW / vpW);
        const lh = Math.min(1 - ly, rawH / vpH);
        videoRect = {
          x: vp.sxNorm + lx * vp.swNorm,
          y: vp.syNorm + ly * vp.shNorm,
          w: lw * vp.swNorm,
          h: lh * vp.shNorm,
        };
      }
    }

    if (videoRect) {
      const ok = tracker.selectTarget(productVideo, videoRect, state.mirrorProduct, state.rotateProduct180);
      if (ok) {
        state.trackingActive = true;
        state.hasTarget = true;
        syncStateToServer();
      }
    }
  };

  canvasEl.addEventListener('pointerup', finishSelect);
  canvasEl.addEventListener('pointercancel', () => {
    dragState = null;
    activeStroke = null;
  });
}

/* =========================================================================
 * UI Helpers, Clean Output, Recording & LAN Remote Sync
 * ========================================================================= */
function updateAiStatusUi() {
  if (!aiStatusBadge) return;
  if (aiEngine.handLoading || aiEngine.segLoading) {
    aiStatusBadge.textContent = '載入本地 AI 模型中...';
    aiStatusBadge.dataset.state = 'warning';
    return;
  }
  if (aiEngine.handError || aiEngine.segError) {
    aiStatusBadge.textContent = 'AI 錯誤';
    aiStatusBadge.dataset.state = 'warning';
    return;
  }
  if (state.gestureEnabled && aiEngine.activeGesture) {
    aiStatusBadge.textContent = aiEngine.activeGesture.label;
    aiStatusBadge.dataset.state = 'locked';
    return;
  }
  const activeCount = (state.gestureEnabled ? 1 : 0) + (state.bgMode !== 'none' ? 1 : 0);
  aiStatusBadge.textContent = activeCount > 0 ? '● 本地 AI 運行中' : 'AI 待命';
  aiStatusBadge.dataset.state = activeCount > 0 ? 'locked' : 'idle';
}

function updateTrackingUi(trackInfo) {
  const pct = Math.round(trackInfo.confidence * 100);
  confidenceFill.style.width = trackInfo.isTracking ? `${pct}%` : '0%';

  if (!tracker.hasTarget) {
    trackStatusBadge.textContent = state.gestureEnabled
      ? '未鎖定 (Click 拉框 或 ☝️指住 / 👌OK手勢 觸發放大)'
      : '未鎖定 (喺畫面 Click / 拉框揀 Product)';
    trackStatusBadge.dataset.state = 'idle';
    toggleTrackBtn.disabled = true;
    clearTrackBtn.disabled = true;
    toggleTrackBtn.textContent = '暫停追蹤';
  } else if (!tracker.active) {
    trackStatusBadge.textContent = '已暫停追蹤 (回到全景)';
    trackStatusBadge.dataset.state = 'paused';
    toggleTrackBtn.disabled = false;
    clearTrackBtn.disabled = false;
    toggleTrackBtn.textContent = '恢復追蹤';
  } else if (trackInfo.isLost) {
    trackStatusBadge.textContent = '搜尋目標中...';
    trackStatusBadge.dataset.state = 'warning';
    toggleTrackBtn.disabled = false;
    clearTrackBtn.disabled = false;
    toggleTrackBtn.textContent = '暫停追蹤';
  } else {
    trackStatusBadge.textContent = `追蹤鎖定中 · ${trackInfo.gimbal.zoom.toFixed(1)}x (${pct}%)`;
    trackStatusBadge.dataset.state = 'locked';
    toggleTrackBtn.disabled = false;
    clearTrackBtn.disabled = false;
    toggleTrackBtn.textContent = '暫停追蹤';
  }
}

function setScene(sceneName, sync = true) {
  state.scene = sceneName;
  document.querySelectorAll('[data-scene]').forEach((btn) => {
    const active = btn.dataset.scene === sceneName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  if (sync) syncStateToServer();
}

function cycleBgMode() {
  const modes = ['none', 'cutout-pip', 'bokeh', 'studio-bg'];
  const next = modes[(modes.indexOf(state.bgMode) + 1) % modes.length];
  state.bgMode = next;
  bgModeSelect.value = next;
  syncStateToServer();
}

async function runPreRecordCountdown() {
  const existing = document.getElementById('recordCountdownOverlay');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = 'recordCountdownOverlay';
  Object.assign(overlay.style, {
    position: 'absolute',
    inset: '0',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'rgba(5, 8, 17, 0.45)',
    backdropFilter: 'blur(3px)',
    color: '#ffffff',
    fontSize: '6.5rem',
    fontWeight: '800',
    zIndex: '20',
    pointerEvents: 'none',
  });
  stageFrame.appendChild(overlay);

  countdownActive = true;
  recordBtn.disabled = true;

  try {
    for (let n = 3; n >= 1; n--) {
      overlay.textContent = String(n);
      recordBtn.querySelector('.btn-label').textContent = `準備開錄... ${n}`;
      await new Promise((r) => setTimeout(r, 820));
    }
  } finally {
    // Completely remove overlay DOM element so it can NEVER stick on screen!
    overlay.remove();
    recordBtn.disabled = false;
    countdownActive = false;
  }
}

function togglePauseRecording() {
  if (!state.isRecording) return;

  if (wcRecorder) {
    if (wcRecorder.state === 'recording') {
      wcRecorder.pause();
      state.isPaused = true;
      pauseStartedAt = Date.now();
      pauseRecordBtn.textContent = '▶ 繼續';
      recordTimerEl.classList.add('paused');
      aiEngine.showToast('⏸ 錄影已暫停 (準備好按 P 繼續)', 1800);
    } else if (wcRecorder.state === 'paused') {
      wcRecorder.resume();
      state.isPaused = false;
      totalPausedMs += Date.now() - pauseStartedAt;
      pauseRecordBtn.textContent = '⏸ 暫停';
      recordTimerEl.classList.remove('paused');
      aiEngine.showToast('▶ 繼續錄影！', 1400);
    }
    syncStateToServer();
    return;
  }

  if (!mediaRecorder) return;
  if (mediaRecorder.state === 'recording') {
    mediaRecorder.pause();
    state.isPaused = true;
    pauseStartedAt = Date.now();
    pauseRecordBtn.textContent = '▶ 繼續';
    recordTimerEl.classList.add('paused');
    aiEngine.showToast('⏸ 錄影已暫停 (準備好按 P 繼續)', 1800);
  } else if (mediaRecorder.state === 'paused') {
    mediaRecorder.resume();
    state.isPaused = false;
    totalPausedMs += Date.now() - pauseStartedAt;
    pauseRecordBtn.textContent = '⏸ 暫停';
    recordTimerEl.classList.remove('paused');
    aiEngine.showToast('▶ 繼續錄影！', 1400);
  }
  syncStateToServer();
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}

async function toggleRecording() {
  if (countdownActive) return;

  // Stop active recording (either in-browser WebCodecs MP4 or fallback MediaRecorder)
  if (state.isRecording) {
    if (wcRecorder) {
      const labelEl = recordBtn.querySelector('.btn-label');
      recordBtn.disabled = true;
      labelEl.textContent = '⏳ 正在完成 MP4...';
      try {
        const mp4Blob = await wcRecorder.stop();
        wcRecorder = null;
        state.isRecording = false;
        state.isPaused = false;
        recordBtn.classList.remove('recording');
        recordTimerEl.hidden = true;
        recordTimerEl.classList.remove('paused');
        pauseRecordBtn.hidden = true;
        pauseRecordBtn.textContent = '⏸ 暫停';
        syncStateToServer();

        if (mp4Blob) {
          const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
          triggerBlobDownload(mp4Blob, `presentation-${stamp}.mp4`);
          aiEngine.showToast('✅ 已直接匯出 QuickTime 原生兼容 MP4！', 2600);
        }
      } finally {
        recordBtn.disabled = false;
        labelEl.textContent = '開始錄影 (QuickTime MP4)';
      }
      return;
    }

    if (mediaRecorder) {
      mediaRecorder.stop();
      return;
    }
  }

  ensureAudioGraph();
  if (!audioStream && state.includeMic) {
    await startAudioPipeline();
  }

  if (state.countdownEnabled) {
    await runPreRecordCountdown();
  }

  recordedChunks = [];
  totalPausedMs = 0;
  state.isPaused = false;

  try {
    const wantAudio = Boolean(audioStream && micGainNode);
    const wcSupport = await WebCodecsMp4Recorder.checkSupport(
      CANVAS_W,
      CANVAS_H,
      audioCtx?.sampleRate || 48000,
      wantAudio
    );

    // Path A (Preferred on Cloud & Modern Browsers): Pure In-Browser Hardware H.264 + AAC QuickTime MP4!
    // Also use video-only WebCodecs MP4 on static cloud hosting if browser lacks WebCodecs AAC and mic is muted.
    if (wcSupport.supported || (!hasLocalBackend && wcSupport.videoOnlySupported && !state.includeMic)) {
      wcRecorder = new WebCodecsMp4Recorder({
        canvas: stageCanvas,
        audioCtx,
        audioSourceNode: micGainNode,
        fps: 30,
        videoBitrate: 8_000_000,
      });
      await wcRecorder.start(wcSupport.videoCodec, wcSupport.supported && wantAudio);

      state.isRecording = true;
      recordStartTime = Date.now();
      recordBtn.classList.add('recording');
      recordBtn.querySelector('.btn-label').textContent = '停止並匯出 MP4';
      recordTimerEl.hidden = false;
      pauseRecordBtn.hidden = false;
      pauseRecordBtn.textContent = '⏸ 暫停';
      updateRecordTimer();
      syncStateToServer();
      return;
    }

    // Path B (Fallback): MediaRecorder (+ local FFmpeg QuickTime muxing when running local server)
    const canvasStream = stageCanvas.captureStream(30);
    const combinedTracks = [...canvasStream.getVideoTracks()];

    if (recordDestNode && audioStream) {
      const audioTracks = recordDestNode.stream.getAudioTracks();
      if (audioTracks.length > 0) {
        combinedTracks.push(audioTracks[0]);
      }
    }

    const finalStream = new MediaStream(combinedTracks);
    const mimeCandidates = [
      'video/mp4;codecs="avc1.42E01E,mp4a.40.2"',
      'video/webm;codecs=h264,opus',
      'video/webm;codecs=avc1,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
      'video/mp4',
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';

    mediaRecorder = new MediaRecorder(finalStream, {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: 8_500_000,
    });

    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) recordedChunks.push(e.data);
    };

    mediaRecorder.onstop = async () => {
      state.isRecording = false;
      state.isPaused = false;
      recordBtn.classList.remove('recording');
      recordTimerEl.hidden = true;
      recordTimerEl.classList.remove('paused');
      pauseRecordBtn.hidden = true;
      pauseRecordBtn.textContent = '⏸ 暫停';
      syncStateToServer();

      const rawBlob = new Blob(recordedChunks, { type: mediaRecorder.mimeType || 'video/webm' });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      if (hasLocalBackend) {
        await exportQuickTimeMp4(rawBlob, `presentation-${stamp}.mp4`);
      } else {
        const ext = (mediaRecorder.mimeType || '').includes('mp4') ? 'mp4' : 'webm';
        triggerBlobDownload(rawBlob, `presentation-${stamp}.${ext}`);
      }
    };

    mediaRecorder.start(1000);
    state.isRecording = true;
    recordStartTime = Date.now();
    recordBtn.classList.add('recording');
    recordBtn.querySelector('.btn-label').textContent = '停止並匯出 MP4';
    recordTimerEl.hidden = false;
    pauseRecordBtn.hidden = false;
    pauseRecordBtn.textContent = '⏸ 暫停';
    updateRecordTimer();
    syncStateToServer();
  } catch (err) {
    console.error('Failed to start recording:', err);
    recordBtn.querySelector('.btn-label').textContent = '開始錄影 (QuickTime MP4)';
    alert(`啟動錄影失敗：${err.message || err}`);
  }
}

async function exportQuickTimeMp4(rawBlob, filename) {
  const labelEl = recordBtn.querySelector('.btn-label');
  recordBtn.disabled = true;
  labelEl.textContent = '⏳ 封裝 QuickTime MP4 中...';

  try {
    const res = await fetch('./api/finalize-mp4', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: rawBlob,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const qtBlob = await res.blob();
    const url = URL.createObjectURL(qtBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
    aiEngine.showToast('✅ 已匯出 QuickTime 原生兼容 MP4！', 2600);
  } catch (err) {
    console.error('QuickTime MP4 conversion fallback:', err);
    const url = URL.createObjectURL(rawBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename.replace(/\.mp4$/, '.webm');
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  } finally {
    recordBtn.disabled = false;
    labelEl.textContent = '開始錄影 (QuickTime MP4)';
  }
}

async function repairExistingVideoFile(file) {
  if (!file) return;
  const origText = repairVideoBtn.textContent;
  repairVideoBtn.disabled = true;
  repairVideoBtn.textContent = '⏳ 正在轉為 QuickTime 格式...';
  try {
    const res = await fetch('./api/finalize-mp4', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const qtBlob = await res.blob();
    const base = file.name.replace(/\.[^.]+$/, '');
    const url = URL.createObjectURL(qtBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${base}-quicktime.mp4`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
    aiEngine.showToast('✅ 舊影片已修復為 QuickTime MP4！', 2800);
  } catch (err) {
    alert(`轉檔失敗：${err.message || err}`);
  } finally {
    repairVideoBtn.disabled = false;
    repairVideoBtn.textContent = origText;
    repairVideoInput.value = '';
  }
}

function updateRecordTimer() {
  if (!state.isRecording) return;
  const effectiveNow = state.isPaused ? pauseStartedAt : Date.now();
  const elapsed = Math.max(0, Math.floor((effectiveNow - recordStartTime - totalPausedMs) / 1000));
  const mm = String(Math.floor(elapsed / 60)).padStart(2, '0');
  const ss = String(elapsed % 60).padStart(2, '0');
  recordTimerEl.textContent = state.isPaused ? `⏸ ${mm}:${ss}` : `● ${mm}:${ss}`;
  setTimeout(updateRecordTimer, 400);
}

function takeSnapshot() {
  const url = stageCanvas.toDataURL('image/png');
  const a = document.createElement('a');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  a.href = url;
  a.download = `product-snapshot-${stamp}.png`;
  a.click();
}

function openCleanOutputWindow() {
  if (cleanOutputWin && !cleanOutputWin.closed) {
    cleanOutputWin.focus();
    return;
  }
  cleanOutputWin = window.open(
    './output.html',
    'StudioCleanOutput',
    'width=1280,height=720,menubar=no,toolbar=no,location=no,status=no'
  );
}

async function toggleFloatingPiP() {
  try {
    let pipVideo = document.getElementById('pipBridgeVideo');
    if (!pipVideo) {
      pipVideo = document.createElement('video');
      pipVideo.id = 'pipBridgeVideo';
      pipVideo.muted = true;
      pipVideo.playsInline = true;
      pipVideo.style.position = 'fixed';
      pipVideo.style.width = '1px';
      pipVideo.style.height = '1px';
      pipVideo.style.opacity = '0';
      pipVideo.style.pointerEvents = 'none';
      document.body.appendChild(pipVideo);
      pipVideo.srcObject = stageCanvas.captureStream(30);
      await pipVideo.play();
    }
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
    } else {
      await pipVideo.requestPictureInPicture();
    }
  } catch (err) {
    console.warn('PiP failed:', err);
  }
}

async function syncStateToServer() {
  if (!hasLocalBackend) return;
  try {
    await fetch('./api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: 'studio',
        statePatch: {
          scene: state.scene,
          trackingActive: tracker.active,
          hasTarget: tracker.hasTarget,
          zoomLevel: state.zoomLevel,
          smoothness: state.smoothness,
          showHud: state.showHud,
          spotlight: state.spotlight,
          gestureEnabled: state.gestureEnabled,
          gestureCamera: state.gestureCamera,
          bgMode: state.bgMode,
          pipPosition: state.pipPosition,
          pipShape: state.pipShape,
          lowerThirdVisible: state.lowerThirdVisible,
          productTitle: state.productTitle,
          productSubtitle: state.productSubtitle,
          teleprompterText: state.teleprompterText,
          stepBannerVisible: state.stepBannerVisible,
          currentStepIdx: state.currentStepIdx,
          includeMic: state.includeMic,
          micGain: state.micGain,
          isRecording: state.isRecording,
          isPaused: state.isPaused,
        },
      }),
    });
  } catch {
    // Ignore transient offline error
  }
}

function connectServerEvents() {
  if (!hasLocalBackend) return;
  const es = new EventSource('./api/events');

  es.addEventListener('command', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.source === 'studio') return;

    switch (msg.command) {
      case 'set-scene':
        setScene(msg.value, false);
        break;
      case 'toggle-track':
        if (tracker.hasTarget) {
          tracker.active = !tracker.active;
          state.trackingActive = tracker.active;
          syncStateToServer();
        } else {
          const ok = tracker.selectTarget(
            productVideo,
            { x: 0.38, y: 0.34, w: 0.24, h: 0.32 },
            state.mirrorProduct,
            state.rotateProduct180
          );
          if (ok) {
            state.trackingActive = true;
            state.hasTarget = true;
            syncStateToServer();
          }
        }
        break;
      case 'lock-center': {
        const ok = tracker.selectTarget(
          productVideo,
          { x: 0.38, y: 0.34, w: 0.24, h: 0.32 },
          state.mirrorProduct
        );
        if (ok) {
          state.trackingActive = true;
          state.hasTarget = true;
          syncStateToServer();
        }
        break;
      }
      case 'clear-track':
        tracker.clearTarget();
        state.trackingActive = false;
        state.hasTarget = false;
        syncStateToServer();
        break;
      case 'set-zoom':
        state.zoomLevel = Number(msg.value) || 2.0;
        zoomSlider.value = String(state.zoomLevel);
        zoomVal.textContent = `${state.zoomLevel.toFixed(1)}x`;
        syncStateToServer();
        break;
      case 'toggle-gesture':
        state.gestureEnabled = !state.gestureEnabled;
        gestureEnableChk.checked = state.gestureEnabled;
        syncStateToServer();
        break;
      case 'cycle-bg':
        cycleBgMode();
        break;
      case 'toggle-hud':
        state.showHud = !state.showHud;
        showHudChk.checked = state.showHud;
        syncStateToServer();
        break;
      case 'toggle-spotlight':
        state.spotlight = !state.spotlight;
        spotlightChk.checked = state.spotlight;
        syncStateToServer();
        break;
      case 'toggle-mic':
        toggleMicMute();
        break;
      case 'toggle-lower-third':
        state.lowerThirdVisible = !state.lowerThirdVisible;
        lowerThirdChk.checked = state.lowerThirdVisible;
        syncStateToServer();
        break;
      case 'toggle-step-banner':
        state.stepBannerVisible = !state.stepBannerVisible;
        updateStepUi();
        syncStateToServer();
        break;
      case 'prev-step':
        changeTutorialStep(-1);
        break;
      case 'next-step':
        changeTutorialStep(1);
        break;
      case 'clear-drawings':
        strokes = [];
        activeStroke = null;
        break;
      case 'pause-record':
        togglePauseRecording();
        break;
      case 'toggle-record':
        toggleRecording();
        break;
      case 'snapshot':
        takeSnapshot();
        break;
    }
  });
}

async function loadServerInfo() {
  try {
    const res = await fetch('./api/info');
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      throw new Error('Static cloud hosting mode');
    }
    const info = await res.json();
    hasLocalBackend = true;
    repairVideoBtn.hidden = false;
    remoteUrlText.textContent = info.remoteUrl;
    qrContainer.innerHTML = renderQrSvg(info.remoteUrl, 176);
  } catch {
    // Cloud Static Hosting Mode (e.g., GitHub Pages HTTPS URL)
    hasLocalBackend = false;
    repairVideoBtn.hidden = true;
    const cloudUrl = window.location.href.split('#')[0];
    remoteUrlText.textContent = cloudUrl;
    qrContainer.innerHTML = renderQrSvg(cloudUrl, 176);
    const titleEl = document.getElementById('remoteDialogTitle');
    const descEl = remoteModal.querySelector('.dialog-desc');
    const openBtn = document.getElementById('openRemoteModalBtn');
    if (openBtn) openBtn.textContent = '🌐 分享雲端網址 QR';
    if (titleEl) titleEl.textContent = '🌐 跨電腦雲端 Studio 網址 QR';
    if (descEl) {
      descEl.textContent =
        '任何電腦 (Mac / Windows) 打開以下 HTTPS 雲端網址即可直接使用雙鏡導播、AI 手勢去背及直出 QuickTime MP4！（所有影像均在該電腦瀏覽器本地處理，絕不上傳雲端）';
    }
  }
}

/* =========================================================================
 * Canvas Drawing Primitives
 * ========================================================================= */
function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function strokeRoundedBorder(ctx, x, y, w, h, r, color, lineWidth) {
  ctx.save();
  roundRectPath(ctx, x, y, w, h, r);
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
  ctx.restore();
}

function drawCornerLabel(ctx, x, y, text) {
  ctx.save();
  ctx.font = '600 18px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
  const tw = ctx.measureText(text).width;
  roundRectPath(ctx, x, y, tw + 24, 34, 10);
  ctx.fillStyle = 'rgba(7, 10, 18, 0.72)';
  ctx.fill();
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText(text, x + 12, y + 23);
  ctx.restore();
}

function drawPlaceholder(ctx, x, y, w, h, label) {
  ctx.save();
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 22px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(label, x + w / 2, y + h / 2);
  ctx.restore();
}

function drawSelectionMarquee(ctx, x, y, w, h) {
  ctx.save();
  ctx.fillStyle = 'rgba(56, 189, 248, 0.18)';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([8, 5]);
  ctx.strokeRect(x, y, w, h);
  ctx.restore();
}

/* =========================================================================
 * Event Bindings & Keyboard Shortcuts
 * ========================================================================= */
function setInteractionMode(mode) {
  state.interactionMode = mode;
  modeTrackBtn.classList.toggle('active', mode === 'track');
  modeDrawBtn.classList.toggle('active', mode === 'draw');
  stageFrame.classList.toggle('draw-cursor', mode === 'draw');
}

function toggleMicMute() {
  state.includeMic = !state.includeMic;
  ensureAudioGraph();
  syncAudioGainValues();
  syncStateToServer();
  aiEngine.showToast(state.includeMic ? '🎙️ 已開啟麥克風收音' : '🔇 麥克風已靜音', 1500);
}

function bindEvents() {
  // Resume Web Audio context on first user gesture so live VU meter jumps immediately
  window.addEventListener(
    'pointerdown',
    () => {
      if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    },
    { passive: true }
  );

  includeMicChk.addEventListener('change', () => {
    state.includeMic = includeMicChk.checked;
    ensureAudioGraph();
    syncAudioGainValues();
    syncStateToServer();
  });

  topMicToggleBtn.addEventListener('click', toggleMicMute);

  audioInputSelect.addEventListener('change', () => {
    state.audioDeviceId = audioInputSelect.value;
    startAudioPipeline();
  });

  micGainSlider.addEventListener('input', () => {
    const pct = Number(micGainSlider.value);
    state.micGain = pct / 100;
    micGainVal.textContent = `${pct}%`;
    ensureAudioGraph();
    syncAudioGainValues();
    syncStateToServer();
  });

  audioCleanModeChk.addEventListener('change', () => {
    state.audioCleanMode = audioCleanModeChk.checked;
    startAudioPipeline();
  });

  countdownChk.addEventListener('change', () => {
    state.countdownEnabled = countdownChk.checked;
  });

  testMicBtn.addEventListener('click', runSafe3SecMicTest);
  pauseRecordBtn.addEventListener('click', togglePauseRecording);

  // Tutorial Annotation Pen & Chapter Controls
  modeTrackBtn.addEventListener('click', () => setInteractionMode('track'));
  modeDrawBtn.addEventListener('click', () => setInteractionMode('draw'));

  document.querySelectorAll('[data-pen-color]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.penColor = btn.dataset.penColor;
      document.querySelectorAll('[data-pen-color]').forEach((b) => b.classList.toggle('active', b === btn));
      setInteractionMode('draw');
    });
  });

  vanishingPenChk.addEventListener('change', () => {
    state.vanishingPen = vanishingPenChk.checked;
  });

  undoDrawBtn.addEventListener('click', () => {
    strokes.pop();
  });

  clearDrawBtn.addEventListener('click', () => {
    strokes = [];
    activeStroke = null;
  });

  stepBannerChk.addEventListener('change', () => {
    state.stepBannerVisible = stepBannerChk.checked;
    updateStepUi();
    syncStateToServer();
  });

  prevStepBtn.addEventListener('click', () => changeTutorialStep(-1));
  nextStepBtn.addEventListener('click', () => changeTutorialStep(1));
  document.querySelectorAll('[data-scene]').forEach((btn) => {
    btn.addEventListener('click', () => setScene(btn.dataset.scene));
  });

  presenterSelect.addEventListener('change', () => {
    state.presenterDeviceId = presenterSelect.value;
    startStreams();
  });

  productSelect.addEventListener('change', () => {
    state.productDeviceId = productSelect.value;
    tracker.clearTarget();
    startStreams();
  });

  productResSelect.addEventListener('change', () => {
    state.productResMode = productResSelect.value;
    startStreams();
  });

  mirrorPresenterChk.addEventListener('change', () => {
    state.mirrorPresenter = mirrorPresenterChk.checked;
  });

  mirrorProductChk.addEventListener('change', () => {
    state.mirrorProduct = mirrorProductChk.checked;
    tracker.clearTarget();
  });

  rotateProduct180Chk.addEventListener('change', () => {
    state.rotateProduct180 = rotateProduct180Chk.checked;
    tracker.clearTarget();
  });

  refreshCamsBtn.addEventListener('click', () => initCameras());
  if (grantCamPermBtn) {
    grantCamPermBtn.addEventListener('click', () => initCameras());
  }
  if (copyCloudUrlOverlayBtn) {
    copyCloudUrlOverlayBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(window.location.href);
        copyCloudUrlOverlayBtn.textContent = '✅ 已複製！請貼去 Edge / Chrome 打開';
        setTimeout(() => {
          copyCloudUrlOverlayBtn.textContent = '📋 複製網址去 Edge / Chrome 開啟';
        }, 2400);
      } catch {}
    });
  }

  swapCamsBtn.addEventListener('click', () => {
    const tmp = state.presenterDeviceId;
    state.presenterDeviceId = state.productDeviceId;
    state.productDeviceId = tmp;
    presenterSelect.value = state.presenterDeviceId;
    productSelect.value = state.productDeviceId;
    tracker.clearTarget();
    startStreams();
  });

  gestureEnableChk.addEventListener('change', () => {
    state.gestureEnabled = gestureEnableChk.checked;
    if (state.gestureEnabled) aiEngine.ensureHandLandmarker();
    syncStateToServer();
  });

  showHandSkeletonChk.addEventListener('change', () => {
    state.showHandSkeleton = showHandSkeletonChk.checked;
  });

  gestureCamSelect.addEventListener('change', () => {
    state.gestureCamera = gestureCamSelect.value;
    aiEngine.landmarks = null;
    aiEngine.activeGesture = null;
    syncStateToServer();
  });

  bgModeSelect.addEventListener('change', () => {
    state.bgMode = bgModeSelect.value;
    if (state.bgMode !== 'none') aiEngine.ensureSegmenter();
    syncStateToServer();
  });

  zoomSlider.addEventListener('input', () => {
    state.zoomLevel = Number(zoomSlider.value);
    zoomVal.textContent = `${state.zoomLevel.toFixed(1)}x`;
    syncStateToServer();
  });

  smoothSlider.addEventListener('input', () => {
    state.smoothness = Number(smoothSlider.value);
    const label =
      state.smoothness <= 0.09 ? '電影級慢鏡' : state.smoothness <= 0.18 ? '自然順滑' : '快速跟手';
    smoothVal.textContent = label;
    syncStateToServer();
  });

  showHudChk.addEventListener('change', () => {
    state.showHud = showHudChk.checked;
    syncStateToServer();
  });

  spotlightChk.addEventListener('change', () => {
    state.spotlight = spotlightChk.checked;
    syncStateToServer();
  });

  toggleTrackBtn.addEventListener('click', () => {
    if (!tracker.hasTarget) return;
    tracker.active = !tracker.active;
    state.trackingActive = tracker.active;
    syncStateToServer();
  });

  clearTrackBtn.addEventListener('click', () => {
    tracker.clearTarget();
    state.trackingActive = false;
    state.hasTarget = false;
    syncStateToServer();
  });

  pipPosSelect.addEventListener('change', () => {
    state.pipPosition = pipPosSelect.value;
    syncStateToServer();
  });

  pipShapeSelect.addEventListener('change', () => {
    state.pipShape = pipShapeSelect.value;
    syncStateToServer();
  });

  lowerThirdChk.addEventListener('change', () => {
    state.lowerThirdVisible = lowerThirdChk.checked;
    syncStateToServer();
  });

  titleInput.addEventListener('input', () => {
    state.productTitle = titleInput.value;
    syncStateToServer();
  });

  subtitleInput.addEventListener('input', () => {
    state.productSubtitle = subtitleInput.value;
    syncStateToServer();
  });

  teleprompterInput.addEventListener('input', () => {
    state.teleprompterText = teleprompterInput.value;
    updateStepUi();
    syncStateToServer();
  });

  cleanOutputBtn.addEventListener('click', openCleanOutputWindow);
  floatPipBtn.addEventListener('click', toggleFloatingPiP);
  fullscreenStageBtn.addEventListener('click', () => {
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else {
      stageCanvas.requestFullscreen();
    }
  });
  snapshotBtn.addEventListener('click', takeSnapshot);
  repairVideoBtn.addEventListener('click', () => repairVideoInput.click());
  repairVideoInput.addEventListener('change', () => {
    if (repairVideoInput.files?.[0]) {
      repairExistingVideoFile(repairVideoInput.files[0]);
    }
  });
  recordBtn.addEventListener('click', toggleRecording);

  document.getElementById('openRemoteModalBtn').addEventListener('click', () => {
    loadServerInfo();
    remoteModal.showModal();
  });

  document.getElementById('openIphoneGuideBtn').addEventListener('click', () => {
    guideModal.showModal();
  });

  copyRemoteBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(remoteUrlText.textContent);
      copyRemoteBtn.textContent = '已複製網址！';
      setTimeout(() => {
        copyRemoteBtn.textContent = '複製網址';
      }, 1800);
    } catch {
      // Ignore clipboard failure
    }
  });

  navigator.mediaDevices.addEventListener('devicechange', () => {
    refreshCameraList(false);
  });

  // Studio Keyboard Shortcuts
  window.addEventListener('keydown', (e) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName || '')) return;
    if (remoteModal.open || guideModal.open) return;

    const sceneMap = {
      1: 'product-hero',
      2: 'presenter-loupe',
      3: 'side-by-side',
      4: 'product-solo',
      5: 'presenter-solo',
    };
    if (sceneMap[e.key]) {
      e.preventDefault();
      setScene(sceneMap[e.key]);
    } else if (e.key === ' ' || e.key.toLowerCase() === 't') {
      e.preventDefault();
      if (tracker.hasTarget) {
        tracker.active = !tracker.active;
        syncStateToServer();
      }
    } else if (e.key.toLowerCase() === 'c') {
      tracker.clearTarget();
      syncStateToServer();
    } else if (e.key.toLowerCase() === 'g') {
      state.gestureEnabled = !state.gestureEnabled;
      gestureEnableChk.checked = state.gestureEnabled;
      syncStateToServer();
    } else if (e.key.toLowerCase() === 'k') {
      state.showHandSkeleton = !state.showHandSkeleton;
      showHandSkeletonChk.checked = state.showHandSkeleton;
    } else if (e.key.toLowerCase() === 'b') {
      cycleBgMode();
    } else if (e.key.toLowerCase() === 'm') {
      toggleMicMute();
    } else if (e.key.toLowerCase() === 'p') {
      togglePauseRecording();
    } else if (e.key.toLowerCase() === 'd') {
      setInteractionMode(state.interactionMode === 'draw' ? 'track' : 'draw');
    } else if (e.key.toLowerCase() === 'x') {
      strokes = [];
      activeStroke = null;
    } else if (e.key.toLowerCase() === 's') {
      state.stepBannerVisible = !state.stepBannerVisible;
      updateStepUi();
      syncStateToServer();
    } else if (e.key === '[') {
      changeTutorialStep(-1);
    } else if (e.key === ']') {
      changeTutorialStep(1);
    } else if (e.key.toLowerCase() === 'h') {
      state.showHud = !state.showHud;
      showHudChk.checked = state.showHud;
      syncStateToServer();
    } else if (e.key.toLowerCase() === 'l') {
      state.lowerThirdVisible = !state.lowerThirdVisible;
      lowerThirdChk.checked = state.lowerThirdVisible;
      syncStateToServer();
    }
  });

  attachPointerTracking(stageCanvas, 'stage');
  attachPointerTracking(radarCanvas, 'radar');
}

/* =========================================================================
 * Boot
 * ========================================================================= */
setupModernWebFallbacks();
bindEvents();
updateStepUi();
loadServerInfo().then(() => {
  if (hasLocalBackend) {
    connectServerEvents();
    syncStateToServer();
  }
});
initCameras();
requestAnimationFrame(renderLoop);
