/**
 * bg.js — Dynamic animated futuristic HUD background canvas.
 * Renders subtle drifting telemetry particles, perspective grid horizon,
 * and slowly shifting cyber-ambient light fields.
 */

(function initFuturisticBg() {
  const canvas = document.getElementById('bg-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let w = 0;
  let h = 0;
  let t = 0;

  const particles = Array.from({ length: 48 }, () => ({
    x: Math.random(),
    y: Math.random(),
    r: 0.8 + Math.random() * 1.8,
    vx: (Math.random() - 0.5) * 0.00025,
    vy: -0.00015 - Math.random() * 0.00035,
    alpha: 0.15 + Math.random() * 0.45
  }));

  function resize() {
    w = canvas.width = window.innerWidth;
    h = canvas.height = window.innerHeight;
  }

  function draw() {
    t += 0.006;
    ctx.clearRect(0, 0, w, h);

    // Shifting ambient futuristic light fields
    const g1x = w * (0.25 + 0.12 * Math.sin(t * 0.7));
    const g1y = h * (0.2 + 0.08 * Math.cos(t * 0.5));
    const grad1 = ctx.createRadialGradient(g1x, g1y, 10, g1x, g1y, Math.max(w, h) * 0.55);
    grad1.addColorStop(0, 'rgba(0, 212, 255, 0.14)');
    grad1.addColorStop(1, 'rgba(0, 212, 255, 0)');
    ctx.fillStyle = grad1;
    ctx.fillRect(0, 0, w, h);

    const g2x = w * (0.78 + 0.1 * Math.cos(t * 0.6));
    const g2y = h * (0.75 + 0.1 * Math.sin(t * 0.8));
    const grad2 = ctx.createRadialGradient(g2x, g2y, 10, g2x, g2y, Math.max(w, h) * 0.5);
    grad2.addColorStop(0, 'rgba(139, 92, 246, 0.13)');
    grad2.addColorStop(1, 'rgba(139, 92, 246, 0)');
    ctx.fillStyle = grad2;
    ctx.fillRect(0, 0, w, h);

    // Subtle moving perspective horizon grid at bottom
    const horizonY = h * 0.62;
    ctx.save();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.065)';
    ctx.lineWidth = 1;
    const numLines = 14;
    for (let i = -numLines; i <= numLines; i++) {
      ctx.beginPath();
      ctx.moveTo(w * 0.5 + i * 28, horizonY);
      ctx.lineTo(w * 0.5 + i * 165, h);
      ctx.stroke();
    }
    const scroll = (t * 28) % 40;
    for (let row = 0; row < 10; row++) {
      const p = (row + scroll / 40) / 10;
      const y = horizonY + Math.pow(p, 1.8) * (h - horizonY);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.restore();

    // Floating telemetry particles
    for (const p of particles) {
      if (!prefersReduced) {
        p.x = (p.x + p.vx + 1) % 1;
        p.y = (p.y + p.vy + 1) % 1;
      }
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, p.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(125, 211, 252, ${p.alpha})`;
      ctx.fill();
    }

    if (!prefersReduced) {
      requestAnimationFrame(draw);
    }
  }

  window.addEventListener('resize', resize);
  resize();
  draw();
})();
