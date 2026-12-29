function integrationMark(name) {
  const marks = {
    WordPress: `
      <circle cx="16" cy="16" r="15.5" fill="#21759B"/>
      <circle cx="16" cy="16" r="14.1" fill="none" stroke="#fff" stroke-width=".86"/>
      <g fill="#fff">
        <path d="M4.65 10.8c-.16-.4.07-.78.43-.76 1.95.13 4.04.12 6.12-.04.65-.05.71.88.08.97l-1.39.14 4.37 12.84 2.53-7.56-1.88-5.28-1.31-.14c-.67-.08-.59-1.02.06-.97 2.27.17 4.5.17 6.68 0 .65-.05.72.9.07.97l-1.38.14 4.28 12.52 1.19-3.96c.71-2.36.93-4.27-.6-6.67-.66-1.04-1.47-2.07-1.47-3.41 0-1.3.96-2.41 2.29-2.41 1.68 0 2.92 1.97 2.92 4.62 0 2.23-.7 4.33-1.56 6.76l-3.17 9.17-1.86.8-3.69-10.14-3.92 11.48-1.17-.24-6.35-18.43z"/>
      </g>`,
    HubSpot: `
      <g fill="#ff6b3b">
        <path d="M20.6 4.5v9.1M4.6 7.3l11.4 8.6M11.9 28.5l4.5-4.7" fill="none" stroke="#ff6b3b" stroke-width="2.7"/>
        <circle cx="20.6" cy="4.1" r="3.3"/>
        <circle cx="4.3" cy="7" r="3.45"/>
        <circle cx="11.8" cy="28.35" r="2.85"/>
        <circle cx="20.6" cy="19.35" r="6.35" fill="none" stroke="#ff6b3b" stroke-width="4.15"/>
      </g>
`,
    Salesforce: `
      <path fill="#00a1e0" d="M13.9 7.5C17.3 3.9 23.7 5.7 24.6 10C33.4 9.3 34.7 23 25.4 23.4C24.2 23.4 23.4 23.2 22.7 22.8C20.9 26.4 16.7 26.7 14.6 25.2C10.6 29.1 5.1 26.5 4.6 23C-1 21.6 -1.5 14.6 3.6 12C2.4 5.4 10.1 2.7 13.9 7.5Z"/>`,
    Slack: `
      <g fill="#36c5f0"><rect x=".8" y="8.8" width="14.4" height="6.4" rx="3.2"/><path d="M15.2 7.2H12a3.2 3.2 0 1 1 3.2-3.2z"/></g>
      <g fill="#2eb67d"><rect x="16.8" y=".8" width="6.4" height="14.4" rx="3.2"/><path d="M24.8 15.2V12a3.2 3.2 0 1 1 3.2 3.2z"/></g>
      <g fill="#ecb22e"><rect x="16.8" y="16.8" width="14.4" height="6.4" rx="3.2"/><path d="M16.8 24.8H20a3.2 3.2 0 1 1-3.2 3.2z"/></g>
      <g fill="#e01e5a"><rect x="8.8" y="16.8" width="6.4" height="14.4" rx="3.2"/><path d="M7.2 16.8V20A3.2 3.2 0 1 1 4 16.8z"/></g>`,
    'Google Sheets': `
      <path fill="#0f9d58" d="M7 1h12l8 8v20a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2Z"/>
      <path fill="#87ceac" d="M19 1v6a2 2 0 0 0 2 2h6Z"/>
      <path fill="#087a43" d="m19.6 8.4 7.4 7.4V9h-6Z"/>
      <path stroke="#fff" stroke-width="1.55" fill="none" d="M10 14h12v10H10zM10 17.3h12M10 20.7h12M15.1 14v10"/>`,
    Zapier: `
      <path d="M16 1v30M3 8.5l26 15M3 23.5l26-15" stroke="#ff4f00" stroke-width="6" fill="none"/>`,
  }
  return marks[name]
    ? `<svg class="integration-logo" aria-hidden="true" width="32" height="32" viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg">${marks[name]}</svg>`
    : ''
}
