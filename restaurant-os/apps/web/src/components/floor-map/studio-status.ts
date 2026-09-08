export const STUDIO_STATUS: Record<string, { name: string; color: string }> = {
  AVAILABLE: { name: 'Livre', color: '#53ca9a' }, OCCUPIED: { name: 'Ocupada', color: '#e9ae46' },
  WAITING_SERVICE: { name: 'Aguardando atendimento', color: '#f58767' }, ORDER_IN_PROGRESS: { name: 'Pedido em preparo', color: '#e9ae46' },
  WAITING_PAYMENT: { name: 'Aguardando pagamento', color: '#b799eb' }, DIRTY: { name: 'Limpeza', color: '#69b4e2' }, BLOCKED: { name: 'Bloqueada', color: '#9c9da7' },
};
