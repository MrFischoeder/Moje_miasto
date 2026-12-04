// Gry w telefonie (aplikacja „Gry”): wąż, „Gołębie nad Rynkiem” (strzelanka) i kółko i krzyżyk z komputerem.
// Tylko u klienta: rozrywka w telefonie postaci, bez wpływu na stan gry na serwerze (nie zmienia pieniędzy ani świata).
// Każda gra rysuje się w podanym kontenerze; kończy się sama, gdy kontener zniknie ze strony (wyjście z aplikacji).

/** czasy i liczby gier (nazwane stałe, łatwe do strojenia) */
export const MINI = {
  snake: { cols: 15, stepMs: 150, minStepMs: 70, speedUp: 3 },
  pigeons: { cols: 6, rows: 4, lives: 3, shotSpeed: 0.9, dropChance: 0.012, baseSpeed: 0.06 },
  ttt: { easyRandom: 0.4 },
};

const best = (k: string, v?: number): number => {
  try { if (v != null) localStorage.setItem('mm.gry.' + k, String(v)); return Number(localStorage.getItem('mm.gry.' + k) ?? 0) || 0; } catch { return v ?? 0; }
};

/** Płótno dopasowane do kontenera (ostre na ekranach o dużej gęstości) i pętla rysowania do czasu usunięcia z dokumentu. */
function stage(host: HTMLElement, frame: (ctx: CanvasRenderingContext2D, w: number, h: number, dt: number) => void, keys: (code: string, down: boolean) => boolean) {
  const cv = document.createElement('canvas'); cv.className = 'mini'; host.append(cv);
  const ctx = cv.getContext('2d')!;
  let w = 0, hh = 0, last = performance.now();
  const fit = () => { const r = cv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); w = r.width; hh = r.height; cv.width = Math.round(w * d); cv.height = Math.round(hh * d); ctx.setTransform(d, 0, 0, d, 0, 0); };
  // klawisze tylko dla gry (strzałki, spacja nie ruszają postaci w świecie)
  const kd = (e: KeyboardEvent) => { if (keys(e.code, true)) { e.preventDefault(); e.stopImmediatePropagation(); } };
  const ku = (e: KeyboardEvent) => { if (keys(e.code, false)) { e.preventDefault(); e.stopImmediatePropagation(); } };
  addEventListener('keydown', kd, true); addEventListener('keyup', ku, true);
  const loop = (t: number) => {
    if (!cv.isConnected) { removeEventListener('keydown', kd, true); removeEventListener('keyup', ku, true); return; }
    const r = cv.getBoundingClientRect(); if (Math.abs(r.width - w) > .5 || Math.abs(r.height - hh) > .5) fit();
    const dt = Math.min(50, t - last); last = t;
    if (w > 0 && hh > 0) frame(ctx, w, hh, dt);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(() => { fit(); requestAnimationFrame(loop); });
  return cv;
}

/** rząd przycisków sterowania pod płótnem; przycisk trzymany = true do puszczenia */
function pad(host: HTMLElement, btns: [string, (down: boolean) => void, string?][]) {
  const row = document.createElement('div'); row.className = 'minipad';
  for (const [label, fn, cls] of btns) {
    const b = document.createElement('button'); b.textContent = label; if (cls) b.className = cls;
    b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); fn(true); });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, () => fn(false));
    row.append(b);
  }
  host.append(row);
}

const text = (ctx: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, col = '#fff', align: CanvasTextAlign = 'center') => {
  ctx.fillStyle = col; ctx.font = `600 ${size}px -apple-system, 'Segoe UI', Roboto, sans-serif`; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillText(s, x, y);
};

