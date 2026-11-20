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
import { invadersSfx } from '../../sfx';

interface Bullet {
  x: number;
  y: number;
}

interface Pop {
  x: number;
  y: number;
  age: number;
  text: string;
}

const GAME_WIDTH = 480;
const GAME_HEIGHT = 640;
const PLAYER_Y = GAME_HEIGHT - 70;
const PLAYER_W = 64;
const PLAYER_SPEED = 0.36;
const COLS = 7;
const ROWS = 4;
const CELL_W = 52;
const CELL_H = 44;
const ENEMY_R = 18;
const FIRE_COOLDOWN = 340;
const MAX_LIVES = 3;
const WIN_SCORE = 2137;
const POINTS_MIN = 21;
const POINTS_MAX = 100;
const BEST_KEY = 'popeInvadersBest';

@Component({
  selector: 'app-pope-invaders',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './pope-invaders.html',
  styleUrl: './pope-invaders.scss',
})
export class PopeInvadersGame implements AfterViewInit, OnDestroy {
  @ViewChild('gameCanvas') private canvasRef!: ElementRef<HTMLCanvasElement>;

  protected readonly gameState = signal<'start' | 'playing' | 'over' | 'won'>('start');
  protected readonly score = signal(0);
  protected readonly lives = signal(MAX_LIVES);
  protected readonly wave = signal(1);
  protected readonly best = signal(Number(localStorage.getItem(BEST_KEY)) || 0);
  protected readonly winScore = WIN_SCORE;
  protected readonly hearts = computed(() => '❤️'.repeat(this.lives()) + '🖤'.repeat(MAX_LIVES - this.lives()));
  protected readonly overReason = signal('');

  private ctx!: CanvasRenderingContext2D;
  private rafId = 0;
  private lastTimestamp = 0;

  private popeImage?: HTMLImageElement;
  private popeLoaded = false;

  private playerX = GAME_WIDTH / 2;
  private targetX: number | null = null;
  private keys = new Set<string>();
  private pointerDown = false;
  private fireCooldown = 0;
  private invulnerable = 0;

  private alive: boolean[] = [];
  private gx = 20;
  private gy = 60;
  private dir = 1;
  private enemyShotCooldown = 1500;
  private bullets: Bullet[] = [];
  private enemyBullets: Bullet[] = [];
  private pops: Pop[] = [];
  private flash = 0;

