import {
  AfterViewInit,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  ViewChild,
  computed,
  inject,
  signal,
} from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';

interface Obstacle {
  x: number;
  gapTop: number;
  gapBottom: number;
  scored: boolean;
}

interface ScorePop {
  x: number;
  y: number;
  age: number;
  points: number;
}

const GAME_WIDTH = 480;
const GAME_HEIGHT = 640;

const BIRD_X = GAME_WIDTH * 0.28;
const BIRD_RADIUS = 24;

const GRAVITY = 0.0022;
const FLAP_VELOCITY = -0.58;
const MAX_FALL_SPEED = 0.62;

const BASE_PIPE_SPEED = 0.16;
const GAP_HEIGHT = 190;
const GAP_MARGIN = 60;
const PIPE_INTERVAL_MS = 1550;
const BAR_WIDTH = 32;
const CROSS_WIDTH = 84;
const CROSS_HEIGHT = 30;
const LAVA_HEIGHT = 18;

const KREMOWKA_MIN_POINTS = 21;
const KREMOWKA_MAX_POINTS = 100;
const WIN_SCORE = 2137;

const BEST_SCORE_KEY = 'flappyPapaBest';
const YOUTUBE_VIDEO_ID = 'mqD7ugPFWq8';

@Component({
  selector: 'app-flappy-papa',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './flappy-papa.html',
  styleUrl: './flappy-papa.scss',
})
export class FlappyPapaGame implements AfterViewInit, OnDestroy {
  @ViewChild('gameCanvas') private canvasRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('musicFrame') private musicFrameRef!: ElementRef<HTMLIFrameElement>;

  private readonly sanitizer = inject(DomSanitizer);

  protected readonly gameState = signal<'start' | 'playing' | 'over' | 'won'>('start');
  protected readonly score = signal(0);
  protected readonly eatenCount = signal(0);
  protected readonly best = signal(Number(localStorage.getItem(BEST_SCORE_KEY)) || 0);
  protected readonly winScore = WIN_SCORE;
  protected readonly progressPct = computed(() => Math.min(100, (this.score() / WIN_SCORE) * 100));
  protected readonly musicOn = signal(true);

  protected readonly musicLink = `https://www.youtube.com/watch?v=${YOUTUBE_VIDEO_ID}`;
  protected readonly musicEmbedUrl: SafeResourceUrl = this.sanitizer.bypassSecurityTrustResourceUrl(
    `https://www.youtube.com/embed/${YOUTUBE_VIDEO_ID}?enablejsapi=1&playlist=${YOUTUBE_VIDEO_ID}&loop=1&controls=0&rel=0`,
  );

  private ctx!: CanvasRenderingContext2D;
  private popeImage?: HTMLImageElement;
  private popeImageLoaded = false;

  private rafId = 0;
  private lastTimestamp = 0;

  private birdY = GAME_HEIGHT / 2;
  private birdVelocity = 0;

  private obstacles: Obstacle[] = [];
  private spawnCooldown = 0;
  private pipeSpeed = BASE_PIPE_SPEED;
  private pops: ScorePop[] = [];
  private lavaOffset = 0;
  private passedCount = 0;

