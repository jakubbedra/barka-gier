import { atariSfx } from '../../sfx';

/** Low-res "Atari" screen; it is drawn pixel-for-pixel and scaled up without smoothing. */
export const PW = 180;
export const PH = 135;
const FLOOR = 112;
const SPEED = 30;

const C = {
  black: '#000000',
  wall: '#14102e',
  floor: '#3a2410',
  white: '#e8e8e8',
  grey: '#8a8a8a',
  dark: '#404040',
  skin: '#e8b080',
  blue: '#3060c8',
  red: '#d02020',
  gold: '#d8b030',
  wood: '#6a3c14',
  green: '#30a040',
  purple: '#7030a0',
  yellow: '#f0c818',
  yellowDark: '#a88408',
};

const TITLES = ['POMNIK', 'BABCIA', 'CHÓR', 'KRYPTA', 'OSTATNIA MSZA'];
const OUTRO: string[][] = [
  ['ZOSTAW KREMÓWKĘ', '...rano cokół był pusty.'],
  ['Babcia już się nie odwróciła.', 'Ale wiedziała, że tam jesteś.'],
  ['ON NIGDY NIE PRZESTAŁ GRAĆ'],
  ['NIE SCHODŹ DO KRYPTY'],
  ['DZIĘKUJEMY ZA CZUWANIE', 'DO ZOBACZENIA JUTRO O 21:37'],
];

/**
 * One short 8-bit vignette played after a night is survived.
 * Walk with ← → (or by holding the left/right half of the screen); each one ends in a small scare.
 */
export class AtariMinigame {
  readonly title: string;
  done = false;

  private t = 0;
  private px = 8;
  private dir = 1;
  private walkT = 0;
  private stepT = 0;
  private outro = false;
  private outroT = 0;
  private msg = '';
  private msgT = 0;
  private glitchT = 0;

  // night 1: carrying a kremówka to the monument
  private carry = true;
  private dropX = 0;
  // night 2: babcia turns around — do not move while she looks
  private looking = false;
  private warned = false;
  private lookTimer = 3;
  // night 3: stray notes to collect
  private notes: { x: number; y: number; got: boolean }[] = [];
  // night 4/5: final reveal
  private revealT = -1;

  constructor(private readonly night: number) {
    this.title = TITLES[night - 1] ?? 'NOC';
    if (night === 3) {
      this.notes = [30, 58, 84, 108, 128].map((x, i) => ({ x, y: 96 + (i % 2) * 4, got: false }));
    }
  }

  private get canMove(): boolean {
    return !this.outro && this.revealT < 0 && this.t > 1.2;
  }

  private endWith(): void {
    if (this.outro) return;
    this.outro = true;
    this.outroT = 0;
  }

