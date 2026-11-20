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
import { crossySfx } from '../../sfx';

interface Car {
  x: number;
  w: number;
  v: number;
  color: string;
  truck: boolean;
}

interface Babcia {
  x: number;
  vx: number;
  hit: boolean;
  age: number;
  flyDir: number;
}

interface Row {
  r: number;
  type: 'grass' | 'road';
  trees: Set<number>;
  shrines: Set<number>;
  cakes: Set<number>;
  cars: Car[];
  zebraX: number | null;
  babcia: Babcia | null;
  babciaTimer: number;
}

interface Pop {
  x: number;
  row: number;
  age: number;
  text: string;
  color: string;
}

const TILE = 48;
const COLS = 10;
const ROWS = 13;
const GAME_WIDTH = TILE * COLS;
const GAME_HEIGHT = TILE * ROWS;
const RING_MARGIN = 160;
const RING_LENGTH = GAME_WIDTH + RING_MARGIN * 2;
const HOP_MS = 110;
const CAM_OFFSET = 4;
const ZEBRA_WIDTH = TILE * 2;
const CAKE_MIN = 21;
const CAKE_MAX = 100;
const BEST_KEY = 'crossyPapaBest';
const CAR_COLORS = ['#d94b4b', '#3b82d9', '#e0b030', '#4aa96c', '#9b59b6', '#e8e8e8', '#ff8a3d'];
const HAJTO_SOURCES = ['hajto.png', 'hajto.jpg'];

@Component({
  selector: 'app-crossy-papa',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './crossy-papa.html',
  styleUrl: './crossy-papa.scss',
})
export class CrossyPapaGame implements AfterViewInit, OnDestroy {
  @ViewChild('gameCanvas') private canvasRef!: ElementRef<HTMLCanvasElement>;

  protected readonly gameState = signal<'start' | 'playing' | 'over'>('start');
  protected readonly score = signal(0);
  protected readonly babcieHit = signal(0);
  protected readonly best = signal(Number(localStorage.getItem(BEST_KEY)) || 0);
  protected readonly overReason = signal('');

  private ctx!: CanvasRenderingContext2D;
  private rafId = 0;
  private lastTimestamp = 0;

  private popeImage?: HTMLImageElement;
  private popeLoaded = false;
  private hajtoImage?: HTMLImageElement;
  private hajtoLoaded = false;

  private rows = new Map<number, Row>();
  private maxGenRow = -8;
  private grassStreak = 0;
  private roadStreak = 0;
  private lastType: 'grass' | 'road' = 'grass';

  private pRow = 0;
  private pCol = Math.floor(COLS / 2);
  private prevRow = 0;
  private prevCol = Math.floor(COLS / 2);
  private hopT = 1;
  private maxRow = 0;
  private started = false;

  private cam = -CAM_OFFSET;
  private autoCam = -CAM_OFFSET;

  private pops: Pop[] = [];
  private flash = 0;
  private tapStart: { x: number; y: number } | null = null;

