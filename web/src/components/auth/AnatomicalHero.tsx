import React from 'react';

const LATIN_TERMS = [
  { word: 'Cor', left: '14%', top: '78%', delay: '0s' },
  { word: 'Pulmo', left: '74%', top: '72%', delay: '1.8s' },
  { word: 'Cranium', left: '22%', top: '24%', delay: '3.2s' },
  { word: 'Humerus', left: '78%', top: '28%', delay: '0.9s' },
  { word: 'Sternum', left: '48%', top: '18%', delay: '2.5s' },
  { word: 'Hepar', left: '18%', top: '52%', delay: '4.1s' },
  { word: 'Femur', left: '76%', top: '54%', delay: '2.0s' },
  { word: 'Ventriculus', left: '46%', top: '86%', delay: '1.1s' },
];

const RIB_PATHS = [
  'M160 72 C125 68, 92 84, 88 106',
  'M160 72 C195 68, 228 84, 232 106',
  'M160 98 C115 92, 74 114, 72 142 C72 152, 92 162, 128 164',
  'M160 98 C205 92, 246 114, 248 142 C248 152, 228 162, 192 164',
  'M160 128 C110 124, 68 150, 68 180 C68 194, 96 206, 134 206',
  'M160 128 C210 124, 252 150, 252 180 C252 194, 224 206, 186 206',
  'M160 160 C116 158, 76 184, 80 212 C84 226, 108 234, 136 234',
  'M160 160 C204 158, 244 184, 240 212 C236 226, 212 234, 184 234',
];

export function AnatomicalHero() {
  return (
    <div className="relative overflow-hidden bg-[#14284B] text-[#FAF7F0] flex flex-col justify-between p-6 sm:p-10 lg:p-14 h-[29vh] min-h-[210px] lg:h-auto lg:min-h-screen">
      {/* Subtle CSS gold grid stipple */}
      <div
        aria-hidden="true"
        className="absolute inset-0 pointer-events-none opacity-25 bg-[radial-gradient(rgba(212,176,98,0.45)_0.85px,transparent_0.85px)] [background-size:26px_26px]"
      />

      {/* Drifting Latin anatomical terms (pure GPU CSS animation) */}
      <div
        aria-hidden="true"
        className="hidden lg:block absolute inset-0 pointer-events-none select-none overflow-hidden"
      >
        {LATIN_TERMS.map((item) => (
          <span
            key={item.word}
            style={{
              left: item.left,
              top: item.top,
              animationDelay: item.delay,
            }}
            className="absolute font-display italic text-lg text-[#D4B062] animate-[loomFloat_14s_ease-in-out_infinite]"
          >
            {item.word}
          </span>
        ))}
      </div>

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
        <div className="w-36 h-36 sm:w-44 sm:h-44 lg:w-72 lg:h-72">
          <svg viewBox="0 0 320 320" fill="none" className="w-full h-full" aria-hidden="true">
            <path
              d="M160 40 L160 278"
              stroke="rgba(250,247,240,0.42)"
              strokeWidth="2"
              strokeLinecap="round"
            />
            {RIB_PATHS.map((d, idx) => (
              <path
                key={idx}
                d={d}
                stroke="rgba(250,247,240,0.34)"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            ))}

            {/* Anatomical Heart Silhouette & Aortic Arch */}
            <path
              d="M168 112 C164 88, 196 82, 202 108 M174 96 L174 78 M186 92 L188 76 M196 98 L202 82 M154 116 C134 118, 126 142, 134 166 C142 192, 166 212, 182 216 C198 212, 214 184, 208 154 C204 134, 188 122, 168 112 Z"
              stroke="#D4B062"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="animate-[loomPulse_3.6s_ease-in-out_infinite]"
            />

            {/* Coronary Vessels */}
            <path
              d="M168 134 C162 152, 158 172, 174 198 M164 156 C178 162, 190 172, 196 184"
              stroke="rgba(212,176,98,0.75)"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
          </svg>
        </div>
      </div>

      {/* Serif Tagline */}
      <div className="relative z-10 hidden lg:block space-y-3 max-w-md">
        <p className="font-display text-2xl leading-snug text-[#FAF7F0]">
          Precision anatomical examination, grounded in curated scholarship.
        </p>
        <div className="h-[1px] w-24 bg-[#D4B062]/60" />
        <p className="text-xs text-[#FAF7F0]/70">
          Verified medical &amp; academic spot assessments
        </p>
      </div>
    </div>
  );
}
