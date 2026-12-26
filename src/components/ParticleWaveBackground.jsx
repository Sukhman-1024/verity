import React, { useEffect, useRef } from 'react';

const IDLE_SETTLE_MS = 2500;
const GRID_SPACING = 64;

export default function ParticleWaveBackground({ darkMode = false, className = '' }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof window === 'undefined') return undefined;

    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return undefined;

    const prefersReduced = Boolean(
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    );
    const maxDpr = darkMode ? 1.5 : 2;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let ribbons = []; // darkMode 3D wireframe signal wave topology
    let particles = []; // lightMode particles (kept untouched)
    let rafId = null;
    let disposed = false;
    let isIntersecting = true;
    let tabHidden = Boolean(document.hidden);
    let lastMoveTs = performance.now();

    const pointer = {
      x: -9999,
      y: -9999,
      targetX: -9999,
      targetY: -9999,
      active: false,
      influence: 0,
    };

    const buildDarkTopology = () => {
      const ribbonCount = 7;
      const pointsPerRibbon = Math.max(36, Math.min(68, Math.floor(width / 22)));
      const next = [];
      for (let r = 0; r < ribbonCount; r += 1) {
        const depth = r / (ribbonCount - 1); // 0 = far, 1 = near
        const yFrac = 0.56 + depth * 0.38;
        const baseY = height * yFrac;
        const pts = [];
        for (let i = 0; i < pointsPerRibbon; i += 1) {
          const u = i / (pointsPerRibbon - 1);
          pts.push({
            baseX: u * width,
            baseY,
            x: u * width,
            y: baseY,
            u,
            phase: r * 0.85 + u * Math.PI * 2.8,
            showVertex: i % 3 === 0,
          });
        }
        next.push({
          pts,
          depth,
          ampA: 10 + depth * 18,
          ampB: 4 + depth * 9,
          speed: 0.42 + depth * 0.24,
          strokeAlpha: 0.045 + depth * 0.055,
        });
      }
      ribbons = next;
    };

    const buildLightParticles = () => {
      const cols = Math.max(16, Math.min(34, Math.floor(width / 46)));
      const rows = Math.max(10, Math.min(20, Math.floor(height / 48)));
      const spacingX = width / (cols - 1 || 1);
      const spacingY = height / (rows - 1 || 1);
      const next = [];
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const baseX = c * spacingX;
          const baseY = r * spacingY;
          next.push({
            baseX,
            baseY,
            x: baseX,
            y: baseY,
            vx: 0,
            vy: 0,
            phase: (c * 0.41 + r * 0.67) % (Math.PI * 2),
            size: 1.05 + ((c * 7 + r * 13) % 5) * 0.22,
            baseAlpha: 0.14 + ((c * 3 + r * 5) % 4) * 0.04,
          });
        }
      }
      particles = next;
    };

    const drawDarkTelemetry = (now, allowWave) => {
      ctx.clearRect(0, 0, width, height);

      // 1. Restrained overhead studio atmospheric glow
      const topGlow = ctx.createRadialGradient(
        width * 0.5,
        -height * 0.05,
        0,
        width * 0.5,
        -height * 0.05,
        Math.max(width * 0.62, 560)
      );
      topGlow.addColorStop(0, 'rgba(56, 189, 248, 0.065)');
      topGlow.addColorStop(0.45, 'rgba(148, 163, 184, 0.025)');
      topGlow.addColorStop(1, 'rgba(5, 6, 8, 0)');
      ctx.fillStyle = topGlow;
      ctx.fillRect(0, 0, width, height);

      const targetInf = pointer.active ? 1 : 0;
      pointer.influence += (targetInf - pointer.influence) * (pointer.active ? 0.1 : 0.04);
      if (pointer.active) {
        pointer.x += (pointer.targetX - pointer.x) * 0.12;
        pointer.y += (pointer.targetY - pointer.y) * 0.12;
      }

      const spotRadius = 220;
      const spotRadiusSq = spotRadius * spotRadius;
      const hasPointer = pointer.influence > 0.01;

      // 2. Architectural engineering coordinate grid (64px spacing, 0.5px lines)
      ctx.beginPath();
      for (let gx = 0; gx <= width; gx += GRID_SPACING) {
        ctx.moveTo(gx + 0.5, 0);
        ctx.lineTo(gx + 0.5, height);
      }
      for (let gy = 0; gy <= height; gy += GRID_SPACING) {
        ctx.moveTo(0, gy + 0.5);
        ctx.lineTo(width, gy + 0.5);
      }
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.028)';
      ctx.lineWidth = 0.5;
      ctx.stroke();

      // 3. Crisp 4px `+` registration crosshairs at alternating intersections
      for (let rIdx = 0, gy = 0; gy <= height; rIdx += 1, gy += GRID_SPACING) {
        for (let cIdx = 0, gx = 0; gx <= width; cIdx += 1, gx += GRID_SPACING) {
          if ((rIdx + cIdx) % 2 !== 0) continue;
          let alpha = 0.08;
          let isCyan = false;
          if (hasPointer) {
            const dx = gx - pointer.x;
            const dy = gy - pointer.y;
            const dSq = dx * dx + dy * dy;
            if (dSq < spotRadiusSq) {
              const f = (1 - Math.sqrt(dSq) / spotRadius) * pointer.influence;
              alpha = 0.08 + f * f * 0.37;
              isCyan = f > 0.15;
            }
          }
          ctx.beginPath();
          ctx.moveTo(gx - 3.5, gy + 0.5);
          ctx.lineTo(gx + 4.5, gy + 0.5);
          ctx.moveTo(gx + 0.5, gy - 3.5);
          ctx.lineTo(gx + 0.5, gy + 4.5);
          ctx.strokeStyle = isCyan
            ? `rgba(186, 230, 253, ${alpha.toFixed(3)})`
            : `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
          ctx.lineWidth = 0.75;
          ctx.stroke();
        }
      }

      // 4. Continuously undulating 3D perspective oscilloscope / vector wave field
      const t = now * 0.001;
      for (let r = 0; r < ribbons.length; r += 1) {
        const rib = ribbons[r];
        const pts = rib.pts;

        for (let i = 0; i < pts.length; i += 1) {
          const p = pts[i];
          const w1 = allowWave ? Math.sin(t * rib.speed + p.phase) * rib.ampA : 0;
          const w2 = allowWave
            ? Math.cos(t * (rib.speed * 0.6) + p.u * 6.2 - r * 0.7) * rib.ampB
            : 0;
          let py = p.baseY + w1 + w2;

          if (hasPointer) {
            const dx = p.baseX - pointer.x;
            const dy = py - pointer.y;
            const dSq = dx * dx + dy * dy;
            if (dSq < spotRadiusSq) {
              const f = (1 - Math.sqrt(dSq) / spotRadius) * pointer.influence;
              py -= f * f * 26;
            }
          }
          p.y += (py - p.y) * 0.14;
        }

        // Thin 0.75px luminous vector ribbon
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length - 1; i += 1) {
          const xc = (pts[i].x + pts[i + 1].x) * 0.5;
          const yc = (pts[i].y + pts[i + 1].y) * 0.5;
          ctx.quadraticCurveTo(pts[i].x, pts[i].y, xc, yc);
        }
        const last = pts[pts.length - 1];
        ctx.lineTo(last.x, last.y);
        ctx.strokeStyle =
          r === 3 || r === 4
            ? `rgba(186, 230, 253, ${(rib.strokeAlpha * 1.15).toFixed(3)})`
            : `rgba(255, 255, 255, ${rib.strokeAlpha.toFixed(3)})`;
        ctx.lineWidth = 0.75;
        ctx.stroke();

        // Crisp 1px node vertices (never large circular polka dots)
        ctx.fillStyle = `rgba(226, 232, 240, ${(0.12 + rib.depth * 0.14).toFixed(3)})`;
        for (let i = 0; i < pts.length; i += 1) {
          const p = pts[i];
          if (!p.showVertex) continue;
          ctx.fillRect(p.x - 0.75, p.y - 0.75, 1.5, 1.5);
        }
      }
    };

    const drawLightFrame = (now, allowWave) => {
      ctx.clearRect(0, 0, width, height);
      const t = now * 0.00055;
      let maxMotion = 0;

      if (pointer.active) {
        pointer.x += (pointer.targetX - pointer.x) * 0.12;
        pointer.y += (pointer.targetY - pointer.y) * 0.12;
      }

      const radius = 190;
      const radiusSq = radius * radius;

      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i];
        const waveX = allowWave ? Math.sin(t + p.phase) * 3.5 : 0;
        const waveY = allowWave ? Math.cos(t * 0.85 + p.phase) * 4.5 : 0;
        let tx = p.baseX + waveX;
        let ty = p.baseY + waveY;
        let proximity = 0;

        if (pointer.active) {
          const dx = p.baseX - pointer.x;
          const dy = p.baseY - pointer.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < radiusSq) {
            const dist = Math.sqrt(distSq) || 1;
            const force = 1 - dist / radius;
            proximity = force * force;
            tx += (dx / dist) * force * 18;
            ty += (dy / dist) * force * 18;
          }
        }

        const ax = (tx - p.x) * 0.08;
        const ay = (ty - p.y) * 0.08;
        p.vx = (p.vx + ax) * 0.78;
        p.vy = (p.vy + ay) * 0.78;
        p.x += p.vx;
        p.y += p.vy;

        const speed = Math.abs(p.vx) + Math.abs(p.vy);
        if (speed > maxMotion) maxMotion = speed;

        const alpha = Math.min(0.45, p.baseAlpha + proximity * 0.25);
        const r = p.size + proximity * 1.1;

        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(17, 19, 24, ${alpha.toFixed(3)})`;
        ctx.fill();
      }
      return maxMotion;
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const startLoop = () => {
      if (disposed || tabHidden || !isIntersecting || rafId !== null) return;
      rafId = window.requestAnimationFrame(tick);
    };

    const tick = (now) => {
      rafId = null;
      if (disposed || tabHidden || !isIntersecting) return;
      if (prefersReduced) {
        if (darkMode) drawDarkTelemetry(now, false);
        else drawLightFrame(now, false);
        return;
      }
      if (darkMode) {
        drawDarkTelemetry(now, true);
        rafId = window.requestAnimationFrame(tick);
        return;
      }
      const idleElapsed = now - lastMoveTs;
      const isIdleSettled = idleElapsed > IDLE_SETTLE_MS;
      const maxMotion = drawLightFrame(now, !isIdleSettled);
      if (isIdleSettled && maxMotion < 0.04) {
        drawLightFrame(now, false);
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
      width = canvas.clientWidth || window.innerWidth;
      height = canvas.clientHeight || window.innerHeight;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (darkMode) {
        buildDarkTopology();
        drawDarkTelemetry(performance.now(), !prefersReduced);
      } else {
        buildLightParticles();
        drawLightFrame(performance.now(), !prefersReduced);
      }
      if (!prefersReduced) startLoop();
    };

    resize();

    const onResize = () => resize();
    const onPointerMove = (e) => {
      pointer.targetX = e.clientX;
      pointer.targetY = e.clientY;
      if (!pointer.active) {
        pointer.x = e.clientX;
        pointer.y = e.clientY;
        pointer.active = true;
      }
      lastMoveTs = performance.now();
      startLoop();
    };
    const onPointerLeave = () => {
      pointer.active = false;
      lastMoveTs = performance.now();
      startLoop();
    };
    const onVisibilityChange = () => {
      tabHidden = Boolean(document.hidden);
      if (tabHidden) stopLoop();
      else {
        lastMoveTs = performance.now();
        startLoop();
      }
    };

    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              isIntersecting = Boolean(entries[0]?.isIntersecting);
              if (!isIntersecting) stopLoop();
              else {
                lastMoveTs = performance.now();
                startLoop();
              }
            },
            { threshold: 0 }
          )
        : null;
    io?.observe(canvas);

    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerleave', onPointerLeave, { passive: true });
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      disposed = true;
      stopLoop();
      io?.disconnect();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerleave', onPointerLeave);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [darkMode]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none fixed inset-0 z-0 h-full w-full ${className}`}
    />
  );
}