// ---------- Wąż ----------
export function snakeGame(host: HTMLElement): void {
  const C = MINI.snake; type P = [number, number];
  let rows = 20, body: P[] = [], dir: P = [1, 0], next: P = [1, 0], food: P = [0, 0], acc = 0, step = C.stepMs, score = 0, state: 'start' | 'run' | 'over' = 'start';
  const reset = () => { const r = Math.floor(rows / 2); body = [[5, r], [4, r], [3, r]]; dir = [1, 0]; next = [1, 0]; score = 0; step = C.stepMs; place(); };
  const place = () => { do { food = [Math.floor(Math.random() * C.cols), Math.floor(Math.random() * rows)]; } while (body.some(b => b[0] === food[0] && b[1] === food[1])); };
  const turn = (d: P) => { if (state !== 'run') { if (state === 'over' || state === 'start') { reset(); state = 'run'; } } if (d[0] !== -dir[0] || d[1] !== -dir[1]) next = d; };
  const DIRS: Record<string, P> = { ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1], ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0] };
  const cv = stage(host, (ctx, w, h, dt) => {
    const cell = w / C.cols; const nr = Math.max(8, Math.floor(h / cell)); if (nr !== rows) { rows = nr; if (state !== 'run') reset(); }
    if (state === 'run') { acc += dt; while (acc >= step) { acc -= step; tick(); } }
    ctx.fillStyle = '#0f1a12'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#14241a'; for (let x = 0; x < C.cols; x++) for (let y = 0; y < rows; y++) if ((x + y) % 2) ctx.fillRect(x * cell, y * cell, cell, cell);
    ctx.fillStyle = '#ff453a'; ctx.beginPath(); ctx.arc((food[0] + .5) * cell, (food[1] + .5) * cell, cell * .38, 0, Math.PI * 2); ctx.fill();
    body.forEach((b, i) => { ctx.fillStyle = i ? '#30d158' : '#7dffb0'; const p = cell * .08; ctx.fillRect(b[0] * cell + p, b[1] * cell + p, cell - 2 * p, cell - 2 * p); });
    text(ctx, `${score}`, 10, 16, 16, '#fff', 'left'); text(ctx, `rekord ${best('waz')}`, w - 10, 16, 13, '#8e8e93', 'right');
    if (state !== 'run') { ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(0, 0, w, h); text(ctx, state === 'over' ? 'Koniec gry' : 'Wąż', w / 2, h / 2 - 30, 26);
      text(ctx, state === 'over' ? `wynik: ${score}` : 'zjadaj jabłka, nie gryź ogona', w / 2, h / 2 + 4, 14, '#c7c7cc'); text(ctx, 'stuknij albo przesuń palcem', w / 2, h / 2 + 30, 14, '#7dffb0'); }
  }, (code, down) => { const d = DIRS[code]; if (!d) return code === 'Space' && down && state !== 'run' ? (reset(), state = 'run', true) : false; if (down) turn(d); return true; });
  const tick = () => {
    dir = next; const hd: P = [body[0][0] + dir[0], body[0][1] + dir[1]];
    if (hd[0] < 0 || hd[1] < 0 || hd[0] >= C.cols || hd[1] >= rows || body.some(b => b[0] === hd[0] && b[1] === hd[1])) { state = 'over'; if (score > best('waz')) best('waz', score); return; }
    body.unshift(hd);
    if (hd[0] === food[0] && hd[1] === food[1]) { score++; step = Math.max(C.minStepMs, step - C.speedUp); place(); } else body.pop();
  };
  // przesunięcie palcem po planszy
  let sx = 0, sy = 0;
  cv.addEventListener('pointerdown', e => { sx = e.clientX; sy = e.clientY; if (state !== 'run') { reset(); state = 'run'; } });
  cv.addEventListener('pointermove', e => { const dx = e.clientX - sx, dy = e.clientY - sy; if (Math.hypot(dx, dy) < 22 || state !== 'run') return; turn(Math.abs(dx) > Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)]); sx = e.clientX; sy = e.clientY; });
  pad(host, [['◀', d => d && turn([-1, 0])], ['▲', d => d && turn([0, -1])], ['▼', d => d && turn([0, 1])], ['▶', d => d && turn([1, 0])]]);
}

