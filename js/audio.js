/**
 * audio.js — Powerful Big-CC Motorcycle Engine Synthesizer (Web Audio API)
 * Deep exhaust growl at low RPM, aggressive multi-harmonic roar at high RPM,
 * and punchy exhaust pop on gear shifts.
 */

let audioCtx = null;
let engineNodes = null;

function getCtx() {
  if (!audioCtx && (window.AudioContext || window.webkitAudioContext)) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    audioCtx = new Ctx();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function makeDistortionCurve(amount = 35) {
  const nSamples = 1024;
  const curve = new Float32Array(nSamples);
  const deg = Math.PI / 180;
  for (let i = 0; i < nSamples; i++) {
    const x = (i * 2) / nSamples - 1;
    curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

/**
 * Starts the continuous big-CC motorcycle roar.
 */
export function startEngineSound(enabled = true) {
  if (!enabled) return;
  try {
    const ctx = getCtx();
    if (!ctx || engineNodes) return;

    const now = ctx.currentTime;

    // Deep exhaust bass rumble
    const oscSub = ctx.createOscillator();
    oscSub.type = 'sawtooth';
    oscSub.frequency.setValueAtTime(34, now);

    // Dual detuned sawtooth oscillators for thick big-CC growl
    const oscGrowlA = ctx.createOscillator();
    oscGrowlA.type = 'sawtooth';
    oscGrowlA.frequency.setValueAtTime(68, now);

    const oscGrowlB = ctx.createOscillator();
    oscGrowlB.type = 'sawtooth';
    oscGrowlB.frequency.setValueAtTime(69.5, now);

    // High-RPM superbike harmonic screamer
    const oscScream = ctx.createOscillator();
    oscScream.type = 'triangle';
    oscScream.frequency.setValueAtTime(136, now);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.65, now);

    const growlGain = ctx.createGain();
    growlGain.gain.setValueAtTime(0.45, now);

    const screamGain = ctx.createGain();
    screamGain.gain.setValueAtTime(0.22, now);

    // Warm exhaust saturation
    const shaper = ctx.createWaveShaper();
    shaper.curve = makeDistortionCurve(28);
    shaper.oversample = '2x';

    // Low-end exhaust resonance + dynamic lowpass
    const lowBoost = ctx.createBiquadFilter();
    lowBoost.type = 'lowshelf';
    lowBoost.frequency.setValueAtTime(140, now);
    lowBoost.gain.setValueAtTime(7, now);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(280, now);
    filter.Q.setValueAtTime(3.6, now);

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.001, now);
    masterGain.gain.linearRampToValueAtTime(0.16, now + 0.12);

    oscSub.connect(subGain);
    oscGrowlA.connect(growlGain);
    oscGrowlB.connect(growlGain);
    oscScream.connect(screamGain);

    subGain.connect(shaper);
    growlGain.connect(shaper);
    screamGain.connect(shaper);

    shaper.connect(lowBoost);
    lowBoost.connect(filter);
    filter.connect(masterGain);
    masterGain.connect(ctx.destination);

    oscSub.start(now);
    oscGrowlA.start(now);
    oscGrowlB.start(now);
    oscScream.start(now);

    engineNodes = { oscSub, oscGrowlA, oscGrowlB, oscScream, filter, masterGain, screamGain };
  } catch {
    // Ignore Web Audio errors
  }
}

/**
 * Updates big-CC engine pitch, exhaust bark, and volume based on RPM (1400..9500).
 */
export function updateEngineRpm(rpm, isThrottleOpen = false, enabled = true) {
  if (!enabled) {
    stopEngineSound();
    return;
  }
  if (!engineNodes || !audioCtx) return;
  try {
    const now = audioCtx.currentTime;
    const clampedRpm = Math.max(1200, Math.min(9800, rpm));
    const ratio = (clampedRpm - 1200) / (9500 - 1200);

    // Big-CC deep fundamental + screaming upper harmonics
    const baseFreq = 32 + ratio * 155;
    engineNodes.oscSub.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.035);
    engineNodes.oscGrowlA.frequency.setTargetAtTime(baseFreq, now, 0.035);
    engineNodes.oscGrowlB.frequency.setTargetAtTime(baseFreq * 1.018, now, 0.035);
    engineNodes.oscScream.frequency.setTargetAtTime(baseFreq * 2.0, now, 0.035);

    // Screamer kicks in harder above mid-RPM
    engineNodes.screamGain.gain.setTargetAtTime(0.14 + ratio * 0.36, now, 0.05);

    // Exhaust filter opens wide under throttle
    const cutoff = 240 + Math.pow(ratio, 1.25) * 1850 + (isThrottleOpen ? 320 : 0);
    engineNodes.filter.frequency.setTargetAtTime(cutoff, now, 0.045);

    const targetVol = isThrottleOpen ? 0.18 + ratio * 0.1 : 0.1 + ratio * 0.05;
    engineNodes.masterGain.gain.setTargetAtTime(targetVol, now, 0.05);
  } catch {
    // Ignore
  }
}

/**
 * Punchy exhaust pop / mechanical shift thump.
 */
export function playGearShiftSound(enabled = true) {
  if (!enabled) return;
  try {
    const ctx = getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.11);

    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.13);
  } catch {
    // Ignore
  }
}

export function stopEngineSound() {
  if (!engineNodes || !audioCtx) return;
  try {
    const now = audioCtx.currentTime;
    engineNodes.masterGain.gain.setTargetAtTime(0.0001, now, 0.05);
    const nodes = engineNodes;
    engineNodes = null;
    setTimeout(() => {
      try {
        nodes.oscSub.stop();
        nodes.oscGrowlA.stop();
        nodes.oscGrowlB.stop();
        nodes.oscScream.stop();
      } catch {
        // Already stopped
      }
    }, 120);
  } catch {
    engineNodes = null;
  }
}
