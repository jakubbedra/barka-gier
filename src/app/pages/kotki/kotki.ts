import { Component, OnDestroy, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

type Occupant = 'cat' | 'pope' | null;

interface Hole {
  id: number;
  occupant: Occupant;
  hit: boolean;
}

const HOLE_COUNT = 9;
const WIN_SCORE = 2137;
const POPE_CHANCE = 0.22;
const MAX_VISIBLE = 3;
const SPAWN_TICK_MS = 380;
const SPAWN_CHANCE = 0.45;
const MIN_VISIBLE_MS = 1050;
const MAX_VISIBLE_MS = 1800;
const HIT_ANIMATION_MS = 260;

function makeHoles(): Hole[] {
  return Array.from({ length: HOLE_COUNT }, (_, id) => ({ id, occupant: null, hit: false }));
}

@Component({
  selector: 'app-kotki',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './kotki.html',
  styleUrl: './kotki.scss',
})
export class KotkiGame implements OnDestroy {
  protected readonly holes = signal<Hole[]>(makeHoles());
  protected readonly score = signal(0);
  protected readonly gameState = signal<'start' | 'playing' | 'won'>('start');
  protected readonly feedback = signal<{ text: string; positive: boolean; key: number } | null>(null);
  protected readonly winScore = WIN_SCORE;

  private spawnTimer?: ReturnType<typeof setInterval>;
  private readonly hideTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private feedbackTimer?: ReturnType<typeof setTimeout>;
  private feedbackKey = 0;

  ngOnDestroy(): void {
    this.stopSpawning();
    if (this.feedbackTimer) clearTimeout(this.feedbackTimer);
  }

  protected startGame(): void {
    this.score.set(0);
    this.holes.set(makeHoles());
    this.feedback.set(null);
    this.gameState.set('playing');
    this.startSpawning();
  }

  private startSpawning(): void {
    this.stopSpawning();
    this.spawnTimer = setInterval(() => this.trySpawn(), SPAWN_TICK_MS);
  }

  private stopSpawning(): void {
    if (this.spawnTimer) {
      clearInterval(this.spawnTimer);
      this.spawnTimer = undefined;
    }
    this.hideTimers.forEach((timer) => clearTimeout(timer));
    this.hideTimers.clear();
  }

  private trySpawn(): void {
    if (Math.random() > SPAWN_CHANCE) return;

    const current = this.holes();
    const visibleCount = current.filter((h) => h.occupant).length;
    if (visibleCount >= MAX_VISIBLE) return;

    const emptyHoles = current.filter((h) => !h.occupant);
    if (emptyHoles.length === 0) return;

    const hole = emptyHoles[Math.floor(Math.random() * emptyHoles.length)];
    const occupant: Occupant = Math.random() < POPE_CHANCE ? 'pope' : 'cat';

    this.holes.update((hs) =>
      hs.map((h) => (h.id === hole.id ? { ...h, occupant, hit: false } : h)),
    );

    const duration = MIN_VISIBLE_MS + Math.random() * (MAX_VISIBLE_MS - MIN_VISIBLE_MS);
    const timer = setTimeout(() => this.hideHole(hole.id), duration);
    this.hideTimers.set(hole.id, timer);
  }

  private hideHole(id: number): void {
    const timer = this.hideTimers.get(id);
    if (timer) {
      clearTimeout(timer);
      this.hideTimers.delete(id);
    }
    this.holes.update((hs) => hs.map((h) => (h.id === id ? { id: h.id, occupant: null, hit: false } : h)));
  }

  protected onHoleClick(hole: Hole): void {
    if (this.gameState() !== 'playing' || !hole.occupant || hole.hit) return;

    if (hole.occupant === 'cat') {
      const points = 21 + Math.floor(Math.random() * 17); // 21-37
      this.applyScore(points, `+${points} 🐱`, true);
      this.playMeow();
    } else {
      const penalty = Math.random() < 0.5 ? 21 : 37;
      this.applyScore(-penalty, `-${penalty} 😱`, false);
      this.playPopeSound();
    }

    const existingTimer = this.hideTimers.get(hole.id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.hideTimers.delete(hole.id);
    }

    this.holes.update((hs) => hs.map((h) => (h.id === hole.id ? { ...h, hit: true } : h)));
    setTimeout(() => this.hideHole(hole.id), HIT_ANIMATION_MS);
  }

  private applyScore(delta: number, text: string, positive: boolean): void {
    this.score.update((s) => s + delta);

    this.feedbackKey += 1;
    this.feedback.set({ text, positive, key: this.feedbackKey });
    if (this.feedbackTimer) clearTimeout(this.feedbackTimer);
    this.feedbackTimer = setTimeout(() => this.feedback.set(null), 700);

    if (this.score() >= WIN_SCORE) {
      this.gameState.set('won');
      this.stopSpawning();
    }
  }

  private playMeow(): void {
    this.playSound('sounds/miau.mp3', 'Miau!', 1.5, 1.3);
  }

  private playPopeSound(): void {
    this.playSound('sounds/co.mp3', 'CO?!', 0.55, 0.85);
  }

  /**
   * Prefers a real audio clip from public/sounds/ if present; otherwise falls
   * back to speech synthesis so the game works without any downloaded assets.
   */
  private playSound(src: string, fallbackText: string, pitch: number, rate: number): void {
    const audio = new Audio(src);
    let fellBack = false;
    const fallback = () => {
      if (fellBack) return;
      fellBack = true;
      this.speak(fallbackText, pitch, rate);
    };
    audio.addEventListener('error', fallback, { once: true });
    audio.play().catch(fallback);
  }

  private speak(text: string, pitch: number, rate: number): void {
    if (!('speechSynthesis' in window)) return;
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'pl-PL';
    utterance.pitch = pitch;
    utterance.rate = rate;
    speechSynthesis.speak(utterance);
  }
}