  update(s: number, move: number): void {
    this.t += s;
    this.glitchT = Math.max(0, this.glitchT - s);
    this.msgT = Math.max(0, this.msgT - s);

    if (this.outro) {
      this.outroT += s;
      if (this.outroT > 5.2) this.done = true;
      return;
    }

    // night 2: babcia's glances are checked before the step happens
    if (this.night === 2) {
      this.lookTimer -= s;
      if (!this.looking && !this.warned && this.lookTimer <= 0.7) {
        this.warned = true;
        atariSfx.alert();
      }
      if (!this.looking && this.lookTimer <= 0) {
        this.looking = true;
        this.lookTimer = 1.4 + Math.random() * 1.2;
      } else if (this.looking && this.lookTimer <= 0) {
        this.looking = false;
        this.warned = false;
        this.lookTimer = 1.8 + Math.random() * 2.4;
      }
      if (this.looking && move !== 0 && this.canMove) {
        this.px = 8;
        this.glitchT = 0.5;
        this.msg = 'ĆŚŚ!';
        this.msgT = 1.2;
        atariSfx.glitch();
        return;
      }
    }

    if (move !== 0 && this.canMove) {
      this.px = Math.max(4, Math.min(PW - 10, this.px + move * SPEED * s));
      this.dir = move;
      this.walkT += s;
      this.stepT -= s;
      if (this.stepT <= 0) {
        atariSfx.step();
        this.stepT = 0.26;
      }
    }

    switch (this.night) {
      case 1:
        if (this.carry && this.px > 116) {
          this.carry = false;
          this.dropX = this.px + 8;
          this.glitchT = 0.4;
          atariSfx.alert();
          this.endWith();
        }
        break;
      case 2:
        if (this.px >= 164) this.endWith();
        break;
      case 3:
        for (const n of this.notes) {
          if (!n.got && Math.abs(this.px + 3 - n.x) < 5) {
            n.got = true;
            atariSfx.collect(this.notes.filter((x) => x.got).length);
          }
        }
        if (this.notes.every((n) => n.got) && this.revealT < 0) {
          this.revealT = 0;
          atariSfx.chord();
        }
        break;
      case 4:
        if (this.px > 140 && this.revealT < 0) {
          this.revealT = 0;
          this.glitchT = 0.8;
          atariSfx.scream();
        }
        break;
      case 5:
        if (this.px > 128 && this.revealT < 0) {
          this.revealT = 0;
          atariSfx.alert();
        }
        break;
    }
    if (this.revealT >= 0) {
      this.revealT += s;
      if (this.revealT > 1.4) this.endWith();
    }
  }

  // ---------------------------------------------------------------- drawing

  draw(g: CanvasRenderingContext2D): void {
    g.save();
    g.fillStyle = C.black;
    g.fillRect(0, 0, PW, PH);
    switch (this.night) {
      case 1:
        this.drawMonument(g);
        break;
      case 2:
        this.drawBabciaGame(g);
        break;
      case 3:
        this.drawChoir(g);
        break;
      case 4:
        this.drawCrypt(g);
        break;
      default:
        this.drawLastMass(g);
    }

    // title card and controls hint
    if (this.t < 2.4 && !this.outro) {
      this.text(g, this.title, PW / 2, 18, C.gold);
      if (this.t > 1.2) this.text(g, '← → IDŹ', PW / 2, 28, C.grey);
    }
    if (this.msgT > 0) this.text(g, this.msg, PW / 2, 40, C.red);
    if (this.outro) this.drawOutro(g);

    if (this.glitchT > 0) {
      for (let i = 0; i < 6; i++) {
        const y = Math.floor(Math.random() * PH);
        g.drawImage(g.canvas, 0, y, PW, 4, Math.floor((Math.random() - 0.5) * 16), y, PW, 4);
      }
    }
    g.restore();
  }

  private text(g: CanvasRenderingContext2D, s: string, x: number, y: number, color: string): void {
    g.font = 'bold 8px monospace';
    g.textAlign = 'center';
    g.fillStyle = C.black;
    g.fillText(s, x + 1, y + 1);
    g.fillStyle = color;
    g.fillText(s, x, y);
  }

  private room(g: CanvasRenderingContext2D, wall: string, floor: string): void {
    g.fillStyle = wall;
    g.fillRect(0, 0, PW, FLOOR);
    g.fillStyle = floor;
    g.fillRect(0, FLOOR, PW, PH - FLOOR);
    g.fillStyle = C.black;
    for (let x = 0; x < PW; x += 12) g.fillRect(x, FLOOR + 4, 6, 1);
  }

  private player(g: CanvasRenderingContext2D, x: number): void {
    const px = Math.round(x);
    const step = Math.floor(this.walkT * 6) % 2;
    g.fillStyle = C.dark;
    g.fillRect(px + 1, FLOOR - 4, 2, 4 - step);
    g.fillRect(px + 4, FLOOR - 4, 2, 3 + step);
    g.fillStyle = C.blue;
    g.fillRect(px, FLOOR - 11, 7, 7);
    g.fillStyle = C.skin;
    g.fillRect(px + 1, FLOOR - 16, 5, 5);
    g.fillStyle = C.black;
    g.fillRect(px + (this.dir > 0 ? 4 : 2), FLOOR - 14, 1, 1);
    // torch beam from the guard's flashlight
    g.fillStyle = C.gold;
    g.fillRect(this.dir > 0 ? px + 7 : px - 1, FLOOR - 8, 1, 1);
  }

