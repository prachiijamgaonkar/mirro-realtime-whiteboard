import React from 'react';

/** Small inline line icons (24x24), so the UI looks the same on every OS instead of relying on emoji. */
const PATHS = {
  select: 'M5 3l14 8-6 1.5L10 19z',
  hand: 'M8 12V6a1.5 1.5 0 013 0v5V4.5a1.5 1.5 0 013 0V11V6a1.5 1.5 0 013 0v8c0 4-2.5 7-6 7-2.500 0-4-1-5.500-3.500L3.500 14c-.800-1.500 1-2.800 2.200-1.500L8 15',
  sticky: 'M5 4h14v10l-5 6H5zM14 20v-6h5',
  rect: 'M4 6h16v12H4z',
  ellipse: 'M12 5c5 0 8 3 8 7s-3 7-8 7-8-3-8-7 3-7 8-7z',
  text: 'M5 6V5h14v1M12 5v14M9 19h6',
  connector: 'M5 18L19 6M12 6h7v7',
  frame: 'M7 3v18M17 3v18M3 7h18M3 17h18',
  mic: 'M12 3a3 3 0 00-3 3v5a3 3 0 006 0V6a3 3 0 00-3-3zM6 11a6 6 0 0012 0M12 17v4',
  comment: 'M4 5h16v11H10l-5 4v-4H4z',
  undo: 'M9 7L4 12l5 5M4 12h10a6 6 0 016 6',
  redo: 'M15 7l5 5-5 5M20 12H10a6 6 0 00-6 6',
  bell: 'M6 16V11a6 6 0 0112 0v5l2 2H4zM10 21h4',
  sparkle: 'M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z',
  download: 'M12 4v11M7 11l5 5 5-5M5 20h14',
  history: 'M4 12a8 8 0 108-8 8 8 0 00-7 4M4 4v4h4M12 8v4l3 2',
  share: 'M8.500 13.500l7 4M15.500 6.500l-7 4M6 15a3 3 0 100-6 3 3 0 000 6zM18 8a3 3 0 100-6 3 3 0 000 6zM18 22a3 3 0 100-6 3 3 0 000 6z',
  back: 'M15 5l-7 7 7 7',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
  edit: 'M4 20l4-1L19 8l-3-3L5 16zM14 7l3 3',
  close: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  users: 'M9 11a3.500 3.500 0 100-7 3.500 3.500 0 000 7zM3 20c0-3.500 2.500-6 6-6s6 2.500 6 6M16 4.500a3.500 3.500 0 010 6.500M18 14.500c2 .800 3 2.800 3 5.500',
} as const;

export type IconName = keyof typeof PATHS;

export const Icon = ({ name, size = 20 }: { name: IconName; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={PATHS[name]} />
  </svg>
);

export const Logo = ({ size = 32 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
    <rect width="32" height="32" rx="9" fill="#4f46e5" />
    <path d="M8 23V10l8 8 8-8v13" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