  ngAfterViewInit(): void {
    const canvas = this.canvasRef.nativeElement;
    canvas.width = GAME_WIDTH;
    canvas.height = GAME_HEIGHT;
    this.ctx = canvas.getContext('2d')!;

    const pope = new Image();
    pope.onload = () => {
      this.popeLoaded = true;
      this.render();
    };
    pope.src = 'pope.png';
    this.popeImage = pope;

    this.loadHajto(0);
    this.resetWorld();
    this.render();
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.rafId);
  }

  private loadHajto(index: number): void {
    if (index >= HAJTO_SOURCES.length) return;
    const img = new Image();
    img.onload = () => {
      this.hajtoImage = img;
      this.hajtoLoaded = true;
      this.render();
    };
    img.onerror = () => this.loadHajto(index + 1);
    img.src = HAJTO_SOURCES[index];
  }

  protected startGame(): void {
    this.score.set(0);
    this.babcieHit.set(0);
    this.overReason.set('');
    this.resetWorld();
    this.gameState.set('playing');
    this.lastTimestamp = performance.now();
    cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(this.loop);
  }

  private resetWorld(): void {
    this.rows.clear();
    this.maxGenRow = -8;
    this.grassStreak = 0;
    this.roadStreak = 0;
    this.lastType = 'grass';
    this.pRow = 0;
    this.pCol = Math.floor(COLS / 2);
    this.prevRow = 0;
    this.prevCol = this.pCol;
    this.hopT = 1;
    this.maxRow = 0;
    this.started = false;
    this.cam = -CAM_OFFSET;
    this.autoCam = -CAM_OFFSET;
    this.pops = [];
    this.flash = 0;
    this.ensureRows(ROWS);
  }

  @HostListener('window:keydown', ['$event'])
  protected onKeyDown(event: KeyboardEvent): void {
    const key = event.key.toLowerCase();
    const moves: Record<string, [number, number]> = {
      arrowup: [0, 1],
      w: [0, 1],
      ' ': [0, 1],
      arrowdown: [0, -1],
      s: [0, -1],
      arrowleft: [-1, 0],
      a: [-1, 0],
      arrowright: [1, 0],
      d: [1, 0],
    };
    const m = moves[key];
    if (!m) return;
    event.preventDefault();
    this.tryMove(m[0], m[1]);
  }

  protected onPointerDown(event: PointerEvent): void {
    event.preventDefault();
    this.tapStart = { x: event.clientX, y: event.clientY };
  }

  protected onPointerUp(event: PointerEvent): void {
    if (!this.tapStart) return;
    const dx = event.clientX - this.tapStart.x;
    const dy = event.clientY - this.tapStart.y;
    this.tapStart = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) {
      this.tryMove(0, 1);
    } else if (Math.abs(dx) > Math.abs(dy)) {
      this.tryMove(dx > 0 ? 1 : -1, 0);
    } else {
      this.tryMove(0, dy > 0 ? -1 : 1);
    }
  }

  private tryMove(dx: number, dy: number): void {
    if (this.gameState() !== 'playing' || this.hopT < 1) return;
    const col = this.pCol + dx;
    const row = this.pRow + dy;
    if (col < 0 || col >= COLS || row < this.cam) return;

    this.ensureRows(row + ROWS);
    const target = this.rows.get(row);
    if (target?.type === 'grass' && target.trees.has(col)) return;

    this.prevRow = this.pRow;
    this.prevCol = this.pCol;
    this.pRow = row;
    this.pCol = col;
    this.hopT = 0;
    this.started = true;
    crossySfx.hop();

    if (row > this.maxRow) {
      this.score.update((s) => s + (row - this.maxRow));
      this.maxRow = row;
    }
  }

  private readonly loop = (timestamp: number): void => {
    const dt = Math.min(timestamp - this.lastTimestamp, 48);
    this.lastTimestamp = timestamp;

    this.update(dt);
    this.render();

    if (this.gameState() === 'playing') {
      this.rafId = requestAnimationFrame(this.loop);
    }
  };

  private update(dt: number): void {
    this.ensureRows(Math.ceil(this.cam) + ROWS + 4);

    if (this.hopT < 1) {
      this.hopT = Math.min(1, this.hopT + dt / HOP_MS);
      if (this.hopT >= 1) this.land();
    }

    const bottom = Math.floor(this.cam) - 1;
    const top = Math.ceil(this.cam) + ROWS + 1;
    for (let r = bottom; r <= top; r++) {
      const row = this.rows.get(r);
      if (row?.type === 'road') this.updateRoad(row, dt);
    }

    if (this.started) {
      this.autoCam += Math.min(0.0009, 0.00035 + this.maxRow * 0.000004) * dt;
    }
    const camTarget = Math.max(this.pRow - CAM_OFFSET, this.autoCam);
    this.cam += (camTarget - this.cam) * Math.min(1, dt * 0.008);
    this.autoCam = Math.max(this.autoCam, this.cam - 0.5);

    for (const p of this.pops) p.age += dt;
    this.pops = this.pops.filter((p) => p.age < 800);
    this.flash = Math.max(0, this.flash - dt / 400);

    if (this.checkCarHit()) {
      this.flash = 1;
      crossySfx.crash();
      this.endGame('Rozjechał cię Hajto!');
      return;
    }

    if (this.visualRow() < this.cam - 0.5) {
      this.endGame('Za wolno! Kamera uciekła.');
    }
  }

  private land(): void {
    const row = this.rows.get(this.pRow);
    if (row?.cakes.has(this.pCol)) {
      row.cakes.delete(this.pCol);
      crossySfx.cake();
      const gained = CAKE_MIN + Math.floor(Math.random() * (CAKE_MAX - CAKE_MIN + 1));
      this.score.update((s) => s + gained);
      this.pops.push({
        x: this.pCol * TILE + TILE / 2,
        row: this.pRow,
        age: 0,
        text: `+${gained} 🍰`,
        color: '#fff3cf',
      });
    }
  }

  private updateRoad(row: Row, dt: number): void {
    for (const car of row.cars) {
      car.x += car.v * dt;
      if (car.v > 0 && car.x > GAME_WIDTH + RING_MARGIN) car.x -= RING_LENGTH;
      if (car.v < 0 && car.x < -RING_MARGIN - car.w) car.x += RING_LENGTH;
    }

    if (row.zebraX === null) return;

    const b = row.babcia;
    if (b) {
      if (b.hit) {
        b.age += dt;
        if (b.age > 1000) {
          row.babcia = null;
          row.babciaTimer = 4000 + Math.random() * 5000;
        }
        return;
      }
      b.x += b.vx * dt;
      const min = row.zebraX + 14;
      const max = row.zebraX + ZEBRA_WIDTH - 14;
      if (b.x < min || b.x > max) {
        b.x = Math.max(min, Math.min(max, b.x));
        b.vx = -b.vx;
      }
      for (const car of row.cars) {
        if (b.x + 10 > car.x && b.x - 10 < car.x + car.w) {
          b.hit = true;
          b.age = 0;
          b.flyDir = car.v > 0 ? 1 : -1;
          this.babcieHit.update((n) => n + 1);
          crossySfx.babcia();
          this.pops.push({ x: b.x, row: row.r, age: 0, text: 'BĘC!', color: '#ff5a5a' });
          break;
        }
      }
    } else {
      row.babciaTimer -= dt;
      if (row.babciaTimer <= 0) {
        row.babcia = this.makeBabcia(row.zebraX);
      }
    }
  }

  private makeBabcia(zebraX: number): Babcia {
    return {
      x: zebraX + ZEBRA_WIDTH / 2,
      vx: (Math.random() < 0.5 ? -1 : 1) * 0.018,
      hit: false,
      age: 0,
      flyDir: 1,
    };
  }

  private checkCarHit(): boolean {
    const px = this.visualCol() * TILE + TILE / 2;
    const rowsToCheck = this.hopT < 1 ? [this.prevRow, this.pRow] : [this.pRow];
    for (const r of rowsToCheck) {
      const row = this.rows.get(r);
      if (row?.type !== 'road') continue;
      for (const car of row.cars) {
        if (px + 12 > car.x && px - 12 < car.x + car.w) return true;
      }
    }
    return false;
  }

  private endGame(reason: string): void {
    this.overReason.set(reason);
    this.gameState.set('over');
    cancelAnimationFrame(this.rafId);
    if (this.score() > this.best()) {
      this.best.set(this.score());
      localStorage.setItem(BEST_KEY, String(this.score()));
    }
    this.render();
  }

  private ease(t: number): number {
    return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  }

  private visualRow(): number {
    return this.prevRow + (this.pRow - this.prevRow) * this.ease(this.hopT);
  }

  private visualCol(): number {
    return this.prevCol + (this.pCol - this.prevCol) * this.ease(this.hopT);
  }

  private ensureRows(upTo: number): void {
    while (this.maxGenRow < upTo) {
      this.maxGenRow++;
      this.rows.set(this.maxGenRow, this.genRow(this.maxGenRow));
    }
  }

  private genRow(r: number): Row {
    let type: 'grass' | 'road' = 'grass';
    if (r > 1) {
      if (this.lastType === 'grass') {
        type = this.grassStreak >= 2 || Math.random() < 0.6 ? 'road' : 'grass';
      } else {
        type = this.roadStreak < 4 && Math.random() < 0.55 ? 'road' : 'grass';
      }
    }

    if (type === 'road') {
      this.roadStreak = this.lastType === 'road' ? this.roadStreak + 1 : 1;
      this.grassStreak = 0;
    } else {
      this.grassStreak = this.lastType === 'grass' ? this.grassStreak + 1 : 1;
      this.roadStreak = 0;
    }
    this.lastType = type;

    const row: Row = {
      r,
      type,
      trees: new Set(),
      shrines: new Set(),
      cakes: new Set(),
      cars: [],
      zebraX: null,
      babcia: null,
      babciaTimer: 0,
    };

    if (type === 'grass') {
      if (r >= 1) {
        for (let c = 0; c < COLS; c++) {
          if (Math.random() < 0.14) {
            row.trees.add(c);
            if (Math.random() < 0.22) row.shrines.add(c);
          }
        }
      }
      if (r >= 2 && Math.random() < 0.22) {
        const c = Math.floor(Math.random() * COLS);
        if (!row.trees.has(c)) row.cakes.add(c);
      }
      return row;
    }

    const dir = Math.random() < 0.5 ? 1 : -1;
    const speed = (0.05 + Math.random() * 0.09) * (1 + Math.min(0.5, r / 200));
    let x = -RING_MARGIN + Math.random() * 200;
    while (x < RING_LENGTH - RING_MARGIN - 300) {
      const truck = Math.random() < 0.25;
      const w = truck ? TILE * 3 : TILE * 2;
      row.cars.push({
        x,
        w,
        v: dir * speed,
        color: CAR_COLORS[Math.floor(Math.random() * CAR_COLORS.length)],
        truck,
      });
      x += w + TILE * 3 + Math.random() * 220;
    }

    if (Math.random() < 0.1) row.cakes.add(Math.floor(Math.random() * COLS));

    if (Math.random() < 0.32) {
      row.zebraX = TILE * (1 + Math.floor(Math.random() * (COLS - 3)));
      if (Math.random() < 0.65) {
        row.babcia = this.makeBabcia(row.zebraX);
      } else {
        row.babciaTimer = 2000 + Math.random() * 5000;
      }
    }
    return row;
  }

  private rowTop(r: number): number {
    return GAME_HEIGHT - (r - this.cam + 1) * TILE;
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;

    ctx.fillStyle = '#8fce6a';
    ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);

    const bottom = Math.floor(this.cam) - 1;
    const top = Math.ceil(this.cam) + ROWS + 1;

    for (let r = bottom; r <= top; r++) {
      const row = this.rows.get(r);
      if (row) this.drawRowBase(row);
    }
    for (let r = top; r >= bottom; r--) {
      const row = this.rows.get(r);
      if (row) this.drawRowObjects(row);
    }

    this.drawPlayer();
    this.drawPops();

    if (this.flash > 0) {
      ctx.save();
      ctx.fillStyle = `rgba(200, 20, 20, ${Math.min(0.4, this.flash * 0.4)})`;
      ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
      ctx.restore();
    }
  }

  private drawRowBase(row: Row): void {
    const ctx = this.ctx;
    const y = this.rowTop(row.r);
    ctx.save();
    if (row.type === 'grass') {
      ctx.fillStyle = row.r % 2 === 0 ? '#8fce6a' : '#86c562';
      ctx.fillRect(0, y, GAME_WIDTH, TILE);
    } else {
      ctx.fillStyle = '#4a4d57';
      ctx.fillRect(0, y, GAME_WIDTH, TILE);
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      for (let x = 0; x < GAME_WIDTH; x += 40) ctx.fillRect(x + 6, y + TILE - 2, 22, 2);

      if (row.zebraX !== null) {
        ctx.fillStyle = '#f4f4f4';
        for (let i = 0; i < 6; i++) {
          ctx.fillRect(row.zebraX + 4 + i * 15, y + 3, 9, TILE - 6);
        }
      }
    }
    ctx.restore();
  }

  private drawRowObjects(row: Row): void {
    const y = this.rowTop(row.r);
    if (row.type === 'grass') {
      for (const c of row.trees) {
        if (row.shrines.has(c)) {
          this.drawShrine(c * TILE + TILE / 2, y + TILE / 2);
        } else {
          this.drawTree(c * TILE + TILE / 2, y + TILE / 2);
        }
      }
    }
    for (const c of row.cakes) {
      this.drawCake(c * TILE + TILE / 2, y + TILE / 2 + Math.sin(performance.now() / 250 + c) * 2);
    }
    if (row.type === 'road') {
      if (row.babcia) this.drawBabcia(row.babcia, y);
      for (const car of row.cars) this.drawCar(car, y);
    }
  }

  private drawTree(x: number, y: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.15)';
    ctx.beginPath();
    ctx.ellipse(x, y + 16, 16, 6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#7a4a22';
    ctx.fillRect(x - 4, y + 2, 8, 14);
    ctx.fillStyle = '#2f8a3e';
    ctx.beginPath();
    ctx.arc(x, y - 4, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#3aa34b';
    ctx.beginPath();
    ctx.arc(x - 5, y - 8, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawShrine(x: number, y: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.15)';
    ctx.beginPath();
    ctx.ellipse(x, y + 18, 15, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#7a4a22';
    ctx.fillRect(x - 3, y + 2, 6, 17);

    ctx.fillStyle = '#c99a5b';
    ctx.strokeStyle = '#6b4423';
    ctx.lineWidth = 1.5;
    ctx.fillRect(x - 11, y - 14, 22, 18);
    ctx.strokeRect(x - 11, y - 14, 22, 18);

    ctx.fillStyle = '#fff1a8';
    ctx.beginPath();
    ctx.roundRect(x - 6, y - 10, 12, 11, [6, 6, 1, 1]);
    ctx.fill();
    ctx.fillStyle = '#e8892b';
    ctx.beginPath();
    ctx.arc(x, y - 3, 2.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#a33a2a';
    ctx.beginPath();
    ctx.moveTo(x - 15, y - 13);
    ctx.lineTo(x, y - 25);
    ctx.lineTo(x + 15, y - 13);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#e8c34d';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y - 25);
    ctx.lineTo(x, y - 33);
    ctx.moveTo(x - 3.5, y - 30);
    ctx.lineTo(x + 3.5, y - 30);
    ctx.stroke();
    ctx.restore();
  }

  private drawCake(x: number, y: number): void {
    const ctx = this.ctx;
    const s = 26;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = 'rgba(0,0,0,0.15)';
    ctx.beginPath();
    ctx.ellipse(0, s * 0.5, s * 0.5, s * 0.14, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e3b978';
    ctx.fillRect(-s / 2, s * 0.1, s, s * 0.22);
    ctx.fillStyle = '#fff8e8';
    ctx.fillRect(-s / 2, -s * 0.16, s, s * 0.3);
    ctx.fillStyle = '#e8c48a';
    ctx.fillRect(-s / 2, -s * 0.42, s, s * 0.28);
    ctx.strokeStyle = 'rgba(120,80,30,0.4)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-s / 2, -s * 0.42, s, s * 0.84);
    ctx.restore();
  }

  private drawCar(car: Car, rowY: number): void {
    const ctx = this.ctx;
    const h = 34;
    const y0 = rowY + (TILE - h) / 2;
    const dir = car.v > 0 ? 1 : -1;
    const { x, w } = car;

    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.beginPath();
    ctx.roundRect(x + 2, y0 + 4, w, h, 8);
    ctx.fill();

    let cabX: number;
    let cabW: number;
    if (car.truck) {
      cabW = TILE * 1.1;
      cabX = dir > 0 ? x + w - cabW : x;
      ctx.fillStyle = '#d8d8d8';
      ctx.beginPath();
      ctx.roundRect(dir > 0 ? x : x + cabW - 4, y0, w - cabW + 4, h, 5);
      ctx.fill();
      ctx.strokeStyle = '#9a9a9a';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = car.color;
      ctx.beginPath();
      ctx.roundRect(cabX, y0, cabW, h, 8);
      ctx.fill();
    } else {
      cabW = w * 0.55;
      cabX = dir > 0 ? x + w * 0.35 : x + w * 0.1;
      ctx.fillStyle = car.color;
      ctx.beginPath();
      ctx.roundRect(x, y0, w, h, 9);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(car.truck ? cabX : x, y0, car.truck ? cabW : w, h, 8);
    ctx.stroke();

    ctx.fillStyle = 'rgba(200, 230, 255, 0.55)';
    ctx.beginPath();
    ctx.roundRect(cabX + 4, y0 + 4, cabW - 8, h - 8, 6);
    ctx.fill();

    ctx.fillStyle = '#ffe98a';
    const hx = dir > 0 ? x + w - 4 : x;
    ctx.fillRect(hx, y0 + 4, 4, 7);
    ctx.fillRect(hx, y0 + h - 11, 4, 7);

    this.drawDriver(cabX + cabW / 2, y0 + h / 2, 12);
    ctx.restore();
  }

  private drawDriver(cx: number, cy: number, r: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();

    if (this.hajtoLoaded && this.hajtoImage) {
      const img = this.hajtoImage;
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const sx = (img.naturalWidth - side) / 2;
      const sy = (img.naturalHeight - side) * 0.2;
      ctx.drawImage(img, sx, sy, side, side, cx - r, cy - r, r * 2, r * 2);
    } else {
      ctx.fillStyle = '#f0c49a';
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      ctx.fillStyle = '#5a4630';
      ctx.fillRect(cx - r, cy - r, r * 2, r * 0.5);
      ctx.fillStyle = 'rgba(70,60,50,0.45)';
      ctx.fillRect(cx - r, cy + r * 0.3, r * 2, r * 0.8);
      ctx.fillStyle = '#2b2118';
      ctx.beginPath();
      ctx.arc(cx - r * 0.35, cy - r * 0.05, r * 0.11, 0, Math.PI * 2);
      ctx.arc(cx + r * 0.35, cy - r * 0.05, r * 0.11, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#8a4a3a';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy + r * 0.35, r * 0.28, 0.1 * Math.PI, 0.9 * Math.PI);
      ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  private drawBabcia(b: Babcia, rowY: number): void {
    const ctx = this.ctx;
    const cy = rowY + TILE / 2;
    ctx.save();

    if (b.hit) {
      const t = Math.min(1, b.age / 1000);
      const x = b.x + b.flyDir * t * 150;
      const y = cy - Math.sin(t * Math.PI) * 60;
      ctx.globalAlpha = Math.max(0, 1 - t * t);
      ctx.translate(x, y);
      ctx.rotate(t * 10 * b.flyDir);
      this.drawBabciaBody(0);
      ctx.restore();
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.font = '16px serif';
      ctx.textAlign = 'center';
      ctx.fillText('💫', b.x, cy - 16 - t * 20);
      ctx.restore();
      return;
    }

    ctx.translate(b.x, cy);
    this.drawBabciaBody(b.vx > 0 ? 1 : -1);
    ctx.restore();
  }

  private drawBabciaBody(dir: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.beginPath();
    ctx.ellipse(0, 14, 11, 4, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#7a4a8a';
    ctx.beginPath();
    ctx.roundRect(-9, -2, 18, 17, 6);
    ctx.fill();
    ctx.fillStyle = '#b58ac4';
    ctx.fillRect(-9, 0, 18, 4);

    ctx.fillStyle = '#f0c49a';
    ctx.beginPath();
    ctx.arc(0, -8, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#d8d8d8';
    ctx.beginPath();
    ctx.arc(0, -15, 4.5, 0, Math.PI * 2);
    ctx.arc(0, -11, 7, Math.PI, 0);
    ctx.fill();

    ctx.fillStyle = '#2b2118';
    ctx.fillRect(-3, -8, 1.8, 1.8);
    ctx.fillRect(1.5, -8, 1.8, 1.8);

    ctx.strokeStyle = '#6b4423';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(dir * 11, 3);
    ctx.lineTo(dir * 11, 15);
    ctx.stroke();
  }

  private drawPlayer(): void {
    const ctx = this.ctx;
    const vr = this.visualRow();
    const x = this.visualCol() * TILE + TILE / 2;
    const hop = Math.sin(Math.PI * this.hopT) * 12;
    const y = this.rowTop(vr) + TILE / 2 - hop;
    const r = 15;

    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.beginPath();
    ctx.ellipse(x, this.rowTop(vr) + TILE / 2 + 16, 14, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#fbf6e8';
    ctx.strokeStyle = '#d8c98f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x - 12, y - 2, 24, 22, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#e8c34d';
    ctx.fillRect(x - 2, y + 2, 4, 14);
    ctx.fillRect(x - 6, y + 6, 12, 4);

    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y - 10, r, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    if (this.popeLoaded && this.popeImage) {
      const img = this.popeImage;
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const sx = (img.naturalWidth - side) / 2;
      const sy = (img.naturalHeight - side) / 2;
      ctx.drawImage(img, sx, sy, side, side, x - r, y - 10 - r, r * 2, r * 2);
    } else {
      ctx.fillStyle = '#ffe27a';
      ctx.fillRect(x - r, y - 10 - r, r * 2, r * 2);
    }
    ctx.restore();

    ctx.beginPath();
    ctx.arc(x, y - 10, r, 0, Math.PI * 2);
    ctx.strokeStyle = '#e8c34d';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#e8c34d';
    ctx.beginPath();
    ctx.moveTo(x, y - 10 - r - 6);
    ctx.lineTo(x - 4, y - 10 - r + 2);
    ctx.lineTo(x + 4, y - 10 - r + 2);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private drawPops(): void {
    const ctx = this.ctx;
    for (const p of this.pops) {
      const t = p.age / 800;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.fillStyle = p.color;
      ctx.strokeStyle = '#3a2a10';
      ctx.lineWidth = 3;
      ctx.font = 'bold 22px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      const y = this.rowTop(p.row) + TILE / 2 - 20 - t * 40;
      ctx.strokeText(p.text, p.x, y);
      ctx.fillText(p.text, p.x, y);
      ctx.restore();
    }
  }
}
