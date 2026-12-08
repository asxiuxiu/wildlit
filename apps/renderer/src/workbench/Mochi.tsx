export function Mochi({ compact = false }: { compact?: boolean }) {
  return (
    <svg
      className={compact ? 'mochi mochi-compact' : 'mochi'}
      viewBox="0 0 160 160"
      fill="none"
      role="img"
      aria-label="墨团，安静陪伴"
    >
      <path d="M118 119q30-5 23-35-3-13-15-9" stroke="var(--mochi-body)" strokeWidth="13" strokeLinecap="round" />
      <path d="M36 70 40 32l25 16q14-7 29 0l25-16 4 38q12 15 7 38-7 32-51 32T29 108q-5-23 7-38z" fill="var(--mochi-body)" />
      <ellipse cx="79" cy="86" rx="43" ry="38" fill="var(--mochi-face)" />
      <path d="M42 117q37 18 75 0l-3 17q-35 18-69 0z" fill="var(--if-accent)" />
      <path d="M53 83q6 5 12 0M93 83q6 5 12 0" stroke="var(--if-text)" strokeWidth="3" strokeLinecap="round" />
      <path d="M75 99q5 5 10 0" stroke="var(--if-text)" strokeWidth="2.5" strokeLinecap="round" />
      <ellipse cx="48" cy="96" rx="7" ry="3.5" fill="var(--mochi-cheek)" opacity=".65" />
      <ellipse cx="110" cy="96" rx="7" ry="3.5" fill="var(--mochi-cheek)" opacity=".65" />
      <path d="M49 119q15-8 30 2 15-10 30-2v19q-15-7-30 2-15-9-30-2z" fill="var(--if-accent)" />
    </svg>
  );
}
