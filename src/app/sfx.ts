let ctx: AudioContext | undefined;

/** Sustained organ-like note: soft attack, hold, release. `wobble` detunes it for a sick, out-of-tune sound. */
function organNote(freq: number, ms: number, vol: number, wobble = 0, delay = 0): void {
  const a = audio();
  if (!a) return;
  const t0 = a.currentTime + delay / 1000;
  const t1 = t0 + ms / 1000;
  const gain = a.createGain();
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.linearRampToValueAtTime(vol, t0 + 0.08);
  gain.gain.setValueAtTime(vol, Math.max(t0 + 0.09, t1 - 0.45));
  gain.gain.exponentialRampToValueAtTime(0.0001, t1);
  gain.connect(out(a));
  const partials: [number, OscillatorType, number][] = [
    [1, 'sine', 1],
    [2, 'triangle', 0.45],
    [0.5, 'sine', 0.6],
    [3, 'sine', 0.15],
  ];
  for (const [mult, type, amp] of partials) {
    const osc = a.createOscillator();
    const g = a.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq * mult, t0);
    if (wobble) osc.frequency.linearRampToValueAtTime(freq * mult * (1 - wobble), t1);
    g.gain.value = amp;
    osc.connect(g).connect(gain);
    osc.start(t0);
    osc.stop(t1 + 0.05);
  }
}

function audio(): AudioContext | undefined {
  if (typeof window === 'undefined' || !window.AudioContext) return undefined;
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

let masterGain: GainNode | undefined;

/** Every sound goes through one master gain, so it can be ducked (e.g. while church bells deafen you). */
function out(a: AudioContext): GainNode {
  if (!masterGain) {
    masterGain = a.createGain();
    masterGain.connect(a.destination);
  }
  return masterGain;
}

/** Fade everything except the bells down (`on`) or back up. */
export function duckAudio(on: boolean): void {
  const a = audio();
  if (!a) return;
  const g = out(a).gain;
  g.cancelScheduledValues(a.currentTime);
  g.setValueAtTime(g.value, a.currentTime);
  g.linearRampToValueAtTime(on ? 0.06 : 1, a.currentTime + (on ? 0.15 : 0.8));
}

/** Big church bell: inharmonic partials with a long decay. Bypasses the master bus so it is never ducked. */
function bell(freq: number, vol: number, delay = 0, decay = 3.2): void {
  const a = audio();
  if (!a) return;
  const t0 = a.currentTime + delay / 1000;
  const partials: [number, number][] = [[0.5, 0.5], [1, 1], [1.19, 0.55], [1.5, 0.35], [2, 0.45], [2.74, 0.25], [3.76, 0.15]];
  for (const [mult, amp] of partials) {
    const osc = a.createOscillator();
    const g = a.createGain();
    const d = decay * Math.max(0.3, 1.2 - mult * 0.15);
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * mult, t0);
    g.gain.setValueAtTime(vol * amp, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
    osc.connect(g).connect(a.destination);
    osc.start(t0);
    osc.stop(t0 + d + 0.05);
  }
}

interface ToneOpts {
  type?: OscillatorType;
  vol?: number;
  slide?: number;
  delay?: number;
  pan?: number;
}

function tone(freq: number, ms: number, { type = 'square', vol = 0.12, slide = 0, delay = 0, pan = 0 }: ToneOpts = {}): void {
  const a = audio();
  if (!a) return;
  const t0 = a.currentTime + delay / 1000;
  const t1 = t0 + ms / 1000;
  const osc = a.createOscillator();
  const gain = a.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t1);
  gain.gain.setValueAtTime(vol, t0);
  gain.gain.exponentialRampToValueAtTime(0.001, t1);
  if (pan && typeof a.createStereoPanner === 'function') {
    const panner = a.createStereoPanner();
    panner.pan.value = pan;
    osc.connect(gain).connect(panner).connect(out(a));
  } else {
    osc.connect(gain).connect(out(a));
  }
  osc.start(t0);
  osc.stop(t1 + 0.02);
}