  ngAfterViewInit(): void {
    const canvas = this.canvasRef.nativeElement;
    canvas.width = GAME_WIDTH;
    canvas.height = GAME_HEIGHT;
    this.ctx = canvas.getContext('2d')!;

    const img = new Image();
    img.onload = () => {
      this.popeImageLoaded = true;
      this.render();
    };
    img.onerror = () => {
      console.warn('[Flappy Papa] Nie znaleziono public/pope.png — użyto rysowanej zastępczej twarzy.');
      this.render();
    };
    img.src = 'pope.png';
    this.popeImage = img;

    this.render();
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.rafId);
  }

  protected startGame(): void {
    this.score.set(0);
    this.eatenCount.set(0);
    this.birdY = GAME_HEIGHT / 2;
    this.birdVelocity = FLAP_VELOCITY * 0.7;
    this.obstacles = [];
    this.pops = [];
    this.spawnCooldown = 500;
    this.pipeSpeed = BASE_PIPE_SPEED;
    this.passedCount = 0;
    this.gameState.set('playing');

    if (this.musicOn()) {
      this.sendMusicCommand('playVideo');
    }

    this.lastTimestamp = performance.now();
    cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(this.loop);
  }

  protected toggleMusic(): void {
    this.musicOn.update((v) => !v);
    if (this.musicOn()) {
      this.sendMusicCommand('playVideo');
    } else {
      this.sendMusicCommand('pauseVideo');
    }
  }

  private sendMusicCommand(func: 'playVideo' | 'pauseVideo'): void {
    const frame = this.musicFrameRef?.nativeElement;
    frame?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args: [] }), '*');
  }

  protected onInteract(event: Event): void {
    event.preventDefault();
    if (this.gameState() === 'start') {
      this.startGame();
    } else if (this.gameState() === 'playing') {
      this.birdVelocity = FLAP_VELOCITY;
    }
  }

  @HostListener('window:keydown', ['$event'])
  protected onKeyDown(event: KeyboardEvent): void {
    if (event.key !== ' ' && event.key !== 'ArrowUp' && event.key.toLowerCase() !== 'w') return;
    event.preventDefault();
    if (this.gameState() === 'start') {
      this.startGame();
    } else if (this.gameState() === 'playing') {
      this.birdVelocity = FLAP_VELOCITY;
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
    this.lavaOffset = (this.lavaOffset + dt * 0.12) % 28;

    this.birdVelocity = Math.min(this.birdVelocity + GRAVITY * dt, MAX_FALL_SPEED);
    this.birdY += this.birdVelocity * dt;

    if (this.birdY - BIRD_RADIUS < 0) {
      this.birdY = BIRD_RADIUS;
      this.birdVelocity = Math.max(this.birdVelocity, 0);
    }

    this.pipeSpeed = Math.min(BASE_PIPE_SPEED + this.passedCount * 0.0015, 0.34);

    this.spawnCooldown -= dt;
    if (this.spawnCooldown <= 0) {
      this.spawnCooldown = PIPE_INTERVAL_MS;
      this.spawnObstacle();
    }

    for (const o of this.obstacles) {
      o.x -= this.pipeSpeed * dt;
    }
    this.obstacles = this.obstacles.filter((o) => o.x > -CROSS_WIDTH);

    for (const o of this.obstacles) {
      if (!o.scored && o.x < BIRD_X - BIRD_RADIUS) {
        o.scored = true;
        this.passedCount++;
        const gained =
          KREMOWKA_MIN_POINTS + Math.floor(Math.random() * (KREMOWKA_MAX_POINTS - KREMOWKA_MIN_POINTS + 1));
        this.score.update((s) => s + gained);
        this.eatenCount.update((n) => n + 1);
        this.pops.push({ x: o.x, y: (o.gapTop + o.gapBottom) / 2, age: 0, points: gained });
      }
    }

    for (const p of this.pops) p.age += dt;
    this.pops = this.pops.filter((p) => p.age < 700);

    if (this.score() >= WIN_SCORE) {
      this.triggerWin();
      return;
    }

    if (this.checkCollisions()) {
      this.endGame();
      return;
    }

    if (this.birdY + BIRD_RADIUS > GAME_HEIGHT - LAVA_HEIGHT) {
      this.birdY = GAME_HEIGHT - LAVA_HEIGHT - BIRD_RADIUS;
      this.endGame();
    }
  }

  private spawnObstacle(): void {
    const gapTop = GAP_MARGIN + Math.random() * (GAME_HEIGHT - LAVA_HEIGHT - GAP_MARGIN * 2 - GAP_HEIGHT);
    this.obstacles.push({
      x: GAME_WIDTH + CROSS_WIDTH,
      gapTop,
      gapBottom: gapTop + GAP_HEIGHT,
      scored: false,
    });
  }

  private checkCollisions(): boolean {
    for (const o of this.obstacles) {
      if (
        this.circleRectHit(BIRD_X, this.birdY, BIRD_RADIUS, o.x - BAR_WIDTH / 2, 0, o.x + BAR_WIDTH / 2, o.gapTop) ||
        this.circleRectHit(
          BIRD_X,
          this.birdY,
          BIRD_RADIUS,
          o.x - CROSS_WIDTH / 2,
          o.gapTop - CROSS_HEIGHT,
          o.x + CROSS_WIDTH / 2,
          o.gapTop,
        ) ||
        this.circleRectHit(
          BIRD_X,
          this.birdY,
          BIRD_RADIUS,
          o.x - BAR_WIDTH / 2,
          o.gapBottom,
          o.x + BAR_WIDTH / 2,
          GAME_HEIGHT,
        ) ||
        this.circleRectHit(
          BIRD_X,
          this.birdY,
          BIRD_RADIUS,
          o.x - CROSS_WIDTH / 2,
          o.gapBottom,
          o.x + CROSS_WIDTH / 2,
          o.gapBottom + CROSS_HEIGHT,
        )
      ) {
        return true;
      }
    }
    return false;
  }

  private circleRectHit(
    cx: number,
    cy: number,
    r: number,
    rx0: number,
    ry0: number,
    rx1: number,
    ry1: number,
  ): boolean {
    const nearestX = Math.max(rx0, Math.min(cx, rx1));
    const nearestY = Math.max(ry0, Math.min(cy, ry1));
    const dx = cx - nearestX;
    const dy = cy - nearestY;
    return dx * dx + dy * dy < r * r;
  }

  private endGame(): void {
    this.gameState.set('over');
    cancelAnimationFrame(this.rafId);
    this.sendMusicCommand('pauseVideo');
    this.saveBestScore();
    this.render();
  }

  private triggerWin(): void {
    this.gameState.set('won');
    cancelAnimationFrame(this.rafId);
    this.sendMusicCommand('pauseVideo');
    this.saveBestScore();
    this.render();
  }

  private saveBestScore(): void {
    if (this.score() > this.best()) {
      this.best.set(this.score());
      localStorage.setItem(BEST_SCORE_KEY, String(this.score()));
    }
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

    for (const o of this.obstacles) {
      this.drawCrossObstacle(o.x, 0, o.gapTop, true);
      this.drawCrossObstacle(o.x, o.gapBottom, GAME_HEIGHT, false);
      if (!o.scored) {
        this.drawKremowka(o.x, (o.gapTop + o.gapBottom) / 2);
      }
    }

    this.drawLava();
    this.drawScorePops();
    this.drawBird();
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

  private drawLava(): void {
    const ctx = this.ctx;
    const y = GAME_HEIGHT - LAVA_HEIGHT;
    ctx.save();
    const grad = ctx.createLinearGradient(0, y, 0, GAME_HEIGHT);
    grad.addColorStop(0, '#ff6a2b');
    grad.addColorStop(1, '#7a0f0f');
    ctx.fillStyle = grad;
    ctx.fillRect(0, y, GAME_WIDTH, LAVA_HEIGHT);

    ctx.strokeStyle = 'rgba(255, 220, 130, 0.8)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let x = -28 + this.lavaOffset; x < GAME_WIDTH + 28; x += 28) {
      ctx.moveTo(x, y);
      ctx.lineTo(x + 14, y + LAVA_HEIGHT);
    }
    ctx.stroke();
    ctx.restore();
  }

  private drawCrossObstacle(x: number, top: number, bottom: number, isTopPipe: boolean): void {
    const ctx = this.ctx;
    const height = bottom - top;
    if (height <= 0) return;

    ctx.save();
    ctx.shadowColor = 'rgba(255, 30, 30, 0.5)';
    ctx.shadowBlur = 12;

    const beamGrad = ctx.createLinearGradient(x - BAR_WIDTH / 2, 0, x + BAR_WIDTH / 2, 0);
    beamGrad.addColorStop(0, '#2a0808');
    beamGrad.addColorStop(0.5, '#7a1f1f');
    beamGrad.addColorStop(1, '#2a0808');
    ctx.fillStyle = beamGrad;
    ctx.fillRect(x - BAR_WIDTH / 2, top, BAR_WIDTH, height);
    ctx.strokeStyle = '#160303';
    ctx.lineWidth = 2;
    ctx.strokeRect(x - BAR_WIDTH / 2, top, BAR_WIDTH, height);

    const crossbarY = isTopPipe ? bottom - CROSS_HEIGHT : top;
    ctx.fillStyle = beamGrad;
    ctx.fillRect(x - CROSS_WIDTH / 2, crossbarY, CROSS_WIDTH, CROSS_HEIGHT);
    ctx.strokeRect(x - CROSS_WIDTH / 2, crossbarY, CROSS_WIDTH, CROSS_HEIGHT);

    ctx.shadowBlur = 0;
    ctx.font = '20px serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const flameY = isTopPipe ? bottom - CROSS_HEIGHT / 2 : top + CROSS_HEIGHT / 2;
    ctx.fillText('🔥', x, flameY);

    ctx.restore();
  }

  private drawKremowka(x: number, y: number): void {
    const ctx = this.ctx;
    const s = 30;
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

    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.arc(i * (s / 6), -s * 0.32, s * 0.035, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.strokeStyle = 'rgba(120,80,30,0.35)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-s / 2, -s * 0.42, s, s * 0.84);

    ctx.restore();
  }

  private drawScorePops(): void {
    const ctx = this.ctx;
    for (const p of this.pops) {
      const t = p.age / 700;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.fillStyle = '#fff3cf';
      ctx.strokeStyle = '#8a5a2b';
      ctx.lineWidth = 3;
      ctx.font = 'bold 24px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      const label = `+${p.points} 🍰`;
      ctx.strokeText(label, p.x, p.y - t * 40);
      ctx.fillText(label, p.x, p.y - t * 40);
      ctx.restore();
    }
  }

  private drawBird(): void {
    const ctx = this.ctx;
    const r = BIRD_RADIUS;

    ctx.save();
    ctx.strokeStyle = 'rgba(255, 226, 122, 0.7)';
    ctx.lineWidth = 3;
    for (let i = 0; i < 8; i++) {
      const angle = (Math.PI / 4) * i;
      ctx.beginPath();
      ctx.moveTo(BIRD_X + Math.cos(angle) * (r + 5), this.birdY + Math.sin(angle) * (r + 5));
      ctx.lineTo(BIRD_X + Math.cos(angle) * (r + 13), this.birdY + Math.sin(angle) * (r + 13));
      ctx.stroke();
    }
    ctx.restore();

    const rotation = Math.max(-0.5, Math.min(1.1, this.birdVelocity * 1.1));

    ctx.save();
    ctx.translate(BIRD_X, this.birdY);
    ctx.rotate(rotation);

    if (this.popeImageLoaded && this.popeImage) {
      const img = this.popeImage;
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const sx = (img.naturalWidth - side) / 2;
      const sy = (img.naturalHeight - side) / 2;
      ctx.drawImage(img, sx, sy, side, side, -r, -r, r * 2, r * 2);
      ctx.restore();
    } else {
      ctx.fillStyle = '#ffe27a';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#d9d9d9';
      ctx.beginPath();
      ctx.arc(-r * 0.68, r * 0.05, r * 0.28, 0, Math.PI * 2);
      ctx.arc(r * 0.68, r * 0.05, r * 0.28, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.78, Math.PI, 0);
      ctx.fill();

      ctx.fillStyle = '#3a2f1a';
      ctx.beginPath();
      ctx.arc(-r * 0.28, r * 0.02, r * 0.06, 0, Math.PI * 2);
      ctx.arc(r * 0.28, r * 0.02, r * 0.06, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#9a5b3a';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, r * 0.18, r * 0.32, 0.2 * Math.PI, 0.8 * Math.PI);
      ctx.stroke();
    }

    ctx.fillStyle = '#e8c34d';
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.05);
    ctx.lineTo(-r * 0.12, -r * 0.82);
    ctx.lineTo(r * 0.12, -r * 0.82);
    ctx.closePath();
    ctx.fill();

    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.arc(BIRD_X, this.birdY, r, 0, Math.PI * 2);
    ctx.strokeStyle = '#e8c34d';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }
}
