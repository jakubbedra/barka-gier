import {
  AfterViewInit,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  ViewChild,
  inject,
  signal,
} from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';

interface Kremowka {
  x: number;
  y: number;
  size: number;
  fallSpeed: number;
  wobble: number;
}

const GAME_WIDTH = 900;
const GAME_HEIGHT = 560;
const PLAYER_WIDTH = 84;
const PLAYER_HEIGHT = 56;
const GAME_DURATION = 60;
const YOUTUBE_VIDEO_ID = '0qzLRlQFFQ4';

@Component({
  selector: 'app-papamobile',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './papamobile.html',
  styleUrl: './papamobile.scss',
})
export class PapamobileGame implements AfterViewInit, OnDestroy {
  @ViewChild('gameCanvas') private canvasRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('musicFrame') private musicFrameRef!: ElementRef<HTMLIFrameElement>;

  private readonly sanitizer = inject(DomSanitizer);

  protected readonly gameState = signal<'start' | 'playing' | 'over'>('start');
  protected readonly score = signal(0);
  protected readonly timeLeft = signal(GAME_DURATION);
  protected readonly musicOn = signal(true);

  protected readonly musicLink = `https://www.youtube.com/watch?v=${YOUTUBE_VIDEO_ID}`;
  protected readonly musicEmbedUrl: SafeResourceUrl = this.sanitizer.bypassSecurityTrustResourceUrl(
    `https://www.youtube.com/embed/${YOUTUBE_VIDEO_ID}?enablejsapi=1&playlist=${YOUTUBE_VIDEO_ID}&loop=1&controls=0&rel=0`,
  );

  private ctx!: CanvasRenderingContext2D;
  private readonly keys = new Set<string>();
  private readonly controlKeys = new Set([
    'arrowleft',
    'arrowright',
    'arrowup',
    'arrowdown',
    'a',
    'd',
    'w',
    's',
  ]);

  private player = {
    x: GAME_WIDTH / 2 - PLAYER_WIDTH / 2,
    y: GAME_HEIGHT - PLAYER_HEIGHT - 16,
  };

  private kremowki: Kremowka[] = [];
  private lastTimestamp = 0;
  private spawnCooldown = 0;
  private difficulty = 1;
  private rafId = 0;
  private timerHandle?: ReturnType<typeof setInterval>;
  private roadOffset = 0;

  private popeImage?: HTMLImageElement;
  private popeImageLoaded = false;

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
    img.src = 'jp2.png';
    this.popeImage = img;