function noise(ms: number, vol = 0.2, filterHz = 1200, delay = 0): void {
  const a = audio();
  if (!a) return;
  const t0 = a.currentTime + delay / 1000;
  const size = Math.max(1, Math.floor((a.sampleRate * ms) / 1000));
  const buffer = a.createBuffer(1, size, a.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < size; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / size);
  const src = a.createBufferSource();
  src.buffer = buffer;
  const filter = a.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = filterHz;
  const gain = a.createGain();
  gain.gain.setValueAtTime(vol, t0);
  gain.gain.exponentialRampToValueAtTime(0.001, t0 + ms / 1000);
  src.connect(filter).connect(gain).connect(out(a));
  src.start(t0);
  src.stop(t0 + ms / 1000 + 0.02);
}

export function popeSaysCo(): void {
  popeSays('Co?!');
}

export function popeSays(text: string, pitch = 0.75, rate = 0.85, volume = 1): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = 'pl-PL';
  utter.pitch = pitch;
  utter.rate = rate;
  utter.volume = volume;
  const plVoice = window.speechSynthesis.getVoices().find((v) => v.lang?.toLowerCase().startsWith('pl'));
  if (plVoice) utter.voice = plVoice;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utter);
}

let chompToggle = false;

export const pacSfx = {
  start(): void {
    [392, 523, 659, 784].forEach((f, i) => tone(f, 110, { delay: i * 110, vol: 0.1 }));
  },
  chomp(): void {
    chompToggle = !chompToggle;
    tone(chompToggle ? 330 : 247, 70, { type: 'triangle', vol: 0.14, slide: chompToggle ? -90 : 90 });
  },
  power(): void {
    tone(220, 380, { type: 'sawtooth', vol: 0.12, slide: 660 });
  },
  eatGhost(): void {
    tone(500, 220, { type: 'square', vol: 0.12, slide: 700 });
  },
  death(): void {
    tone(700, 700, { type: 'sawtooth', vol: 0.14, slide: -620 });
    noise(250, 0.12, 400, 500);
    popeSaysCo();
  },
  win(): void {
    [523, 659, 784, 1047].forEach((f, i) => tone(f, 160, { delay: i * 140, vol: 0.11 }));
  },
};

export const memorySfx = {
  flip(): void {
    noise(60, 0.14, 2500);
    tone(660, 60, { type: 'triangle', vol: 0.08 });
  },
  match(): void {
    tone(660, 110, { type: 'triangle', vol: 0.12 });
    tone(880, 160, { type: 'triangle', vol: 0.12, delay: 100 });
  },
  mismatch(): void {
    tone(220, 220, { type: 'sawtooth', vol: 0.08, slide: -80 });
  },
  win(): void {
    [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, 150, { type: 'triangle', delay: i * 120, vol: 0.12 }));
  },
};

export const crossySfx = {
  hop(): void {
    tone(320, 90, { type: 'square', vol: 0.07, slide: 260 });
  },
  cake(): void {
    tone(880, 90, { type: 'triangle', vol: 0.12 });
    tone(1320, 140, { type: 'triangle', vol: 0.12, delay: 80 });
  },
  babcia(): void {
    tone(260, 160, { type: 'square', vol: 0.12, slide: -160 });
    noise(120, 0.18, 700);
  },
  crash(): void {
    noise(380, 0.3, 500);
    tone(180, 420, { type: 'sawtooth', vol: 0.14, slide: -120 });
  },
};

