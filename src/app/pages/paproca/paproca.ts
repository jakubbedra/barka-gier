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

type KremowkaId = 'zwykla' | 'mleczko' | 'papieska' | 'tort';

interface KremowkaType {
  id: KremowkaId;
  label: string;
  icon: string;
  points: number;
  radius: number;
  gravityMul: number;
  speedMul: number;
  crust: string;
  cream: string;
  top: string;
}

interface Projectile {
  type: KremowkaId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  spin: number;
}

interface Chomp {
  x: number;
  y: number;
  fromX: number;
  fromY: number;
  age: number;
  duration: number;
  type: KremowkaType;
  gained: number;
  label: string;
  resolved: boolean;
}

interface HitEffect {
  x: number;
  y: number;
  age: number;
  color: string;
}

interface ScorePop {
  x: number;
  y: number;
  age: number;
  text: string;
  color: string;
}

interface BurstParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  size: number;
  color: string;
}

const GAME_WIDTH = 960;
const GAME_HEIGHT = 600;
const WIN_SCORE = 2137;

const GROUND_Y = 520;
const SLING_BASE_X = 150;
const SLING_BASE_Y = GROUND_Y - 10;
const POUCH_REST = { x: 150, y: 372 };
const PRONG_LEFT = { x: 112, y: 300 };
const PRONG_RIGHT = { x: 196, y: 300 };

const PULL_MAX = 130;
const POWER_FACTOR = 0.0135;
const GRAVITY = 0.0032;

const TARGET_FAR_X = GAME_WIDTH - 230;
const TARGET_NEAR_X = 430;
const TARGET_Y = 235;
const TARGET_R = 112;
const TARGET = { x: TARGET_FAR_X, y: TARGET_Y, r: TARGET_R };
const MOUTH_Y = TARGET_Y + TARGET_R * 0.42;

const APPROACH_TWEEN_MS = 900;
const APPROACH_VOICE_VIDEO_ID = 'GiZupiuyClA'; // "Tak jak Pan Jezus powiedział" - Jan Paweł II

const KREMOWKI: KremowkaType[] = [
  {
    id: 'zwykla',
    label: 'Zwykła kremówka',
    icon: '🍰',
    points: 60,
    radius: 15,
    gravityMul: 1,
    speedMul: 1,
    crust: '#e8c48a',
    cream: '#fff8e8',
    top: '#e3b978',
  },
  {
    id: 'mleczko',
    label: 'Ptasie mleczko',
    icon: '🍥',
    points: 80,
    radius: 13,
    gravityMul: 0.82,
    speedMul: 1.08,
    crust: '#f4a9c6',
    cream: '#ffffff',
    top: '#ffffff',
  },
  {
    id: 'papieska',
    label: 'Papieska (wadowicka)',
    icon: '🥮',
    points: 160,
    radius: 18,
    gravityMul: 1.05,
    speedMul: 0.95,
    crust: '#e8c34d',
    cream: '#fff3cf',
    top: '#f2d97a',
  },
  {
    id: 'tort',
    label: 'Cały tort',
    icon: '🎂',
    points: 320,
    radius: 26,
    gravityMul: 1.25,
    speedMul: 0.9,
    crust: '#f6b6c1',
    cream: '#fff',
    top: '#f28aa0',
  },
];

@Component({
  selector: 'app-paproca',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './paproca.html',
  styleUrl: './paproca.scss',
})
export class PaprocaGame implements AfterViewInit, OnDestroy {
  @ViewChild('gameCanvas') private canvasRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('approachVoiceFrame') private approachVoiceFrameRef!: ElementRef<HTMLIFrameElement>;

  private readonly sanitizer = inject(DomSanitizer);

  protected readonly kremowkiTypes = KREMOWKI;
  protected readonly winScore = WIN_SCORE;
  protected readonly approachVoiceEmbedUrl: SafeResourceUrl = this.sanitizer.bypassSecurityTrustResourceUrl(
    `https://www.youtube.com/embed/${APPROACH_VOICE_VIDEO_ID}?enablejsapi=1&controls=0&rel=0`,
  );

  protected readonly gameState = signal<'start' | 'playing' | 'won'>('start');
  protected readonly score = signal(0);
  protected readonly eatenCount = signal(0);
  protected readonly selectedType = signal<KremowkaId>('zwykla');
  protected readonly lastHitLabel = signal('');
  protected readonly progressPct = computed(() => Math.min(100, (this.score() / WIN_SCORE) * 100));

