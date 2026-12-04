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

// ---------- Kamienice (odbijanka): piłka wybija okna w fasadzie, paletka na dole ----------
export const BREAK = { cols: 8, rows: 6, lives: 3, speed: 0.55, speedUp: 1.06, paddleW: 0.24 };
export function bricksGame(host: HTMLElement): void {
  const C = BREAK;
  // fasady kolejnych poziomów: 1 = okno (jedno uderzenie), 2 = okno z okiennicą (dwa), 0 = ściana bez okna
  const LEVELS = [
    ['11111111', '11111111', '11111111', '11111111', '00000000', '00000000'],
    ['01111110', '12111121', '11111111', '12111121', '01111110', '00000000'],
    ['22222222', '10101010', '01010101', '11111111', '10011001', '11111111'],
    ['12211221', '21122112', '12211221', '21122112', '11111111', '22222222'],
  ];
  let bricks: number[] = [], level = 0, lives = C.lives, score = 0, px = .5, bx = 0, by = 0, vx = 0, vy = 0, stuck = true, speed = C.speed;
  let state: 'start' | 'run' | 'over' | 'win' = 'start', left = false, right = false, drag: number | null = null;
  const load = () => { const L = LEVELS[level % LEVELS.length]; bricks = L.flatMap(r => [...r].map(Number)); stuck = true; speed = C.speed * Math.pow(1.08, level); };
  const start = () => { level = 0; lives = C.lives; score = 0; load(); state = 'run'; };
  const launch = () => { if (state !== 'run') { start(); return; } if (stuck) { stuck = false; const a = -Math.PI / 2 + (Math.random() - .5) * .8; vx = Math.cos(a); vy = Math.sin(a); } };
  const COLS = ['#ffd60a', '#ff9f0a', '#64d2ff', '#ff6482', '#30d158', '#bf5af2'];
  const cv = stage(host, (ctx, w, h, dt) => {
    const s = dt / 1000, top = 34, bw = (w - 16) / C.cols, bh = Math.min(26, (h * .4) / C.rows), r = Math.max(5, w * .018), pw = w * C.paddleW, py = h - 30;
    if (state === 'run') {
      if (drag != null) px += (drag - px) * Math.min(1, s * 18); else px += ((right ? 1 : 0) - (left ? 1 : 0)) * s * 1.1;
      px = Math.max(C.paddleW / 2, Math.min(1 - C.paddleW / 2, px));
      if (stuck) { bx = px * w; by = py - r - 2; }
      else {
        // kilka małych kroków na klatkę: piłka nie przelatuje przez okna
        const n = 4, v = speed * h * s / n;
        for (let k = 0; k < n; k++) {
          bx += vx * v; by += vy * v;
          if (bx < r) { bx = r; vx = Math.abs(vx); } if (bx > w - r) { bx = w - r; vx = -Math.abs(vx); } if (by < top + r - 8) { by = top + r - 8; vy = Math.abs(vy); }
          if (vy > 0 && by + r > py && by + r < py + 12 && Math.abs(bx - px * w) < pw / 2 + r) { // odbicie od paletki: kąt zależny od miejsca uderzenia
            const u = (bx - px * w) / (pw / 2), a = -Math.PI / 2 + u * 1.05; vx = Math.cos(a); vy = Math.sin(a); by = py - r;
          }
          const c = Math.floor((bx - 8) / bw), rr = Math.floor((by - top - 20) / bh);
          for (const [dc, dr] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const cc = c + dc, rw = rr + dr; if (cc < 0 || rw < 0 || cc >= C.cols || rw >= C.rows) continue; const i = rw * C.cols + cc; if (!bricks[i]) continue;
            const x0 = 8 + cc * bw, y0 = top + 20 + rw * bh, nx = Math.max(x0, Math.min(bx, x0 + bw)), ny = Math.max(y0, Math.min(by, y0 + bh));
            if (Math.hypot(bx - nx, by - ny) > r) continue;
            bricks[i]--; score += 10 * (level + 1); speed *= Math.pow(C.speedUp, .1);
            if (Math.abs(bx - nx) > Math.abs(by - ny)) vx = -vx; else vy = -vy; break;
          }
          if (by > h + r) { lives--; stuck = true; if (lives <= 0) { state = 'over'; if (score > best('kamienice')) best('kamienice', score); } break; }
        }
        if (!bricks.some(Boolean)) { level++; score += 100; load(); }
      }
    }
    // tło: niebo i fasada kamienicy z oknami
    ctx.fillStyle = '#16243d'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#c98a5a'; ctx.fillRect(4, top + 12, w - 8, C.rows * bh + 16);
    ctx.fillStyle = '#8f4a2e'; ctx.beginPath(); ctx.moveTo(0, top + 14); ctx.lineTo(w / 2, top - 4); ctx.lineTo(w, top + 14); ctx.fill();
    bricks.forEach((v, i) => { const cc = i % C.cols, rw = Math.floor(i / C.cols), x0 = 8 + cc * bw, y0 = top + 20 + rw * bh;
      if (!v) { ctx.fillStyle = '#3a2418'; ctx.fillRect(x0 + 4, y0 + 3, bw - 8, bh - 6); return; } // wybite okno
      ctx.fillStyle = COLS[(rw + level) % COLS.length]; ctx.fillRect(x0 + 4, y0 + 3, bw - 8, bh - 6);
      ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fillRect(x0 + bw / 2 - 1, y0 + 3, 2, bh - 6);
      if (v > 1) { ctx.fillStyle = '#2d6a4f'; ctx.fillRect(x0 + 4, y0 + 3, 5, bh - 6); ctx.fillRect(x0 + bw - 9, y0 + 3, 5, bh - 6); } });
    ctx.fillStyle = '#7dffb0'; ctx.fillRect(px * w - pw / 2, py, pw, 10);
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(bx, by, r, 0, Math.PI * 2); ctx.fill();
    text(ctx, `${score}`, 10, 14, 16, '#fff', 'left'); text(ctx, `poziom ${level + 1} · ${'♥'.repeat(Math.max(0, lives))}`, w / 2, 14, 14, '#ff9f0a'); text(ctx, `rekord ${best('kamienice')}`, w - 10, 14, 13, '#8e8e93', 'right');
    if (state === 'run' && stuck) text(ctx, 'stuknij, aby wybić piłkę', w / 2, h * .72, 14, '#c7c7cc');
    if (state !== 'run') { ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(0, 0, w, h); text(ctx, state === 'over' ? 'Koniec gry' : 'Kamienice', w / 2, h / 2 - 30, 26);
      text(ctx, state === 'over' ? `wynik: ${score}` : 'wybij wszystkie okna w fasadzie', w / 2, h / 2 + 4, 14, '#c7c7cc'); text(ctx, 'stuknij, aby zacząć', w / 2, h / 2 + 30, 14, '#7dffb0'); }
  }, (code, down) => {
    if (code === 'ArrowLeft' || code === 'KeyA') { left = down; return true; }
    if (code === 'ArrowRight' || code === 'KeyD') { right = down; return true; }
    if (code === 'Space' || code === 'ArrowUp') { if (down) launch(); return true; }
    return false;
  });
  const at = (e: PointerEvent) => { const r = cv.getBoundingClientRect(); return (e.clientX - r.left) / r.width; };
  cv.addEventListener('pointerdown', e => { if (state !== 'run') { start(); return; } cv.setPointerCapture(e.pointerId); drag = at(e); launch(); });
  cv.addEventListener('pointermove', e => { if (drag != null) drag = at(e); });
  for (const ev of ['pointerup', 'pointercancel']) cv.addEventListener(ev, () => { drag = null; });
  pad(host, [['◀', d => { left = d; }], ['⬆', d => { if (d) launch(); }, 'fire'], ['▶', d => { right = d; }]]);
}

