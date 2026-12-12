import sharp from 'sharp';
import { processAndStoreImage, type ProcessedImageResult } from './imageService';

export interface DemoAtlasPlateSpec {
  key: string;
  title: string;
  topicKey: 'brachial' | 'forearm' | 'heart' | 'thorax_wall' | 'lungs';
  ownerOrSource: string;
  licence: string;
  attribution: string;
  pins: Array<{ label: string; x: number; y: number }>;
  svgBody: string;
}

export const DEMO_ATLAS_PLATES: DemoAtlasPlateSpec[] = [
  {
    key: 'plate_brachial_plexus',
    title: 'Plate I · Brachial Plexus & Axillary Relations',
    topicKey: 'brachial',
    ownerOrSource: 'Loom Academia Teaching Atlas — Plate I (Upper Limb)',
    licence: 'CC-BY-NC 4.0 Institutional Teaching Asset',
    attribution: 'Department of Human Anatomy Teaching Archive',
    pins: [
      { label: '1', x: 0.34, y: 0.36 },
      { label: '2', x: 0.56, y: 0.48 },
      { label: '3', x: 0.74, y: 0.66 },
    ],
    svgBody: `
      <rect x="110" y="180" width="90" height="540" rx="18" fill="#E8DFCE" stroke="#8C7B65" stroke-width="4"/>
      <path d="M200 260 C310 260, 390 300, 480 340" stroke="#D9A441" stroke-width="18" fill="none" stroke-linecap="round"/>
      <path d="M200 360 C310 360, 390 360, 500 380" stroke="#D9A441" stroke-width="18" fill="none" stroke-linecap="round"/>
      <path d="M200 470 C310 470, 390 440, 510 420" stroke="#D9A441" stroke-width="18" fill="none" stroke-linecap="round"/>
      <path d="M200 580 C310 580, 400 530, 520 500" stroke="#D9A441" stroke-width="16" fill="none" stroke-linecap="round"/>
      <path d="M480 340 L670 300 L930 270" stroke="#C88D2A" stroke-width="14" fill="none" stroke-linecap="round"/>
      <path d="M500 380 L670 430 L940 440" stroke="#C88D2A" stroke-width="16" fill="none" stroke-linecap="round"/>
      <path d="M510 420 L690 540 L920 600" stroke="#C88D2A" stroke-width="14" fill="none" stroke-linecap="round"/>
      <path d="M410 320 C560 400, 740 460, 960 510" stroke="#B22D3C" stroke-width="22" fill="none" opacity="0.85"/>
      <path d="M400 540 C580 560, 760 580, 960 630" stroke="#2D5A88" stroke-width="20" fill="none" opacity="0.78"/>
    `,
  },
  {
    key: 'plate_cubital_fossa',
    title: 'Plate II · Cubital Fossa & Anterior Arm',
    topicKey: 'brachial',
    ownerOrSource: 'Loom Academia Teaching Atlas — Plate II (Arm & Cubital)',
    licence: 'CC-BY-NC 4.0 Institutional Teaching Asset',
    attribution: 'Department of Human Anatomy Teaching Archive',
    pins: [
      { label: '1', x: 0.42, y: 0.35 },
      { label: '2', x: 0.54, y: 0.54 },
      { label: '3', x: 0.66, y: 0.62 },
    ],
    svgBody: `
      <path d="M320 130 L880 130 L760 790 L440 790 Z" fill="#EFE6D8" stroke="#9A8873" stroke-width="4"/>
      <ellipse cx="520" cy="310" rx="85" ry="175" fill="#B85358" stroke="#78282D" stroke-width="4" opacity="0.88"/>
      <path d="M520 480 L500 660" stroke="#EDE7DC" stroke-width="24" stroke-linecap="round"/>
      <path d="M530 470 L660 590" stroke="#EDE7DC" stroke-width="14" stroke-linecap="round"/>
      <path d="M620 170 L645 480 L595 740" stroke="#B22D3C" stroke-width="16" fill="none"/>
      <path d="M645 480 L710 740" stroke="#B22D3C" stroke-width="13" fill="none"/>
      <path d="M695 170 L680 520 L680 740" stroke="#D9A441" stroke-width="12" fill="none"/>
      <path d="M405 180 C445 360, 560 440, 770 210" stroke="#2D5A88" stroke-width="14" fill="none" opacity="0.85"/>
    `,
  },
  {
    key: 'plate_rotator_cuff',
    title: 'Plate III · Scapular Region & Rotator Cuff',
    topicKey: 'brachial',
    ownerOrSource: 'Loom Academia Teaching Atlas — Plate III (Shoulder)',
    licence: 'CC-BY-NC 4.0 Institutional Teaching Asset',
    attribution: 'Department of Human Anatomy Teaching Archive',
    pins: [
      { label: '1', x: 0.41, y: 0.31 },
      { label: '2', x: 0.45, y: 0.56 },
      { label: '3', x: 0.67, y: 0.48 },
    ],
    svgBody: `
      <path d="M220 220 L580 260 L540 690 L260 460 Z" fill="#E6DCCB" stroke="#7A6B57" stroke-width="4"/>
      <rect x="260" y="345" width="350" height="28" rx="10" fill="#D5C8B3" stroke="#7A6B57" stroke-width="3"/>
      <circle cx="720" cy="400" r="88" fill="#E6DCCB" stroke="#7A6B57" stroke-width="4"/>
      <rect x="665" y="475" width="110" height="310" rx="22" fill="#E6DCCB" stroke="#7A6B57" stroke-width="4"/>
      <path d="M300 260 C430 250, 590 290, 690 330" fill="#B85358" opacity="0.85" stroke="#78282D" stroke-width="3"/>
      <path d="M300 410 C450 400, 590 430, 680 415 L635 580 L340 530 Z" fill="#C4656A" opacity="0.82" stroke="#78282D" stroke-width="3"/>
      <path d="M770 430 C820 430, 825 530, 775 560" stroke="#D9A441" stroke-width="13" fill="none"/>
      <path d="M620 495 L790 495" stroke="#B22D3C" stroke-width="11" fill="none"/>
    `,
  },
  {
    key: 'plate_carpal_tunnel',
    title: 'Plate IV · Distal Forearm & Carpal Tunnel',
    topicKey: 'forearm',
    ownerOrSource: 'Loom Academia Teaching Atlas — Plate IV (Wrist & Carpus)',
    licence: 'CC-BY-NC 4.0 Institutional Teaching Asset',
    attribution: 'Department of Human Anatomy Teaching Archive',
    pins: [
      { label: '1', x: 0.50, y: 0.36 },
      { label: '2', x: 0.50, y: 0.49 },
      { label: '3', x: 0.72, y: 0.52 },
    ],
    svgBody: `
      <ellipse cx="600" cy="480" rx="290" ry="175" fill="#F2E9DB" stroke="#8C7B65" stroke-width="4"/>
      <path d="M355 510 C420 610, 780 610, 845 510 L795 445 C730 520, 470 520, 405 445 Z" fill="#E0D3BE" stroke="#7A6B57" stroke-width="4"/>
      <path d="M395 410 C500 365, 700 365, 805 410" stroke="#9CA3AF" stroke-width="24" fill="none" stroke-linecap="round"/>
      <circle cx="600" cy="435" r="24" fill="#D9A441" stroke="#8F6719" stroke-width="3"/>
      <circle cx="515" cy="470" r="18" fill="#EAE2D3" stroke="#8C7B65" stroke-width="3"/>
      <circle cx="565" cy="485" r="18" fill="#EAE2D3" stroke="#8C7B65" stroke-width="3"/>
      <circle cx="635" cy="485" r="18" fill="#EAE2D3" stroke="#8C7B65" stroke-width="3"/>
      <circle cx="685" cy="470" r="18" fill="#EAE2D3" stroke="#8C7B65" stroke-width="3"/>
      <circle cx="835" cy="450" r="20" fill="#B22D3C"/>
      <circle cx="868" cy="468" r="16" fill="#D9A441"/>
    `,
  },
  {
    key: 'plate_palmar_hand',
    title: 'Plate V · Palmar Compartment & Arterial Arches',
    topicKey: 'forearm',
    ownerOrSource: 'Loom Academia Teaching Atlas — Plate V (Hand)',
    licence: 'CC-BY-NC 4.0 Institutional Teaching Asset',
    attribution: 'Department of Human Anatomy Teaching Archive',
    pins: [
      { label: '1', x: 0.36, y: 0.56 },
      { label: '2', x: 0.54, y: 0.45 },
      { label: '3', x: 0.68, y: 0.54 },
    ],
    svgBody: `
      <path d="M430 760 L400 500 L310 380 L355 340 L440 440 L455 180 L505 180 L515 410 L540 150 L595 150 L595 405 L635 170 L685 175 L665 420 L715 245 L760 260 L715 510 L690 760 Z" fill="#EFE5D5" stroke="#8C7B65" stroke-width="4"/>
      <ellipse cx="445" cy="590" rx="58" ry="110" fill="#C4656A" opacity="0.8"/>
      <ellipse cx="660" cy="600" rx="42" ry="95" fill="#C4656A" opacity="0.8"/>
      <path d="M670 740 L670 500 C650 430, 520 420, 460 470" stroke="#B22D3C" stroke-width="14" fill="none" stroke-linecap="round"/>
      <path d="M445 740 L445 530 C490 505, 600 505, 650 535" stroke="#991B1B" stroke-width="10" fill="none" stroke-dasharray="10 6"/>
      <path d="M560 740 L560 510 L495 360" stroke="#D9A441" stroke-width="9" fill="none"/>
      <path d="M685 740 L685 520 L675 350" stroke="#D9A441" stroke-width="9" fill="none"/>
    `,
  },
  {
    key: 'plate_anterior_heart',
    title: 'Plate VI · Anterior Heart & Coronary Vessels',
    topicKey: 'heart',
    ownerOrSource: 'Loom Academia Teaching Atlas — Plate VI (Cardiovascular)',
    licence: 'CC-BY-NC 4.0 Institutional Teaching Asset',
    attribution: 'Department of Human Anatomy Teaching Archive',
    pins: [
      { label: '1', x: 0.48, y: 0.25 },
      { label: '2', x: 0.56, y: 0.52 },
      { label: '3', x: 0.37, y: 0.44 },
    ],
    svgBody: `
      <path d="M420 260 L420 120 M420 260 C420 160, 560 150, 580 260" stroke="#2D5A88" stroke-width="46" fill="none" stroke-linecap="round"/>
      <path d="M530 280 C530 140, 650 130, 670 250" stroke="#B22D3C" stroke-width="48" fill="none" stroke-linecap="round"/>
      <path d="M570 300 C510 210, 410 220, 360 240" stroke="#4D7CAE" stroke-width="34" fill="none" stroke-linecap="round"/>
      <path d="M390 360 C350 520, 460 740, 690 730 C760 660, 740 430, 630 330 Z" fill="#A93840" stroke="#6B1D23" stroke-width="5"/>
      <ellipse cx="425" cy="400" rx="52" ry="72" fill="#8E2A32" stroke="#6B1D23" stroke-width="4"/>
      <path d="M620 340 L670 500 L690 690" stroke="#E11D48" stroke-width="11" fill="none" stroke-linecap="round"/>
      <path d="M475 390 C465 510, 480 610, 535 675" stroke="#E11D48" stroke-width="10" fill="none" stroke-linecap="round"/>
    `,
  },
  {
    key: 'plate_posterior_heart',
    title: 'Plate VII · Heart Valves & Great Vessel Roots',
    topicKey: 'heart',
    ownerOrSource: 'Loom Academia Teaching Atlas — Plate VII (Cardiac Valves)',
    licence: 'CC-BY-NC 4.0 Institutional Teaching Asset',
    attribution: 'Department of Human Anatomy Teaching Archive',
    pins: [
      { label: '1', x: 0.50, y: 0.42 },
      { label: '2', x: 0.37, y: 0.56 },
      { label: '3', x: 0.65, y: 0.56 },
    ],
    svgBody: `
      <ellipse cx="600" cy="480" rx="270" ry="230" fill="#B54950" stroke="#6B1D23" stroke-width="5"/>
      <circle cx="600" cy="390" r="68" fill="#FAF7F0" stroke="#6B1D23" stroke-width="5"/>
      <path d="M600 322 L600 390 M540 422 L600 390 M660 422 L600 390" stroke="#991B1B" stroke-width="4"/>
      <circle cx="520" cy="260" r="56" fill="#EDF2F7" stroke="#2D5A88" stroke-width="5"/>
      <ellipse cx="445" cy="515" rx="84" ry="72" fill="#FAF7F0" stroke="#6B1D23" stroke-width="5"/>
      <path d="M365 515 C420 490, 470 540, 525 515" stroke="#6B1D23" stroke-width="4" fill="none"/>
      <ellipse cx="755" cy="515" rx="92" ry="78" fill="#FAF7F0" stroke="#2D5A88" stroke-width="5"/>
      <path d="M755 437 L755 515 M675 555 L755 515 M835 555 L755 515" stroke="#2D5A88" stroke-width="4"/>
    `,
  },
  {
    key: 'plate_mediastinum',
    title: 'Plate VIII · Superior Mediastinum & Aortic Arch',
    topicKey: 'heart',
    ownerOrSource: 'Loom Academia Teaching Atlas — Plate VIII (Mediastinum)',
    licence: 'CC-BY-NC 4.0 Institutional Teaching Asset',
    attribution: 'Department of Human Anatomy Teaching Archive',
    pins: [
      { label: '1', x: 0.49, y: 0.30 },
      { label: '2', x: 0.35, y: 0.45 },
      { label: '3', x: 0.62, y: 0.46 },
    ],
    svgBody: `
      <rect x="545" y="140" width="80" height="360" rx="18" fill="#E5E7EB" stroke="#6B7280" stroke-width="4"/>
      <path d="M585 500 L470 650 M585 500 L710 650" stroke="#9CA3AF" stroke-width="36" stroke-linecap="round"/>
      <path d="M560 560 C560 320, 680 300, 710 470 L710 740" stroke="#B22D3C" stroke-width="44" fill="none" stroke-linecap="round"/>
      <path d="M565 340 L520 150 M615 320 L615 150 M660 335 L695 150" stroke="#B22D3C" stroke-width="18" fill="none" stroke-linecap="round"/>
      <path d="M410 150 L440 310 L440 620" stroke="#2D5A88" stroke-width="32" fill="none" stroke-linecap="round"/>
      <path d="M720 150 L440 270" stroke="#2D5A88" stroke-width="28" fill="none" stroke-linecap="round"/>
      <path d="M390 150 L390 660" stroke="#D9A441" stroke-width="8" fill="none"/>
      <path d="M745 150 L745 480 C745 530, 650 510, 645 430 L645 180" stroke="#D9A441" stroke-width="8" fill="none"/>
    `,
  },
  {
    key: 'plate_lung_hilum',
    title: 'Plate IX · Medial Surface & Hilum of Lung',
    topicKey: 'lungs',
    ownerOrSource: 'Loom Academia Teaching Atlas — Plate IX (Respiratory)',
    licence: 'CC-BY-NC 4.0 Institutional Teaching Asset',
    attribution: 'Department of Human Anatomy Teaching Archive',
    pins: [
      { label: '1', x: 0.49, y: 0.42 },
      { label: '2', x: 0.56, y: 0.50 },
      { label: '3', x: 0.50, y: 0.62 },
    ],
    svgBody: `
      <path d="M600 160 C430 170, 310 340, 300 580 C295 700, 390 760, 560 755 C740 750, 860 680, 840 490 C820 290, 720 155, 600 160 Z" fill="#D89CA4" stroke="#8C4953" stroke-width="5"/>
      <ellipse cx="595" cy="470" rx="115" ry="155" fill="#FAF7F0" stroke="#8C4953" stroke-width="4"/>
      <circle cx="585" cy="390" r="34" fill="#2D5A88" stroke="#1E3A5F" stroke-width="4"/>
      <circle cx="655" cy="455" r="36" fill="#D1D5DB" stroke="#4B5563" stroke-width="5"/>
      <circle cx="595" cy="545" r="28" fill="#B22D3C" stroke="#781822" stroke-width="4"/>
      <circle cx="535" cy="475" r="26" fill="#B22D3C" stroke="#781822" stroke-width="4"/>
      <path d="M595 625 L595 735" stroke="#8C4953" stroke-width="8"/>
    `,
  },
  {
    key: 'plate_intercostal_space',
    title: 'Plate X · Thoracic Wall & Intercostal Space',
    topicKey: 'thorax_wall',
    ownerOrSource: 'Loom Academia Teaching Atlas — Plate X (Thoracic Wall)',
    licence: 'CC-BY-NC 4.0 Institutional Teaching Asset',
    attribution: 'Department of Human Anatomy Teaching Archive',
    pins: [
      { label: '1', x: 0.45, y: 0.36 },
      { label: '2', x: 0.45, y: 0.44 },
      { label: '3', x: 0.45, y: 0.52 },
    ],
    svgBody: `
      <rect x="260" y="180" width="680" height="120" rx="34" fill="#E8DFCE" stroke="#7A6B57" stroke-width="4"/>
      <rect x="260" y="540" width="680" height="120" rx="34" fill="#E8DFCE" stroke="#7A6B57" stroke-width="4"/>
      <rect x="280" y="300" width="640" height="240" fill="#CE797D" opacity="0.45"/>
      <path d="M270 326 L930 326" stroke="#2D5A88" stroke-width="24" stroke-linecap="round"/>
      <path d="M270 392 L930 392" stroke="#B22D3C" stroke-width="20" stroke-linecap="round"/>
      <path d="M270 462 L930 462" stroke="#D9A441" stroke-width="15" stroke-linecap="round"/>
      <path d="M330 300 L430 540 M470 300 L570 540 M610 300 L710 540 M750 300 L850 540" stroke="#9E4246" stroke-width="6" opacity="0.5"/>
    `,
  },
];

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildPlateSvg(spec: DemoAtlasPlateSpec): string {
  return `
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900">
  <rect width="1200" height="900" fill="#FAF7F0"/>
  <rect x="24" y="24" width="1152" height="852" fill="none" stroke="#D8CEBC" stroke-width="3"/>
  <text x="56" y="74" font-family="Georgia, serif" font-size="28" font-weight="700" fill="#14284B">${escapeXml(spec.title)}</text>
  <line x1="56" y1="94" x2="1144" y2="94" stroke="#B08D3C" stroke-width="2" opacity="0.6"/>
  ${spec.svgBody}
</svg>`.trim();
}

