// Strzały w pobliżu (punkt 28): smuga pocisku, błysk u wylotu lufy, pył w miejscu trafienia i huk (WebAudio,
// głośność i barwa wg odległości, opóźnienie wg prędkości dźwięku). Dane przychodzą z serwera (komunikat 'shots').
import * as THREE from 'three';

/** czas widoczności smugi, błysku, pyłu [s]; prędkość dźwięku [m/s]; zasięg słyszalności [m] */
const FX = { tracer: .09, flash: .05, puff: .35, sound: 343, hear: 500 };

interface Fx { obj: THREE.Object3D; t: number; life: number; fade?: THREE.Material & { opacity: number } }

export class CombatView {
  readonly group = new THREE.Group();
  private fx: Fx[] = [];
  private ac: AudioContext | null = null;
  private noise: AudioBuffer | null = null;
  private flashGeo = new THREE.SphereGeometry(.12, 6, 4);
  private puffGeo = new THREE.BoxGeometry(.25, .25, .25);
  private flashMat = new THREE.MeshBasicMaterial({ color: 0xffd27a });

  /** Dźwięk działa dopiero po geście gracza (zasada przeglądarek): wołane przy kliknięciu / klawiszu. */
  unlock(): void {
    try { if (!this.ac) this.ac = new AudioContext(); if (this.ac.state === 'suspended') void this.ac.resume(); } catch { this.ac = null; }
  }

  /** Strzały z serwera: [x, y, z, tx, ty, tz, kod broni, trafienie]; ear – pozycja słuchacza. */
  add(shots: number[][], ear: { x: number; y: number; z: number }): void {
    for (const [x, y, z, tx, ty, tz, code, hit] of shots) {
      const tr = new THREE.LineBasicMaterial({ color: 0xfff2b0, transparent: true, opacity: .9 });
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, y, z), new THREE.Vector3(tx, ty, tz)]);
      const line = new THREE.Line(g, tr); this.group.add(line); this.fx.push({ obj: line, t: 0, life: FX.tracer, fade: tr });
      const fl = new THREE.Mesh(this.flashGeo, this.flashMat); const L = Math.hypot(tx - x, ty - y, tz - z) || 1;
      fl.position.set(x + (tx - x) / L * .7, y + (ty - y) / L * .7, z + (tz - z) / L * .7); this.group.add(fl); this.fx.push({ obj: fl, t: 0, life: FX.flash });
      if (hit) { // pył (przeszkoda) albo czerwona mgiełka (człowiek)
        const pm = new THREE.MeshBasicMaterial({ color: hit === 1 ? 0x9a1010 : 0xb8b0a0, transparent: true, opacity: .8 });
        const pf = new THREE.Mesh(this.puffGeo, pm); pf.position.set(tx, ty, tz); this.group.add(pf); this.fx.push({ obj: pf, t: 0, life: FX.puff, fade: pm });
      }
      this.bang(Math.hypot(x - ear.x, y - ear.y, z - ear.z), code);
    }
  }

  update(dt: number): void {
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i]; f.t += dt;
      if (f.t >= f.life) { this.group.remove(f.obj); if (f.obj instanceof THREE.Line) f.obj.geometry.dispose(); f.fade?.dispose(); this.fx.splice(i, 1); continue; }
      if (f.fade) f.fade.opacity = (1 - f.t / f.life) * .9;
      if (f.life === FX.puff) f.obj.scale.setScalar(1 + f.t * 4);
    }
  }

  /** Huk: krótki szum z szybkim zanikiem; dalej ciszej, głuchiej i później. Karabin snajperski najgłośniejszy. */
  private bang(d: number, code: number): void {
    const ac = this.ac; if (!ac || ac.state !== 'running' || d > FX.hear) return;
    if (!this.noise) { const n = ac.sampleRate * .5, b = ac.createBuffer(1, n, ac.sampleRate), c = b.getChannelData(0); let s = 1; for (let i = 0; i < n; i++) { s = (s * 16807) % 2147483647; c[i] = (s / 2147483647) * 2 - 1; } this.noise = b; }
    const src = ac.createBufferSource(); src.buffer = this.noise;
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = Math.max(500, 7000 / (1 + d / 40));
    const g = ac.createGain(), t0 = ac.currentTime + d / FX.sound, vol = (code === 3 ? 1 : code === 2 ? .8 : .65) / (1 + d / 20), len = code === 3 ? .45 : .22;
    g.gain.setValueAtTime(vol, t0); g.gain.exponentialRampToValueAtTime(.001, t0 + len);
    src.connect(lp); lp.connect(g); g.connect(ac.destination); src.start(t0); src.stop(t0 + len + .05);
  }

  clear(): void { for (const f of this.fx) this.group.remove(f.obj); this.fx = []; }
}
