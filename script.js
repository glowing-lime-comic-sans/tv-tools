const statusEl = document.getElementById("status");
const stringButtons = document.querySelectorAll(".string");
const stopButton = document.getElementById("stop");
const volumeSlider = document.getElementById("volume");
const repeatTempoSlider = document.getElementById("repeatTempo");
const modeButtons = document.querySelectorAll(".seg[data-mode]");
const themeToggle = document.getElementById("themeToggle");
const pageTuner = document.getElementById("pageTuner");
const pageMetronome = document.getElementById("pageMetronome");
const tunerPage = document.getElementById("tunerPage");
const metronomePage = document.getElementById("metronomePage");
const metronomeStart = document.getElementById("metronomeStart");
const metronomeTempo = document.getElementById("metronomeTempo");
const metronomeTempoInput = document.getElementById("metronomeTempoInput");
const tapTempo = document.getElementById("tapTempo");
const metronomeVolume = document.getElementById("metronomeVolume");
const metronomeSound = document.getElementById("metronomeSound");
const metronomePitch = document.getElementById("metronomePitch");
const metronomePitchValue = document.getElementById("metronomePitchValue");
const seqVolume = document.getElementById("seqVolume");
const seqEnabled = document.getElementById("seqEnabled");
const seqRecord = document.getElementById("seqRecord");
const seqClear = document.getElementById("seqClear");
const seqGrid = document.getElementById("seqGrid");
const seqToggle = document.getElementById("seqToggle");
const seqBody = document.getElementById("seqBody");
const micToggle = document.getElementById("micToggle");
const noteReadout = document.getElementById("noteReadout");
const centsReadout = document.getElementById("centsReadout");
const gaugeNeedle = document.getElementById("gaugeNeedle");

const GUITAR_STRINGS = [
  { note: "E2", freq: 82.41 },
  { note: "A2", freq: 110.0 },
  { note: "D3", freq: 146.83 },
  { note: "G3", freq: 196.0 },
  { note: "B3", freq: 246.94 },
  { note: "E4", freq: 329.63 },
];

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const SEQ_STEPS = 16;
const METRONOME_SUBDIV = 4;
const SEQ_INSTRUMENTS = [
  { id: "kick", label: "Kick", key: "K", color: "low" },
  { id: "snare", label: "Snare", key: "S", color: "high" },
  { id: "tom", label: "Tom", key: "T", color: "low" },
  { id: "ride", label: "Ride", key: "R", color: "high" },
  { id: "crash", label: "Crash", key: "C", color: "high" },
  { id: "hat", label: "Hat", key: "H", color: "high" },
  { id: "clap", label: "Clap", key: "L", color: "clap" },
  { id: "woo", label: "Woo", key: "W", color: "woo" },
  { id: "wooHigh", label: "Woo+", key: "Y", color: "woo" },
];

let audioContext = null;
let tunerGain = null;
let metronomeGain = null;
let seqGain = null;
let currentVoice = null;
let repeatTimer = null;
let activeButton = null;
let playMode = "once";

let metronomeTimer = null;
let metronomeRunning = false;
let metronomeStep = 0;
let currentPage = "tuner";
let tapTimes = [];
let seqPattern = SEQ_INSTRUMENTS.map(() => Array(SEQ_STEPS).fill(false));
let seqButtons = SEQ_INSTRUMENTS.map(() => []);
let seqCurrentStep = -1;

let micStream = null;
let micSource = null;
let micAnalyser = null;
let micData = null;
let micRunning = false;
let micRaf = null;
let smoothedCents = 0;
let smoothedFreq = 0;

const MAX_NEEDLE_ANGLE = 45;

const ensureAudioContext = async () => {
  if (!audioContext) {
    audioContext = new (window.AudioContext || window.webkitAudioContext)();
    tunerGain = audioContext.createGain();
    metronomeGain = audioContext.createGain();
    seqGain = audioContext.createGain();
    tunerGain.gain.value = Number(volumeSlider.value);
    metronomeGain.gain.value = Number(metronomeVolume.value);
    seqGain.gain.value = Number(seqVolume.value);
    tunerGain.connect(audioContext.destination);
    metronomeGain.connect(audioContext.destination);
    seqGain.connect(audioContext.destination);
  }
  if (audioContext.state === "suspended") {
    await audioContext.resume();
  }
};

