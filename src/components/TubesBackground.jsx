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

    let orientTimer = null;
    const onOrientationChange = () => {
      resize();
      if (orientTimer) window.clearTimeout(orientTimer);
      orientTimer = window.setTimeout(resize, 120);
    };

    let tubeColors = [...INITIAL_TUBE_COLORS];
    let lightColors = [...INITIAL_LIGHT_COLORS];

    // 9 glowing 3D neon strands grouped into 3 color families with spring trailing
    const SEGMENTS = 38;
    const initCenterY = height > width ? height * 0.34 : height * 0.42;
    const STRANDS = Array.from({ length: 9 }, (_, idx) => {
      const x0 = width * 0.5;
      const y0 = initCenterY;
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
    let targetY = initCenterY;
    let pointerActive = false;
    let pointerIdleTimer = null;
    let rafId = null;
    let disposed = false;
    let t = 0;

    let tapStartX = 0;
    let tapStartY = 0;
    let tapMoved = false;
    let tapInteractive = false;
    let lastShiftAt = 0;

    const shiftColors = () => {
      const now = performance.now();
      if (now - lastShiftAt < 250) return;
      lastShiftAt = now;
      tubeColors = randomColors(3);
      lightColors = randomColors(4);
    };

    const setPointerTarget = (clientX, clientY) => {
      targetX = clientX;
      targetY = clientY;
      pointerActive = true;
      if (pointerIdleTimer) window.clearTimeout(pointerIdleTimer);
      pointerIdleTimer = window.setTimeout(() => {
        pointerActive = false;
      }, 1500);
    };

    const onPointerMove = (e) => {
      setPointerTarget(e.clientX, e.clientY);
      if (tapInteractive) return;
      if (Math.hypot(e.clientX - tapStartX, e.clientY - tapStartY) > 12) {
        tapMoved = true;
      }
    };

    const onPointerDown = (e) => {
      const el = e.target;
      tapInteractive = Boolean(el instanceof Element && el.closest(INTERACTIVE_SELECTOR));
      tapStartX = e.clientX;
      tapStartY = e.clientY;
      tapMoved = false;
      if (!tapInteractive) {
        setPointerTarget(e.clientX, e.clientY);
      }
    };

    const onPointerUp = (e) => {
      const el = e.target;
      const onInteractive =
        tapInteractive || Boolean(el instanceof Element && el.closest(INTERACTIVE_SELECTOR));
      if (!onInteractive && !tapMoved && Math.hypot(e.clientX - tapStartX, e.clientY - tapStartY) <= 12) {
        shiftColors();
      }
    };

    const onTouchStart = (e) => {
      const touch = e.touches?.[0];
      if (!touch) return;
      const el = e.target;
      tapInteractive = Boolean(el instanceof Element && el.closest(INTERACTIVE_SELECTOR));
      tapStartX = touch.clientX;
      tapStartY = touch.clientY;
      tapMoved = false;
      if (!tapInteractive) {
        setPointerTarget(touch.clientX, touch.clientY);
      }
    };

    const onTouchMove = (e) => {
      const touch = e.touches?.[0];
      if (!touch) return;
      setPointerTarget(touch.clientX, touch.clientY);
      if (Math.hypot(touch.clientX - tapStartX, touch.clientY - tapStartY) > 12) {
        tapMoved = true;
      }
    };

    const onClick = (e) => {
      const el = e.target;
      if (el instanceof Element && el.closest(INTERACTIVE_SELECTOR)) return;
      shiftColors();
    };

    const getAmbientGoal = (timeVal) => {
      const isPortrait = height > width;
      const ampX = isPortrait ? 0.3 : 0.24;
      const baseY = isPortrait ? 0.34 : 0.4;
      const ampY = isPortrait ? 0.16 : 0.14;
      return {
        x: width * 0.5 + Math.sin(timeVal * 0.85) * width * ampX,
        y: height * baseY + Math.sin(timeVal * 1.7) * height * ampY,
      };
    };

    const stepStrands = (goalX, goalY, timeVal) => {
      const spreadScale = height > width ? 1.15 : 1.0;
      for (const s of STRANDS) {
        const scaledSpread = s.spread * spreadScale;
        const orbitX = Math.cos(timeVal * 1.9 + s.phase) * scaledSpread;
        const orbitY = Math.sin(timeVal * 2.3 + s.phase * 1.3) * scaledSpread * 0.78;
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
      }
    };

    // Pre-warm ambient figure-8 trails so glowing ribbons are visible immediately on frame 1
    for (let w = 0; w < 28; w += 1) {
      t += 0.018;
      const goal = getAmbientGoal(t);
      stepStrands(goal.x, goal.y, t);
    }

    const renderFrame = () => {
      if (disposed || document.hidden) {
        rafId = null;
        return;
      }
      t += 0.018;

      // Ambient graceful figure-8 glide before interaction (or 1.5s after idle)
      const ambient = getAmbientGoal(t);
      const goalX = pointerActive ? targetX : ambient.x;
      const goalY = pointerActive ? targetY : ambient.y;

      stepStrands(goalX, goalY, t);

      // Soft dark trail persistence for silky luminous neon bloom
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
      ctx.fillRect(0, 0, width, height);

      // Ambient colored light halo behind the tubes cursor cluster
      const [lr, lg, lb] = hexToRgb(lightColors[0]);
      const haloRadius = Math.max(120, Math.min(width, height) * (height > width ? 0.44 : 0.34));
      const halo = ctx.createRadialGradient(goalX, goalY, 10, goalX, goalY, haloRadius);
      halo.addColorStop(0, `rgba(${lr}, ${lg}, ${lb}, 0.16)`);
      halo.addColorStop(0.45, `rgba(${lr}, ${lg}, ${lb}, 0.04)`);
      halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, width, height);

      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      const widthScale = Math.min(1, Math.max(0.58, Math.min(width, height) / 620));
      for (const s of STRANDS) {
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
        ctx.strokeStyle = `rgba(${ar}, ${ag}, ${ab}, 0.11)`;
        ctx.lineWidth = s.radius * 4.4 * widthScale;
        ctx.stroke();

        // Pass 2: Primary saturated tube body
        tracePath();
        ctx.strokeStyle = `rgba(${tr}, ${tg}, ${tb}, 0.50)`;
        ctx.lineWidth = s.radius * 1.55 * widthScale;
        ctx.stroke();

        // Pass 3: Crisp luminous 3D inner highlight core
        tracePath();
        ctx.strokeStyle = `rgba(255, 255, 255, 0.52)`;
        ctx.lineWidth = Math.max(0.9, s.radius * 0.34 * widthScale);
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
    window.addEventListener('orientationchange', onOrientationChange, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('click', onClick);
    document.addEventListener('visibilitychange', onVisibilityChange);

    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      disposed = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (pointerIdleTimer) window.clearTimeout(pointerIdleTimer);
      if (orientTimer) window.clearTimeout(orientTimer);
      window.removeEventListener('resize', resize);
      window.removeEventListener('orientationchange', onOrientationChange);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('click', onClick);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      container.replaceChildren();
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className={`fixed inset-0 z-0 h-[100dvh] min-h-[100dvh] w-full overflow-hidden bg-black ${className}`}
    >
      {children ? (
        <div className="pointer-events-none relative z-10 h-full w-full">{children}</div>
      ) : null}
    </div>
  );
}