export const horrorSfx = {
  heartbeat(): void {
    tone(62, 130, { type: 'sine', vol: 0.35, slide: -20 });
    tone(55, 150, { type: 'sine', vol: 0.3, slide: -18, delay: 170 });
  },
  pickup(): void {
    tone(880, 90, { type: 'triangle', vol: 0.12 });
    tone(1320, 130, { type: 'triangle', vol: 0.12, delay: 80 });
  },
  spotted(): void {
    tone(1900, 650, { type: 'sawtooth', vol: 0.11, slide: -1400 });
    tone(1960, 650, { type: 'square', vol: 0.07, slide: -1450 });
    tone(110, 900, { type: 'sawtooth', vol: 0.2, slide: -50 });
    tone(116.5, 900, { type: 'sawtooth', vol: 0.18, slide: -52 });
    noise(450, 0.28, 2600);
    noise(300, 0.22, 500, 120);
    tone(70, 500, { type: 'sine', vol: 0.4, slide: -35, delay: 60 });
  },
  heard(): void {
    tone(120, 260, { type: 'sine', vol: 0.12, slide: 60 });
  },
  hide(): void {
    noise(90, 0.12, 600);
    tone(200, 120, { type: 'triangle', vol: 0.08, slide: -80 });
  },
  throw(): void {
    tone(700, 160, { type: 'triangle', vol: 0.1, slide: -350 });
    noise(80, 0.1, 1800, 160);
  },
  exit(): void {
    [523, 659, 784, 1047].forEach((f, i) => tone(f, 150, { type: 'triangle', delay: i * 120, vol: 0.12 }));
  },
  caught(): void {
    noise(420, 0.3, 500);
    tone(300, 600, { type: 'sawtooth', vol: 0.14, slide: -240 });
  },
};

export const invadersSfx = {
  shoot(): void {
    tone(900, 120, { type: 'square', vol: 0.07, slide: -600 });
  },
  hit(): void {
    noise(140, 0.2, 900);
    tone(400, 140, { type: 'square', vol: 0.08, slide: -250 });
  },
  hurt(): void {
    tone(220, 360, { type: 'sawtooth', vol: 0.14, slide: -160 });
    noise(220, 0.2, 400);
  },
  wave(): void {
    [392, 523, 659].forEach((f, i) => tone(f, 120, { delay: i * 100, vol: 0.1 }));
  },
  win(): void {
    [523, 659, 784, 1047].forEach((f, i) => tone(f, 160, { delay: i * 140, vol: 0.11 }));
  },
  lose(): void {
    [392, 330, 262, 196].forEach((f, i) => tone(f, 220, { type: 'sawtooth', delay: i * 200, vol: 0.1 }));
  },
};

export const snakeSfx = {
  turn(): void {
    tone(520, 30, { type: 'triangle', vol: 0.04 });
  },
  eat(): void {
    tone(660, 80, { type: 'triangle', vol: 0.12 });
    tone(990, 120, { type: 'triangle', vol: 0.12, delay: 70 });
  },
  shrine(): void {
    tone(330, 90, { type: 'sine', vol: 0.1 });
    tone(440, 140, { type: 'sine', vol: 0.1, delay: 80 });
  },
  die(): void {
    tone(400, 500, { type: 'sawtooth', vol: 0.14, slide: -330 });
    noise(260, 0.18, 500, 120);
    popeSaysCo();
  },
  win(): void {
    [523, 659, 784, 1047].forEach((f, i) => tone(f, 160, { type: 'triangle', delay: i * 140, vol: 0.12 }));
  },
};