const setStatus = (text) => {
  statusEl.textContent = text;
};

const setPage = (page) => {
  currentPage = page;
  const isTuner = page === "tuner";
  tunerPage.classList.toggle("hidden", !isTuner);
  metronomePage.classList.toggle("hidden", isTuner);
  pageTuner.classList.toggle("active", isTuner);
  pageMetronome.classList.toggle("active", !isTuner);
  if (isTuner && metronomeRunning) {
    stopMetronome();
  }
};

const setStopEnabled = (enabled) => {
  stopButton.disabled = !enabled;
};

const stopVoice = () => {
  if (!currentVoice) return;
  const now = audioContext.currentTime;
  currentVoice.outputGain.gain.cancelScheduledValues(now);
  currentVoice.outputGain.gain.setValueAtTime(currentVoice.outputGain.gain.value, now);
  currentVoice.outputGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);
  currentVoice.oscillators.forEach((osc) => osc.stop(now + 0.3));
  if (currentVoice.noise) {
    currentVoice.noise.stop(now + 0.1);
  }
  currentVoice = null;
};

const stopTone = () => {
  if (repeatTimer) {
    clearInterval(repeatTimer);
    repeatTimer = null;
  }
  stopVoice();
  if (activeButton) {
    activeButton.classList.remove("active");
    activeButton = null;
  }
  setStopEnabled(false);
  setStatus("Audio ready. Tap a note.");
};

const createNoiseBurst = () => {
  const duration = 0.04;
  const sampleRate = audioContext.sampleRate;
  const buffer = audioContext.createBuffer(1, sampleRate * duration, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) {
    data[i] = (Math.random() * 2 - 1) * 0.6;
  }
  const noise = audioContext.createBufferSource();
  noise.buffer = buffer;

  const bandpass = audioContext.createBiquadFilter();
  bandpass.type = "bandpass";
  bandpass.frequency.value = 2500;
  bandpass.Q.value = 0.9;

  const noiseGain = audioContext.createGain();
  noiseGain.gain.value = 0.35;

  noise.connect(bandpass).connect(noiseGain);

  return { noise, noiseGain };
};

const createVoice = (freq, sustain = false) => {
  const now = audioContext.currentTime;
  const outputGain = audioContext.createGain();
  outputGain.gain.setValueAtTime(0.0001, now);
  outputGain.gain.exponentialRampToValueAtTime(0.42, now + 0.02);
  outputGain.gain.exponentialRampToValueAtTime(sustain ? 0.24 : 0.0001, now + (sustain ? 0.35 : 2.2));

  const lowpass = audioContext.createBiquadFilter();
  lowpass.type = "lowpass";
  lowpass.frequency.value = 3200;

  const highpass = audioContext.createBiquadFilter();
  highpass.type = "highpass";
  highpass.frequency.value = 80;

  const body = audioContext.createBiquadFilter();
  body.type = "peaking";
  body.frequency.value = 220;
  body.Q.value = 1.2;
  body.gain.value = 2.5;

  const harmonics = [
    { ratio: 1, gain: 0.6, type: "triangle", detune: 0 },
    { ratio: 2, gain: 0.22, type: "sawtooth", detune: -6 },
    { ratio: 3, gain: 0.14, type: "triangle", detune: 4 },
    { ratio: 4, gain: 0.08, type: "sawtooth", detune: 3 },
  ];

  const oscillators = harmonics.map((harmonic) => {
    const osc = audioContext.createOscillator();
    const gain = audioContext.createGain();
    osc.type = harmonic.type;
    osc.frequency.value = freq * harmonic.ratio;
    osc.detune.value = harmonic.detune;
    gain.gain.value = harmonic.gain;
    osc.connect(gain).connect(body);
    return { osc, gain };
  });

  const { noise, noiseGain } = createNoiseBurst();
  noiseGain.connect(body);

  body.connect(lowpass).connect(highpass).connect(outputGain).connect(tunerGain);

  oscillators.forEach(({ osc }) => osc.start(now));
  noise.start(now);

  return {
    oscillators: oscillators.map((o) => o.osc),
    outputGain,
    noise,
  };
};

