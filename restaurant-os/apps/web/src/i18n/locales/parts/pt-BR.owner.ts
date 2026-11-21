// Chega com o chunk do app do dono (`owner/owner-locale.ts`): fora do nucleo e fora do registro de partes.
const owner = {
  owner: {
    title: "MaWall Dono",
    greeting: {
      morning: "Bom dia, {{name}}",
      afternoon: "Boa tarde, {{name}}",
      evening: "Boa noite, {{name}}",
      plain: "Seu restaurante na mão",
    },
    tabs: {
      aria: "Áreas do app",
      hoje: "Hoje",
      cardapio: "Cardápio",
      relatorios: "Relatórios",
      lojas: "Lojas",
    },
    soon: {
      badge: "Chega na próxima etapa",
      hoje: "Vendas do dia, pedidos em andamento e o que precisa de você.",
      cardapio: "Seus itens com foto, a chave de venda e a troca de preço.",
      relatorios: "Vendas por período, mais vendidos e formas de pagamento.",
      lojas: "Pausar e reabrir a loja online, o iFood e a 99Food.",
    },
    install: {
      title: "Instale no celular",
      ios: "No iPhone: toque em Compartilhar e depois em Adicionar à Tela de Início.",
      android: "No Android: abra o menu do navegador e toque em Instalar app.",
    },
    lens: {
      all: "Todas as marcas",
      main: "Loja principal",
      choose: "Escolher a marca. Agora: {{name}}",
      sheetTitle: "O que você quer ver?",
      sales: "{{value}} hoje",
      noSale: "Sem venda hoje",
    },
    bell: {
      none: "Avisos, nenhum aberto",
      one: "Avisos, 1 aberto",
      many: "Avisos, {{count}} abertos",
    },
    state: {
      retry: "Tentar de novo",
      error: "Não deu para carregar agora.",
      loading: "Carregando",
    },
    sheet: {
      close: "Fechar",
      back: "Voltar",
      handle: "Arraste para baixo para fechar",
    },
    compare: {
      up: "{{percent}}% acima {{ref}}",
      down: "{{percent}}% abaixo {{ref}}",
      equal: "No mesmo valor {{ref}}",
      fresh: "Nada vendido {{ref}}",
      upNow: "{{percent}}% acima {{ref}} até esta hora",
      downNow: "{{percent}}% abaixo {{ref}} até esta hora",
      equalNow: "No mesmo valor {{ref}} até esta hora",
      freshNow: "Nada vendido {{ref}} até esta hora",
      of: {
        sun: "do domingo passado",
        mon: "da segunda passada",
        tue: "da terça passada",
        wed: "da quarta passada",
        thu: "da quinta passada",
        fri: "da sexta passada",
        sat: "do sábado passado",
        lastWeek: "da semana passada",
        days: "dos {{count}} dias anteriores",
      },
      in: {
        sun: "no domingo passado",
        mon: "na segunda passada",
        tue: "na terça passada",
        wed: "na quarta passada",
        thu: "na quinta passada",
        fri: "na sexta passada",
        sat: "no sábado passado",
        lastWeek: "na semana passada",
        days: "nos {{count}} dias anteriores",
      },
    },
    denied: {
      title: "Este app não está liberado para você",
      body: "Peça a quem cuida da conta a permissão de ver vendas, cardápio ou lojas.",
      back: "Voltar ao painel",
    },
  },
};

export default owner;
