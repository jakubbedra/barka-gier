import { AfterViewInit, Component, ElementRef, HostListener, OnDestroy, ViewChild, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { fnapSfx } from '../../sfx';

type Room = 'show' | 'bake' | 'store' | 'chapel' | 'sacristy' | 'choir' | 'hallL' | 'hallR' | 'doorL' | 'doorR';
type Side = 'L' | 'R';
type WalkerId = 'pope' | 'ksiadz';
type Killer = WalkerId | 'ministrant' | 'kardynal' | 'teresa' | 'organista';

interface CamDef {
  room: Room;
  name: string;
}

interface Toast {
  text: string;
  age: number;
  color: string;
}

/** Pope and Ksiądz walk the building room by room towards the office doors. */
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
  /** Ksiądz: seconds he has been lit by the door light */
  lightT: number;
  /** Ksiądz: seconds until the next key rattle */
  keysT: number;
  /** Ksiądz: has he already unlocked a closed door this visit */
  forced: boolean;
}

interface MinistrantRun {
  side: Side;
  t: number;
  total: number;
  bellT: number;
}

interface NightCfg {
  note: string;
  pope: number;
  ministrant: number;
  ksiadz: number;
  kardynal: number;
  teresa: number;
  organista: number;
  drain: number;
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
  { room: 'sacristy', name: 'Zakrystia' },
  { room: 'choir', name: 'Chór' },
];

const NEXT: Record<Room, Room[]> = {
  show: ['bake', 'chapel'],
  bake: ['show', 'store', 'hallL'],
  store: ['bake', 'hallL'],
  chapel: ['show', 'hallR'],
  sacristy: [],
  choir: [],
  hallL: ['bake', 'store', 'doorL'],
  hallR: ['chapel', 'show', 'doorR'],
  doorL: [],
  doorR: [],
};

const DIST: Record<Room, number> = {
  doorL: 0,
  doorR: 0,
  hallL: 1,
  hallR: 1,
  bake: 2,
  store: 2,
  chapel: 2,
  show: 3,
  sacristy: 9,
  choir: 9,
};

