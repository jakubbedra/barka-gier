import { AfterViewInit, Component, ElementRef, HostListener, OnDestroy, ViewChild, computed, inject, signal } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { pilgrimSfx, popeSays } from '../../sfx';

type ThingKind = 'cake' | 'barrier' | 'high' | 'block' | 'platform' | 'power';
type PowerKind = 'wings' | 'magnet' | 'double' | 'shield';

interface Thing {
  kind: ThingKind;
  lane: number;
  d: number;
  /** cake/power: height above road; platform: height of its roof */
  h: number;
  /** platform length in world units */
  len: number;
  points: number;
  done: boolean;
  pk?: PowerKind;
}

interface ScorePop {
  x: number;
  y: number;
  age: number;
  text: string;
}

const W = 480;
const H = 640;

const HORIZON_Y = 190;
const PLAYER_Y = 548;
const FOCAL = 260;
const MAX_D = 2500;
const LANE_W = 118;

const GRAVITY = 0.0021;
const JUMP_V = 0.68;
const SLIDE_MS = 620;
const PLATFORM_TOP = 66;
const CLIMB_FORGIVENESS = 26;
const FLY_HEIGHT = 150;

const BASE_SPEED = 0.6;
const MAX_SPEED = 1.1;

const POPE_MAX_GAP = 300;
const HIT_PENALTY = 190;
const STUMBLE_MS = 700;

const POWER_MS: Record<PowerKind, number> = { wings: 5500, magnet: 9000, double: 10000, shield: 12000 };
const POWER_ICON: Record<PowerKind, string> = { wings: '👼', magnet: '🧲', double: '×2', shield: '🛡️' };
const POWER_NAME: Record<PowerKind, string> = {
  wings: 'Skrzydła anioła!',
  magnet: 'Magnes na kremówki!',
  double: 'Podwójne punkty!',
  shield: 'Aureola ochronna!',
};
const POWER_COLOR: Record<PowerKind, string> = { wings: '#8fd0ff', magnet: '#e06bd6', double: '#ffd24a', shield: '#9be58f' };

const KREMOWKA_MIN_POINTS = 21;
const KREMOWKA_MAX_POINTS = 100;
const WIN_SCORE = 2137;

const BEST_SCORE_KEY = 'pielgrzymkaBest';
const YOUTUBE_VIDEO_ID = 'x28XdyME968';

const POPE_LINES = ['Oddawaj kremówkę!', 'Stój, ministrancie!', 'To moja kremówka!', 'Mam cię, łobuzie!'];

@Component({
  selector: 'app-pielgrzymka',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './pielgrzymka.html',
  styleUrl: './pielgrzymka.scss',
})
export class PielgrzymkaGame implements AfterViewInit, OnDestroy {
  @ViewChild('gameCanvas') private canvasRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('musicFrame') private musicFrameRef!: ElementRef<HTMLIFrameElement>;

  private readonly sanitizer = inject(DomSanitizer);

  protected readonly musicOn = signal(true);
  protected readonly musicLink = `https://www.youtube.com/watch?v=${YOUTUBE_VIDEO_ID}`;
  protected readonly musicEmbedUrl: SafeResourceUrl = this.sanitizer.bypassSecurityTrustResourceUrl(
    `https://www.youtube.com/embed/${YOUTUBE_VIDEO_ID}?enablejsapi=1&playlist=${YOUTUBE_VIDEO_ID}&loop=1&controls=0&rel=0`,
  );

  protected readonly gameState = signal<'start' | 'playing' | 'over' | 'won'>('start');
  protected readonly score = signal(0);
  protected readonly meters = signal(0);
  protected readonly popeGapPct = signal(100);
  protected readonly best = signal(Number(localStorage.getItem(BEST_SCORE_KEY)) || 0);
  protected readonly winScore = WIN_SCORE;
  protected readonly progressPct = computed(() => Math.min(100, (this.score() / WIN_SCORE) * 100));

  private ctx!: CanvasRenderingContext2D;
  private popeImage?: HTMLImageElement;
  private popeImageLoaded = false;

  private rafId = 0;
  private lastTimestamp = 0;
  private clock = 0;

  private dist = 0;
  private speed = BASE_SPEED;
  private nextRowIn = 1200;
  private things: Thing[] = [];
  private pops: ScorePop[] = [];
  private busy: Record<string, number> = { '-1': 0, '0': 0, '1': 0 };
  private rowsSincePower = 0;

  private lane = 0;
  private laneX = 0;
  private y = 0;
  private vy = 0;
  private slideT = -1;
  private invuln = 0;
  private shake = 0;
  private stumble = 0;

  private wings = 0;
  private magnet = 0;
  private double = 0;
  private shield = 0;

  private popeGap = POPE_MAX_GAP;
  private popeLaneX = 0;
  private lineTimer = 0;
  private dangerBeat = 0;

  private bannerText = '';
  private bannerTimer = 0;

  private swipeStart?: { x: number; y: number; t: number };
  private swiped = false;