  /**
   * Żółty Pan: the yellow man who lurks in every minigame. Blocky, faceless except for two white dots
   * and a too-wide grin; `run` animates his legs, `carry` puts a stolen kremówka in his hands.
   */
  private yellowGuy(g: CanvasRenderingContext2D, x: number, opts: { run?: boolean; carry?: boolean; face?: number } = {}): void {
    const px = Math.round(x);
    const step = opts.run ? Math.floor(this.t * 10) % 2 : 0;
    g.fillStyle = C.yellowDark;
    g.fillRect(px + 1, FLOOR - 5, 2, 5 - step);
    g.fillRect(px + 5, FLOOR - 5, 2, 4 + step);
    g.fillStyle = C.yellow;
    g.fillRect(px, FLOOR - 14, 8, 9);
    g.fillRect(px + 1, FLOOR - 20, 6, 6);
    g.fillStyle = C.yellowDark;
    g.fillRect(px, FLOOR - 9, 8, 1);
    // white dot eyes and a too-wide grin
    g.fillStyle = C.white;
    g.fillRect(px + 2, FLOOR - 18, 1, 1);
    g.fillRect(px + 5, FLOOR - 18, 1, 1);
    g.fillRect(px + 1, FLOOR - 16, 6, 1);
    if (opts.carry) this.cake(g, px + 8, FLOOR - 11);
  }

  /** Close-up of Żółty Pan's face (used for the crypt scare). */
  private yellowFace(g: CanvasRenderingContext2D, x: number, y: number): void {
    g.fillStyle = C.yellow;
    g.fillRect(x, y, 16, 18);
    g.fillStyle = C.yellowDark;
    g.fillRect(x, y + 14, 16, 4);
    g.fillStyle = C.white;
    g.fillRect(x + 3, y + 5, 2, 2);
    g.fillRect(x + 11, y + 5, 2, 2);
    g.fillRect(x + 2, y + 11, 12, 2);
    g.fillStyle = C.black;
    g.fillRect(x + 4, y + 11, 1, 2);
    g.fillRect(x + 7, y + 11, 1, 2);
    g.fillRect(x + 10, y + 11, 1, 2);
  }

  private cake(g: CanvasRenderingContext2D, x: number, y: number): void {
    g.fillStyle = C.gold;
    g.fillRect(x, y, 5, 1);
    g.fillStyle = C.white;
    g.fillRect(x, y + 1, 5, 2);
    g.fillStyle = C.gold;
    g.fillRect(x, y + 3, 5, 1);
  }

  /** Small robed figure; `front` shows the face (with red eyes when `evil`). */
  private figure(g: CanvasRenderingContext2D, x: number, robe: string, head: string, front: boolean, evil = false, h = 18): void {
    g.fillStyle = robe;
    g.fillRect(x, FLOOR - h + 6, 9, h - 6);
    g.fillStyle = head;
    g.fillRect(x + 2, FLOOR - h, 5, 6);
    if (front) {
      g.fillStyle = evil ? C.red : C.black;
      g.fillRect(x + 3, FLOOR - h + 2, 1, 1);
      g.fillRect(x + 5, FLOOR - h + 2, 1, 1);
    }
  }