    this.render();
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.rafId);
    if (this.timerHandle) {
      clearInterval(this.timerHandle);
    }
  }

  @HostListener('window:keydown', ['$event'])
  protected onKeyDown(event: KeyboardEvent): void {
    const key = event.key.toLowerCase();
    if (this.controlKeys.has(key)) {
      event.preventDefault();
      this.keys.add(key);
    }
  }

  @HostListener('window:keyup', ['$event'])
  protected onKeyUp(event: KeyboardEvent): void {
    this.keys.delete(event.key.toLowerCase());
  }

  protected startGame(): void {
    this.score.set(0);
    this.timeLeft.set(GAME_DURATION);
    this.kremowki = [];
    this.difficulty = 1;
    this.spawnCooldown = 0;
    this.player.x = GAME_WIDTH / 2 - PLAYER_WIDTH / 2;
    this.player.y = GAME_HEIGHT - PLAYER_HEIGHT - 16;
    this.gameState.set('playing');
    this.lastTimestamp = performance.now();

    if (this.musicOn()) {
      this.sendMusicCommand('playVideo');
    }

    if (this.timerHandle) {
      clearInterval(this.timerHandle);
    }
    this.timerHandle = setInterval(() => {
      this.timeLeft.update((t) => Math.max(0, t - 1));
      this.difficulty += 0.05;
      if (this.timeLeft() === 0) {
        this.endGame();
      }
    }, 1000);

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

  private endGame(): void {
    this.gameState.set('over');
    if (this.timerHandle) {
      clearInterval(this.timerHandle);
    }
    cancelAnimationFrame(this.rafId);
    this.sendMusicCommand('pauseVideo');
  }

  private sendMusicCommand(func: 'playVideo' | 'pauseVideo'): void {
    const frame = this.musicFrameRef?.nativeElement;
    frame?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args: [] }), '*');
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
    const moveSpeed = 0.44 * dt;
    if (this.keys.has('arrowleft') || this.keys.has('a')) this.player.x -= moveSpeed;
    if (this.keys.has('arrowright') || this.keys.has('d')) this.player.x += moveSpeed;
    if (this.keys.has('arrowup') || this.keys.has('w')) this.player.y -= moveSpeed;
    if (this.keys.has('arrowdown') || this.keys.has('s')) this.player.y += moveSpeed;

    this.player.x = Math.max(4, Math.min(GAME_WIDTH - PLAYER_WIDTH - 4, this.player.x));
    this.player.y = Math.max(60, Math.min(GAME_HEIGHT - PLAYER_HEIGHT - 8, this.player.y));

    this.roadOffset = (this.roadOffset + dt * 0.15) % 40;

    this.spawnCooldown -= dt;
    const spawnInterval = Math.max(320, 950 - this.difficulty * 70);
    if (this.spawnCooldown <= 0) {
      this.spawnCooldown = spawnInterval;
      this.spawnKremowka();
    }

    for (const k of this.kremowki) {
      k.y += k.fallSpeed * this.difficulty * (dt / 16);
      k.wobble += dt * 0.004;
    }

    const px = this.player.x + PLAYER_WIDTH / 2;
    const py = this.player.y + PLAYER_HEIGHT / 2;

    this.kremowki = this.kremowki.filter((k) => {
      const dx = k.x - px;
      const dy = k.y - py;
      const catchRadius = PLAYER_WIDTH / 2.4 + k.size / 2.6;
      if (Math.hypot(dx, dy) < catchRadius) {
        this.score.update((s) => s + 1);
        return false;
      }
      return k.y - k.size < GAME_HEIGHT + 20;
    });
  }

  private spawnKremowka(): void {
    const size = 34 + Math.random() * 18;
    this.kremowki.push({
      x: size + Math.random() * (GAME_WIDTH - size * 2),
      y: -size,
      size,
      fallSpeed: 1.6 + Math.random() * 1.2,
      wobble: Math.random() * 10,
    });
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

    this.drawPopeFace();
    this.drawClouds();
    this.drawRoad();

    for (const k of this.kremowki) {
      this.drawKremowka(k);
    }

    this.drawPlayer();
  }

  private drawPopeFace(): void {
    const cx = GAME_WIDTH - 80;
    const cy = 70;
    const r = 40;

    if (this.popeImageLoaded && this.popeImage) {
      this.drawPopeImage(cx, cy, r);
      return;
    }
    this.drawPopeCartoon(cx, cy, r);
  }

  private drawPopeImage(cx: number, cy: number, r: number): void {
    const ctx = this.ctx;
    const img = this.popeImage!;
    ctx.save();

    ctx.strokeStyle = 'rgba(255, 226, 122, 0.7)';
    ctx.lineWidth = 4;
    for (let i = 0; i < 8; i++) {
      const angle = (Math.PI / 4) * i;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(angle) * (r + 6), cy + Math.sin(angle) * (r + 6));
      ctx.lineTo(cx + Math.cos(angle) * (r + 16), cy + Math.sin(angle) * (r + 16));
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();

    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const sx = (img.naturalWidth - side) / 2;
    const sy = (img.naturalHeight - side) / 2;
    ctx.drawImage(img, sx, sy, side, side, cx - r, cy - r, r * 2, r * 2);

    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = '#e8c34d';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  private drawPopeCartoon(cx: number, cy: number, r: number): void {
    const ctx = this.ctx;
    ctx.save();

    // rays
    ctx.strokeStyle = 'rgba(255, 226, 122, 0.7)';
    ctx.lineWidth = 4;
    for (let i = 0; i < 8; i++) {
      const angle = (Math.PI / 4) * i;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(angle) * (r + 6), cy + Math.sin(angle) * (r + 6));
      ctx.lineTo(cx + Math.cos(angle) * (r + 16), cy + Math.sin(angle) * (r + 16));
      ctx.stroke();
    }

    // face
    ctx.fillStyle = '#ffe27a';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#e8c34d';
    ctx.lineWidth = 2;
    ctx.stroke();

    // grey hair at the temples
    ctx.fillStyle = '#d9d9d9';
    ctx.beginPath();
    ctx.arc(cx - r * 0.68, cy + r * 0.05, r * 0.28, 0, Math.PI * 2);
    ctx.arc(cx + r * 0.68, cy + r * 0.05, r * 0.28, 0, Math.PI * 2);
    ctx.fill();

    // zucchetto (papal skullcap)
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.78, Math.PI, 0);
    ctx.fill();
    ctx.strokeStyle = '#e6e6e6';
    ctx.stroke();

    // eyebrows
    ctx.strokeStyle = '#9a8256';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.42, cy - r * 0.06);
    ctx.lineTo(cx - r * 0.16, cy - r * 0.1);
    ctx.moveTo(cx + r * 0.16, cy - r * 0.1);
    ctx.lineTo(cx + r * 0.42, cy - r * 0.06);
    ctx.stroke();

    // eyes
    ctx.fillStyle = '#3a2f1a';
    ctx.beginPath();
    ctx.arc(cx - r * 0.28, cy + r * 0.02, r * 0.055, 0, Math.PI * 2);
    ctx.arc(cx + r * 0.28, cy + r * 0.02, r * 0.055, 0, Math.PI * 2);
    ctx.fill();

    // gentle smile
    ctx.strokeStyle = '#9a5b3a';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy + r * 0.18, r * 0.32, 0.2 * Math.PI, 0.8 * Math.PI);
    ctx.stroke();

    ctx.restore();
  }

  private drawClouds(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    const clouds = [
      [120, 90],
      [340, 60],
      [620, 110],
    ];
    for (const [cx, cy] of clouds) {
      ctx.beginPath();
      ctx.arc(cx, cy, 18, 0, Math.PI * 2);
      ctx.arc(cx + 20, cy - 8, 22, 0, Math.PI * 2);
      ctx.arc(cx + 42, cy, 18, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawRoad(): void {
    const ctx = this.ctx;
    const roadY = GAME_HEIGHT - 46;
    ctx.save();

    ctx.fillStyle = '#8fce6a';
    ctx.fillRect(0, roadY - 8, GAME_WIDTH, 54);

    ctx.fillStyle = '#9a9a9a';
    ctx.fillRect(0, roadY, GAME_WIDTH, 46);

    ctx.strokeStyle = '#f4e04d';
    ctx.lineWidth = 4;
    ctx.setLineDash([24, 20]);
    ctx.lineDashOffset = -this.roadOffset;
    ctx.beginPath();
    ctx.moveTo(0, roadY + 23);
    ctx.lineTo(GAME_WIDTH, roadY + 23);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  private drawKremowka(k: Kremowka): void {
    const ctx = this.ctx;
    const s = k.size;
    const bob = Math.sin(k.wobble) * 2;
    ctx.save();
    ctx.translate(k.x, k.y + bob);

    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.beginPath();
    ctx.ellipse(0, s * 0.55, s * 0.5, s * 0.14, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#e3b978';
    ctx.fillRect(-s / 2, s * 0.15, s, s * 0.22);

    ctx.fillStyle = '#fff8e8';
    ctx.fillRect(-s / 2, -s * 0.15, s, s * 0.3);

    ctx.fillStyle = '#e8c48a';
    ctx.fillRect(-s / 2, -s * 0.42, s, s * 0.27);

    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.arc(i * (s / 6), -s * 0.32, s * 0.035, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.strokeStyle = 'rgba(120,80,30,0.35)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(-s / 2, -s * 0.42, s, s * 0.84);

    ctx.restore();
  }

  private drawPlayer(): void {
    const ctx = this.ctx;
    const { x, y } = this.player;
    const w = PLAYER_WIDTH;
    const h = PLAYER_HEIGHT;
    ctx.save();
    ctx.translate(x, y);

    ctx.fillStyle = 'rgba(0,0,0,0.15)';
    ctx.beginPath();
    ctx.ellipse(w / 2, h + 10, w * 0.48, 8, 0, 0, Math.PI * 2);
    ctx.fill();

    this.roundRect(-2, h * 0.42, w + 4, h * 0.4, 8);
    ctx.fillStyle = '#f6f1e4';
    ctx.fill();
    ctx.strokeStyle = '#d8c98f';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#2b2b2b';
    ctx.beginPath();
    ctx.arc(w * 0.22, h * 0.88, 9, 0, Math.PI * 2);
    ctx.arc(w * 0.78, h * 0.88, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#777';
    ctx.beginPath();
    ctx.arc(w * 0.22, h * 0.88, 4, 0, Math.PI * 2);
    ctx.arc(w * 0.78, h * 0.88, 4, 0, Math.PI * 2);
    ctx.fill();

    this.roundRect(w * 0.12, h * 0.06, w * 0.76, h * 0.42, 10);
    ctx.fillStyle = 'rgba(190, 225, 255, 0.55)';
    ctx.fill();
    ctx.strokeStyle = '#e8c34d';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(w / 2, h * 0.3, h * 0.16, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ddd';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#e8c34d';
    ctx.beginPath();
    ctx.moveTo(w / 2, h * 0.02);
    ctx.lineTo(w / 2 - 3, h * 0.1);
    ctx.lineTo(w / 2 + 3, h * 0.1);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#e8c34d';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(w * 0.88, h * 0.06);
    ctx.lineTo(w * 0.88, -h * 0.18);
    ctx.stroke();
    ctx.fillStyle = '#fce34d';
    ctx.fillRect(w * 0.88, -h * 0.18, 12, 7);
    ctx.fillStyle = '#fff';
    ctx.fillRect(w * 0.88, -h * 0.11, 12, 7);

    ctx.restore();
  }

  private roundRect(x: number, y: number, w: number, h: number, r: number): void {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
}
