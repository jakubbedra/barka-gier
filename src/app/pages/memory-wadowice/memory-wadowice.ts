import { Component, OnDestroy, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { memorySfx } from '../../sfx';

interface Card {
  id: number;
  pair: number;
  flipped: boolean;
  matched: boolean;
}

interface Face {
  emoji?: string;
  image?: string;
  label: string;
}

const FACES: Face[] = [
  { image: 'pope.png', label: 'Karol Wojtyła' },
  { emoji: '🍰', label: 'Kremówka' },
  { emoji: '🚙', label: 'Papamobil' },
  { emoji: '⛪', label: 'Bazylika' },
  { emoji: '🕊️', label: 'Gołąb pokoju' },
  { emoji: '📿', label: 'Różaniec' },
  { emoji: '🎶', label: 'Barka' },
  { emoji: '🕯️', label: 'Świeczka' },
];

const BEST_KEY = 'memoryWadowiceBest';
const MISMATCH_MS = 800;

@Component({
  selector: 'app-memory-wadowice',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './memory-wadowice.html',
  styleUrl: './memory-wadowice.scss',
})
export class MemoryWadowice implements OnDestroy {
  protected readonly faces = FACES;
  protected readonly cards = signal<Card[]>([]);
  protected readonly moves = signal(0);
  protected readonly seconds = signal(0);
  protected readonly best = signal(Number(localStorage.getItem(BEST_KEY)) || 0);
  protected readonly won = signal(false);
  protected readonly matchedPairs = computed(() => this.cards().filter((c) => c.matched).length / 2);

  private open: number[] = [];
  private locked = false;
  private timer?: ReturnType<typeof setInterval>;
  private mismatchTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    this.newGame();
  }

  ngOnDestroy(): void {
    this.stopTimer();
    clearTimeout(this.mismatchTimer);
  }

  protected newGame(): void {
    this.stopTimer();
    clearTimeout(this.mismatchTimer);
    const deck: Card[] = FACES.flatMap((_, pair) => [pair, pair]).map((pair, i) => ({
      id: i,
      pair,
      flipped: false,
      matched: false,
    }));
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    deck.forEach((c, i) => (c.id = i));
    this.cards.set(deck);
    this.moves.set(0);
    this.seconds.set(0);
    this.won.set(false);
    this.open = [];
    this.locked = false;
  }

  protected flip(index: number): void {
    const card = this.cards()[index];
    if (this.locked || card.flipped || card.matched || this.won()) return;

    if (!this.timer) {
      this.timer = setInterval(() => this.seconds.update((s) => s + 1), 1000);
    }

    this.setCard(index, { flipped: true });
    memorySfx.flip();
    this.open.push(index);
    if (this.open.length < 2) return;

    this.moves.update((m) => m + 1);
    const [a, b] = this.open;
    this.open = [];

    if (this.cards()[a].pair === this.cards()[b].pair) {
      this.setCard(a, { matched: true });
      this.setCard(b, { matched: true });
      memorySfx.match();
      if (this.cards().every((c) => c.matched)) this.finish();
      return;
    }

    memorySfx.mismatch();
    this.locked = true;
    this.mismatchTimer = setTimeout(() => {
      this.setCard(a, { flipped: false });
      this.setCard(b, { flipped: false });
      this.locked = false;
    }, MISMATCH_MS);
  }

  private setCard(index: number, patch: Partial<Card>): void {
    this.cards.update((list) => list.map((c, i) => (i === index ? { ...c, ...patch } : c)));
  }

  private finish(): void {
    this.stopTimer();
    this.won.set(true);
    setTimeout(() => memorySfx.win(), 250);
    if (this.best() === 0 || this.moves() < this.best()) {
      this.best.set(this.moves());
      localStorage.setItem(BEST_KEY, String(this.moves()));
    }
  }

  private stopTimer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }
}
