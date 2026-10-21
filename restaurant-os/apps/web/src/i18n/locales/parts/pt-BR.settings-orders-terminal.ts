export default {
  smart: "Point Smart",
  pro: "Point Pro",
  activate: "Usar este aparelho",
  noneActive: "nenhum",
  activateWarning:
    "O aparelho ativo passará de {{current}} para {{next}}. Será preciso conferir o modo antes de cobrar.",
  title: "Point Smart e Pro",
  intro:
    "Configure cada aparelho, confira o modo integrado e escolha onde ele será usado.",
  noAccount:
    "Vincule a conta de recebimento desta filial antes de procurar aparelhos.",
  notReleased:
    "A cobrança integrada ainda não está liberada nesta filial. Os aparelhos já pareados continuam visíveis e podem ser retirados de serviço.",
  providerSetup:
    "Em produção, associe o aparelho a uma loja e a um caixa no painel do Mercado Pago. Depois, confira a configuração aqui.",
  empty: "Nenhum aparelho Smart ou Pro pareado.",
  familyMissing: "Modelo não informado",
  checkedAt: "Modo conferido em {{date}}",
  restart:
    "Reinicie a maquininha após a mudança de modo. Depois toque em Conferir aparelho.",
  setup: "Configurar modo integrado",
  verify: "Conferir aparelho",
  edit: "Editar aparelho",
  stop: "Retirar de serviço",
  removeWarning:
    "Desparear {{label}} solicita o modo autônomo. Se o provedor não confirmar, o aparelho permanece cadastrado e fora de serviço.",
  paired:
    "Aparelho pareado e fora de serviço. Configure o modo integrado, reinicie e confira antes de cobrar.",
  pairTitle: "Parear aparelho",
  device: "Número de série",
  family: "Modelo",
  chooseFamily: "Selecione o modelo físico",
  miniHint:
    "Point Mini usa conferência manual de pagamentos. Não escolha Smart ou Pro para um Mini.",
  home: "Local preferido",
  homeOptions: {
    NONE: "Sem preferência",
    FLOOR: "Salão",
    COUNTER: "Balcão",
    CASH: "Caixa",
  },
  print: "Imprimir a via do estabelecimento na maquininha",
  active: "Permitir uso deste aparelho",
  legacy: "Aparelhos com integração anterior",
  legacyHint:
    "Use esta seção somente para aparelhos já configurados pela integração anterior.",
  state: {
    SETTING_UP: "Configuração em andamento",
    BUSY: "Cobrança em andamento",
    INACTIVE: "Fora de serviço",
    NEEDS_RESTART: "Reinicie e confira o aparelho",
    NOT_PDV: "Modo integrado não confirmado",
    READY: "Pronto para receber cobranças",
  },
  errors: {
    generic: "Não foi possível concluir. Confira a conexão e tente novamente.",
    TERMINAL_POS_REQUIRED:
      "Associe a maquininha a uma loja e a um caixa no Mercado Pago. Depois toque em Conferir aparelho.",
    TERMINAL_SETUP_BUSY:
      "Há uma configuração em andamento. Aguarde a conclusão.",
    TERMINAL_SETUP_STALE:
      "A configuração mudou durante a consulta. Confira o aparelho novamente.",
    TERMINAL_BUSY:
      "Conclua ou cancele a cobrança atual antes de alterar o aparelho.",
    TERMINAL_CLAIMED_ELSEWHERE:
      "Despareie o aparelho da filial anterior antes de usá-lo aqui.",
    TERMINAL_ORDERS_SOFTWARE_NOT_READY:
      "A integração ainda está em validação. Novas cobranças permanecem indisponíveis.",
    TERMINAL_ORDERS_CERTIFICATION_REQUIRED:
      "A validação com o provedor e o aparelho ainda não foi concluída.",
    TERMINAL_ORDERS_GRANT_REQUIRED:
      "Esta filial ainda precisa de liberação para usar a integração.",
  },
};
