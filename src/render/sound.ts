/**
 * 自然環境音（録音素材は使わず、Web Audio でその場で合成する）。
 * 風（低いノイズ）・雨（高いノイズ）・夜の虫の声・昼の小鳥のさえずり。
 * ブラウザの決まりで、画面に一度触れてから鳴り始める。
 */
type Env = { isDay: boolean; weather: string; light: number; month: number };

export class Ambience {
  private ctx: AudioContext | null = null;
  private master!: GainNode; private wind!: GainNode; private rain!: GainNode; private windF!: BiquadFilterNode;
  private env: Env | null = null; private timer = 0; private on = false; private climate: string;

  constructor(climate: string) { this.climate = climate; }

  /** 画面に触れた時に呼ぶ（音声の開始はユーザー操作が必要） */
  unlock() {
    if (this.ctx || !this.on) return;
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const c = new AC(); this.ctx = c;
    this.master = c.createGain(); this.master.gain.value = 0.5; this.master.connect(c.destination);
    const noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate); const d = noise.getChannelData(0);
    let last = 0; for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
    const mk = (type: BiquadFilterType, freq: number) => { const s = c.createBufferSource(); s.buffer = noise; s.loop = true; const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; const g = c.createGain(); g.gain.value = 0; s.connect(f).connect(g).connect(this.master); s.start(); return { f, g }; };
    const w = mk('lowpass', 400); this.wind = w.g; this.windF = w.f;
    const white = c.createBuffer(1, c.sampleRate, c.sampleRate); const wd = white.getChannelData(0); for (let i = 0; i < wd.length; i++) wd[i] = Math.random() * 2 - 1;
    const rs = c.createBufferSource(); rs.buffer = white; rs.loop = true; const rf = c.createBiquadFilter(); rf.type = 'highpass'; rf.frequency.value = 2500; this.rain = c.createGain(); this.rain.gain.value = 0; rs.connect(rf).connect(this.rain).connect(this.master); rs.start();
    this.timer = window.setInterval(() => this.tick(), 700);
    this.apply();
  }
  setEnabled(v: boolean) { this.on = v; if (this.ctx) { if (v) void this.ctx.resume(); else void this.ctx.suspend(); } }
  setEnv(e: Env) { const ch = !this.env || this.env.weather !== e.weather || this.env.isDay !== e.isDay; this.env = e; if (ch) this.apply(); }

  private apply() {
    const c = this.ctx, e = this.env; if (!c || !e) return;
    const t = c.currentTime;
    const windy = e.weather === 'storm' ? 0.5 : e.weather === 'dust' ? 0.4 : e.weather === 'heavy' ? 0.25 : 0.08;
    const rainy = e.weather === 'storm' || e.weather === 'heavy' ? 0.22 : e.weather === 'rain' ? 0.12 : 0;
    this.wind.gain.setTargetAtTime(windy, t, 1.5); this.windF.frequency.setTargetAtTime(250 + windy * 900, t, 1.5);
    this.rain.gain.setTargetAtTime(rainy, t, 1.5);
  }
  private tick() {
    const c = this.ctx, e = this.env; if (!c || !e || !this.on) return;
    const cold = this.climate === 'temperate' && (e.month <= 3 || e.month >= 11);
    const wet = e.weather === 'rain' || e.weather === 'heavy' || e.weather === 'storm' || e.weather === 'snow';
    if (!e.isDay && !cold && !wet && Math.random() < 0.8) this.cricket();
    if (e.isDay && e.light > 0.3 && !wet && Math.random() < 0.18) this.bird();
  }
  private cricket() {
    const c = this.ctx!; const t = c.currentTime; const f = 3800 + Math.random() * 1200;
    const o = c.createOscillator(); o.frequency.value = f; const g = c.createGain(); g.gain.value = 0; o.connect(g).connect(this.master);
    for (let i = 0; i < 3; i++) { const s = t + i * 0.06; g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(0.025, s + 0.01); g.gain.linearRampToValueAtTime(0, s + 0.04); }
    o.start(t); o.stop(t + 0.25);
  }
  private bird() {
    const c = this.ctx!; const t = c.currentTime; const base = 2200 + Math.random() * 1800; const n = 2 + Math.floor(Math.random() * 4);
    const o = c.createOscillator(); o.type = 'sine'; const g = c.createGain(); g.gain.value = 0; o.connect(g).connect(this.master);
    for (let i = 0; i < n; i++) { const s = t + i * 0.14; o.frequency.setValueAtTime(base, s); o.frequency.exponentialRampToValueAtTime(base * (1.3 + Math.random() * 0.4), s + 0.08); g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(0.03, s + 0.02); g.gain.linearRampToValueAtTime(0, s + 0.1); }
    o.start(t); o.stop(t + n * 0.14 + 0.1);
  }
  dispose() { window.clearInterval(this.timer); void this.ctx?.close(); this.ctx = null; }
}