const triggerPluck = (freq, sustain) => {
  stopVoice();
  currentVoice = createVoice(freq, sustain);
};

const createNoiseBuffer = (duration) => {
  const sampleRate = audioContext.sampleRate;
  const buffer = audioContext.createBuffer(1, sampleRate * duration, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) {
    data[i] = (Math.random() * 2 - 1) * 0.5;
  }
  return buffer;
};

const playKick = (when, outputGain) => {
  const osc = audioContext.createOscillator();
  const gain = audioContext.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(140, when);
  osc.frequency.exponentialRampToValueAtTime(55, when + 0.1);
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(1.0, when + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.2);
  osc.connect(gain).connect(outputGain);
  osc.start(when);
  osc.stop(when + 0.22);
};

const playTom = (when, outputGain) => {
  const osc = audioContext.createOscillator();
  const gain = audioContext.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(200, when);
  osc.frequency.exponentialRampToValueAtTime(120, when + 0.12);
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(0.7, when + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.18);
  osc.connect(gain).connect(outputGain);
  osc.start(when);
  osc.stop(when + 0.2);
};

const playHat = (when, outputGain) => {
  const noise = audioContext.createBufferSource();
  noise.buffer = createNoiseBuffer(0.05);
  const highpass = audioContext.createBiquadFilter();
  highpass.type = "highpass";
  highpass.frequency.value = 5000;
  const gain = audioContext.createGain();
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(0.5, when + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.06);
  noise.connect(highpass).connect(gain).connect(outputGain);
  noise.start(when);
  noise.stop(when + 0.07);
};

const playRide = (when, outputGain) => {
  const noise = audioContext.createBufferSource();
  noise.buffer = createNoiseBuffer(0.12);
  const bandpass = audioContext.createBiquadFilter();
  bandpass.type = "bandpass";
  bandpass.frequency.value = 2600;
  bandpass.Q.value = 0.7;
  const gain = audioContext.createGain();
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(0.4, when + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.18);
  noise.connect(bandpass).connect(gain).connect(outputGain);
  noise.start(when);
  noise.stop(when + 0.2);
};

const playCrash = (when, outputGain) => {
  const noise = audioContext.createBufferSource();
  noise.buffer = createNoiseBuffer(0.3);
  const highpass = audioContext.createBiquadFilter();
  highpass.type = "highpass";
  highpass.frequency.value = 2200;
  const gain = audioContext.createGain();
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(0.8, when + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.35);
  noise.connect(highpass).connect(gain).connect(outputGain);
  noise.start(when);
  noise.stop(when + 0.4);
};

const playClap = (when, outputGain) => {
  const noise = audioContext.createBufferSource();
  noise.buffer = createNoiseBuffer(0.1);
  const bandpass = audioContext.createBiquadFilter();
  bandpass.type = "bandpass";
  bandpass.frequency.value = 1200;
  bandpass.Q.value = 0.9;
  const gain = audioContext.createGain();
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(0.7, when + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.2, when + 0.03);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.14);
  noise.connect(bandpass).connect(gain).connect(outputGain);
  noise.start(when);
  noise.stop(when + 0.16);
};

const playSnare = (when, outputGain) => {
  const noise = audioContext.createBufferSource();
  noise.buffer = createNoiseBuffer(0.08);
  const bandpass = audioContext.createBiquadFilter();
  bandpass.type = "bandpass";
  bandpass.frequency.value = 1800;
  bandpass.Q.value = 0.8;
  const gain = audioContext.createGain();
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(0.8, when + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.12);
  noise.connect(bandpass).connect(gain).connect(outputGain);
  noise.start(when);
  noise.stop(when + 0.14);
};

