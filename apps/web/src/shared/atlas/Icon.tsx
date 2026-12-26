const paths = {
  filter:'M3 5h18l-7 8v6l-4 2v-8z',
  note:'M4 3h16v12l-6 6H4zM14 21v-6h6M8 8h8M8 12h4',
  out:'M12 17V3m-5 5 5-5 5 5M4 14v6h16v-6',
  world:'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M2 12h20M12 2q-9 10 0 20 9-10 0-20',
  map:'M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2zM9 3v16M15 5v16',
  star:'M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',
  save:'M5 3h14v18l-7-5-7 5z',
  time:'M3 12a9 9 0 1 0 3-7L3 8M3 3v5h5M12 7v5l3 2',
  imp:'M12 3v12m-5-5 5 5 5-5M4 14v6h16v-6',
  settings:'M4 6h7m5 0h4M4 12h2m5 0h9M4 18h9m5 0h2M11 6a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M6 12a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M13 18a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
  search:'M3 10a7 7 0 1 0 14 0 7 7 0 1 0-14 0M15 15l6 6',
  sun:'M7 12a5 5 0 1 0 10 0 5 5 0 1 0-10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  left:'M15 5l-7 7 7 7',
  right:'M9 5l7 7-7 7',
  down:'M5 9l7 7 7-7',
  up:'M5 15l7-7 7 7',
  check:'M4 12l5 5L20 6',
  cup:'M3 8h14v6a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5zM17 9h2a3 3 0 0 1 0 6h-2M7 3v2m5-2v2',
  food:'M5 3v6q3 5 6 0V3M8 3v18M18 21V3q-5 4-4 11h4',
  plus:'M12 4v16M4 12h16',
  minus:'M4 12h16',
  loc:'M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0M12 2v4m0 12v4M2 12h4m12 0h4M10 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  layers:'M2 8l10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5',
  x:'M5 5l14 14M19 5L5 19',
  grid:'M4 4h2v2H4zM11 4h2v2h-2zM18 4h2v2h-2zM4 11h2v2H4zM11 11h2v2h-2zM18 11h2v2h-2zM4 18h2v2H4zM11 18h2v2h-2zM18 18h2v2h-2z'}

export type IconName = keyof typeof paths
export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>
}