// ---------- Gołębie nad Rynkiem (strzelanka) ----------
export function pigeonsGame(host: HTMLElement): void {
  const C = MINI.pigeons;
  interface Bird { x: number; y: number; alive: boolean }
  let birds: Bird[] = [], ox = 0, oy = 0, vx = 1, wave = 1, px = .5, lives = C.lives, score = 0, flap = 0, hit = 0;
  let shots: { x: number; y: number }[] = [], drops: { x: number; y: number }[] = [], left = false, right = false, fire = false, cool = 0;
  let state: 'start' | 'run' | 'over' = 'start', drag: number | null = null;
  const newWave = () => { birds = []; for (let r = 0; r < C.rows; r++) for (let c = 0; c < C.cols; c++) birds.push({ x: c, y: r, alive: true }); ox = 0; oy = 0; vx = 1; shots = []; drops = []; };
  const start = () => { wave = 1; lives = C.lives; score = 0; px = .5; newWave(); state = 'run'; };
  const cv = stage(host, (ctx, w, h, dt) => {
    const s = dt / 1000, gw = w / (C.cols + 3), bw = gw * .8; // szerokość pola gołębia
    flap += s * 6;
    if (state === 'run') {
      // ruch armatki (palec / przyciski / klawisze) i strzały
      if (drag != null) px += (drag - px) * Math.min(1, s * 14); else px += ((right ? 1 : 0) - (left ? 1 : 0)) * s * .8;
      px = Math.max(.06, Math.min(.94, px));
      cool -= s; if ((fire || drag != null) && cool <= 0 && shots.length < 2) { shots.push({ x: px * w, y: h - 46 }); cool = .32; }
      shots.forEach(q => q.y -= C.shotSpeed * h * s); shots = shots.filter(q => q.y > -10);
      // stado: w bok, przy krawędzi w dół i zawrót; szybciej z każdą falą i gdy zostaje mniej ptaków
      const alive = birds.filter(b => b.alive), sp = (C.baseSpeed + wave * .015) * (1 + (C.cols * C.rows - alive.length) * .04);
      ox += vx * sp * w * s;
      const minX = Math.min(...alive.map(b => b.x)), maxX = Math.max(...alive.map(b => b.x));
      const lx = gw * 1.5 + minX * gw + ox, rx = gw * 1.5 + maxX * gw + ox;
      if ((vx > 0 && rx + bw / 2 > w - 4) || (vx < 0 && lx - bw / 2 < 4)) { vx = -vx; oy += gw * .45; }
      const pos = (b: Bird) => [gw * 1.5 + b.x * gw + ox, 50 + b.y * gw * .8 + oy];
      for (const b of alive) {
        const [bx, by] = pos(b);
        for (const q of shots) if (Math.abs(q.x - bx) < bw / 2 && Math.abs(q.y - by) < bw / 2.6) { b.alive = false; q.y = -99; score += 10 * wave; }
        if (by + bw / 2 > h - 60) { lives = 0; } // stado doleciało do armatki
        if (Math.random() < C.dropChance * s * 60 / Math.max(4, alive.length) * 4 && !alive.some(o => o.alive && o.x === b.x && o.y > b.y)) drops.push({ x: bx, y: by + bw / 3 });
      }
      drops.forEach(d => d.y += h * .35 * s);
      drops = drops.filter(d => { if (d.y > h - 52 && d.y < h - 30 && Math.abs(d.x - px * w) < 22) { lives--; hit = .5; return false; } return d.y < h; });
      hit = Math.max(0, hit - s);
      if (!birds.some(b => b.alive)) { wave++; newWave(); }
      if (lives <= 0) { state = 'over'; if (score > best('golebie')) best('golebie', score); }
    }
    // tło: niebo i dachy Rynku
    const g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#0b1b3a'); g.addColorStop(1, '#3b2f5c'); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#20183a'; for (let i = 0; i < 7; i++) { const x0 = i * w / 7, ww = w / 7; ctx.beginPath(); ctx.moveTo(x0, h); ctx.lineTo(x0, h - 26); ctx.lineTo(x0 + ww / 2, h - 44 - (i % 3) * 6); ctx.lineTo(x0 + ww, h - 26); ctx.lineTo(x0 + ww, h); ctx.fill(); }
    // gołębie (własny rysunek: szary tułów, głowa, skrzydło w dwóch fazach)
    for (const b of birds) if (b.alive) {
      const x = gw * 1.5 + b.x * gw + ox, y = 50 + b.y * gw * .8 + oy, up = Math.sin(flap + b.x) > 0;
      ctx.fillStyle = '#9aa3ad'; ctx.beginPath(); ctx.ellipse(x, y, bw * .36, bw * .22, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#6f7a86'; ctx.beginPath(); ctx.arc(x + bw * .32, y - bw * .1, bw * .13, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffb347'; ctx.fillRect(x + bw * .43, y - bw * .1, bw * .1, bw * .05);
      ctx.fillStyle = '#7d8793'; ctx.beginPath(); ctx.moveTo(x - bw * .15, y - bw * .05); ctx.lineTo(x + bw * .12, y - bw * .05); ctx.lineTo(x - bw * .05, y + (up ? -bw * .38 : bw * .3)); ctx.fill();
    }
    ctx.fillStyle = '#f2f2f7'; for (const d of drops) { ctx.beginPath(); ctx.arc(d.x, d.y, 4, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillStyle = '#ffd60a'; for (const q of shots) ctx.fillRect(q.x - 2, q.y - 8, 4, 12);
    // armatka na konfetti (gracz)
    const cx = px * w, cy = h - 40; ctx.fillStyle = hit > 0 && Math.floor(hit * 20) % 2 ? '#ff453a' : '#30d158';
    ctx.fillRect(cx - 20, cy, 40, 14); ctx.fillRect(cx - 5, cy - 14, 10, 16); ctx.fillStyle = '#1c1c1e'; ctx.beginPath(); ctx.arc(cx - 12, cy + 16, 5, 0, Math.PI * 2); ctx.arc(cx + 12, cy + 16, 5, 0, Math.PI * 2); ctx.fill();
    text(ctx, `${score}`, 10, 16, 16, '#fff', 'left'); text(ctx, `fala ${wave} · ${'♥'.repeat(Math.max(0, lives))}`, w / 2, 16, 14, '#ff9f0a'); text(ctx, `rekord ${best('golebie')}`, w - 10, 16, 13, '#8e8e93', 'right');
    if (state !== 'run') { ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(0, 0, w, h); text(ctx, state === 'over' ? 'Koniec gry' : 'Gołębie nad Rynkiem', w / 2, h / 2 - 30, 24);
      text(ctx, state === 'over' ? `wynik: ${score}` : 'przepędź stado konfetti, zanim wyląduje', w / 2, h / 2 + 4, 14, '#c7c7cc'); text(ctx, 'stuknij, aby zacząć', w / 2, h / 2 + 30, 14, '#7dffb0'); }
  }, (code, down) => {
    if (code === 'ArrowLeft' || code === 'KeyA') { left = down; return true; }
    if (code === 'ArrowRight' || code === 'KeyD') { right = down; return true; }
    if (code === 'Space' || code === 'ArrowUp') { fire = down; if (down && state !== 'run') start(); return true; }
    return false;
  });
  // palec na planszy: armatka jedzie za palcem i strzela
  const at = (e: PointerEvent) => { const r = cv.getBoundingClientRect(); return (e.clientX - r.left) / r.width; };
  cv.addEventListener('pointerdown', e => { if (state !== 'run') { start(); return; } cv.setPointerCapture(e.pointerId); drag = at(e); });
  cv.addEventListener('pointermove', e => { if (drag != null) drag = at(e); });
  for (const ev of ['pointerup', 'pointercancel']) cv.addEventListener(ev, () => { drag = null; });
  pad(host, [['◀', d => { left = d; }], ['🔥', d => { fire = d; if (d && state !== 'run') start(); }, 'fire'], ['▶', d => { right = d; }]]);
}

// ---------- Kółko i krzyżyk z komputerem ----------
export function tttGame(host: HTMLElement): void {
  const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
  let b: ('X' | 'O' | null)[] = Array(9).fill(null), hard = true, over = false, youStart = true;
  const tally = { ty: 0, komputer: 0, remis: 0 };
  const win = (s: typeof b) => { for (const [a, c, d] of LINES) if (s[a] && s[a] === s[c] && s[a] === s[d]) return s[a]; return s.every(Boolean) ? 'remis' : null; };
  // minimaks: komputer (O) wybiera ruch najlepszy; na „łatwym” czasem losowy
  const mm = (s: typeof b, me: boolean): number => { const w = win(s); if (w === 'O') return 10; if (w === 'X') return -10; if (w === 'remis') return 0;
    let bestV = me ? -99 : 99; for (let i = 0; i < 9; i++) if (!s[i]) { s[i] = me ? 'O' : 'X'; const v = mm(s, !me) * .9; s[i] = null; bestV = me ? Math.max(bestV, v) : Math.min(bestV, v); } return bestV; };
  const cpu = () => {
    const free = b.map((v, i) => v ? -1 : i).filter(i => i >= 0); if (!free.length) return;
    let pick = free[Math.floor(Math.random() * free.length)];
    if (hard || Math.random() > MINI.ttt.easyRandom) { let bv = -99; for (const i of free) { b[i] = 'O'; const v = mm(b, false); b[i] = null; if (v > bv) { bv = v; pick = i; } } }
    b[pick] = 'O';
  };
  const wrap = document.createElement('div'); wrap.className = 'ttt'; host.append(wrap);
  const draw = () => {
    const w = win(b);
    if (w && !over) { over = true; if (w === 'X') tally.ty++; else if (w === 'O') tally.komputer++; else tally.remis++; }
    wrap.innerHTML = `<div class="tttinfo">${over ? (w === 'X' ? 'Wygrałeś!' : w === 'O' ? 'Wygrał komputer' : 'Remis') : 'Twój ruch (✕)'}</div>
      <div class="tttb">${b.map((v, i) => `<button data-i="${i}" class="${v === 'X' ? 'x' : v === 'O' ? 'o' : ''}">${v === 'X' ? '✕' : v === 'O' ? '◯' : ''}</button>`).join('')}</div>
      <div class="tttinfo small">Ty ${tally.ty} · komputer ${tally.komputer} · remisy ${tally.remis}</div>
      <div class="minipad"><button class="lvl">${hard ? 'Poziom: trudny' : 'Poziom: łatwy'}</button><button class="again">Nowa gra</button></div>`;
    wrap.querySelectorAll<HTMLButtonElement>('.tttb button').forEach(btn => btn.onclick = () => {
      const i = Number(btn.dataset.i); if (over || b[i]) return; b[i] = 'X'; if (!win(b)) cpu(); draw();
    });
    (wrap.querySelector('.lvl') as HTMLButtonElement).onclick = () => { hard = !hard; draw(); };
    (wrap.querySelector('.again') as HTMLButtonElement).onclick = () => { b = Array(9).fill(null); over = false; youStart = !youStart; if (!youStart) cpu(); draw(); };
  };
  draw();
}