  ngAfterViewInit(): void {
    const canvas = this.canvasRef.nativeElement;
    canvas.width = W;
    canvas.height = H;
    this.ctx = canvas.getContext('2d')!;

    const img = new Image();
    img.onload = () => {
      this.popeImageLoaded = true;
      this.render();
    };
    img.onerror = () => this.render();
    img.src = 'pope.png';
    this.popeImage = img;

    this.render();
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.rafId);
  }

  protected toggleMusic(): void {
    this.musicOn.update((v) => !v);
    if (this.musicOn() && this.gameState() === 'playing') {
      this.sendMusicCommand('playVideo');
    } else {
      this.sendMusicCommand('pauseVideo');
    }
  }

  private sendMusicCommand(func: 'playVideo' | 'pauseVideo'): void {
    const frame = this.musicFrameRef?.nativeElement;
    frame?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args: [] }), '*');
  }

  protected startGame(): void {
    this.score.set(0);
    this.meters.set(0);
    this.popeGapPct.set(100);
    this.dist = 0;
    this.clock = 0;
    this.speed = BASE_SPEED;
    this.nextRowIn = 1200;
    this.things = [];
    this.pops = [];
    this.busy = { '-1': 0, '0': 0, '1': 0 };
    this.rowsSincePower = 0;
    this.lane = 0;
    this.laneX = 0;
    this.y = 0;
    this.vy = 0;
    this.slideT = -1;
    this.invuln = 0;
    this.shake = 0;
    this.stumble = 0;
    this.wings = 0;
    this.magnet = 0;
    this.double = 0;
    this.shield = 0;
    this.popeGap = POPE_MAX_GAP;
    this.popeLaneX = 0;
    this.lineTimer = 4500;
    this.dangerBeat = 0;
    this.flashBanner('Papież: Oddawaj kremówkę!', 2200);
    popeSays('Oddawaj kremówkę!');
    this.gameState.set('playing');
    if (this.musicOn()) this.sendMusicCommand('playVideo');
    this.lastTimestamp = performance.now();
    cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(this.loop);
  }

  private flashBanner(text: string, ms: number): void {
    this.bannerText = text;
    this.bannerTimer = ms;
  }

  // ---------- input ----------

  protected moveLane(dir: -1 | 1): void {
    if (this.gameState() !== 'playing') return;
    const next = Math.max(-1, Math.min(1, this.lane + dir));
    if (next === this.lane) return;
    this.lane = next;
    pilgrimSfx.lane();
  }

  protected jump(): void {
    if (this.gameState() !== 'playing' || this.wings > 0) return;
    if (this.y > this.floorAt() + 2) return;
    this.slideT = -1;
    this.vy = JUMP_V;
    pilgrimSfx.jump();
  }

  protected slide(): void {
    if (this.gameState() !== 'playing' || this.wings > 0) return;
    if (this.y > this.floorAt() + 2) {
      this.vy = Math.min(this.vy, -0.75);
    }
    if (this.slideT >= 0) return;
    this.slideT = 0;
    pilgrimSfx.slide();
  }

  @HostListener('window:keydown', ['$event'])
  protected onKeyDown(event: KeyboardEvent): void {
    const k = event.key.toLowerCase();
    if (k === 'arrowleft' || k === 'a') {
      event.preventDefault();
      if (this.gameState() === 'start') this.startGame();
      this.moveLane(-1);
    } else if (k === 'arrowright' || k === 'd') {
      event.preventDefault();
      if (this.gameState() === 'start') this.startGame();
      this.moveLane(1);
    } else if (k === 'arrowup' || k === 'w' || k === ' ') {
      event.preventDefault();
      if (this.gameState() === 'start') this.startGame();
      else this.jump();
    } else if (k === 'arrowdown' || k === 's') {
      event.preventDefault();
      this.slide();
    }
  }

  protected onPointerDown(event: PointerEvent): void {
    event.preventDefault();
    if (this.gameState() === 'start') {
      this.startGame();
      return;
    }
    this.swipeStart = { x: event.clientX, y: event.clientY, t: performance.now() };
    this.swiped = false;
  }

  protected onPointerMove(event: PointerEvent): void {
    if (!this.swipeStart || this.swiped) return;
    const dx = event.clientX - this.swipeStart.x;
    const dy = event.clientY - this.swipeStart.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 28) return;
    this.swiped = true;
    if (Math.abs(dx) > Math.abs(dy)) this.moveLane(dx > 0 ? 1 : -1);
    else if (dy < 0) this.jump();
    else this.slide();
  }

  protected onPointerUp(): void {
    if (this.swipeStart && !this.swiped && performance.now() - this.swipeStart.t < 300) {
      this.jump();
    }
    this.swipeStart = undefined;
  }

  // ---------- loop ----------

  private readonly loop = (timestamp: number): void => {
    const dt = Math.min(timestamp - this.lastTimestamp, 48);
    this.lastTimestamp = timestamp;

    this.update(dt);
    this.render();

    if (this.gameState() === 'playing') {
      this.rafId = requestAnimationFrame(this.loop);
    }
  };

  /** Highest climbable platform roof under the player (0 = road). */
  private floorAt(): number {
    let floor = 0;
    for (const t of this.things) {
      if (t.kind !== 'platform' || t.done) continue;
      if (Math.abs(this.laneX - t.lane) > 0.5) continue;
      if (!(t.d - 18 < 0 && t.d + t.len + 18 > 0)) continue;
      if (this.y < t.h - CLIMB_FORGIVENESS) continue;
      floor = Math.max(floor, t.h);
    }
    return floor;
  }

  private update(dt: number): void {
    this.clock += dt;

    const wasWings = this.wings > 0;
    this.wings = Math.max(0, this.wings - dt);
    this.magnet = Math.max(0, this.magnet - dt);
    this.double = Math.max(0, this.double - dt);
    this.shield = Math.max(0, this.shield - dt);
    this.invuln = Math.max(0, this.invuln - dt);
    this.shake = Math.max(0, this.shake - dt);
    this.stumble = Math.max(0, this.stumble - dt);
    this.bannerTimer = Math.max(0, this.bannerTimer - dt);
    this.lineTimer -= dt;
    if (wasWings && this.wings <= 0) {
      this.invuln = Math.max(this.invuln, 1200);
      this.vy = 0;
    }

    const speedMul = this.stumble > 0 ? 0.55 : 1;
    this.speed = Math.min(MAX_SPEED, BASE_SPEED + this.clock * 0.0000045) * speedMul;
    const move = this.speed * dt;
    this.dist += move;
    const m = Math.floor(this.dist / 100);
    if (m !== this.meters()) this.meters.set(m);

    for (const key of Object.keys(this.busy)) this.busy[key] = Math.max(0, this.busy[key] - move);

    // pope chase
    const recover = 0.016 - Math.min(0.008, this.clock * 0.0000001);
    this.popeGap = Math.min(POPE_MAX_GAP, this.popeGap + recover * dt);
    this.popeLaneX += (this.laneX - this.popeLaneX) * Math.min(1, dt * 0.006);
    const pct = Math.round((this.popeGap / POPE_MAX_GAP) * 100);
    if (pct !== this.popeGapPct()) this.popeGapPct.set(pct);
    if (this.popeGap < 90) {
      this.dangerBeat -= dt;
      if (this.dangerBeat <= 0) {
        this.dangerBeat = 520;
        pilgrimSfx.danger();
      }
    }

    this.laneX += (this.lane - this.laneX) * Math.min(1, dt * 0.02);

    if (this.slideT >= 0) {
      this.slideT += dt;
      if (this.slideT >= SLIDE_MS) this.slideT = -1;
    }

    for (const t of this.things) {
      t.d -= move;
      if (t.kind === 'cake' && this.magnet > 0 && t.d > 0 && t.d < 700) {
        const k = Math.min(1, dt * 0.01);
        t.lane += (this.laneX - t.lane) * k;
        t.h += (this.y - t.h) * k;
      }
    }

    this.nextRowIn -= move;
    if (this.nextRowIn <= 0) {
      this.spawnRow();
      this.nextRowIn = this.speed * (850 + Math.random() * 450);
    }

    for (const p of this.pops) p.age += dt;
    this.pops = this.pops.filter((p) => p.age < 800);

    this.checkThings();
    if (this.gameState() !== 'playing') return;

    // vertical physics (after collisions, which use the previous height)
    if (this.wings > 0) {
      const target = FLY_HEIGHT + Math.sin(this.clock / 200) * 8;
      this.y += (target - this.y) * Math.min(1, dt * 0.012);
      this.vy = 0;
    } else {
      const floor = this.floorAt();
      const airborne = this.y > floor + 0.5;
      this.vy -= GRAVITY * dt;
      this.y += this.vy * dt;
      if (this.y <= floor) {
        if (airborne && this.vy < -0.25) pilgrimSfx.land();
        this.y = floor;
        this.vy = 0;
      }
    }

    this.things = this.things.filter((t) => t.d + t.len > -90 && !((t.kind === 'cake' || t.kind === 'power') && t.done));
  }

  // ---------- spawning ----------

  private randPoints(): number {
    return KREMOWKA_MIN_POINTS + Math.floor(Math.random() * (KREMOWKA_MAX_POINTS - KREMOWKA_MIN_POINTS + 1));
  }

  private addThing(kind: ThingKind, lane: number, d: number, h = 0, len = 0, pk?: PowerKind): void {
    this.things.push({ kind, lane, d, h, len, points: kind === 'cake' ? this.randPoints() : 0, done: false, pk });
  }

  private addCakeLine(lane: number, count: number, d0: number, h = 0): void {
    for (let i = 0; i < count; i++) this.addThing('cake', lane, d0 + i * 85, h);
  }

  private spawnRow(): void {
    const d = MAX_D;

    if (this.wings > 0) {
      const lane = [-1, 0, 1][Math.floor(Math.random() * 3)];
      if (Math.random() < 0.3) this.addCakeLine(lane, 3, d, FLY_HEIGHT);
      return;
    }

    const free = [-1, 0, 1].filter((l) => this.busy[String(l)] <= 0).sort(() => Math.random() - 0.5);
    if (free.length === 0) return;
    const blockBudget = Math.max(0, free.length - 1);

    this.rowsSincePower++;
    const roll = Math.random();

    if (roll < 0.2) {
      const used = free.slice(0, 1 + Math.floor(Math.random() * free.length));
      for (const l of used) {
        this.addThing('barrier', l, d);
        if (Math.random() < 0.18) {
          this.addThing('cake', l, d - 90, 45);
          this.addThing('cake', l, d, 100);
          this.addThing('cake', l, d + 90, 45);
        }
      }
    } else if (roll < 0.34) {
      const used = free.slice(0, 1 + Math.floor(Math.random() * free.length));
      for (const l of used) {
        this.addThing('high', l, d);
        if (Math.random() < 0.15) this.addThing('cake', l, d, 0);
      }
    } else if (roll < 0.5 && blockBudget > 0) {
      const used = free.slice(0, Math.min(blockBudget, 1 + Math.floor(Math.random() * 2)));
      for (const l of used) this.addThing('block', l, d);
      const open = free.find((l) => !used.includes(l));
      if (open !== undefined && Math.random() < 0.18) this.addCakeLine(open, 1 + Math.floor(Math.random() * 2), d - 60);
    } else if (roll < 0.8 && blockBudget > 0) {
      // long chapel you can climb on
      const l = free[0];
      const len = 420 + Math.floor(Math.random() * 480);
      this.addThing('platform', l, d, PLATFORM_TOP, len);
      this.busy[String(l)] = len + 350;
      if (Math.random() < 0.3) {
        const count = Math.min(4, Math.floor((len - 120) / 85));
        this.addCakeLine(l, Math.max(3, count), d + 70, PLATFORM_TOP);
      }
      // sometimes a second one, or a barrier in the neighbouring lane to force the climb
      const other = free[1];
      if (other !== undefined && blockBudget > 1 && Math.random() < 0.3) {
        const len2 = 380 + Math.floor(Math.random() * 300);
        this.addThing('platform', other, d + 120, PLATFORM_TOP, len2);
        this.busy[String(other)] = len2 + 470;
        this.addCakeLine(other, Math.max(3, Math.min(4, Math.floor((len2 - 120) / 85))), d + 200, PLATFORM_TOP);
      }
    } else {
      if (Math.random() < 0.35) this.addCakeLine(free[0], 2 + Math.floor(Math.random() * 2), d - 60);
    }

    if (this.rowsSincePower >= 6 && Math.random() < 0.22) {
      const kinds: PowerKind[] = ['wings', 'magnet', 'magnet', 'double', 'double', 'shield', 'shield'];
      const pk = kinds[Math.floor(Math.random() * kinds.length)];
      const lane = free[free.length - 1];
      this.addThing('power', lane, d + 420, 0, 0, pk);
      this.rowsSincePower = 0;
    }
  }

  private spawnSkyCakes(): void {
    let lane = this.lane;
    for (let dd = 380; dd < MAX_D - 100; dd += 800) {
      lane = Math.max(-1, Math.min(1, lane + Math.floor(Math.random() * 3) - 1));
      this.addCakeLine(lane, 3, dd, FLY_HEIGHT);
    }
  }

  // ---------- collisions ----------

  private checkThings(): void {
    const flying = this.wings > 0;
    const sliding = this.slideT >= 0;

    for (const t of this.things) {
      if (t.done) continue;

      if (t.kind === 'platform') {
        if (flying) continue;
        if (Math.abs(this.laneX - t.lane) > 0.5) continue;
        if (!(t.d - 18 < 0 && t.d + t.len + 18 > 0)) continue;
        if (this.y < t.h - CLIMB_FORGIVENESS) {
          t.done = true;
          this.hurt();
          if (this.gameState() !== 'playing') return;
        }
        continue;
      }

      if (Math.abs(this.laneX - t.lane) > 0.55) continue;

      if (t.kind === 'cake' || t.kind === 'power') {
        if (Math.abs(t.d) > 38) continue;
        if (this.y < t.h - 45 || this.y > t.h + 60) continue;
        t.done = true;
        if (t.kind === 'power') {
          this.collectPower(t.pk!);
        } else {
          const gained = t.points * (this.double > 0 ? 2 : 1);
          this.score.update((s) => s + gained);
          this.pops.push({ x: W / 2 + this.laneX * LANE_W, y: PLAYER_Y - 130 - this.y, age: 0, text: `+${gained} 🍰` });
          pilgrimSfx.cake();
          if (this.score() >= WIN_SCORE) {
            this.win();
            return;
          }
        }
        continue;
      }

      if (flying) continue;
      const depth = t.kind === 'block' ? 70 : 44;
      if (Math.abs(t.d) > depth / 2 + 24) continue;

      let hit = false;
      if (t.kind === 'block') hit = this.y < 118;
      else if (t.kind === 'barrier') hit = this.y < 42;
      else if (t.kind === 'high') hit = !sliding && this.y < FLY_HEIGHT;

      if (hit && this.invuln <= 0) {
        t.done = true;
        this.hurt();
        if (this.gameState() !== 'playing') return;
      }
    }
  }

  private collectPower(pk: PowerKind): void {
    pilgrimSfx.power();
    this.flashBanner(POWER_NAME[pk], 1500);
    switch (pk) {
      case 'wings':
        this.wings = POWER_MS.wings;
        this.spawnSkyCakes();
        break;
      case 'magnet':
        this.magnet = POWER_MS.magnet;
        break;
      case 'double':
        this.double = POWER_MS.double;
        break;
      case 'shield':
        this.shield = POWER_MS.shield;
        break;
    }
  }

  private hurt(): void {
    if (this.wings > 0) return;
    if (this.shield > 0) {
      this.shield = 0;
      this.invuln = 900;
      this.shake = 180;
      pilgrimSfx.shield();
      this.flashBanner('Aureola pękła!', 900);
      return;
    }
    this.popeGap -= HIT_PENALTY;
    this.invuln = 1100;
    this.shake = 320;
    this.stumble = STUMBLE_MS;
    this.slideT = -1;
    pilgrimSfx.hit();
    if (this.popeGap <= 0) {
      this.popeGap = 0;
      this.popeGapPct.set(0);
      this.gameOver();
    } else if (this.popeGap < 120) {
      this.flashBanner('Papież tuż za tobą!', 1000);
    }
  }

  private gameOver(): void {
    this.gameState.set('over');
    cancelAnimationFrame(this.rafId);
    this.sendMusicCommand('pauseVideo');
    pilgrimSfx.over();
    this.saveBestScore();
    this.render();
  }

  private win(): void {
    if (this.gameState() !== 'playing') return;
    this.gameState.set('won');
    cancelAnimationFrame(this.rafId);
    this.sendMusicCommand('pauseVideo');
    pilgrimSfx.win();
    this.saveBestScore();
    this.render();
  }

  private saveBestScore(): void {
    if (this.score() > this.best()) {
      this.best.set(this.score());
      localStorage.setItem(BEST_SCORE_KEY, String(this.score()));
    }
  }

  // ---------- rendering ----------

  private proj(d: number, lane: number): { x: number; y: number; s: number } {
    const s = FOCAL / (FOCAL + d);
    return { x: W / 2 + lane * LANE_W * s, y: HORIZON_Y + (PLAYER_Y - HORIZON_Y) * s, s };
  }

  /** Point at distance d, lateral offset (in lanes) and height above the road. */
  private pt(d: number, lane: number, height: number): [number, number] {
    const p = this.proj(Math.max(d, -55), lane);
    return [p.x, p.y - height * p.s];
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;

    ctx.save();
    if (this.shake > 0) ctx.translate((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8);

    this.drawBackdrop();
    this.drawRoad();
    this.drawScenery();

    const platforms = this.things.filter((t) => t.kind === 'platform').sort((a, b) => b.d + b.len - (a.d + a.len));
    for (const t of platforms) this.drawPlatform(t);
    const others = this.things.filter((t) => t.kind !== 'platform').sort((a, b) => b.d - a.d);
    for (const t of others) {
      if (t.d >= 0) this.drawThing(t);
    }
    this.drawPlayer();
    for (const t of others) {
      if (t.d < 0) this.drawThing(t);
    }
    this.drawPope();

    this.drawPops();
    ctx.restore();

    this.drawDanger();
    this.drawEffects();
    this.drawBanner();
  }

  private drawBackdrop(): void {
    const ctx = this.ctx;
    const sky = ctx.createLinearGradient(0, 0, 0, HORIZON_Y);
    sky.addColorStop(0, '#6db8ff');
    sky.addColorStop(1, '#e9f6ff');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, HORIZON_Y + 2);

    ctx.fillStyle = '#fff3b0';
    ctx.beginPath();
    ctx.arc(390, 70, 30, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#8fa3c7';
    ctx.beginPath();
    ctx.moveTo(0, HORIZON_Y);
    const peaks: [number, number][] = [
      [0, 150],
      [60, 112],
      [120, 148],
      [190, 98],
      [260, 146],
      [330, 118],
      [410, 150],
      [480, 128],
    ];
    for (const [px, py] of peaks) ctx.lineTo(px, py);
    ctx.lineTo(W, HORIZON_Y);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    for (const [px, py] of [
      [60, 112],
      [190, 98],
      [330, 118],
    ]) {
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px - 14, py + 20);
      ctx.lineTo(px - 4, py + 15);
      ctx.lineTo(px + 4, py + 22);
      ctx.lineTo(px + 14, py + 20);
      ctx.closePath();
      ctx.fill();
    }

    const grass = ctx.createLinearGradient(0, HORIZON_Y, 0, H);
    grass.addColorStop(0, '#7bbf5a');
    grass.addColorStop(1, '#4f9a3c');
    ctx.fillStyle = grass;
    ctx.fillRect(0, HORIZON_Y, W, H - HORIZON_Y);
  }

  private drawRoad(): void {
    const ctx = this.ctx;
    const edge = 1.65;
    const far = this.proj(MAX_D * 3, 0);
    const nearY = H + 20;
    const nearS = (nearY - HORIZON_Y) / (PLAYER_Y - HORIZON_Y);

    ctx.fillStyle = '#5b5b66';
    ctx.beginPath();
    ctx.moveTo(W / 2 - edge * LANE_W * far.s, far.y);
    ctx.lineTo(W / 2 + edge * LANE_W * far.s, far.y);
    ctx.lineTo(W / 2 + edge * LANE_W * nearS, nearY);
    ctx.lineTo(W / 2 - edge * LANE_W * nearS, nearY);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#f0e4c8';
    ctx.lineWidth = 4;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(W / 2 + side * edge * LANE_W * far.s, far.y);
      ctx.lineTo(W / 2 + side * edge * LANE_W * nearS, nearY);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    const period = 200;
    const offset = this.dist % period;
    for (const x of [-0.5, 0.5]) {
      for (let k = 0; k < 14; k++) {
        const d0 = k * period - offset;
        const d1 = d0 + 90;
        if (d1 < -55) continue;
        const a = this.proj(Math.max(d0, -55), x);
        const b = this.proj(d1, x);
        ctx.lineWidth = Math.max(1, 5 * a.s);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }
  }

  private drawScenery(): void {
    const ctx = this.ctx;
    const period = 300;
    const offset = this.dist % period;
    const base = Math.floor(this.dist / period);
    for (let k = 14; k >= 0; k--) {
      const d = k * period - offset;
      if (d < -60) continue;
      const idx = base + k;
      for (const side of [-1, 1]) {
        const kind = (idx + (side > 0 ? 1 : 0)) % 3;
        const p = this.proj(d, side * (2.5 + (kind === 1 ? 0.4 : 0)));
        ctx.save();
        ctx.globalAlpha = Math.min(1, (MAX_D * 1.1 - d) / 500);
        if (kind === 0) this.drawTree(p.x, p.y, p.s);
        else if (kind === 1) this.drawHouse(p.x, p.y, p.s, side);
        else this.drawLamp(p.x, p.y, p.s);
        ctx.restore();
      }
    }
  }

  private drawTree(x: number, y: number, s: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#6b4a2b';
    ctx.fillRect(x - 6 * s, y - 50 * s, 12 * s, 50 * s);
    ctx.fillStyle = '#2f7d32';
    ctx.beginPath();
    ctx.arc(x, y - 80 * s, 36 * s, 0, Math.PI * 2);
    ctx.arc(x - 20 * s, y - 62 * s, 26 * s, 0, Math.PI * 2);
    ctx.arc(x + 20 * s, y - 62 * s, 26 * s, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawHouse(x: number, y: number, s: number, side: number): void {
    const ctx = this.ctx;
    const w = 90 * s;
    const h = 70 * s;
    ctx.fillStyle = '#f2e3c0';
    ctx.fillRect(x - w / 2, y - h, w, h);
    ctx.fillStyle = '#b5532f';
    ctx.beginPath();
    ctx.moveTo(x - w / 2 - 6 * s, y - h);
    ctx.lineTo(x, y - h - 34 * s);
    ctx.lineTo(x + w / 2 + 6 * s, y - h);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#6aa6d6';
    ctx.fillRect(x - side * 10 * s - 9 * s, y - h * 0.7, 18 * s, 18 * s);
    ctx.fillStyle = '#7a4a2a';
    ctx.fillRect(x + side * 20 * s - 8 * s, y - 32 * s, 16 * s, 32 * s);
  }

  private drawLamp(x: number, y: number, s: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#333';
    ctx.fillRect(x - 2.5 * s, y - 110 * s, 5 * s, 110 * s);
    ctx.fillStyle = '#ffe9a0';
    ctx.beginPath();
    ctx.arc(x, y - 114 * s, 8 * s, 0, Math.PI * 2);
    ctx.fill();
  }

  private poly(points: [number, number][], fill: string, stroke?: string): void {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  private drawPlatform(t: Thing): void {
    const dFar = t.d + t.len;
    if (dFar < -55 || t.d > MAX_D + 400) return;
    const ctx = this.ctx;
    const hw = 0.44;
    const l = t.lane;
    const top = t.h;
    const dn = Math.max(t.d, -55);
    const df = Math.min(dFar, MAX_D * 1.6);

    ctx.save();
    ctx.globalAlpha = Math.min(1, (MAX_D * 1.2 - dn) / 450) * (t.done ? 0.35 : 1);

    if (l !== 0) {
      const sx = l < 0 ? l + hw : l - hw;
      this.poly(
        [this.pt(dn, sx, 0), this.pt(dn, sx, top), this.pt(df, sx, top), this.pt(df, sx, 0)],
        '#8a8071',
        '#5d554a',
      );
    }

    this.poly(
      [this.pt(dn, l - hw, top), this.pt(dn, l + hw, top), this.pt(df, l + hw, top), this.pt(df, l - hw, top)],
      '#d9cfb8',
      '#9b917c',
    );
    ctx.strokeStyle = 'rgba(120, 105, 80, 0.55)';
    ctx.lineWidth = 1.5;
    for (let j = 0; j * 130 <= t.len; j++) {
      const dd = t.d + j * 130;
      if (dd <= dn || dd >= df) continue;
      const a = this.pt(dd, l - hw, top);
      const b = this.pt(dd, l + hw, top);
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }

    // front face
    if (t.d > -40) {
      const bl = this.pt(dn, l - hw, 0);
      const br = this.pt(dn, l + hw, 0);
      const tl = this.pt(dn, l - hw, top);
      const tr = this.pt(dn, l + hw, top);
      this.poly([bl, br, tr, tl], '#a79d8d', '#5d554a');
      const s = FOCAL / (FOCAL + dn);
      const cx = (bl[0] + br[0]) / 2;
      // roof trim
      this.poly(
        [this.pt(dn, l - hw - 0.04, top - 9), this.pt(dn, l + hw + 0.04, top - 9), this.pt(dn, l + hw + 0.04, top + 2), this.pt(dn, l - hw - 0.04, top + 2)],
        '#8a3b22',
      );
      // arch niche
      ctx.fillStyle = '#2a1a10';
      ctx.beginPath();
      ctx.arc(cx, bl[1] - 26 * s, 16 * s, Math.PI, 0);
      ctx.rect(cx - 16 * s, bl[1] - 26 * s, 32 * s, 26 * s);
      ctx.fill();
      ctx.fillStyle = '#ffd24a';
      ctx.beginPath();
      ctx.arc(cx, bl[1] - 24 * s, 4.5 * s, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawThing(t: Thing): void {
    if (t.d > MAX_D + 100 || t.d < -80) return;
    const p = this.proj(t.d, t.lane);
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = Math.min(1, (MAX_D - t.d) / 350) * (t.done && t.kind !== 'cake' ? 0.35 : 1);
    switch (t.kind) {
      case 'cake':
        this.drawCake(p.x, p.y - (t.h + 24) * p.s, 36 * p.s, this.clock / 260 + t.d / 90);
        break;
      case 'power':
        this.drawPowerItem(p.x, p.y - (t.h + 34) * p.s, p.s, t.pk!);
        break;
      case 'barrier':
        this.drawBarrier(p.x, p.y, p.s);
        break;
      case 'high':
        this.drawBanner3d(p.x, p.y, p.s);
        break;
      case 'block':
        this.drawChapel(p.x, p.y, p.s);
        break;
    }
    ctx.restore();
  }

  private drawPowerItem(x: number, y: number, s: number, pk: PowerKind): void {
    const ctx = this.ctx;
    const r = 21 * s;
    const bob = Math.sin(this.clock / 250) * 4 * s;
    ctx.save();
    ctx.translate(x, y + bob);
    ctx.shadowColor = POWER_COLOR[pk];
    ctx.shadowBlur = 16 * s;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(20, 24, 60, 0.9)';
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = Math.max(1, 3 * s);
    ctx.strokeStyle = POWER_COLOR[pk];
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = `bold ${Math.max(6, 20 * s)}px "Segoe UI Emoji", "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(POWER_ICON[pk], 0, 1 * s);
    ctx.restore();
  }

  private drawCake(x: number, y: number, size: number, bob: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y + Math.sin(bob) * size * 0.08);
    ctx.shadowColor = 'rgba(255, 226, 122, 0.9)';
    ctx.shadowBlur = 10 * (size / 36);
    const s = size;
    ctx.fillStyle = '#e3b978';
    ctx.fillRect(-s / 2, s * 0.1, s, s * 0.22);
    ctx.fillStyle = '#fff8e8';
    ctx.fillRect(-s / 2, -s * 0.16, s, s * 0.3);
    ctx.fillStyle = '#e8c48a';
    ctx.fillRect(-s / 2, -s * 0.42, s, s * 0.28);
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.arc(i * (s / 6), -s * 0.32, s * 0.035, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(120,80,30,0.45)';
    ctx.lineWidth = Math.max(0.5, s * 0.035);
    ctx.strokeRect(-s / 2, -s * 0.42, s, s * 0.84);
    ctx.restore();
  }

  private drawBarrier(x: number, y: number, s: number): void {
    const ctx = this.ctx;
    const w = 100 * s;
    const h = 34 * s;
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.beginPath();
    ctx.ellipse(x, y, w * 0.55, 6 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#555';
    ctx.fillRect(x - w / 2 + 6 * s, y - h, 6 * s, h);
    ctx.fillRect(x + w / 2 - 12 * s, y - h, 6 * s, h);
    ctx.fillStyle = '#fff';
    ctx.fillRect(x - w / 2, y - h, w, 16 * s);
    ctx.fillStyle = '#e8651b';
    const stripes = 6;
    for (let i = 0; i < stripes; i += 2) {
      ctx.fillRect(x - w / 2 + (w / stripes) * i, y - h, w / stripes, 16 * s);
    }
    ctx.strokeStyle = '#333';
    ctx.lineWidth = Math.max(1, 1.5 * s);
    ctx.strokeRect(x - w / 2, y - h, w, 16 * s);
  }

  private drawBanner3d(x: number, y: number, s: number): void {
    const ctx = this.ctx;
    const w = 104 * s;
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.beginPath();
    ctx.ellipse(x, y, w * 0.5, 5 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#5a4630';
    ctx.fillRect(x - w / 2, y - 150 * s, 7 * s, 150 * s);
    ctx.fillRect(x + w / 2 - 7 * s, y - 150 * s, 7 * s, 150 * s);
    ctx.fillStyle = '#fffaf0';
    ctx.fillRect(x - w / 2, y - 150 * s, w, 42 * s);
    ctx.strokeStyle = '#c9a227';
    ctx.lineWidth = Math.max(1, 3 * s);
    ctx.strokeRect(x - w / 2, y - 150 * s, w, 42 * s);
    ctx.fillStyle = '#b3202a';
    ctx.font = `bold ${Math.max(6, 15 * s)}px "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('WITAMY!', x, y - 129 * s);
  }

  private drawChapel(x: number, y: number, s: number): void {
    const ctx = this.ctx;
    const w = 88 * s;
    const h = 124 * s;
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.beginPath();
    ctx.ellipse(x, y, w * 0.65, 8 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#a79d8d';
    ctx.fillRect(x - w / 2, y - h, w, h);
    ctx.fillStyle = '#8a8071';
    ctx.fillRect(x - w / 2, y - h, 8 * s, h);
    ctx.fillStyle = '#7a3b22';
    ctx.beginPath();
    ctx.moveTo(x - w / 2 - 8 * s, y - h);
    ctx.lineTo(x, y - h - 42 * s);
    ctx.lineTo(x + w / 2 + 8 * s, y - h);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffd24a';
    ctx.fillRect(x - 2 * s, y - h - 64 * s, 4 * s, 26 * s);
    ctx.fillRect(x - 9 * s, y - h - 56 * s, 18 * s, 4 * s);
    ctx.fillStyle = '#2a1a10';
    ctx.beginPath();
    ctx.arc(x, y - h * 0.5, 22 * s, Math.PI, 0);
    ctx.rect(x - 22 * s, y - h * 0.5, 44 * s, h * 0.5);
    ctx.fill();
    ctx.fillStyle = '#ffd24a';
    ctx.beginPath();
    ctx.arc(x, y - h * 0.42, 6 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillRect(x - 3 * s, y - h * 0.3, 6 * s, 14 * s);
  }

  // ----- characters -----

  private drawPlayer(): void {
    const ctx = this.ctx;
    const x = W / 2 + this.laneX * LANE_W;
    const floor = this.floorAt();
    const lift = this.y;
    const sliding = this.slideT >= 0;
    const flying = this.wings > 0;
    const air = lift > floor + 1 || flying;
    const step = Math.sin(this.clock / 85);

    ctx.save();

    // shadow on whatever is below
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    const shadowY = PLAYER_Y - (flying ? 0 : floor);
    ctx.ellipse(x, shadowY, Math.max(10, 32 - (lift - floor) * 0.12), 7, 0, 0, Math.PI * 2);
    ctx.fill();

    if (this.invuln > 0 && this.shield <= 0 && Math.floor(this.invuln / 90) % 2 === 0) ctx.globalAlpha = 0.45;

    ctx.translate(x, PLAYER_Y - lift);

    // angel wings
    if (flying) {
      const flap = Math.sin(this.clock / 70) * 0.35;
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      ctx.strokeStyle = '#bcd9f5';
      ctx.lineWidth = 2;
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.translate(side * 12, -52);
        ctx.rotate(side * (0.6 + flap));
        ctx.beginPath();
        ctx.ellipse(side * 26, -6, 34, 12, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(side * 22, 8, 26, 9, 0.2 * side, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    if (sliding) {
      ctx.rotate(-1.25);
      ctx.translate(0, -8);
    } else if (this.stumble > 0) {
      ctx.rotate(Math.sin(this.clock / 40) * 0.12);
    } else if (!air) {
      ctx.translate(0, -Math.abs(step) * 4);
    }

    this.drawMinistrant(step, air, sliding);

    // shield halo
    if (this.shield > 0) {
      ctx.restore();
      ctx.save();
      ctx.translate(x, PLAYER_Y - lift - 56);
      ctx.strokeStyle = `rgba(255, 226, 122, ${0.65 + 0.25 * Math.sin(this.clock / 120)})`;
      ctx.lineWidth = 4;
      ctx.shadowColor = '#ffe27a';
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.ellipse(0, 0, 44, 62, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // magnet aura
    if (this.magnet > 0) {
      ctx.restore();
      ctx.save();
      ctx.translate(x, PLAYER_Y - lift - 56);
      ctx.strokeStyle = 'rgba(224, 107, 214, 0.5)';
      ctx.lineWidth = 3;
      const r = 50 + ((this.clock / 8) % 30);
      ctx.globalAlpha = 1 - ((r - 50) / 30) * 0.9;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }

  /** Back view of the altar boy, holding the stolen kremówka overhead. */
  private drawMinistrant(step: number, air: boolean, sliding: boolean): void {
    const ctx = this.ctx;

    // shoes
    ctx.fillStyle = '#1b1b1b';
    if (!sliding) {
      ctx.beginPath();
      ctx.ellipse(-10, air ? -3 : step * 5 - 2, 9, 5, 0, 0, Math.PI * 2);
      ctx.ellipse(10, air ? -3 : -step * 5 - 2, 9, 5, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // red cassock
    ctx.fillStyle = '#b3202a';
    ctx.strokeStyle = '#7a1219';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-17, -64);
    ctx.lineTo(17, -64);
    ctx.lineTo(27, -6);
    ctx.lineTo(-27, -6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // white surplice (komża) with lace hem
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#d6d6e2';
    ctx.beginPath();
    ctx.moveTo(-18, -62);
    ctx.lineTo(18, -62);
    ctx.lineTo(24, -26);
    for (let i = 4; i >= -4; i--) ctx.arc(i * 5.5, -26, 2.8, 0, Math.PI);
    ctx.lineTo(-24, -26);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // arms
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(-17, -58);
    ctx.lineTo(-25, -38 + (sliding ? 0 : step * 7));
    ctx.moveTo(17, -58);
    ctx.lineTo(25, -86);
    ctx.stroke();
    ctx.fillStyle = '#f1c9a0';
    ctx.beginPath();
    ctx.arc(-25, -36 + (sliding ? 0 : step * 7), 4.5, 0, Math.PI * 2);
    ctx.arc(25, -88, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // stolen kremówka
    this.drawCake(25, -102, 22, this.clock / 200);

    // head (from behind: hair)
    ctx.fillStyle = '#f1c9a0';
    ctx.fillRect(-5, -72, 10, 8);
    ctx.fillStyle = '#6b3f1d';
    ctx.beginPath();
    ctx.arc(0, -84, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#85542b';
    ctx.beginPath();
    ctx.arc(-3, -88, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f1c9a0';
    ctx.beginPath();
    ctx.arc(-17, -82, 3.5, 0, Math.PI * 2);
    ctx.arc(17, -82, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawPope(): void {
    const ctx = this.ctx;
    const scale = 1.35;
    const x = W / 2 + this.popeLaneX * LANE_W * 1.3;
    const y = PLAYER_Y + 122 + this.popeGap * 0.4;
    if (y - 150 * scale > H) return;
    const step = Math.sin(this.clock / 95 + 1.3);
    const threat = 1 - this.popeGap / POPE_MAX_GAP;

    ctx.save();
    ctx.translate(x, y + Math.abs(step) * -5);
    ctx.scale(scale, scale);

    // shoes
    ctx.fillStyle = '#7a1219';
    ctx.beginPath();
    ctx.ellipse(-11, step * 5 - 2, 10, 5.5, 0, 0, Math.PI * 2);
    ctx.ellipse(11, -step * 5 - 2, 10, 5.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // white cassock
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#c9c9d6';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-18, -66);
    ctx.lineTo(18, -66);
    ctx.lineTo(30, -6);
    ctx.lineTo(-30, -6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#e8c34d';
    ctx.fillRect(-25, -34, 50, 6);
    ctx.fillRect(-2, -62, 4, 20);
    ctx.fillRect(-7, -56, 14, 4);

    // grabbing arms stretched forward
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 9;
    const reach = 10 + threat * 14;
    ctx.beginPath();
    ctx.moveTo(-18, -60);
    ctx.lineTo(-34, -66 - reach + step * 4);
    ctx.moveTo(18, -60);
    ctx.lineTo(34, -66 - reach - step * 4);
    ctx.stroke();
    ctx.fillStyle = '#f1c9a0';
    ctx.beginPath();
    ctx.arc(-34, -68 - reach + step * 4, 5.5, 0, Math.PI * 2);
    ctx.arc(34, -68 - reach - step * 4, 5.5, 0, Math.PI * 2);
    ctx.fill();

    // head
    const hr = 24;
    const hy = -88;
    ctx.fillStyle = '#ffe27a';
    ctx.beginPath();
    ctx.arc(0, hy, hr, 0, Math.PI * 2);
    ctx.fill();
    if (this.popeImageLoaded && this.popeImage) {
      const img = this.popeImage;
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, hy, hr - 1, 0, Math.PI * 2);
      ctx.clip();
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const sx = (img.naturalWidth - side) / 2;
      const sy = (img.naturalHeight - side) / 2;
      ctx.drawImage(img, sx, sy, side, side, -hr, hy - hr, hr * 2, hr * 2);
      ctx.restore();
    }
    ctx.strokeStyle = '#e8c34d';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(0, hy, hr - 1, 0, Math.PI * 2);
    ctx.stroke();

    // angry brows
    ctx.strokeStyle = '#3a1a0a';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(-14, hy - 8);
    ctx.lineTo(-4, hy - 3);
    ctx.moveTo(14, hy - 8);
    ctx.lineTo(4, hy - 3);
    ctx.stroke();

    // zucchetto
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#c9c9d6';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(0, hy - hr + 3, 13, 6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.restore();

    // shout bubble when near
    if (this.popeGap < 150) {
      const line = POPE_LINES[Math.floor(this.clock / 2600) % POPE_LINES.length];
      ctx.save();
      ctx.font = 'bold 15px "Segoe UI", sans-serif';
      const tw = ctx.measureText(line).width + 20;
      const bx = Math.max(tw / 2 + 6, Math.min(W - tw / 2 - 6, x < W / 2 ? x + 120 : x - 120));
      const by = Math.min(H - 40, y - 135);
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#b3202a';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(bx - tw / 2, by - 16, tw, 30, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#b3202a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(line, bx, by);
      ctx.restore();
    }
  }

  private drawPops(): void {
    const ctx = this.ctx;
    for (const p of this.pops) {
      const t = p.age / 800;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.fillStyle = '#fff3cf';
      ctx.strokeStyle = '#8a5a2b';
      ctx.lineWidth = 4;
      ctx.font = 'bold 24px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeText(p.text, p.x, p.y - t * 44);
      ctx.fillText(p.text, p.x, p.y - t * 44);
      ctx.restore();
    }
  }

  private drawDanger(): void {
    if (this.popeGap >= 140) return;
    const ctx = this.ctx;
    const k = (1 - this.popeGap / 140) * (0.5 + 0.5 * Math.sin(this.clock / 110));
    const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 0.75);
    g.addColorStop(0, 'rgba(200,0,0,0)');
    g.addColorStop(1, `rgba(200,0,0,${0.5 * k})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  private drawEffects(): void {
    const ctx = this.ctx;
    const items: [PowerKind, number][] = [
      ['wings', this.wings],
      ['magnet', this.magnet],
      ['double', this.double],
      ['shield', this.shield],
    ];
    let i = 0;
    for (const [pk, left] of items) {
      if (left <= 0) continue;
      const y = 12 + i * 30;
      ctx.save();
      ctx.fillStyle = 'rgba(15, 18, 45, 0.7)';
      ctx.beginPath();
      ctx.roundRect(8, y, 112, 24, 12);
      ctx.fill();
      ctx.font = 'bold 14px "Segoe UI Emoji", "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fff';
      ctx.fillText(POWER_ICON[pk], 24, y + 13);
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.fillRect(40, y + 9, 70, 6);
      ctx.fillStyle = POWER_COLOR[pk];
      ctx.fillRect(40, y + 9, 70 * (left / POWER_MS[pk]), 6);
      ctx.restore();
      i++;
    }
  }

  private drawBanner(): void {
    if (this.bannerTimer <= 0) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = Math.min(1, this.bannerTimer / 300);
    ctx.font = 'bold 24px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#2a1a4a';
    ctx.fillStyle = '#ffe27a';
    ctx.strokeText(this.bannerText, W / 2, 130);
    ctx.fillText(this.bannerText, W / 2, 130);
    ctx.restore();
  }
}
