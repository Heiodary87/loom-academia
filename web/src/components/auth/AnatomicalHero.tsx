import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';

const LATIN_TERMS = [
  { word: 'Cor', x: '14%', y: '78%', depth: 18, delay: 0 },
  { word: 'Pulmo', x: '74%', y: '72%', depth: 14, delay: 1.8 },
  { word: 'Cranium', x: '22%', y: '24%', depth: 22, delay: 3.2 },
  { word: 'Humerus', x: '78%', y: '28%', depth: 16, delay: 0.9 },
  { word: 'Sternum', x: '48%', y: '18%', depth: 12, delay: 2.5 },
  { word: 'Hepar', x: '18%', y: '52%', depth: 20, delay: 4.1 },
  { word: 'Femur', x: '76%', y: '54%', depth: 15, delay: 2.0 },
  { word: 'Ventriculus', x: '46%', y: '86%', depth: 13, delay: 1.1 },
];

const TAGLINE_WORDS = ['Precision', 'anatomical', 'examination,', 'grounded', 'in', 'curated', 'scholarship.'];

export function AnatomicalHero() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [parallax, setParallax] = useState({ x: 0, y: 0 });
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const update = () => setReducedMotion(Boolean(mq?.matches));
    update();
    mq?.addEventListener?.('change', update);
    return () => mq?.removeEventListener?.('change', update);
  }, []);

  useEffect(() => {
    if (reducedMotion) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let paused = document.hidden;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.floor(rect.width));
      canvas.height = Math.max(1, Math.floor(rect.height));
    };
    resize();
    window.addEventListener('resize', resize);

    const particles = Array.from({ length: 30 }, (_, i) => ({
      x: (i * 97) % Math.max(200, canvas.width),
      y: (i * 53) % Math.max(200, canvas.height),
      r: 0.9 + (i % 3) * 0.55,
      vy: 0.14 + (i % 4) * 0.06,
      alpha: 0.14 + (i % 5) * 0.06,
    }));

    const onVisibility = () => {
      paused = document.hidden;
    };
    document.addEventListener('visibilitychange', onVisibility);

    const tick = () => {
      if (!paused) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        for (const p of particles) {
          p.y -= p.vy;
          if (p.y < -4) {
            p.y = canvas.height + 4;
            p.x = (p.x + 41) % canvas.width;
          }
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(212, 176, 98, ${p.alpha})`;
          ctx.fill();
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [reducedMotion]);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (reducedMotion) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    setParallax({ x: nx, y: ny });
  };

  const taglineDisplay = useMemo(() => TAGLINE_WORDS, []);

  return (
    <div
      onMouseMove={handleMouseMove}
      className="relative overflow-hidden bg-[#14284B] text-[#FAF7F0] flex flex-col justify-between p-6 sm:p-10 lg:p-14 h-[29vh] min-h-[210px] lg:h-auto lg:min-h-screen"
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="absolute inset-0 w-full h-full pointer-events-none"
      />

      {/* Drifting Latin anatomical terms */}
      {!reducedMotion && (
        <div aria-hidden="true" className="hidden lg:block absolute inset-0 pointer-events-none select-none overflow-hidden">
          {LATIN_TERMS.map((item) => (
            <motion.span
              key={item.word}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: [0.06, 0.16, 0.06], y: [12, -26, 12] }}
              transition={{
                duration: 14,
                delay: item.delay,
                repeat: Infinity,
                ease: 'easeInOut',
              }}
              style={{
                left: item.x,
                top: item.y,
                transform: `translate(${parallax.x * item.depth}px, ${parallax.y * item.depth}px)`,
              }}
              className="absolute font-display italic text-lg text-[#D4B062]"
            >
              {item.word}
            </motion.span>
          ))}
        </div>
      )}

      {/* Brand Wordmark */}
      <div className="relative z-10 flex items-center gap-3">
        <div className="h-8 w-8 rounded-[6px] border border-[#D4B062]/60 flex items-center justify-center text-[#D4B062] font-display text-lg font-bold">
          L
        </div>
        <span className="font-display text-xl sm:text-2xl tracking-tight text-[#FAF7F0] whitespace-nowrap">
          Loom Academia
        </span>
      </div>

      {/* Central Anatomical Ribcage & Heart Line Drawing */}
      <div className="relative z-10 flex items-center justify-center my-auto py-2 lg:py-8">
        <motion.div
          animate={
            reducedMotion
              ? undefined
              : {
                  scale: [1, 1.015, 1],
                }
          }
          transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
          className="w-36 h-36 sm:w-44 sm:h-44 lg:w-72 lg:h-72"
        >
          <svg viewBox="0 0 320 320" fill="none" className="w-full h-full" aria-hidden="true">
            {/* Thoracic Spine & Ribcage */}
            <motion.path
              d="M160 40 L160 278"
              stroke="rgba(250,247,240,0.42)"
              strokeWidth="2"
              strokeLinecap="round"
              initial={reducedMotion ? false : { pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 2.1, ease: 'easeOut' }}
            />
            {[
              'M160 72 C125 68, 92 84, 88 106',
              'M160 72 C195 68, 228 84, 232 106',
              'M160 98 C115 92, 74 114, 72 142 C72 152, 92 162, 128 164',
              'M160 98 C205 92, 246 114, 248 142 C248 152, 228 162, 192 164',
              'M160 128 C110 124, 68 150, 68 180 C68 194, 96 206, 134 206',
              'M160 128 C210 124, 252 150, 252 180 C252 194, 224 206, 186 206',
              'M160 160 C116 158, 76 184, 80 212 C84 226, 108 234, 136 234',
              'M160 160 C204 158, 244 184, 240 212 C236 226, 212 234, 184 234',
            ].map((d, idx) => (
              <motion.path
                key={idx}
                d={d}
                stroke="rgba(250,247,240,0.34)"
                strokeWidth="1.6"
                strokeLinecap="round"
                initial={reducedMotion ? false : { pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 2.3, delay: idx * 0.08, ease: 'easeOut' }}
              />
            ))}

            {/* Anatomical Heart Silhouette & Aortic Arch */}
            <motion.path
              d="M168 112 C164 88, 196 82, 202 108 M174 96 L174 78 M186 92 L188 76 M196 98 L202 82 M154 116 C134 118, 126 142, 134 166 C142 192, 166 212, 182 216 C198 212, 214 184, 208 154 C204 134, 188 122, 168 112 Z"
              stroke="#D4B062"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={reducedMotion ? false : { pathLength: 0 }}
              animate={
                reducedMotion
                  ? { pathLength: 1 }
                  : {
                      pathLength: 1,
                      filter: [
                        'drop-shadow(0 0 0px rgba(212,176,98,0.0))',
                        'drop-shadow(0 0 8px rgba(212,176,98,0.55))',
                        'drop-shadow(0 0 2px rgba(212,176,98,0.15))',
                        'drop-shadow(0 0 9px rgba(212,176,98,0.6))',
                        'drop-shadow(0 0 0px rgba(212,176,98,0.0))',
                      ],
                    }
              }
              transition={{
                pathLength: { duration: 2.5, ease: 'easeOut' },
                filter: { duration: 3.6, delay: 2.5, repeat: Infinity, ease: 'easeInOut' },
              }}
            />

            {/* Coronary Vessels */}
            <motion.path
              d="M168 134 C162 152, 158 172, 174 198 M164 156 C178 162, 190 172, 196 184"
              stroke="rgba(212,176,98,0.75)"
              strokeWidth="1.4"
              strokeLinecap="round"
              initial={reducedMotion ? false : { pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 2.0, delay: 0.7, ease: 'easeOut' }}
            />
          </svg>
        </motion.div>
      </div>

      {/* Word-by-Word Serif Tagline */}
      <div className="relative z-10 hidden lg:block space-y-3 max-w-md">
        <p className="font-display text-2xl leading-snug text-[#FAF7F0]">
          {taglineDisplay.map((word, idx) => (
            <motion.span
              key={`${word}_${idx}`}
              initial={reducedMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, delay: 0.25 + idx * 0.11, ease: 'easeOut' }}
              className="inline-block mr-1.5"
            >
              {word}
            </motion.span>
          ))}
        </p>
        <div className="h-[1px] w-24 bg-[#D4B062]/60" />
        <p className="text-xs text-[#FAF7F0]/70">
          Verified medical &amp; academic spot assessments
        </p>
      </div>
    </div>
  );
}
