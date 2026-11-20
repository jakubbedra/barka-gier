import {
  AfterViewInit,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  ViewChild,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { horrorSfx, popeSays } from '../../sfx';

interface Pickup {
  tx: number;
  ty: number;
}

interface Pop {
  x: number;
  y: number;
  age: number;
  text: string;
}

interface PopeState {
  x: number;
  y: number;
  tx: number;
  ty: number;
  grace: number;
  mode: 'patrol' | 'chase' | 'search' | 'lure' | 'investigate';
  dirX: number;
  dirY: number;
  waypoint: { tx: number; ty: number } | null;
  lastSeen: { tx: number; ty: number } | null;
  lastHeard: { tx: number; ty: number } | null;
  timer: number;
  slow: number;
}

interface Ring {
  x: number;
  y: number;
  age: number;
}

const W = 480;
const H = 560;
const TILE = 32;
const PLAYER_R = 9;
const PLAYER_SPEED = 0.105;
const LIGHT_RADIUS = 165;
const WIN_SCORE = 2137;
const VISION_RANGE = TILE * 6.5;
const VISION_HALF_ANGLE = (55 * Math.PI) / 180;
const MAX_LURES = 5;
const HEARING_TILES = 8;
const TURN_SLOW_MS = 260;
const TURN_SLOWDOWN = 0.6;
const THROW_RANGE = TILE * 6;
const BEST_KEY = 'bazylikaHorrorBest';
const DIRS = [
  [0, -1],
  [-1, 0],
  [0, 1],
  [1, 0],
] as const;

@Component({
  selector: 'app-bazylika-horror',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './bazylika-horror.html',
  styleUrl: './bazylika-horror.scss',
})
export class BazylikaHorrorGame implements AfterViewInit, OnDestroy {
  @ViewChild('gameCanvas') private canvasRef!: ElementRef<HTMLCanvasElement>;

  protected readonly gameState = signal<'start' | 'playing' | 'over' | 'won'>('start');
  protected readonly score = signal(0);
  protected readonly level = signal(1);
  protected readonly best = signal(Number(localStorage.getItem(BEST_KEY)) || 0);
  protected readonly winScore = WIN_SCORE;
  protected readonly lures = signal(2);
  protected readonly hidden = signal(false);
  protected readonly canHide = signal(false);

  private ctx!: CanvasRenderingContext2D;
  private dark!: CanvasRenderingContext2D;
  private darkCanvas!: HTMLCanvasElement;
  private rafId = 0;
  private lastTimestamp = 0;
  private clock = 0;

  private popeImage?: HTMLImageElement;
  private popeLoaded = false;

  private grid: number[][] = [];
  private size = 0;
  private exit = { tx: 0, ty: 0 };
  private pickups: Pickup[] = [];
  private pops: Pop[] = [];

  private px = 0;
  private py = 0;
  private faceX = 0;
  private faceY = 1;
  private walkPhase = 0;

  private pope: PopeState = {
    x: 0,
    y: 0,
    tx: 0,
    ty: 0,
    grace: 0,
    mode: 'patrol',
    dirX: 1,
    dirY: 0,
    waypoint: null,
    lastSeen: null,
    lastHeard: null,
    timer: 0,
    slow: 0,
  };
  private confessionals: { tx: number; ty: number }[] = [];
  private rings: Ring[] = [];
  private noiseTimer = 0;
  private lure: { x: number; y: number; tx: number; ty: number } | null = null;
  private floorTiles: { tx: number; ty: number }[] = [];
  private navMap: number[][] = [];
  private navKey = '';
  private playerDist: number[][] = [];
  private lastPlayerTile = '';
  private beatTimer = 0;
  private spotCooldown = 0;

  private keys = new Set<string>();
  private joy: { x: number; y: number } | null = null;
  private joyVec = { x: 0, y: 0 };
  private camX = 0;
  private camY = 0;

  ngAfterViewInit(): void {
    const canvas = this.canvasRef.nativeElement;
    canvas.width = W;
    canvas.height = H;
    this.ctx = canvas.getContext('2d')!;
    this.darkCanvas = document.createElement('canvas');
    this.darkCanvas.width = W;
    this.darkCanvas.height = H;
    this.dark = this.darkCanvas.getContext('2d')!;

    const img = new Image();
    img.onload = () => {
      this.popeLoaded = true;
      this.render();
    };
    img.src = 'pope.png';
    this.popeImage = img;

    this.buildLevel();
    this.render();
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.rafId);
    window.speechSynthesis?.cancel();
  }

  protected startGame(): void {
    this.score.set(0);
    this.level.set(1);
    this.buildLevel();
    this.begin();
  }

  private begin(): void {
    this.gameState.set('playing');
    this.lastTimestamp = performance.now();
    cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(this.loop);
  }

  private buildLevel(): void {
    const n = Math.min(16, 6 + this.level() * 2);
    this.size = n * 2 + 1;
    this.grid = this.genMaze(n);
    this.pops = [];
    this.keys.clear();
    this.joyVec = { x: 0, y: 0 };

    this.px = 1.5 * TILE;
    this.py = 1.5 * TILE;
    this.faceX = 0;
    this.faceY = 1;
    this.lastPlayerTile = '';
    this.playerDist = this.bfs(1, 1);

    let max = 0;
    let far = { tx: 1, ty: 1 };
    for (let y = 0; y < this.size; y++) {
      for (let x = 0; x < this.size; x++) {
        const d = this.playerDist[y][x];
        if (d !== Infinity && d > max) {
          max = d;
          far = { tx: x, ty: y };
        }
      }
    }
    this.exit = far;

    const floors: { tx: number; ty: number; d: number }[] = [];
    for (let y = 0; y < this.size; y++) {
      for (let x = 0; x < this.size; x++) {
        const d = this.playerDist[y][x];
        if (d !== Infinity) floors.push({ tx: x, ty: y, d });
      }
    }

    const popeCandidates = floors.filter((f) => f.d > max * 0.45 && f.d < max * 0.75);
    const ps = popeCandidates[Math.floor(Math.random() * popeCandidates.length)] ?? far;
    this.pope = {
      x: (ps.tx + 0.5) * TILE,
      y: (ps.ty + 0.5) * TILE,
      tx: ps.tx,
      ty: ps.ty,
      grace: 2500,
      mode: 'patrol',
      dirX: 1,
      dirY: 0,
      waypoint: null,
      lastSeen: null,
      lastHeard: null,
      timer: 0,
      slow: 0,
    };
    this.hidden.set(false);
    this.canHide.set(false);
    this.rings = [];
    this.noiseTimer = 0;
    this.floorTiles = floors.map((f) => ({ tx: f.tx, ty: f.ty }));
    this.lure = null;
    this.navKey = '';
    this.lures.set(2);

    this.pickups = [];
    const count = 3 + this.level();
    const candidates = floors.filter(
      (f) => f.d > 6 && !(f.tx === this.exit.tx && f.ty === this.exit.ty) && !(f.tx === ps.tx && f.ty === ps.ty),
    );
    for (let i = 0; i < count && candidates.length > 0; i++) {
      const [c] = candidates.splice(Math.floor(Math.random() * candidates.length), 1);
      this.pickups.push({ tx: c.tx, ty: c.ty });
    }

    const taken = new Set(this.pickups.map((p) => `${p.tx},${p.ty}`));
    const spots = floors.filter(
      (f) =>
        f.d > 5 &&
        !taken.has(`${f.tx},${f.ty}`) &&
        !(f.tx === this.exit.tx && f.ty === this.exit.ty) &&
        !(f.tx === ps.tx && f.ty === ps.ty),
    );
    const isDeadEnd = (f: { tx: number; ty: number }) =>
      DIRS.filter(([dx, dy]) => this.grid[f.ty + dy]?.[f.tx + dx] === 0).length === 1;
    const preferred = spots.filter(isDeadEnd);
    const rest = spots.filter((f) => !isDeadEnd(f));
    const wanted = Math.min(6, 1 + this.level());
    this.confessionals = [];
    for (let i = 0; i < wanted; i++) {
      const pool = preferred.length > 0 && Math.random() < 0.6 ? preferred : rest.length > 0 ? rest : preferred;
      if (pool.length === 0) break;
      const [c] = pool.splice(Math.floor(Math.random() * pool.length), 1);
      this.confessionals.push({ tx: c.tx, ty: c.ty });
    }
  }

  private genMaze(n: number): number[][] {
    const size = n * 2 + 1;
    const g = Array.from({ length: size }, () => Array<number>(size).fill(1));
    const seen = Array.from({ length: n }, () => Array<boolean>(n).fill(false));
    const stack: [number, number][] = [[0, 0]];
    seen[0][0] = true;
    g[1][1] = 0;
    while (stack.length > 0) {
      const [cx, cy] = stack[stack.length - 1];
      const options = DIRS.filter(([dx, dy]) => {
        const nx = cx + dx;
        const ny = cy + dy;
        return nx >= 0 && ny >= 0 && nx < n && ny < n && !seen[ny][nx];
      });
      if (options.length === 0) {
        stack.pop();
        continue;
      }
      const [dx, dy] = options[Math.floor(Math.random() * options.length)];
      const nx = cx + dx;
      const ny = cy + dy;
      seen[ny][nx] = true;
      g[cy * 2 + 1 + dy][cx * 2 + 1 + dx] = 0;
      g[ny * 2 + 1][nx * 2 + 1] = 0;
      stack.push([nx, ny]);
    }

    const loops = Math.floor(n * n * 0.12);
    for (let i = 0; i < loops; i++) {
      const x = 1 + Math.floor(Math.random() * (size - 2));
      const y = 1 + Math.floor(Math.random() * (size - 2));
      const horiz = g[y][x - 1] === 0 && g[y][x + 1] === 0 && g[y - 1][x] === 1 && g[y + 1][x] === 1;
      const vert = g[y - 1][x] === 0 && g[y + 1][x] === 0 && g[y][x - 1] === 1 && g[y][x + 1] === 1;
      if (g[y][x] === 1 && (horiz || vert)) g[y][x] = 0;
    }
    return g;
  }

  private bfs(tx: number, ty: number): number[][] {
    const d = Array.from({ length: this.size }, () => Array<number>(this.size).fill(Infinity));
    const q: [number, number][] = [[tx, ty]];
    d[ty][tx] = 0;
    for (let i = 0; i < q.length; i++) {
      const [x, y] = q[i];
      for (const [dx, dy] of DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        if (this.grid[ny]?.[nx] !== 0 || d[ny][nx] !== Infinity) continue;
        d[ny][nx] = d[y][x] + 1;
        q.push([nx, ny]);
      }
    }
    return d;
  }

  @HostListener('window:keydown', ['$event'])
  protected onKeyDown(event: KeyboardEvent): void {
    const key = event.key.toLowerCase();
    if (key === 'e' || key === 'enter') {
      event.preventDefault();
      this.toggleHide();
      return;
    }
    if (key === ' ') {
      event.preventDefault();
      this.throwLure();
      return;
    }
    if (!['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'w', 'a', 's', 'd'].includes(key)) return;
    event.preventDefault();
    this.keys.add(key);
  }

  @HostListener('window:keyup', ['$event'])
  protected onKeyUp(event: KeyboardEvent): void {
    this.keys.delete(event.key.toLowerCase());
  }

  protected onPointerDown(event: PointerEvent): void {
    event.preventDefault();
    this.canvasRef.nativeElement.setPointerCapture(event.pointerId);
    this.joy = { x: event.clientX, y: event.clientY };
    this.joyVec = { x: 0, y: 0 };
  }

  protected onPointerMove(event: PointerEvent): void {
    if (!this.joy) return;
    const dx = event.clientX - this.joy.x;
    const dy = event.clientY - this.joy.y;
    const len = Math.hypot(dx, dy);
    this.joyVec = len < 10 ? { x: 0, y: 0 } : { x: dx / len, y: dy / len };
  }

  protected onPointerUp(): void {
    this.joy = null;
    this.joyVec = { x: 0, y: 0 };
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

  private isWall(tx: number, ty: number): boolean {
    return this.grid[ty]?.[tx] !== 0;
  }

  private blocked(x: number, y: number): boolean {
    const r = PLAYER_R;
    return (
      this.isWall(Math.floor((x - r) / TILE), Math.floor((y - r) / TILE)) ||
      this.isWall(Math.floor((x + r) / TILE), Math.floor((y - r) / TILE)) ||
      this.isWall(Math.floor((x - r) / TILE), Math.floor((y + r) / TILE)) ||
      this.isWall(Math.floor((x + r) / TILE), Math.floor((y + r) / TILE))
    );
  }

  private update(dt: number): void {
    let vx = this.joyVec.x;
    let vy = this.joyVec.y;
    if (this.keys.has('arrowleft') || this.keys.has('a')) vx -= 1;
    if (this.keys.has('arrowright') || this.keys.has('d')) vx += 1;
    if (this.keys.has('arrowup') || this.keys.has('w')) vy -= 1;
    if (this.keys.has('arrowdown') || this.keys.has('s')) vy += 1;
    const len = Math.hypot(vx, vy);
    let moving = false;
    if (len > 0) {
      if (this.hidden()) this.hidden.set(false);
      vx /= len;
      vy /= len;
      this.faceX = vx;
      this.faceY = vy;
      this.walkPhase += dt * 0.014;
      const nx = this.px + vx * PLAYER_SPEED * dt;
      if (!this.blocked(nx, this.py)) this.px = nx;
      const ny = this.py + vy * PLAYER_SPEED * dt;
      if (!this.blocked(this.px, ny)) this.py = ny;
      moving = true;
    }

    const ptx = Math.floor(this.px / TILE);
    const pty = Math.floor(this.py / TILE);
    const key = `${ptx},${pty}`;
    if (key !== this.lastPlayerTile) {
      this.lastPlayerTile = key;
      this.playerDist = this.bfs(ptx, pty);
    }

    this.canHide.set(!this.hidden() && this.confessionals.some((c) => c.tx === ptx && c.ty === pty));

    this.noiseTimer -= dt;
    if (moving && this.noiseTimer <= 0) {
      this.noiseTimer = 380;
      this.rings.push({ x: this.px, y: this.py, age: 0 });
      this.emitNoise(ptx, pty);
    }
    for (const r of this.rings) r.age += dt;
    this.rings = this.rings.filter((r) => r.age < 700);

    this.spotCooldown -= dt;
    this.updatePope(dt, ptx, pty);

    const dist = Math.hypot(this.pope.x - this.px, this.pope.y - this.py);

    this.beatTimer -= dt;
    if (this.beatTimer <= 0) {
      horrorSfx.heartbeat();
      const urgency = this.pope.mode === 'chase' ? 0.6 : 1;
      this.beatTimer = Math.max(380, Math.min(1400, (dist / TILE) * 130)) * urgency;
    }

    if (dist < (this.hidden() ? 12 : PLAYER_R + 11)) {
      this.caught(this.hidden());
      return;
    }

    this.pickups = this.pickups.filter((p) => {
      const cx = (p.tx + 0.5) * TILE;
      const cy = (p.ty + 0.5) * TILE;
      if (Math.hypot(cx - this.px, cy - this.py) > 18) return true;
      const gained = 21 + Math.floor(Math.random() * 80);
      this.score.update((s) => s + gained);
      this.lures.update((n) => Math.min(MAX_LURES, n + 1));
      this.pops.push({ x: cx, y: cy, age: 0, text: `+${gained} 🍰` });
      horrorSfx.pickup();
      return false;
    });

    if (ptx === this.exit.tx && pty === this.exit.ty) {
      this.score.update((s) => s + 300 + 50 * this.level());
      horrorSfx.exit();
      if (this.score() >= WIN_SCORE) {
        this.finish('won');
        return;
      }
      this.level.update((l) => l + 1);
      this.buildLevel();
      this.pops.push({ x: this.px, y: this.py - 20, age: 0, text: 'Uciekłeś! Dalej…' });
      return;
    }

    if (this.score() >= WIN_SCORE) {
      this.finish('won');
      return;
    }

    for (const p of this.pops) p.age += dt;
    this.pops = this.pops.filter((p) => p.age < 900);
  }

  protected throwLure(): void {
    if (this.gameState() !== 'playing' || this.lures() <= 0 || this.lure) return;
    const fx = this.faceX === 0 && this.faceY === 0 ? 0 : this.faceX;
    const fy = this.faceX === 0 && this.faceY === 0 ? 1 : this.faceY;
    let x = this.px;
    let y = this.py;
    for (let d = 0; d < THROW_RANGE; d += 4) {
      const nx = this.px + fx * (d + 4);
      const ny = this.py + fy * (d + 4);
      if (this.isWall(Math.floor(nx / TILE), Math.floor(ny / TILE))) break;
      x = nx;
      y = ny;
    }
    const tx = Math.floor(x / TILE);
    const ty = Math.floor(y / TILE);
    this.lure = { x: (tx + 0.5) * TILE, y: (ty + 0.5) * TILE, tx, ty };
    this.lures.update((n) => n - 1);
    horrorSfx.throw();
  }

  private setMode(mode: PopeState['mode']): void {
    this.pope.mode = mode;
    this.pope.timer = 0;
  }

  private clearLine(x0: number, y0: number, x1: number, y1: number): boolean {
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.ceil(dist / 6));
    for (let i = 1; i < steps; i++) {
      const x = x0 + ((x1 - x0) * i) / steps;
      const y = y0 + ((y1 - y0) * i) / steps;
      if (this.isWall(Math.floor(x / TILE), Math.floor(y / TILE))) return false;
    }
    return true;
  }

  private seesPlayer(): boolean {
    const p = this.pope;
    if (this.hidden()) return false;
    const dx = this.px - p.x;
    const dy = this.py - p.y;
    const d = Math.hypot(dx, dy);
    if (d > VISION_RANGE) return false;
    if (d > TILE * 1.3) {
      const cos = (dx * p.dirX + dy * p.dirY) / d;
      if (cos < Math.cos(VISION_HALF_ANGLE)) return false;
    }
    return this.clearLine(p.x, p.y, this.px, this.py);
  }

  private navDist(tx: number, ty: number): number[][] {
    const key = `${tx},${ty}`;
    if (key === this.lastPlayerTile) return this.playerDist;
    if (key !== this.navKey) {
      this.navKey = key;
      this.navMap = this.bfs(tx, ty);
    }
    return this.navMap;
  }

  private updatePope(dt: number, ptx: number, pty: number): void {
    const p = this.pope;
    if (p.grace > 0) {
      p.grace -= dt;
      return;
    }

    const lvl = this.level();
    const chaseSpeed = Math.min(0.12, 0.082 + lvl * 0.008);
    const patrolSpeed = Math.min(0.07, 0.042 + lvl * 0.003);

    const sees = this.seesPlayer();
    if (sees) {
      if (p.mode !== 'chase') {
        this.setMode('chase');
        this.pops.push({ x: p.x, y: p.y - 30, age: 0, text: '❗' });
        horrorSfx.spotted();
        if (this.spotCooldown <= 0) {
          this.spotCooldown = 7000;
          popeSays('Co?!');
        }
      }
      p.lastSeen = { tx: ptx, ty: pty };
    } else if (p.mode === 'chase') {
      this.setMode('search');
    }

    if (
      (p.mode === 'patrol' || p.mode === 'search' || p.mode === 'investigate') &&
      this.lure &&
      Math.hypot(this.lure.x - p.x, this.lure.y - p.y) < TILE * 9
    ) {
      this.setMode('lure');
    }

    switch (p.mode) {
      case 'chase':
        this.stepPope(ptx, pty, chaseSpeed, dt);
        break;
      case 'search': {
        const t = p.lastSeen ?? { tx: p.tx, ty: p.ty };
        if (this.stepPope(t.tx, t.ty, chaseSpeed * 0.85, dt)) {
          p.timer += dt;
          const a = Math.atan2(p.dirY, p.dirX) + dt * 0.004;
          p.dirX = Math.cos(a);
          p.dirY = Math.sin(a);
          if (p.timer > 2200) {
            p.waypoint = null;
            this.setMode('patrol');
          }
        }
        break;
      }
      case 'investigate': {
        const t = p.lastHeard ?? { tx: p.tx, ty: p.ty };
        if (this.stepPope(t.tx, t.ty, patrolSpeed * 1.5, dt)) {
          p.timer += dt;
          const a = Math.atan2(p.dirY, p.dirX) + dt * 0.004;
          p.dirX = Math.cos(a);
          p.dirY = Math.sin(a);
          if (p.timer > 2000) {
            p.waypoint = null;
            this.setMode('patrol');
          }
        }
        break;
      }
      case 'lure': {
        if (!this.lure) {
          this.setMode('patrol');
          break;
        }
        if (this.stepPope(this.lure.tx, this.lure.ty, patrolSpeed * 1.5, dt)) {
          p.timer += dt;
          if (p.timer > 2500) {
            this.lure = null;
            popeSays('Mniam!');
            p.waypoint = null;
            this.setMode('patrol');
          }
        }
        break;
      }
      default: {
        const far = (t: { tx: number; ty: number }) => Math.hypot(t.tx - p.tx, t.ty - p.ty) > 6;
        if (!p.waypoint) {
          const options = this.floorTiles.filter(far);
          p.waypoint = options[Math.floor(Math.random() * options.length)] ?? this.floorTiles[0];
        }
        if (this.stepPope(p.waypoint.tx, p.waypoint.ty, patrolSpeed, dt)) p.waypoint = null;
      }
    }
  }

  private stepPope(tx: number, ty: number, speed: number, dt: number): boolean {
    const p = this.pope;
    const dist = this.navDist(tx, ty);
    p.slow = Math.max(0, p.slow - dt);
    let step = speed * dt * (p.slow > 0 ? TURN_SLOWDOWN : 1);
    for (let guard = 0; guard < 8; guard++) {
      const cx = (p.tx + 0.5) * TILE;
      const cy = (p.ty + 0.5) * TILE;
      const dx = cx - p.x;
      const dy = cy - p.y;
      const d = Math.hypot(dx, dy);
      if (d > step) {
        p.x += (dx / d) * step;
        p.y += (dy / d) * step;
        p.dirX = dx / d;
        p.dirY = dy / d;
        return false;
      }
      p.x = cx;
      p.y = cy;
      step -= d;
      if (p.tx === tx && p.ty === ty) return true;

      let best = dist[p.ty][p.tx];
      let bx = p.tx;
      let by = p.ty;
      for (const [ddx, ddy] of DIRS) {
        const nd = dist[p.ty + ddy]?.[p.tx + ddx];
        if (nd !== undefined && nd < best) {
          best = nd;
          bx = p.tx + ddx;
          by = p.ty + ddy;
        }
      }
      if (bx === p.tx && by === p.ty) return true;
      const turned = (bx - p.tx) * p.dirX + (by - p.ty) * p.dirY < 0.5;
      if (turned) p.slow = TURN_SLOW_MS;
      p.tx = bx;
      p.ty = by;
    }
    return false;
  }

  private caught(fromConfessional = false): void {
    horrorSfx.caught();
    popeSays(fromConfessional ? 'A tu jesteś! Oddaj kremówkę!' : 'Oddaj kremówkę!');
    this.finish('over');
  }

  protected toggleHide(): void {
    if (this.gameState() !== 'playing') return;
    if (this.hidden()) {
      this.hidden.set(false);
      return;
    }
    if (!this.canHide()) return;
    if (this.seesPlayer()) {
      this.pops.push({ x: this.px, y: this.py - 24, age: 0, text: 'Widzi cię!' });
      return;
    }
    const c = this.confessionals.find((k) => k.tx === Math.floor(this.px / TILE) && k.ty === Math.floor(this.py / TILE));
    if (!c) return;
    this.px = (c.tx + 0.5) * TILE;
    this.py = (c.ty + 0.5) * TILE;
    this.hidden.set(true);
    this.canHide.set(false);
    horrorSfx.hide();
  }

  private emitNoise(ptx: number, pty: number): void {
    const p = this.pope;
    if (p.grace > 0 || this.hidden()) return;
    if (p.mode === 'chase' || p.mode === 'lure') return;
    const pathDist = this.playerDist[p.ty]?.[p.tx];
    if (pathDist === undefined || pathDist > HEARING_TILES) return;
    p.lastHeard = { tx: ptx, ty: pty };
    if (p.mode !== 'investigate') {
      this.setMode('investigate');
      this.pops.push({ x: p.x, y: p.y - 30, age: 0, text: '❓' });
      horrorSfx.heard();
    }
  }


  private finish(state: 'over' | 'won'): void {
    this.gameState.set(state);
    cancelAnimationFrame(this.rafId);
    if (this.score() > this.best()) {
      this.best.set(this.score());
      localStorage.setItem(BEST_KEY, String(this.score()));
    }
    this.render();
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx || this.grid.length === 0) return;

    const mapPx = this.size * TILE;
    this.camX = mapPx <= W ? (mapPx - W) / 2 : Math.max(0, Math.min(mapPx - W, this.px - W / 2));
    this.camY = mapPx <= H ? (mapPx - H) / 2 : Math.max(0, Math.min(mapPx - H, this.py - H / 2));
    const cx = this.camX;
    const cy = this.camY;

    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);

    const x0 = Math.max(0, Math.floor(cx / TILE));
    const y0 = Math.max(0, Math.floor(cy / TILE));
    const x1 = Math.min(this.size - 1, Math.ceil((cx + W) / TILE));
    const y1 = Math.min(this.size - 1, Math.ceil((cy + H) / TILE));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const sx = x * TILE - cx;
        const sy = y * TILE - cy;
        if (this.grid[y][x] === 1) this.drawWall(sx, sy);
        else this.drawFloor(sx, sy, (x + y) % 2 === 0);
      }
    }

    for (const p of this.pickups) {
      this.drawCake((p.tx + 0.5) * TILE - cx, (p.ty + 0.5) * TILE - cy + Math.sin(this.clock / 250 + p.tx) * 2);
    }

    for (const c of this.confessionals) {
      const occupied = this.hidden() && Math.floor(this.px / TILE) === c.tx && Math.floor(this.py / TILE) === c.ty;
      this.drawConfessional((c.tx + 0.5) * TILE - cx, (c.ty + 0.5) * TILE - cy, occupied);
    }

    for (const r of this.rings) {
      const t = r.age / 700;
      ctx.save();
      ctx.globalAlpha = 0.35 * (1 - t);
      ctx.strokeStyle = '#cfe3ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(r.x - cx, r.y - cy + 10, 8 + t * 34, 3 + t * 13, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    if (this.lure) {
      this.drawCake(this.lure.x - cx, this.lure.y - cy + Math.sin(this.clock / 150) * 2);
    }

    this.drawPope(this.pope.x - cx, this.pope.y - cy);
    if (!this.hidden()) this.drawPlayer(this.px - cx, this.py - cy);
    this.drawDarkness(this.px - cx, this.py - cy);

    this.drawExitGlow((this.exit.tx + 0.5) * TILE - cx, (this.exit.ty + 0.5) * TILE - cy);

    const pdx = this.pope.x - this.px;
    const pdy = this.pope.y - this.py;
    const pdist = Math.hypot(pdx, pdy);
    if (pdist > LIGHT_RADIUS * 0.8 && pdist < 300) {
      const sx = this.pope.x - cx;
      const sy = this.pope.y - cy - 6;
      ctx.save();
      ctx.fillStyle = '#ff2a2a';
      ctx.shadowColor = '#ff0000';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(sx - 5, sy, 2.2, 0, Math.PI * 2);
      ctx.arc(sx + 5, sy, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    for (const p of this.pops) {
      const t = p.age / 900;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.fillStyle = '#fff3cf';
      ctx.strokeStyle = '#3a2a10';
      ctx.lineWidth = 3;
      ctx.font = 'bold 18px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeText(p.text, p.x - cx, p.y - cy - t * 30);
      ctx.fillText(p.text, p.x - cx, p.y - cy - t * 30);
      ctx.restore();
    }
  }

  private drawConfessional(x: number, y: number, occupied: boolean): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);

    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(0, 14, 13, 4, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#4a2c17';
    ctx.strokeStyle = '#1f1008';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(-12, -15, 24, 29, [9, 9, 2, 2]);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#7a1f2a';
    ctx.fillRect(-6, -6, 12, 18);
    ctx.strokeStyle = '#4d1119';
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(0, 12);
    ctx.stroke();

    ctx.strokeStyle = '#e8c34d';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -13);
    ctx.lineTo(0, -8);
    ctx.moveTo(-2.5, -11);
    ctx.lineTo(2.5, -11);
    ctx.stroke();

    if (occupied) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(-4, 1, 3, 2);
      ctx.fillRect(1, 1, 3, 2);
    }
    ctx.restore();
  }

  private drawDarkness(sx: number, sy: number): void {
    const d = this.dark;
    d.globalCompositeOperation = 'source-over';
    d.clearRect(0, 0, W, H);
    d.fillStyle = 'rgba(0,0,0,0.975)';
    d.fillRect(0, 0, W, H);
    d.globalCompositeOperation = 'destination-out';
    const flicker = 1 + Math.sin(this.clock / 70) * 0.025 + Math.sin(this.clock / 23) * 0.015;
    const r = LIGHT_RADIUS * flicker;
    const g = d.createRadialGradient(sx, sy, 8, sx, sy, r);
    g.addColorStop(0, 'rgba(0,0,0,1)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.88)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    d.fillStyle = g;
    d.fillRect(0, 0, W, H);
    d.globalCompositeOperation = 'source-over';
    this.ctx.drawImage(this.darkCanvas, 0, 0);
  }

  private drawWall(x: number, y: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#2c2a33';
    ctx.fillRect(x, y, TILE, TILE);
    ctx.fillStyle = '#3a3742';
    ctx.fillRect(x, y, TILE, 5);
    ctx.strokeStyle = '#1b1a20';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y + TILE / 2);
    ctx.lineTo(x + TILE, y + TILE / 2);
    ctx.moveTo(x + TILE / 2, y);
    ctx.lineTo(x + TILE / 2, y + TILE / 2);
    ctx.moveTo(x + TILE / 4, y + TILE / 2);
    ctx.lineTo(x + TILE / 4, y + TILE);
    ctx.moveTo(x + (TILE * 3) / 4, y + TILE / 2);
    ctx.lineTo(x + (TILE * 3) / 4, y + TILE);
    ctx.stroke();
  }

  private drawFloor(x: number, y: number, alt: boolean): void {
    const ctx = this.ctx;
    ctx.fillStyle = alt ? '#8a8272' : '#787062';
    ctx.fillRect(x, y, TILE, TILE);
    ctx.strokeStyle = 'rgba(0,0,0,0.18)';
    ctx.strokeRect(x + 0.5, y + 0.5, TILE - 1, TILE - 1);
  }

  private drawCake(x: number, y: number): void {
    const ctx = this.ctx;
    const s = 18;
    ctx.save();
    ctx.translate(x, y);
    ctx.shadowColor = 'rgba(255, 215, 0, 0.8)';
    ctx.shadowBlur = 8;
    ctx.fillStyle = '#e3b978';
    ctx.fillRect(-s / 2, s * 0.1, s, s * 0.22);
    ctx.fillStyle = '#fff8e8';
    ctx.fillRect(-s / 2, -s * 0.16, s, s * 0.3);
    ctx.fillStyle = '#e8c48a';
    ctx.fillRect(-s / 2, -s * 0.42, s, s * 0.28);
    ctx.restore();
  }

  private drawPlayer(x: number, y: number): void {
    const ctx = this.ctx;
    const bob = Math.sin(this.walkPhase) * 1.5;
    ctx.save();
    ctx.translate(x, y + bob);

    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(0, 11, 10, 4, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#b3202a';
    ctx.beginPath();
    ctx.ellipse(0, 3, 10, 12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f7f3ea';
    ctx.beginPath();
    ctx.ellipse(0, 7, 9, 7, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#f0c49a';
    ctx.beginPath();
    ctx.arc(0, -9, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#4a3220';
    ctx.beginPath();
    ctx.arc(0, -11, 7, Math.PI, 0);
    ctx.fill();

    ctx.fillStyle = '#2b2118';
    ctx.fillRect(-3.5 + this.faceX * 1.5, -9 + this.faceY, 2, 2);
    ctx.fillRect(1.5 + this.faceX * 1.5, -9 + this.faceY, 2, 2);
    ctx.restore();

    this.drawCake(x + this.faceX * 11, y + 4 + this.faceY * 8);
  }

  private drawPope(x: number, y: number): void {
    const ctx = this.ctx;
    const chasing = this.pope.grace <= 0;
    ctx.save();
    ctx.translate(x, y);

    if (chasing) {
      const aura = ctx.createRadialGradient(0, 0, 4, 0, 0, 30);
      aura.addColorStop(0, 'rgba(255, 40, 40, 0.45)');
      aura.addColorStop(1, 'rgba(255, 40, 40, 0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(0, 0, 30 + Math.sin(this.clock / 120) * 2, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(0, 13, 12, 4, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#f6f1e4';
    ctx.strokeStyle = '#d8c98f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(0, 4, 13, 14, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#e8c34d';
    ctx.fillRect(-1.5, -2, 3, 14);
    ctx.fillRect(-5, 3, 10, 3);

    ctx.save();
    ctx.beginPath();
    ctx.arc(0, -9, 11, 0, Math.PI * 2);
    ctx.clip();
    if (this.popeLoaded && this.popeImage) {
      const img = this.popeImage;
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, -11, -20, 22, 22);
    } else {
      ctx.fillStyle = '#ffe27a';
      ctx.fillRect(-11, -20, 22, 22);
    }
    ctx.restore();
    ctx.strokeStyle = '#e8c34d';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, -9, 11, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private drawExitGlow(x: number, y: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 44);
    g.addColorStop(0, 'rgba(255, 220, 110, 0.75)');
    g.addColorStop(1, 'rgba(255, 220, 110, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 44, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffd75e';
    ctx.shadowColor = '#ffd75e';
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.roundRect(-9, -13, 18, 26, [9, 9, 1, 1]);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#5a0000';
    ctx.fillRect(-1.5, -9, 3, 14);
    ctx.fillRect(-5, -5, 10, 3);
    ctx.restore();
  }
}