const playWoo = (when, outputGain) => {
  const osc = audioContext.createOscillator();
  const gain = audioContext.createGain();
  const formant1 = audioContext.createBiquadFilter();
  const formant2 = audioContext.createBiquadFilter();
  osc.type = "sawtooth";
  osc.frequency.setValueAtTime(220, when);
  osc.frequency.exponentialRampToValueAtTime(260, when + 0.18);
  formant1.type = "bandpass";
  formant1.frequency.value = 400;
  formant1.Q.value = 3.2;
  formant2.type = "bandpass";
  formant2.frequency.value = 800;
  formant2.Q.value = 2.4;
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(0.5, when + 0.03);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.5);
  osc.connect(formant1);
  osc.connect(formant2);
  formant1.connect(gain);
  formant2.connect(gain);
  gain.connect(outputGain);
  osc.start(when);
  osc.stop(when + 0.55);
};

const playWooHigh = (when, outputGain) => {
  const osc = audioContext.createOscillator();
  const gain = audioContext.createGain();
  const formant1 = audioContext.createBiquadFilter();
  const formant2 = audioContext.createBiquadFilter();
  osc.type = "sawtooth";
  osc.frequency.setValueAtTime(320, when);
  osc.frequency.exponentialRampToValueAtTime(380, when + 0.16);
  formant1.type = "bandpass";
  formant1.frequency.value = 600;
  formant1.Q.value = 3;
  formant2.type = "bandpass";
  formant2.frequency.value = 1100;
  formant2.Q.value = 2.2;
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(0.45, when + 0.03);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.45);
  osc.connect(formant1);
  osc.connect(formant2);
  formant1.connect(gain);
  formant2.connect(gain);
  gain.connect(outputGain);
  osc.start(when);
  osc.stop(when + 0.5);
};

const playSequencerInstrument = (id, when) => {
  switch (id) {
    case "kick":
      playKick(when, seqGain);
      break;
    case "snare":
      playSnare(when, seqGain);
      break;
    case "tom":
      playTom(when, seqGain);
      break;
    case "ride":
      playRide(when, seqGain);
      break;
    case "crash":
      playCrash(when, seqGain);
      break;
    case "hat":
      playHat(when, seqGain);
      break;
    case "clap":
      playClap(when, seqGain);
      break;
    case "woo":
      playWoo(when, seqGain);
      break;
    case "wooHigh":
      playWooHigh(when, seqGain);
      break;
    default:
      break;
  }
};

const buildSequencer = () => {
  seqGrid.innerHTML = "";
  seqButtons = SEQ_INSTRUMENTS.map(() => []);
  SEQ_INSTRUMENTS.forEach((instrument, rowIndex) => {
  const row = document.createElement("div");
  row.className = "seq-row";

    const label = document.createElement("div");
    label.className = "seq-label";
    label.textContent = instrument.label;
    const keyHint = document.createElement("span");
    keyHint.className = "seq-key";
    keyHint.textContent = instrument.key;
    label.appendChild(keyHint);

    const steps = document.createElement("div");
    steps.className = "seq-steps";

    for (let stepIndex = 0; stepIndex < SEQ_STEPS; stepIndex += 1) {
      const stepButton = document.createElement("button");
      stepButton.type = "button";
      stepButton.className = "seq-step";
      stepButton.dataset.color = instrument.color;
      stepButton.dataset.row = rowIndex;
      stepButton.dataset.step = stepIndex;
      stepButton.addEventListener("click", () => toggleSeqStep(rowIndex, stepIndex));
      seqButtons[rowIndex].push(stepButton);
      steps.appendChild(stepButton);
    }

    row.appendChild(label);
    row.appendChild(steps);
    seqGrid.appendChild(row);
  });
};

const toggleSeqStep = (rowIndex, stepIndex) => {
  seqPattern[rowIndex][stepIndex] = !seqPattern[rowIndex][stepIndex];
  seqButtons[rowIndex][stepIndex].classList.toggle("active", seqPattern[rowIndex][stepIndex]);
};

const clearSequencer = () => {
  seqPattern = SEQ_INSTRUMENTS.map(() => Array(SEQ_STEPS).fill(false));
  seqButtons.forEach((row) => {
    row.forEach((button) => button.classList.remove("active"));
  });
};