  private drawMonument(g: CanvasRenderingContext2D): void {
    this.room(g, C.wall, C.floor);
    // display cases
    for (const x of [24, 62]) {
      g.strokeStyle = '#5080c0';
      g.strokeRect(x + 0.5, 70.5, 18, 16);
      g.fillStyle = C.wood;
      g.fillRect(x, 87, 19, FLOOR - 87);
    }
    g.fillStyle = C.red;
    g.fillRect(28, 82, 4, 2);
    g.fillRect(34, 82, 4, 2);
    // pedestal and statue
    g.fillStyle = C.grey;
    g.fillRect(134, 98, 26, FLOOR - 98);
    g.fillStyle = '#b0b0b0';
    g.fillRect(132, 96, 30, 3);
    g.fillStyle = '#c8c8c8';
    g.fillRect(142, 74, 10, 22);
    g.fillStyle = '#d8d8d8';
    g.fillRect(144, 67, 6, 7);
    g.fillStyle = this.carry ? C.dark : C.red;
    g.fillRect(145, 70, 1, 1);
    g.fillRect(148, 70, 1, 1);
    if (this.carry) {
      this.player(g, this.px);
      this.cake(g, Math.round(this.px) + (this.dir > 0 ? 6 : -4), FLOOR - 10);
    } else {
      this.cake(g, Math.round(this.dropX), FLOOR - 4);
      this.player(g, this.px);
    }
  }

  private drawBabciaGame(g: CanvasRenderingContext2D): void {
    this.room(g, '#1c1430', C.floor);
    // altar and cross at the far right, door to escape through
    g.fillStyle = C.gold;
    g.fillRect(150, 50, 2, 16);
    g.fillRect(146, 54, 10, 2);
    g.fillStyle = '#20180c';
    g.fillRect(166, 76, 12, FLOOR - 76);
    // someone is already waiting in the doorway you are heading for
    if (this.px > 140) this.yellowGuy(g, 168);
    // pews
    for (const x of [40, 80, 120]) {
      g.fillStyle = C.wood;
      g.fillRect(x, 100, 22, 3);
      g.fillRect(x, 103, 2, FLOOR - 103);
      g.fillRect(x + 20, 103, 2, FLOOR - 103);
    }
    // babcia in the middle pew
    const bx = 88;
    g.fillStyle = '#302824';
    g.fillRect(bx, 92, 9, 10);
    g.fillStyle = '#802030';
    g.fillRect(bx + 1, 85, 7, 7);
    if (this.looking) {
      g.fillStyle = C.skin;
      g.fillRect(bx + 2, 87, 5, 4);
      g.fillStyle = C.white;
      g.fillRect(bx + 3, 88, 1, 1);
      g.fillRect(bx + 5, 88, 1, 1);
    } else {
      // rosary beads clicking while she prays
      g.fillStyle = C.gold;
      g.fillRect(bx - 1, 96 + (Math.floor(this.t * 4) % 3), 1, 1);
    }
    if (this.warned && !this.looking && Math.floor(this.t * 10) % 2 === 0) this.text(g, '!', bx + 4, 80, C.red);
    if (this.looking) this.text(g, 'NIE RUSZAJ SIĘ', PW / 2, 52, C.red);
    this.player(g, this.px);
  }

  private drawChoir(g: CanvasRenderingContext2D): void {
    this.room(g, '#201810', C.floor);
    // peeking out from behind the pipes once the organist sits down
    if (this.revealT > 0.7) this.yellowGuy(g, 127);
    // organ pipes and console
    for (let i = 0; i < 9; i++) {
      const h = 36 - Math.abs(i - 4) * 4;
      g.fillStyle = i % 2 ? C.gold : '#b89020';
      g.fillRect(132 + i * 5, 76 - h, 3, h);
    }
    g.fillStyle = C.wood;
    g.fillRect(134, 82, 40, 18);
    g.fillStyle = C.white;
    g.fillRect(136, 84, 36, 3);
    g.fillStyle = C.wood;
    g.fillRect(140, 104, 26, 2);
    // the organist only appears once every note is back
    if (this.revealT >= 0) this.figure(g, 148, '#505448', C.white, true, this.revealT > 0.7, 20);
    for (const n of this.notes) {
      if (n.got) continue;
      const y = n.y + Math.round(Math.sin(this.t * 3 + n.x) * 2);
      g.fillStyle = C.white;
      g.fillRect(n.x, y, 2, 2);
      g.fillRect(n.x + 1, y - 5, 1, 5);
      g.fillRect(n.x + 2, y - 5, 2, 1);
    }
    this.text(g, `NUTY ${this.notes.filter((n) => n.got).length}/5`, 22, 10, C.gold);
    this.player(g, this.px);
  }

