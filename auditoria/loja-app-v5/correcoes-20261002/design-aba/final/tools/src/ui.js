/* ═══════════════ STATE + HELPERS + FIELD KIT + SAVE ENGINE (simulates StorefrontPanel's queue: dirty → saving → saved | error) ═══════════════ */
const clone = (o) => JSON.parse(JSON.stringify(o));
const S = {
  cfg: baseConfig(), saved: baseConfig(), w: baseWorld(), st: {}, drafts: {}, now: new Date(NOW0),
  ui: { area: "inicio", panel: null, tab: null, sub: null, subTab: null, confirm: null, pop: null, discard: false, notes: false, errNext: false, demo: "ready",
    pv: { screen: null, profile: "guest", theme: null, sim: null, accent: null }, mobileArea: null, mobilePv: false, couponFilter: "all", couponPage: 0, tablePage: 0, reviewPage: 0,
    clubGroup: "msg", lgpd: null, focal: null, welcomeStep: "popup", index: false, indexQ: "", indexArea: "inicio", indexPage: 0, dayEdit: null, hl: null },
};
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const brl = (c, z = true) => c == null ? "—" : (c === 0 && !z ? "R$ 0" : "R$ " + (c / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const brlShort = (c) => "R$ " + (c / 100).toLocaleString("pt-BR", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const hhmm = (d) => d instanceof Date ? String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0") : String(d ?? "");
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const DAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const DAYS_LONG = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const STORE_ORIGIN = "pedir.mawall.com.br/pedir/";

/* ── icons (lucide paths, the set apps/web already uses via lucide-react) ── */
const ICONS = {
  home: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  palette: '<circle cx="13.5" cy="6.5" r="1.2" fill="currentColor"/><circle cx="17.5" cy="10.5" r="1.2" fill="currentColor"/><circle cx="8.5" cy="7.5" r="1.2" fill="currentColor"/><circle cx="6.5" cy="12.5" r="1.2" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>',
  sparkles: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>',
  bike: '<circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/>',
  wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  ticket: '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2"/><path d="M13 17v2"/><path d="M13 11v2"/>',
  sliders: '<path d="M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>', check: '<path d="M20 6 9 17l-5-5"/>',
  right: '<path d="m9 18 6-6-6-6"/>', left: '<path d="m15 18-6-6 6-6"/>', down: '<path d="m6 9 6 6 6-6"/>', up: '<path d="m18 15-6-6-6 6"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  ext: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  qr: '<rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3M21 21v.01M12 7v3a2 2 0 0 1-2 2H7M3 12h.01M12 3h.01M12 16v.01M16 12h1M21 12v.01M12 21v-1"/>',
  pause: '<rect x="14" y="4" width="4" height="16" rx="1"/><rect x="6" y="4" width="4" height="16" rx="1"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  star: '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  pin: '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4M12 17h.01"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
  megaphone: '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
  calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  card: '<rect width="20" height="14" x="2" y="5" rx="2"/><path d="M2 10h20"/>',
  banknote: '<rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
  pix: '<path d="M12 2.5 21.5 12 12 21.5 2.5 12z"/><path d="m8.5 8.5 7 7M15.5 8.5l-7 7"/>',
  voucher: '<rect width="20" height="14" x="2" y="5" rx="2"/><path d="M6 9h5M6 13h3M15 9.5h3v5h-3z"/>',
  landmark: '<path d="M3 22h18M6 18v-7M10 18v-7M14 18v-7M18 18v-7M12 2l8 5H4z"/>',
  phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>',
  package: '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/><path d="M12 22V12M3.3 7l7.703 4.734a2 2 0 0 0 1.994 0L20.7 7"/>',
  utensils: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2M7 2v20M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2m-7.07-14.07 1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  bell: '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  grid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  map: '<path d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z"/><path d="M15 5.764v15M9 3.236v15"/>',
  chef: '<path d="M17 21a1 1 0 0 0 1-1v-5.35c0-.457.316-.844.727-1.041a4 4 0 0 0-2.134-7.589 5 5 0 0 0-9.186 0 4 4 0 0 0-2.134 7.588c.411.198.727.585.727 1.041V20a1 1 0 0 0 1 1Z"/><path d="M6 17h12"/>',
  wine: '<path d="M8 22h8M7 10h10M12 15v7M12 15a5 5 0 0 0 5-5c0-2-.5-4-2-8H9c-1.5 4-2 6-2 8a5 5 0 0 0 5 5Z"/>',
  siren: '<path d="M7 18v-6a5 5 0 1 1 10 0v6"/><path d="M5 21a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-1a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2z"/><path d="M21 12h1M18.5 4.5 18 5M2 12h1M12 2v1M4.929 4.929l.707.707M12 12v6"/>',
  panel: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01"/>',
  wifi: '<path d="M12 20h.01M2 8.82a15 15 0 0 1 20 0M5 12.859a10 10 0 0 1 14 0M8.5 16.429a5 5 0 0 1 7 0"/>',
  radio: '<path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5M19.1 4.9C23 8.8 23 15.1 19.1 19"/>',
  db: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5M3 12a9 3 0 0 0 18 0"/>',
  grip: '<circle cx="9" cy="12" r="1"/><circle cx="9" cy="5" r="1"/><circle cx="9" cy="19" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="15" cy="5" r="1"/><circle cx="15" cy="19" r="1"/>',
  printer: '<path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6"/><rect x="6" y="14" width="12" height="8" rx="1"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5M12 15V3"/>',
  chat: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  phoneapp: '<rect width="14" height="20" x="5" y="2" rx="2"/><path d="M12 18h.01"/>',
  trend: '<path d="M22 7 13.5 15.5 8.5 10.5 2 17"/><path d="M16 7h6v6"/>',
  pizza: '<path d="M15 11h.01M11 15h.01M16 16h.01"/><path d="m2 16 20 6-6-20A20 20 0 0 0 2 16"/><path d="M5.71 17.11a17.04 17.04 0 0 1 11.4-11.4"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  activity: '<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/>',
  sms: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 13h5"/>',
  award: '<path d="m15.477 12.89 1.515 8.526a.5.5 0 0 1-.81.47l-3.58-2.687a1 1 0 0 0-1.197 0l-3.586 2.686a.5.5 0 0 1-.81-.469l1.514-8.526"/><circle cx="12" cy="8" r="6"/>',
  finger: '<path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4M14 13.12c0 2.38 0 6.38-1 8.88M17.29 21.02c.12-.6.43-2.3.5-3.02M2 12a10 10 0 0 1 18-6M2 16h.01M21.8 16c.2-2 .131-5.354 0-6M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2M8.65 22c.21-.66.45-1.32.57-2M9 6.8a6 6 0 0 1 9 5.2v2"/>',
  truck: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
  bag: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18M16 10a4 4 0 0 1-8 0"/>',
  receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8M12 17.5v-11"/>',
  heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  percent: '<path d="M19 5 5 19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
  wand: '<path d="m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72M14 7l3 3M5 6v4M19 14v4M10 2v2M7 8H3M21 16h-4M11 3H9"/>',
  layout: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18M9 21V9"/>',
  type: '<path d="M4 7V4h16v3M9 20h6M12 4v16"/>',
  hand: '<path d="M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>',
  route: '<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>',
  hourglass: '<path d="M5 22h14M5 2h14M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/>',
  badge: '<path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"/><path d="m9 12 2 2 4-4"/>',
  mapCheck: '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><path d="m9 10 2 2 4-4"/>',
  list: '<path d="M3 12h.01M3 18h.01M3 6h.01M8 12h13M8 18h13M8 6h13"/>',
  arrowR: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  rocket: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
  edit: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20"/>',
  minus: '<path d="M5 12h14"/>',
  send: '<path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.147-10.94 10.939"/>',
  swap: '<path d="m16 3 4 4-4 4M20 7H4M8 21l-4-4 4-4M4 17h16"/>',
  incognito: '<path d="M2 12h20M5 12l2-7h10l2 7"/><circle cx="7" cy="17" r="3"/><circle cx="17" cy="17" r="3"/><path d="M10 17h4"/>',
  keyboard: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="M6 8h.01M10 8h.01M14 8h.01M18 8h.01M8 12h.01M12 12h.01M16 12h.01M7 16h10"/>',
  store: '<path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4M2 7h20M22 7v3a2 2 0 0 1-2 2a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12a2 2 0 0 1-2-2V7"/>',
};
const ic = (n, cls = "") => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ""}</svg>`;

function qrSvg(text, cls = "") {
  try {
    const q = qrcode(0, "M"); q.addData(text); q.make();
    const n = q.getModuleCount(); let d = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
    return `<svg class="${cls}" viewBox="-1 -1 ${n + 2} ${n + 2}" shape-rendering="crispEdges" role="img" aria-label="QR de ${esc(text)}"><rect x="-1" y="-1" width="${n + 2}" height="${n + 2}" fill="#fff"/><path d="${d}" fill="#141210"/></svg>`;
  } catch { return ""; }
}

/* contrast (WCAG) — the club teaser editor already computes it; the cockpit reuses it for the store color */
function lum(hex) { const h = hex.replace("#", ""); const v = [0, 2, 4].map((i) => parseInt(h.substr(i, 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; }
function ratio(a, b) { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
const readableInk = (bg) => (ratio(bg, "#ffffff") >= ratio(bg, "#1c1917") ? "#ffffff" : "#1c1917");

/* ── store open-state (same rules as apps/menu availability.nextOpenAt: windows, exceptions, pause, past-midnight) ── */
function toMin(t) { const [h, m] = t.split(":").map(Number); return h * 60 + m; }
/* the PREVIEW may simulate "Fechada" or "Pausada" without touching the store (S.ui.pv.sim); the admin status always reads the real state.
   A store that is not on the air yet is previewed as the DRAFT it will be (never a grey 404 — the 404 is its own explicit screen). */
function pvOpen() {
  const sim = S.ui.pv.sim;
  if (sim === "closed") return { k: "closed", next: "amanhã às 11:00", sim: true };
  if (sim === "paused") return { k: "paused", until: new Date(S.now.getTime() + 30 * 60000), sim: true };
  const o = storeOpen();
  if (o.k === "off" || o.k === "noslug") { const r = openNowIgnoringAir(); return { ...r, draft: true }; }
  return o;
}
function openNowIgnoringAir() { const keep = S.cfg.enabled, slug = S.cfg.slug; S.cfg.enabled = true; S.cfg.slug = slug || "rascunho"; const o = storeOpen(); S.cfg.enabled = keep; S.cfg.slug = slug; return o; }
function storeOpen() {
  const c = S.cfg, w = S.w, now = S.now;
  if (!c.slug) return { k: "noslug" };
  if (!c.enabled) return { k: "off" };
  if (w.hours.pause && w.hours.pause.until > now) return { k: "paused", until: w.hours.pause.until };
  const all = w.hours.windows.flatMap((d) => d.r);
  if (!all.length) return { k: "cashier" };
  const day = now.getDay(), min = now.getHours() * 60 + now.getMinutes();
  const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const ex = w.hours.exceptions.find((e) => e.date === iso);
  if (ex && ex.closed) return { k: "closed", next: nextOpen(1), special: ex.note };
  const ranges = ex ? [[ex.opens, ex.closes]] : (w.hours.windows.find((d) => d.d === day)?.r || []);
  for (const [o, cl] of ranges) { let a = toMin(o), b = toMin(cl); if (b <= a) b += 1440; if (min >= a && min < b) return { k: "open", until: cl === "00:00" ? "meia-noite" : cl, special: ex?.note }; }
  const prev = w.hours.windows.find((d) => d.d === (day + 6) % 7)?.r || [];
  for (const [o, cl] of prev) { const a = toMin(o), b = toMin(cl); if (b <= a && min < b) return { k: "open", until: cl }; }
  for (const [o] of ranges) if (toMin(o) > min) return { k: "closed", next: "hoje às " + o };
  return { k: "closed", next: nextOpen(1) };
}
function nextOpen(fromOffset) {
  for (let i = fromOffset; i < 8; i++) { const d = (S.now.getDay() + i) % 7; const r = S.w.hours.windows.find((x) => x.d === d)?.r || []; if (r.length) return (i === 1 ? "amanhã" : DAYS_LONG[d]) + " às " + r[0][0]; }
  return "sem horário";
}
function openLabel(o = storeOpen()) {
  switch (o.k) {
    case "noslug": return ["Sem endereço", "bad"];
    case "off": return ["Fora do ar", "bad"];
    case "paused": return ["Pausada até " + hhmm(o.until), "warn"];
    case "cashier": return ["Abre e fecha com o caixa", "warn"];
    case "closed": return ["Fechada · abre " + (o.next || ""), "info"];
    default: return ["Aberta até " + (o.until || ""), "ok"];
  }
}

/* ── payment visibility (S4 — W/lib/storefront-payment-status.ts: 6 forms + debit informative) ── */
function payStatus(key) {
  const c = S.cfg, w = S.w, on = { pix: c.onlinePixMode !== "DISABLED", card: c.acceptsOnlineCard, cash: c.acceptsCashOnDelivery, cardDel: c.acceptsCardOnDelivery, pixDel: c.acceptsPixOnDelivery, voucher: c.acceptsVoucher, debit: c.acceptsDebitOnDelivery }[key];
  if (!on) return { k: "off", t: "Desligado" };
  if (key === "debit") return { k: "info", t: "Ligado · só informativo" };
  if ((key === "pix" || key === "card") && !w.mp.linked) return { k: "wait", t: "Aguardando liberação", why: "falta vincular a conta Mercado Pago (aba Recebimento)" };
  if (key === "card" && !w.mp.cardReady) return { k: "wait", t: "Aguardando liberação", why: "o cartão da conta Mercado Pago ainda não está pronto" };
  if (key === "voucher" && !w.caps.voucher) return { k: "wait", t: "Aguardando liberação", why: "liberação na plataforma desligada" };
  if (!c.enabled || !c.slug) return { k: "info", t: "Ligado · loja fora do ar" };
  if (w.published === "fail") return { k: "info", t: "Ligado · ainda não conferido" };
  return { k: "ok", t: "Ativo na loja" };
}
const PAYS = [["pix", "Pix pelo site", "pix"], ["card", "Cartão pelo site", "card"], ["cash", "Dinheiro", "banknote"], ["cardDel", "Cartão na entrega", "card"], ["pixDel", "Pix na entrega", "pix"], ["voucher", "Vale-refeição", "voucher"]];

/* ── readiness checklist: only the 8 essentials count (honest — logo/cover empty = not done) ── */
/* the 8 essentials — the ONLY thing that counts as progress (brief §5). Logo/cover empty = not done. Optional areas never show x/y.
   row = [label, done, [area, panel, tab], short, current value, time estimate] */
function checklist() {
  const c = S.cfg, w = S.w;
  const live = c.enabled && !!c.slug;
  const payReady = PAYS.some(([k]) => { const s = payStatus(k); return live ? s.k === "ok" : s.k !== "off" && s.k !== "wait"; });
  const recebe = (c.acceptsPickup || c.acceptsDelivery || c.acceptsTable) && (!c.acceptsDelivery || w.deliveryZonesReady);
  const hrs = w.hours.windows.filter((d) => d.r.length).length;
  const pays = PAYS.filter(([k]) => payStatus(k).k !== "off").map(([, t]) => t.replace(" pelo site", "")).slice(0, 2).join(", ");
  return [
    ["Endereço do link", !!c.slug, ["avancado", "endereco", "endereco"], "Endereço", c.slug ? "/pedir/" + c.slug : "vira o seu link e o seu QR", "1 min"],
    ["Logo", !!c.logoUrl, ["aparencia", "marca", "fotos"], "Logo", c.logoUrl ? "enviado" : "sem logo, a loja mostra as iniciais", "1 min"],
    ["Capa", !!c.coverUrl, ["aparencia", "marca", "fotos"], "Capa", c.coverUrl ? "foto escolhida" : "a foto grande do topo", "1 min"],
    ["Horários da semana", hrs > 0, ["pedidos", "horarios", "semana"], "Horários", hrs ? hrs + " dias com horário" : "sem horário, abre e fecha com o caixa", "3 min"],
    ["Como o cliente recebe", recebe, ["pedidos", "recebe"], "Como recebe", [c.acceptsPickup && "Retirada", c.acceptsDelivery && "Entrega", c.acceptsTable && "Na mesa"].filter(Boolean).join(" · ") || "nada ligado", "2 min"],
    ["Produtos no cardápio", w.productsActive > 0, ["vitrine", "meio"], "Cardápio", w.productsActive ? w.productsActive + " produtos ativos" : "nenhum produto ativo", "no Cardápio"],
    [live ? "Um pagamento que o cliente vê" : "Um jeito de pagar ligado", payReady, ["pagamentos", "pix"], "Pagamento", pays || "nenhum ligado", "2 min"],
    ["Loja no ar", live, ["inicio", "situacao"], "No ar", live ? "o link abre a loja" : "o último passo: um toque", "1 min"],
  ];
}
const journeyMode = () => !(S.cfg.enabled && S.cfg.slug);

/* ═══════════════ field kit — one switch, one way to save, status next to the field ═══════════════ */
function stChip(key) { return `<span class="st" data-st="${key}" role="status">${stInner(key)}</span>`; }
function stInner(key) {
  const s = S.st[key]; if (!s) return "";
  if (s.s === "dirty") return "Não salvo";
  if (s.s === "saving") return `<span class="spin"></span>Salvando…`;
  if (s.s === "saved") return (Date.now() - s.t < 4000) ? `${ic("check")}Salvo` : `${ic("check")}Salvo às ${s.at}`;
  if (s.s === "error") return `${ic("alert")}Não foi salvo`;
  return "";
}
function stClass(key) { const s = S.st[key]; return s ? "st st--" + s.s : "st"; }
function paintSt(key) {
  $$(`[data-st="${CSS.escape(key)}"]`).forEach((el) => { el.className = stClass(key); el.innerHTML = stInner(key); });
  $$(`[data-err="${CSS.escape(key)}"]`).forEach((el) => { el.innerHTML = errInner(key); el.closest(".f")?.classList.toggle("is-error", S.st[key]?.s === "error"); });
  paintSaveSum(); paintDraftFlag();
}
function errInner(key) { const s = S.st[key]; return s && s.s === "error" ? `${ic("alert")}<span>${esc(s.msg)}</span><button class="linkbtn" data-act="retry" data-key="${key}">Tentar de novo</button>` : ""; }
function errBox(key) { return `<div class="f__err" data-err="${key}" role="alert">${errInner(key)}</div>`; }

function fText(key, label, o = {}) {
  const v = o.value !== undefined ? o.value : S.cfg[key];
  const id = "f-" + key, lock = o.locked;
  const ctl = o.multi
    ? `<textarea id="${id}" data-k="${key}" rows="${o.rows || 3}" maxlength="${o.max || 999}" ${lock ? "disabled" : ""} placeholder="${esc(o.ph || "")}">${esc(v || "")}</textarea>`
    : `<input id="${id}" data-k="${key}" ${o.type ? `data-type="${o.type}"` : ""} value="${esc(o.type === "money" ? moneyIn(v) : (v ?? ""))}" maxlength="${o.max || 999}" ${o.inputmode ? `inputmode="${o.inputmode}"` : ""} ${lock ? "disabled" : ""} placeholder="${esc(o.ph || "")}" autocomplete="off">`;
  const count = o.max && !o.noCount ? `<span class="inp__count" data-count="${key}">${String(v || "").length}/${o.max}</span>` : "";
  return `<div class="f ${S.st[key]?.s === "error" ? "is-error" : ""}" ${o.span ? `style="grid-column:span ${o.span}"` : ""}>
    <div class="f__top"><label for="${id}">${label}</label>${stChip(key)}</div>
    <div class="inp ${o.pre ? "inp--pre" : ""} ${o.suf ? "inp--suf" : ""} ${o.mono ? "inp--mono" : ""}">${o.pre ? `<span class="inp__pre">${o.pre}</span>` : ""}${ctl}${o.suf ? `<span class="inp__suf">${o.suf}</span>` : ""}${o.multi ? count : ""}</div>
    ${o.hint ? `<div class="f__hint">${o.hint}</div>` : ""}${errBox(key)}</div>`;
}
const moneyIn = (c) => c == null ? "" : (c / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 });
function fMoney(key, label, o = {}) { return fText(key, label, { ...o, type: "money", pre: "R$", mono: true, inputmode: "decimal", noCount: true, max: 14 }); }
function fNum(key, label, o = {}) { return fText(key, label, { ...o, type: "int", mono: true, inputmode: "numeric", noCount: true, max: 7 }); }

function fSwitch(key, label, o = {}) {
  const on = o.on !== undefined ? o.on : !!S.cfg[key];
  const sub = on ? (o.yes || "") : (o.no || "");
  if (S.ui.confirm === key && o.confirm) return confirmBox(key, o.confirm);
  if (o.mini) return `<button class="sw sw--mini" role="switch" aria-checked="${on}" data-sw="${key}"><span class="sw__t"><b>${label}${stChip(key)}</b></span><span class="tog"></span></button>`;
  return `<button class="sw ${o.flat ? "sw--flat" : ""}" role="switch" aria-checked="${on}" data-sw="${key}" ${o.disabled ? 'aria-disabled="true"' : ""} ${o.c ? `style="--c:${o.c}"` : ""}>
    ${o.icon ? `<span class="sw__ic">${ic(o.icon)}</span>` : ""}
    <span class="sw__t"><b>${label}${o.badge || ""}${stChip(key)}</b>${sub ? `<small>${sub}</small>` : ""}</span><span class="tog"></span></button>${errBox(key)}`;
}
function confirmBox(key, c, cls = "") {
  return `<div class="confirm ${cls}" role="alertdialog" aria-label="${esc(c.q)}"><b>${ic("alert")}${c.q}</b><p>${c.p}</p>
    <div class="confirm__row"><button class="btn btn--danger btn--sm" data-act="confirm-off" data-key="${key}">${c.yes}</button><button class="btn btn--sm" data-act="confirm-keep" autofocus>${c.no}</button></div></div>`;
}
const CONFIRMS = {
  enabled: { q: "Tirar a loja do ar agora?", p: "Quem abrir o link verá “loja não encontrada” e ninguém consegue pedir. Os pedidos em andamento continuam.", yes: "Tirar do ar", no: "Manter no ar" },
  acceptsPickup: { q: "Desligar a retirada agora?", p: "Quem abrir o link deixa de ver Retirada na hora. Pedidos já feitos seguem normais.", yes: "Desligar retirada", no: "Manter ligada" },
  acceptsDelivery: { q: "Desligar a entrega agora?", p: "Quem abrir o link deixa de ver Entrega na hora. Pedidos já feitos seguem normais.", yes: "Desligar entrega", no: "Manter ligada" },
  acceptsTable: { q: "Desligar o pedido na mesa agora?", p: "Quem ler o QR da mesa não consegue mais pedir por ele. As folhas impressas continuam valendo quando você religar.", yes: "Desligar mesa", no: "Manter ligado" },
};

function fSeg(key, label, opts, o = {}) {
  const v = o.value !== undefined ? o.value : S.cfg[key];
  return `<div class="f"><div class="f__top"><span class="lbl" id="lb-${key}">${label}</span>${stChip(key)}</div>
    <div class="segf" role="radiogroup" aria-labelledby="lb-${key}">${opts.map(([val, t, icn]) => `<button role="radio" aria-checked="${v === val}" data-seg="${key}" data-v="${val}" ${o.draft ? `data-draft="${o.draft}"` : ""}>${icn ? ic(icn) : ""}${t}</button>`).join("")}</div>
    ${o.hint ? `<div class="f__hint">${o.hint}</div>` : ""}${errBox(key)}</div>`;
}
function fChoice(key, opts, o = {}) {
  const v = o.value !== undefined ? o.value : S.cfg[key];
  return `<div class="choices" role="radiogroup" aria-label="${esc(o.label || key)}" style="--n:${opts.length}">${opts.map(([val, t, sub, thumb]) => `<button class="choice" role="radio" aria-checked="${v === val}" data-seg="${key}" data-v="${val}">
    <span class="choice__mark">${ic("check")}</span>${thumb}<b>${t}</b>${sub ? `<small>${sub}</small>` : ""}</button>`).join("")}</div>`;
}

/* ═══════════════ save engine ═══════════════ */
const SERVER_ERRORS = {
  maxOrderCents: "o valor máximo de um pedido precisa ser de pelo menos R$ 0,01.",
  default: "a conexão caiu antes da confirmação. Nada foi alterado na loja.",
};
function setDirty(key) { if (!S.st[key] || S.st[key].s !== "saving") { S.st[key] = { s: "dirty" }; paintSt(key); } }
function validate(key, v) {
  if (key === "maxOrderCents" && !(v >= 1)) return "O valor máximo precisa ser de pelo menos R$ 0,01 (zero não existe para este freio).";
  if ((key === "prepMinutesMin" || key === "prepMinutesMax") && S.cfg.prepMinutesMin > S.cfg.prepMinutesMax) return "O mínimo não pode passar do máximo.";
  if (key === "contactPhone" && v && v.replace(/\D/g, "").length < 8) return "Com menos de 8 dígitos o telefone não aparece na loja. Confira o número.";
  return null;
}
function commit(key, opts = {}) {
  const v = S.cfg[key];
  if (same(v, S.saved[key])) { if (S.st[key] && S.st[key].s !== "saved") delete S.st[key]; paintSt(key); return; } // no change → no network
  const bad = validate(key, v);
  if (bad) { S.st[key] = { s: "error", msg: bad }; paintSt(key); return; }
  S.st[key] = { s: "saving" }; paintSt(key);
  setTimeout(() => {
    if (S.ui.errNext) { S.ui.errNext = false; S.st[key] = { s: "error", msg: "Não foi salvo: " + (SERVER_ERRORS[key] || SERVER_ERRORS.default) }; }
    else { S.saved[key] = clone(v); S.st[key] = { s: "saved", t: Date.now(), at: hhmm(S.now) }; }
    paintSt(key); renderPreview(); if (opts.rerender) renderAll();
  }, opts.fast ? 350 : 700);
}
function commitDraft(id, apply) {
  const key = "draft:" + id;
  S.st[key] = { s: "saving" }; paintSt(key); renderPanelFoot();
  setTimeout(() => {
    if (S.ui.errNext) { S.ui.errNext = false; S.st[key] = { s: "error", msg: "Não foi salvo: " + SERVER_ERRORS.default }; }
    else { apply(); delete S.drafts[id]; S.st[key] = { s: "saved", t: Date.now(), at: hhmm(S.now) }; }
    renderAll();
  }, 800);
}
function anyState(s) { return Object.values(S.st).some((x) => x.s === s); }
function saveSummary() {
  if (anyState("error")) return ["bad", ic("alert"), "Não foi salvo · confira"];
  if (anyState("saving")) return ["busy", '<span class="spin"></span>', "Salvando…"];
  if (anyState("dirty") || isDraftView()) return ["warn", "", "Alteração não salva"];
  const last = Object.values(S.st).filter((x) => x.s === "saved").map((x) => x.at).sort().pop();
  return ["ok", ic("check"), last ? "Tudo salvo · " + last : "Tudo salvo"];
}
function paintSaveSum() { $$("[data-savesum]").forEach((el) => { const [k, i, t] = saveSummary(); el.className = "savesum savesum--" + k; el.innerHTML = i + t; }); }
function isDraftView() { return Object.values(S.st).some((x) => x.s === "dirty") || Object.keys(S.drafts).some((k) => !k.startsWith("_orig_") && !same(S.drafts[k], S.drafts["_orig_" + k])); }
function paintDraftFlag() { $$("[data-draftflag]").forEach((el) => (el.hidden = !isDraftView())); const sd = $(".sf-draft"); if (sd) sd.hidden = !isDraftView(); }
setInterval(() => { Object.keys(S.st).forEach((k) => { const s = S.st[k]; if (s.s === "saved" && Date.now() - s.t > 4000 && !s.aged) { s.aged = true; paintSt(k); } }); }, 1000);

/* progress ring — SVG stroke (no CSS conic-gradient: the admin sheets are under the gradient ban) */
function ringHtml(done, total, cls = "", tone = "var(--ros-success)") {
  const p = total ? done / total : 0, r = 15.5, c = 2 * Math.PI * r;
  return `<span class="ring ${cls}" role="img" aria-label="${done} de ${total}"><svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="${r}" class="ring__bg"/><circle cx="18" cy="18" r="${r}" class="ring__fg" style="stroke:${tone};stroke-dasharray:${(p * c).toFixed(2)} ${c.toFixed(2)}"/></svg><span class="ring__t"><b>${done}</b>${cls.includes("ring--m") ? "" : "<small>de " + total + "</small>"}</span></span>`;
}