const setSequencerHighlight = (stepIndex) => {
  if (seqCurrentStep === stepIndex) return;
  if (seqCurrentStep >= 0) {
    seqButtons.forEach((row) => row[seqCurrentStep].classList.remove("current"));
  }
  seqCurrentStep = stepIndex;
  if (seqCurrentStep >= 0) {
    seqButtons.forEach((row) => row[seqCurrentStep].classList.add("current"));
  }
};

const playSequencerStep = (stepIndex) => {
  if (!seqEnabled.checked) return;
  SEQ_INSTRUMENTS.forEach((instrument, rowIndex) => {
    if (seqPattern[rowIndex][stepIndex]) {
      playSequencerInstrument(instrument.id, audioContext.currentTime);
    }
  });
};
const getRepeatInterval = () => {
  const bpm = Number(repeatTempoSlider.value);
  return Math.max(250, Math.round(60000 / bpm));
};

const playTone = async (freq, noteLabel, button) => {
  await ensureAudioContext();

  if (activeButton === button) {
    stopTone();
    return;
  }

  stopTone();
  activeButton = button;
  activeButton.classList.add("active");
  setStopEnabled(true);

  if (playMode === "loop") {
    triggerPluck(freq, false);
    repeatTimer = setInterval(() => triggerPluck(freq, false), getRepeatInterval());
    setStatus(`Looping ${noteLabel}`);
    return;
  }

  triggerPluck(freq, playMode === "sustain");
  setStatus(`Playing ${noteLabel} (${freq.toFixed(2)} Hz)`);

  if (playMode === "once") {
    setTimeout(stopTone, 2500);
  }
};

const setPlayMode = (mode) => {
  playMode = mode;
  modeButtons.forEach((btn) => btn.classList.toggle("active", btn.dataset.mode === mode));
  if (activeButton) {
    const freq = Number(activeButton.dataset.freq);
    const note = activeButton.dataset.note;
    playTone(freq, note, activeButton);
  }
};

stringButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const freq = Number(button.dataset.freq);
    const note = button.dataset.note;
    playTone(freq, note, button);
  });
});

stopButton.addEventListener("click", stopTone);

modeButtons.forEach((button) => {
  button.addEventListener("click", () => setPlayMode(button.dataset.mode));
});

volumeSlider.addEventListener("input", () => {
  if (tunerGain) {
    tunerGain.gain.value = Number(volumeSlider.value);
  }
});

repeatTempoSlider.addEventListener("input", () => {
  if (playMode === "loop" && activeButton) {
    clearInterval(repeatTimer);
    repeatTimer = setInterval(() => {
      triggerPluck(Number(activeButton.dataset.freq), false);
    }, getRepeatInterval());
  }
});

const toggleTheme = () => {
  const html = document.documentElement;
  const next = html.dataset.theme === "dark" ? "light" : "dark";
  html.dataset.theme = next;
};

themeToggle.addEventListener("click", toggleTheme);

pageTuner.addEventListener("click", () => setPage("tuner"));
pageMetronome.addEventListener("click", () => setPage("metronome"));

const playMetronomeClick = (step) => {
  const now = audioContext.currentTime;
  const sound = metronomeSound.value;

  if (sound === "tick") {
    const duration = 0.03;
    const sampleRate = audioContext.sampleRate;
    const buffer = audioContext.createBuffer(1, sampleRate * duration, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) {
      data[i] = (Math.random() * 2 - 1) * 0.5;
    }
    const noise = audioContext.createBufferSource();
    noise.buffer = buffer;
    const highpass = audioContext.createBiquadFilter();
    highpass.type = "highpass";
    highpass.frequency.value = 1400;
    const gain = audioContext.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.6, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
    noise.connect(highpass).connect(gain).connect(metronomeGain);
    noise.start(now);
    noise.stop(now + 0.06);
    return;
  }

  if (sound === "drum") {
    const beat = Math.floor(step / 4) % 4;

    if (beat === 0 || beat === 2) {
      playKick(now, metronomeGain);
    } else {
      playHat(now, metronomeGain);
    }

    return;
  }

  const osc = audioContext.createOscillator();
  const gain = audioContext.createGain();
  const filter = audioContext.createBiquadFilter();
  const freq = Number(metronomePitch.value);
  osc.type = "sine";
  osc.frequency.setValueAtTime(freq * 1.02, now);
  osc.frequency.exponentialRampToValueAtTime(freq, now + 0.02);
  filter.type = "bandpass";
  filter.frequency.value = freq;
  filter.Q.value = 2.2;
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.8, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
  osc.connect(filter).connect(gain).connect(metronomeGain);
  osc.start(now);
  osc.stop(now + 0.12);
};