export interface SeededImageDescriptor extends ProcessedImageResult {
  key: string;
  title: string;
  topicKey: DemoAtlasPlateSpec['topicKey'];
  ownerOrSource: string;
  licence: string;
  attribution: string;
  pins: Array<{ label: string; x: number; y: number }>;
}

export async function generateAndStoreDemoAtlasImages(): Promise<SeededImageDescriptor[]> {
  const results: SeededImageDescriptor[] = [];
  for (const spec of DEMO_ATLAS_PLATES) {
    const svg = buildPlateSvg(spec);
    const pngBuffer = await sharp(Buffer.from(svg, 'utf8')).png().toBuffer();
    const processed = await processAndStoreImage(pngBuffer);
    results.push({
      ...processed,
      key: spec.key,
      title: spec.title,
      topicKey: spec.topicKey,
      ownerOrSource: spec.ownerOrSource,
      licence: spec.licence,
      attribution: spec.attribution,
      pins: spec.pins,
    });
  }
  return results;
}

const restoreInFlight = new Map<string, Promise<boolean>>();

function findMatchingDemoPlateSpec(imgDoc: Record<string, unknown>): DemoAtlasPlateSpec | null {
  const rights = (imgDoc.rights as Record<string, unknown> | undefined) ?? {};
  const owner = String(rights.ownerOrSource ?? '').trim().toLowerCase();
  if (!owner) return null;

  for (const spec of DEMO_ATLAS_PLATES) {
    if (
      owner === spec.ownerOrSource.toLowerCase() ||
      owner === spec.title.toLowerCase() ||
      owner.includes(spec.title.toLowerCase()) ||
      owner.includes(spec.ownerOrSource.toLowerCase())
    ) {
      return spec;
    }
  }
  return null;
}

export async function restoreDemoAtlasImageIfMissing(
  imageId: string,
  imgDoc: Record<string, unknown> | null | undefined
): Promise<boolean> {
  if (!imgDoc || !/^[a-zA-Z0-9_-]{1,128}$/.test(imageId)) return false;
  const spec = findMatchingDemoPlateSpec(imgDoc);
  if (!spec) return false;

  const existing = restoreInFlight.get(imageId);
  if (existing) return existing;

  const run = (async () => {
    try {
      const svg = buildPlateSvg(spec);
      const pngBuffer = await sharp(Buffer.from(svg, 'utf8')).png().toBuffer();
      await processAndStoreImage(pngBuffer, imageId);
      return true;
    } catch {
      return false;
    } finally {
      restoreInFlight.delete(imageId);
    }
  })();

  restoreInFlight.set(imageId, run);
  return run;
}