  private drawCrypt(g: CanvasRenderingContext2D): void {
    this.room(g, '#181818', '#262220');
    for (const x of [30, 80, 130]) {
      g.strokeStyle = '#404040';
      g.beginPath();
      g.arc(x, 70, 18, Math.PI, 0);
      g.stroke();
      g.fillStyle = '#505050';
      g.fillRect(x - 12, 98, 24, FLOOR - 98);
      g.fillStyle = '#303030';
      g.fillRect(x - 1, 100, 2, 8);
      g.fillRect(x - 4, 102, 8, 2);
    }
    if (this.revealT >= 0) {
      // his grinning face right in front of you
      this.yellowFace(g, Math.round(this.px) + 12, 82);
    }
    this.player(g, this.px);
    // darkness everywhere except a small circle of torchlight
    const cx = Math.round(this.px) + 3 + this.dir * 6;
    g.fillStyle = C.black;
    g.beginPath();
    g.rect(0, 0, PW, PH);
    g.arc(cx, FLOOR - 8, 24 + Math.sin(this.t * 9) * 1.5, 0, Math.PI * 2, true);
    g.fill();
  }

  private drawLastMass(g: CanvasRenderingContext2D): void {
    this.room(g, '#1c1430', C.floor);
    g.fillStyle = C.white;
    g.fillRect(150, 88, 20, 24);
    g.fillStyle = C.gold;
    g.fillRect(159, 54, 2, 30);
    g.fillRect(154, 60, 12, 2);
    // the congregation, seen from behind until they all turn around
    const turned = this.revealT >= 0;
    const evil = this.revealT > 0.5;
    this.figure(g, 60, C.white, '#d8d0a0', turned, evil, 18);
    this.figure(g, 78, '#505448', C.white, turned, evil, 20);
    this.figure(g, 96, '#302824', '#802030', turned, evil, 14);
    for (const x of [56, 92]) {
      g.fillStyle = C.wood;
      g.fillRect(x, 104, 24, 3);
    }
    // the one who stands at the altar instead of the priest
    if (this.revealT > 0.8) this.yellowGuy(g, 152);
    this.player(g, this.px);
  }

  private drawOutro(g: CanvasRenderingContext2D): void {
    const a = Math.min(0.85, this.outroT / 1.5);
    g.fillStyle = `rgba(0,0,0,${a})`;
    g.fillRect(0, 0, PW, PH);

    // Żółty Pan stays bright while everything else fades to black
    const t = this.outroT;
    switch (this.night) {
      case 1:
        if (t < 1.6) {
          this.cake(g, Math.round(this.dropX), FLOOR - 4);
          this.yellowGuy(g, -10 + (this.dropX - 2) * (t / 1.6), { run: true });
        } else {
          this.yellowGuy(g, this.dropX - 8 - (t - 1.6) * 60, { run: true, carry: true });
        }
        break;
      case 2:
        this.yellowGuy(g, 168);
        break;
      case 3:
        g.fillStyle = C.white;
        g.fillRect(129, FLOOR - 18, 1, 1);
        g.fillRect(132, FLOOR - 18, 1, 1);
        break;
      case 5:
        this.yellowGuy(g, Math.max(Math.round(this.px) + 14, 152 - t * 14), { run: true });
        break;
    }
    const lines = OUTRO[this.night - 1] ?? [];
    lines.forEach((line, i) => {
      if (this.outroT > 0.6 + i * 1.8) this.text(g, line, PW / 2, 60 + i * 14, i === 0 ? C.red : C.white);
    });
  }
}
