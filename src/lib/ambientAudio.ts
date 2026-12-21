export type AmbientTrack = 'lofi' | 'rain' | 'lofi-rain';

/**
 * Bộ tổng hợp âm thanh nền miễn phí bản quyền (Web Audio API):
 * - Tiếng mưa đêm dịu nhẹ (Brown/Pink noise qua bộ lọc lowpass)
 * - Nhạc Lofi êm dịu (vòng hợp âm điện tử chậm rãi, ấm áp)
 * Hoạt động tức thì, không phụ thuộc link MP3 bên ngoài.
 */
export class AmbientAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private lofiGain: GainNode | null = null;
  private rainSource: AudioBufferSourceNode | null = null;
  private lofiTimer: number | null = null;
  private chordIndex = 0;

  private isPlaying = false;
  private track: AmbientTrack = 'lofi-rain';
  private volume = 0.45;
  private muted = false;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;
      this.masterGain.connect(this.ctx.destination);

      this.rainGain = this.ctx.createGain();
      this.rainGain.gain.value = 0;
      this.rainGain.connect(this.masterGain);

      this.lofiGain = this.ctx.createGain();
      this.lofiGain.gain.value = 0;
      this.lofiGain.connect(this.masterGain);
    }
    return this.ctx;
  }

  private startRainLayer(ctx: AudioContext) {
    if (this.rainSource || !this.rainGain) return;

    // Tạo bộ đệm tiếng mưa tự nhiên 4 giây lặp mượt
    const bufferSize = ctx.sampleRate * 4;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    let lastOut = 0;
    for (let i = 0; i < bufferSize; i += 1) {
      const white = Math.random() * 2 - 1;
      // Bộ lọc brown/pink noise tạo tiếng mưa êm dịu, không chói tai
      data[i] = (lastOut + 0.03 * white) / 1.03;
      lastOut = data[i];
      data[i] *= 2.4;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 1150;
    lowpass.Q.value = 0.7;

    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 140;

    noise.connect(highpass);
    highpass.connect(lowpass);
    lowpass.connect(this.rainGain);
    noise.start();

    this.rainSource = noise;
  }

  private playLofiChord() {
    if (!this.ctx || !this.lofiGain || !this.isPlaying) return;
    if (this.track === 'rain') return;

    // Vòng hợp âm Lo-Fi nhẹ nhàng: Cmaj7 -> Am7 -> Fmaj7 -> G6
    const chords: number[][] = [
      [261.63, 329.63, 392.0, 493.88],
      [220.0, 261.63, 329.63, 392.0],
      [174.61, 220.0, 261.63, 329.63],
      [196.0, 246.94, 293.66, 329.63],
    ];

    const notes = chords[this.chordIndex % chords.length];
    this.chordIndex += 1;

    const now = this.ctx.currentTime;
    const warmFilter = this.ctx.createBiquadFilter();
    warmFilter.type = 'lowpass';
    warmFilter.frequency.value = 820;
    warmFilter.connect(this.lofiGain);

    notes.forEach((freq, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const noteGain = this.ctx.createGain();

      osc.type = idx === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.04);

      noteGain.gain.setValueAtTime(0.0001, now + idx * 0.04);
      noteGain.gain.linearRampToValueAtTime(0.065, now + idx * 0.04 + 0.35);
      noteGain.gain.exponentialRampToValueAtTime(0.0008, now + 3.4);

      osc.connect(noteGain);
      noteGain.connect(warmFilter);

      osc.start(now + idx * 0.04);
      osc.stop(now + 3.5);
    });
  }

  private updateLayerMix() {
    if (!this.ctx || !this.rainGain || !this.lofiGain) return;
    const now = this.ctx.currentTime;

    const rainTarget =
      this.isPlaying && (this.track === 'rain' || this.track === 'lofi-rain') ? 0.5 : 0;
    const lofiTarget =
      this.isPlaying && (this.track === 'lofi' || this.track === 'lofi-rain') ? 0.85 : 0;

    this.rainGain.gain.setTargetAtTime(rainTarget, now, 0.25);
    this.lofiGain.gain.setTargetAtTime(lofiTarget, now, 0.25);
  }

  async start(track: AmbientTrack) {
    this.track = track;
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    this.isPlaying = true;
    this.startRainLayer(ctx);
    this.updateLayerMix();

    if (this.lofiTimer === null) {
      this.playLofiChord();
      this.lofiTimer = window.setInterval(() => {
        this.playLofiChord();
      }, 3600);
    }
  }

  stop() {
    this.isPlaying = false;
    this.updateLayerMix();
    if (this.lofiTimer !== null) {
      window.clearInterval(this.lofiTimer);
      this.lofiTimer = null;
    }
  }

  setTrack(track: AmbientTrack) {
    this.track = track;
    if (this.isPlaying) {
      this.updateLayerMix();
      if (track !== 'rain') {
        this.playLofiChord();
      }
    }
  }

  setVolume(nextVolume: number) {
    this.volume = Math.max(0, Math.min(1, nextVolume));
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : this.volume,
        this.ctx.currentTime,
        0.08
      );
    }
  }

  setMuted(nextMuted: boolean) {
    this.muted = nextMuted;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : this.volume,
        this.ctx.currentTime,
        0.08
      );
    }
  }

  /**
   * Tiếng chuông nhẹ khi hoàn thành 1 phiên Pomodoro 25 phút.
   */
  playCompletionChime() {
    try {
      const ctx = this.ensureContext();
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
      const now = ctx.currentTime;
      [523.25, 659.25, 783.99].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.16);
        gain.gain.setValueAtTime(0.001, now + idx * 0.16);
        gain.gain.linearRampToValueAtTime(0.14, now + idx * 0.16 + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0008, now + idx * 0.16 + 1.1);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.16);
        osc.stop(now + idx * 0.16 + 1.2);
      });
    } catch {
      // ignore autoplay blocks
    }
  }

  dispose() {
    this.stop();
    if (this.rainSource) {
      try {
        this.rainSource.stop();
      } catch {
        // ignore
      }
      this.rainSource = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