export const kremowkoidSfx = {
  paddle(): void {
    tone(300, 70, { type: 'square', vol: 0.08, slide: 120 });
  },
  wall(): void {
    tone(220, 40, { type: 'triangle', vol: 0.07 });
  },
  brick(): void {
    tone(740, 60, { type: 'triangle', vol: 0.1, slide: 200 });
  },
  hard(): void {
    tone(180, 70, { type: 'square', vol: 0.09, slide: -40 });
  },
  shatter(): void {
    noise(120, 0.18, 3200);
    tone(880, 90, { type: 'triangle', vol: 0.1, slide: 300 });
  },
  cake(): void {
    tone(880, 90, { type: 'triangle', vol: 0.12 });
    tone(1320, 140, { type: 'triangle', vol: 0.12, delay: 80 });
  },
  power(): void {
    tone(330, 300, { type: 'sawtooth', vol: 0.09, slide: 660 });
  },
  bad(): void {
    tone(260, 380, { type: 'sawtooth', vol: 0.12, slide: -190 });
  },
  launch(): void {
    tone(400, 120, { type: 'triangle', vol: 0.08, slide: 500 });
  },
  lose(): void {
    tone(500, 450, { type: 'sawtooth', vol: 0.12, slide: -380 });
    noise(200, 0.14, 600, 150);
  },
  level(): void {
    [523, 659, 784].forEach((f, i) => tone(f, 130, { type: 'triangle', delay: i * 110, vol: 0.11 }));
  },
  win(): void {
    [523, 659, 784, 1047].forEach((f, i) => tone(f, 160, { type: 'triangle', delay: i * 140, vol: 0.12 }));
  },
  over(): void {
    [392, 330, 262, 196].forEach((f, i) => tone(f, 220, { type: 'sawtooth', delay: i * 200, vol: 0.1 }));
    popeSaysCo();
  },
};

export const pilgrimSfx = {
  lane(): void {
    noise(60, 0.08, 1800);
  },
  jump(): void {
    tone(300, 180, { type: 'square', vol: 0.07, slide: 420 });
  },
  land(): void {
    tone(140, 70, { type: 'triangle', vol: 0.09, slide: -50 });
  },
  slide(): void {
    noise(260, 0.14, 900);
  },
  cake(): void {
    tone(880, 80, { type: 'triangle', vol: 0.12 });
    tone(1320, 130, { type: 'triangle', vol: 0.12, delay: 70 });
  },
  hit(): void {
    noise(260, 0.28, 500);
    tone(180, 350, { type: 'sawtooth', vol: 0.14, slide: -110 });
  },
  power(): void {
    [440, 587, 784, 1175].forEach((f, i) => tone(f, 110, { type: 'triangle', delay: i * 70, vol: 0.11 }));
  },
  shield(): void {
    noise(200, 0.2, 3000);
    tone(1200, 260, { type: 'sine', vol: 0.1, slide: -700 });
  },
  danger(): void {
    tone(70, 120, { type: 'sine', vol: 0.3, slide: -20 });
    tone(62, 140, { type: 'sine', vol: 0.25, slide: -18, delay: 160 });
  },
  over(): void {
    [392, 330, 262, 196].forEach((f, i) => tone(f, 220, { type: 'sawtooth', delay: i * 200, vol: 0.1 }));
    popeSays('Mam cię!');
  },
  win(): void {
    [523, 659, 784, 1047].forEach((f, i) => tone(f, 160, { type: 'triangle', delay: i * 140, vol: 0.12 }));
  },
};

function thump(delay: number, pan: number, vol: number): void {
  const a = audio();
  if (!a) return;
  const t0 = a.currentTime + delay / 1000;
  const osc = a.createOscillator();
  const gain = a.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(95, t0);
  osc.frequency.exponentialRampToValueAtTime(42, t0 + 0.2);
  gain.gain.setValueAtTime(vol, t0);
  gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.22);
  if (typeof a.createStereoPanner === 'function') {
    const panner = a.createStereoPanner();
    panner.pan.value = pan;
    osc.connect(gain).connect(panner).connect(out(a));
  } else {
    osc.connect(gain).connect(out(a));
  }
  osc.start(t0);
  osc.stop(t0 + 0.25);
}

