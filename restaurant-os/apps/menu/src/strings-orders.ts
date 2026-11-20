/** Device history copy; a typed phone never grants access to account orders. */
export const th = {
  device:'Pedidos guardados neste aparelho. O andamento é consultado na filial.',
  previous: 'Anteriores', active: 'Em andamento', pendingRead: 'Consultando andamento…', saved: 'Pedido neste aparelho',
  lastKnown: 'Último estado conhecido', order: (code: string) => `Pedido #${code}`,
  items: (n: number) => `${n} ${n === 1 ? 'item' : 'itens'}`, rate: 'Avaliar', refresh: 'Atualizar pedidos', refreshing: 'Atualizando…',
  failed: 'Não foi possível atualizar este pedido. O resumo guardado continua disponível.',
  unavailable: 'O acompanhamento deste pedido não está mais disponível.',
  reviewFailed: 'Não foi possível conferir a avaliação agora. Atualize para tentar de novo.',
  empty: 'Nenhum pedido por aqui ainda', emptyHint: 'Os pedidos feitos neste aparelho aparecem aqui.', browse: 'Ver cardápio',
  forget: 'Apagar histórico deste aparelho', forgetTitle: 'Apagar histórico?',
  forgetHint: 'Os resumos guardados serão apagados. Os pedidos da filial continuam existindo.', cancel: 'Voltar', confirmForget: 'Apagar resumos', rating: (n: number) => `Avaliação: ${n} de 5 estrelas`,
  states: { ACEITO: 'Pedido aceito', EM_PREPARO: 'Em preparo', PRONTO: 'Pronto', PRONTO_PARA_RETIRAR: 'Pronto para retirar',
    SAIU_PARA_ENTREGA: 'Saiu para entrega', ENTREGUE: 'Concluído', RECUSADO: 'Pedido recusado', EXPIRADO: 'Pedido expirado', CANCELADO: 'Pedido cancelado' },
} as const;
