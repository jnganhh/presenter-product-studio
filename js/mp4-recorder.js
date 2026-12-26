/**
 * Pure In-Browser QuickTime-Compatible H.264 (avc1) + AAC (mp4a) MP4 Recorder
 * Powered by WebCodecs + mp4-muxer (100% client-side, works on any computer / static cloud URL without FFmpeg!)
 */

import { Muxer, ArrayBufferTarget } from '../vendor/mp4-muxer.mjs';

const H264_CODECS = ['avc1.640028', 'avc1.4d0028', 'avc1.420028', 'avc1.42E01E'];

export class WebCodecsMp4Recorder {
  static async checkSupport(width, height, sampleRate = 48000, wantAudio = true) {
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
      return { supported: false };
    }

    let videoCodec = null;
    for (const codec of H264_CODECS) {
      try {
        const res = await VideoEncoder.isConfigSupported({
          codec,
          width,
          height,
          bitrate: 8_000_000,
          framerate: 30,
        });
        if (res.supported) {
          videoCodec = codec;
          break;
        }
      } catch {
        // try next profile
      }
    }
    if (!videoCodec) return { supported: false };

    let audioSupported = false;
    if (wantAudio && typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined') {
      try {
        const aRes = await AudioEncoder.isConfigSupported({
          codec: 'mp4a.40.2',
          sampleRate,
          numberOfChannels: 1,
          bitrate: 128_000,
        });
        audioSupported = Boolean(aRes.supported);
      } catch {
        audioSupported = false;
      }
    }

    // If user wants audio, require AAC support so we don't silently drop audio when local FFmpeg fallback exists
    if (wantAudio && !audioSupported) {
      return { supported: false, videoOnlySupported: true, videoCodec };
    }