// ---------- Wieżowiec (opadające klocki): segmenty budynku układane w pełne piętra ----------
// Własny zestaw klocków: od 2 do 4 pól (także małe 2- i 3-polowe), rysowane jako fragmenty fasady z oknami.
export const TOWER = { cols: 9, rows: 16, dropMs: 700, minDropMs: 120, faster: 0.9, linesPerLevel: 8 };
export function towerGame(host: HTMLElement): void {
  const C = TOWER; type Pc = { cells: [number, number][]; col: string };
  const SHAPES: [[number, number][], string][] = [
    [[[0, 0], [1, 0]], '#64d2ff'],                       // dwa pola
    [[[0, 0], [1, 0], [2, 0]], '#ffd60a'],               // trzy w rzędzie
    [[[0, 0], [1, 0], [0, 1]], '#ff9f0a'],               // narożnik
    [[[0, 0], [1, 0], [2, 0], [1, 1]], '#bf5af2'],
    [[[0, 0], [1, 0], [0, 1], [1, 1]], '#30d158'],
    [[[0, 0], [1, 0], [2, 0], [3, 0]], '#ff6482'],
    [[[0, 0], [1, 0], [1, 1], [2, 1]], '#5e5ce6'],
    [[[0, 0], [0, 1], [1, 1], [2, 1]], '#c98a5a'],
  ];
  let grid: (string | null)[] = [], cur: Pc, nxt: Pc, cx = 0, cy = 0, acc = 0, drop = C.dropMs, score = 0, lines = 0, level = 1, state: 'start' | 'run' | 'over' = 'start', soft = false;
  const rnd = (): Pc => { const [c, col] = SHAPES[Math.floor(Math.random() * SHAPES.length)]; return { cells: c.map(p => [p[0], p[1]] as [number, number]), col }; };
  const fits = (cells: [number, number][], x: number, y: number) => cells.every(([a, b]) => { const X = x + a, Y = y + b; return X >= 0 && X < C.cols && Y < C.rows && (Y < 0 || !grid[Y * C.cols + X]); });
  const spawn = () => { cur = nxt; nxt = rnd(); cx = Math.floor((C.cols - 2) / 2); cy = -1; if (!fits(cur.cells, cx, cy + 1)) { state = 'over'; if (score > best('wiezowiec')) best('wiezowiec', score); } };
  const start = () => { grid = Array(C.cols * C.rows).fill(null); score = 0; lines = 0; level = 1; drop = C.dropMs; nxt = rnd(); spawn(); state = 'run'; };
  const rotate = () => { // obrót o 90° z przesunięciem przy ścianie
    const r = cur.cells.map(([a, b]) => [-b, a] as [number, number]), mx = Math.min(...r.map(p => p[0])), my = Math.min(...r.map(p => p[1])), n = r.map(([a, b]) => [a - mx, b - my] as [number, number]);
    for (const k of [0, -1, 1, -2, 2]) if (fits(n, cx + k, cy)) { cur.cells = n; cx += k; return; }
  };
  const move = (d: number) => { if (fits(cur.cells, cx + d, cy)) cx += d; };
  const land = () => {
    for (const [a, b] of cur.cells) { if (cy + b < 0) { state = 'over'; if (score > best('wiezowiec')) best('wiezowiec', score); return; } grid[(cy + b) * C.cols + cx + a] = cur.col; }
    let got = 0;
    for (let y = C.rows - 1; y >= 0; y--) if (grid.slice(y * C.cols, (y + 1) * C.cols).every(Boolean)) { grid.splice(y * C.cols, C.cols); grid.unshift(...Array(C.cols).fill(null)); got++; y++; }
    if (got) { lines += got; score += [0, 100, 250, 450, 700][Math.min(4, got)] * level; const lv = 1 + Math.floor(lines / C.linesPerLevel); if (lv > level) { level = lv; drop = Math.max(C.minDropMs, drop * C.faster); } }
    spawn();
  };
  const fall = () => { if (fits(cur.cells, cx, cy + 1)) cy++; else land(); };
  const hard = () => { while (fits(cur.cells, cx, cy + 1)) { cy++; score += 1; } land(); };
  const cv = stage(host, (ctx, w, h, dt) => {
    if (state === 'run') { acc += dt; const d = soft ? Math.min(60, drop) : drop; while (acc >= d && state === 'run') { acc -= d; fall(); } }
    const side = 64, cell = Math.min((w - side - 12) / C.cols, (h - 12) / C.rows), ox = 6, oy = (h - cell * C.rows) / 2;
    ctx.fillStyle = '#0d1424'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#18223a'; ctx.fillRect(ox, oy, cell * C.cols, cell * C.rows);
    const box = (x: number, y: number, col: string, a = 1) => { ctx.globalAlpha = a; ctx.fillStyle = col; ctx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
      ctx.fillStyle = 'rgba(255,255,240,.75)'; ctx.fillRect(x + cell * .3, y + cell * .25, cell * .4, cell * .4); ctx.globalAlpha = 1; }; // okno w segmencie
    grid.forEach((c, i) => { if (c) box(ox + (i % C.cols) * cell, oy + Math.floor(i / C.cols) * cell, c); });
    if (state === 'run') {
      let gy = cy; while (fits(cur.cells, cx, gy + 1)) gy++; // cień: gdzie spadnie
      for (const [a, b] of cur.cells) if (gy + b >= 0) box(ox + (cx + a) * cell, oy + (gy + b) * cell, cur.col, .25);
      for (const [a, b] of cur.cells) if (cy + b >= 0) box(ox + (cx + a) * cell, oy + (cy + b) * cell, cur.col);
    }
    const sx = ox + cell * C.cols + 10;
    text(ctx, 'wynik', sx, oy + 10, 12, '#8e8e93', 'left'); text(ctx, String(score), sx, oy + 28, 16, '#fff', 'left');
    text(ctx, 'piętra', sx, oy + 54, 12, '#8e8e93', 'left'); text(ctx, String(lines), sx, oy + 72, 16, '#fff', 'left');
    text(ctx, 'poziom', sx, oy + 98, 12, '#8e8e93', 'left'); text(ctx, String(level), sx, oy + 116, 16, '#fff', 'left');
    text(ctx, 'rekord', sx, oy + 142, 12, '#8e8e93', 'left'); text(ctx, String(best('wiezowiec')), sx, oy + 160, 14, '#fff', 'left');
    if (state === 'run') { text(ctx, 'następny', sx, oy + 190, 12, '#8e8e93', 'left'); const c2 = cell * .6; for (const [a, b] of nxt.cells) { ctx.fillStyle = nxt.col; ctx.fillRect(sx + a * c2, oy + 204 + b * c2, c2 - 1, c2 - 1); } }
    if (state !== 'run') { ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(0, 0, w, h); text(ctx, state === 'over' ? 'Koniec gry' : 'Wieżowiec', w / 2, h / 2 - 30, 26);
      text(ctx, state === 'over' ? `wynik: ${score}` : 'układaj segmenty w pełne piętra', w / 2, h / 2 + 4, 14, '#c7c7cc'); text(ctx, 'stuknij, aby zacząć', w / 2, h / 2 + 30, 14, '#7dffb0'); }
  }, (code, down) => {
    if (state !== 'run') { if (down && (code === 'Space' || code === 'Enter')) { start(); return true; } return false; }
    if (code === 'ArrowDown' || code === 'KeyS') { soft = down; return true; }
    if (!down) return ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'Space', 'KeyA', 'KeyD', 'KeyW'].includes(code);
    if (code === 'ArrowLeft' || code === 'KeyA') { move(-1); return true; }
    if (code === 'ArrowRight' || code === 'KeyD') { move(1); return true; }
    if (code === 'ArrowUp' || code === 'KeyW') { rotate(); return true; }
    if (code === 'Space') { hard(); return true; }
    return false;
  });
  // palec: stuknięcie obraca, przesunięcie w bok przesuwa, szybki ruch w dół zrzuca
  let sx = 0, sy = 0, moved = false, t0 = 0;
  cv.addEventListener('pointerdown', e => { if (state !== 'run') { start(); return; } cv.setPointerCapture(e.pointerId); sx = e.clientX; sy = e.clientY; moved = false; t0 = performance.now(); });
  cv.addEventListener('pointermove', e => { if (state !== 'run' || !cv.hasPointerCapture(e.pointerId)) return; const r = cv.getBoundingClientRect(), step = r.width / (C.cols + 3);
    while (e.clientX - sx > step) { move(1); sx += step; moved = true; } while (sx - e.clientX > step) { move(-1); sx -= step; moved = true; } });
  cv.addEventListener('pointerup', e => { if (state !== 'run') return; const dy = e.clientY - sy, dt = performance.now() - t0;
    if (dy > 60 && dt < 350) hard(); else if (!moved && Math.abs(dy) < 15) rotate(); });
  pad(host, [['◀', d => { if (d && state === 'run') move(-1); }], ['⟳', d => { if (d && state === 'run') rotate(); }], ['▼', d => { soft = d && state === 'run'; }], ['⤓', d => { if (d && state === 'run') hard(); }, 'fire'], ['▶', d => { if (d && state === 'run') move(1); }]]);
}
