import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  ViewChild,
  computed,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';

type Kind = 'cake' | 'golden' | 'cross';

interface Item {
  kind: Kind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  rot: number;
  vrot: number;
  sliced: boolean;
}

interface Half {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  rot: number;
  vrot: number;
  side: 1 | -1;
  golden: boolean;
  cutAngle: number;
  age: number;
}

interface Splat {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  size: number;
  color: string;
}

interface TrailPoint {
  x: number;
  y: number;
  age: number;
}

interface Pop {
  x: number;
  y: number;
  age: number;
  text: string;
  color: string;
}

const GAME_WIDTH = 480;
const GAME_HEIGHT = 640;
const GRAVITY = 0.0009;
const ITEM_RADIUS = 30;
const MAX_LIVES = 3;
const TRAIL_LIFE_MS = 180;
const BEST_KEY = 'tnacyKremowkarzBest';

@Component({
  selector: 'app-tnacy-kremowkarz',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './tnacy-kremowkarz.html',
  styleUrl: './tnacy-kremowkarz.scss',
})
export class TnacyKremowkarzGame implements AfterViewInit, OnDestroy {
  @ViewChild('gameCanvas') private canvasRef!: ElementRef<HTMLCanvasElement>;

  protected readonly gameState = signal<'start' | 'playing' | 'over'>('start');
  protected readonly score = signal(0);
  protected readonly lives = signal(MAX_LIVES);
  protected readonly best = signal(Number(localStorage.getItem(BEST_KEY)) || 0);
  protected readonly overReason = signal('');
  protected readonly hearts = computed(() => '❤️'.repeat(this.lives()) + '🖤'.repeat(MAX_LIVES - this.lives()));

  private ctx!: CanvasRenderingContext2D;
  private rafId = 0;
  private lastTimestamp = 0;
  private spawnCooldown = 0;

  private items: Item[] = [];
  private halves: Half[] = [];
  private splats: Splat[] = [];
  private trail: TrailPoint[] = [];
  private pops: Pop[] = [];
  private flash = 0;

  private pressed = false;
  private lastPoint: { x: number; y: number } | null = null;
  private swipeSlices = 0;

  private audioCtx?: AudioContext;

