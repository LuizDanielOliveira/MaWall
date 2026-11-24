import type { DonoShellTexts } from "./texts.pt-BR";

/** Owner app shell texts (en-US, loaded on demand). */
const texts: DonoShellTexts = {
  "app.name": "MaWall Owner",
  "tab.agora": "Now",
  "tab.cardapio": "Menu",
  "tab.numeros": "Numbers",
  "tabs.label": "App sections",

  "bell.label": "Notices",
  "bell.labelCount.one": "Notices: 1 open",
  "bell.labelCount.many": "Notices: {n} open",
  "bell.title": "Notices",
  "bell.empty": "No notices right now.",
  "bell.more": "{n} more in the queue. The full queue comes in the next step.",

  "account.label": "Your account",
  "account.title": "Account",
  "account.store": "Store",
  "account.signOut": "Sign out",
  "account.signingOut": "Signing out",
  "account.signOutNote": "Signing out erases the numbers saved on this phone.",

  "offline.at": "No connection: showing {time}",
  "offline.plain": "No connection",
};

export default texts;
