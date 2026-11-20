let ctx: AudioContext | undefined;

function audio(): AudioContext | undefined {
  if (typeof window === 'undefined' || !window.AudioContext) return undefined;
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

interface ToneOpts {
  type?: OscillatorType;
  vol?: number;
  slide?: number;
  delay?: number;
}

function tone(freq: number, ms: number, { type = 'square', vol = 0.12, slide = 0, delay = 0 }: ToneOpts = {}): void {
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
  osc.connect(gain).connect(a.destination);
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
  src.connect(filter).connect(gain).connect(a.destination);
  src.start(t0);
  src.stop(t0 + ms / 1000 + 0.02);
}

export function popeSaysCo(): void {
  popeSays('Co?!');
}

export function popeSays(text: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = 'pl-PL';
  utter.pitch = 0.75;
  utter.rate = 0.85;
  utter.volume = 1;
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
    osc.connect(gain).connect(panner).connect(a.destination);
  } else {
    osc.connect(gain).connect(a.destination);
  }
  osc.start(t0);
  osc.stop(t0 + 0.25);
}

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
};
