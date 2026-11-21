// Ships with the owner app chunk (`owner/owner-locale.ts`): outside the core catalog and the part registry.
const owner = {
  owner: {
    title: "MaWall Owner",
    greeting: {
      morning: "Good morning, {{name}}",
      afternoon: "Good afternoon, {{name}}",
      evening: "Good evening, {{name}}",
      plain: "Your restaurant in your hand",
    },
    tabs: {
      aria: "App areas",
      hoje: "Today",
      cardapio: "Menu",
      relatorios: "Reports",
      lojas: "Stores",
    },
    soon: {
      badge: "Coming in the next step",
      hoje: "Today's sales, orders in progress and what needs you.",
      cardapio: "Your items with photos, the selling switch and price changes.",
      relatorios: "Sales by period, best sellers and payment methods.",
      lojas: "Pause and reopen the online store, iFood and 99Food.",
    },
    install: {
      title: "Install on your phone",
      ios: "On iPhone: tap Share, then Add to Home Screen.",
      android: "On Android: open the browser menu and tap Install app.",
    },
    lens: {
      all: "All brands",
      main: "Main store",
      choose: "Choose the brand. Now: {{name}}",
      sheetTitle: "What do you want to see?",
      sales: "{{value}} today",
      noSale: "No sales today",
    },
    bell: {
      none: "Alerts, none open",
      one: "Alerts, 1 open",
      many: "Alerts, {{count}} open",
    },
    state: {
      retry: "Try again",
      error: "Could not load right now.",
      loading: "Loading",
    },
    sheet: {
      close: "Close",
      back: "Back",
      handle: "Drag down to close",
    },
    compare: {
      up: "{{percent}}% above {{ref}}",
      down: "{{percent}}% below {{ref}}",
      equal: "Level with {{ref}}",
      fresh: "Nothing sold {{ref}}",
      upNow: "{{percent}}% above {{ref}} by this time",
      downNow: "{{percent}}% below {{ref}} by this time",
      equalNow: "Level with {{ref}} by this time",
      freshNow: "Nothing sold {{ref}} by this time",
      of: {
        sun: "last Sunday",
        mon: "last Monday",
        tue: "last Tuesday",
        wed: "last Wednesday",
        thu: "last Thursday",
        fri: "last Friday",
        sat: "last Saturday",
        lastWeek: "last week",
        days: "the previous {{count}} days",
      },
      in: {
        sun: "last Sunday",
        mon: "last Monday",
        tue: "last Tuesday",
        wed: "last Wednesday",
        thu: "last Thursday",
        fri: "last Friday",
        sat: "last Saturday",
        lastWeek: "last week",
        days: "in the previous {{count}} days",
      },
    },
    denied: {
      title: "This app is not enabled for you",
      body: "Ask whoever manages the account for permission to see sales, menu or stores.",
      back: "Back to the dashboard",
    },
  },
};

export default owner;