const getMetronomeInterval = () => {
  const bpm = Number(metronomeTempo.value);
  if (!bpm) return null;
  return Math.round(60000 / bpm / METRONOME_SUBDIV);
};

const startMetronome = async () => {
  await ensureAudioContext();
  if (metronomeRunning) return;
  const interval = getMetronomeInterval();
  if (!interval) return;
  metronomeRunning = true;
  metronomeStart.textContent = "Stop";
  metronomeStep = 0;
  const tick = () => {
    const step = metronomeStep % SEQ_STEPS;
    if (step % METRONOME_SUBDIV === 0) {
      playMetronomeClick(step);
    }
    if (seqEnabled.checked) {
      playSequencerStep(step);
    }
    if (seqEnabled.checked || seqRecord.checked) {
      setSequencerHighlight(step);
    } else {
      setSequencerHighlight(-1);
    }
    metronomeStep = (metronomeStep + 1) % SEQ_STEPS;
  };
  tick();
  metronomeTimer = setInterval(tick, interval);
};

const stopMetronome = () => {
  metronomeRunning = false;
  if (metronomeTimer) {
    clearInterval(metronomeTimer);
    metronomeTimer = null;
  }
  metronomeStep = 0;
  setSequencerHighlight(-1);
  metronomeStart.textContent = "Start";
};

metronomeStart.addEventListener("click", () => {
  if (metronomeRunning) {
    stopMetronome();
  } else {
    startMetronome();
  }
});

const syncMetronomeTempo = (value) => {
  metronomeTempo.value = value;
  metronomeTempoInput.value = value;
  if (metronomeRunning) {
    const interval = getMetronomeInterval();
    if (!interval) {
      stopMetronome();
      return;
    }
    clearInterval(metronomeTimer);
    metronomeStep = 0;
    setSequencerHighlight(-1);
    const tick = () => {
      const step = metronomeStep % SEQ_STEPS;
      if (step % METRONOME_SUBDIV === 0) {
        playMetronomeClick(step);
      }
      if (seqEnabled.checked) {
        playSequencerStep(step);
      }
      if (seqEnabled.checked || seqRecord.checked) {
        setSequencerHighlight(step);
      } else {
        setSequencerHighlight(-1);
      }
      metronomeStep = (metronomeStep + 1) % SEQ_STEPS;
    };
    tick();
    metronomeTimer = setInterval(tick, interval);
  }
};

metronomeTempo.addEventListener("input", (event) => {
  syncMetronomeTempo(event.target.value);
});

metronomeTempoInput.addEventListener("change", (event) => {
  const value = Math.min(220, Math.max(0, Number(event.target.value) || 0));
  syncMetronomeTempo(value);
});

const handleTapTempo = () => {
  const now = performance.now();
  const lastTap = tapTimes[tapTimes.length - 1];
  if (!lastTap || now - lastTap > 2000) {
    tapTimes = [now];
    return;
  }
  tapTimes.push(now);
  if (tapTimes.length > 6) {
    tapTimes.shift();
  }
  const intervals = [];
  for (let i = 1; i < tapTimes.length; i += 1) {
    intervals.push(tapTimes[i] - tapTimes[i - 1]);
  }
  const avg = intervals.reduce((a, b) => a + b, 0) / intervals.length;
  if (!avg) return;
  const bpm = Math.round(60000 / avg);
  const clamped = Math.min(220, Math.max(10, bpm));
  syncMetronomeTempo(clamped);
};

