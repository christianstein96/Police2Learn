// Inline SVG icons (stroke = currentColor). Decorative: aria-hidden; the control carries the name.
type P = { size?: number };
const base = (size: number) => ({
  width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
  strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true, focusable: false,
});

export const GearIcon = ({ size = 24 }: P) => (
  <svg {...base(size)}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
);
export const ToolsIcon = ({ size = 24 }: P) => (
  <svg {...base(size)}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M8 14h3M8 17h6" /></svg>
);
export const FlameIcon = ({ size = 24 }: P) => (
  <svg {...base(size)}><path d="M12 22c4 0 7-2.7 7-6.6 0-3.2-2-5.6-3.6-7.4-.4 1.9-1.5 3-2.6 3.4.3-3.2-1.2-6.2-4-8.4.2 3.1-1.6 5.2-3 7A7.6 7.6 0 0 0 5 15.4C5 19.3 8 22 12 22z" /></svg>
);
export const FlagIcon = ({ size = 18 }: P) => (
  <svg {...base(size)}><path d="M5 21V4M5 4h11l-2 4 2 4H5" /></svg>
);
export const CheckIcon = ({ size = 22 }: P) => (
  <svg {...base(size)}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
);
export const CrossIcon = ({ size = 22 }: P) => (
  <svg {...base(size)}><path d="M6 6l12 12M18 6L6 18" /></svg>
);
export const ClockIcon = ({ size = 18 }: P) => (
  <svg {...base(size)}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
);
export const TurnIcon = ({ size = 18 }: P) => (
  <svg {...base(size)}><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.5 6.2L3 16M3 21v-5h5" /></svg>
);
export const PlayIcon = ({ size = 22 }: P) => (
  <svg {...base(size)}><path d="M8 5.5v13l10.5-6.5z" fill="currentColor" /></svg>
);
export const ArrowLeftIcon = ({ size = 20 }: P) => (
  <svg {...base(size)}><path d="M15 18l-6-6 6-6" /></svg>
);
/** Neutral brand mark: a paragraph sign on an index card (no emblem). */
export const BrandMark = ({ size = 28 }: P) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
    <rect x="3" y="6" width="26" height="20" rx="4" fill="currentColor" opacity=".18" />
    <rect x="6" y="3" width="20" height="26" rx="4" fill="none" stroke="currentColor" strokeWidth="2" />
    <text x="16" y="21.5" textAnchor="middle" fontSize="15" fontWeight="700" fill="currentColor" fontFamily="system-ui, sans-serif">§</text>
  </svg>
);
