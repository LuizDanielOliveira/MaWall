// Texto da aba Hoje do app do dono (ondas F1 e F5). So a aba Hoje edita este par.
const ownerToday = {
  owner: {
    today: {
      hero: {
        live: "Vendido hoje até {{time}}",
        waiting: "Vendido hoje",
        updating: "Atualizando…",
      },
      reserved: {
        text: "A comparação com a semana passada ainda não está disponível.",
      },
      pace: {
        none: "Nenhuma venda até esta hora nos dois dias",
        aria: "Vendas acumuladas de hoje e {{ref}}, hora a hora",
        valueText: "Até {{time}}, hoje {{today}} contra {{previous}} {{ref}}",
        error: "Não deu para carregar a curva do dia.",
      },
      curve: {
        today: "Hoje",
        previousUntil: "{{day}} até {{time}}",
        until: "até {{time}}",
        hour: "{{hour}}h",
        day: {
          sun: "Domingo passado",
          mon: "Segunda passada",
          tue: "Terça passada",
          wed: "Quarta passada",
          thu: "Quinta passada",
          fri: "Sexta passada",
          sat: "Sábado passado",
          lastWeek: "Semana passada",
        },
      },
      need: {
        clearTitle: "Tudo em ordem",
        clearBody: "Nenhum aviso aberto agora.",
        only: "É o único aviso aberto",
        onlyHouse: "Toda a casa · É o único aberto",
        moreOne: "E mais {{count}} aviso aberto",
        moreMany: "E mais {{count}} avisos abertos",
        moreOneHouse: "Toda a casa · Mais {{count}} aberto",
        moreManyHouse: "Toda a casa · Mais {{count}} abertos",
        caredOnly: "Já tem alguém cuidando",
        caredMoreOne: "Já tem alguém cuidando · Mais {{count}} aberto",
        caredMoreMany: "Já tem alguém cuidando · Mais {{count}} abertos",
      },
      cells: {
        aria: "Números do dia",
        orders: "Pedidos",
        ticket: "Ticket médio",
        live: "Em andamento",
        none: "Sem pedido",
      },
      hot: {
        title: "Mais pedidos hoje",
        soldOne: "vendido",
        soldMany: "vendidos",
        noPhoto: "Sem foto",
        note: "Pela quantidade vendida hoje.",
        noteTables: "Mesas abertas entram quando a conta fecha.",
        empty: "Nenhum pedido hoje ainda.",
      },
      where: {
        title: "Onde vendeu",
        segment: "Ver vendas",
        byChannel: "Por canal",
        byBrand: "Por marca",
        channel: {
          ifood: "iFood",
          link: "Loja online",
          ninetynine: "99Food",
          house: "Balcão e salão",
          counter: "Balcão e telefone",
          dining: "Salão",
        },
        noSale: "Sem venda hoje",
        ordersOne: "{{n}} pedido",
        ordersMany: "{{n}} pedidos",
      },
    },
  },
};

export default ownerToday;