/** Aggression per animatronic (0 = not on duty). Grows by AGG_PER_HOUR through the night. */
const NIGHTS: NightCfg[] = [
  {
    note:
      'Witaj na nocnej zmianie! Papież schodzi nocą z cokołu. Gdy stanie w progu, zamknij drzwi. ' +
      'Na chórze (kamera 8) gra organista. Póki gra, jest dobrze, ale lubi, gdy ktoś go słucha. ' +
      'Gdy muzyka ucichnie, idzie do Ciebie: złap go na kamerze korytarza, to wróci do organów. ' +
      'W kaplicy (kamera 4) dolewaj oliwy do wiecznej lampki (R). I oszczędzaj świeczkę.',
    pope: 3,
    organista: 4,
    ministrant: 0,
    ksiadz: 0,
    kardynal: 0,
    teresa: 0,
    drain: 1,
  },
  {
    note:
      'Ministrant z zakrystii (kamera 7) robi się nerwowy, gdy nikt go nie pilnuje. Zaglądaj do niego. ' +
      'Gdy usłyszysz dzwonki, to znaczy, że biegnie. Zamknij drzwi po tej stronie, z której dzwonią. Masz parę sekund.',
    pope: 5,
    organista: 5,
    ministrant: 5,
    ksiadz: 0,
    kardynal: 0,
    teresa: 0,
    drain: 1.05,
  },
  {
    note:
      'Ksiądz proboszcz ma klucze do wszystkich drzwi. Jeśli usłyszysz brzęk kluczy, zamknięte drzwi Cię nie uratują. ' +
      'Otwórz je i świeć mu w twarz, aż się wycofa. Najpierw sprawdź światłem, kto stoi w progu.',
    pope: 7,
    organista: 6,
    ministrant: 7,
    ksiadz: 5,
    kardynal: 0,
    teresa: 0,
    drain: 1.1,
  },
  {
    note:
      'Przyjechał kardynał na wizytację. Nie znosi, gdy ktoś go nagrywa. Jeśli pojawi się na kamerze, ' +
      'natychmiast opuść monitor. NATYCHMIAST. Aha, ktoś ciągle przestawia portret w biurze.',
    pope: 9,
    organista: 4,
    ministrant: 9,
    ksiadz: 7,
    kardynal: 6,
    teresa: 0,
    drain: 1.08,
  },
  {
    note:
      'Przyjechała Matka Teresa z Kalkuty. Gdy stanie w biurze z wyciągniętymi rękami, daj jej kremówkę (F). ' +
      'Nie ignoruj jej. Jeśli nie masz kremówek, weźmie coś innego. Wszyscy są dziś niespokojni. ' +
      'Jeśli czytasz to o 21:37... nie odwracaj się.',
    pope: 12,
    organista: 4,
    ministrant: 12,
    ksiadz: 10,
    kardynal: 10,
    teresa: 8,
    drain: 1.04,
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
const KSIADZ_LIGHT_NEEDED = 0.9;

const SALE_EVERY_MIN = 15;
const KREMOWKA_MIN_POINTS = 21;
const KREMOWKA_MAX_POINTS = 100;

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

const TERESA_ALMS = 120;
const TERESA_CANDLE = 15;

const JUMPSCARE_MS = 1800;
const INTRO_MS = 3800;

const BEST_SCORE_KEY = 'nocWadowiceBest';
const UNLOCKED_KEY = 'nocWadowiceNight';
const BEATEN_KEY = 'nocWadowiceBeaten';

const WHISPERS = [
  'Oddaj kremówkę...',
  'Widzę cię...',
  'Nie odwracaj się.',
  'Jesteś tu sam?',
  'Dwudziesta pierwsza trzydzieści siedem...',
  'Pan kiedyś stanął nad brzegiem...',
  'Słyszysz dzwonki?',
  'Podziel się...',
];

const DEATHS: Record<Killer, { title: string; text: string }> = {
  pope: { title: 'Co?!', text: 'Papież odzyskał kremówki.' },
  ministrant: { title: 'Dzyń. Dzyń.', text: 'Ministrant zadzwonił ostatni raz.' },
  ksiadz: { title: 'Amen.', text: 'Ksiądz proboszcz miał klucz. Drzwi go nie zatrzymały.' },
  kardynal: { title: 'Nie patrz.', text: 'Kardynał nie lubi, gdy się go nagrywa.' },
  teresa: { title: 'Podziel się.', text: 'Matka Teresa przyszła po jałmużnę. Nie dostała jej.' },
  organista: { title: 'Fortissimo.', text: 'Organista zagrał Ci ostatnie amen.' },
};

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
  protected readonly hasTeresa = computed(() => NIGHTS[this.night() - 1].teresa > 0);
  protected readonly teresaHere = signal(false);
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

  private mStage = 0;
  private mTick = 8;
  private mRun: MinistrantRun | null = null;

  private kTimer = 20;
  private kOn = false;
  private kT = 0;
  private kWindow = 2;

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

  private tTimer = 60;
  private tT = 0;
  private tWindow = 6;
  private tBeadT = 0;
  private tFade = 0;

  private scareT = 20;
  private heartT = 0;
  private hallT = 0;
  private hallKind: Killer = 'pope';
  private portraitEyesT = 0;
  private writeT = 0;
  private writeRoom: Room = 'show';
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
  private cracks: [number, number][][] = [];
  private drops: { x: number; y: number; r: number; v: number }[] = [];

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

  // ---------- game flow ----------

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

    this.walkers = [this.newWalker('pope', 'show'), this.newWalker('ksiadz', 'store')];
    this.walkers[1].moveTimer = 14;

    this.mStage = 0;
    this.mTick = 8;
    this.mRun = null;

    this.kTimer = this.kardynalInterval() + 6;
    this.kOn = false;
    this.kT = 0;

    this.tTimer = 50 + Math.random() * 20;
    this.tT = 0;
    this.tFade = 0;
    this.teresaHere.set(false);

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
      lightT: 0,
      keysT: 0,
      forced: false,
    };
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

  // ---------- controls ----------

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

  protected giveAlms(): void {
    if (!this.canAct() || this.camsUp() || !this.teresaHere()) return;
    this.teresaHere.set(false);
    this.tFade = 1;
    this.tTimer = this.teresaInterval();
    if (this.score() >= TERESA_ALMS) {
      this.score.update((v) => v - TERESA_ALMS);
      this.toast(`🙏 Bóg zapłać (−${TERESA_ALMS} 🍰)`, '#cfe3ff');
      fnapSfx.sold();
    } else {
      this.score.set(0);
      this.toast(`Nie miałeś kremówek... zabrała świeczkę (−${TERESA_CANDLE}%)`, '#ff9a9a');
      fnapSfx.powerOut();
      this.spendPower(TERESA_CANDLE);
    }
    fnapSfx.rosary(0.04);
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
    } else if (k === 'f') {
      this.giveAlms();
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
      for (const d of this.drops) d.y += d.v * dt;
      if (this.jumpscareT > JUMPSCARE_MS) this.gameOver();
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
      this.toast(`+${pts} 🍰 sprzedane`);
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
    this.updateMinistrant(s);
    if (this.jumpscareT >= 0) return;
    this.updateOrganista(s);
    if (this.jumpscareT >= 0) return;
    this.updateKardynal(s);
    if (this.jumpscareT >= 0) return;
    this.updateTeresa(s);
    if (this.jumpscareT >= 0) return;
    this.updateAmbient(s);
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
    this.walkers[0].room = 'show';
    this.mRun = null;
    this.kOn = false;
    this.teresaHere.set(false);
    this.oRoom = 'choir';
    this.oLeaving = 0;
    this.organPlaying.set(false);
    fnapSfx.powerOut();
  }

  private updateBlackout(s: number): void {
    this.outT += s;
    if (!this.outBarkaPlayed && this.outT >= this.outBarkaAt) {
      this.outBarkaPlayed = true;
      fnapSfx.barka();
    }
    if (this.outT >= this.outJumpAt) this.startJumpscare('pope');
  }

  // ---------- difficulty ----------

  private cfg(): NightCfg {
    return NIGHTS[this.night() - 1];
  }

  private hours(): number {
    return (this.elapsed / NIGHT_SECONDS) * NIGHT_HOURS;
  }

  private agg(who: Killer): number {
    const base = this.cfg()[who];
    if (base <= 0) return 0;
    return (base + this.hours() * AGG_PER_HOUR) * (this.lampOut ? LAMP_OUT_AGG : 1);
  }

  private watching(room: Room): boolean {
    return this.camsUp() && CAMS[this.camIndex()].room === room;
  }

  // ---------- pope + ksiądz (walkers) ----------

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
    if (this.watching(w.room)) chance *= w.id === 'pope' ? 0.3 : 0.75;
    if (Math.random() < chance) this.moveWalker(w);
  }

  private moveWalker(w: Walker): void {
    const others = [...this.walkers.filter((o) => o !== w).map((o) => o.room), this.oRoom];
    const options = NEXT[w.room].filter((r) => !((r === 'doorL' || r === 'doorR') && others.includes(r)));
    if (options.length === 0) return;
    const closer = options.filter((r) => DIST[r] < DIST[w.room]);
    const next =
      closer.length > 0 && Math.random() < 0.65
        ? closer[Math.floor(Math.random() * closer.length)]
        : options[Math.floor(Math.random() * options.length)];
    this.enterRoom(w, next);
  }

  private enterRoom(w: Walker, next: Room): void {
    const camRoom = this.camsUp() ? CAMS[this.camIndex()].room : null;
    if (camRoom === w.room || camRoom === next) this.staticT = 350;
    w.room = next;
    w.variant = Math.random() < 0.5 ? 0 : 1;
    const soft = w.id === 'ksiadz' ? 0.55 : 1;

    if (next === 'hallL' || next === 'hallR') {
      fnapSfx.step(next === 'hallL' ? -1 : 1, 0.16 * soft);
      if (w.id === 'ksiadz' && Math.random() < 0.5) fnapSfx.keys(next === 'hallL' ? -0.6 : 0.6);
    } else if (next === 'doorL' || next === 'doorR') {
      fnapSfx.step(next === 'doorL' ? -1 : 1, 0.34 * soft);
      const n = this.night();
      w.attackIn =
        w.id === 'pope'
          ? Math.max(3, 5.8 - this.hours() * 0.25 - (n - 1) * 0.3)
          : Math.max(4.6, 8.2 - this.hours() * 0.25 - (n - 3) * 0.6);
      w.retreatIn = -1;
      w.knocked = false;
      w.stingerPlayed = false;
      w.lightT = 0;
      w.keysT = 0.4;
      w.forced = false;
    } else {
      fnapSfx.step(next === 'bake' || next === 'store' ? -0.4 : 0.4, 0.08 * soft);
    }
  }

  private updateAtDoor(w: Walker, s: number): void {
    const side: Side = w.room === 'doorL' ? 'L' : 'R';
    const pan = side === 'L' ? -1 : 1;
    const closed = this.doorSig(side)();
    const lightOn = this.lightSig(side)();

    if (!closed && lightOn && !w.stingerPlayed) {
      w.stingerPlayed = true;
      fnapSfx.stinger();
    }

    if (w.id === 'pope') {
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
      return;
    }

    // Ksiądz: doors do not stop him, only light does.
    if (!closed && lightOn) {
      w.lightT += s;
      if (w.lightT >= KSIADZ_LIGHT_NEEDED) {
        fnapSfx.retreat();
        this.toast('Ksiądz zasłania oczy i się cofa...', '#c9b8ff');
        this.enterRoom(w, Math.random() < 0.5 ? 'chapel' : 'store');
        w.cooldown = 9;
        w.moveTimer = MOVE_INTERVAL;
        return;
      }
    }
    w.attackIn -= s;
    if (closed) {
      w.keysT -= s;
      if (w.keysT <= 0) {
        fnapSfx.keys(pan);
        w.keysT = 1.5;
      }
      if (!w.forced && w.attackIn < 2.3) {
        w.forced = true;
        this.doorSig(side).set(false);
        fnapSfx.bang(pan);
        fnapSfx.doorOpen();
        this.toast('Klucz przekręcił się w zamku!', '#ff6b6b');
      }
    }
    if (w.attackIn <= 0) this.startJumpscare('ksiadz');
  }

  // ---------- ministrant ----------

  private updateMinistrant(s: number): void {
    const agg = this.agg('ministrant');
    if (agg <= 0) return;

    if (this.mRun) {
      const run = this.mRun;
      run.t += s;
      run.bellT -= s;
      const k = Math.min(1, run.t / run.total);
      if (run.bellT <= 0) {
        fnapSfx.altarBells(run.side === 'L' ? -1 : 1, 0.04 + k * 0.14);
        run.bellT = 0.45 - k * 0.25;
      }
      if (run.t >= run.total) this.ministrantArrives(run.side);
      return;
    }

    this.mTick -= s;
    if (this.mTick > 0) return;
    this.mTick = 4.5 * (0.8 + Math.random() * 0.4);
    if (this.watching('sacristy')) return;
    if (Math.random() < Math.min(0.85, agg / 18)) {
      this.mStage++;
      if (this.mStage === 3) fnapSfx.altarBells(0, 0.015);
      if (this.mStage >= 4) {
        const side: Side = Math.random() < 0.5 ? 'L' : 'R';
        this.mRun = { side, t: 0, total: Math.max(2.1, 3.5 - (agg - 5) * 0.12), bellT: 0 };
      }
    }
  }

  private ministrantArrives(side: Side): void {
    this.mRun = null;
    if (this.doorSig(side)()) {
      const lost = 3 + this.night() * 0.5;
      fnapSfx.bang(side === 'L' ? -1 : 1);
      this.toast(`🔔 Ministrant odbił się od drzwi (−${lost.toFixed(1)}% świeczki)`, '#ffb3b3');
      this.mStage = 0;
      this.mTick = 9;
      this.spendPower(lost);
    } else {
      this.startJumpscare('ministrant');
    }
  }

  // ---------- kardynał ----------

  private kardynalInterval(): number {
    const agg = Math.max(1, this.agg('kardynal'));
    return (12 + Math.random() * 14) * (8 / (agg + 2));
  }

  private updateKardynal(s: number): void {
    const agg = this.agg('kardynal');
    if (agg <= 0) return;

    if (this.kOn) {
      if (!this.camsUp()) {
        this.kOn = false;
        this.kTimer = this.kardynalInterval();
        fnapSfx.retreat();
        this.toast('...odszedł.', '#ff9a9a');
        return;
      }
      this.kT += s;
      if (this.kT >= this.kWindow) this.startJumpscare('kardynal');
      return;
    }

    if (!this.camsUp()) return;
    this.kTimer -= s;
    if (this.kTimer <= 0) {
      this.kOn = true;
      this.kT = 0;
      this.kWindow = Math.max(1.15, 2.4 - agg * 0.1);
      this.staticT = 260;
      fnapSfx.drone();
      fnapSfx.stinger();
    }
  }

  // ---------- matka teresa ----------

  private teresaInterval(): number {
    const agg = Math.max(1, this.agg('teresa'));
    return (30 + Math.random() * 25) * (8 / (agg + 2)) + 6;
  }

  /** She appears inside the office with her hands held out. Give her a kremówka in time, or else. */
  private updateTeresa(s: number): void {
    this.tFade = Math.max(0, this.tFade - s * 1.5);
    const agg = this.agg('teresa');
    if (agg <= 0) return;

    if (this.teresaHere()) {
      this.tT += s;
      this.tBeadT -= s;
      if (this.tBeadT <= 0) {
        fnapSfx.rosary(0.03 + (this.tT / this.tWindow) * 0.08);
        this.tBeadT = 1.1 - (this.tT / this.tWindow) * 0.7;
      }
      if (this.tT >= this.tWindow) this.startJumpscare('teresa');
      return;
    }

    this.tTimer -= s;
    if (this.tTimer <= 0) {
      this.teresaHere.set(true);
      this.tT = 0;
      this.tBeadT = 0.6;
      this.tWindow = Math.max(4, 8 - agg * 0.3);
      fnapSfx.whisper('Podziel się...');
    }
  }

  // ---------- organista ----------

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

  // ---------- ambient dread ----------

  private updateAmbient(s: number): void {
    const threat =
      this.walkers.some((w) => this.agg(w.id) > 0 && (w.room === 'doorL' || w.room === 'doorR')) ||
      !!this.mRun ||
      this.kOn ||
      this.teresaHere() ||
      this.oRoom === 'doorL' ||
      this.oRoom === 'doorR';
    if (threat) {
      this.heartT -= s;
      if (this.heartT <= 0) {
        fnapSfx.heartbeat(0.22);
        this.heartT = this.kOn || this.mRun ? 0.5 : 0.8;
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
      const active: Killer[] = (['pope', 'ministrant', 'ksiadz', 'kardynal', 'teresa', 'organista'] as Killer[]).filter((k) => this.agg(k) > 0);
      this.hallKind = active[Math.floor(Math.random() * active.length)];
      this.hallT = 110;
      fnapSfx.noiseBurst();
    } else if (roll < 0.65) {
      fnapSfx.musicBox();
    } else if (roll < 0.82) {
      this.portraitEyesT = 5;
    } else {
      this.writeRoom = CAMS[Math.floor(Math.random() * 4)].room;
      this.writeT = 10;
      fnapSfx.step(Math.random() < 0.5 ? -1 : 1, 0.05);
    }
  }

  private toast(text: string, color = '#ffe9a8'): void {
    this.toasts.push({ text, age: 0, color });
  }

  // ---------- end states ----------

  private startJumpscare(who: Killer): void {
    if (this.jumpscareT >= 0) return;
    this.killer.set(who);
    this.jumpscareT = 0;
    this.camsUp.set(false);
    this.teresaHere.set(false);
    this.cracks = [];
    this.drops = [];
    if (who === 'kardynal') {
      for (let i = 0; i < 11; i++) {
        const a = (i / 11) * Math.PI * 2 + Math.random() * 0.4;
        const line: [number, number][] = [[W / 2, H / 2]];
        let r = 0;
        while (r < 520) {
          r += 30 + Math.random() * 50;
          const aa = a + (Math.random() - 0.5) * 0.35;
          line.push([W / 2 + Math.cos(aa) * r, H / 2 + Math.sin(aa) * r]);
        }
        this.cracks.push(line);
      }
    }
    if (who === 'ksiadz') {
      for (let i = 0; i < 60; i++) {
        this.drops.push({ x: Math.random() * W, y: -Math.random() * H, r: 3 + Math.random() * 9, v: 0.25 + Math.random() * 0.6 });
      }
    }
    if (who === 'pope') fnapSfx.jumpscare();
    else if (who === 'ministrant') fnapSfx.jumpscareMinistrant();
    else if (who === 'ksiadz') fnapSfx.jumpscareKsiadz();
    else if (who === 'teresa') fnapSfx.jumpscareTeresa();
    else if (who === 'organista') fnapSfx.jumpscareOrganista();
    else fnapSfx.jumpscareKardynal();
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
    ctx.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
    ctx.clearRect(0, 0, W, H);

    if (this.jumpscareT >= 0 || this.gameState() === 'over') {
      this.drawJumpscare();
      return;
    }

    if (this.camsUp() && !this.blackout()) this.drawCamera();
    else this.drawOffice();

    if (this.hallT > 0) this.drawHallucination();
    if (this.introT > 0 && this.gameState() === 'playing') this.drawIntro();
    this.drawToasts();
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

  // ----- characters -----

  private drawWalker(w: Walker, x: number, feetY: number, scale: number, alpha = 1, glow = false): void {
    if (w.id === 'pope') this.drawPope(x, feetY, scale, alpha, glow);
    else this.drawKsiadz(x, feetY, scale, alpha, glow);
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

  /** Pale altar boy in a red cassock and lace surplice, carrying altar bells. */
  private drawMinistrant(x: number, feetY: number, scale: number, pose: 'back' | 'front' | 'run', alpha = 1): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(x, feetY);
    ctx.scale(scale, scale);
    const swing = pose === 'run' ? Math.sin(this.clock / 60) : 0;

    // red cassock
    ctx.fillStyle = '#7d1616';
    ctx.beginPath();
    ctx.moveTo(-34, -80);
    ctx.lineTo(34, -80);
    ctx.lineTo(44 + swing * 8, 0);
    ctx.lineTo(-44 + swing * 8, 0);
    ctx.closePath();
    ctx.fill();

    // surplice with lace hem
    ctx.fillStyle = '#ecebe4';
    ctx.beginPath();
    ctx.moveTo(-24, -150);
    ctx.lineTo(24, -150);
    ctx.lineTo(50, -64);
    ctx.lineTo(-50, -64);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    for (let lx = -50; lx < 50; lx += 10) {
      ctx.moveTo(lx, -64);
      ctx.lineTo(lx + 5, -54);
      ctx.lineTo(lx + 10, -64);
    }
    ctx.fill();

    // arms
    ctx.strokeStyle = '#ecebe4';
    ctx.lineWidth = 14;
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (pose === 'back') {
      ctx.moveTo(-22, -142);
      ctx.lineTo(-34, -80);
      ctx.moveTo(22, -142);
      ctx.lineTo(34, -80);
    } else {
      ctx.moveTo(-22, -142);
      ctx.lineTo(-30 - swing * 20, -96);
      ctx.lineTo(-6, -100);
      ctx.moveTo(22, -142);
      ctx.lineTo(30 + swing * 20, -96);
      ctx.lineTo(6, -100);
    }
    ctx.stroke();

    // altar bells
    if (pose !== 'back') {
      const shake = Math.sin(this.clock / 25) * 3;
      ctx.fillStyle = '#d9b440';
      for (const [bx, by] of [[-8, -92], [0, -86], [8, -92], [0, -98]]) {
        ctx.beginPath();
        ctx.arc(bx + shake, by, 6, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // red collar
    ctx.fillStyle = '#7d1616';
    ctx.fillRect(-9, -156, 18, 8);

    // head
    const hy = -178;
    const hr = 26;
    if (pose === 'back') {
      ctx.fillStyle = '#2a1a10';
      ctx.beginPath();
      ctx.arc(0, hy, hr, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = '#e4e0d6';
      ctx.beginPath();
      ctx.arc(0, hy, hr, 0, Math.PI * 2);
      ctx.fill();
      // bowl haircut
      ctx.fillStyle = '#2a1a10';
      ctx.beginPath();
      ctx.arc(0, hy - 2, hr + 1, Math.PI, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(-hr - 1, hy - 4, (hr + 1) * 2, 7);
      // hollow eyes with pinpoints
      ctx.fillStyle = '#050304';
      ctx.beginPath();
      ctx.ellipse(-10, hy + 9, 6, 8, 0, 0, Math.PI * 2);
      ctx.ellipse(10, hy + 9, 6, 8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(-10, hy + 10, 1.6, 0, Math.PI * 2);
      ctx.arc(10, hy + 10, 1.6, 0, Math.PI * 2);
      ctx.fill();
      // too-wide smile
      ctx.strokeStyle = '#3a0c0c';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, hy + 12, 14, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Tall priest in a black cassock; his glasses always reflect light so you never see his eyes. */
  private drawKsiadz(x: number, feetY: number, scale: number, alpha = 1, glow = false): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(x, feetY);
    ctx.scale(scale, scale);

    if (glow) {
      ctx.shadowColor = 'rgba(200,190,255,0.5)';
      ctx.shadowBlur = 22;
    }
    ctx.fillStyle = '#121015';
    ctx.strokeStyle = '#34303c';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-30, -205);
    ctx.lineTo(30, -205);
    ctx.lineTo(56, 0);
    ctx.lineTo(-56, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;

    ctx.fillStyle = '#3d3846';
    for (let by = -195; by < -8; by += 13) {
      ctx.beginPath();
      ctx.arc(0, by, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // purple stole
    ctx.fillStyle = '#5b2a7a';
    ctx.fillRect(-20, -200, 11, 150);
    ctx.fillRect(9, -200, 11, 150);
    ctx.fillStyle = '#d9b440';
    ctx.fillRect(-16, -66, 3, 12);
    ctx.fillRect(-19, -62, 9, 3);
    ctx.fillRect(13, -66, 3, 12);
    ctx.fillRect(10, -62, 9, 3);

    // long arms and pale hands, keys in the right one
    ctx.strokeStyle = '#121015';
    ctx.lineWidth = 13;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-28, -195);
    ctx.lineTo(-52, -70);
    ctx.moveTo(28, -195);
    ctx.lineTo(52, -70);
    ctx.stroke();
    ctx.fillStyle = '#cfc6b8';
    ctx.beginPath();
    ctx.ellipse(-53, -56, 7, 15, 0, 0, Math.PI * 2);
    ctx.ellipse(53, -56, 7, 15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#c9a227';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(56, -36, 8, 0, Math.PI * 2);
    ctx.moveTo(56, -28);
    ctx.lineTo(52, -12);
    ctx.moveTo(58, -28);
    ctx.lineTo(64, -14);
    ctx.stroke();

    // collar and head
    ctx.fillStyle = '#f2f2f2';
    ctx.fillRect(-8, -210, 16, 7);
    ctx.fillStyle = '#c4bcae';
    ctx.beginPath();
    ctx.ellipse(0, -244, 27, 38, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#8a8580';
    ctx.beginPath();
    ctx.ellipse(-25, -250, 6, 16, 0, 0, Math.PI * 2);
    ctx.ellipse(25, -250, 6, 16, 0, 0, Math.PI * 2);
    ctx.fill();
    // glasses that only reflect light
    ctx.fillStyle = 'rgba(235,240,255,0.92)';
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(-11, -248, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(11, -248, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-2, -248);
    ctx.lineTo(2, -248);
    ctx.stroke();
    // thin mouth
    ctx.strokeStyle = '#4a2e2a';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-10, -220);
    ctx.lineTo(10, -222);
    ctx.stroke();
    ctx.restore();
  }

  /** Cardinal in scarlet with staring, lidless eyes. */
  private drawKardynal(x: number, feetY: number, scale: number, alpha = 1): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(x, feetY);
    ctx.scale(scale, scale);

    ctx.fillStyle = '#8f0f1a';
    ctx.beginPath();
    ctx.moveTo(-34, -205);
    ctx.lineTo(34, -205);
    ctx.lineTo(60, 0);
    ctx.lineTo(-60, 0);
    ctx.closePath();
    ctx.fill();
    // mozzetta
    ctx.fillStyle = '#b8172a';
    ctx.beginPath();
    ctx.moveTo(-54, -140);
    ctx.lineTo(-36, -206);
    ctx.lineTo(36, -206);
    ctx.lineTo(54, -140);
    ctx.quadraticCurveTo(0, -124, -54, -140);
    ctx.fill();
    // gold chain and cross
    ctx.strokeStyle = '#d9b440';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-18, -204);
    ctx.quadraticCurveTo(0, -150, 18, -204);
    ctx.stroke();
    ctx.fillStyle = '#d9b440';
    ctx.fillRect(-3, -168, 6, 30);
    ctx.fillRect(-11, -160, 22, 5);
    // white fingers poking out of the sleeves
    ctx.strokeStyle = '#e8e0d2';
    ctx.lineWidth = 3;
    for (const sx of [-48, 48]) {
      for (let f = 0; f < 4; f++) {
        ctx.beginPath();
        ctx.moveTo(sx + (f - 1.5) * 4, -130);
        ctx.lineTo(sx + (f - 1.5) * 5, -108 + (f % 2) * 4);
        ctx.stroke();
      }
    }
    // head
    ctx.fillStyle = '#ddd2c4';
    ctx.beginPath();
    ctx.ellipse(0, -242, 29, 37, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#b8172a';
    ctx.beginPath();
    ctx.ellipse(0, -274, 22, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    // sunken sockets and cheek shadows
    ctx.fillStyle = 'rgba(70,10,20,0.55)';
    ctx.beginPath();
    ctx.ellipse(-12, -244, 14, 13, 0, 0, Math.PI * 2);
    ctx.ellipse(12, -244, 14, 13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(60,20,30,0.25)';
    ctx.beginPath();
    ctx.ellipse(-18, -224, 7, 12, 0.2, 0, Math.PI * 2);
    ctx.ellipse(18, -224, 7, 12, -0.2, 0, Math.PI * 2);
    ctx.fill();
    // staring, lidless eyes
    ctx.fillStyle = '#fbfbf4';
    ctx.beginPath();
    ctx.arc(-12, -245, 8.5, 0, Math.PI * 2);
    ctx.arc(12, -245, 8.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.arc(-12, -245, 1.8, 0, Math.PI * 2);
    ctx.arc(12, -245, 1.8, 0, Math.PI * 2);
    ctx.fill();
    // thin, downturned slit of a mouth
    ctx.strokeStyle = '#2a0508';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-13, -216);
    ctx.quadraticCurveTo(0, -222, 13, -216);
    ctx.stroke();
    ctx.restore();
  }

  /** Small, stooped nun in a white sari with three blue stripes, hands held out for alms. */
  private drawTeresa(x: number, feetY: number, scale: number, alpha = 1, reach = 0): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(x, feetY);
    ctx.scale(scale, scale);
    const blue = '#2f5fb3';

    // sari body, slightly hunched
    ctx.fillStyle = '#efede6';
    ctx.beginPath();
    ctx.moveTo(-26, -150);
    ctx.quadraticCurveTo(10, -168, 30, -146);
    ctx.lineTo(50, 0);
    ctx.lineTo(-50, 0);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = blue;
    for (let i = 0; i < 3; i++) ctx.fillRect(-50 + i * 1.5, -16 + i * 6, 100 - i * 3, 3);

    // outstretched arms with open palms
    const ax = 30 + reach * 26;
    ctx.strokeStyle = '#efede6';
    ctx.lineWidth = 12;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-18, -138);
    ctx.lineTo(-ax, -104 - reach * 6);
    ctx.moveTo(22, -138);
    ctx.lineTo(ax, -104 - reach * 6);
    ctx.stroke();
    ctx.fillStyle = '#b89474';
    ctx.beginPath();
    ctx.ellipse(-ax - 4, -102 - reach * 6, 9, 6, -0.3, 0, Math.PI * 2);
    ctx.ellipse(ax + 4, -102 - reach * 6, 9, 6, 0.3, 0, Math.PI * 2);
    ctx.fill();
    // rosary dangling from one hand
    ctx.fillStyle = '#5a3a24';
    for (let i = 0; i < 7; i++) {
      ctx.beginPath();
      ctx.arc(ax + 4 + Math.sin(this.clock / 300 + i) * 1.5, -94 - reach * 6 + i * 6, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // hood with blue border, face pushed forward
    const hx = 8;
    const hy = -168;
    ctx.fillStyle = '#efede6';
    ctx.beginPath();
    ctx.ellipse(hx, hy, 30, 34, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = blue;
    ctx.lineWidth = 2;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.ellipse(hx, hy + 3, 23 - i * 2.5, 27 - i * 2.5, 0, Math.PI * 1.05, Math.PI * 1.95);
      ctx.stroke();
    }
    // wrinkled face
    ctx.fillStyle = '#b89474';
    ctx.beginPath();
    ctx.ellipse(hx, hy + 6, 17, 22, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(70,40,20,0.55)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.arc(hx, hy - 4 + i * 2.5, 11 - i, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    }
    // dark sunken eyes with a faint glint
    ctx.fillStyle = '#140b06';
    ctx.beginPath();
    ctx.ellipse(hx - 6, hy + 3, 4, 3, 0, 0, Math.PI * 2);
    ctx.ellipse(hx + 6, hy + 3, 4, 3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,240,200,0.9)';
    ctx.beginPath();
    ctx.arc(hx - 6, hy + 3, 0.9, 0, Math.PI * 2);
    ctx.arc(hx + 6, hy + 3, 0.9, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#4a2a1a';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(hx - 5, hy + 18);
    ctx.lineTo(hx + 5, hy + 18);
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

  // ----- office -----

  private drawOffice(): void {
    const ctx = this.ctx;
    const dark = this.blackout();

    const wall = ctx.createLinearGradient(0, 0, 0, H);
    wall.addColorStop(0, '#2b2036');
    wall.addColorStop(1, '#171120');
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = 'rgba(255,255,255,0.025)';
    for (let x = 0; x < W; x += 36) ctx.fillRect(x, 0, 14, 450);

    ctx.fillStyle = '#1b1410';
    ctx.fillRect(0, 450, W, H - 450);
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    for (let x = 0; x < W; x += 60) ctx.fillRect(x, 450, 2, H - 450);
    ctx.fillStyle = '#3a2a1c';
    ctx.fillRect(0, 444, W, 8);

    this.drawPortrait();

    ctx.fillStyle = '#e8c34d';
    ctx.font = 'bold 13px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('CUKIERNIA WADOWICKA', W / 2, 90);

    this.drawDoorway('L');
    this.drawDoorway('R');

    // matka teresa standing right behind the desk, hands out
    if (this.teresaHere() || this.tFade > 0) {
      const k = this.teresaHere() ? Math.min(1, this.tT / this.tWindow) : 0;
      const a = this.teresaHere() ? Math.min(1, this.tT * 1.5) : this.tFade;
      this.drawTeresa(W / 2 + 40 + Math.sin(this.clock / 700) * 2, 452 + k * 30, 1.35 + k * 0.35, a, k);
    }

    // desk
    ctx.fillStyle = '#4a321b';
    ctx.fillRect(230, 392, 260, 90);
    ctx.fillStyle = '#5c4026';
    ctx.fillRect(222, 384, 276, 14);

    // monitor
    ctx.fillStyle = '#16161c';
    ctx.fillRect(310, 318, 100, 70);
    ctx.fillStyle = dark ? '#05080a' : this.kOn ? '#3b0d10' : '#0d3b3a';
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

    this.drawCake(440, 384, 34);

    // lighting overlay
    let dim = 0.22 + (this.night() - 1) * 0.04 + (this.lampOut ? 0.12 : 0);
    if (this.power < 20 && !dark) dim = 0.32 + (this.flicker > 0.9 ? 0.25 : 0);
    if (dark) dim = 0.82 - (Math.random() < 0.04 ? 0.35 : 0);
    ctx.fillStyle = `rgba(0,0,0,${dim})`;
    ctx.fillRect(0, 0, W, H);

    const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.4, W / 2, H / 2, H * 0.9);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.6)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);

    if (this.mRun) this.drawBellWarning(this.mRun.side, false);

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

  /** The framed pope on the wall: its eyes glow when something is wrong, and it turns red when the cardinal is close. */
  private drawPortrait(): void {
    const ctx = this.ctx;
    const tilt = this.kardynalNear() ? Math.sin(this.clock / 400) * 0.08 + 0.12 : 0;
    ctx.save();
    ctx.translate(360, 162);
    ctx.rotate(tilt);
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
    if (this.kardynalNear()) {
      ctx.fillStyle = 'rgba(170,0,20,0.55)';
      ctx.fillRect(-36, -46, 72, 92);
    }
    if (this.portraitEyesT > 0 || this.kardynalNear()) {
      const a = Math.min(1, this.portraitEyesT, 1) * 0.5 + 0.5;
      ctx.fillStyle = `rgba(255,20,20,${a})`;
      ctx.shadowColor = '#f00';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(-12, -6, 3, 0, Math.PI * 2);
      ctx.arc(12, -6, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private kardynalNear(): boolean {
    return this.agg('kardynal') > 0 && (this.kTimer < 6 || this.kOn);
  }

  /** Visual cue for the running ministrant: a ringing bell on the side he comes from. */
  private drawBellWarning(side: Side, onCam: boolean): void {
    const ctx = this.ctx;
    const run = this.mRun;
    if (!run) return;
    const k = Math.min(1, run.t / run.total);
    const pulse = 0.5 + 0.5 * Math.sin(this.clock / (90 - k * 50));
    const left = side === 'L';
    ctx.save();
    const g = ctx.createLinearGradient(left ? 0 : W, 0, left ? 120 : W - 120, 0);
    g.addColorStop(0, `rgba(220,30,30,${(onCam ? 0.35 : 0.25) * pulse + k * 0.25})`);
    g.addColorStop(1, 'rgba(220,30,30,0)');
    ctx.fillStyle = g;
    ctx.fillRect(left ? 0 : W - 120, 0, 120, H);
    ctx.font = `${30 + k * 16}px "Segoe UI Emoji", sans-serif`;
    ctx.textAlign = 'center';
    ctx.globalAlpha = 0.5 + pulse * 0.5;
    const shake = (Math.random() - 0.5) * 6 * k;
    ctx.fillText('🔔', (left ? 52 : W - 52) + shake, 70);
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
        const s = atDoor.id === 'pope' ? 1.22 : 1.05;
        // ksiądz squints and shrinks back while lit
        const recoil = atDoor.id === 'ksiadz' ? Math.min(1, atDoor.lightT / KSIADZ_LIGHT_NEEDED) * 30 : 0;
        this.drawWalker(atDoor, r.x + r.w / 2, r.y + r.h + 6 - recoil * 0.3, s - recoil * 0.008, 1, true);
      } else if (inHall) {
        this.drawWalker(inHall, ix + iw / 2, iy + ih - 2, 0.3, 0.9);
      }
    } else if (atDoor && anim < 0.15) {
      // barely visible eyes (or glasses) in the dark doorway
      const a = 0.1 + 0.08 * Math.sin(this.clock / 300);
      const cx = r.x + r.w / 2;
      if (atDoor.id === 'pope') {
        ctx.fillStyle = `rgba(255,255,230,${a})`;
        ctx.beginPath();
        ctx.arc(cx - 13, r.y + 165, 3.5, 0, Math.PI * 2);
        ctx.arc(cx + 13, r.y + 165, 3.5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.strokeStyle = `rgba(200,210,255,${a * 1.4})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx - 12, r.y + 96, 9, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx + 12, r.y + 96, 9, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // organist in this corridor or doorway (only when no one else is standing there)
    const oHere = this.agg('organista') > 0 ? this.oRoom : null;
    if (oHere === (side === 'L' ? 'doorL' : 'doorR') && !atDoor && anim < 0.15) {
      if (lit) {
        this.drawOrganista(r.x + r.w / 2, r.y + r.h + 6, 1.15, 'front', 1, true);
      } else {
        ctx.fillStyle = `rgba(241,239,232,${0.07 + 0.05 * Math.sin(this.clock / 280)})`;
        ctx.beginPath();
        ctx.ellipse(r.x + r.w / 2 - 30, r.y + 92, 12, 8, 0.6, 0, Math.PI * 2);
        ctx.ellipse(r.x + r.w / 2 + 30, r.y + 92, 12, 8, -0.6, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (lit && anim < 0.15 && oHere === (side === 'L' ? 'hallL' : 'hallR') && !inHall && !atDoor) {
      this.drawOrganista(ix + iw / 2, iy + ih - 2, 0.3, 'front', 0.9);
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
        // keyhole turning when ksiądz is unlocking
        if (atDoor?.id === 'ksiadz') {
          ctx.save();
          ctx.translate(cx + 50 * (side === 'L' ? 1 : -1), cy + 60);
          ctx.rotate(Math.sin(this.clock / 70) * 0.5);
          ctx.fillStyle = '#111';
          ctx.beginPath();
          ctx.arc(0, -4, 6, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillRect(-2.5, -2, 5, 12);
          ctx.restore();
        }
      }
    }
    ctx.restore();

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

    if (this.writeT > 0 && this.writeRoom === cam.room) this.drawWallWriting();

    const spots: Partial<Record<Room, [number, number, number][]>> = {
      show: [[360, 335, 0.82], [470, 340, 0.8]],
      bake: [[300, 372, 0.8], [450, 366, 0.78]],
      store: [[250, 366, 0.76], [470, 360, 0.74]],
      chapel: [[360, 372, 0.84], [250, 378, 0.84]],
      hallL: [[360, 400, 0.5], [360, 440, 0.82]],
      hallR: [[360, 400, 0.5], [360, 440, 0.82]],
    };
    const here = this.walkers.filter((w) => this.agg(w.id) > 0 && w.room === cam.room);
    here.forEach((w, i) => {
      const list = spots[cam.room];
      if (!list) return;
      const variant = here.length > 1 ? i : w.variant;
      const [px, py, ps] = list[variant];
      this.drawWalker(w, px, py, ps * (w.id === 'ksiadz' ? 0.92 : 1), 0.95);
    });

    if (cam.room === 'sacristy') this.drawMinistrantOnCam();
    this.drawOrganistaOnCam(cam.room);
    if (this.mRun && cam.room === (this.mRun.side === 'L' ? 'hallL' : 'hallR')) {
      const k = Math.min(1, this.mRun.t / this.mRun.total);
      for (let i = 2; i >= 0; i--) {
        this.drawMinistrant(W / 2 + i * 14, 400 + k * 80 - i * 4, 0.45 + k * 0.6, 'run', i === 0 ? 0.95 : 0.25);
      }
    }

    if (this.kOn) {
      const k = Math.min(1, this.kT / this.kWindow);
      const jitter = (Math.random() - 0.5) * 8 * k;
      this.drawKardynal(W / 2 + jitter, 330 + k * 560, 0.7 + k * 2.6, 0.95);
    }

    // CCTV post-processing
    ctx.fillStyle = this.kOn ? `rgba(150, 10, 20, ${0.25 + (this.kT / this.kWindow) * 0.35})` : 'rgba(40, 95, 55, 0.28)';
    ctx.fillRect(0, 0, W, H);

    const noiseAmount = this.staticT > 0 || this.kOn ? 0.55 : 0.07;
    const dots = this.staticT > 0 ? 900 : this.kOn ? 400 : 90;
    for (let i = 0; i < dots; i++) {
      ctx.fillStyle = `rgba(255,255,255,${Math.random() * noiseAmount})`;
      ctx.fillRect(Math.random() * W, Math.random() * H, 3 + Math.random() * 14, 2);
    }
    if (this.scan) ctx.drawImage(this.scan, 0, 0);

    if (Math.random() < 0.02 || this.staticT > 0 || this.kOn) {
      ctx.fillStyle = 'rgba(180,255,200,0.12)';
      ctx.fillRect(0, Math.random() * H, W, 6 + Math.random() * 18);
    }

    const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.45, W / 2, H / 2, H * 0.9);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.6)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);

    if (this.mRun) this.drawBellWarning(this.mRun.side, true);
    if (this.teresaHere()) {
      ctx.save();
      ctx.globalAlpha = 0.45 + 0.45 * Math.sin(this.clock / 120);
      ctx.font = '34px "Segoe UI Emoji", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('📿', W / 2, H - 26);
      ctx.restore();
    }

    ctx.font = 'bold 20px monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = this.kOn ? '#ffd0d0' : '#d6ffd6';
    ctx.fillText(this.kOn ? `CAM ${this.camIndex() + 1}  N̷I̷E̷ ̷P̷A̷T̷R̷Z̷` : `CAM ${this.camIndex() + 1}  ${cam.name.toUpperCase()}`, 22, 36);
    ctx.textAlign = 'right';
    ctx.fillText(this.timeText(), W - 22, 36);
    if (Math.floor(this.clock / 600) % 2 === 0) {
      ctx.fillStyle = '#ff3b3b';
      ctx.beginPath();
      ctx.arc(W - 120, 28, 7, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawMinistrantOnCam(): void {
    if (this.agg('ministrant') <= 0) return;
    if (this.mRun || this.mStage >= 4) return;
    switch (this.mStage) {
      case 0:
        this.drawMinistrant(W / 2, 372, 0.72, 'back');
        break;
      case 1:
        this.drawMinistrant(W / 2 + 70, 384, 0.92, 'back');
        break;
      case 2:
        this.drawMinistrant(W / 2 - 50, 392, 0.98, 'front');
        break;
      default:
        // right up against the lens
        this.drawMinistrant(W / 2 + Math.sin(this.clock / 500) * 6, 640, 2.3, 'front');
        break;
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

  private drawWallWriting(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = Math.min(1, this.writeT / 2);
    ctx.fillStyle = '#9e0f14';
    ctx.font = 'bold 44px "Comic Sans MS", "Segoe Print", cursive';
    ctx.textAlign = 'center';
    ctx.rotate(-0.03);
    ctx.fillText('ODDAJ KREMÓWKĘ', W / 2, 190);
    for (let i = 0; i < 9; i++) {
      const dx = W / 2 - 170 + i * 42;
      ctx.fillRect(dx, 194, 3, 10 + ((i * 37) % 30));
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

  private drawRoomScene(room: Room): void {
    const ctx = this.ctx;
    switch (room) {
      case 'show': {
        const b = this.box('#6b5a45', '#4a3b2c', '#54463a');
        for (let row = 0; row < 3; row++) {
          ctx.fillStyle = '#3a2c1d';
          ctx.fillRect(b.x + 20, b.y + 40 + row * 55, b.w - 40, 6);
          for (let i = 0; i < 8; i++) this.drawCake(b.x + 50 + i * 46, b.y + 40 + row * 55, 26);
        }
        ctx.fillStyle = '#e8c34d';
        ctx.font = 'bold 20px "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('KREMÓWKI WADOWICKIE', W / 2, b.y + 24);
        ctx.fillStyle = '#3d2a18';
        ctx.fillRect(b.x - 30, b.y + 170, b.w + 60, 90);
        ctx.fillStyle = 'rgba(160,220,255,0.18)';
        ctx.fillRect(b.x - 20, b.y + 178, b.w + 40, 50);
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
      case 'sacristy': {
        const b = this.box('#3e3440', '#2a2228', '#332a33');
        // vestment wardrobe
        ctx.fillStyle = '#3b2616';
        ctx.fillRect(b.x + 14, b.y + 20, 130, 210);
        const colors = ['#efeee6', '#5b2a7a', '#8f0f1a', '#2f6b34', '#efeee6'];
        colors.forEach((c, i) => {
          ctx.fillStyle = c;
          ctx.fillRect(b.x + 24 + i * 23, b.y + 34, 18, 150);
        });
        // crucifix
        ctx.fillStyle = '#c9a227';
        ctx.fillRect(W / 2 - 4, b.y + 18, 8, 62);
        ctx.fillRect(W / 2 - 22, b.y + 34, 44, 8);
        // table with the bells and a candle
        ctx.fillStyle = '#4a321b';
        ctx.fillRect(b.x + 290, b.y + 150, 120, 12);
        ctx.fillRect(b.x + 298, b.y + 162, 8, 60);
        ctx.fillRect(b.x + 394, b.y + 162, 8, 60);
        ctx.fillStyle = '#eee';
        ctx.fillRect(b.x + 380, b.y + 118, 8, 32);
        ctx.fillStyle = '#ffb347';
        ctx.beginPath();
        ctx.ellipse(b.x + 384, b.y + 112, 4, 7 + Math.sin(this.clock / 90) * 1.5, 0, 0, Math.PI * 2);
        ctx.fill();
        if (this.mRun || this.mStage < 2) {
          ctx.fillStyle = '#d9b440';
          for (const bx of [0, 10, 20]) {
            ctx.beginPath();
            ctx.arc(b.x + 320 + bx, b.y + 144, 5, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        if (this.mRun || this.mStage >= 4) {
          // he is gone; scratched on the wall:
          ctx.fillStyle = 'rgba(160,20,20,0.8)';
          ctx.font = 'bold 30px "Segoe Print", cursive';
          ctx.textAlign = 'center';
          ctx.fillText('IDĘ DO CIEBIE', W / 2 + 40, b.y + 120);
        }
        break;
      }
      case 'hallL':
      case 'hallR': {
        const b = this.box('#1d1c22', '#34302a', '#2a2830');
        const left = room === 'hallL';
        ctx.fillStyle = '#4a3220';
        ctx.fillRect(W / 2 - 40, b.y + 60, 80, 170);
        ctx.fillStyle = '#c9a227';
        ctx.fillRect(W / 2 - 3, b.y + 90, 6, 50);
        ctx.fillRect(W / 2 - 14, b.y + 106, 28, 6);
        ctx.fillStyle = 'rgba(255,230,160,0.25)';
        ctx.beginPath();
        ctx.arc(W / 2, 40, 60, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffe9a0';
        ctx.fillRect(W / 2 - 18, 20, 36, 8);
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

  // ----- scares -----

  /** A single-frame glimpse of a face that is not really there. */
  private drawHallucination(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    switch (this.hallKind) {
      case 'pope':
        this.drawPope(W / 2, H + 420, 3.2);
        break;
      case 'ministrant':
        this.drawMinistrant(W / 2, H + 470, 3.6, 'front');
        break;
      case 'ksiadz':
        this.drawKsiadz(W / 2, H + 560, 3.1);
        break;
      case 'kardynal':
        this.drawKardynal(W / 2, H + 560, 3.1);
        break;
      case 'teresa':
        this.drawTeresa(W / 2 - 25, H + 330, 3.4);
        break;
      case 'organista':
        this.drawOrganista(W / 2, H + 560, 3.1, 'front');
        break;
    }
    ctx.restore();
  }

  private drawJumpscare(): void {
    switch (this.killer()) {
      case 'ministrant':
        this.drawJumpscareMinistrant();
        break;
      case 'ksiadz':
        this.drawJumpscareKsiadz();
        break;
      case 'kardynal':
        this.drawJumpscareKardynal();
        break;
      case 'teresa':
        this.drawJumpscareTeresa();
        break;
      case 'organista':
        this.drawJumpscareOrganista();
        break;
      default:
        this.drawJumpscarePope();
    }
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

  /** Incense smoke fills the room, a censer swings past and the altar boy's face lunges out of the fog. */
  private drawJumpscareMinistrant(): void {
    const ctx = this.ctx;
    const t = Math.max(0, this.jumpscareT);
    const shakeX = (Math.random() - 0.5) * 30;
    const shakeY = (Math.random() - 0.5) * 30;

    ctx.fillStyle = '#0d0b0b';
    ctx.fillRect(0, 0, W, H);

    // incense smoke
    for (let i = 0; i < 14; i++) {
      const sx = (i * 97 + t * 0.05 * (i % 2 ? 1 : -1)) % (W + 200) - 100;
      const sy = 80 + ((i * 53) % 400);
      const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, 160);
      g.addColorStop(0, 'rgba(200,200,190,0.22)');
      g.addColorStop(1, 'rgba(200,200,190,0)');
      ctx.fillStyle = g;
      ctx.fillRect(sx - 160, sy - 160, 320, 320);
    }

    const zoom = 0.4 + Math.min(1, t / 260) * 0.8;
    ctx.save();
    ctx.translate(W / 2 + shakeX, H / 2 + 30 + shakeY);
    ctx.scale(zoom, zoom);
    // face
    ctx.fillStyle = '#e8e4da';
    ctx.beginPath();
    ctx.ellipse(0, 0, 170, 200, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2a1a10';
    ctx.beginPath();
    ctx.ellipse(0, -60, 182, 160, 0, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(-182, -70, 364, 40);
    // black eye holes
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.ellipse(-62, 20, 40, 52, 0, 0, Math.PI * 2);
    ctx.ellipse(62, 20, 40, 52, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(-62, 26, 6, 0, Math.PI * 2);
    ctx.arc(62, 26, 6, 0, Math.PI * 2);
    ctx.fill();
    // screaming mouth full of tiny teeth
    const open = 40 + Math.abs(Math.sin(t / 40)) * 50;
    ctx.fillStyle = '#1a0004';
    ctx.beginPath();
    ctx.ellipse(0, 125, 95, open, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f2efe2';
    for (let i = -8; i <= 8; i++) {
      ctx.beginPath();
      ctx.moveTo(i * 11 - 5, 125 - open + 4);
      ctx.lineTo(i * 11, 125 - open + 18);
      ctx.lineTo(i * 11 + 5, 125 - open + 4);
      ctx.fill();
    }
    ctx.restore();

    // swinging censer in front
    const ang = Math.sin(t / 130) * 1.1;
    ctx.save();
    ctx.translate(W / 2, -40);
    ctx.rotate(ang);
    ctx.strokeStyle = '#b8962c';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-10, 0);
    ctx.lineTo(-30, 360);
    ctx.moveTo(10, 0);
    ctx.lineTo(30, 360);
    ctx.stroke();
    ctx.fillStyle = '#c9a227';
    ctx.beginPath();
    ctx.ellipse(0, 390, 55, 45, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,120,30,0.8)';
    ctx.beginPath();
    ctx.arc(-18, 395, 6, 0, Math.PI * 2);
    ctx.arc(12, 385, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (Math.floor(t / 90) % 2 === 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(0, 0, W, H);
    }
    if (this.scan) ctx.drawImage(this.scan, 0, 0);
    this.jumpText('DZYŃ DZYŃ', t, shakeX, shakeY, '#ffe36b');
  }

  /** A confessional grille slams in front of you, his glasses glow through it, then he breaks through, sprinkling holy water. */
  private drawJumpscareKsiadz(): void {
    const ctx = this.ctx;
    const t = Math.max(0, this.jumpscareT);
    const shakeX = (Math.random() - 0.5) * 26;
    const shakeY = (Math.random() - 0.5) * 26;
    const broken = t > 520;

    ctx.fillStyle = '#050307';
    ctx.fillRect(0, 0, W, H);

    const zoom = broken ? 1.25 + Math.min(1, (t - 520) / 200) * 0.6 : 0.6 + (t / 520) * 0.5;
    ctx.save();
    ctx.translate(W / 2 + shakeX, H / 2 + 40 + shakeY);
    ctx.scale(zoom, zoom);
    ctx.fillStyle = '#121015';
    ctx.fillRect(-260, 140, 520, 300);
    ctx.fillStyle = '#f2f2f2';
    ctx.fillRect(-30, 130, 60, 22);
    ctx.fillStyle = '#b9b1a3';
    ctx.beginPath();
    ctx.ellipse(0, -20, 150, 190, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(40,30,40,0.35)';
    ctx.beginPath();
    ctx.ellipse(-80, 60, 30, 60, 0.15, 0, Math.PI * 2);
    ctx.ellipse(80, 60, 30, 60, -0.15, 0, Math.PI * 2);
    ctx.fill();
    // glowing glasses
    ctx.shadowColor = '#e6ecff';
    ctx.shadowBlur = 40;
    ctx.fillStyle = '#f4f7ff';
    ctx.beginPath();
    ctx.arc(-58, -40, 46, 0, Math.PI * 2);
    ctx.arc(58, -40, 46, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(-58, -40, 46, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(58, -40, 46, 0, Math.PI * 2);
    ctx.stroke();
    // mouth stretched open
    const open = broken ? 50 + Math.abs(Math.sin(t / 35)) * 40 : 6;
    ctx.fillStyle = '#140006';
    ctx.beginPath();
    ctx.ellipse(0, 90, 70, open, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // confessional grille
    if (!broken) {
      ctx.save();
      ctx.strokeStyle = '#3b2616';
      ctx.lineWidth = 16;
      for (let i = -12; i < 24; i++) {
        ctx.beginPath();
        ctx.moveTo(i * 50, 0);
        ctx.lineTo(i * 50 + H, H);
        ctx.moveTo(i * 50 + H, 0);
        ctx.lineTo(i * 50, H);
        ctx.stroke();
      }
      ctx.restore();
    } else {
      // splinters flying outward
      const k = Math.min(1, (t - 520) / 400);
      ctx.save();
      ctx.fillStyle = '#3b2616';
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2;
        const d = 120 + k * 500;
        ctx.save();
        ctx.translate(W / 2 + Math.cos(a) * d, H / 2 + Math.sin(a) * d);
        ctx.rotate(a + k * 5);
        ctx.fillRect(-40, -6, 80, 12);
        ctx.restore();
      }
      ctx.restore();
    }

    // holy water droplets on the "lens"
    if (broken) {
      for (const d of this.drops) {
        ctx.fillStyle = 'rgba(190,220,255,0.55)';
        ctx.beginPath();
        ctx.ellipse(d.x, d.y, d.r * 0.7, d.r, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.8)';
        ctx.beginPath();
        ctx.arc(d.x - d.r * 0.25, d.y - d.r * 0.3, d.r * 0.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.fillStyle = `rgba(60, 30, 120, ${0.18 + 0.12 * Math.sin(t / 50)})`;
    ctx.fillRect(0, 0, W, H);
    if (this.scan) ctx.drawImage(this.scan, 0, 0);
    this.jumpText('WYSPOWIADAJ SIĘ', t, shakeX, shakeY, '#e6ecff');
  }

  /** The camera feed freezes on his face, the screen cracks, and he comes through the glass. */
  private drawJumpscareKardynal(): void {
    const ctx = this.ctx;
    const t = Math.max(0, this.jumpscareT);
    const shakeX = (Math.random() - 0.5) * 22;
    const shakeY = (Math.random() - 0.5) * 22;

    ctx.fillStyle = '#100204';
    ctx.fillRect(0, 0, W, H);

    const zoom = 1 + Math.min(1, t / 500) * 0.9;
    ctx.save();
    ctx.translate(W / 2 + shakeX, H / 2 + shakeY);
    ctx.scale(zoom, zoom);
    ctx.fillStyle = '#b8172a';
    ctx.fillRect(-300, 170, 600, 300);
    ctx.fillStyle = '#ddd2c4';
    ctx.beginPath();
    ctx.ellipse(0, 0, 150, 195, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#b8172a';
    ctx.beginPath();
    ctx.ellipse(0, -170, 110, 40, 0, 0, Math.PI * 2);
    ctx.fill();
    // huge lidless eyes whose pupils shrink
    const pupil = Math.max(3, 18 - t / 60);
    ctx.fillStyle = '#fffff6';
    ctx.beginPath();
    ctx.arc(-58, -20, 46, 0, Math.PI * 2);
    ctx.arc(58, -20, 46, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(200,0,0,0.6)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 8; i++) {
      for (const ex of [-58, 58]) {
        const a = (i / 8) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(ex + Math.cos(a) * 44, -20 + Math.sin(a) * 44);
        ctx.lineTo(ex + Math.cos(a + 0.2) * 22, -20 + Math.sin(a + 0.2) * 22);
        ctx.stroke();
      }
    }
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.arc(-58, -20, pupil, 0, Math.PI * 2);
    ctx.arc(58, -20, pupil, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2a0508';
    ctx.beginPath();
    ctx.ellipse(0, 110, 40, 30 + Math.abs(Math.sin(t / 50)) * 45, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // glitch slices
    for (let i = 0; i < 7; i++) {
      const y = Math.random() * H;
      const h = 6 + Math.random() * 26;
      const k = this.pixelRatio;
      ctx.drawImage(this.ctx.canvas, 0, y * k, W * k, h * k, (Math.random() - 0.5) * 80, y, W, h);
    }

    // cracked monitor glass
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 2;
    const k = Math.min(1, t / 300);
    for (const line of this.cracks) {
      ctx.beginPath();
      const n = Math.max(2, Math.floor(line.length * k));
      ctx.moveTo(line[0][0], line[0][1]);
      for (let i = 1; i < n; i++) ctx.lineTo(line[i][0], line[i][1]);
      ctx.stroke();
    }

    ctx.fillStyle = `rgba(200, 0, 0, ${0.2 + 0.25 * Math.sin(t / 30)})`;
    ctx.fillRect(0, 0, W, H);
    if (this.scan) ctx.drawImage(this.scan, 0, 0);
    ctx.font = 'bold 18px monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffd0d0';
    ctx.fillText('CAM ?  SYGNAŁ UTRACONY', 22, 36);
    this.jumpText('NIE PATRZ', t, shakeX, shakeY, '#ff4a4a');
  }

  /**
   * Her wrinkled face lunges out of the dark, hands reach in from the corners,
   * a rosary whirls around you and the white-and-blue sari closes like curtains.
   */
  private drawJumpscareTeresa(): void {
    const ctx = this.ctx;
    const t = Math.max(0, this.jumpscareT);
    const shakeX = (Math.random() - 0.5) * 26;
    const shakeY = (Math.random() - 0.5) * 26;
    const blue = '#2f5fb3';

    ctx.fillStyle = '#060508';
    ctx.fillRect(0, 0, W, H);

    const zoom = 0.5 + Math.min(1, t / 300) * 0.85;
    ctx.save();
    ctx.translate(W / 2 + shakeX, H / 2 + 20 + shakeY);
    ctx.scale(zoom, zoom);
    ctx.fillStyle = '#efede6';
    ctx.beginPath();
    ctx.ellipse(0, -10, 230, 270, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = blue;
    ctx.lineWidth = 12;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.ellipse(0, 0, 190 - i * 18, 230 - i * 18, 0, Math.PI * 1.02, Math.PI * 1.98);
      ctx.stroke();
    }
    ctx.fillStyle = '#ad8869';
    ctx.beginPath();
    ctx.ellipse(0, 40, 140, 175, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(60,30,15,0.6)';
    ctx.lineWidth = 4;
    for (let i = 0; i < 6; i++) {
      ctx.beginPath();
      ctx.arc(0, -40 + i * 14, 95 - i * 8, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    }
    // hollow eyes with pinpoint glints
    ctx.fillStyle = '#0a0503';
    ctx.beginPath();
    ctx.ellipse(-52, 10, 34, 26, 0, 0, Math.PI * 2);
    ctx.ellipse(52, 10, 34, 26, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff3c4';
    ctx.shadowColor = '#fff3c4';
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.arc(-52, 12, 4, 0, Math.PI * 2);
    ctx.arc(52, 12, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    const open = 20 + Math.abs(Math.sin(t / 45)) * 55;
    ctx.fillStyle = '#160505';
    ctx.beginPath();
    ctx.ellipse(0, 130, 60, open, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // reaching hands from the bottom corners
    const reach = Math.min(1, t / 400);
    for (const sx of [-1, 1]) {
      ctx.save();
      ctx.translate(W / 2 + sx * (420 - reach * 210), H + 60 - reach * 150);
      ctx.rotate(sx * -0.5);
      ctx.fillStyle = '#ad8869';
      ctx.beginPath();
      ctx.ellipse(0, 0, 70, 95, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ad8869';
      ctx.lineWidth = 22;
      ctx.lineCap = 'round';
      for (let f = 0; f < 4; f++) {
        ctx.beginPath();
        ctx.moveTo((f - 1.5) * 30, -60);
        ctx.lineTo((f - 1.5) * 38, -150 - (f % 2) * 20);
        ctx.stroke();
      }
      ctx.restore();
    }

    // sari curtains closing in from both sides
    const close = Math.min(1, Math.max(0, (t - 500) / 700));
    if (close > 0) {
      for (const sx of [-1, 1]) {
        const edge = sx < 0 ? close * (W / 2) : W - close * (W / 2);
        ctx.fillStyle = '#efede6';
        if (sx < 0) ctx.fillRect(0, 0, edge, H);
        else ctx.fillRect(edge, 0, W - edge, H);
        ctx.fillStyle = blue;
        for (let i = 0; i < 3; i++) {
          const x = sx < 0 ? edge - 14 - i * 12 : edge + 6 + i * 12;
          ctx.fillRect(x, 0, i === 0 ? 8 : 4, H);
        }
      }
    }

    // whirling rosary
    const n = 33;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + t / 180;
      const r = 300 - Math.min(1, t / 900) * 120;
      ctx.fillStyle = i % 11 === 0 ? '#d9b440' : '#5a3a24';
      ctx.beginPath();
      ctx.arc(W / 2 + Math.cos(a) * r, H / 2 + Math.sin(a) * r * 0.8, i % 11 === 0 ? 9 : 6, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = `rgba(40, 80, 180, ${0.12 + 0.1 * Math.sin(t / 50)})`;
    ctx.fillRect(0, 0, W, H);
    if (this.scan) ctx.drawImage(this.scan, 0, 0);
    this.jumpText('PODZIEL SIĘ', t, shakeX, shakeY, close > 0.5 ? blue : '#fff');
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
}
