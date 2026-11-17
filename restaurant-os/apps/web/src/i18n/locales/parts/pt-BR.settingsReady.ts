/*
 * Parte "settingsReady" do catálogo pt-BR: Configurações > Produção > Pronto
 * do pedido (15/11/2026). Fora do núcleo, fora de `LOCALE_PARTS` e fora do
 * pedaço `pt-BR.settings`: a rota de Configurações mora a poucos bytes do teto.
 * Chega por import ESTÁTICO dentro do pedaço preguiçoso de
 * `components/settings/branch-tabs/BranchReadyExtras.tsx`, que a registra
 * antes do primeiro render (nunca chave crua).
 *
 * No pedaço `pt-BR.settings` ficam só os rótulos dos 3 campos, as opções, a
 * descrição de cada campo, os 5 textos da tarefa e uma linha da cena mínima.
 * Aqui: as dicas dos cartões, o tempo de preparo da Loja, as notas, as 4
 * partes do celular e a cena viva. O tempo de preparo mora na Loja e não é
 * duplicado aqui. Mensagens curtas: no máximo 2 linhas a 360 px.
 */
const ptBRSettingsReady = {
  settingsReady: {
    parts: {
      label: "Partes de Pronto do pedido",
      who: "Escolha",
      time: "Tempo",
      more: "Balcão e aviso",
      scene: "Efeito",
    },
    // A chave é o valor de `readyAuthority`.
    cards: {
      KITCHEN_SCREEN:
        "A cozinha toca Pronto quando o prato sai. A Tela de Tudo mostra o tempo e chama você se passar do prazo.",
      TIME_CONFIRM:
        "No tempo de preparo, o pedido sobe em Preparando e diz 'deve estar pronto'. Você confirma com um toque.",
      today: "Padrão: o de hoje",
    },
    early:
      "Ficou pronto antes? Dá para marcar na cozinha ou dentro do pedido, nos dois modos.",
    // `*Same`: a Loja aceita mínimo = máximo (1/1, 240/240): "1 min", nunca
    // "1 a 1 min". `note`: `count` é o mínimo; com 1, "com 1 min" (nunca
    // "aos 1").
    time: {
      title: "Tempo de preparo",
      fact: "Tempo de preparo da loja: {{min}} a {{max}} min",
      factSame: "Tempo de preparo da loja: {{min}} min",
      change: "Mudar na Loja",
      kitchen: "A cozinha conta",
      customer: "O cliente da entrega vê",
      range: "{{min}} a {{max}} min",
      rangeSame: "{{min}} min",
      note_one: "Pede confirmação com {{count}} min. O prazo da loja é {{max}}.",
      note_other: "Pede confirmação aos {{count}}. O prazo da loja é {{max}}.",
      noteSame_one:
        "Pede confirmação com {{count}} min, que já é o prazo da loja.",
      noteSame_other:
        "Pede confirmação aos {{count}}, que já é o prazo da loja.",
      delivery:
        "Na entrega o cliente vê {{from}} a {{to}} min: a loja soma {{extra}} min de rua. A cozinha não soma.",
      deliverySame:
        "Na entrega o cliente vê {{from}} min: a loja soma {{extra}} min de rua. A cozinha não soma.",
      missing: "O tempo de preparo da loja ainda não chegou. Confira na Loja.",
    },
    counter: {
      always:
        "Entrega e retirada sempre entram (painel, loja online, iFood e 99Food).",
      table: "Mesa não entra: o garçom e a cozinha cuidam dela.",
      bar: "Bebida do bar fica pronta no tempo do produto.",
    },
    who: "Confirma quem pode marcar pronto na cozinha (de fábrica: Dono, Gerente e Cozinha).",
    scene: {
      ruler: "Linha do tempo do pedido de exemplo",
      entered: "Entrou",
      due: "Deve estar pronto",
      deadline: "Prazo da loja",
      moments: "Momento do exemplo",
      at: "Às {{time}}",
      play: "Rodar a cena",
      pause: "Pausar a cena",
      order: "Pedido de exemplo",
      kind: "Retirada",
      fire: "pronto em {{minutes}} min",
      sealDue: "deve estar pronto",
      sealLate: "passou do prazo",
      confirm: "Confirmar pronto",
      kitchenPending: "A cozinha ainda não marcou",
      before:
        "Antes dos {{min}} min: 'pronto em N min' e a linha do tempo azul.",
      dueKitchen:
        "Aos {{min}} min: só o selo 'deve estar pronto'. Não sobe e não ganha botão: a cozinha cuida.",
      dueTime: "Aos {{min}} min: sobe em Preparando com 'Confirmar pronto'.",
      lateKitchen:
        "No prazo: sobe com 'A cozinha ainda não marcou' e o Confirmar em tom suave.",
      lateTime:
        "No prazo: fundo âmbar claro e o Confirmar continua. Nunca vira pronto sozinho.",
      // A chave é o valor de `readyOverdueAlert`.
      alert: {
        AT_DEADLINE: "A Central avisa o gerente no fim do prazo.",
        AFTER_5: "A Central avisa o gerente 5 min depois do prazo.",
        AFTER_10: "A Central avisa o gerente 10 min depois do prazo.",
        OFF: "A Central não avisa. O pedido continua pedindo o pronto.",
      },
      alertsOff:
        "Os alertas da filial estão desligados em Segurança e alertas: a Central não avisa.",
    },
  },
};

export default ptBRSettingsReady;
