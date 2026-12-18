const paths = {
  home: 'M3 11a3 3 0 0 1 1.1-2.3l6-4.9a3 3 0 0 1 3.8 0l6 4.9A3 3 0 0 1 21 11v7a3 3 0 0 1-3 3h-3v-6a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v6H6a3 3 0 0 1-3-3Z',
  library: 'M4 4h4a1 1 0 0 1 1 1v15H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM9 7h4v13H9M14 5l4-1 3.6 15-4 1zM3 8h6',
  chat: 'M8 19H6a3 3 0 0 1-3-3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v9a3 3 0 0 1-3 3h-5l-5 3zM8 9h8M8 13h5',
  newChat: 'M12 4H7a4 4 0 0 0-4 4v9a4 4 0 0 0 4 4h9a4 4 0 0 0 4-4v-5M10 11l8-8a2.1 2.1 0 0 1 3 3l-8 8-4 1z',
  folder: 'M3 9h18M3 7a3 3 0 0 1 3-3h4l3 2h5a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z',
  filter: 'M3 6h18M6 12h12M10 18h4',
  panelLeft: 'M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3ZM9 3v18',
  panelRight: 'M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3ZM15 3v18',
  more: 'M5 12h.1M12 12h.1M19 12h.1',
  chevronDown: 'M6 9l6 6 6-6',
  close: 'M6 6l12 12M6 18 18 6',
  bookmark: 'M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16l-6-4z',
  plus: 'M5 12h14M12 5v14',
  send: 'M12 20V4m-7 7 7-7 7 7',
  arrowDown: 'M12 4v16m-7-7 7 7 7-7',
  stop: 'M7 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z',
  reply: 'M10 5 3 12l7 7M3 12h10c5 0 8 2 8 7',
  copy: 'M11 8h7a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-7a3 3 0 0 1-3-3v-7a3 3 0 0 1 3-3ZM4 15a3 3 0 0 1-1-2V6a3 3 0 0 1 3-3h7a3 3 0 0 1 2 1',
  trash: 'M3 6h18M9 6V3h6v3M5.5 6l1 14a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1l1-14M10 10v7m4-7v7',
  sync: 'M3 4v6h6M21 20v-6h-6M4 10a8.2 8.2 0 0 1 14-4l2 2M20 14a8.2 8.2 0 0 1-14 4l-2-2',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 11v5M12 7.5v.2',
  privacy: 'm12 3 8 3v6c0 4-3 7-8 9-5-2-8-5-8-9V6zM9 12l2 2 4-4',
  data: 'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0v12a8 3 0 1 0 16 0V6M4 12a8 3 0 1 0 16 0',
  model: 'M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10',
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
      strokeWidth={name === 'more' ? 3.5 : 1.65} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} fill={name === 'stop' ? 'currentColor' : 'none'} />
    </svg>
  );
}
