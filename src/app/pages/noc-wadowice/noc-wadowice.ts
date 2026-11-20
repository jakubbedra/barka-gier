import { AfterViewInit, Component, ElementRef, HostListener, OnDestroy, ViewChild, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { fnapSfx } from '../../sfx';

type Room = 'show' | 'bake' | 'store' | 'chapel' | 'hallL' | 'hallR' | 'doorL' | 'doorR';
type Side = 'L' | 'R';

interface CamDef {
  room: Room;
  name: string;
}

interface Toast {
  text: string;
  age: number;
}

const W = 720;
const H = 540;

const CAMS: CamDef[] = [
  { room: 'show', name: 'Cukiernia' },
  { room: 'bake', name: 'Piekarnia' },
  { room: 'store', name: 'Magazyn' },
  { room: 'chapel', name: 'Kaplica' },
  { room: 'hallL', name: 'Lewy korytarz' },
  { room: 'hallR', name: 'Prawy korytarz' },
];

const NEXT: Record<Room, Room[]> = {
  show: ['bake', 'chapel'],
  bake: ['show', 'store', 'hallL'],
  store: ['bake', 'hallL'],
  chapel: ['show', 'hallR'],
  hallL: ['bake', 'store', 'doorL'],
  hallR: ['chapel', 'show', 'doorR'],
  doorL: [],
  doorR: [],
};

const DIST: Record<Room, number> = { doorL: 0, doorR: 0, hallL: 1, hallR: 1, bake: 2, store: 2, chapel: 2, show: 3 };

// night: 21:37 -> 06:00, compressed into NIGHT_SECONDS of real time
const START_MIN = 21 * 60 + 37;
const END_MIN = 24 * 60 + 6 * 60;
const DURATION_MIN = END_MIN - START_MIN;
const NIGHT_SECONDS = 300;

const DRAIN_BASE = 0.11;
const DRAIN_CAM = 0.16;
const DRAIN_DOOR = 0.22;
const DRAIN_LIGHT = 0.18;

const MOVE_INTERVAL = 4.6;
const AGG_BASE = 3;
const AGG_PER_HOUR = 1.0;
const WATCHED_FACTOR = 0.3;

const SALE_EVERY_MIN = 15;
const KREMOWKA_MIN_POINTS = 21;
const KREMOWKA_MAX_POINTS = 100;

const BEST_SCORE_KEY = 'nocWadowiceBest';

const DOOR_RECT = {
  L: { x: 30, y: 90, w: 180, h: 360 },
  R: { x: 510, y: 90, w: 180, h: 360 },
};

@Component({
  selector: 'app-noc-wadowice',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './noc-wadowice.html',
  styleUrl: './noc-wadowice.scss',
})
export class NocWadowiceGame implements AfterViewInit, OnDestroy {
  @ViewChild('gameCanvas') private canvasRef!: ElementRef<HTMLCanvasElement>;

  protected readonly cams = CAMS;

  protected readonly gameState = signal<'start' | 'playing' | 'over' | 'won'>('start');
  protected readonly timeText = signal('21:37');
  protected readonly powerPct = signal(100);
  protected readonly score = signal(0);
  protected readonly best = signal(Number(localStorage.getItem(BEST_SCORE_KEY)) || 0);
  protected readonly camsUp = signal(false);
  protected readonly camIndex = signal(0);
  protected readonly leftDoor = signal(false);
  protected readonly rightDoor = signal(false);
  protected readonly leftLight = signal(false);
  protected readonly rightLight = signal(false);
  protected readonly nightPct = signal(0);
  protected readonly blackout = signal(false);
  protected readonly lowPower = computed(() => this.powerPct() <= 20);

  private ctx!: CanvasRenderingContext2D;
  private scan?: HTMLCanvasElement;
  private popeImage?: HTMLImageElement;
  private popeImageLoaded = false;

  private rafId = 0;
  private lastTimestamp = 0;
  private clock = 0;

  private elapsed = 0;
  private power = 100;
  private nextSaleMin = START_MIN + SALE_EVERY_MIN;

  private popeRoom: Room = 'show';
  private popeVariant = 0;
  private moveTimer = 9;
  private cooldown = 0;
  private attackIn = 0;
  private retreatIn = -1;
  private knocked = false;
  private stingerPlayed = false;

  private doorAnim = { L: 0, R: 0 };
  private staticT = 0;
  private flicker = 0;
  private toasts: Toast[] = [];

  private outT = 0;
  private outBarkaAt = 0;
  private outJumpAt = 0;
  private outBarkaPlayed = false;
  private jumpscareT = -1;

  ngAfterViewInit(): void {
    const canvas = this.canvasRef.nativeElement;
    canvas.width = W;
    canvas.height = H;
    this.ctx = canvas.getContext('2d')!;

    this.scan = document.createElement('canvas');
    this.scan.width = W;
    this.scan.height = H;
    const sctx = this.scan.getContext('2d')!;
    sctx.fillStyle = 'rgba(0,0,0,0.22)';
    for (let y = 0; y < H; y += 4) sctx.fillRect(0, y, W, 2);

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

  // ---------- game flow ----------

  protected startGame(): void {
    this.elapsed = 0;
    this.power = 100;
    this.nextSaleMin = START_MIN + SALE_EVERY_MIN;
    this.popeRoom = 'show';
    this.popeVariant = 0;
    this.moveTimer = 9;
    this.cooldown = 0;
    this.attackIn = 0;
    this.retreatIn = -1;
    this.knocked = false;
    this.stingerPlayed = false;
    this.doorAnim = { L: 0, R: 0 };
    this.staticT = 0;
    this.toasts = [];
    this.outT = 0;
    this.outBarkaPlayed = false;
    this.jumpscareT = -1;
    this.clock = 0;

    this.score.set(0);
    this.powerPct.set(100);
    this.timeText.set('21:37');
    this.nightPct.set(0);
    this.camsUp.set(false);
    this.camIndex.set(0);
    this.leftDoor.set(false);
    this.rightDoor.set(false);
    this.leftLight.set(false);
    this.rightLight.set(false);
    this.blackout.set(false);

    this.gameState.set('playing');
    this.lastTimestamp = performance.now();
    cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(this.loop);
  }

  private canAct(): boolean {
    return this.gameState() === 'playing' && !this.blackout() && this.jumpscareT < 0;
  }

  // ---------- controls ----------

  protected toggleDoor(side: Side): void {
    if (!this.canAct() || this.camsUp()) return;
    const sig = side === 'L' ? this.leftDoor : this.rightDoor;
    const closing = !sig();
    sig.set(closing);
    if (closing) {
      fnapSfx.door();
      (side === 'L' ? this.leftLight : this.rightLight).set(false);
    } else {
      fnapSfx.doorOpen();
    }
  }

  protected toggleLight(side: Side): void {
    if (!this.canAct() || this.camsUp()) return;
    const door = side === 'L' ? this.leftDoor() : this.rightDoor();
    if (door) return;
    const sig = side === 'L' ? this.leftLight : this.rightLight;
    sig.set(!sig());
    fnapSfx.light(sig());
  }

  protected toggleCams(): void {
    if (!this.canAct()) return;
    this.camsUp.set(!this.camsUp());
    if (this.camsUp()) {
      this.leftLight.set(false);
      this.rightLight.set(false);
    }
    this.staticT = 300;
    fnapSfx.cam();
  }

  protected selectCam(index: number): void {
    if (!this.canAct() || !this.camsUp()) return;
    if (index === this.camIndex()) return;
    this.camIndex.set(index);
    this.staticT = 220;
    fnapSfx.switch();
  }

  @HostListener('window:keydown', ['$event'])
  protected onKeyDown(event: KeyboardEvent): void {
    const k = event.key.toLowerCase();
    if (this.gameState() === 'start' && (k === ' ' || k === 'enter')) {
      event.preventDefault();
      this.startGame();
      return;
    }
    if (this.gameState() !== 'playing') return;

    if (k === 'a' || k === 'arrowleft') {
      event.preventDefault();
      if (this.camsUp()) this.selectCam((this.camIndex() + CAMS.length - 1) % CAMS.length);
      else this.toggleDoor('L');
    } else if (k === 'd' || k === 'arrowright') {
      event.preventDefault();
      if (this.camsUp()) this.selectCam((this.camIndex() + 1) % CAMS.length);
      else this.toggleDoor('R');
    } else if (k === 'q') {
      this.toggleLight('L');
    } else if (k === 'e') {
      this.toggleLight('R');
    } else if (k === ' ' || k === 'arrowup' || k === 'w' || k === 's' || k === 'arrowdown') {
      event.preventDefault();
      this.toggleCams();
    } else if (k >= '1' && k <= '6') {
      this.selectCam(Number(k) - 1);
    }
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

  private update(dt: number): void {
    const s = dt / 1000;
    this.clock += dt;
    this.staticT = Math.max(0, this.staticT - dt);
    this.flicker = Math.random();
    for (const t of this.toasts) t.age += dt;
    this.toasts = this.toasts.filter((t) => t.age < 1800);

    const L = this.leftDoor() ? 1 : 0;
    const R = this.rightDoor() ? 1 : 0;
    this.doorAnim.L += (L - this.doorAnim.L) * Math.min(1, dt * 0.018);
    this.doorAnim.R += (R - this.doorAnim.R) * Math.min(1, dt * 0.018);

    if (this.jumpscareT >= 0) {
      this.jumpscareT += dt;
      if (this.jumpscareT > 1600) this.gameOver();
      return;
    }

    this.elapsed += s;
    const minutes = START_MIN + (this.elapsed / NIGHT_SECONDS) * DURATION_MIN;
    this.updateClock(minutes);
    if (this.gameState() !== 'playing') return;

    while (minutes >= this.nextSaleMin) {
      this.nextSaleMin += SALE_EVERY_MIN;
      const pts = KREMOWKA_MIN_POINTS + Math.floor(Math.random() * (KREMOWKA_MAX_POINTS - KREMOWKA_MIN_POINTS + 1));
      this.score.update((v) => v + pts);
      this.toasts.push({ text: `+${pts} 🍰 sprzedane`, age: 0 });
      fnapSfx.sold();
    }

    if (this.blackout()) {
      this.updateBlackout(s);
      return;
    }

    this.drainPower(s);
    if (this.blackout()) return;
    this.updatePope(s);
  }

  private updateClock(minutes: number): void {
    if (minutes >= END_MIN) {
      this.win();
      return;
    }
    const m = Math.floor(minutes) % (24 * 60);
    const text = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    if (text !== this.timeText()) this.timeText.set(text);
    this.nightPct.set(Math.round(((minutes - START_MIN) / DURATION_MIN) * 100));
  }

  private drainPower(s: number): void {
    let rate = DRAIN_BASE;
    if (this.camsUp()) rate += DRAIN_CAM;
    if (this.leftDoor()) rate += DRAIN_DOOR;
    if (this.rightDoor()) rate += DRAIN_DOOR;
    if (this.leftLight()) rate += DRAIN_LIGHT;
    if (this.rightLight()) rate += DRAIN_LIGHT;
    this.power = Math.max(0, this.power - rate * s);
    const pct = Math.ceil(this.power);
    if (pct !== this.powerPct()) this.powerPct.set(pct);
    if (this.power <= 0) this.startBlackout();
  }

  private startBlackout(): void {
    this.blackout.set(true);
    this.camsUp.set(false);
    this.leftDoor.set(false);
    this.rightDoor.set(false);
    this.leftLight.set(false);
    this.rightLight.set(false);
    this.outT = 0;
    this.outBarkaPlayed = false;
    this.outBarkaAt = 5 + Math.random() * 6;
    this.outJumpAt = this.outBarkaAt + 5.8 + 2 + Math.random() * 2.5;
    this.popeRoom = 'show';
    fnapSfx.powerOut();
  }

  private updateBlackout(s: number): void {
    this.outT += s;
    if (!this.outBarkaPlayed && this.outT >= this.outBarkaAt) {
      this.outBarkaPlayed = true;
      fnapSfx.barka();
    }
    if (this.outT >= this.outJumpAt) this.startJumpscare();
  }

  // ---------- pope AI ----------

  private aggression(): number {
    const hours = (this.elapsed / NIGHT_SECONDS) * (DURATION_MIN / 60);
    return AGG_BASE + hours * AGG_PER_HOUR;
  }

  private watched(): boolean {
    return this.camsUp() && CAMS[this.camIndex()].room === this.popeRoom;
  }

  private updatePope(s: number): void {
    if (this.popeRoom === 'doorL' || this.popeRoom === 'doorR') {
      this.updateAtDoor(s);
      return;
    }

    this.cooldown = Math.max(0, this.cooldown - s);
    this.moveTimer -= s;
    if (this.moveTimer > 0) return;
    this.moveTimer = MOVE_INTERVAL * (0.8 + Math.random() * 0.4);
    if (this.cooldown > 0) return;

    let chance = Math.min(0.9, this.aggression() / 20);
    if (this.watched()) chance *= WATCHED_FACTOR;
    if (Math.random() < chance) this.movePope();
  }

  private movePope(): void {
    const options = NEXT[this.popeRoom];
    if (options.length === 0) return;
    const closer = options.filter((r) => DIST[r] < DIST[this.popeRoom]);
    let next: Room;
    if (closer.length > 0 && Math.random() < 0.65) {
      next = closer[Math.floor(Math.random() * closer.length)];
    } else {
      next = options[Math.floor(Math.random() * options.length)];
    }
    this.enterRoom(next);
  }

  private enterRoom(next: Room): void {
    const camWatching = this.camsUp() && (CAMS[this.camIndex()].room === this.popeRoom || CAMS[this.camIndex()].room === next);
    this.popeRoom = next;
    this.popeVariant = Math.random() < 0.5 ? 0 : 1;
    if (camWatching) this.staticT = 350;

    if (next === 'hallL' || next === 'hallR') {
      fnapSfx.step(next === 'hallL' ? -1 : 1, 0.16);
    } else if (next === 'doorL' || next === 'doorR') {
      fnapSfx.step(next === 'doorL' ? -1 : 1, 0.34);
      const hours = (this.elapsed / NIGHT_SECONDS) * (DURATION_MIN / 60);
      this.attackIn = Math.max(3.2, 5.8 - hours * 0.25);
      this.retreatIn = -1;
      this.knocked = false;
      this.stingerPlayed = false;
    } else {
      fnapSfx.step(next === 'bake' || next === 'store' ? -0.4 : 0.4, 0.08);
    }
  }

  private updateAtDoor(s: number): void {
    const side: Side = this.popeRoom === 'doorL' ? 'L' : 'R';
    const closed = side === 'L' ? this.leftDoor() : this.rightDoor();
    const lightOn = side === 'L' ? this.leftLight() : this.rightLight();

    if (!closed && lightOn && !this.stingerPlayed) {
      this.stingerPlayed = true;
      fnapSfx.stinger();
    }

    if (closed) {
      if (this.retreatIn < 0) this.retreatIn = 3 + Math.random() * 2;
      this.retreatIn -= s;
      if (!this.knocked && this.retreatIn < 2.2) {
        this.knocked = true;
        fnapSfx.knock();
      }
      if (this.retreatIn <= 0) {
        this.enterRoom(side === 'L' ? 'hallL' : 'hallR');
        this.cooldown = 7;
        this.moveTimer = MOVE_INTERVAL;
      }
    } else {
      this.retreatIn = -1;
      this.attackIn -= s;
      if (this.attackIn <= 0) this.startJumpscare();
    }
  }

  // ---------- end states ----------

  private startJumpscare(): void {
    if (this.jumpscareT >= 0) return;
    this.jumpscareT = 0;
    this.camsUp.set(false);
    fnapSfx.jumpscare();
  }

  private gameOver(): void {
    this.gameState.set('over');
    cancelAnimationFrame(this.rafId);
    this.saveBest();
    this.render();
  }

  private win(): void {
    if (this.gameState() !== 'playing') return;
    this.timeText.set('06:00');
    this.nightPct.set(100);
    this.gameState.set('won');
    cancelAnimationFrame(this.rafId);
    fnapSfx.bells();
    this.saveBest();
    this.render();
  }

  private saveBest(): void {
    if (this.score() > this.best()) {
      this.best.set(this.score());
      localStorage.setItem(BEST_SCORE_KEY, String(this.score()));
    }
  }

  // ---------- rendering ----------

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);

    if (this.jumpscareT >= 0 || this.gameState() === 'over') {
      this.drawJumpscare();
      return;
    }

    if (this.camsUp() && !this.blackout()) this.drawCamera();
    else this.drawOffice();

    this.drawToasts();
  }

  // ----- pope figure (front view) -----

  private drawPope(x: number, feetY: number, scale: number, alpha = 1, glow = false): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(x, feetY);
    ctx.scale(scale, scale);

    if (glow) {
      ctx.shadowColor = 'rgba(255,255,230,0.6)';
      ctx.shadowBlur = 25;
    }

    // cassock
    ctx.fillStyle = '#f4f1ea';
    ctx.strokeStyle = '#b9b5c4';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-34, -172);
    ctx.lineTo(34, -172);
    ctx.lineTo(60, 0);
    ctx.lineTo(-60, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;

    // sash and pectoral cross
    ctx.fillStyle = '#e8c34d';
    ctx.fillRect(-48, -80, 96, 12);
    ctx.fillRect(-3, -160, 6, 40);
    ctx.fillRect(-13, -146, 26, 6);

    // arms hanging
    ctx.strokeStyle = '#f4f1ea';
    ctx.lineWidth = 18;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-34, -162);
    ctx.lineTo(-56, -60);
    ctx.moveTo(34, -162);
    ctx.lineTo(56, -60);
    ctx.stroke();
    ctx.fillStyle = '#e9c39a';
    ctx.beginPath();
    ctx.arc(-57, -52, 10, 0, Math.PI * 2);
    ctx.arc(57, -52, 10, 0, Math.PI * 2);
    ctx.fill();

    // head
    const hr = 44;
    const hy = -208;
    ctx.fillStyle = '#ffe9a8';
    ctx.beginPath();
    ctx.arc(0, hy, hr, 0, Math.PI * 2);
    ctx.fill();
    if (this.popeImageLoaded && this.popeImage) {
      const img = this.popeImage;
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, hy, hr - 2, 0, Math.PI * 2);
      ctx.clip();
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const sx = (img.naturalWidth - side) / 2;
      const sy = (img.naturalHeight - side) / 2;
      ctx.drawImage(img, sx, sy, side, side, -hr, hy - hr, hr * 2, hr * 2);
      ctx.restore();
    }
    ctx.strokeStyle = '#d9b73f';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, hy, hr - 2, 0, Math.PI * 2);
    ctx.stroke();

    // brows
    ctx.strokeStyle = '#2a1408';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(-26, hy - 14);
    ctx.lineTo(-7, hy - 5);
    ctx.moveTo(26, hy - 14);
    ctx.lineTo(7, hy - 5);
    ctx.stroke();

    // zucchetto
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#b9b5c4';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.ellipse(0, hy - hr + 6, 26, 11, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  // ----- office -----

  private drawOffice(): void {
    const ctx = this.ctx;
    const dark = this.blackout();

    // wall
    const wall = ctx.createLinearGradient(0, 0, 0, H);
    wall.addColorStop(0, '#2b2036');
    wall.addColorStop(1, '#171120');
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, W, H);

    // wallpaper stripes
    ctx.fillStyle = 'rgba(255,255,255,0.025)';
    for (let x = 0; x < W; x += 36) ctx.fillRect(x, 0, 14, 450);

    // floor
    ctx.fillStyle = '#1b1410';
    ctx.fillRect(0, 450, W, H - 450);
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    for (let x = 0; x < W; x += 60) ctx.fillRect(x, 450, 2, H - 450);
    ctx.fillStyle = '#3a2a1c';
    ctx.fillRect(0, 444, W, 8);

    // framed portrait + sign
    ctx.fillStyle = '#6a4a22';
    ctx.fillRect(318, 110, 84, 104);
    ctx.fillStyle = '#d6c9a8';
    ctx.fillRect(324, 116, 72, 92);
    if (this.popeImageLoaded && this.popeImage) {
      const img = this.popeImage;
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const sx = (img.naturalWidth - side) / 2;
      const sy = (img.naturalHeight - side) / 2;
      ctx.drawImage(img, sx, sy, side, side, 326, 130, 68, 68);
    }
    ctx.fillStyle = '#e8c34d';
    ctx.font = 'bold 13px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('CUKIERNIA WADOWICKA', W / 2, 90);

    // doorways
    this.drawDoorway('L');
    this.drawDoorway('R');

    // desk
    ctx.fillStyle = '#4a321b';
    ctx.fillRect(230, 392, 260, 90);
    ctx.fillStyle = '#5c4026';
    ctx.fillRect(222, 384, 276, 14);

    // monitor
    ctx.fillStyle = '#16161c';
    ctx.fillRect(310, 318, 100, 70);
    ctx.fillStyle = dark ? '#05080a' : '#0d3b3a';
    ctx.fillRect(316, 324, 88, 56);
    if (!dark) {
      ctx.fillStyle = 'rgba(120,255,230,0.5)';
      ctx.font = 'bold 12px monospace';
      ctx.fillText('CAM', W / 2, 356);
    }
    ctx.fillStyle = '#16161c';
    ctx.fillRect(352, 388, 16, 8);

    // candle = power
    const p = this.power / 100;
    const ch = 14 + p * 40;
    ctx.fillStyle = '#f2ead2';
    ctx.fillRect(262, 384 - ch, 16, ch);
    ctx.fillStyle = '#c9bd9c';
    ctx.fillRect(262, 384 - ch, 4, ch);
    if (!dark && this.power > 0) {
      const f = 7 + Math.sin(this.clock / 90) * 1.5;
      ctx.fillStyle = 'rgba(255,200,90,0.18)';
      ctx.beginPath();
      ctx.arc(270, 384 - ch - 12, 38 * (0.6 + p * 0.5), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffb347';
      ctx.beginPath();
      ctx.ellipse(270, 384 - ch - 7, 4.5, f, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff3b0';
      ctx.beginPath();
      ctx.ellipse(270, 384 - ch - 5, 2, f * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // kremówka on desk
    this.drawCake(440, 384, 34);

    // lighting overlay
    let dim = 0.22;
    if (this.power < 20 && !dark) dim = 0.3 + (this.flicker > 0.9 ? 0.25 : 0);
    if (dark) dim = 0.82 - (Math.random() < 0.04 ? 0.35 : 0);
    ctx.fillStyle = `rgba(0,0,0,${dim})`;
    ctx.fillRect(0, 0, W, H);

    // vignette
    const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.4, W / 2, H / 2, H * 0.9);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);

    // blackout: pope eyes in the dark
    if (dark && this.outBarkaPlayed) {
      const t = this.outT - this.outBarkaAt;
      const a = Math.min(1, t / 4) * (0.6 + 0.4 * Math.sin(this.clock / 60));
      ctx.fillStyle = `rgba(255,255,230,${a})`;
      ctx.beginPath();
      ctx.arc(W / 2 - 18, 250, 5, 0, Math.PI * 2);
      ctx.arc(W / 2 + 18, 250, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawDoorway(side: Side): void {
    const ctx = this.ctx;
    const r = DOOR_RECT[side];
    const lightOn = side === 'L' ? this.leftLight() : this.rightLight();
    const anim = this.doorAnim[side];
    const atDoor = this.popeRoom === (side === 'L' ? 'doorL' : 'doorR');
    const inHall = this.popeRoom === (side === 'L' ? 'hallL' : 'hallR');

    // corridor interior
    const ix = r.x + r.w * 0.3;
    const iy = r.y + r.h * 0.22;
    const iw = r.w * 0.4;
    const ih = r.h * 0.5;
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();

    ctx.fillStyle = '#050407';
    ctx.fillRect(r.x, r.y, r.w, r.h);

    const lit = lightOn && anim < 0.5;
    const wallC = lit ? '#6d5d49' : '#0d0b10';
    const sideC = lit ? '#51443a' : '#09080c';
    const floorC = lit ? '#7a6244' : '#0b0a0d';
    const ceilC = lit ? '#41372e' : '#08070a';
    const quad = (pts: [number, number][], c: string): void => {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.closePath();
      ctx.fillStyle = c;
      ctx.fill();
    };
    quad([[r.x, r.y], [r.x + r.w, r.y], [ix + iw, iy], [ix, iy]], ceilC);
    quad([[r.x, r.y + r.h], [r.x + r.w, r.y + r.h], [ix + iw, iy + ih], [ix, iy + ih]], floorC);
    quad([[r.x, r.y], [ix, iy], [ix, iy + ih], [r.x, r.y + r.h]], sideC);
    quad([[r.x + r.w, r.y], [ix + iw, iy], [ix + iw, iy + ih], [r.x + r.w, r.y + r.h]], sideC);
    ctx.fillStyle = wallC;
    ctx.fillRect(ix, iy, iw, ih);
    if (lit) {
      ctx.fillStyle = 'rgba(255, 230, 160, 0.14)';
      ctx.fillRect(r.x, r.y, r.w, r.h);
    }

    if (lit && anim < 0.15) {
      if (atDoor) {
        this.drawPope(r.x + r.w / 2, r.y + r.h + 6, 1.22, 1, true);
      } else if (inHall) {
        this.drawPope(ix + iw / 2, iy + ih - 2, 0.3, 0.9);
      }
    } else if (atDoor && anim < 0.15) {
      // barely visible eyes in the dark doorway
      const a = 0.1 + 0.08 * Math.sin(this.clock / 300);
      ctx.fillStyle = `rgba(255,255,230,${a})`;
      ctx.beginPath();
      ctx.arc(r.x + r.w / 2 - 13, r.y + 165, 3.5, 0, Math.PI * 2);
      ctx.arc(r.x + r.w / 2 + 13, r.y + 165, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // sliding door
    const dh = r.h * anim;
    if (dh > 1) {
      const g = ctx.createLinearGradient(r.x, 0, r.x + r.w, 0);
      g.addColorStop(0, '#4a3220');
      g.addColorStop(0.5, '#5e4129');
      g.addColorStop(1, '#4a3220');
      ctx.fillStyle = g;
      ctx.fillRect(r.x, r.y, r.w, dh);
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.lineWidth = 2;
      for (let x = r.x + 30; x < r.x + r.w; x += 30) {
        ctx.beginPath();
        ctx.moveTo(x, r.y);
        ctx.lineTo(x, r.y + dh);
        ctx.stroke();
      }
      ctx.fillStyle = '#a89a78';
      ctx.fillRect(r.x, r.y + dh - 10, r.w, 10);
      if (dh > 120) {
        const cx = r.x + r.w / 2;
        const cy = r.y + dh * 0.45;
        ctx.fillStyle = '#c9a227';
        ctx.fillRect(cx - 5, cy - 40, 10, 80);
        ctx.fillRect(cx - 26, cy - 14, 52, 10);
      }
    }
    ctx.restore();

    // frame
    ctx.strokeStyle = '#2d1d10';
    ctx.lineWidth = 12;
    ctx.strokeRect(r.x - 6, r.y - 6, r.w + 12, r.h + 12);
  }

  private drawCake(x: number, feetY: number, s: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, feetY);
    ctx.fillStyle = '#e3b978';
    ctx.fillRect(-s / 2, -s * 0.32, s, s * 0.22);
    ctx.fillStyle = '#fff8e8';
    ctx.fillRect(-s / 2, -s * 0.58, s, s * 0.3);
    ctx.fillStyle = '#e8c48a';
    ctx.fillRect(-s / 2, -s * 0.84, s, s * 0.28);
    ctx.strokeStyle = 'rgba(120,80,30,0.5)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-s / 2, -s * 0.84, s, s * 0.84);
    ctx.restore();
  }

  // ----- cameras -----

  private drawCamera(): void {
    const ctx = this.ctx;
    const cam = CAMS[this.camIndex()];

    ctx.fillStyle = '#0c120e';
    ctx.fillRect(0, 0, W, H);

    this.drawRoomScene(cam.room);

    if (this.popeRoom === cam.room) {
      const spots: Record<string, [number, number, number][]> = {
        show: [[360, 335, 0.82], [470, 340, 0.8]],
        bake: [[300, 372, 0.8], [450, 366, 0.78]],
        store: [[250, 366, 0.76], [470, 360, 0.74]],
        chapel: [[360, 372, 0.84], [250, 378, 0.84]],
        hallL: [[360, 400, 0.5], [360, 440, 0.82]],
        hallR: [[360, 400, 0.5], [360, 440, 0.82]],
      };
      const [px, py, ps] = spots[cam.room][this.popeVariant];
      this.drawPope(px, py, ps, 0.95);
    }

    // CCTV post-processing
    ctx.fillStyle = 'rgba(40, 95, 55, 0.28)';
    ctx.fillRect(0, 0, W, H);

    const noiseAmount = this.staticT > 0 ? 0.55 : 0.07;
    const dots = this.staticT > 0 ? 900 : 90;
    for (let i = 0; i < dots; i++) {
      ctx.fillStyle = `rgba(255,255,255,${Math.random() * noiseAmount})`;
      ctx.fillRect(Math.random() * W, Math.random() * H, 3 + Math.random() * 14, 2);
    }
    if (this.scan) ctx.drawImage(this.scan, 0, 0);

    // glitch band
    if (Math.random() < 0.02 || this.staticT > 0) {
      ctx.fillStyle = 'rgba(180,255,200,0.12)';
      ctx.fillRect(0, Math.random() * H, W, 6 + Math.random() * 18);
    }

    const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.45, W / 2, H / 2, H * 0.9);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.6)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);

    // HUD text
    ctx.font = 'bold 20px monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#d6ffd6';
    ctx.fillText(`CAM ${this.camIndex() + 1}  ${cam.name.toUpperCase()}`, 22, 36);
    ctx.textAlign = 'right';
    ctx.fillText(this.timeText(), W - 22, 36);
    if (Math.floor(this.clock / 600) % 2 === 0) {
      ctx.fillStyle = '#ff3b3b';
      ctx.beginPath();
      ctx.arc(W - 120, 28, 7, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private box(wall: string, floor: string, side: string): { x: number; y: number; w: number; h: number } {
    const ctx = this.ctx;
    const b = { x: 150, y: 100, w: 420, h: 230 };
    const poly = (pts: [number, number][], c: string): void => {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.closePath();
      ctx.fillStyle = c;
      ctx.fill();
    };
    poly([[0, 0], [W, 0], [b.x + b.w, b.y], [b.x, b.y]], '#262626');
    poly([[0, H], [W, H], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]], floor);
    poly([[0, 0], [b.x, b.y], [b.x, b.y + b.h], [0, H]], side);
    poly([[W, 0], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [W, H]], side);
    ctx.fillStyle = wall;
    ctx.fillRect(b.x, b.y, b.w, b.h);
    return b;
  }

  private drawRoomScene(room: Room): void {
    const ctx = this.ctx;
    switch (room) {
      case 'show': {
        const b = this.box('#6b5a45', '#4a3b2c', '#54463a');
        // shelves with kremówki
        for (let row = 0; row < 3; row++) {
          ctx.fillStyle = '#3a2c1d';
          ctx.fillRect(b.x + 20, b.y + 40 + row * 55, b.w - 40, 6);
          for (let i = 0; i < 8; i++) this.drawCake(b.x + 50 + i * 46, b.y + 40 + row * 55, 26);
        }
        ctx.fillStyle = '#e8c34d';
        ctx.font = 'bold 20px "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('KREMÓWKI WADOWICKIE', W / 2, b.y + 24);
        // counter
        ctx.fillStyle = '#3d2a18';
        ctx.fillRect(b.x - 30, b.y + 170, b.w + 60, 90);
        ctx.fillStyle = 'rgba(160,220,255,0.18)';
        ctx.fillRect(b.x - 20, b.y + 178, b.w + 40, 50);
        // pedestal
        ctx.fillStyle = '#2b2118';
        ctx.fillRect(300, 320, 170, 24);
        break;
      }
      case 'bake': {
        const b = this.box('#5d5a57', '#3b3a3a', '#474543');
        for (const ox of [30, 250]) {
          ctx.fillStyle = '#2a2a2e';
          ctx.fillRect(b.x + ox, b.y + 50, 140, 150);
          ctx.fillStyle = '#ff7a21';
          ctx.fillRect(b.x + ox + 20, b.y + 90, 100, 60);
          ctx.fillStyle = 'rgba(255,200,100,0.35)';
          ctx.fillRect(b.x + ox + 20, b.y + 90, 100, 22);
          ctx.fillStyle = '#6e6e75';
          ctx.fillRect(b.x + ox + 50, b.y + 60, 40, 14);
        }
        ctx.fillStyle = '#777';
        ctx.fillRect(280, 330, 190, 20);
        ctx.fillStyle = '#555';
        ctx.fillRect(290, 350, 12, 50);
        ctx.fillRect(450, 350, 12, 50);
        for (let i = 0; i < 4; i++) {
          ctx.fillStyle = '#9a9aa2';
          ctx.beginPath();
          ctx.arc(b.x + 60 + i * 90, b.y + 20, 14, 0, Math.PI);
          ctx.fill();
        }
        break;
      }
      case 'store': {
        const b = this.box('#4f4a3e', '#35312a', '#403b31');
        const crate = (x: number, y: number, s: number): void => {
          ctx.fillStyle = '#8a6a3a';
          ctx.fillRect(x, y, s, s);
          ctx.strokeStyle = '#4a3820';
          ctx.lineWidth = 3;
          ctx.strokeRect(x, y, s, s);
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + s, y + s);
          ctx.moveTo(x + s, y);
          ctx.lineTo(x, y + s);
          ctx.stroke();
        };
        crate(b.x + 20, b.y + 130, 90);
        crate(b.x + 20, b.y + 40, 90);
        crate(b.x + 120, b.y + 160, 60);
        crate(b.x + 300, b.y + 110, 110);
        crate(b.x + 310, b.y + 10, 90);
        ctx.fillStyle = '#e8c34d';
        ctx.font = 'bold 14px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('MĄKA', b.x + 65, b.y + 180);
        ctx.fillText('CUKIER', b.x + 355, b.y + 170);
        break;
      }
      case 'chapel': {
        const b = this.box('#4c4254', '#2f2a35', '#3a3340');
        ctx.fillStyle = '#d6c9a8';
        ctx.fillRect(W / 2 - 80, b.y + 130, 160, 90);
        ctx.fillStyle = '#8a7a58';
        ctx.fillRect(W / 2 - 90, b.y + 120, 180, 14);
        ctx.fillStyle = '#e8c34d';
        ctx.fillRect(W / 2 - 7, b.y + 20, 14, 100);
        ctx.fillRect(W / 2 - 38, b.y + 48, 76, 14);
        for (const dx of [-120, 120]) {
          ctx.fillStyle = '#eee';
          ctx.fillRect(W / 2 + dx - 5, b.y + 150, 10, 40);
          ctx.fillStyle = '#ffb347';
          ctx.beginPath();
          ctx.ellipse(W / 2 + dx, b.y + 144, 5, 9 + Math.sin(this.clock / 100 + dx) * 2, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        // pews
        for (let i = 0; i < 3; i++) {
          ctx.fillStyle = '#3a2a1c';
          const y = 360 + i * 40;
          ctx.fillRect(130 - i * 25, y, 130 + i * 20, 16);
          ctx.fillRect(460 + i * 5, y, 130 + i * 20, 16);
        }
        break;
      }
      case 'hallL':
      case 'hallR': {
        const b = this.box('#1d1c22', '#34302a', '#2a2830');
        const left = room === 'hallL';
        // door at the end
        ctx.fillStyle = '#4a3220';
        ctx.fillRect(W / 2 - 40, b.y + 60, 80, 170);
        ctx.fillStyle = '#c9a227';
        ctx.fillRect(W / 2 - 3, b.y + 90, 6, 50);
        ctx.fillRect(W / 2 - 14, b.y + 106, 28, 6);
        // lamp
        ctx.fillStyle = 'rgba(255,230,160,0.25)';
        ctx.beginPath();
        ctx.arc(W / 2, 40, 60, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffe9a0';
        ctx.fillRect(W / 2 - 18, 20, 36, 8);
        // window / plant
        if (left) {
          ctx.fillStyle = '#0a1a33';
          ctx.fillRect(40, 140, 60, 120);
          ctx.fillStyle = '#e8e8c8';
          ctx.beginPath();
          ctx.arc(70, 180, 12, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = '#6a3d22';
          ctx.fillRect(612, 360, 40, 50);
          ctx.fillStyle = '#2f7d32';
          ctx.beginPath();
          ctx.arc(632, 350, 34, 0, Math.PI * 2);
          ctx.fill();
        }
        // floor stripes
        ctx.strokeStyle = 'rgba(255,255,255,0.06)';
        ctx.lineWidth = 2;
        for (let i = -3; i <= 3; i++) {
          ctx.beginPath();
          ctx.moveTo(W / 2 + i * 12, b.y + b.h);
          ctx.lineTo(W / 2 + i * 120, H);
          ctx.stroke();
        }
        break;
      }
      default:
        break;
    }
  }

  // ----- jumpscare -----

  private drawJumpscare(): void {
    const ctx = this.ctx;
    const t = Math.max(0, this.jumpscareT);
    const shakeX = (Math.random() - 0.5) * 36;
    const shakeY = (Math.random() - 0.5) * 36;
    const flash = Math.floor(t / 70) % 2 === 0;

    ctx.fillStyle = flash ? '#1a0000' : '#000';
    ctx.fillRect(0, 0, W, H);

    const zoom = 1 + Math.min(1, t / 350) * 0.55;
    ctx.save();
    ctx.translate(W / 2 + shakeX, H / 2 + 20 + shakeY);
    ctx.scale(zoom, zoom);

    // cassock hint
    ctx.fillStyle = '#f4f1ea';
    ctx.beginPath();
    ctx.moveTo(-190, 320);
    ctx.lineTo(-90, 120);
    ctx.lineTo(90, 120);
    ctx.lineTo(190, 320);
    ctx.closePath();
    ctx.fill();

    const hr = 200;
    ctx.fillStyle = '#ffe9a8';
    ctx.beginPath();
    ctx.arc(0, -20, hr, 0, Math.PI * 2);
    ctx.fill();
    if (this.popeImageLoaded && this.popeImage) {
      const img = this.popeImage;
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, -20, hr - 4, 0, Math.PI * 2);
      ctx.clip();
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const sx = (img.naturalWidth - side) / 2;
      const sy = (img.naturalHeight - side) / 2;
      ctx.drawImage(img, sx, sy, side, side, -hr, -20 - hr, hr * 2, hr * 2);
      ctx.restore();
    }
    ctx.strokeStyle = '#d9b73f';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(0, -20, hr - 4, 0, Math.PI * 2);
    ctx.stroke();

    // furious brows
    ctx.strokeStyle = '#2a1408';
    ctx.lineWidth = 18;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-120, -110);
    ctx.lineTo(-30, -60);
    ctx.moveTo(120, -110);
    ctx.lineTo(30, -60);
    ctx.stroke();

    // glowing red eyes over the photo
    ctx.fillStyle = 'rgba(255, 30, 30, 0.85)';
    ctx.shadowColor = '#ff0000';
    ctx.shadowBlur = 30;
    ctx.beginPath();
    ctx.arc(-62, -50, 13, 0, Math.PI * 2);
    ctx.arc(62, -50, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    // roaring mouth
    ctx.fillStyle = '#12000a';
    ctx.beginPath();
    ctx.ellipse(0, 105, 70, 28 + Math.abs(Math.sin(t / 45)) * 40, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = `rgba(200, 0, 0, ${0.25 + 0.2 * Math.sin(t / 40)})`;
    ctx.fillRect(0, 0, W, H);
    if (this.scan) ctx.drawImage(this.scan, 0, 0);

    if (t > 700) {
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 64px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('CO?!', W / 2 + shakeX, H - 40 + shakeY);
    }
  }

  private drawToasts(): void {
    const ctx = this.ctx;
    let i = 0;
    for (const t of this.toasts) {
      const k = t.age / 1800;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - k * k);
      ctx.font = 'bold 20px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(30, 15, 0, 0.9)';
      ctx.fillStyle = '#ffe9a8';
      const y = 70 + i * 26 - k * 20;
      ctx.strokeText(t.text, W / 2, y);
      ctx.fillText(t.text, W / 2, y);
      ctx.restore();
      i++;
    }
  }
}
