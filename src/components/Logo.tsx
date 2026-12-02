export function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 256 256" aria-hidden>
      <defs>
        <linearGradient id="logo-tile" x1="0" y1="0" x2="0.35" y2="1">
          <stop offset="0" stopColor="#171326" />
          <stop offset="1" stopColor="#0a0a10" />
        </linearGradient>
      </defs>
      <rect width="256" height="256" rx="56" fill="url(#logo-tile)" />
      <rect x="36" y="146" width="48" height="59" rx="7" fill="#8c2981" />
      <rect x="104" y="101" width="48" height="104" rx="7" fill="#de4968" />
      <rect x="172" y="146" width="48" height="59" rx="7" fill="#fe9f6d" />
      <circle cx="198" cy="80" r="21" fill="#fb8761" />
      <circle cx="198" cy="80" r="12.5" fill="none" stroke="#fcfdbf" strokeWidth="3.5" />
    </svg>
  );
}
