export function Icon({ name }: { name: 'library' | 'analysis' | 'practice' | 'method' | 'settings' }) {
  const common = {
    width: 16,
    height: 16,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  switch (name) {
    case 'library':
      return (
        <svg {...common}>
          <path d="M2.5 3.2c1.1-.5 2.4-.7 3.6-.4.9.2 1.7.7 2.4 1.3.7-.6 1.5-1.1 2.4-1.3 1.2-.3 2.5-.1 3.6.4v9.3c-1.1-.5-2.4-.7-3.6-.4-.9.2-1.7.7-2.4 1.3-.7-.6-1.5-1.1-2.4-1.3-1.2-.3-2.5-.1-3.6.4z" />
          <path d="M8.5 4.1v9.4" />
        </svg>
      );
    case 'analysis':
      return (
        <svg {...common}>
          <circle cx="4" cy="4" r="1.6" />
          <circle cx="12" cy="5.5" r="1.6" />
          <circle cx="6.5" cy="12" r="1.6" />
          <path d="M5.4 4.4 10.4 5.3M4.6 5.4l1.4 5.1M10.9 6.9l-3.2 3.8" />
        </svg>
      );
    case 'practice':
      return (
        <svg {...common}>
          <path d="M3 13l1-3.2 6.6-6.6a1.4 1.4 0 0 1 2 2L6 11.8z" />
          <path d="M9.6 4.4l2 2" />
        </svg>
      );
    case 'method':
      return (
        <svg {...common}>
          <path d="M8 2.5l5.5 2.8L8 8.1 2.5 5.3z" />
          <path d="M2.5 8.5 8 11.3l5.5-2.8M2.5 11.4 8 14.2l5.5-2.8" />
        </svg>
      );
    case 'settings':
      return (
        <svg {...common}>
          <path d="M2.5 5h11M2.5 11h11" />
          <circle cx="6" cy="5" r="1.5" fill="var(--bg-panel)" />
          <circle cx="10.5" cy="11" r="1.5" fill="var(--bg-panel)" />
        </svg>
      );
    default:
      return null;
  }
}
