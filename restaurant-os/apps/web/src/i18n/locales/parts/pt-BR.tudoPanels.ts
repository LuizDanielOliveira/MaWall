/*
 * OS PAINEIS DA BARRA DA TELA DE TUDO (27/11/2026): canais, esgotados e prazo.
 * So aparecem depois de um toque, entao chegam com o proprio painel
 * (`features/tudo/tudo-panels-locale.ts`), nunca na abertura da rota. O que o
 * botao da barra escreve sem toque mora em `tudo.top.*`.
 */
const tudoPanels = {
  tudoPanels: {
    back: "Voltar",
    channels: {
      title: "Receber pedidos",
      together: "{{first}} e {{second}} juntos",
      single: "{{name}}",
      pause: "Pausar",
      minutes15: "15 min",
      minutes30: "30 min",
      minutes60: "1 hora",
      receiving: "Recebendo pedidos",
      pausedUntil: "Em pausa até {{time}}",
      paused: "Em pausa",
      closedNoTime: "Fechada até alguém reabrir",
      partial: "{{paused}} de {{total}} lojas em pausa",
      partnerClosed: "Fora do horário no parceiro",
      noAnswer: "Sem resposta do parceiro",
      working: "Aguarde",
      reopen: "Reabrir",
      failed: "Não deu para mudar. Tente de novo.",
      unconfirmed: "O parceiro não confirmou. Confira em instantes.",
      foreign: "Pausa feita fora desta tela. Reabra em Integrações.",
      only: {
        link: "Só a loja online",
        ifood: "Só o iFood",
        ninetynine: "Só a 99Food",
      },
      close99: "Fechar a 99Food",
      close99Hint: "Fica fechada até alguém reabrir",
      note99: "A 99Food não tem pausa com hora: ela só fecha e reabre.",
      noPartnerAccess: "Só quem gerencia as integrações pausa o iFood e a 99Food.",
    },
    soldOut: {
      title: "Esgotados",
      placeholder: "O que acabou?",
      searchLabel: "Buscar no cardápio",
      searching: "Buscando",
      none: "Nenhum produto com “{{term}}”.",
      more_one: "Mais {{count}} com esse nome. Continue digitando.",
      more_other: "Mais {{count}} com esse nome. Continue digitando.",
      outNow: "Fora de venda",
      moreOut_one: "Mais {{count}} fora de venda. Busque pelo nome.",
      moreOut_other: "Mais {{count}} fora de venda. Busque pelo nome.",
      empty: "Nada fora de venda. Digite o nome do que acabou.",
      out: "Esgotado",
      markOut: "Esgotar",
      back: "Voltar a vender",
      note99: "Na 99Food só sai depois de reenviar o cardápio em Integrações.",
    },
    leadTime: {
      title: "Prazo na loja online",
      range: "{{min}}-{{max}}",
      delivery: "min para entregar",
      pickup: "Para retirar: {{min}}-{{max}} min",
      less: "Menos 5 minutos",
      more: "Mais 5 minutos",
      note: "iFood e 99Food usam o prazo deles.",
      saved: "Salvo. iFood e 99Food usam o prazo deles.",
    },
  },
};

export default tudoPanels;
