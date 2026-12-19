/**
 * AudioService — small WebAudio sound bank used by all modalities.
 * Pure browser API; no backend dependency.
 */

export class AudioService {
  private static context: AudioContext | null = null;

  private static getContext(): AudioContext {
    if (!this.context) {
      this.context = new (window.AudioContext || (window as any).webkitAudioContext)();
    }
    if (this.context.state === 'suspended') this.context.resume();
    return this.context;
  }

  private static playTone(frequency: number, type: OscillatorType, duration: number, vol: number = 0.1) {
    try {
      const ctx = this.getContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(frequency, ctx.currentTime);
      gain.gain.setValueAtTime(0, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(vol, ctx.currentTime + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + duration);
    } catch (e) {
      console.error('Audio play failed', e);
    }
  }

  public static playKeyTap() {
    this.playTone(800, 'sine', 0.05, 0.05);
    this.playTone(1200, 'square', 0.02, 0.02);
  }

  public static playKnobTurn() {
    this.playTone(400, 'triangle', 0.03, 0.05);
  }

  public static playEngagementClack() {
    this.playTone(200, 'square', 0.05, 0.08);
    this.playTone(100, 'sawtooth', 0.08, 0.08);
  }

  public static playErrorBoop() {
    this.playTone(150, 'sawtooth', 0.3, 0.1);
    setTimeout(() => this.playTone(120, 'sawtooth', 0.4, 0.1), 100);
  }

  public static playCenterDetent() {
    this.playTone(1000, 'sine', 0.05, 0.08);
    this.playTone(2000, 'triangle', 0.02, 0.05);
  }

  public static playTargetApproaching() {
    this.playTone(523.25, 'sine', 0.4, 0.1);
    setTimeout(() => this.playTone(659.25, 'sine', 0.6, 0.1), 200);
  }

  public static playTargetReached() {
    this.playTone(523.25, 'sine', 0.3, 0.1);
    setTimeout(() => this.playTone(659.25, 'sine', 0.3, 0.1), 150);
    setTimeout(() => this.playTone(783.99, 'sine', 0.6, 0.1), 300);
  }

  public static playWakeActivation() {
    this.playTone(440, 'sine', 0.15, 0.08);
    setTimeout(() => this.playTone(880, 'sine', 0.25, 0.1), 120);
  }

  public static playHandsFreeConfirm() {
    this.playTone(523.25, 'sine', 0.2, 0.08);
    setTimeout(() => this.playTone(659.25, 'sine', 0.2, 0.08), 100);
    setTimeout(() => this.playTone(783.99, 'sine', 0.35, 0.1), 200);
  }

  public static playTapeTick() {
    this.playTone(1800, 'sine', 0.018, 0.025);
  }
}