tapTempo.addEventListener("click", handleTapTempo);

const updateMetronomePitch = () => {
  const sound = metronomeSound.value;
  const usesPitch = sound === "tone";
  metronomePitch.disabled = !usesPitch;
  if (usesPitch) {
    metronomePitchValue.textContent = `${Math.round(Number(metronomePitch.value))} Hz`;
  } else {
    metronomePitchValue.textContent = sound === "drum" ? "Drumbeat" : "Tick";
  }
};

metronomePitch.addEventListener("input", () => {
  updateMetronomePitch();
});
metronomeSound.addEventListener("change", updateMetronomePitch);

metronomeVolume.addEventListener("input", () => {
  if (metronomeGain) {
    metronomeGain.gain.value = Number(metronomeVolume.value);
  }
});

seqVolume.addEventListener("input", () => {
  if (seqGain) {
    seqGain.gain.value = Number(seqVolume.value);
  }
});

seqToggle.addEventListener("click", () => {
  const isOpen = !seqBody.classList.contains("hidden");
  seqBody.classList.toggle("hidden", isOpen);
  seqToggle.classList.toggle("open", !isOpen);
  seqToggle.setAttribute("aria-expanded", String(!isOpen));
});

seqClear.addEventListener("click", clearSequencer);
seqEnabled.addEventListener("change", () => {
  if (!seqEnabled.checked) {
    setSequencerHighlight(-1);
  }
});
seqRecord.addEventListener("change", () => {
  if (seqRecord.checked) {
    seqEnabled.checked = true;
  }
});

const keyMap = {
  "1": "E2",
  "2": "A2",
  "3": "E4",
  "4": "D3",
  "5": "G3",
  "6": "B3",
  a: "A2",
  d: "D3",
  g: "G3",
  b: "B3",
  e: "E4",
  E: "E2",
};

window.addEventListener("keydown", (event) => {
  if (event.repeat) return;
  if (currentPage !== "tuner") return;
  const key = event.key;
  const note = keyMap[key];
  if (!note) return;
  const button = Array.from(stringButtons).find((btn) => btn.dataset.note === note);
  if (button) {
    event.preventDefault();
    playTone(Number(button.dataset.freq), note, button);
  }
});

const seqKeyMap = SEQ_INSTRUMENTS.reduce((acc, instrument, index) => {
  acc[instrument.key.toLowerCase()] = index;
  return acc;
}, {});

window.addEventListener("keydown", async (event) => {
  if (event.repeat) return;
  if (currentPage !== "metronome") return;
  const target = event.target;
  if (target && (target.tagName === "INPUT" || target.tagName === "SELECT")) return;
  if (event.code === "Space") {
    event.preventDefault();
    handleTapTempo();
    return;
  }
  const key = event.key.toLowerCase();
  const rowIndex = seqKeyMap[key];
  if (rowIndex === undefined) return;
  event.preventDefault();
  await ensureAudioContext();
  playSequencerInstrument(SEQ_INSTRUMENTS[rowIndex].id, audioContext.currentTime);
  if (seqRecord.checked) {
    const stepIndex =
      metronomeRunning && seqCurrentStep >= 0 ? seqCurrentStep : 0;
    toggleSeqStep(rowIndex, stepIndex);
    setSequencerHighlight(stepIndex);
  }
});

window.addEventListener("blur", stopTone);

const startMic = async () => {
  await ensureAudioContext();
  if (micRunning) return;
  micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  micSource = audioContext.createMediaStreamSource(micStream);
  micAnalyser = audioContext.createAnalyser();
  micAnalyser.fftSize = 2048;
  micAnalyser.smoothingTimeConstant = 0.88;
  micData = new Float32Array(micAnalyser.fftSize);
  micSource.connect(micAnalyser);
  micRunning = true;
  micToggle.textContent = "Turn mic off";
  micToggle.setAttribute("aria-label", "Turn mic off");
  micToggle.classList.add("active");
  updatePitch();
};