    return { supported: true, videoCodec, audioSupported };
  }

  constructor({ canvas, audioCtx = null, audioSourceNode = null, fps = 30, videoBitrate = 8_000_000 }) {
    this.canvas = canvas;
    this.audioCtx = audioCtx;
    this.audioSourceNode = audioSourceNode;
    this.fps = fps;
    this.videoBitrate = videoBitrate;

    this.state = 'inactive'; // 'inactive' | 'recording' | 'paused'
    this.muxer = null;
    this.videoEncoder = null;
    this.audioEncoder = null;
    this.scriptTapNode = null;
    this.silentSinkNode = null;
    this.timerId = null;

    this.startPerfMs = 0;
    this.pausedAccumMs = 0;
    this.pauseStartMs = 0;
    this.frameCount = 0;
    this.lastVideoTsUs = -1;
    this.audioSamplesEncoded = 0;
  }

  async start(videoCodec, withAudio = true) {
    const width = this.canvas.width;
    const height = this.canvas.height;
    const sampleRate = this.audioCtx?.sampleRate || 48000;
    const useAudio = Boolean(withAudio && this.audioCtx && this.audioSourceNode);

    this.muxer = new Muxer({
      target: new ArrayBufferTarget(),
      video: {
        codec: 'avc',
        width,
        height,
      },
      ...(useAudio
        ? {
            audio: {
              codec: 'aac',
              sampleRate,
              numberOfChannels: 1,
            },
          }
        : {}),
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });

    this.videoEncoder = new VideoEncoder({
      output: (chunk, meta) => this.muxer.addVideoChunk(chunk, meta),
      error: (err) => console.error('WebCodecs VideoEncoder error:', err),
    });

    this.videoEncoder.configure({
      codec: videoCodec,
      width,
      height,
      bitrate: this.videoBitrate,
      framerate: this.fps,
      avc: { format: 'avc' },
    });

    if (useAudio) {
      this.audioEncoder = new AudioEncoder({
        output: (chunk, meta) => this.muxer.addAudioChunk(chunk, meta),
        error: (err) => console.error('WebCodecs AudioEncoder error:', err),
      });
      this.audioEncoder.configure({
        codec: 'mp4a.40.2',
        sampleRate,
        numberOfChannels: 1,
        bitrate: 128_000,
      });

      // Tap clean mixed PCM audio directly from micGainNode without outputting any sound to speakers
      const proc = this.audioCtx.createScriptProcessor(4096, 1, 1);
      const silentGain = this.audioCtx.createGain();
      silentGain.gain.value = 0;

      proc.onaudioprocess = (ev) => {
        if (this.state !== 'recording' || !this.audioEncoder || this.audioEncoder.state !== 'configured') return;
        const input = ev.inputBuffer.getChannelData(0);
        const copy = new Float32Array(input.length);
        copy.set(input);

        const tsUs = Math.round((this.audioSamplesEncoded / sampleRate) * 1_000_000);
        this.audioSamplesEncoded += copy.length;

        try {
          const audioData = new AudioData({
            format: 'f32-planar',
            sampleRate,
            numberOfFrames: copy.length,
            numberOfChannels: 1,
            timestamp: tsUs,
            data: copy,
          });
          this.audioEncoder.encode(audioData);
          audioData.close();
        } catch (err) {
          console.warn('AudioData encode warning:', err);
        }
      };

      this.audioSourceNode.connect(proc);
      proc.connect(silentGain);
      silentGain.connect(this.audioCtx.destination);
      this.scriptTapNode = proc;
      this.silentSinkNode = silentGain;
    }

    this.state = 'recording';
    this.startPerfMs = performance.now();
    this.pausedAccumMs = 0;
    this.frameCount = 0;
    this.lastVideoTsUs = -1;
    this.audioSamplesEncoded = 0;

    const intervalMs = Math.round(1000 / this.fps);
    this.timerId = setInterval(() => this._captureVideoFrame(), intervalMs);
    this._captureVideoFrame();
  }

  _captureVideoFrame() {
    if (this.state !== 'recording' || !this.videoEncoder || this.videoEncoder.state !== 'configured') return;
    // Drop frame gracefully if hardware encoder queue is temporarily busy
    if (this.videoEncoder.encodeQueueSize > 8) return;

    const activeMs = performance.now() - this.startPerfMs - this.pausedAccumMs;
    let tsUs = Math.max(0, Math.round(activeMs * 1000));
    if (tsUs <= this.lastVideoTsUs) {
      tsUs = this.lastVideoTsUs + 1000;
    }
    this.lastVideoTsUs = tsUs;

    try {
      const frame = new VideoFrame(this.canvas, { timestamp: tsUs });
      const keyFrame = this.frameCount % (this.fps * 2) === 0;
      this.videoEncoder.encode(frame, { keyFrame });
      frame.close();
      this.frameCount++;
    } catch (err) {
      console.warn('VideoFrame encode warning:', err);
    }
  }

  pause() {
    if (this.state !== 'recording') return;
    this.state = 'paused';
    this.pauseStartMs = performance.now();
  }

  resume() {
    if (this.state !== 'paused') return;
    const pausedDur = performance.now() - this.pauseStartMs;
    this.pausedAccumMs += pausedDur;
    this.state = 'recording';
  }

  async stop() {
    if (this.state === 'inactive') return null;
    this.state = 'inactive';

    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }

    if (this.scriptTapNode) {
      try {
        this.audioSourceNode?.disconnect(this.scriptTapNode);
        this.scriptTapNode.disconnect();
        this.silentSinkNode?.disconnect();
      } catch {}
      this.scriptTapNode = null;
      this.silentSinkNode = null;
    }

    try {
      if (this.videoEncoder && this.videoEncoder.state === 'configured') {
        await this.videoEncoder.flush();
        this.videoEncoder.close();
      }
      if (this.audioEncoder && this.audioEncoder.state === 'configured') {
        await this.audioEncoder.flush();
        this.audioEncoder.close();
      }
      this.muxer.finalize();
      return new Blob([this.muxer.target.buffer], { type: 'video/mp4' });
    } catch (err) {
      console.error('Failed to finalize WebCodecs MP4:', err);
      throw err;
    }
  }
}