/** Chunky square-wave blips for the 8-bit minigames. */
export const atariSfx = {
  step(): void {
    tone(110, 35, { type: 'square', vol: 0.03 });
  },
  alert(): void {
    tone(440, 110, { type: 'square', vol: 0.06 });
    tone(330, 160, { type: 'square', vol: 0.06, delay: 120 });
  },
  glitch(): void {
    noise(260, 0.2, 2400);
    tone(90, 260, { type: 'square', vol: 0.08, slide: -40 });
  },
  collect(n: number): void {
    tone(330 + n * 110, 90, { type: 'square', vol: 0.05 });
  },
  chord(): void {
    [220, 277, 330, 440].forEach((f, i) => tone(f, 1100, { type: 'square', vol: 0.035, delay: i * 30 }));
  },
  scream(): void {
    tone(1400, 700, { type: 'square', vol: 0.1, slide: -1200 });
    noise(700, 0.35, 1600);
  },
};

export const fnapSfx = {
  step(side: number, vol = 0.3): void {
    thump(0, side * 0.8, vol);
    thump(320, side * 0.8, vol * 0.85);
  },
  knock(): void {
    thump(0, 0, 0.5);
    thump(240, 0, 0.5);
    thump(480, 0, 0.55);
  },
  door(): void {
    noise(240, 0.32, 300);
    tone(70, 280, { type: 'sawtooth', vol: 0.2, slide: -30 });
  },
  doorOpen(): void {
    noise(150, 0.14, 500);
  },
  light(on: boolean): void {
    tone(on ? 180 : 120, 90, { type: 'square', vol: 0.05 });
    noise(60, 0.06, 2500);
  },
  cam(): void {
    noise(100, 0.12, 1500);
    tone(500, 70, { type: 'triangle', vol: 0.05 });
  },
  switch(): void {
    noise(80, 0.1, 2200);
  },
  stinger(): void {
    tone(1700, 450, { type: 'sawtooth', vol: 0.12, slide: -1300 });
    tone(105, 700, { type: 'sawtooth', vol: 0.2, slide: -40 });
    noise(300, 0.22, 2400);
  },
  sold(): void {
    tone(1200, 80, { type: 'triangle', vol: 0.07 });
    tone(1600, 130, { type: 'triangle', vol: 0.07, delay: 70 });
  },
  bells(): void {
    [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 900, { type: 'sine', vol: 0.12, delay: i * 380 }));
  },
  barka(): void {
    [392, 392, 440, 494, 523, 494, 440, 392, 330, 392, 440, 392].forEach((f, i) =>
      tone(f, 420, { type: 'triangle', vol: 0.1, delay: i * 470 }),
    );
  },
  powerOut(): void {
    tone(300, 700, { type: 'sawtooth', vol: 0.12, slide: -250 });
    noise(350, 0.16, 200);
  },
  jumpscare(): void {
    tone(1800, 800, { type: 'sawtooth', vol: 0.25, slide: -1500 });
    tone(1900, 800, { type: 'square', vol: 0.14, slide: -1550 });
    tone(90, 1000, { type: 'sawtooth', vol: 0.35, slide: -40 });
    tone(96, 1000, { type: 'sawtooth', vol: 0.3, slide: -42 });
    noise(800, 0.5, 1500);
    noise(500, 0.4, 300, 60);
    popeSays('Co?!');
  },
  /** Ministrant's altar bells; side -1 = left, 1 = right. */
  altarBells(side: number, vol = 0.1): void {
    [2093, 2637, 2349, 2794].forEach((f, i) => {
      tone(f, 260, { type: 'triangle', vol, delay: i * 85, pan: side * 0.9 });
      tone(f * 1.5, 180, { type: 'sine', vol: vol * 0.4, delay: i * 85, pan: side * 0.9 });
    });
  },
  /** Ksiądz's key ring rattling in the lock. */
  keys(side: number): void {
    for (let i = 0; i < 7; i++) {
      tone(3200 + Math.random() * 1800, 45, { type: 'square', vol: 0.035, delay: i * 55 + Math.random() * 30, pan: side * 0.85 });
    }
    noise(220, 0.05, 5200, 30);
  },
  bang(side: number): void {
    thump(0, side * 0.8, 0.7);
    thump(160, side * 0.8, 0.7);
    thump(330, side * 0.8, 0.75);
    noise(420, 0.3, 260);
  },
  heartbeat(vol = 0.25): void {
    tone(60, 120, { type: 'sine', vol, slide: -18 });
    tone(54, 140, { type: 'sine', vol: vol * 0.85, slide: -16, delay: 160 });
  },
  drone(): void {
    tone(46, 2600, { type: 'sawtooth', vol: 0.09, slide: -8 });
    tone(49, 2600, { type: 'sawtooth', vol: 0.07, slide: -9 });
    tone(740, 2400, { type: 'sine', vol: 0.025, slide: -60 });
  },
  whisper(text: string): void {
    noise(900, 0.05, 3200);
    popeSays(text, 0.1, 0.6, 0.55);
  },
  /** Rosary beads clicking. */
  rosary(vol = 0.05): void {
    for (let i = 0; i < 5; i++) {
      tone(2600 + Math.random() * 900, 25, { type: 'square', vol, delay: i * 70 + Math.random() * 25 });
    }
  },
  jumpscareTeresa(): void {
    for (let i = 0; i < 24; i++) tone(2400 + Math.random() * 1500, 30, { type: 'square', vol: 0.09, delay: i * 30 });
    tone(320, 1400, { type: 'sine', vol: 0.2, slide: -260 });
    tone(64, 1400, { type: 'sawtooth', vol: 0.3, slide: -24 });
    noise(1300, 0.4, 900);
    popeSays('Podziel się!', 1.4, 0.7);
  },
  /** Oil glugging into the sanctuary lamp. */
  pour(): void {
    for (let i = 0; i < 4; i++) tone(260 + i * 40 + Math.random() * 30, 90, { type: 'sine', vol: 0.08, delay: i * 95, slide: 120 });
    noise(380, 0.06, 700);
  },
  lampOut(): void {
    tone(520, 1400, { type: 'sine', vol: 0.1, slide: -440 });
    tone(55, 1800, { type: 'sawtooth', vol: 0.12, slide: -15 });
    noise(600, 0.1, 400);
  },
  organChord(freqs: number[], vol: number, wobble = 0): void {
    for (const f of freqs) organNote(f, 2300, vol, wobble);
  },
  /** The organ dying out: the air runs out of the pipes. */
  organStop(): void {
    for (const f of [146.8, 174.6, 220]) organNote(f, 1600, 0.03, 0.35);
    noise(1200, 0.06, 500);
  },
  organBang(side: number): void {
    for (const f of [65.4, 69.3, 98, 103.8, 130.8, 138.6]) organNote(f, 900, 0.05, 0.05);
    thump(0, side * 0.8, 0.7);
    thump(140, side * 0.8, 0.6);
  },
  jumpscareOrganista(): void {
    for (const f of [65.4, 69.3, 98, 103.8, 130.8, 138.6, 196, 207.7, 261.6, 277.2]) organNote(f, 1700, 0.07, 0.08);
    noise(1400, 0.35, 900);
    popeSays('Śpiewaj ze mną!', 0.2, 0.7);
  },
  /** Muttered prayer: a few low, vowel-like syllables. */
  murmur(pan = 0, vol = 0.03): void {
    for (let i = 0; i < 6; i++) {
      tone(150 + Math.random() * 70, 110 + Math.random() * 60, { type: 'triangle', vol, delay: i * 140 + Math.random() * 40, pan, slide: -20 });
    }
  },
  shush(): void {
    noise(520, 0.16, 5200);
  },
  jumpscareBabcia(): void {
    noise(900, 0.45, 5200);
    for (let i = 0; i < 16; i++) tone(2600 + Math.random() * 1400, 30, { type: 'square', vol: 0.08, delay: 300 + i * 35 });
    tone(880, 1200, { type: 'sawtooth', vol: 0.2, slide: -760, delay: 600 });
    tone(60, 1500, { type: 'sawtooth', vol: 0.3, slide: -25 });
    noise(900, 0.4, 900, 650);
    popeSays('Cicho!', 1.5, 0.8);
  },
  bellToll(): void {
    bell(196, 0.17);
  },
  /** Bell-ringer slamming a closed door: a dull clang. */
  bellClang(side: number): void {
    thump(0, side * 0.8, 0.7);
    bell(392, 0.06, 0, 1.1);
  },
  jumpscareDzwonnik(): void {
    bell(196, 0.22);
    bell(185, 0.22, 330);
    bell(175, 0.24, 660);
    noise(1300, 0.4, 700, 300);
    tone(60, 1500, { type: 'sawtooth', vol: 0.28, slide: -22 });
    popeSays('Ostatni dzwon!', 0.2, 0.8);
  },
  /** Thin, distant children's choir: a soft "aaah". */
  choir(vol = 0.03): void {
    for (const f of [880, 1108.7, 1318.5]) {
      tone(f, 900, { type: 'sine', vol, slide: 6 });
      tone(f * 1.005, 900, { type: 'sine', vol: vol * 0.7, slide: -4 });
    }
  },
  /** Plaster cracking. */
  crack(): void {
    noise(140, 0.3, 3200);
    tone(240, 80, { type: 'square', vol: 0.06, slide: -120 });
  },
  shatter(): void {
    noise(420, 0.35, 2600);
    for (let i = 0; i < 6; i++) tone(1800 + Math.random() * 1600, 60, { type: 'triangle', vol: 0.05, delay: 40 + i * 50 });
  },
  jumpscareAniolek(): void {
    for (const f of [880, 1108.7, 1318.5, 1760]) tone(f, 1500, { type: 'sine', vol: 0.09, slide: -300 });
    noise(300, 0.4, 3000);
    noise(300, 0.4, 2400, 400);
    noise(500, 0.45, 1800, 800);
    tone(70, 1500, { type: 'sawtooth', vol: 0.3, slide: -30 });
    popeSays('Gloria!', 2, 0.9);
  },
  noiseBurst(): void {
    noise(140, 0.35, 1800);
    tone(1400, 120, { type: 'sawtooth', vol: 0.08, slide: -900 });
  },
  retreat(): void {
    tone(880, 600, { type: 'sine', vol: 0.06, slide: -500 });
    noise(500, 0.08, 900);
  },
  /** Slow music-box tune (a creepy lullaby) for ambient dread. */
  musicBox(): void {
    [988, 784, 659, 784, 988, 880, 740, 587, 659, 740, 784, 659].forEach((f, i) =>
      tone(f, 300, { type: 'sine', vol: 0.035, delay: i * 420 + (i % 3) * 40 }),
    );
  },
  jumpscareMinistrant(): void {
    for (let i = 0; i < 14; i++) {
      tone(2100 + (i % 4) * 300, 120, { type: 'triangle', vol: 0.12, delay: i * 55, pan: i % 2 ? 0.8 : -0.8 });
    }
    tone(1500, 900, { type: 'sawtooth', vol: 0.22, slide: -1250 });
    noise(900, 0.45, 2600);
    popeSays('Dzyń dzyń!', 1.9, 1.3);
  },
  jumpscareKsiadz(): void {
    tone(70, 1300, { type: 'sawtooth', vol: 0.32, slide: -35 });
    tone(140, 1300, { type: 'square', vol: 0.12, slide: -90 });
    noise(1200, 0.4, 600);
    noise(700, 0.35, 4000, 200);
    popeSays('Wyspowiadaj się!', 0.1, 0.9);
  },
  jumpscareKardynal(): void {
    tone(2400, 900, { type: 'square', vol: 0.16, slide: -2200 });
    tone(55, 1400, { type: 'sawtooth', vol: 0.35, slide: -20 });
    tone(58, 1400, { type: 'sawtooth', vol: 0.3, slide: -22 });
    noise(1200, 0.5, 1800);
    popeSays('Nie patrz na mnie!', 0.3, 1.1);
  },
};
