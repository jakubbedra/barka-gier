import {
  AfterViewInit,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  ViewChild,
  computed,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { pacSfx } from '../../sfx';

type Dir = readonly [number, number];

interface Mover {
  col: number;
  row: number;
  dx: number;
  dy: number;
  p: number;
}

interface Ghost extends Mover {
  color: string;
  idx: number;
  wait: number;
  leaving: boolean;
  vulnerable: boolean;
  eaten: boolean;
}

interface Pop {
  x: number;
  y: number;
  age: number;
  text: string;
}

const LEFT_HALF = [
  '##########',
  '#........#',
  '#o##.###.#',
  '#.........',
  '#.##.#.###',
  '#....#...#',
  '####.###.#',
  '####.#....',
  '####.#.##-',
  '####.#.#  ',
  '####.#.###',
  '####.#....',
  '#........#',
  '#.##.###.#',
  '#o.#.....P',
  '##.#.#.###',
  '#....#...#',
  '#.######.#',
  '#.........',
  '##########',
];

const MAP = LEFT_HALF.map((s) => s + [...s.slice(0, 9)].reverse().join(''));
const ROWS = MAP.length;
const COLS = MAP[0].length;
const T = 26;
const W = COLS * T;
const H = ROWS * T;
const BG = '#0a0a24';

const DIRS: Dir[] = [
  [0, -1],
  [-1, 0],
  [0, 1],
  [1, 0],
];

const GHOST_COLORS = ['#e53935', '#ff8fb1', '#29c4d9', '#ff9a2e'];
const GHOST_START: [number, number][] = [
  [9, 7],
  [8, 9],
  [9, 9],
  [10, 9],
];
const HOUSE: [number, number] = [9, 9];
const EXIT: [number, number] = [9, 7];
const PLAYER_START: [number, number] = [9, 14];
const BEST_KEY = 'pacPapaBest';

@Component({
  selector: 'app-pac-papa',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './pac-papa.html',
  styleUrl: './pac-papa.scss',
})
export class PacPapaGame implements AfterViewInit, OnDestroy {
  @ViewChild('gameCanvas') private canvasRef!: ElementRef<HTMLCanvasElement>;

  protected readonly gameState = signal<'start' | 'playing' | 'over' | 'cleared'>('start');
  protected readonly score = signal(0);
  protected readonly lives = signal(3);
  protected readonly level = signal(1);
  protected readonly best = signal(Number(localStorage.getItem(BEST_KEY)) || 0);
  protected readonly hearts = computed(() => '❤️'.repeat(Math.max(0, this.lives())) + '🖤'.repeat(Math.max(0, 3 - this.lives())));

  private ctx!: CanvasRenderingContext2D;
  private rafId = 0;
  private lastTimestamp = 0;
  private clock = 0;

  private popeImage?: HTMLImageElement;
  private popeLoaded = false;

  private food: string[][] = [];
  private dotsLeft = 0;
  private houseDist: number[][] = [];
  private exitDist: number[][] = [];

  private pac: Mover = { col: 0, row: 0, dx: 0, dy: 0, p: 0 };
  private want: [number, number] = [0, 0];
  private face = 0;
  private ghosts: Ghost[] = [];
  private frightenedMs = 0;
  private ghostChain = 0;
  private pauseMs = 0;
  private flash = 0;
  private pops: Pop[] = [];
  private swipe: { x: number; y: number } | null = null;

  constructor() {
    this.houseDist = this.bfs(HOUSE[0], HOUSE[1]);
    this.exitDist = this.bfs(EXIT[0], EXIT[1]);
    this.loadLevel();
  }

  ngAfterViewInit(): void {
    const canvas = this.canvasRef.nativeElement;
    canvas.width = W;
    canvas.height = H;
    this.ctx = canvas.getContext('2d')!;

    const pope = new Image();
    pope.onload = () => {
      this.popeLoaded = true;
      this.render();
    };
    pope.src = 'pope.png';
    this.popeImage = pope;

    this.render();
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.rafId);
  }

  protected startGame(): void {
    this.score.set(0);
    this.lives.set(3);
    this.level.set(1);
    this.loadLevel();
    this.begin();
  }

  protected nextLevel(): void {
    this.level.update((l) => l + 1);
    this.loadLevel();
    this.begin();
  }

  private begin(): void {
    pacSfx.start();
    this.gameState.set('playing');
    this.lastTimestamp = performance.now();
    cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(this.loop);
  }

  private loadLevel(): void {
    this.food = MAP.map((row) => [...row].map((ch) => (ch === '.' || ch === 'o' ? ch : ' ')));
    this.dotsLeft = this.food.flat().filter((ch) => ch !== ' ').length;
    this.pops = [];
    this.flash = 0;
    this.resetPositions();
  }

  private resetPositions(): void {
    this.pac = { col: PLAYER_START[0], row: PLAYER_START[1], dx: 0, dy: 0, p: 0 };
    this.want = [0, 0];
    this.face = 0;
    this.frightenedMs = 0;
    this.pauseMs = 0;
    const lvl = this.level();
    this.ghosts = GHOST_START.map(([col, row], idx) => ({
      col,
      row,
      dx: 0,
      dy: 0,
      p: 0,
      color: GHOST_COLORS[idx],
      idx,
      wait: idx === 0 ? 0 : Math.max(600, idx * 2200 - lvl * 300),
      leaving: idx === 0 ? false : false,
      vulnerable: false,
      eaten: false,
    }));
  }

  @HostListener('window:keydown', ['$event'])
  protected onKeyDown(event: KeyboardEvent): void {
    const map: Record<string, Dir> = {
      arrowup: DIRS[0],
      w: DIRS[0],
      arrowleft: DIRS[1],
      a: DIRS[1],
      arrowdown: DIRS[2],
      s: DIRS[2],
      arrowright: DIRS[3],
      d: DIRS[3],
    };
    const d = map[event.key.toLowerCase()];
    if (!d) return;
    event.preventDefault();
    this.setDirection(d[0], d[1]);
  }

  protected onPointerDown(event: PointerEvent): void {
    event.preventDefault();
    this.swipe = { x: event.clientX, y: event.clientY };
  }

  protected onPointerMove(event: PointerEvent): void {
    if (!this.swipe) return;
    const dx = event.clientX - this.swipe.x;
    const dy = event.clientY - this.swipe.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 18) return;
    if (Math.abs(dx) > Math.abs(dy)) this.setDirection(dx > 0 ? 1 : -1, 0);
    else this.setDirection(0, dy > 0 ? 1 : -1);
    this.swipe = { x: event.clientX, y: event.clientY };
  }

  protected onPointerUp(): void {
    this.swipe = null;
  }

  private setDirection(dx: number, dy: number): void {
    if (this.gameState() !== 'playing') return;
    this.want = [dx, dy];
    const m = this.pac;
    if ((m.dx !== 0 || m.dy !== 0) && m.dx === -dx && m.dy === -dy) this.reverse(m);
  }

  private reverse(m: Mover): void {
    m.col += m.dx;
    m.row += m.dy;
    m.p = 1 - m.p;
    m.dx = -m.dx;
    m.dy = -m.dy;
    if (m === this.pac) this.face = Math.atan2(m.dy, m.dx);
  }

  private wallAt(col: number, row: number): boolean {
    return row < 0 || row >= ROWS || col < 0 || col >= COLS || MAP[row][col] === '#';
  }

  private pacCan(col: number, row: number): boolean {
    return !this.wallAt(col, row) && MAP[row][col] !== '-';
  }

  private ghostCan(g: Ghost, col: number, row: number): boolean {
    if (this.wallAt(col, row)) return false;
    return MAP[row][col] !== '-' || g.leaving || g.eaten;
  }

  private bfs(tc: number, tr: number): number[][] {
    const d = Array.from({ length: ROWS }, () => Array<number>(COLS).fill(Infinity));
    const q: [number, number][] = [[tc, tr]];
    d[tr][tc] = 0;
    for (let i = 0; i < q.length; i++) {
      const [c, r] = q[i];
      for (const [dx, dy] of DIRS) {
        const nc = c + dx;
        const nr = r + dy;
        if (this.wallAt(nc, nr) || d[nr][nc] !== Infinity) continue;
        d[nr][nc] = d[r][c] + 1;
        q.push([nc, nr]);
      }
    }
    return d;
  }

  private readonly loop = (timestamp: number): void => {
    const dt = Math.min(timestamp - this.lastTimestamp, 48);
    this.lastTimestamp = timestamp;
    this.clock += dt;

    this.update(dt);
    this.render();

    if (this.gameState() === 'playing') {
      this.rafId = requestAnimationFrame(this.loop);
    }
  };

  private step(m: Mover, dist: number, onArrive: (m: Mover) => void): void {
    let left = dist;
    while (left > 0) {
      if (m.dx === 0 && m.dy === 0) {
        onArrive(m);
        if (m.dx === 0 && m.dy === 0) return;
      }
      const room = 1 - m.p;
      if (left < room) {
        m.p += left;
        return;
      }
      left -= room;
      m.col += m.dx;
      m.row += m.dy;
      m.p = 0;
      onArrive(m);
    }
  }

  private update(dt: number): void {
    for (const p of this.pops) p.age += dt;
    this.pops = this.pops.filter((p) => p.age < 900);
    this.flash = Math.max(0, this.flash - dt / 400);

    if (this.pauseMs > 0) {
      this.pauseMs -= dt;
      return;
    }

    const lvl = this.level();
    this.frightenedMs = Math.max(0, this.frightenedMs - dt);
    if (this.frightenedMs === 0) {
      for (const g of this.ghosts) g.vulnerable = false;
    }

    this.step(this.pac, 0.0058 * dt, (m) => this.pacArrive(m));

    for (const g of this.ghosts) {
      if (g.wait > 0) {
        g.wait -= dt;
        if (g.wait <= 0) g.leaving = true;
        continue;
      }
      if (g.idx === 0 && g.row === EXIT[1] && g.col === EXIT[0] && g.dx === 0 && g.dy === 0 && !g.leaving) {
        g.leaving = false;
      }
      const speed = g.eaten ? 0.012 : g.vulnerable ? 0.0032 : Math.min(0.0075, 0.0049 + lvl * 0.0003);
      this.step(g, speed * dt, (m) => this.ghostArrive(m as Ghost));
    }

    this.collide();

    if (this.dotsLeft === 0 && this.gameState() === 'playing') {
      this.finish('cleared');
    }
  }

  private pacArrive(m: Mover): void {
    const ch = this.food[m.row][m.col];
    if (ch === '.') {
      this.food[m.row][m.col] = ' ';
      this.dotsLeft--;
      this.score.update((s) => s + 10);
      pacSfx.chomp();
    } else if (ch === 'o') {
      this.food[m.row][m.col] = ' ';
      this.dotsLeft--;
      this.score.update((s) => s + 50);
      this.powerUp();
    }

    const [wx, wy] = this.want;
    if ((wx !== 0 || wy !== 0) && this.pacCan(m.col + wx, m.row + wy)) {
      m.dx = wx;
      m.dy = wy;
    } else if ((m.dx !== 0 || m.dy !== 0) && !this.pacCan(m.col + m.dx, m.row + m.dy)) {
      m.dx = 0;
      m.dy = 0;
    }
    if (m.dx !== 0 || m.dy !== 0) this.face = Math.atan2(m.dy, m.dx);
  }

  private powerUp(): void {
    pacSfx.power();
    this.frightenedMs = Math.max(3000, 7000 - this.level() * 500);
    this.ghostChain = 0;
    for (const g of this.ghosts) {
      if (g.eaten || g.wait > 0) continue;
      if (!g.vulnerable && (g.dx !== 0 || g.dy !== 0)) this.reverse(g);
      g.vulnerable = true;
    }
  }

  private ghostArrive(g: Ghost): void {
    if (g.eaten && g.col === HOUSE[0] && g.row === HOUSE[1]) {
      g.eaten = false;
      g.vulnerable = false;
      g.leaving = true;
    }
    if (g.leaving && g.row <= EXIT[1]) g.leaving = false;

    const forward = (d: Dir) => !(g.dx === -d[0] && g.dy === -d[1] && (g.dx !== 0 || g.dy !== 0));
    let options = DIRS.filter((d) => this.ghostCan(g, g.col + d[0], g.row + d[1]) && forward(d));
    if (options.length === 0) options = DIRS.filter((d) => this.ghostCan(g, g.col + d[0], g.row + d[1]));
    if (options.length === 0) return;

    let best: Dir;
    if (g.vulnerable && !g.eaten) {
      best = options[Math.floor(Math.random() * options.length)];
    } else {
      const map = g.eaten ? this.houseDist : g.leaving ? this.exitDist : null;
      const target = map ? null : this.ghostTarget(g);
      let bestScore = Infinity;
      best = options[0];
      for (const d of options) {
        const nc = g.col + d[0];
        const nr = g.row + d[1];
        const score = map ? map[nr][nc] : Math.hypot(nc - target![0], nr - target![1]);
        if (score < bestScore) {
          bestScore = score;
          best = d;
        }
      }
    }
    g.dx = best[0];
    g.dy = best[1];
  }

  private ghostTarget(g: Ghost): [number, number] {
    const pc = this.pac.col;
    const pr = this.pac.row;
    switch (g.idx) {
      case 1:
        return [pc + this.pac.dx * 4, pr + this.pac.dy * 4];
      case 2:
        return Math.random() < 0.35 ? [Math.floor(Math.random() * COLS), Math.floor(Math.random() * ROWS)] : [pc, pr];
      case 3:
        return Math.hypot(pc - g.col, pr - g.row) > 8 ? [pc, pr] : [1, ROWS - 2];
      default:
        return [pc, pr];
    }
  }

  private collide(): void {
    const px = this.pac.col + this.pac.dx * this.pac.p;
    const py = this.pac.row + this.pac.dy * this.pac.p;
    for (const g of this.ghosts) {
      if (g.eaten || g.wait > 0) continue;
      const gx = g.col + g.dx * g.p;
      const gy = g.row + g.dy * g.p;
      if (Math.hypot(px - gx, py - gy) > 0.62) continue;

      if (g.vulnerable) {
        g.eaten = true;
        g.vulnerable = false;
        this.ghostChain++;
        const pts = 200 * 2 ** (this.ghostChain - 1);
        this.score.update((s) => s + pts);
        this.pops.push({ x: (gx + 0.5) * T, y: (gy + 0.5) * T, age: 0, text: `+${pts}` });
        pacSfx.eatGhost();
      } else {
        pacSfx.death();
        this.lives.update((l) => l - 1);
        this.flash = 1;
        if (this.lives() <= 0) {
          this.finish('over');
        } else {
          this.resetPositions();
          this.pauseMs = 900;
        }
        return;
      }
    }
  }

  private finish(state: 'over' | 'cleared'): void {
    this.gameState.set(state);
    cancelAnimationFrame(this.rafId);
    if (state === 'cleared') pacSfx.win();
    if (this.score() > this.best()) {
      this.best.set(this.score());
      localStorage.setItem(BEST_KEY, String(this.score()));
    }
    this.render();
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;

    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, W, H);

    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const ch = MAP[r][c];
        if (ch === '#') this.drawWall(c, r);
        else if (ch === '-') {
          ctx.fillStyle = '#ffb3d1';
          ctx.fillRect(c * T, r * T + T / 2 - 2, T, 4);
        }
      }
    }

    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const ch = this.food[r][c];
        if (ch === '.') {
          ctx.fillStyle = '#ffe9b0';
          ctx.beginPath();
          ctx.arc((c + 0.5) * T, (r + 0.5) * T, 2.6, 0, Math.PI * 2);
          ctx.fill();
        } else if (ch === 'o') {
          this.drawPowerCake((c + 0.5) * T, (r + 0.5) * T);
        }
      }
    }

    for (const g of this.ghosts) this.drawGhost(g);
    this.drawPope();

    for (const p of this.pops) {
      const t = p.age / 900;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.fillStyle = '#fff3cf';
      ctx.strokeStyle = '#3a2a10';
      ctx.lineWidth = 3;
      ctx.font = 'bold 18px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeText(p.text, p.x, p.y - t * 30);
      ctx.fillText(p.text, p.x, p.y - t * 30);
      ctx.restore();
    }

    if (this.flash > 0) {
      ctx.save();
      ctx.fillStyle = `rgba(200, 20, 20, ${Math.min(0.35, this.flash * 0.35)})`;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  }

  private drawWall(c: number, r: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = '#1f3fa8';
    ctx.strokeStyle = '#6f93ff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(c * T + 2, r * T + 2, T - 4, T - 4, 6);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private drawPowerCake(x: number, y: number): void {
    const ctx = this.ctx;
    const s = 15 + Math.sin(this.clock / 160) * 1.5;
    ctx.save();
    ctx.translate(x, y);
    ctx.shadowColor = 'rgba(255, 215, 0, 0.9)';
    ctx.shadowBlur = 10;
    ctx.fillStyle = '#d9a300';
    ctx.fillRect(-s / 2, s * 0.1, s, s * 0.22);
    ctx.fillStyle = '#fff3b0';
    ctx.fillRect(-s / 2, -s * 0.16, s, s * 0.3);
    ctx.fillStyle = '#ffcf33';
    ctx.fillRect(-s / 2, -s * 0.42, s, s * 0.28);
    ctx.restore();
  }

  private drawPope(): void {
    const ctx = this.ctx;
    const m = this.pac;
    const x = (m.col + m.dx * m.p + 0.5) * T;
    const y = (m.row + m.dy * m.p + 0.5) * T;
    const r = T * 0.46;
    const moving = m.dx !== 0 || m.dy !== 0;
    const mouth = moving ? 0.08 + 0.55 * Math.abs(Math.sin(this.clock / 90)) : 0.12;

    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.clip();
    if (this.popeLoaded && this.popeImage) {
      const img = this.popeImage;
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      ctx.drawImage(
        img,
        (img.naturalWidth - side) / 2,
        (img.naturalHeight - side) / 2,
        side,
        side,
        -r,
        -r,
        r * 2,
        r * 2,
      );
    } else {
      ctx.fillStyle = '#ffe27a';
      ctx.fillRect(-r, -r, r * 2, r * 2);
    }
    ctx.fillStyle = BG;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, r + 2, this.face - mouth, this.face + mouth);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = '#e8c34d';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, r, this.face + mouth, this.face + Math.PI * 2 - mouth);
    ctx.stroke();
    ctx.restore();
  }

  private drawGhost(g: Ghost): void {
    const ctx = this.ctx;
    const x = (g.col + g.dx * g.p + 0.5) * T;
    const y = (g.row + g.dy * g.p + 0.5) * T;
    const r = T * 0.46;
    const blinkWhite = g.vulnerable && this.frightenedMs < 1600 && Math.floor(this.clock / 160) % 2 === 0;

    ctx.save();
    ctx.translate(x, y);

    if (!g.eaten) {
      const scared = g.vulnerable;
      const cloth = scared ? (blinkWhite ? '#f4f4ff' : '#2d3cff') : g.color;
      const mask = scared ? (blinkWhite ? '#c9c9e8' : '#1a237e') : '#17171b';

      ctx.fillStyle = cloth;
      ctx.strokeStyle = 'rgba(0,0,0,0.5)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(-r + 1, 1, 2 * r - 2, r - 1, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = mask;
      ctx.beginPath();
      ctx.arc(0, -4, 8.5, 0, Math.PI * 2);
      ctx.fill();

      const skin = scared ? '#ffd0a0' : '#f0c49a';
      ctx.fillStyle = skin;
      ctx.fillRect(-6, -7, 12, 4);
      ctx.fillStyle = '#fff';
      ctx.fillRect(-5, -6.5, 4, 3);
      ctx.fillRect(1, -6.5, 4, 3);
      ctx.fillStyle = scared ? '#d33' : '#1a1a1a';
      const ex = Math.max(-1, Math.min(1, g.dx));
      ctx.fillRect(-4 + ex, -6, 2, 2);
      ctx.fillRect(2 + ex, -6, 2, 2);

      ctx.fillStyle = scared ? '#fff' : '#fff';
      ctx.font = 'bold 6.5px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('ECPU', 0, r - 3);
    } else {
      const ex = g.dx * 1.6;
      const ey = g.dy * 1.6;
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(-4, -3, 3.4, 0, Math.PI * 2);
      ctx.arc(4, -3, 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1a237e';
      ctx.beginPath();
      ctx.arc(-4 + ex, -3 + ey, 1.7, 0, Math.PI * 2);
      ctx.arc(4 + ex, -3 + ey, 1.7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
