import React, { useEffect, useRef } from 'react';

const INITIAL_TUBE_COLORS = ['#f967fb', '#53bc28', '#6958d5'];
const INITIAL_LIGHT_COLORS = ['#83f36e', '#fe8a2e', '#ff008a', '#60aed5'];

const randomHexColor = () =>
  `#${Math.floor(Math.random() * 0xffffff)
    .toString(16)
    .padStart(6, '0')}`;

const randomColors = (count) => Array.from({ length: count }, randomHexColor);

const hexToRgb = (hex) => {
  const clean = hex.replace('#', '');
  const n = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const INTERACTIVE_SELECTOR =
  'input, button, a, textarea, select, label, form, nav, [role="button"], [role="dialog"], [role="menu"]';

export default function TubesBackground({ className = '', children = null }) {
  const containerRef = useRef(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    // Create a fresh <canvas> per mount so React StrictMode double-mounts never collide
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.position = 'absolute';
    canvas.style.inset = '0';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    canvas.style.touchAction = 'none';
    container.replaceChildren(canvas);

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return () => container.replaceChildren();

    let width = Math.max(1, container.clientWidth || window.innerWidth);
    let height = Math.max(1, container.clientHeight || window.innerHeight);
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = Math.max(1, container.clientWidth || window.innerWidth);
      height = Math.max(1, container.clientHeight || window.innerHeight);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    let tubeColors = [...INITIAL_TUBE_COLORS];
    let lightColors = [...INITIAL_LIGHT_COLORS];

    // 9 glowing 3D neon strands grouped into 3 color families with spring trailing
    const SEGMENTS = 38;
    const STRANDS = Array.from({ length: 9 }, (_, idx) => {
      const x0 = width * 0.5;
      const y0 = height * 0.42;
      return {
        colorIdx: idx % 3,
        lightIdx: idx % 4,
        phase: (idx / 9) * Math.PI * 2,
        spread: 14 + (idx % 3) * 18,
        stiffness: 0.12 + (idx % 3) * 0.032,
        damping: 0.72 + (idx % 2) * 0.05,
        radius: 3.4 + (idx % 3) * 1.9,
        points: Array.from({ length: SEGMENTS }, () => ({ x: x0, y: y0, vx: 0, vy: 0 })),
      };
    });

    let targetX = width * 0.5;
    let targetY = height * 0.42;
    let pointerActive = false;
    let pointerIdleTimer = null;
    let rafId = null;
    let disposed = false;
    let t = 0;

    const onPointerMove = (e) => {
      targetX = e.clientX;
      targetY = e.clientY;
      pointerActive = true;
      if (pointerIdleTimer) window.clearTimeout(pointerIdleTimer);
      pointerIdleTimer = window.setTimeout(() => {
        pointerActive = false;
      }, 2800);
    };

    const onClick = (e) => {
      const el = e.target;
      if (el instanceof Element && el.closest(INTERACTIVE_SELECTOR)) return;
      tubeColors = randomColors(3);
      lightColors = randomColors(4);
    };

    const renderFrame = () => {
      if (disposed || document.hidden) {
        rafId = null;
        return;
      }
      t += 0.018;

      // Ambient graceful figure-8 glide before cursor moves (or after idle)
      const cx = width * 0.5 + Math.sin(t * 0.85) * width * 0.24;
      const cy = height * 0.40 + Math.sin(t * 1.7) * height * 0.14;
      const goalX = pointerActive ? targetX : cx;
      const goalY = pointerActive ? targetY : cy;

      // Soft dark trail persistence for silky luminous neon bloom
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
      ctx.fillRect(0, 0, width, height);

      // Ambient colored light halo behind the tubes cursor cluster
      const [lr, lg, lb] = hexToRgb(lightColors[0]);
      const halo = ctx.createRadialGradient(goalX, goalY, 10, goalX, goalY, Math.min(width, height) * 0.34);
      halo.addColorStop(0, `rgba(${lr}, ${lg}, ${lb}, 0.16)`);
      halo.addColorStop(0.45, `rgba(${lr}, ${lg}, ${lb}, 0.04)`);
      halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, width, height);

      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (const s of STRANDS) {
        const orbitX = Math.cos(t * 1.9 + s.phase) * s.spread;
        const orbitY = Math.sin(t * 2.3 + s.phase * 1.3) * s.spread * 0.72;
        const head = s.points[0];
        head.vx = (head.vx + (goalX + orbitX - head.x) * s.stiffness) * s.damping;
        head.vy = (head.vy + (goalY + orbitY - head.y) * s.stiffness) * s.damping;
        head.x += head.vx;
        head.y += head.vy;

        for (let i = 1; i < SEGMENTS; i += 1) {
          const prev = s.points[i - 1];
          const cur = s.points[i];
          cur.x += (prev.x - cur.x) * 0.48;
          cur.y += (prev.y - cur.y) * 0.48;
        }

        const [tr, tg, tb] = hexToRgb(tubeColors[s.colorIdx]);
        const [ar, ag, ab] = hexToRgb(lightColors[s.lightIdx]);

        // Draw multi-pass 3D glowing neon tube: outer bloom -> body -> specular core
        const tracePath = () => {
          ctx.beginPath();
          ctx.moveTo(s.points[0].x, s.points[0].y);
          for (let i = 1; i < SEGMENTS - 1; i += 1) {
            const p = s.points[i];
            const next = s.points[i + 1];
            ctx.quadraticCurveTo(p.x, p.y, (p.x + next.x) * 0.5, (p.y + next.y) * 0.5);
          }
        };

        // Pass 1: Wide soft neon glow
        tracePath();
        ctx.strokeStyle = `rgba(${ar}, ${ag}, ${ab}, 0.16)`;
        ctx.lineWidth = s.radius * 6.5;
        ctx.stroke();

        // Pass 2: Primary saturated tube body
        tracePath();
        ctx.strokeStyle = `rgba(${tr}, ${tg}, ${tb}, 0.72)`;
        ctx.lineWidth = s.radius * 2.2;
        ctx.stroke();

        // Pass 3: Crisp luminous 3D inner highlight core
        tracePath();
        ctx.strokeStyle = `rgba(255, 255, 255, 0.78)`;
        ctx.lineWidth = Math.max(1.1, s.radius * 0.55);
        ctx.stroke();
      }

      rafId = window.requestAnimationFrame(renderFrame);
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
      } else if (rafId === null && !disposed) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);

    window.addEventListener('resize', resize, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('click', onClick);
    document.addEventListener('visibilitychange', onVisibilityChange);

    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      disposed = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (pointerIdleTimer) window.clearTimeout(pointerIdleTimer);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('click', onClick);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      container.replaceChildren();
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className={`fixed inset-0 z-0 h-screen w-screen overflow-hidden bg-black ${className}`}
    >
      {children ? (
        <div className="pointer-events-none relative z-10 h-full w-full">{children}</div>
      ) : null}
    </div>
  );
}
