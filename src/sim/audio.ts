export class SimAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private screechGain: GainNode | null = null;
  private screechFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private initialized = false;

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.42;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Shared white noise buffer
      const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;

      // Engine synthesizer (dual detuned oscillators through resonant low-pass)
      const engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 260;
      engineFilter.Q.value = 2.2;

      const engineGain = ctx.createGain();
      engineGain.gain.value = 0.0;

      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = 55;

      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 110;

      const subGain = ctx.createGain();
      subGain.gain.value = 0.45;

      osc1.connect(engineFilter);
      osc2.connect(subGain);
      subGain.connect(engineFilter);
      engineFilter.connect(engineGain);
      engineGain.connect(master);

      osc1.start();
      osc2.start();

      this.engineOsc1 = osc1;
      this.engineOsc2 = osc2;
      this.engineFilter = engineFilter;
      this.engineGain = engineGain;

      // Tire screech loop
      const screechSrc = ctx.createBufferSource();
      screechSrc.buffer = buf;
      screechSrc.loop = true;
      const screechFilter = ctx.createBiquadFilter();
      screechFilter.type = 'bandpass';
      screechFilter.frequency.value = 1150;
      screechFilter.Q.value = 6.5;
      const screechGain = ctx.createGain();
      screechGain.gain.value = 0;
      screechSrc.connect(screechFilter);
      screechFilter.connect(screechGain);
      screechGain.connect(master);
      screechSrc.start();
      this.screechFilter = screechFilter;
      this.screechGain = screechGain;

      // Wind rush loop
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = buf;
      windSrc.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 380;
      windFilter.Q.value = 0.9;
      const windGain = ctx.createGain();
      windGain.gain.value = 0;
      windSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(master);
      windSrc.start();
      this.windFilter = windFilter;
      this.windGain = windGain;

      this.initialized = true;
    } catch {
      // Ignore audio failures in restricted environments
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.42, this.ctx.currentTime, 0.04);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public update(params: {
    rpmNorm: number;
    throttle: number;
    speedKmh: number;
    tireSlip: number;
    timeScale: number;
    stalled: boolean;
    engineDamage: number;
  }): void {
    if (!this.initialized || !this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    const pitchScale = 0.45 + 0.55 * Math.min(1, Math.max(0.15, params.timeScale));

    if (this.engineOsc1 && this.engineOsc2 && this.engineFilter && this.engineGain) {
      if (params.stalled) {
        this.engineGain.gain.setTargetAtTime(0, t, 0.12);
      } else {
        const sputter = params.engineDamage > 0.65 ? Math.sin(t * 28) * 6 : 0;
        const baseFreq = (42 + params.rpmNorm * 145 + sputter) * pitchScale;
        this.engineOsc1.frequency.setTargetAtTime(baseFreq, t, 0.04);
        this.engineOsc2.frequency.setTargetAtTime(baseFreq * 1.98, t, 0.04);
        this.engineFilter.frequency.setTargetAtTime(
          (180 + params.rpmNorm * 580 + params.throttle * 420) * pitchScale,
          t,
          0.06,
        );
        this.engineGain.gain.setTargetAtTime(
          0.055 + params.throttle * 0.075 + params.rpmNorm * 0.04,
          t,
          0.06,
        );
      }
    }

    if (this.screechGain && this.screechFilter) {
      const slipLevel = Math.min(1, Math.max(0, params.tireSlip));
      this.screechFilter.frequency.setTargetAtTime((980 + slipLevel * 520) * pitchScale, t, 0.05);
      this.screechGain.gain.setTargetAtTime(slipLevel * 0.14, t, 0.05);
    }

    if (this.windGain && this.windFilter) {
      const spd = Math.min(1, params.speedKmh / 220);
      this.windFilter.frequency.setTargetAtTime((240 + spd * 640) * pitchScale, t, 0.08);
      this.windGain.gain.setTargetAtTime(spd * spd * 0.12, t, 0.08);
    }
  }

  public playImpact(intensity: number, metallic = true): void {
    if (!this.initialized || !this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    if (this.ctx.state !== 'running') return;
    const mag = Math.min(1, Math.max(0.08, intensity));
    const t = this.ctx.currentTime;

    // Low crunch noise burst
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(600 + mag * 2200, t);
    filter.frequency.exponentialRampToValueAtTime(140, t + 0.16 + mag * 0.28);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.28 + mag * 0.52, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22 + mag * 0.36);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(t);
    src.stop(t + 0.62);

    // Metallic body clang
    if (metallic && mag > 0.18) {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      const base = 95 + (1 - mag) * 70 + Math.random() * 55;
      osc.frequency.setValueAtTime(base, t);
      osc.frequency.exponentialRampToValueAtTime(36, t + 0.18 + mag * 0.22);
      const og = this.ctx.createGain();
      og.gain.setValueAtTime(mag * 0.34, t);
      og.gain.exponentialRampToValueAtTime(0.001, t + 0.26 + mag * 0.18);
      osc.connect(og);
      og.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.45);
    }

    // Glass shatter sparkle on hard hits
    if (mag > 0.55) {
      for (let i = 0; i < 4; i++) {
        const delay = i * 0.025 + Math.random() * 0.04;
        const gOsc = this.ctx.createOscillator();
        gOsc.type = 'sine';
        gOsc.frequency.setValueAtTime(2400 + Math.random() * 2800, t + delay);
        const gg = this.ctx.createGain();
        gg.gain.setValueAtTime(0.03 * mag, t + delay);
        gg.gain.exponentialRampToValueAtTime(0.0005, t + delay + 0.07);
        gOsc.connect(gg);
        gg.connect(this.masterGain);
        gOsc.start(t + delay);
        gOsc.stop(t + delay + 0.08);
      }
    }
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.initialized = false;
  }
}
