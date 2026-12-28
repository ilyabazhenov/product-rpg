/** Line icons: 16px grid, 1.5px stroke, round caps, colour from currentColor. */
const PATHS = {
  plus: 'M8 3v10M3 8h10',
  home: 'M2.75 13.5V6.25L8 2.5l5.25 3.75v7.25M6.25 13.5V9.75h3.5v3.75',
  check: 'M3 8.5l3 3 7-7',
  minus: 'M4 8h8',
  /** Дело, которое ещё не сделано. */
  todo: 'M8 2.75a5.25 5.25 0 1 0 0 10.5a5.25 5.25 0 1 0 0-10.5z',
  x: 'M4 4l8 8M12 4l-8 8',
  question: 'M5.5 5.75a2.5 2.5 0 1 1 3.4 2.33c-.55.22-.9.7-.9 1.29v.63M8 12.5h.01',
  chevronRight: 'M6 3.5L10.5 8 6 12.5',
  chevronLeft: 'M10 3.5L5.5 8 10 12.5',
  chevronDown: 'M3.5 6L8 10.5 12.5 6',
  chevronUp: 'M3.5 10L8 5.5 12.5 10',
  arrowUp: 'M8 13V3M3.5 7.5L8 3l4.5 4.5',
  arrowDown: 'M8 3v10M3.5 8.5L8 13l4.5-4.5',
  /** Filled, see FILLED: an outlined square reads as an empty checkbox. */
  stop: 'M4.25 4.25h7.5v7.5h-7.5z',
  doc: 'M4 1.75h5l3 3v9.5H4zM9 1.75v3h3M6 8.5h4M6 11h4',
  sheet: 'M2.5 2.5h11v11h-11zM2.5 6.5h11M2.5 10h11M6.5 2.5v11',
  slides: 'M2 2.75h12v8.5H2zM8 11.25v2.5M5.5 13.75h5',
  folder: 'M1.75 3.75h4l1.5 1.5h7v7.5H1.75z',
  paperclip: 'M10.5 5.5l-4.25 4.25a1.25 1.25 0 0 0 1.75 1.75l4.5-4.5a2.5 2.5 0 0 0-3.5-3.5L4.5 8a3.75 3.75 0 0 0 5.3 5.3l3.2-3.2',
  search: 'M7 2.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9zM10.5 10.5l3 3',
  theme: 'M13.5 9.6A5.75 5.75 0 1 1 6.4 2.5a4.6 4.6 0 0 0 7.1 7.1z',
  globe: 'M8 1.75a6.25 6.25 0 1 0 0 12.5a6.25 6.25 0 1 0 0-12.5zM1.75 8h12.5M8 1.75c2.2 2 2.2 10.5 0 12.5M8 1.75c-2.2 2-2.2 10.5 0 12.5',
  calendar: 'M2.5 3.5h11v10h-11zM2.5 6.5h11M5.5 2v3M10.5 2v3',
  mail: 'M2 3.5h12v9H2zM2 4l6 5 6-5',
  sparkle: 'M8 1.5l1.6 4.9L14.5 8l-4.9 1.6L8 14.5l-1.6-4.9L1.5 8l4.9-1.6z',
  list: 'M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01',
  sliders: 'M2.5 4.5h11M2.5 11.5h11M5.5 3v3M10.5 10v3',
  /** Settings. */
  gear: 'M6.79 3.15L7.1 1.56h1.8l.31 1.59A5 5 0 0 1 10.58 3.71l1.33-.9 1.28 1.28-.9 1.33A5 5 0 0 1 12.85 6.79l1.59.31v1.8l-1.59.31A5 5 0 0 1 12.29 10.58l.9 1.33-1.28 1.28-1.33-.9A5 5 0 0 1 9.21 12.85l-.31 1.59H7.1l-.31-1.59A5 5 0 0 1 5.42 12.29l-1.33.9-1.28-1.28.9-1.33A5 5 0 0 1 3.15 9.21l-1.59-.31V7.1l1.59-.31A5 5 0 0 1 3.71 5.42l-.9-1.33 1.28-1.28 1.33.9A5 5 0 0 1 6.79 3.15zM8 6a2 2 0 1 0 0 4a2 2 0 1 0 0-4z',
  pencil: 'M10.5 2.5l3 3-8 8H2.5v-3z',
  more: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  copy: 'M5.5 5.5h7v8h-7zM3.5 10.5v-8h7',
  share: 'M8 1.75v8.5M5 4.5l3-3 3 3M5.75 6.75H3.5v7h9v-7h-2.25',
  branch: 'M4.5 2v12M11.5 5.5v.5c0 3-7 2.5-7 5.5M11.5 2.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3z',
  refresh: 'M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3',
  repeat: 'M2.5 7.5V7A2.5 2.5 0 0 1 5 4.5h8.5M11 2l2.5 2.5L11 7M13.5 8.5V9A2.5 2.5 0 0 1 11 11.5H2.5M5 9l-2.5 2.5L5 14',
  menu: 'M2.5 4h11M2.5 8h11M2.5 12h11',
  sidebar: 'M2.5 2.5h11v11h-11zM6.5 2.5v11',
  trash: 'M2.5 4.5h11M6.5 4.5V2.75h3V4.5M4 4.5l.6 9h6.8l.6-9',
  alert: 'M8 2l6.5 11.5h-13zM8 6.5v3M8 11.5h.01',
  undo: 'M5.5 3.5L2.5 6.5l3 3M2.5 6.5h7a3.5 3.5 0 0 1 0 7H7',
  calc: 'M3 2.5h10v11H3zM5.5 5h5M5.5 8h.01M8 8h.01M10.5 8h.01M5.5 10.5h.01M8 10.5h.01M10.5 10.5h.01',
  image: 'M2.5 2.5h11v11h-11zM2.5 11l3.5-3.5 3 3 2-2 2.5 2.5M10.25 5.75h.01',
  eye: 'M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM8 6a2 2 0 1 0 0 4a2 2 0 1 0 0-4z',
  eyeOff: 'M2 2l12 12M6.6 3.7A6.6 6.6 0 0 1 8 3.5c4 0 6.5 4.5 6.5 4.5a11 11 0 0 1-1.9 2.4M10.1 11.9A6 6 0 0 1 8 12.5c-4 0-6.5-4.5-6.5-4.5a11.4 11.4 0 0 1 2.6-3.1M6.6 6.6a2 2 0 0 0 2.8 2.8',
  info: 'M8 1.75a6.25 6.25 0 1 0 0 12.5a6.25 6.25 0 1 0 0-12.5zM8 7.25v3.75M8 5h.01',
  external: 'M9 2.5h4.5V7M13.5 2.5L7.5 8.5M11.5 9.5v4h-9v-9h4',
  plug: 'M6 1.75v3M10 1.75v3M4.25 4.75h7.5v2.5a3.75 3.75 0 0 1-7.5 0zM8 11v3.25',
  book: 'M2.5 3h3.5A2 2 0 0 1 8 5v8.5a1.5 1.5 0 0 0-1.5-1.5h-4zM13.5 3H10a2 2 0 0 0-2 2v8.5a1.5 1.5 0 0 1 1.5-1.5h4z',
  table: 'M2.5 2.5h11v11h-11zM2.5 6h11M2.5 9.75h11M7 6v7.5',
  rule: 'M3 2.5h10v11H3zM5.5 5.5h5M5.5 8h5M5.5 10.5h3',
  bars: 'M2 13.5h12M4 13.5v-4M8 13.5v-10M12 13.5V7',
  chat: 'M2.5 3.5h11v7.5H7l-3 2.5V11H2.5z',
  swap: 'M3 5.5h9.5M10 3l2.5 2.5L10 8M13 10.5H3.5M6 8l-2.5 2.5L6 13',
  upload: 'M8 10.5V2.5M4.5 6L8 2.5 11.5 6M2.5 10.5v3h11v-3',
  download: 'M8 2.5v8M4.5 7L8 10.5 11.5 7M2.5 10.5v3h11v-3',
  video: 'M1.75 4.25h8.5v7.5h-8.5zM10.25 7l4-2.25v6.5l-4-2.25',
  flag: 'M3.5 14V2.5M3.5 2.75h8.5l-1.75 3 1.75 3H3.5',
  archive: 'M2 3h12v3H2zM3 6v7.5h10V6M6.5 9h3',
  reply: 'M6.5 3.5L2.5 7.5l4 4M2.5 7.5h6.5a4.5 4.5 0 0 1 4.5 4.5v.5',
  forward: 'M9.5 3.5l4 4-4 4M13.5 7.5H7a4.5 4.5 0 0 0-4.5 4.5v.5',
  clock: 'M8 1.75a6.25 6.25 0 1 0 0 12.5a6.25 6.25 0 1 0 0-12.5zM8 4.5V8l2.5 1.5',
  send: 'M14 2L7 9M14 2l-4.5 12L7 9 2 6.5z',
  people: 'M6 7.5a2.5 2.5 0 1 0 0-5a2.5 2.5 0 1 0 0 5zM1.5 13.5c0-2.5 2-4.25 4.5-4.25s4.5 1.75 4.5 4.25M10.5 2.75a2.5 2.5 0 0 1 0 4.5M12 9.5c1.6.5 2.5 2 2.5 4',
  star: 'M8 2l1.8 3.8 4.2.5-3.1 2.9.8 4.1L8 11.3l-3.7 2 .8-4.1L2 6.3l4.2-.5z',
  pin: 'M8 10.5v4M5.25 2h5.5M6 2v4.25L3.75 8.75v1.75h8.5V8.75L10 6.25V2',
  unpin: 'M8 10.5v4M5.25 2h5.5M10 2v4.25l2.25 2.5v1.75H8M6 2v4.25L3.75 8.75v1.75H6M2 2l12 12',
  briefcase: 'M1.75 5h12.5v8.25H1.75zM5.5 5V3h5v2M1.75 8.5h12.5',
  task: 'M3.5 2.5h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zM5.25 8.25l1.9 1.9 3.6-3.9',
  board: 'M2.5 2.5h3v11h-3zM6.5 2.5h3v7.5h-3zM10.5 2.5h3v5h-3z',
  cloud: 'M4.5 12.5h7a3 3 0 0 0 .4-5.97A4 4 0 0 0 4.2 7.1a2.75 2.75 0 0 0 .3 5.4z',
  map: 'M6 2.5L2 4v9.5l4-1.5 4 1.5 4-1.5V2.5L10 4zM6 2.5V12M10 4v9.5',
  /** A meeting record. */
  wave: 'M2.25 7v2M4.75 5v6M7.25 2.5v11M9.75 4.75v6.5M12.25 6.25v3.5',
  /** A skill (docs/skills.md). */
  bolt: 'M9 1.75L3.5 9h4l-1 5.25L12.5 7h-4z',
  /** Show on the whole screen. */
  expand: 'M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10',
} as const;

export type IconName = keyof typeof PATHS;

/** Icons drawn as a solid shape. */
const FILLED: ReadonlySet<IconName> = new Set(['stop']);

interface IconProps {
  name: IconName;
  size?: number;
  /** Accessible name; without it the icon is decorative. */
  label?: string;
  className?: string;
  /** Paints the stroke: a project's color. */
  color?: string;
}

export function Icon({ name, size = 16, label, className, color }: IconProps) {
  const dotted = name === 'more';
  return (
    <svg
      className={className ? `hx-icon ${className}` : 'hx-icon'}
      style={color ? { color } : undefined}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill={FILLED.has(name) ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={dotted ? 2.25 : 1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
