const paths = {
  home: 'M2 11L12 3 22 11M5 9V21H10V14H14V21H19V9',
  library: 'M12 6Q7 3 2 5V20Q7 18 12 21Q17 18 22 20V5Q17 3 12 6V21',
  practice: 'M3 21L4 16 16 4Q18 2 20 4T20 8L8 20ZM14 6L18 10',
  method: 'M12 3L22 8 12 13 2 8ZM2 12L12 17 22 12M2 16L12 21 22 16',
  plan: 'M9 17C9 14 5 14 5 9A7 7 0 0 1 19 9C19 14 15 14 15 17ZM10 21H14M12 17V12L10 10M12 12L14 10',
  records: 'M3 11A9 9 0 1 1 5 18M3 5V11H9M12 7V12L16 14',
  settings: 'M3 7H6M11 7H21M3 17H13M18 17H21M6 7a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M13 17a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0',
  left: 'M15 5L8 12 15 19',
  right: 'M9 5L16 12 9 19',
  check: 'M4 12L10 18 20 6',
  sun: 'M12 2V4M12 20V22M2 12H4M20 12H22M5 5L6.5 6.5M17.5 17.5L19 19M5 19L6.5 17.5M17.5 6.5L19 5M7 12a5 5 0 1 0 10 0a5 5 0 1 0-10 0',
  moon: 'M21 14A9 9 0 0 1 10 3A9 9 0 1 0 21 14Z',
  search: 'M17 10A7 7 0 1 1 3 10A7 7 0 1 1 17 10ZM15 15L21 21',
  import: 'M12 3V15M7 10L12 15 17 10M3 14V20H21V14',
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg className="ui-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}