  private ctx!: CanvasRenderingContext2D;
  private popeImage?: HTMLImageElement;
  private popeImageLoaded = false;

  private rafId = 0;
  private lastTimestamp = 0;

  private isDragging = false;
  private dragX = POUCH_REST.x;
  private dragY = POUCH_REST.y;

  private projectile: Projectile | null = null;
  private chomps: Chomp[] = [];
  private effects: HitEffect[] = [];
  private pops: ScorePop[] = [];
  private burstParticles: BurstParticle[] = [];
  private mouthOpenTimer = 0;
  private burstTimer = 0;

  private targetX = TARGET_FAR_X;
  private targetPhase: 'far' | 'toNear' | 'near' | 'toFar' = 'far';
  private phaseElapsed = 0;
  private phaseDuration = 5000 + Math.random() * 4000;

  private audioCtx?: AudioContext;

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
      console.warn('[Paproca] Nie znaleziono public/jp2.png — użyto rysowanej zastępczej twarzy.');
      this.render();
    };
    img.src = 'jp2.png';
    this.popeImage = img;

    canvas.addEventListener('pointerdown', this.onPointerDown);

    this.render();
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.rafId);
    this.canvasRef?.nativeElement.removeEventListener('pointerdown', this.onPointerDown);
  }

  protected startGame(): void {
    this.score.set(0);
    this.eatenCount.set(0);
    this.selectedType.set('zwykla');
    this.projectile = null;
    this.chomps = [];
    this.effects = [];
    this.pops = [];
    this.burstParticles = [];
    this.mouthOpenTimer = 0;
    this.burstTimer = 0;
    this.isDragging = false;
    this.dragX = POUCH_REST.x;
    this.dragY = POUCH_REST.y;
    this.lastHitLabel.set('');
    this.targetX = TARGET_FAR_X;
    this.targetPhase = 'far';
    this.phaseElapsed = 0;
    this.phaseDuration = 5000 + Math.random() * 4000;
    this.gameState.set('playing');
    this.ensureAudio();

    this.lastTimestamp = performance.now();
    cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(this.loop);
  }

  protected selectType(id: KremowkaId): void {
    if (this.projectile || this.isDragging) return;
    this.selectedType.set(id);
  }

  private currentType(): KremowkaType {
    return KREMOWKI.find((k) => k.id === this.selectedType())!;
  }

  private toCanvasCoords(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvasRef.nativeElement.getBoundingClientRect();
    const scaleX = GAME_WIDTH / rect.width;
    const scaleY = GAME_HEIGHT / rect.height;
    return { x: (clientX - rect.left) * scaleX, y: (clientY - rect.top) * scaleY };
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (this.gameState() !== 'playing' || this.projectile) return;

    const p = this.toCanvasCoords(event.clientX, event.clientY);
    const dist = Math.hypot(p.x - POUCH_REST.x, p.y - POUCH_REST.y);
    if (dist > 70) return;

    this.isDragging = true;
    this.dragX = p.x;
    this.dragY = p.y;
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.isDragging) return;
    const p = this.toCanvasCoords(event.clientX, event.clientY);
    const dx = p.x - POUCH_REST.x;
    const dy = p.y - POUCH_REST.y;
    const dist = Math.min(Math.hypot(dx, dy), PULL_MAX);
    const angle = Math.atan2(dy, dx);
    this.dragX = POUCH_REST.x + Math.cos(angle) * dist;
    this.dragY = POUCH_REST.y + Math.sin(angle) * dist;
  };

  private readonly onPointerUp = (): void => {
    if (!this.isDragging) return;
    this.isDragging = false;
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);

    const dx = this.dragX - POUCH_REST.x;
    const dy = this.dragY - POUCH_REST.y;
    const pull = Math.hypot(dx, dy);

    if (pull < 16) {
      this.dragX = POUCH_REST.x;
      this.dragY = POUCH_REST.y;
      return;
    }

    const type = this.currentType();
    const vx = -dx * POWER_FACTOR * type.speedMul;
    const vy = -dy * POWER_FACTOR * type.speedMul;

    this.projectile = {
      type: type.id,
      x: this.dragX,
      y: this.dragY,
      vx,
      vy,
      spin: 0,
    };

    this.dragX = POUCH_REST.x;
    this.dragY = POUCH_REST.y;
  };

  private readonly loop = (timestamp: number): void => {
    const dt = Math.min(timestamp - this.lastTimestamp, 48);
    this.lastTimestamp = timestamp;

    this.update(dt);
    this.render();

    if (this.gameState() === 'playing' || this.gameState() === 'won') {
      this.rafId = requestAnimationFrame(this.loop);
    }
  };

  private update(dt: number): void {
    if (this.gameState() === 'playing') {
      this.updateApproach(dt);
    }

    if (this.projectile) {
      const p = this.projectile;
      const type = KREMOWKI.find((k) => k.id === p.type)!;
      p.vy += GRAVITY * type.gravityMul * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.spin += dt * 0.01;

      const dist = Math.hypot(p.x - this.targetX, p.y - TARGET_Y);
      if (this.gameState() === 'playing' && dist < TARGET_R + type.radius * 0.4) {
        this.beginChomp(p.x, p.y, type, dist);
        this.projectile = null;
      } else if (p.y - type.radius > GAME_HEIGHT || p.x - type.radius > GAME_WIDTH) {
        this.lastHitLabel.set('Pudło!');
        this.projectile = null;
      } else if (p.y + type.radius > GROUND_Y && p.x < this.targetX - TARGET_R) {
        this.lastHitLabel.set('Pudło!');
        this.projectile = null;
      }
    }

    for (const c of this.chomps) {
      c.age += dt;
      const t = Math.min(1, c.age / c.duration);
      c.x = c.fromX + (this.targetX - c.fromX) * t;
      c.y = c.fromY + (MOUTH_Y - c.fromY) * t;
      if (t >= 1 && !c.resolved) {
        c.resolved = true;
        this.landChomp(c);
      }
    }
    this.chomps = this.chomps.filter((c) => !c.resolved);

    this.mouthOpenTimer = Math.max(0, this.mouthOpenTimer - dt);

    for (const e of this.effects) e.age += dt;
    this.effects = this.effects.filter((e) => e.age < 700);

    for (const s of this.pops) s.age += dt;
    this.pops = this.pops.filter((s) => s.age < 900);

    if (this.gameState() === 'won') {
      this.burstTimer += dt;
      for (const b of this.burstParticles) {
        b.age += dt;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.vy += GRAVITY * 0.6 * dt;
      }
      this.burstParticles = this.burstParticles.filter((b) => b.age < 1400);
    }
  }

  private beginChomp(x: number, y: number, type: KremowkaType, dist: number): void {
    let multiplier = 1;
    let label = 'Chrup!';
    if (dist < TARGET.r * 0.28) {
      multiplier = 3;
      label = 'PROSTO W USTA!';
    } else if (dist < TARGET.r * 0.6) {
      multiplier = 2;
      label = 'Mniam!';
    }
    const gained = type.points * multiplier;
    this.chomps.push({
      x,
      y,
      fromX: x,
      fromY: y,
      age: 0,
      duration: 220,
      type,
      gained,
      label,
      resolved: false,
    });
  }

  private landChomp(c: Chomp): void {
    if (this.gameState() !== 'playing') return;

    this.score.update((s) => s + c.gained);
    this.eatenCount.update((n) => n + 1);
    this.lastHitLabel.set(`${c.label} +${c.gained}`);
    this.mouthOpenTimer = 260;
    this.effects.push({ x: this.targetX, y: MOUTH_Y, age: 0, color: c.type.cream });
    this.pops.push({ x: this.targetX, y: MOUTH_Y - 20, age: 0, text: `+${c.gained}`, color: '#fff3cf' });
    this.playChompSound();

    if (this.score() >= WIN_SCORE) {
      this.triggerWin();
    }
  }

  private triggerWin(): void {
    this.gameState.set('won');
    this.burstTimer = 0;
    const colors = ['#fff8e8', '#f2d97a', '#f28aa0', '#e3b978', '#ffe27a'];
    for (let i = 0; i < 60; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.25 + Math.random() * 0.55;
      this.burstParticles.push({
        x: this.targetX,
        y: TARGET_Y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 0.15,
        age: 0,
        size: 6 + Math.random() * 10,
        color: colors[i % colors.length],
      });
    }
    this.playWinVoice();
  }

  private updateApproach(dt: number): void {
    this.phaseElapsed += dt;
    switch (this.targetPhase) {
      case 'far':
        this.targetX = TARGET_FAR_X;
        if (this.phaseElapsed >= this.phaseDuration) {
          this.targetPhase = 'toNear';
          this.phaseElapsed = 0;
        }
        break;
      case 'toNear': {
        const t = Math.min(1, this.phaseElapsed / APPROACH_TWEEN_MS);
        this.targetX = TARGET_FAR_X + (TARGET_NEAR_X - TARGET_FAR_X) * this.easeInOut(t);
        if (t >= 1) {
          this.targetPhase = 'near';
          this.phaseElapsed = 0;
          this.phaseDuration = 2200 + Math.random() * 1000;
          this.playApproachVoice();
        }
        break;
      }
      case 'near':
        this.targetX = TARGET_NEAR_X;
        if (this.phaseElapsed >= this.phaseDuration) {
          this.targetPhase = 'toFar';
          this.phaseElapsed = 0;
        }
        break;
      case 'toFar': {
        const t = Math.min(1, this.phaseElapsed / APPROACH_TWEEN_MS);
        this.targetX = TARGET_NEAR_X + (TARGET_FAR_X - TARGET_NEAR_X) * this.easeInOut(t);
        if (t >= 1) {
          this.targetPhase = 'far';
          this.phaseElapsed = 0;
          this.phaseDuration = 5000 + Math.random() * 4000;
        }
        break;
      }
    }
  }

  private easeInOut(t: number): number {
    return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  }

  private ensureAudio(): AudioContext | undefined {
    if (!window.AudioContext) return undefined;
    if (!this.audioCtx) this.audioCtx = new AudioContext();
    if (this.audioCtx.state === 'suspended') this.audioCtx.resume();
    return this.audioCtx;
  }

  private playChompSound(): void {
    const ctx = this.ensureAudio();
    if (!ctx) return;
    const now = ctx.currentTime;

    const bufferSize = Math.floor(ctx.sampleRate * 0.12);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = 'bandpass';
    noiseFilter.frequency.value = 1100;
    noiseFilter.Q.value = 0.7;
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.5, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    noise.connect(noiseFilter).connect(noiseGain).connect(ctx.destination);
    noise.start(now);
    noise.stop(now + 0.13);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(90, now + 0.15);
    const oscGain = ctx.createGain();
    oscGain.gain.setValueAtTime(0.35, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(oscGain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.19);
  }

  private playWinVoice(): void {
    if (!('speechSynthesis' in window)) return;
    const utter = new SpeechSynthesisUtterance('Co?!');
    utter.lang = 'pl-PL';
    utter.pitch = 0.75;
    utter.rate = 0.85;
    utter.volume = 1;
    const voices = window.speechSynthesis.getVoices();
    const plVoice = voices.find((v) => v.lang?.toLowerCase().startsWith('pl'));
    if (plVoice) utter.voice = plVoice;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utter);
  }

  private playApproachVoice(): void {
    const frame = this.approachVoiceFrameRef?.nativeElement;
    const win = frame?.contentWindow;
    if (!win) return;
    win.postMessage(JSON.stringify({ event: 'command', func: 'seekTo', args: [0, true] }), '*');
    win.postMessage(JSON.stringify({ event: 'command', func: 'playVideo', args: [] }), '*');
    window.setTimeout(() => {
      this.approachVoiceFrameRef?.nativeElement.contentWindow?.postMessage(
        JSON.stringify({ event: 'command', func: 'pauseVideo', args: [] }),
        '*',
      );
    }, 3200);
  }

  @HostListener('window:keydown', ['$event'])
  protected onKeyDown(event: KeyboardEvent): void {
    const idx = Number(event.key) - 1;
    if (idx >= 0 && idx < KREMOWKI.length) {
      this.selectType(KREMOWKI[idx].id);
    }
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const sky = ctx.createLinearGradient(0, 0, 0, GAME_HEIGHT);
    sky.addColorStop(0, '#7ec3ff');
    sky.addColorStop(0.7, '#cdeaff');
    sky.addColorStop(1, '#eaf8ff');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);

    this.drawClouds();
    this.drawGround();

    if (this.gameState() === 'won' && this.burstTimer < 180) {
      // face is mid-burst: skip drawing it during the flash frame
    } else if (!(this.gameState() === 'won' && this.burstTimer >= 180 && this.burstTimer < 1400)) {
      this.drawTarget();
    }

    this.drawBurstParticles();
    this.drawSlingBack();
    this.drawTrajectoryPreview();
    this.drawPouchOrProjectile();
    this.drawSlingFront();
    this.drawChomps();
    this.drawEffects();
    this.drawScorePops();
  }

  private drawClouds(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    const clouds: [number, number][] = [
      [120, 90],
      [430, 60],
      [700, 110],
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

  private drawGround(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = '#8fce6a';
    ctx.fillRect(0, GROUND_Y, GAME_WIDTH, GAME_HEIGHT - GROUND_Y);
    ctx.fillStyle = '#7bbd57';
    for (let x = 0; x < GAME_WIDTH; x += 26) {
      ctx.fillRect(x, GROUND_Y, 3, 10);
    }
    ctx.restore();
  }

  private drawTarget(): void {
    const ctx = this.ctx;
    const cx0 = this.targetX;
    const cy0 = TARGET_Y;
    const r = TARGET_R;

    const bounce = this.mouthOpenTimer > 0 ? 1 + (this.mouthOpenTimer / 260) * 0.05 : 1;
    const cx = cx0;
    const cy = cy0;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(bounce, bounce);
    ctx.translate(-cx, -cy);

    ctx.save();
    ctx.strokeStyle = 'rgba(255, 226, 122, 0.7)';
    ctx.lineWidth = 5;
    for (let i = 0; i < 10; i++) {
      const angle = ((Math.PI * 2) / 10) * i;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(angle) * (r + 10), cy + Math.sin(angle) * (r + 10));
      ctx.lineTo(cx + Math.cos(angle) * (r + 26), cy + Math.sin(angle) * (r + 26));
      ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, GROUND_Y + 14, r * 0.9, 16, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.15)';
    ctx.fill();
    ctx.restore();

    if (this.popeImageLoaded && this.popeImage) {
      this.drawPopeImage(cx, cy, r);
    } else {
      this.drawPopeCartoon(cx, cy, r);
    }

    if (this.mouthOpenTimer > 0) {
      this.drawOpenMouth(cx, cy, r);
    }

    ctx.restore();
  }

  private drawPopeImage(cx: number, cy: number, r: number): void {
    const ctx = this.ctx;
    const img = this.popeImage!;
    ctx.save();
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
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
  }

  private drawPopeCartoon(cx: number, cy: number, r: number): void {
    const ctx = this.ctx;
    ctx.save();

    ctx.fillStyle = '#ffe27a';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#e8c34d';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = '#d9d9d9';
    ctx.beginPath();
    ctx.arc(cx - r * 0.68, cy + r * 0.08, r * 0.28, 0, Math.PI * 2);
    ctx.arc(cx + r * 0.68, cy + r * 0.08, r * 0.28, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.78, Math.PI, 0);
    ctx.fill();
    ctx.strokeStyle = '#e6e6e6';
    ctx.stroke();

    ctx.strokeStyle = '#9a8256';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.42, cy - r * 0.06);
    ctx.lineTo(cx - r * 0.16, cy - r * 0.1);
    ctx.moveTo(cx + r * 0.16, cy - r * 0.1);
    ctx.lineTo(cx + r * 0.42, cy - r * 0.06);
    ctx.stroke();

    ctx.fillStyle = '#3a2f1a';
    ctx.beginPath();
    ctx.arc(cx - r * 0.28, cy + r * 0.02, r * 0.06, 0, Math.PI * 2);
    ctx.arc(cx + r * 0.28, cy + r * 0.02, r * 0.06, 0, Math.PI * 2);
    ctx.fill();

    if (this.mouthOpenTimer <= 0) {
      ctx.strokeStyle = '#9a5b3a';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy + r * 0.18, r * 0.32, 0.2 * Math.PI, 0.8 * Math.PI);
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawOpenMouth(cx: number, cy: number, r: number): void {
    const ctx = this.ctx;
    const t = this.mouthOpenTimer / 260;
    const mx = cx;
    const my = cy + r * 0.42;
    ctx.save();
    ctx.fillStyle = '#5c2a2a';
    ctx.beginPath();
    ctx.ellipse(mx, my, r * 0.26, r * (0.1 + 0.12 * t), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillRect(mx - r * 0.22, my - r * (0.12 + 0.12 * t), r * 0.44, r * 0.06);
    ctx.restore();
  }

  private drawSlingBack(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = '#8a5a2b';
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(SLING_BASE_X, SLING_BASE_Y);
    ctx.lineTo(PRONG_LEFT.x, PRONG_LEFT.y);
    ctx.stroke();

    const pouch = this.isDragging || this.projectile ? { x: this.dragX, y: this.dragY } : POUCH_REST;
    ctx.strokeStyle = '#6b4423';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(PRONG_LEFT.x, PRONG_LEFT.y);
    ctx.lineTo(pouch.x, pouch.y);
    ctx.stroke();
    ctx.restore();
  }

  private drawSlingFront(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = '#8a5a2b';
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(SLING_BASE_X, SLING_BASE_Y);
    ctx.lineTo(PRONG_RIGHT.x, PRONG_RIGHT.y);
    ctx.stroke();

    const pouch = this.isDragging ? { x: this.dragX, y: this.dragY } : POUCH_REST;
    if (!this.projectile) {
      ctx.strokeStyle = '#6b4423';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(PRONG_RIGHT.x, PRONG_RIGHT.y);
      ctx.lineTo(pouch.x, pouch.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawTrajectoryPreview(): void {
    if (!this.isDragging) return;
    const ctx = this.ctx;
    const type = this.currentType();
    const dx = this.dragX - POUCH_REST.x;
    const dy = this.dragY - POUCH_REST.y;
    let x = this.dragX;
    let y = this.dragY;
    let vx = -dx * POWER_FACTOR * type.speedMul;
    let vy = -dy * POWER_FACTOR * type.speedMul;

    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    const stepMs = 32;
    for (let i = 0; i < 22; i++) {
      vy += GRAVITY * type.gravityMul * stepMs;
      x += vx * stepMs;
      y += vy * stepMs;
      if (y > GROUND_Y || x > GAME_WIDTH) break;
      ctx.beginPath();
      ctx.arc(x, y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawPouchOrProjectile(): void {
    if (this.gameState() !== 'playing') return;
    const type = this.currentType();
    if (this.projectile) {
      const p = this.projectile;
      const pType = KREMOWKI.find((k) => k.id === p.type)!;
      this.drawKremowka(p.x, p.y, pType, p.spin);
      return;
    }
    const pos = this.isDragging ? { x: this.dragX, y: this.dragY } : POUCH_REST;
    this.drawKremowka(pos.x, pos.y, type, 0);
  }

  private drawKremowka(x: number, y: number, type: KremowkaType, spin: number, scale = 1): void {
    const ctx = this.ctx;
    const s = type.radius * 2 * scale;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(spin);

    ctx.fillStyle = type.crust;
    ctx.fillRect(-s / 2, s * 0.1, s, s * 0.22);

    ctx.fillStyle = type.cream;
    ctx.fillRect(-s / 2, -s * 0.16, s, s * 0.3);

    ctx.fillStyle = type.top;
    ctx.fillRect(-s / 2, -s * 0.42, s, s * 0.28);

    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.arc(i * (s / 6), -s * 0.32, s * 0.035, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.strokeStyle = 'rgba(90,60,20,0.35)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(-s / 2, -s * 0.42, s, s * 0.84);

    ctx.restore();
  }

  private drawChomps(): void {
    for (const c of this.chomps) {
      const t = Math.min(1, c.age / c.duration);
      const scale = 1 - t * 0.7;
      this.drawKremowka(c.x, c.y, c.type, t * 6, scale);
    }
  }

  private drawEffects(): void {
    const ctx = this.ctx;
    for (const e of this.effects) {
      const t = e.age / 700;
      const r = 10 + t * 30;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.fillStyle = e.color;
      ctx.beginPath();
      ctx.arc(e.x, e.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawScorePops(): void {
    const ctx = this.ctx;
    for (const s of this.pops) {
      const t = s.age / 900;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.fillStyle = s.color;
      ctx.font = 'bold 26px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(s.text, s.x, s.y - t * 50);
      ctx.restore();
    }
  }

  private drawBurstParticles(): void {
    if (this.burstParticles.length === 0) return;
    const ctx = this.ctx;
    for (const b of this.burstParticles) {
      const t = b.age / 1400;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.size * (1 - t * 0.4), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (this.burstTimer < 260) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - this.burstTimer / 260) * 0.8;
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(this.targetX, TARGET_Y, TARGET_R * 1.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
}
