// Licznik wydajności: czas części klatki (CPU), odstęp klatek (FPS, najgorsza klatka), dane rysowania.
// Różnica między odstępem klatek a czasem CPU to głównie praca karty graficznej i przeglądarki.
export interface PerfReport {
  fps: number; frameAvg: number; frameMax: number; cpuAvg: number;
  parts: [string, number][];
  /** najgorsza klatka okna: czas CPU poprzedzającej ją klatki i jej najdłuższe części (szarpnięcie: CPU czy karta) */
  worst: { cpu: number; parts: [string, number][] };
}

export class PerfStats {
  private acc = new Map<string, number>();
  private t = 0; private start = 0; private frames = 0; private cpu = 0;
  private intSum = 0; private intMax = 0; private lastFrame = 0; private since = performance.now();
  /** części bieżącej i ostatniej zakończonej klatki, najgorsza klatka okna */
  private cur = new Map<string, number>(); private lastCpu = 0; private last: [string, number][] = [];
  private worst: { cpu: number; parts: [string, number][] } = { cpu: 0, parts: [] };

  /** początek klatki */
  begin(now: number): void {
    if (this.lastFrame) { const d = now - this.lastFrame; this.intSum += d; if (d > this.intMax) { this.intMax = d; this.worst = { cpu: this.lastCpu, parts: this.last }; } }
    this.lastFrame = now; this.t = this.start = performance.now();
  }
  /** koniec odcinka klatki o nazwie name */
  lap(name: string): void { const n = performance.now(), d = n - this.t; this.acc.set(name, (this.acc.get(name) ?? 0) + d); this.cur.set(name, (this.cur.get(name) ?? 0) + d); this.t = n; }
  /** koniec klatki */
  end(): void {
    const c = performance.now() - this.start; this.cpu += c; this.frames++; this.lastCpu = c;
    this.last = [...this.cur].sort((a, b) => b[1] - a[1]).slice(0, 3); this.cur.clear();
  }

  /** Raport z okna od ostatniego wywołania (i wyzerowanie). */
  take(): PerfReport {
    const now = performance.now(), sec = Math.max(.001, (now - this.since) / 1000), n = Math.max(1, this.frames);
    const r: PerfReport = {
      fps: this.frames / sec, frameAvg: this.intSum / n, frameMax: this.intMax, cpuAvg: this.cpu / n,
      parts: [...this.acc.entries()].map(([k, v]) => [k, v / n] as [string, number]).sort((a, b) => b[1] - a[1]),
      worst: this.worst,
    };
    this.worst = { cpu: 0, parts: [] }; this.acc.clear(); this.frames = 0; this.cpu = 0; this.intSum = 0; this.intMax = 0; this.since = now;
    return r;
  }
}
