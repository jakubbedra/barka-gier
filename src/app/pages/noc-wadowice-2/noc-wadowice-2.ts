import { AfterViewInit, Component, ElementRef, HostListener, OnDestroy, ViewChild, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { fnapSfx } from '../../sfx';

type Room = 'museum' | 'nave' | 'crypt' | 'chapel' | 'choir' | 'hallL' | 'hallR' | 'doorL' | 'doorR';
type Side = 'L' | 'R';
type WalkerId = 'pope';
type Killer = WalkerId | 'organista';

interface CamDef {
  room: Room;
  name: string;
}

interface Toast {
  text: string;
  age: number;
  color: string;
}

/** Jan Paweł II walks the church room by room towards the guard room doors. */
interface Walker {
  id: WalkerId;
  room: Room;
  variant: number;
  moveTimer: number;
  cooldown: number;
  attackIn: number;
  retreatIn: number;
  knocked: boolean;
  stingerPlayed: boolean;
  /** still standing on his pedestal in the museum, like a statue */
  statue: boolean;
}

interface NightCfg {
  note: string;
  pope: number;
  organista: number;
  drain: number;
}

const W = 720;
const H = 540;

const CAMS: CamDef[] = [
  { room: 'museum', name: 'Muzeum' },
  { room: 'nave', name: 'Nawa' },
  { room: 'crypt', name: 'Krypta' },
  { room: 'chapel', name: 'Kaplica' },
  { room: 'hallL', name: 'Lewy krużganek' },
  { room: 'hallR', name: 'Prawy krużganek' },
  { room: 'choir', name: 'Chór' },
];

const NEXT: Record<Room, Room[]> = {
  museum: ['nave', 'crypt'],
  nave: ['museum', 'chapel', 'hallL'],
  crypt: ['museum', 'hallL'],
  chapel: ['nave', 'hallR'],
  choir: [],
  hallL: ['nave', 'crypt', 'doorL'],
  hallR: ['chapel', 'nave', 'doorR'],
  doorL: [],
  doorR: [],
};

const DIST: Record<Room, number> = {
  doorL: 0,
  doorR: 0,
  hallL: 1,
  hallR: 1,
  nave: 2,
  crypt: 2,
  chapel: 2,
  museum: 3,
  choir: 9,
};

/** Aggression per animatronic (0 = not on duty). Grows by AGG_PER_HOUR through the night. */
const NIGHTS: NightCfg[] = [
  {
    note:
      'Witaj w kościele-muzeum! Pilnujesz zbiorów ze stróżówki. W muzeum stoi pomnik Jana Pawła II. ' +
      'Czasem nocą schodzi z cokołu. Gdy stanie w progu, zamknij drzwi. Na chórze (kamera 7) gra organista: ' +
      'póki gra, jest dobrze, ale lubi, gdy ktoś go słucha. Gdy muzyka ucichnie, idzie do Ciebie, ' +
      'więc złap go na kamerze krużganka, to wróci do organów. W kaplicy (kamera 4) dolewaj oliwy do wiecznej lampki (R).',
    pope: 3,
    organista: 4,
    drain: 1,
  },
  {
    note:
      'Poprzedni stróż mówił, że organista gra coraz smutniej. I że pomnik w muzeum za każdym razem ' +
      'stoi trochę inaczej niż rano. Pewnie mu się wydawało.',
    pope: 5,
    organista: 6,
    drain: 1.05,
  },
  {
    note:
      'Ktoś zostawił otwarte drzwi do krypty. Nie schodź tam. Pilnuj lampki, bo po ciemku oni robią się śmielsi.',
    pope: 7,
    organista: 8,
    drain: 1.1,
  },
  {
    note:
      'Proboszcz zabronił puszczać nagrania z organami. Mówi, że nikt dziś nie gra. To kto gra?',
    pope: 9,
    organista: 9,
    drain: 1.15,
  },
  {
    note: 'Ostatnia noc. Wszyscy w kościele wiedzą, że tu jesteś. Nie zasypiaj. Nie odwracaj się.',
    pope: 12,
    organista: 11,
    drain: 1.2,
  },
];
const AGG_PER_HOUR = 0.8;

// night: 21:37 -> 06:00, compressed into NIGHT_SECONDS of real time
const START_MIN = 21 * 60 + 37;
const END_MIN = 24 * 60 + 6 * 60;
const DURATION_MIN = END_MIN - START_MIN;
const NIGHT_SECONDS = 270;
const NIGHT_HOURS = DURATION_MIN / 60;

const DRAIN_BASE = 0.11;
const DRAIN_CAM = 0.16;
const DRAIN_DOOR = 0.22;
const DRAIN_LIGHT = 0.18;

const MOVE_INTERVAL = 4.6;

const SALE_EVERY_MIN = 15;
const SALE_MIN_POINTS = 21;
const SALE_MAX_POINTS = 100;

/** Sanctuary lamp in the chapel: refill it on camera 4 or everyone grows bolder. */
const LAMP_DRAIN_BASE = 1.6;
const LAMP_DRAIN_PER_NIGHT = 0.35;
const LAMP_REFILL = 34;
const LAMP_OUT_AGG = 1.6;
const LAMP_OUT_DRAIN = 0.12;

/** Dm - Bb - Gm - A, played slowly on the choir organ. */
const ORGAN_CHORDS = [
  [146.8, 174.6, 220],
  [116.5, 146.8, 174.6],
  [98, 116.5, 146.8],
  [110, 138.6, 164.8],
];

const JUMPSCARE_MS = 1800;
const INTRO_MS = 3800;

const BEST_SCORE_KEY = 'noc2Best';
const UNLOCKED_KEY = 'noc2Night';
const BEATEN_KEY = 'noc2Beaten';

const WHISPERS = [
  'Pan kiedyś stanął nad brzegiem...',
  'Słyszysz organy?',
  'Nie jesteś tu sam.',
  'Kto zgasił lampkę?',
  'Cisza nocna...',
  'Dwudziesta pierwsza trzydzieści siedem...',
  'Czuwaj...',
];

const DEATHS: Record<Killer, { title: string; text: string }> = {
  pope: { title: 'Co?!', text: 'Jan Paweł II zszedł z pomnika i przyszedł po Ciebie.' },
  organista: { title: 'Fortissimo.', text: 'Organista zagrał Ci ostatnie amen.' },
};

const DOOR_RECT = {
  L: { x: 30, y: 90, w: 180, h: 360 },
  R: { x: 510, y: 90, w: 180, h: 360 },
};

@Component({
  selector: 'app-noc-wadowice-2',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './noc-wadowice-2.html',
  styleUrl: './noc-wadowice-2.scss',
})
export class NocWadowice2Game implements AfterViewInit, OnDestroy {
  @ViewChild('gameCanvas') private canvasRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('shell') private shellRef!: ElementRef<HTMLDivElement>;

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** Whole layout is scaled by one factor so it fills the window at any size. */
  protected readonly fitScale = signal(1);
  private resizeObs?: ResizeObserver;
  /** Canvas backing-store pixels per game unit, so the scaled-up canvas stays sharp. */
  private pixelRatio = 1;

  protected readonly cams = CAMS;
  protected readonly nightNumbers = [1, 2, 3, 4, 5];

  protected readonly gameState = signal<'start' | 'playing' | 'over' | 'won'>('start');
  protected readonly night = signal(1);
  protected readonly unlocked = signal(Math.min(5, Math.max(1, Number(localStorage.getItem(UNLOCKED_KEY)) || 1)));
  protected readonly beaten = signal(localStorage.getItem(BEATEN_KEY) === '1');
  protected readonly note = computed(() => NIGHTS[this.night() - 1].note);
  protected readonly killer = signal<Killer>('pope');
  protected readonly death = computed(() => DEATHS[this.killer()]);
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
  protected readonly organPlaying = signal(true);
  protected readonly lampPct = signal(100);
  protected readonly lampLow = computed(() => this.lampPct() <= 25);
  protected readonly onChapelCam = computed(() => this.camsUp() && CAMS[this.camIndex()].room === 'chapel');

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

  private walkers: Walker[] = [];

  private oRoom: Room = 'choir';
  private oPatience = 100;
  private oLeaving = 0;
  private oT = 0;
  private oWatch = 0;
  private oOrganT = 0;
  private oChord = 0;
  private oStinger = false;

  private lamp = 100;
  private lampOut = false;
  private pourT = 0;

  private scareT = 20;
  private heartT = 0;
  private hallT = 0;
  private hallKind: Killer = 'pope';
  private portraitEyesT = 0;
  private writeT = 0;
  private writeRoom: Room = 'nave';
  private introT = 0;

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

    this.resizeObs = new ResizeObserver(() => this.fitToWindow());
    this.resizeObs.observe(this.host.nativeElement);
    this.resizeObs.observe(this.shellRef.nativeElement);
    this.fitToWindow();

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
    this.resizeObs?.disconnect();
  }

  private fitToWindow(): void {
    const host = this.host.nativeElement;
    const shell = this.shellRef?.nativeElement;
    if (!shell || !shell.offsetWidth || !shell.offsetHeight) return;
    const scale = Math.max(0.3, Math.min(host.clientWidth / shell.offsetWidth, host.clientHeight / shell.offsetHeight));
    if (Math.abs(scale - this.fitScale()) > 0.001) this.fitScale.set(scale);

    const ratio = Math.min(3, Math.max(1, Math.ceil(scale * (window.devicePixelRatio || 1))));
    if (ratio !== this.pixelRatio && this.ctx) {
      this.pixelRatio = ratio;
      const canvas = this.canvasRef.nativeElement;
      canvas.width = W * ratio;
      canvas.height = H * ratio;
      this.render();
    }
  }

  protected selectNight(n: number): void {
    if (n < 1 || n > this.unlocked()) return;
    this.night.set(n);
  }

  protected backToMenu(): void {
    this.gameState.set('start');
    this.render();
  }

  protected nextNight(): void {
    this.startNight(Math.min(5, this.night() + 1));
  }

  protected startGame(): void {
    this.startNight(this.night());
  }

  private startNight(n: number): void {
    this.night.set(n);
    this.elapsed = 0;
    this.power = 100;
    this.nextSaleMin = START_MIN + SALE_EVERY_MIN;

    this.walkers = [this.newWalker('pope', 'museum')];

    this.scareT = 14 + Math.random() * 12;
    this.heartT = 0;
    this.hallT = 0;
    this.portraitEyesT = 0;
    this.writeT = 0;
    this.introT = INTRO_MS;
    this.lamp = 100;
    this.lampOut = false;
    this.pourT = 0;
    this.lampPct.set(100);
    this.organistReturns(100);
    this.oOrganT = 2;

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

    fnapSfx.drone();
    this.gameState.set('playing');
    this.lastTimestamp = performance.now();
    cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(this.loop);
  }

  private newWalker(id: WalkerId, room: Room): Walker {
    return {
      id,
      room,
      variant: 0,
      moveTimer: 9,
      cooldown: 0,
      attackIn: 0,
      retreatIn: -1,
      knocked: false,
      stingerPlayed: false,
      statue: true,
    };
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
    } else if (k === 'r') {
      this.refillLamp();
    } else if (k >= '1' && k <= String(CAMS.length)) {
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
    this.hallT = Math.max(0, this.hallT - dt);
    this.introT = Math.max(0, this.introT - dt);
    this.portraitEyesT = Math.max(0, this.portraitEyesT - s);
    this.writeT = Math.max(0, this.writeT - s);
    this.flicker = Math.random();
    for (const t of this.toasts) t.age += dt;
    this.toasts = this.toasts.filter((t) => t.age < 2200);

    this.doorAnim.L += ((this.leftDoor() ? 1 : 0) - this.doorAnim.L) * Math.min(1, dt * 0.018);
    this.doorAnim.R += ((this.rightDoor() ? 1 : 0) - this.doorAnim.R) * Math.min(1, dt * 0.018);

    if (this.jumpscareT >= 0) {
      this.jumpscareT += dt;
      if (this.jumpscareT > JUMPSCARE_MS) this.gameOver();
      return;
    }

    this.elapsed += s;
    const minutes = START_MIN + (this.elapsed / NIGHT_SECONDS) * DURATION_MIN;
    this.updateClock(minutes);
    if (this.gameState() !== 'playing') return;

    while (minutes >= this.nextSaleMin) {
      this.nextSaleMin += SALE_EVERY_MIN;
      const pts = SALE_MIN_POINTS + Math.floor(Math.random() * (SALE_MAX_POINTS - SALE_MIN_POINTS + 1));
      this.score.update((v) => v + pts);
      this.toast(`+${pts} 🪙 automat ze zniczami`);
      fnapSfx.sold();
    }

    if (this.blackout()) {
      this.updateBlackout(s);
      return;
    }

    this.updateLamp(s);
    this.drainPower(s);
    if (this.blackout()) return;

    for (const w of this.walkers) {
      this.updateWalker(w, s);
      if (this.jumpscareT >= 0) return;
    }
    this.updateOrganista(s);
    if (this.jumpscareT >= 0) return;
    this.updateAmbient(s);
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
    this.walkers[0].room = 'museum';
    this.oRoom = 'choir';
    this.oLeaving = 0;
    this.organPlaying.set(false);
    fnapSfx.powerOut();
  }

  private agg(who: Killer): number {
    const base = this.cfg()[who];
    if (base <= 0) return 0;
    return (base + this.hours() * AGG_PER_HOUR) * (this.lampOut ? LAMP_OUT_AGG : 1);
  }

  // ---------- jan paweł ii ----------

  private updateWalker(w: Walker, s: number): void {
    const agg = this.agg(w.id);
    if (agg <= 0) return;
    if (w.room === 'doorL' || w.room === 'doorR') {
      this.updateAtDoor(w, s);
      return;
    }

    w.cooldown = Math.max(0, w.cooldown - s);
    w.moveTimer -= s;
    if (w.moveTimer > 0) return;
    w.moveTimer = MOVE_INTERVAL * (0.8 + Math.random() * 0.4);
    if (w.cooldown > 0) return;

    let chance = Math.min(0.9, agg / 20);
    if (this.watching(w.room)) chance *= 0.3;
    if (Math.random() < chance) this.moveWalker(w);
  }

  private enterRoom(w: Walker, next: Room): void {
    const camRoom = this.camsUp() ? CAMS[this.camIndex()].room : null;
    if (camRoom === w.room || camRoom === next) this.staticT = 350;
    if (w.statue && w.room === 'museum' && next !== 'museum') {
      w.statue = false;
      if (this.night() === 1) this.toast('Cokół w muzeum jest pusty...', '#c9b8ff');
    }
    w.room = next;
    w.variant = Math.random() < 0.5 ? 0 : 1;

    if (next === 'hallL' || next === 'hallR') {
      fnapSfx.step(next === 'hallL' ? -1 : 1, 0.16);
    } else if (next === 'doorL' || next === 'doorR') {
      fnapSfx.step(next === 'doorL' ? -1 : 1, 0.34);
      w.attackIn = Math.max(3, 5.8 - this.hours() * 0.25 - (this.night() - 1) * 0.3);
      w.retreatIn = -1;
      w.knocked = false;
      w.stingerPlayed = false;
    } else {
      fnapSfx.step(next === 'crypt' || next === 'museum' ? -0.4 : 0.4, 0.08);
    }
  }

  private updateAtDoor(w: Walker, s: number): void {
    const side: Side = w.room === 'doorL' ? 'L' : 'R';
    const closed = this.doorSig(side)();
    const lightOn = this.lightSig(side)();

    if (!closed && lightOn && !w.stingerPlayed) {
      w.stingerPlayed = true;
      fnapSfx.stinger();
    }
    if (closed) {
      if (w.retreatIn < 0) w.retreatIn = 3 + Math.random() * 2;
      w.retreatIn -= s;
      if (!w.knocked && w.retreatIn < 2.2) {
        w.knocked = true;
        fnapSfx.knock();
      }
      if (w.retreatIn <= 0) {
        this.enterRoom(w, side === 'L' ? 'hallL' : 'hallR');
        w.cooldown = 7;
        w.moveTimer = MOVE_INTERVAL;
      }
    } else {
      w.retreatIn = -1;
      w.attackIn -= s;
      if (w.attackIn <= 0) this.startJumpscare('pope');
    }
  }

  // ---------- ambient dread ----------

  private updateAmbient(s: number): void {
    const threat =
      this.walkers.some((w) => w.room === 'doorL' || w.room === 'doorR') || this.oRoom === 'doorL' || this.oRoom === 'doorR';
    if (threat) {
      this.heartT -= s;
      if (this.heartT <= 0) {
        fnapSfx.heartbeat(0.22);
        this.heartT = 0.8;
      }
    }

    this.scareT -= s;
    if (this.scareT > 0) return;
    this.scareT = (18 + Math.random() * 22) / (1 + (this.night() - 1) * 0.2);

    const roll = Math.random();
    if (roll < 0.3) {
      const line = WHISPERS[Math.floor(Math.random() * WHISPERS.length)];
      fnapSfx.whisper(line);
      this.toast(line, '#ff5e5e');
    } else if (roll < 0.5) {
      this.hallKind = Math.random() < 0.5 ? 'pope' : 'organista';
      this.hallT = 110;
      fnapSfx.noiseBurst();
    } else if (roll < 0.65) {
      fnapSfx.musicBox();
    } else if (roll < 0.82) {
      this.portraitEyesT = 5;
    } else {
      this.writeRoom = (['museum', 'nave', 'crypt', 'chapel'] as Room[])[Math.floor(Math.random() * 4)];
      this.writeT = 10;
      fnapSfx.step(Math.random() < 0.5 ? -1 : 1, 0.05);
    }
  }

  // ---------- end states ----------

  private startJumpscare(who: Killer): void {
    if (this.jumpscareT >= 0) return;
    this.killer.set(who);
    this.jumpscareT = 0;
    this.camsUp.set(false);
    if (who === 'organista') fnapSfx.jumpscareOrganista();
    else fnapSfx.jumpscare();
  }

  private win(): void {
    if (this.gameState() !== 'playing') return;
    this.timeText.set('06:00');
    this.nightPct.set(100);
    this.gameState.set('won');
    cancelAnimationFrame(this.rafId);
    fnapSfx.bells();
    const n = this.night();
    if (n < 5 && n + 1 > this.unlocked()) {
      this.unlocked.set(n + 1);
      localStorage.setItem(UNLOCKED_KEY, String(n + 1));
    }
    if (n === 5) {
      this.beaten.set(true);
      localStorage.setItem(BEATEN_KEY, '1');
    }
    this.saveBest();
    this.render();
  }

  // ---------- rendering ----------

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
    ctx.clearRect(0, 0, W, H);

    if (this.jumpscareT >= 0 || this.gameState() === 'over') {
      if (this.killer() === 'organista') this.drawJumpscareOrganista();
      else this.drawJumpscarePope();
      return;
    }

    if (this.camsUp() && !this.blackout()) this.drawCamera();
    else this.drawOffice();

    if (this.hallT > 0) this.drawHallucination();
    if (this.introT > 0 && this.gameState() === 'playing') this.drawIntro();
    this.drawToasts();
  }

  private drawHallucination(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    if (this.hallKind === 'organista') this.drawOrganista(W / 2, H + 560, 3.1, 'front');
    else this.drawPope(W / 2, H + 420, 3.2);
    ctx.restore();
  }

  private canAct(): boolean {
    return this.gameState() === 'playing' && !this.blackout() && this.jumpscareT < 0;
  }

  private doorSig(side: Side) {
    return side === 'L' ? this.leftDoor : this.rightDoor;
  }

  private lightSig(side: Side) {
    return side === 'L' ? this.leftLight : this.rightLight;
  }

  protected toggleDoor(side: Side): void {
    if (!this.canAct() || this.camsUp()) return;
    const sig = this.doorSig(side);
    const closing = !sig();
    sig.set(closing);
    if (closing) {
      fnapSfx.door();
      this.lightSig(side).set(false);
    } else {
      fnapSfx.doorOpen();
    }
  }

  protected toggleLight(side: Side): void {
    if (!this.canAct() || this.camsUp()) return;
    if (this.doorSig(side)()) return;
    const sig = this.lightSig(side);
    sig.set(!sig());
    fnapSfx.light(sig());
  }

  protected refillLamp(): void {
    if (!this.canAct() || !this.onChapelCam() || this.pourT > 0 || this.lamp >= 100) return;
    this.lamp = Math.min(100, this.lamp + LAMP_REFILL);
    this.lampPct.set(Math.ceil(this.lamp));
    this.pourT = 0.45;
    fnapSfx.pour();
    if (this.lampOut) {
      this.lampOut = false;
      this.toast('🪔 Lampka znów płonie', '#ffd27a');
    }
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
    if (this.lampOut) rate += LAMP_OUT_DRAIN;
    this.spendPower(rate * this.cfg().drain * s);
  }

  private updateLamp(s: number): void {
    this.pourT = Math.max(0, this.pourT - s);
    if (this.lampOut) return;
    this.lamp = Math.max(0, this.lamp - (LAMP_DRAIN_BASE + (this.night() - 1) * LAMP_DRAIN_PER_NIGHT) * s);
    const pct = Math.ceil(this.lamp);
    if (pct !== this.lampPct()) this.lampPct.set(pct);
    if (this.lamp <= 0) {
      this.lampOut = true;
      fnapSfx.lampOut();
      this.toast('🪔 Wieczna lampka zgasła! Wszyscy robią się śmielsi...', '#ff6b6b');
    }
  }

  private spendPower(amount: number): void {
    this.power = Math.max(0, this.power - amount);
    const pct = Math.ceil(this.power);
    if (pct !== this.powerPct()) this.powerPct.set(pct);
    if (this.power <= 0 && !this.blackout()) this.startBlackout();
  }

  private updateBlackout(s: number): void {
    this.outT += s;
    if (!this.outBarkaPlayed && this.outT >= this.outBarkaAt) {
      this.outBarkaPlayed = true;
      fnapSfx.barka();
    }
    if (this.outT >= this.outJumpAt) this.startJumpscare('pope');
  }

  private cfg(): NightCfg {
    return NIGHTS[this.night() - 1];
  }

  private hours(): number {
    return (this.elapsed / NIGHT_SECONDS) * NIGHT_HOURS;
  }

  private watching(room: Room): boolean {
    return this.camsUp() && CAMS[this.camIndex()].room === room;
  }

  private moveWalker(w: Walker): void {
    const others = this.walkers.filter((o) => o !== w).map((o) => o.room);
    const options = NEXT[w.room].filter((r) => !((r === 'doorL' || r === 'doorR') && others.includes(r)));
    if (options.length === 0) return;
    const closer = options.filter((r) => DIST[r] < DIST[w.room]);
    const next =
      closer.length > 0 && Math.random() < 0.65
        ? closer[Math.floor(Math.random() * closer.length)]
        : options[Math.floor(Math.random() * options.length)];
    this.enterRoom(w, next);
  }

  /**
   * He plays on the choir loft (cam 8). Unwatched, he loses patience and the music falters;
   * when it stops he walks to the office. Hold a camera on him in the corridor to send him back,
   * or close the door on him (costs candle). An open door means death.
   */
  private updateOrganista(s: number): void {
    const agg = this.agg('organista');
    if (agg <= 0) return;

    if (this.oRoom === 'choir') {
      if (this.oLeaving > 0) {
        this.oLeaving -= s;
        if (this.oLeaving <= 0) {
          const busy = this.walkers.map((w) => w.room);
          let side: Side = Math.random() < 0.5 ? 'L' : 'R';
          if (busy.includes(side === 'L' ? 'doorL' : 'doorR')) side = side === 'L' ? 'R' : 'L';
          this.oRoom = side === 'L' ? 'hallL' : 'hallR';
          this.oT = Math.max(3, 7.5 - agg * 0.3);
          this.oWatch = 0;
          fnapSfx.step(side === 'L' ? -1 : 1, 0.12);
        }
        return;
      }
      if (this.watching('choir')) this.oPatience = Math.min(100, this.oPatience + 55 * s);
      else this.oPatience -= (1.2 + agg * 0.45) * s;

      this.oOrganT -= s;
      if (this.oOrganT <= 0 && this.oPatience > 0) {
        const chord = ORGAN_CHORDS[this.oChord++ % ORGAN_CHORDS.length];
        const k = this.oPatience / 100;
        fnapSfx.organChord(chord, 0.006 + k * 0.016, k < 0.3 ? (0.3 - k) * 0.12 : 0);
        this.oOrganT = 2.4;
      }
      this.organPlaying.set(this.oPatience > 0);
      if (this.oPatience <= 0) {
        this.oPatience = 0;
        this.oLeaving = 2.5;
        this.organPlaying.set(false);
        fnapSfx.organStop();
        this.toast('🎹 Muzyka ucichła...', '#c9b8ff');
      }
      return;
    }

    if (this.oRoom === 'hallL' || this.oRoom === 'hallR') {
      if (this.watching(this.oRoom)) {
        this.oWatch += s;
        if (this.oWatch >= 1.2) {
          this.organistReturns(70);
          this.toast('🎹 Organista wraca na chór', '#c9b8ff');
          fnapSfx.retreat();
          return;
        }
      }
      this.oT -= s;
      if (this.oT <= 0) {
        const side: Side = this.oRoom === 'hallL' ? 'L' : 'R';
        this.oRoom = side === 'L' ? 'doorL' : 'doorR';
        this.oT = Math.max(2.8, 5.2 - agg * 0.15);
        this.oStinger = false;
        fnapSfx.step(side === 'L' ? -1 : 1, 0.3);
      }
      return;
    }

    // at a door
    const side: Side = this.oRoom === 'doorL' ? 'L' : 'R';
    if (this.doorSig(side)()) {
      const lost = 3 + this.night() * 0.4;
      fnapSfx.organBang(side === 'L' ? -1 : 1);
      this.toast(`🎹 Organista uderzył akordem w drzwi (−${lost.toFixed(1)}% świeczki)`, '#c9b8ff');
      this.spendPower(lost);
      this.organistReturns(100);
      return;
    }
    if (this.lightSig(side)() && !this.oStinger) {
      this.oStinger = true;
      fnapSfx.stinger();
    }
    this.oT -= s;
    if (this.oT <= 0) this.startJumpscare('organista');
  }

  private organistReturns(patience: number): void {
    this.oRoom = 'choir';
    this.oPatience = patience;
    this.oLeaving = 0;
    this.oWatch = 0;
    this.oOrganT = 0.3;
    this.organPlaying.set(true);
  }

  private toast(text: string, color = '#ffe9a8'): void {
    this.toasts.push({ text, age: 0, color });
  }

  private gameOver(): void {
    this.gameState.set('over');
    cancelAnimationFrame(this.rafId);
    this.saveBest();
    this.render();
  }

  private saveBest(): void {
    if (this.score() > this.best()) {
      this.best.set(this.score());
      localStorage.setItem(BEST_SCORE_KEY, String(this.score()));
    }
  }

  private drawIntro(): void {
    const ctx = this.ctx;
    const t = this.introT / INTRO_MS;
    const a = Math.min(1, t * 2.2);
    ctx.save();
    ctx.fillStyle = `rgba(0,0,0,${0.85 * a})`;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = a;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#e8dcc0';
    ctx.font = 'bold 64px Georgia, serif';
    ctx.fillText(`Noc ${this.night()}`, W / 2 + (Math.random() - 0.5) * 2, H / 2 - 10);
    ctx.font = '24px monospace';
    ctx.fillStyle = '#b54646';
    ctx.fillText('21:37', W / 2, H / 2 + 36);
    ctx.restore();
  }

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

  /** Old organist: bald crown, wild white hair, grey cardigan; sings with his eyes shut. */
  private drawOrganista(x: number, feetY: number, scale: number, pose: 'back' | 'front', alpha = 1, glow = false): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(x, feetY);
    ctx.scale(scale, scale);
    if (glow) {
      ctx.shadowColor = 'rgba(220,210,255,0.5)';
      ctx.shadowBlur = 22;
    }
    // trousers and cardigan
    ctx.fillStyle = '#1c1b22';
    ctx.fillRect(-30, -90, 26, 90);
    ctx.fillRect(4, -90, 26, 90);
    ctx.fillStyle = '#3d4038';
    ctx.beginPath();
    ctx.moveTo(-36, -200);
    ctx.lineTo(36, -200);
    ctx.lineTo(46, -84);
    ctx.lineTo(-46, -84);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;
    if (pose === 'front') {
      ctx.fillStyle = '#e8e4da';
      ctx.beginPath();
      ctx.moveTo(-12, -200);
      ctx.lineTo(12, -200);
      ctx.lineTo(0, -160);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#6b6450';
      for (let by = -176; by < -90; by += 16) {
        ctx.beginPath();
        ctx.arc(0, by, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // long arms with spidery fingers
    ctx.strokeStyle = '#3d4038';
    ctx.lineWidth = 13;
    ctx.lineCap = 'round';
    const lift = pose === 'back' ? Math.sin(this.clock / 160) * 6 : 0;
    ctx.beginPath();
    ctx.moveTo(-32, -192);
    ctx.lineTo(-54, -110 - lift);
    ctx.moveTo(32, -192);
    ctx.lineTo(54, -110 + lift);
    ctx.stroke();
    ctx.strokeStyle = '#d8cfc0';
    ctx.lineWidth = 2.5;
    for (const sx of [-1, 1]) {
      for (let f = 0; f < 5; f++) {
        ctx.beginPath();
        ctx.moveTo(sx * 54 + (f - 2) * 3, -106);
        ctx.lineTo(sx * 56 + (f - 2) * 5, -82 + (f % 2) * 5);
        ctx.stroke();
      }
    }
    // head
    const bob = pose === 'back' ? Math.sin(this.clock / 300) * 4 : 0;
    const hy = -228 + bob;
    ctx.fillStyle = '#d8cfc0';
    ctx.beginPath();
    ctx.ellipse(0, hy, 25, 30, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f1efe8';
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 5; i++) {
        ctx.beginPath();
        ctx.ellipse(sx * (24 + i * 2), hy - 6 + i * 7, 9, 5, sx * (0.6 + i * 0.15), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (pose === 'front') {
      // eyes shut in rapture, mouth wide open singing
      ctx.strokeStyle = '#2a1a14';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(-9, hy - 2, 6, Math.PI * 0.1, Math.PI * 0.9);
      ctx.moveTo(15, hy - 1);
      ctx.arc(9, hy - 2, 6, Math.PI * 0.1, Math.PI * 0.9);
      ctx.stroke();
      ctx.fillStyle = '#140608';
      ctx.beginPath();
      ctx.ellipse(0, hy + 15, 7, 10 + Math.abs(Math.sin(this.clock / 260)) * 3, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawOrganistaOnCam(room: Room): void {
    if (this.agg('organista') <= 0) return;
    if (room === 'choir' && this.oRoom === 'choir' && this.oLeaving <= 0) {
      if (this.oPatience < 25) {
        // stopped playing and turned to stare at the camera
        this.drawOrganista(W / 2 - 10, 380, 1.0, 'front');
      } else {
        // seated: clip his legs at the bench, then draw the bench seat over him
        const ctx = this.ctx;
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, W, 398);
        ctx.clip();
        this.drawOrganista(W / 2, 452, 0.95, 'back');
        ctx.restore();
        ctx.fillStyle = '#4a321b';
        ctx.fillRect(W / 2 - 90, 392, 180, 14);
      }
    } else if (room === this.oRoom && (room === 'hallL' || room === 'hallR')) {
      const k = 1 - Math.max(0, this.oT) / 7.5;
      this.drawOrganista(W / 2 + 20, 400 + k * 50, 0.55 + k * 0.35, 'front', 0.95);
    }
  }

  /** Red sanctuary lamp hanging on a chain; the flame shrinks with the oil level. */
  private drawSanctuaryLamp(x: number, top: number): void {
    const ctx = this.ctx;
    const k = this.lamp / 100;
    const sway = Math.sin(this.clock / 900) * 3;
    ctx.save();
    ctx.strokeStyle = '#9a8a5a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x + sway, top + 70);
    ctx.stroke();
    const cx = x + sway;
    const cy = top + 86;
    if (!this.lampOut) {
      const g = ctx.createRadialGradient(cx, cy - 6, 0, cx, cy - 6, 30 + k * 50);
      g.addColorStop(0, `rgba(255,60,40,${0.25 + k * 0.35})`);
      g.addColorStop(1, 'rgba(255,60,40,0)');
      ctx.fillStyle = g;
      ctx.fillRect(cx - 90, cy - 90, 180, 180);
      ctx.fillStyle = '#ffcf70';
      ctx.beginPath();
      ctx.ellipse(cx, cy - 10, 3 + k * 2, (3 + k * 7) * (0.9 + Math.random() * 0.2), 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = this.lampOut ? '#3a0d10' : '#b3141e';
    ctx.beginPath();
    ctx.moveTo(cx - 14, cy - 8);
    ctx.lineTo(cx + 14, cy - 8);
    ctx.lineTo(cx + 9, cy + 14);
    ctx.lineTo(cx - 9, cy + 14);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#c9a227';
    ctx.fillRect(cx - 16, cy - 10, 32, 4);
    ctx.fillRect(cx - 6, cy + 14, 12, 4);
    if (this.onChapelCam() && this.lamp < 100) {
      ctx.font = 'bold 16px monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = this.lampOut || this.lamp < 25 ? '#ff8080' : '#ffe0a0';
      ctx.fillText(this.lampOut ? 'ZGASŁA! [R]' : `OLIWA ${Math.ceil(this.lamp)}% [R]`, cx, cy + 40);
    }
    ctx.restore();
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

  private jumpText(text: string, t: number, shakeX: number, shakeY: number, color = '#fff'): void {
    if (t <= 700) return;
    const ctx = this.ctx;
    ctx.font = 'bold 60px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 8;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.strokeText(text, W / 2 + shakeX, H - 40 + shakeY);
    ctx.fillStyle = color;
    ctx.fillText(text, W / 2 + shakeX, H - 40 + shakeY);
  }

  private drawJumpscarePope(): void {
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

    ctx.strokeStyle = '#2a1408';
    ctx.lineWidth = 18;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-120, -110);
    ctx.lineTo(-30, -60);
    ctx.moveTo(120, -110);
    ctx.lineTo(30, -60);
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 30, 30, 0.85)';
    ctx.shadowColor = '#ff0000';
    ctx.shadowBlur = 30;
    ctx.beginPath();
    ctx.arc(-62, -50, 13, 0, Math.PI * 2);
    ctx.arc(62, -50, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.fillStyle = '#12000a';
    ctx.beginPath();
    ctx.ellipse(0, 105, 70, 28 + Math.abs(Math.sin(t / 45)) * 40, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = `rgba(200, 0, 0, ${0.25 + 0.2 * Math.sin(t / 40)})`;
    ctx.fillRect(0, 0, W, H);
    if (this.scan) ctx.drawImage(this.scan, 0, 0);
    this.jumpText('CO?!', t, shakeX, shakeY);
  }

  /** Pipes roar, smoke pours out, and the organist lunges forward with rolled-back eyes, hands hammering the keys. */
  private drawJumpscareOrganista(): void {
    const ctx = this.ctx;
    const t = Math.max(0, this.jumpscareT);
    const shakeX = (Math.random() - 0.5) * 30;
    const shakeY = (Math.random() - 0.5) * 30;

    ctx.fillStyle = '#0b0806';
    ctx.fillRect(0, 0, W, H);
    // wall of pipes
    for (let i = 0; i < 18; i++) {
      const px = i * 42 + shakeX * 0.3;
      const ph = 300 + Math.abs(Math.sin(i * 1.7)) * 200;
      ctx.fillStyle = i % 2 ? '#7a6322' : '#a88a33';
      ctx.fillRect(px, H - ph, 30, ph);
      // smoke bursting from the pipes
      const puff = (t / 700 + i * 0.13) % 1;
      ctx.fillStyle = `rgba(210,205,195,${0.35 * (1 - puff)})`;
      ctx.beginPath();
      ctx.arc(px + 15, H - ph - puff * 90, 14 + puff * 40, 0, Math.PI * 2);
      ctx.fill();
    }

    const zoom = 0.55 + Math.min(1, t / 280) * 0.8;
    ctx.save();
    ctx.translate(W / 2 + shakeX, H / 2 + shakeY);
    ctx.scale(zoom, zoom);
    ctx.fillStyle = '#d8cfc0';
    ctx.beginPath();
    ctx.ellipse(0, 0, 150, 185, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f1efe8';
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 7; i++) {
        ctx.beginPath();
        ctx.ellipse(sx * (140 + i * 8), -40 + i * 30, 50, 24, sx * (0.5 + i * 0.12), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // rolled-back white eyes
    ctx.fillStyle = '#fbfaf2';
    ctx.beginPath();
    ctx.ellipse(-55, -20, 38, 28, 0, 0, Math.PI * 2);
    ctx.ellipse(55, -20, 38, 28, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#5a4a40';
    ctx.beginPath();
    ctx.ellipse(-55, -46, 14, 6, 0, 0, Math.PI);
    ctx.ellipse(55, -46, 14, 6, 0, 0, Math.PI);
    ctx.fill();
    ctx.strokeStyle = 'rgba(190,40,40,0.6)';
    ctx.lineWidth = 2;
    for (const ex of [-55, 55]) {
      for (let i = 0; i < 5; i++) {
        ctx.beginPath();
        ctx.moveTo(ex - 36 + i * 3, -14 + i * 4);
        ctx.lineTo(ex - 12, -22 + i * 2);
        ctx.stroke();
      }
    }
    // singing mouth
    ctx.fillStyle = '#120405';
    ctx.beginPath();
    ctx.ellipse(0, 100, 55, 40 + Math.abs(Math.sin(t / 50)) * 45, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // keyboard and hammering hands at the bottom
    const ky = H - 70;
    ctx.fillStyle = '#efe8d4';
    ctx.fillRect(0, ky, W, 70);
    ctx.fillStyle = '#111';
    for (let i = 0; i < 40; i++) if (i % 7 !== 2 && i % 7 !== 6) ctx.fillRect(i * 20 + 13, ky, 11, 42);
    for (const sx of [-1, 1]) {
      const hx = W / 2 + sx * 170;
      const hy = ky - 20 + Math.abs(Math.sin(t / 70 + (sx > 0 ? 1 : 0))) * 30;
      ctx.fillStyle = '#a8977f';
      ctx.strokeStyle = '#3a2c20';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.ellipse(hx, hy, 70, 34, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#a8977f';
      ctx.lineWidth = 12;
      ctx.lineCap = 'round';
      for (let f = 0; f < 5; f++) {
        ctx.beginPath();
        ctx.moveTo(hx + (f - 2) * 22, hy + 10);
        ctx.lineTo(hx + (f - 2) * 26, hy + 46);
        ctx.stroke();
      }
    }

    ctx.fillStyle = `rgba(120, 90, 20, ${0.15 + 0.12 * Math.sin(t / 45)})`;
    ctx.fillRect(0, 0, W, H);
    if (this.scan) ctx.drawImage(this.scan, 0, 0);
    this.jumpText('ŚPIEWAJ ZE MNĄ', t, shakeX, shakeY, '#ffe6a0');
  }

  private drawToasts(): void {
    const ctx = this.ctx;
    let i = 0;
    for (const t of this.toasts) {
      const k = t.age / 2200;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - k * k);
      ctx.font = 'bold 20px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(20, 5, 0, 0.9)';
      ctx.fillStyle = t.color;
      const y = 70 + i * 26 - k * 20;
      ctx.strokeText(t.text, W / 2, y);
      ctx.fillText(t.text, W / 2, y);
      ctx.restore();
      i++;
    }
  }

  // ----- guard room (office) -----

  private drawOffice(): void {
    const ctx = this.ctx;
    const dark = this.blackout();

    // stone wall
    const wall = ctx.createLinearGradient(0, 0, 0, H);
    wall.addColorStop(0, '#2c2a2e');
    wall.addColorStop(1, '#141316');
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 2;
    for (let row = 0; row < 12; row++) {
      const y = row * 38;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
      for (let x = (row % 2) * 40; x < W; x += 80) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + 38);
        ctx.stroke();
      }
    }

    ctx.fillStyle = '#1a1512';
    ctx.fillRect(0, 450, W, H - 450);
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    for (let x = 0; x < W; x += 60) ctx.fillRect(x, 450, 2, H - 450);
    ctx.fillStyle = '#3a2f26';
    ctx.fillRect(0, 444, W, 8);

    this.drawPortrait();

    ctx.fillStyle = '#d9c27a';
    ctx.font = 'bold 13px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('KOŚCIÓŁ-MUZEUM · STRÓŻÓWKA', W / 2, 90);

    this.drawDoorway('L');
    this.drawDoorway('R');

    // desk
    ctx.fillStyle = '#3e2a17';
    ctx.fillRect(230, 392, 260, 90);
    ctx.fillStyle = '#523821';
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

    // guest book and a ring of keys
    ctx.fillStyle = '#5a1f1f';
    ctx.fillRect(420, 368, 54, 16);
    ctx.fillStyle = '#e8e0c8';
    ctx.fillRect(424, 365, 46, 4);
    ctx.strokeStyle = '#b89a3c';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(458, 380, 7, 0, Math.PI * 2);
    ctx.stroke();

    // lighting overlay
    let dim = 0.24 + (this.night() - 1) * 0.04 + (this.lampOut ? 0.12 : 0);
    if (this.power < 20 && !dark) dim = 0.34 + (this.flicker > 0.9 ? 0.25 : 0);
    if (dark) dim = 0.82 - (Math.random() < 0.04 ? 0.35 : 0);
    ctx.fillStyle = `rgba(0,0,0,${dim})`;
    ctx.fillRect(0, 0, W, H);

    const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.4, W / 2, H / 2, H * 0.9);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.6)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);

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

  /** Portrait of John Paul II above the desk; its eyes glow during scares. */
  private drawPortrait(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(360, 162);
    ctx.fillStyle = '#6a4a22';
    ctx.fillRect(-42, -52, 84, 104);
    ctx.fillStyle = '#d6c9a8';
    ctx.fillRect(-36, -46, 72, 92);
    if (this.popeImageLoaded && this.popeImage) {
      const img = this.popeImage;
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const sx = (img.naturalWidth - side) / 2;
      const sy = (img.naturalHeight - side) / 2;
      ctx.drawImage(img, sx, sy, side, side, -34, -32, 68, 68);
    }
    if (this.portraitEyesT > 0) {
      ctx.fillStyle = `rgba(255,20,20,${0.5 + Math.min(1, this.portraitEyesT) * 0.5})`;
      ctx.shadowColor = '#f00';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(-12, -6, 3, 0, Math.PI * 2);
      ctx.arc(12, -6, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawDoorway(side: Side): void {
    const ctx = this.ctx;
    const r = DOOR_RECT[side];
    const lightOn = this.lightSig(side)();
    const anim = this.doorAnim[side];
    const atDoor = this.walkers.find((w) => this.agg(w.id) > 0 && w.room === (side === 'L' ? 'doorL' : 'doorR'));
    const inHall = this.walkers.find((w) => this.agg(w.id) > 0 && w.room === (side === 'L' ? 'hallL' : 'hallR'));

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
    const wallC = lit ? '#6a6258' : '#0d0b10';
    const sideC = lit ? '#4e4840' : '#09080c';
    const floorC = lit ? '#6e6250' : '#0b0a0d';
    const ceilC = lit ? '#3e3a34' : '#08070a';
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

    const oHere = this.agg('organista') > 0 ? this.oRoom : null;
    const organAtDoor = oHere === (side === 'L' ? 'doorL' : 'doorR');
    const organInHall = oHere === (side === 'L' ? 'hallL' : 'hallR');
    if (lit && anim < 0.15) {
      if (atDoor) this.drawPope(r.x + r.w / 2, r.y + r.h + 6, 1.22, 1, true);
      else if (organAtDoor) this.drawOrganista(r.x + r.w / 2, r.y + r.h + 6, 1.15, 'front', 1, true);
      else if (inHall) this.drawPope(ix + iw / 2, iy + ih - 2, 0.3, 0.9);
      else if (organInHall) this.drawOrganista(ix + iw / 2, iy + ih - 2, 0.3, 'front', 0.9);
    } else if (anim < 0.15 && (atDoor || organAtDoor)) {
      const a = 0.1 + 0.08 * Math.sin(this.clock / 300);
      const cx = r.x + r.w / 2;
      ctx.fillStyle = `rgba(255,255,230,${a})`;
      ctx.beginPath();
      if (atDoor) {
        ctx.arc(cx - 13, r.y + 165, 3.5, 0, Math.PI * 2);
        ctx.arc(cx + 13, r.y + 165, 3.5, 0, Math.PI * 2);
      } else {
        ctx.ellipse(cx - 30, r.y + 92, 12, 8, 0.6, 0, Math.PI * 2);
        ctx.ellipse(cx + 30, r.y + 92, 12, 8, -0.6, 0, Math.PI * 2);
      }
      ctx.fill();
    }

    // heavy oak door
    const dh = r.h * anim;
    if (dh > 1) {
      const g = ctx.createLinearGradient(r.x, 0, r.x + r.w, 0);
      g.addColorStop(0, '#3b2614');
      g.addColorStop(0.5, '#4f341c');
      g.addColorStop(1, '#3b2614');
      ctx.fillStyle = g;
      ctx.fillRect(r.x, r.y, r.w, dh);
      ctx.fillStyle = '#2a2a2e';
      for (const by of [0.2, 0.75]) if (dh > r.h * by) ctx.fillRect(r.x, r.y + r.h * by, r.w, 12);
      ctx.fillStyle = '#8f8a80';
      for (let x = r.x + 14; x < r.x + r.w; x += 30) {
        for (const by of [0.2, 0.75]) {
          if (dh > r.h * by) {
            ctx.beginPath();
            ctx.arc(x, r.y + r.h * by + 6, 3, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
      ctx.fillStyle = '#a89a78';
      ctx.fillRect(r.x, r.y + dh - 10, r.w, 10);
    }
    ctx.restore();

    // pointed gothic arch frame
    ctx.strokeStyle = '#2b2722';
    ctx.lineWidth = 12;
    ctx.strokeRect(r.x - 6, r.y - 6, r.w + 12, r.h + 12);
  }

  // ----- cameras -----

  private drawCamera(): void {
    const ctx = this.ctx;
    const cam = CAMS[this.camIndex()];

    ctx.fillStyle = '#0c120e';
    ctx.fillRect(0, 0, W, H);

    this.drawRoomScene(cam.room);
    if (this.writeT > 0 && this.writeRoom === cam.room) this.drawWallWriting();

    const spots: Partial<Record<Room, [number, number, number][]>> = {
      museum: [[300, 372, 0.8], [470, 370, 0.78]],
      nave: [[360, 392, 0.78], [250, 400, 0.8]],
      crypt: [[300, 380, 0.78], [450, 376, 0.76]],
      chapel: [[300, 372, 0.84], [250, 378, 0.84]],
      hallL: [[360, 400, 0.5], [360, 440, 0.82]],
      hallR: [[360, 400, 0.5], [360, 440, 0.82]],
    };
    for (const w of this.walkers) {
      if (this.agg(w.id) <= 0 || w.room !== cam.room) continue;
      if (w.statue && w.room === 'museum') {
        // still on the pedestal: grey, like a monument
        ctx.save();
        ctx.filter = 'grayscale(1) brightness(0.8)';
        this.drawPope(W / 2, 330, 0.72);
        ctx.restore();
        continue;
      }
      const list = spots[cam.room];
      if (!list) continue;
      const [px, py, ps] = list[w.variant];
      this.drawPope(px, py, ps, 0.95);
    }
    this.drawOrganistaOnCam(cam.room);

    ctx.fillStyle = 'rgba(40, 95, 55, 0.28)';
    ctx.fillRect(0, 0, W, H);

    const noiseAmount = this.staticT > 0 ? 0.55 : 0.07;
    const dots = this.staticT > 0 ? 900 : 90;
    for (let i = 0; i < dots; i++) {
      ctx.fillStyle = `rgba(255,255,255,${Math.random() * noiseAmount})`;
      ctx.fillRect(Math.random() * W, Math.random() * H, 3 + Math.random() * 14, 2);
    }
    if (this.scan) ctx.drawImage(this.scan, 0, 0);

    if (Math.random() < 0.02 || this.staticT > 0) {
      ctx.fillStyle = 'rgba(180,255,200,0.12)';
      ctx.fillRect(0, Math.random() * H, W, 6 + Math.random() * 18);
    }

    const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.45, W / 2, H / 2, H * 0.9);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.6)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);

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

  private drawWallWriting(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = Math.min(1, this.writeT / 2);
    ctx.fillStyle = '#9e0f14';
    ctx.font = 'bold 44px "Comic Sans MS", "Segoe Print", cursive';
    ctx.textAlign = 'center';
    ctx.rotate(-0.03);
    ctx.fillText('NIE ŚPIJ', W / 2, 190);
    for (let i = 0; i < 6; i++) {
      const dx = W / 2 - 100 + i * 40;
      ctx.fillRect(dx, 194, 3, 10 + ((i * 37) % 30));
    }
    ctx.restore();
  }

  private stainedGlass(x: number, y: number, w: number, h: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x, y + h);
    ctx.lineTo(x, y + w / 2);
    ctx.arc(x + w / 2, y + w / 2, w / 2, Math.PI, 0);
    ctx.lineTo(x + w, y + h);
    ctx.closePath();
    ctx.clip();
    const colors = ['#7a1a2a', '#1d3f7a', '#2f6b34', '#a8841f', '#5b2a7a'];
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 3; j++) {
        ctx.fillStyle = colors[(i * 3 + j) % colors.length];
        ctx.fillRect(x + j * (w / 3), y + i * (h / 6), w / 3, h / 6);
      }
    }
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 3;
    for (let j = 1; j < 3; j++) {
      ctx.beginPath();
      ctx.moveTo(x + j * (w / 3), y);
      ctx.lineTo(x + j * (w / 3), y + h);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawRoomScene(room: Room): void {
    const ctx = this.ctx;
    switch (room) {
      case 'museum': {
        const b = this.box('#4d4640', '#33302c', '#3d3833');
        ctx.fillStyle = '#d9c27a';
        ctx.font = 'bold 18px Georgia, serif';
        ctx.textAlign = 'center';
        ctx.fillText('MUZEUM JANA PAWŁA II', W / 2, b.y + 24);
        // glass display cases with relics
        const showcase = (x: number, label: string, draw: (cx: number, cy: number) => void): void => {
          ctx.fillStyle = '#3b2616';
          ctx.fillRect(x - 46, b.y + 150, 92, 70);
          ctx.fillStyle = 'rgba(170,220,255,0.16)';
          ctx.fillRect(x - 42, b.y + 70, 84, 80);
          ctx.strokeStyle = 'rgba(200,230,255,0.5)';
          ctx.lineWidth = 2;
          ctx.strokeRect(x - 42, b.y + 70, 84, 80);
          draw(x, b.y + 140);
          ctx.fillStyle = '#c9bf9e';
          ctx.font = '11px sans-serif';
          ctx.fillText(label, x, b.y + 172);
        };
        showcase(b.x + 60, 'buty', (cx, cy) => {
          ctx.fillStyle = '#9e1a1a';
          ctx.beginPath();
          ctx.ellipse(cx - 12, cy - 6, 14, 7, 0, 0, Math.PI * 2);
          ctx.ellipse(cx + 14, cy - 6, 14, 7, 0, 0, Math.PI * 2);
          ctx.fill();
        });
        showcase(b.x + b.w - 60, 'narty', (cx, cy) => {
          ctx.strokeStyle = '#d24b2a';
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.moveTo(cx - 10, cy - 60);
          ctx.lineTo(cx - 6, cy);
          ctx.moveTo(cx + 8, cy - 60);
          ctx.lineTo(cx + 12, cy);
          ctx.stroke();
        });
        showcase(b.x + b.w - 150, 'kremówka', (cx, cy) => {
          ctx.fillStyle = '#e3b978';
          ctx.fillRect(cx - 14, cy - 8, 28, 6);
          ctx.fillStyle = '#fff8e8';
          ctx.fillRect(cx - 14, cy - 16, 28, 8);
          ctx.fillStyle = '#e8c48a';
          ctx.fillRect(cx - 14, cy - 22, 28, 6);
          ctx.strokeStyle = 'rgba(255,255,255,0.5)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(cx, cy - 12, 22, Math.PI, 0);
          ctx.stroke();
        });
        // the pedestal of the monument
        ctx.fillStyle = '#6b6560';
        ctx.fillRect(W / 2 - 60, 330, 120, 40);
        ctx.fillStyle = '#7d7771';
        ctx.fillRect(W / 2 - 70, 322, 140, 10);
        ctx.fillStyle = '#d9c27a';
        ctx.font = 'bold 11px Georgia, serif';
        ctx.fillText('JAN PAWEŁ II', W / 2, 352);
        break;
      }
      case 'nave': {
        const b = this.box('#3d3a44', '#2a2630', '#34313a');
        this.stainedGlass(b.x + 30, b.y + 20, 60, 130);
        this.stainedGlass(b.x + b.w - 90, b.y + 20, 60, 130);
        // altar and crucifix at the end of the nave
        ctx.fillStyle = '#d6c9a8';
        ctx.fillRect(W / 2 - 70, b.y + 150, 140, 70);
        ctx.fillStyle = '#8a7a58';
        ctx.fillRect(W / 2 - 78, b.y + 142, 156, 12);
        ctx.fillStyle = '#e8c34d';
        ctx.fillRect(W / 2 - 6, b.y + 30, 12, 100);
        ctx.fillRect(W / 2 - 32, b.y + 56, 64, 12);
        // pews on both sides of the aisle
        for (let i = 0; i < 4; i++) {
          ctx.fillStyle = '#3a2a1c';
          const y = 350 + i * 44;
          ctx.fillRect(110 - i * 30, y, 190 + i * 10, 18);
          ctx.fillRect(420 + i * 20, y, 190 + i * 10, 18);
        }
        break;
      }
      case 'crypt': {
        const b = this.box('#2f2c2a', '#211f1d', '#282624');
        // stone arches
        ctx.strokeStyle = '#4a4640';
        ctx.lineWidth = 10;
        for (const x of [b.x + 70, W / 2, b.x + b.w - 70]) {
          ctx.beginPath();
          ctx.arc(x, b.y + 110, 60, Math.PI, 0);
          ctx.stroke();
        }
        // sarcophagi
        for (const [x, w] of [[b.x + 40, 140], [b.x + b.w - 180, 140]] as [number, number][]) {
          ctx.fillStyle = '#5a5650';
          ctx.fillRect(x, b.y + 170, w, 50);
          ctx.fillStyle = '#6b6760';
          ctx.fillRect(x - 6, b.y + 160, w + 12, 12);
          ctx.fillStyle = '#3a3632';
          ctx.fillRect(x + w / 2 - 3, b.y + 176, 6, 34);
          ctx.fillRect(x + w / 2 - 14, b.y + 186, 28, 6);
        }
        // grave candles
        for (const x of [W / 2 - 40, W / 2, W / 2 + 40]) {
          ctx.fillStyle = '#b3141e';
          ctx.fillRect(x - 7, 330, 14, 20);
          ctx.fillStyle = '#ffb347';
          ctx.beginPath();
          ctx.ellipse(x, 324, 3, 6 + Math.sin(this.clock / 90 + x) * 1.5, 0, 0, Math.PI * 2);
          ctx.fill();
        }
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
        for (let i = 0; i < 3; i++) {
          ctx.fillStyle = '#3a2a1c';
          const y = 360 + i * 40;
          ctx.fillRect(130 - i * 25, y, 130 + i * 20, 16);
          ctx.fillRect(460 + i * 5, y, 130 + i * 20, 16);
        }
        this.drawSanctuaryLamp(W / 2 + 170, b.y);
        break;
      }
      case 'choir': {
        const b = this.box('#3a3030', '#2a2222', '#332929');
        // organ pipes
        const pipes = 15;
        for (let i = 0; i < pipes; i++) {
          const d = Math.abs(i - (pipes - 1) / 2);
          const ph = 190 - d * 18;
          const px = b.x + 40 + i * ((b.w - 80) / (pipes - 1)) - 9;
          const g = ctx.createLinearGradient(px, 0, px + 18, 0);
          g.addColorStop(0, '#8a7128');
          g.addColorStop(0.5, '#e3c45a');
          g.addColorStop(1, '#8a7128');
          ctx.fillStyle = g;
          ctx.fillRect(px, b.y + b.h - 70 - ph, 18, ph);
          ctx.fillStyle = '#1a1410';
          ctx.beginPath();
          ctx.ellipse(px + 9, b.y + b.h - 70 - ph + 30, 6, 3, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        // console with keys and the bench
        ctx.fillStyle = '#3b2616';
        ctx.fillRect(W / 2 - 150, 300, 300, 70);
        ctx.fillStyle = '#efe8d4';
        ctx.fillRect(W / 2 - 130, 312, 260, 16);
        ctx.fillStyle = '#111';
        for (let i = 0; i < 26; i++) if (i % 7 !== 2 && i % 7 !== 6) ctx.fillRect(W / 2 - 126 + i * 10, 312, 5, 9);
        ctx.fillStyle = '#4a321b';
        ctx.fillRect(W / 2 - 90, 392, 180, 14);
        ctx.fillRect(W / 2 - 80, 406, 10, 40);
        ctx.fillRect(W / 2 + 70, 406, 10, 40);
        // music notes drifting up while he plays
        if (this.organPlaying() && this.oRoom === 'choir') {
          ctx.fillStyle = `rgba(255,240,200,${0.25 + (this.oPatience / 100) * 0.6})`;
          ctx.font = '28px serif';
          ctx.textAlign = 'center';
          for (let i = 0; i < 3; i++) {
            const t = ((this.clock / 1600 + i / 3) % 1);
            ctx.fillText(i % 2 ? '♫' : '♪', W / 2 - 80 + i * 80 + Math.sin(t * 6) * 10, 300 - t * 160);
          }
        } else {
          ctx.fillStyle = '#e8e2cc';
          ctx.save();
          ctx.translate(W / 2 + 120, 470);
          ctx.rotate(0.4);
          ctx.fillRect(-26, -18, 52, 36);
          ctx.restore();
        }
        break;
      }
      case 'hallL':
      case 'hallR': {
        const b = this.box('#25232a', '#34302a', '#2c2a31');
        const left = room === 'hallL';
        // cloister: arches along the side wall
        ctx.strokeStyle = '#3d3a42';
        ctx.lineWidth = 8;
        for (let i = 0; i < 3; i++) {
          const x = left ? 30 + i * 40 : W - 30 - i * 40;
          ctx.beginPath();
          ctx.moveTo(x, H - 60 - i * 70);
          ctx.lineTo(x, 160 + i * 30);
          ctx.stroke();
        }
        ctx.fillStyle = '#3b2614';
        ctx.fillRect(W / 2 - 40, b.y + 60, 80, 170);
        ctx.fillStyle = '#c9a227';
        ctx.fillRect(W / 2 - 3, b.y + 90, 6, 50);
        ctx.fillRect(W / 2 - 14, b.y + 106, 28, 6);
        ctx.fillStyle = 'rgba(255,230,160,0.2)';
        ctx.beginPath();
        ctx.arc(W / 2, 40, 60, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffe9a0';
        ctx.fillRect(W / 2 - 18, 20, 36, 8);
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
}
