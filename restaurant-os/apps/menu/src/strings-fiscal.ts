export const fiscalFormUpdated = 'A loja atualizou o formulário da nota fiscal. Revise o CPF/CNPJ antes de continuar.';

export const tf = {
  optional: 'CPF ou CNPJ na nota (opcional)',
  hint: 'Use apenas o documento de quem receberá a nota. A emissão depende da loja.',
  deliveryHint: 'Na entrega, informe o CPF ou CNPJ de quem receberá a nota. Sem ele, a emissão aguarda a identificação pela loja.',
  invalid: 'Confira o CPF ou CNPJ da nota fiscal.',
  title: 'Nota fiscal',
  pending: 'A nota aparecerá aqui quando a loja emitir.',
  unavailable: 'A nota fiscal não está disponível neste momento. Fale com a loja.',
  readFailed: 'Não foi possível consultar a nota fiscal.',
  retry: 'Consultar de novo',
  open: 'Abrir nota fiscal',
  consultation: 'Consultar na SEFAZ',
  test: 'Homologação · sem valor fiscal',
  recipient: 'Documento na nota',
  states: {
    PENDING: 'Aguardando emissão', PROCESSING: 'Aguardando autorização',
    AUTHORIZED: 'Nota autorizada', CONTINGENCY: 'Emitida em contingência',
    REJECTED: 'A loja precisa corrigir a nota', DENIED: 'Nota denegada',
    CANCELLED: 'Nota cancelada', DISCARDED: 'Emissão encerrada pela loja',
  },
};