  ngAfterViewInit(): void {
    const canvas = this.canvasRef.nativeElement;
    canvas.width = GAME_WIDTH;
    canvas.height = GAME_HEIGHT;
    this.ctx = canvas.getContext('2d')!;
    this.render();
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.rafId);
  }

  protected startGame(): void {
    this.score.set(0);
    this.lives.set(MAX_LIVES);
    this.overReason.set('');
    this.items = [];
    this.halves = [];
    this.splats = [];
    this.trail = [];
    this.pops = [];
    this.flash = 0;
    this.spawnCooldown = 400;
    this.pressed = false;
    this.lastPoint = null;
    this.swipeSlices = 0;
    this.gameState.set('playing');
    this.ensureAudio();

    this.lastTimestamp = performance.now();
    cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(this.loop);
  }

  protected onPointerDown(event: PointerEvent): void {
    event.preventDefault();
    if (this.gameState() !== 'playing') return;
    this.canvasRef.nativeElement.setPointerCapture(event.pointerId);
    this.pressed = true;
    this.swipeSlices = 0;
    this.lastPoint = this.toCanvas(event);
    this.trail.push({ ...this.lastPoint, age: 0 });
  }

  protected onPointerMove(event: PointerEvent): void {
    if (!this.pressed || this.gameState() !== 'playing') return;
    const p = this.toCanvas(event);
    const from = this.lastPoint ?? p;
    this.trail.push({ ...p, age: 0 });
    this.sliceAlong(from, p);
    this.lastPoint = p;
  }

  protected onPointerUp(): void {
    if (!this.pressed) return;
    this.pressed = false;
    this.lastPoint = null;
    if (this.swipeSlices >= 3 && this.gameState() === 'playing') {
      const bonus = this.swipeSlices;
      this.score.update((s) => s + bonus);
      this.pops.push({ x: GAME_WIDTH / 2, y: GAME_HEIGHT / 2, age: 0, text: `KOMBO x${bonus}! +${bonus}`, color: '#ffd75e' });
    }
    this.swipeSlices = 0;
  }

  private toCanvas(event: PointerEvent): { x: number; y: number } {
    const rect = this.canvasRef.nativeElement.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) * GAME_WIDTH) / rect.width,
      y: ((event.clientY - rect.top) * GAME_HEIGHT) / rect.height,
    };
  }

  private sliceAlong(a: { x: number; y: number }, b: { x: number; y: number }): void {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    if (len2 < 1) return;
    const angle = Math.atan2(dy, dx);

    for (const item of this.items) {
      if (item.sliced) continue;
      const t = Math.max(0, Math.min(1, ((item.x - a.x) * dx + (item.y - a.y) * dy) / len2));
      const px = a.x + dx * t;
      const py = a.y + dy * t;
      if (Math.hypot(item.x - px, item.y - py) > item.r * 0.9) continue;

      item.sliced = true;
      if (item.kind === 'cross') {
        this.hitCross(item);
        return;
      }
      this.sliceCake(item, angle);
    }
  }

  private sliceCake(item: Item, angle: number): void {
    const golden = item.kind === 'golden';
    const nx = -Math.sin(angle);
    const ny = Math.cos(angle);
    for (const side of [-1, 1] as const) {
      this.halves.push({
        x: item.x,
        y: item.y,
        vx: item.vx + nx * side * 0.14,
        vy: item.vy + ny * side * 0.14 - 0.1,
        r: item.r,
        rot: item.rot,
        vrot: item.vrot + side * 0.004,
        side,
        golden,
        cutAngle: angle,
        age: 0,
      });
    }

    const colors = golden ? ['#ffe27a', '#fff3cf', '#e8a800'] : ['#fff8e8', '#e8c48a', '#f2d97a'];
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2;
      const speed = 0.1 + Math.random() * 0.25;
      this.splats.push({
        x: item.x,
        y: item.y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed - 0.1,
        age: 0,
        size: 3 + Math.random() * 5,
        color: colors[i % colors.length],
      });
    }

    const gained = golden ? 5 : 1;
    this.score.update((s) => s + gained);
    this.swipeSlices++;
    this.pops.push({ x: item.x, y: item.y - 20, age: 0, text: `+${gained}`, color: golden ? '#ffd75e' : '#fff' });
    this.playSliceSound(golden);
  }

  private hitCross(item: Item): void {
    this.flash = 1;
    this.pops.push({ x: item.x, y: item.y, age: 0, text: '💥', color: '#fff' });
    this.endGame('Przeciąłeś odwrócony krzyż diabła!');
  }

  private endGame(reason: string): void {
    this.overReason.set(reason);
    this.gameState.set('over');
    this.pressed = false;
    cancelAnimationFrame(this.rafId);
    if (this.score() > this.best()) {
      this.best.set(this.score());
      localStorage.setItem(BEST_KEY, String(this.score()));
    }
    this.render();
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
    const level = Math.min(10, Math.floor(this.score() / 12));

    this.spawnCooldown -= dt;
    if (this.spawnCooldown <= 0) {
      this.spawnCooldown = Math.max(550, 1250 - level * 70);
      this.spawnWave(level);
    }

    for (const it of this.items) {
      it.vy += GRAVITY * dt;
      it.x += it.vx * dt;
      it.y += it.vy * dt;
      it.rot += it.vrot * dt;
    }

    for (const h of this.halves) {
      h.vy += GRAVITY * dt;
      h.x += h.vx * dt;
      h.y += h.vy * dt;
      h.rot += h.vrot * dt;
      h.age += dt;
    }
    this.halves = this.halves.filter((h) => h.y - h.r < GAME_HEIGHT + 40);

    for (const s of this.splats) {
      s.vy += GRAVITY * 0.8 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.age += dt;
    }
    this.splats = this.splats.filter((s) => s.age < 700);

    for (const t of this.trail) t.age += dt;
    this.trail = this.trail.filter((t) => t.age < TRAIL_LIFE_MS);

    for (const p of this.pops) p.age += dt;
    this.pops = this.pops.filter((p) => p.age < 800);

    let missed = 0;
    this.items = this.items.filter((it) => {
      if (it.sliced) return false;
      if (it.vy > 0 && it.y - it.r > GAME_HEIGHT) {
        if (it.kind === 'cake') missed++;
        return false;
      }
      return true;
    });

    if (missed > 0) {
      this.lives.update((l) => Math.max(0, l - missed));
      this.flash = 0.5;
      if (this.lives() === 0) {
        this.endGame('Uciekły wszystkie kremówki!');
        return;
      }
    }
    this.flash = Math.max(0, this.flash - dt / 400);
  }

  private spawnWave(level: number): void {
    const count = 1 + Math.floor(Math.random() * (2 + level / 3));
    const crossChance = 0.12 + level * 0.015;
    for (let i = 0; i < count; i++) {
      const x = 70 + Math.random() * (GAME_WIDTH - 140);
      const vy = -(0.88 + Math.random() * 0.2);
      const towardCenter = (GAME_WIDTH / 2 - x) * (0.0003 + Math.random() * 0.0004);
      const roll = Math.random();
      const kind: Kind = roll < crossChance ? 'cross' : roll < crossChance + 0.07 ? 'golden' : 'cake';
      this.items.push({
        kind,
        x,
        y: GAME_HEIGHT + ITEM_RADIUS,
        vx: towardCenter + (Math.random() - 0.5) * 0.06,
        vy,
        r: ITEM_RADIUS,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.008,
        sliced: false,
      });
    }
  }

  private ensureAudio(): AudioContext | undefined {
    if (!window.AudioContext) return undefined;
    if (!this.audioCtx) this.audioCtx = new AudioContext();
    if (this.audioCtx.state === 'suspended') this.audioCtx.resume();
    return this.audioCtx;
  }

  private playSliceSound(golden: boolean): void {
    const ctx = this.ensureAudio();
    if (!ctx) return;
    const now = ctx.currentTime;
    const size = Math.floor(ctx.sampleRate * 0.1);
    const buffer = ctx.createBuffer(1, size, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < size; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / size);
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = golden ? 3200 : 1800;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.35, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    noise.connect(filter).connect(gain).connect(ctx.destination);
    noise.start(now);
    noise.stop(now + 0.11);
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const sky = ctx.createLinearGradient(0, 0, 0, GAME_HEIGHT);
    sky.addColorStop(0, '#7ec3ff');
    sky.addColorStop(0.75, '#cdeaff');
    sky.addColorStop(1, '#eaf8ff');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);

    this.drawClouds();

    for (const h of this.halves) this.drawHalf(h);
    for (const it of this.items) this.drawItem(it);
    this.drawSplats();
    this.drawTrail();
    this.drawPops();

    if (this.flash > 0) {
      ctx.save();
      ctx.fillStyle = `rgba(200, 20, 20, ${Math.min(0.4, this.flash * 0.4)})`;
      ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
      ctx.restore();
    }
  }

  private drawClouds(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    const clouds: [number, number][] = [
      [80, 90],
      [260, 60],
      [380, 150],
      [160, 260],
    ];
    for (const [cx, cy] of clouds) {
      ctx.beginPath();
      ctx.arc(cx, cy, 16, 0, Math.PI * 2);
      ctx.arc(cx + 18, cy - 7, 20, 0, Math.PI * 2);
      ctx.arc(cx + 38, cy, 16, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawItem(it: Item): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(it.x, it.y);
    ctx.rotate(it.rot);
    if (it.kind === 'cross') {
      this.drawCross(it.r);
    } else {
      this.drawCake(it.r, it.kind === 'golden');
    }
    ctx.restore();
  }

  private drawHalf(h: Half): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(h.x, h.y);
    ctx.rotate(h.cutAngle);
    ctx.beginPath();
    ctx.rect(-h.r * 2, h.side < 0 ? -h.r * 2 : 0, h.r * 4, h.r * 2);
    ctx.clip();
    ctx.rotate(h.rot - h.cutAngle);
    this.drawCake(h.r, h.golden);
    ctx.restore();
  }

  private drawCake(r: number, golden: boolean): void {
    const ctx = this.ctx;
    const s = r * 2;
    ctx.save();
    if (golden) {
      ctx.shadowColor = 'rgba(255, 215, 0, 0.9)';
      ctx.shadowBlur = 16;
    }

    ctx.fillStyle = golden ? '#d9a300' : '#e3b978';
    ctx.fillRect(-s / 2, s * 0.1, s, s * 0.22);
    ctx.fillStyle = golden ? '#fff3b0' : '#fff8e8';
    ctx.fillRect(-s / 2, -s * 0.16, s, s * 0.3);
    ctx.fillStyle = golden ? '#ffcf33' : '#e8c48a';
    ctx.fillRect(-s / 2, -s * 0.42, s, s * 0.28);

    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.arc(i * (s / 6), -s * 0.32, s * 0.035, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.strokeStyle = 'rgba(120,80,30,0.45)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(-s / 2, -s * 0.42, s, s * 0.84);
    ctx.restore();
  }

  private drawCross(r: number): void {
    const ctx = this.ctx;
    const h = r * 1.25;
    const beamW = r * 0.55;
    const barW = r * 1.6;
    const barH = r * 0.5;
    const barY = h * 0.22;

    ctx.save();
    ctx.shadowColor = 'rgba(255, 30, 30, 0.8)';
    ctx.shadowBlur = 14;

    const grad = ctx.createLinearGradient(-beamW / 2, 0, beamW / 2, 0);
    grad.addColorStop(0, '#2a0808');
    grad.addColorStop(0.5, '#8a2020');
    grad.addColorStop(1, '#2a0808');
    ctx.fillStyle = grad;
    ctx.strokeStyle = '#160303';
    ctx.lineWidth = 2;

    ctx.fillRect(-beamW / 2, -h, beamW, h * 2);
    ctx.strokeRect(-beamW / 2, -h, beamW, h * 2);
    ctx.fillRect(-barW / 2, barY - barH / 2, barW, barH);
    ctx.strokeRect(-barW / 2, barY - barH / 2, barW, barH);
    ctx.restore();
  }

  private drawSplats(): void {
    const ctx = this.ctx;
    for (const s of this.splats) {
      const t = s.age / 700;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.size * (1 - t * 0.5), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawTrail(): void {
    if (this.trail.length < 2) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.shadowColor = 'rgba(255, 215, 0, 0.9)';
    ctx.shadowBlur = 10;
    for (let i = 1; i < this.trail.length; i++) {
      const a = this.trail[i - 1];
      const b = this.trail[i];
      const life = 1 - b.age / TRAIL_LIFE_MS;
      ctx.strokeStyle = `rgba(255, 255, 255, ${Math.max(0, life)})`;
      ctx.lineWidth = 2 + 7 * Math.max(0, life);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawPops(): void {
    const ctx = this.ctx;
    for (const p of this.pops) {
      const t = p.age / 800;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.fillStyle = p.color;
      ctx.strokeStyle = '#5a3a10';
      ctx.lineWidth = 3;
      ctx.font = 'bold 26px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeText(p.text, p.x, p.y - t * 40);
      ctx.fillText(p.text, p.x, p.y - t * 40);
      ctx.restore();
    }
  }
}
