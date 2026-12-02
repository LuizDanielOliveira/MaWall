/*
 * OS PAINEIS DA BARRA DA TELA DE TUDO (27/11/2026): canais, esgotados e prazo.
 * So aparecem depois de um toque, entao chegam com o proprio painel
 * (`features/tudo/tudo-panels-locale.ts`), nunca na abertura da rota. O que o
 * botao da barra escreve sem toque mora em `tudo.top.*`.
 */
const tudoPanels = {
  tudoPanels: {
    back: "Back",
    channels: {
      title: "Taking orders",
      together: "{{first}} and {{second}} together",
      single: "{{name}}",
      pause: "Pause",
      minutes15: "15 min",
      minutes30: "30 min",
      minutes60: "1 hour",
      receiving: "Taking orders",
      pausedUntil: "Paused until {{time}}",
      paused: "Paused",
      closedNoTime: "Closed until someone reopens",
      partial: "{{paused}} of {{total}} stores paused",
      partnerClosed: "Outside partner hours",
      noAnswer: "No answer from the partner",
      working: "Please wait",
      reopen: "Reopen",
      failed: "Could not change it. Try again.",
      unconfirmed: "The partner did not confirm. Check again shortly.",
      foreign: "Paused outside this screen. Reopen it in Integrations.",
      only: {
        link: "Online store only",
        ifood: "iFood only",
        ninetynine: "99Food only",
      },
      close99: "Close 99Food",
      close99Hint: "Stays closed until someone reopens",
      note99: "99Food has no timed pause: it only closes and reopens.",
      noPartnerAccess: "Only integration managers pause iFood and 99Food.",
    },
    soldOut: {
      title: "Sold out",
      placeholder: "What ran out?",
      searchLabel: "Search the menu",
      searching: "Searching",
      none: "No product with “{{term}}”.",
      more_one: "{{count}} more with that name. Keep typing.",
      more_other: "{{count}} more with that name. Keep typing.",
      outNow: "Off sale",
      moreOut_one: "{{count}} more off sale. Search by name.",
      moreOut_other: "{{count}} more off sale. Search by name.",
      empty: "Nothing off sale. Type the name of what ran out.",
      out: "Sold out",
      markOut: "Mark sold out",
      back: "Sell again",
      note99: "On 99Food it only leaves after the menu is resent in Integrations.",
    },
    leadTime: {
      title: "Online store lead time",
      range: "{{min}}-{{max}}",
      delivery: "min to deliver",
      pickup: "For pickup: {{min}}-{{max}} min",
      less: "5 minutes less",
      more: "5 minutes more",
      note: "iFood and 99Food use their own lead time.",
      saved: "Saved. iFood and 99Food use their own lead time.",
    },
  },
};

export default tudoPanels;