  ngAfterViewInit(): void {
    const canvas = this.canvasRef.nativeElement;
    canvas.width = GAME_WIDTH;
    canvas.height = GAME_HEIGHT;
    this.ctx = canvas.getContext('2d')!;

    const img = new Image();
    img.onload = () => {
      this.popeLoaded = true;
      this.render();
    };
    img.src = 'pope.png';
    this.popeImage = img;

    this.spawnWave();
    this.render();
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.rafId);
  }

  protected startGame(): void {
    this.score.set(0);
    this.lives.set(MAX_LIVES);
    this.wave.set(1);
    this.overReason.set('');
    this.playerX = GAME_WIDTH / 2;
    this.targetX = null;
    this.bullets = [];
    this.enemyBullets = [];
    this.pops = [];
    this.fireCooldown = 0;
    this.invulnerable = 0;
    this.flash = 0;
    this.spawnWave();
    this.gameState.set('playing');
    this.lastTimestamp = performance.now();
    cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(this.loop);
  }

  private spawnWave(): void {
    this.alive = Array(COLS * ROWS).fill(true);
    this.gx = 20;
    this.gy = 60;
    this.dir = 1;
    this.enemyShotCooldown = 1200;
    this.enemyBullets = [];
  }

  @HostListener('window:keydown', ['$event'])
  protected onKeyDown(event: KeyboardEvent): void {
    const key = event.key.toLowerCase();
    if (!['arrowleft', 'arrowright', 'a', 'd', ' '].includes(key)) return;
    event.preventDefault();
    this.keys.add(key);
    this.targetX = null;
  }

  @HostListener('window:keyup', ['$event'])
  protected onKeyUp(event: KeyboardEvent): void {
    this.keys.delete(event.key.toLowerCase());
  }

  protected onPointerDown(event: PointerEvent): void {
    event.preventDefault();
    this.pointerDown = true;
    this.targetX = this.toCanvasX(event);
  }

  protected onPointerMove(event: PointerEvent): void {
    if (this.pointerDown) this.targetX = this.toCanvasX(event);
  }

  protected onPointerUp(): void {
    this.pointerDown = false;
  }

  private toCanvasX(event: PointerEvent): number {
    const rect = this.canvasRef.nativeElement.getBoundingClientRect();
    return ((event.clientX - rect.left) * GAME_WIDTH) / rect.width;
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
    const half = PLAYER_W / 2;
    if (this.keys.has('arrowleft') || this.keys.has('a')) this.playerX -= PLAYER_SPEED * dt;
    if (this.keys.has('arrowright') || this.keys.has('d')) this.playerX += PLAYER_SPEED * dt;
    if (this.targetX !== null) {
      const diff = this.targetX - this.playerX;
      this.playerX += Math.sign(diff) * Math.min(Math.abs(diff), PLAYER_SPEED * 1.3 * dt);
    }
    this.playerX = Math.max(half, Math.min(GAME_WIDTH - half, this.playerX));

    this.fireCooldown -= dt;
    if ((this.keys.has(' ') || this.pointerDown) && this.fireCooldown <= 0) {
      this.fireCooldown = FIRE_COOLDOWN;
      this.bullets.push({ x: this.playerX, y: PLAYER_Y - 20 });
      invadersSfx.shoot();
    }

    const aliveCount = this.alive.filter(Boolean).length;
    const speed = (0.04 + (1 - aliveCount / (COLS * ROWS)) * 0.12 + this.wave() * 0.012) * dt;
    this.gx += this.dir * speed;
    const minX = this.leftmost();
    const maxX = this.rightmost();
    if ((this.dir > 0 && this.gx + maxX * CELL_W + ENEMY_R > GAME_WIDTH - 8) || (this.dir < 0 && this.gx + minX * CELL_W - ENEMY_R < 8)) {
      this.dir = -this.dir;
      this.gy += 18;
    }

    this.enemyShotCooldown -= dt;
    if (this.enemyShotCooldown <= 0 && aliveCount > 0) {
      this.enemyShotCooldown = Math.max(450, 1300 - this.wave() * 110) * (0.6 + Math.random() * 0.8);
      this.enemyShoot();
    }

    for (const b of this.bullets) b.y -= 0.7 * dt;
    this.bullets = this.bullets.filter((b) => b.y > -20);
    for (const b of this.enemyBullets) b.y += (0.26 + this.wave() * 0.015) * dt;
    this.enemyBullets = this.enemyBullets.filter((b) => b.y < GAME_HEIGHT + 20);

    this.hitEnemies();
    this.hitPlayer(dt);

    for (const p of this.pops) p.age += dt;
    this.pops = this.pops.filter((p) => p.age < 800);
    this.flash = Math.max(0, this.flash - dt / 400);

    if (this.score() >= WIN_SCORE) {
      this.finish('won');
      return;
    }

    if (this.alive.every((a) => !a)) {
      this.wave.update((w) => w + 1);
      invadersSfx.wave();
      this.spawnWave();
      this.bullets = [];
      return;
    }

    if (this.lowestEnemyY() > PLAYER_Y - 30) {
      this.finish('over', 'Diabełki dotarły do papamobilu!');
    }
  }

  private leftmost(): number {
    for (let c = 0; c < COLS; c++) if (this.columnAlive(c)) return c;
    return 0;
  }

  private rightmost(): number {
    for (let c = COLS - 1; c >= 0; c--) if (this.columnAlive(c)) return c;
    return COLS - 1;
  }

  private columnAlive(c: number): boolean {
    for (let r = 0; r < ROWS; r++) if (this.alive[r * COLS + c]) return true;
    return false;
  }

  private lowestEnemyY(): number {
    for (let r = ROWS - 1; r >= 0; r--) {
      for (let c = 0; c < COLS; c++) {
        if (this.alive[r * COLS + c]) return this.gy + r * CELL_H + ENEMY_R;
      }
    }
    return 0;
  }

  private enemyShoot(): void {
    const shooters: number[] = [];
    for (let c = 0; c < COLS; c++) {
      for (let r = ROWS - 1; r >= 0; r--) {
        if (this.alive[r * COLS + c]) {
          shooters.push(r * COLS + c);
          break;
        }
      }
    }
    const idx = shooters[Math.floor(Math.random() * shooters.length)];
    const r = Math.floor(idx / COLS);
    const c = idx % COLS;
    this.enemyBullets.push({ x: this.gx + c * CELL_W, y: this.gy + r * CELL_H + ENEMY_R });
  }

  private hitEnemies(): void {
    for (const b of this.bullets) {
      for (let i = 0; i < this.alive.length; i++) {
        if (!this.alive[i]) continue;
        const ex = this.gx + (i % COLS) * CELL_W;
        const ey = this.gy + Math.floor(i / COLS) * CELL_H;
        if (Math.hypot(b.x - ex, b.y - ey) < ENEMY_R + 6) {
          this.alive[i] = false;
          b.y = -100;
          const gained = POINTS_MIN + Math.floor(Math.random() * (POINTS_MAX - POINTS_MIN + 1));
          this.score.update((s) => s + gained);
          this.pops.push({ x: ex, y: ey, age: 0, text: `+${gained}` });
          invadersSfx.hit();
          break;
        }
      }
    }
  }

  private hitPlayer(dt: number): void {
    this.invulnerable = Math.max(0, this.invulnerable - dt);
    if (this.invulnerable > 0) return;
    for (const b of this.enemyBullets) {
      if (Math.abs(b.x - this.playerX) < PLAYER_W / 2 && b.y > PLAYER_Y - 18 && b.y < PLAYER_Y + 24) {
        b.y = GAME_HEIGHT + 100;
        this.lives.update((l) => l - 1);
        invadersSfx.hurt();
        this.flash = 1;
        this.invulnerable = 1200;
        if (this.lives() <= 0) this.finish('over', 'Diabełki trafiły papamobil trzy razy!');
        return;
      }
    }
  }

  private finish(state: 'over' | 'won', reason = ''): void {
    this.overReason.set(reason);
    this.gameState.set(state);
    cancelAnimationFrame(this.rafId);
    if (state === 'won') invadersSfx.win();
    else invadersSfx.lose();
    if (this.score() > this.best()) {
      this.best.set(this.score());
      localStorage.setItem(BEST_KEY, String(this.score()));
    }
    this.render();
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const sky = ctx.createLinearGradient(0, 0, 0, GAME_HEIGHT);
    sky.addColorStop(0, '#1d2250');
    sky.addColorStop(1, '#5b4a8a');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);

    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    for (let i = 0; i < 40; i++) {
      ctx.fillRect((i * 97) % GAME_WIDTH, (i * 53) % (GAME_HEIGHT - 80), 2, 2);
    }

    ctx.fillStyle = '#4a4d57';
    ctx.fillRect(0, GAME_HEIGHT - 34, GAME_WIDTH, 34);

    for (let i = 0; i < this.alive.length; i++) {
      if (this.alive[i]) {
        this.drawDevil(this.gx + (i % COLS) * CELL_W, this.gy + Math.floor(i / COLS) * CELL_H);
      }
    }

    for (const b of this.bullets) this.drawCake(b.x, b.y);
    for (const b of this.enemyBullets) this.drawPitchfork(b.x, b.y);
    this.drawPlayer();
    this.drawPops();

    if (this.flash > 0) {
      ctx.save();
      ctx.fillStyle = `rgba(200, 20, 20, ${Math.min(0.35, this.flash * 0.35)})`;
      ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
      ctx.restore();
    }
  }

  private drawDevil(x: number, y: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = '#c0392b';
    ctx.beginPath();
    ctx.arc(0, 0, ENEMY_R, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-13, -8);
    ctx.lineTo(-9, -22);
    ctx.lineTo(-3, -12);
    ctx.moveTo(13, -8);
    ctx.lineTo(9, -22);
    ctx.lineTo(3, -12);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(-6, -2, 3.5, 0, Math.PI * 2);
    ctx.arc(6, -2, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2b0808';
    ctx.beginPath();
    ctx.arc(-6, -1.5, 1.6, 0, Math.PI * 2);
    ctx.arc(6, -1.5, 1.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#2b0808';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 8, 6, 1.15 * Math.PI, 1.85 * Math.PI);
    ctx.stroke();
    ctx.restore();
  }

  private drawCake(x: number, y: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = '#e3b978';
    ctx.fillRect(-7, 1, 14, 5);
    ctx.fillStyle = '#fff8e8';
    ctx.fillRect(-7, -4, 14, 6);
    ctx.fillStyle = '#e8c48a';
    ctx.fillRect(-7, -9, 14, 5);
    ctx.restore();
  }

  private drawPitchfork(x: number, y: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = '#ff6a3d';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x, y - 10);
    ctx.lineTo(x, y + 10);
    ctx.moveTo(x - 6, y - 4);
    ctx.lineTo(x - 6, y - 12);
    ctx.moveTo(x + 6, y - 4);
    ctx.lineTo(x + 6, y - 12);
    ctx.moveTo(x - 6, y - 4);
    ctx.lineTo(x + 6, y - 4);
    ctx.stroke();
    ctx.restore();
  }

  private drawPlayer(): void {
    if (this.invulnerable > 0 && Math.floor(this.invulnerable / 100) % 2 === 0) return;
    const ctx = this.ctx;
    const x = this.playerX;
    const y = PLAYER_Y;
    ctx.save();
    ctx.translate(x, y);

    ctx.fillStyle = '#f6f1e4';
    ctx.strokeStyle = '#d8c98f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-PLAYER_W / 2, -2, PLAYER_W, 24, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#2b2b2b';
    ctx.beginPath();
    ctx.arc(-18, 22, 7, 0, Math.PI * 2);
    ctx.arc(18, 22, 7, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(190, 225, 255, 0.6)';
    ctx.beginPath();
    ctx.roundRect(-22, -22, 44, 22, 8);
    ctx.fill();
    ctx.strokeStyle = '#e8c34d';
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.arc(0, -11, 11, 0, Math.PI * 2);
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
        -11,
        -22,
        22,
        22,
      );
    } else {
      ctx.fillStyle = '#ffe27a';
      ctx.fillRect(-11, -22, 22, 22);
    }
    ctx.restore();
    ctx.restore();
  }

  private drawPops(): void {
    const ctx = this.ctx;
    for (const p of this.pops) {
      const t = p.age / 800;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.fillStyle = '#fff3cf';
      ctx.strokeStyle = '#5a3a10';
      ctx.lineWidth = 3;
      ctx.font = 'bold 20px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeText(p.text, p.x, p.y - t * 36);
      ctx.fillText(p.text, p.x, p.y - t * 36);
      ctx.restore();
    }
  }
}