const stopMic = () => {
  if (!micRunning) return;
  micRunning = false;
  if (micRaf) cancelAnimationFrame(micRaf);
  if (micStream) {
    micStream.getTracks().forEach((track) => track.stop());
  }
  micStream = null;
  micSource = null;
  micAnalyser = null;
  micData = null;
  smoothedCents = 0;
  smoothedFreq = 0;
  noteReadout.textContent = "—";
  centsReadout.textContent = "0 cents";
  gaugeNeedle.style.transform = "translateX(-50%) rotate(0deg)";
  micToggle.textContent = "Turn mic on";
  micToggle.setAttribute("aria-label", "Turn mic on");
  micToggle.classList.remove("active");
};

micToggle.addEventListener("click", () => {
  if (micRunning) {
    stopMic();
  } else {
    startMic().catch(() => {
      setStatus("Mic permission denied.");
      stopMic();
    });
  }
});

const frequencyToNoteNumber = (frequency) => {
  return 12 * (Math.log(frequency / 440) / Math.log(2)) + 69;
};

const noteNumberToFrequency = (noteNumber) => {
  return 440 * Math.pow(2, (noteNumber - 69) / 12);
};

const autoCorrelate = (buffer, sampleRate) => {
  let size = buffer.length;
  let rms = 0;
  for (let i = 0; i < size; i += 1) {
    const val = buffer[i];
    rms += val * val;
  }
  rms = Math.sqrt(rms / size);
  if (rms < 0.025) return -1;

  let r1 = 0;
  let r2 = size - 1;
  for (let i = 0; i < size / 2; i += 1) {
    if (Math.abs(buffer[i]) < 0.2) {
      r1 = i;
      break;
    }
  }
  for (let i = 1; i < size / 2; i += 1) {
    if (Math.abs(buffer[size - i]) < 0.2) {
      r2 = size - i;
      break;
    }
  }

  buffer = buffer.slice(r1, r2);
  size = buffer.length;

  const c = new Array(size).fill(0);
  for (let i = 0; i < size; i += 1) {
    for (let j = 0; j < size - i; j += 1) {
      c[i] = c[i] + buffer[j] * buffer[j + i];
    }
  }

  let d = 0;
  while (c[d] > c[d + 1]) d += 1;
  let maxval = -1;
  let maxpos = -1;
  for (let i = d; i < size; i += 1) {
    if (c[i] > maxval) {
      maxval = c[i];
      maxpos = i;
    }
  }
  let T0 = maxpos;

  const x1 = c[T0 - 1];
  const x2 = c[T0];
  const x3 = c[T0 + 1];
  const a = (x1 + x3 - 2 * x2) / 2;
  const b = (x3 - x1) / 2;
  if (a) T0 = T0 - b / (2 * a);

  return sampleRate / T0;
};

const updatePitch = () => {
  if (!micRunning || !micAnalyser) return;
  micAnalyser.getFloatTimeDomainData(micData);
  const freq = autoCorrelate(micData, audioContext.sampleRate);

  if (freq !== -1 && freq > 60 && freq < 1200) {
    smoothedFreq = smoothedFreq ? smoothedFreq * 0.68 + freq * 0.32 : freq;
    const noteNum = Math.round(frequencyToNoteNumber(smoothedFreq));
    const noteName = NOTE_NAMES[noteNum % 12];
    const octave = Math.floor(noteNum / 12) - 1;
    const targetFreq = noteNumberToFrequency(noteNum);

    let cents = 1200 * Math.log2(smoothedFreq / targetFreq);
    smoothedCents = smoothedCents * 0.78 + cents * 0.22;

    noteReadout.textContent = `${noteName}${octave}`;
    centsReadout.textContent = `${Math.round(smoothedCents)} cents`;

    const normalized = Math.max(-50, Math.min(50, smoothedCents));
    const ratio = normalized / 50;
    const angle = ratio * MAX_NEEDLE_ANGLE;
    gaugeNeedle.style.transform = `translateX(-50%) rotate(${angle}deg)`;
  }

  micRaf = requestAnimationFrame(updatePitch);
};

setPlayMode("once");
setStopEnabled(false);
buildSequencer();
updateMetronomePitch();
setPage("tuner");
