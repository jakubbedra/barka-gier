import { Component, HostListener, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

type Dir = 'left' | 'right' | 'up' | 'down';

interface Tile {
  id: number;
  value: number;
  row: number;
  col: number;
  isNew: boolean;
  merged: boolean;
  gone: boolean;
}

const SIZE = 4;
const TARGET = 2048;
const BEST_KEY = 'game2137Best';
const SWIPE_MIN_PX = 24;

@Component({
  selector: 'app-game-2137',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './game-2137.html',
  styleUrl: './game-2137.scss',
})
export class Game2137 {
  protected readonly tiles = signal<Tile[]>([]);
  protected readonly score = signal(0);
  protected readonly best = signal(Number(localStorage.getItem(BEST_KEY)) || 0);
  protected readonly state = signal<'playing' | 'won' | 'over'>('playing');
  protected readonly cells = Array.from({ length: SIZE * SIZE }, (_, i) => i);

  private nextId = 1;
  private keepPlaying = false;
  private swipeStart: { x: number; y: number } | null = null;

  constructor() {
    this.newGame();
  }

  protected newGame(): void {
    this.score.set(0);
    this.state.set('playing');
    this.keepPlaying = false;
    const list: Tile[] = [];
    this.addRandomTile(list);
    this.addRandomTile(list);
    this.tiles.set(list);
  }

  protected continueGame(): void {
    this.keepPlaying = true;
    this.state.set('playing');
  }

  protected label(value: number): number {
    return value >= TARGET ? (value / TARGET) * 2137 : value;
  }

  protected tileClass(value: number): string {
    const len = String(this.label(value)).length;
    return len >= 5 ? 'tiny' : len === 4 ? 'small' : '';
  }

  @HostListener('window:keydown', ['$event'])
  protected onKeyDown(event: KeyboardEvent): void {
    const map: Record<string, Dir> = {
      arrowleft: 'left',
      a: 'left',
      arrowright: 'right',
      d: 'right',
      arrowup: 'up',
      w: 'up',
      arrowdown: 'down',
      s: 'down',
    };
    const dir = map[event.key.toLowerCase()];
    if (!dir) return;
    event.preventDefault();
    this.move(dir);
  }

  protected onPointerDown(event: PointerEvent): void {
    this.swipeStart = { x: event.clientX, y: event.clientY };
  }

  protected onPointerUp(event: PointerEvent): void {
    if (!this.swipeStart) return;
    const dx = event.clientX - this.swipeStart.x;
    const dy = event.clientY - this.swipeStart.y;
    this.swipeStart = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_MIN_PX) return;
    if (Math.abs(dx) > Math.abs(dy)) {
      this.move(dx > 0 ? 'right' : 'left');
    } else {
      this.move(dy > 0 ? 'down' : 'up');
    }
  }

  private move(dir: Dir): void {
    if (this.state() === 'over' || (this.state() === 'won' && !this.keepPlaying)) return;

    const coord = (line: number, k: number): { row: number; col: number } => {
      switch (dir) {
        case 'left':
          return { row: line, col: k };
        case 'right':
          return { row: line, col: SIZE - 1 - k };
        case 'up':
          return { row: k, col: line };
        default:
          return { row: SIZE - 1 - k, col: line };
      }
    };

    const next = this.tiles()
      .filter((t) => !t.gone)
      .map((t) => ({ ...t, isNew: false, merged: false }));
    const grid = new Map<string, Tile>();
    for (const t of next) grid.set(`${t.row},${t.col}`, t);

    let moved = false;
    let gained = 0;
    const removedIds: number[] = [];

    for (let line = 0; line < SIZE; line++) {
      let idx = 0;
      let last: Tile | null = null;
      for (let k = 0; k < SIZE; k++) {
        const c = coord(line, k);
        const t = grid.get(`${c.row},${c.col}`);
        if (!t) continue;

        if (last && last.value === t.value && !last.merged) {
          t.row = last.row;
          t.col = last.col;
          t.gone = true;
          removedIds.push(t.id);
          last.value *= 2;
          last.merged = true;
          gained += last.value;
          moved = true;
        } else {
          const target = coord(line, idx);
          if (t.row !== target.row || t.col !== target.col) moved = true;
          t.row = target.row;
          t.col = target.col;
          last = t;
          idx++;
        }
      }
    }

    if (!moved) return;

    this.addRandomTile(next);
    this.tiles.set(next);
    setTimeout(() => this.tiles.update((list) => list.filter((t) => !removedIds.includes(t.id))), 140);

    if (gained > 0) {
      this.score.update((s) => s + gained);
      if (this.score() > this.best()) {
        this.best.set(this.score());
        localStorage.setItem(BEST_KEY, String(this.score()));
      }
    }

    const live = next.filter((t) => !t.gone);
    if (!this.keepPlaying && live.some((t) => t.value >= TARGET)) {
      this.state.set('won');
    } else if (!this.canMove(live)) {
      this.state.set('over');
    }
  }

  private canMove(live: Tile[]): boolean {
    if (live.length < SIZE * SIZE) return true;
    const at = new Map(live.map((t) => [`${t.row},${t.col}`, t.value]));
    for (const t of live) {
      if (at.get(`${t.row},${t.col + 1}`) === t.value || at.get(`${t.row + 1},${t.col}`) === t.value) {
        return true;
      }
    }
    return false;
  }

  private addRandomTile(list: Tile[]): void {
    const taken = new Set(list.filter((t) => !t.gone).map((t) => `${t.row},${t.col}`));
    const empty: { row: number; col: number }[] = [];
    for (let row = 0; row < SIZE; row++) {
      for (let col = 0; col < SIZE; col++) {
        if (!taken.has(`${row},${col}`)) empty.push({ row, col });
      }
    }
    if (empty.length === 0) return;
    const spot = empty[Math.floor(Math.random() * empty.length)];
    list.push({
      id: this.nextId++,
      value: Math.random() < 0.9 ? 2 : 4,
      row: spot.row,
      col: spot.col,
      isNew: true,
      merged: false,
      gone: false,
    });
  }
}
