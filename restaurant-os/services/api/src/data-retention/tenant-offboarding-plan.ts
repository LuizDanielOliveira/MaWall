import { PERSONAL_DATA_MODELS } from './retention-policy';

/**
 * A FRONTEIRA DA ANONIMIZACAO DE UMA CONTA INTEIRA — 29/08/2026.
 *
 * ================================================================
 * O PROBLEMA, DITO SEM ROUPA
 * ================================================================
 *
 * "Excluir o cliente" parece um botao e e uma escada. O degrau mais fundo que
 * este sistema pode executar NAO e `DELETE`: e a anonimizacao. Duas forcas
 * apontam para lados opostos e as duas sao lei.
 *
 *   - A protecao de dados da ao titular o direito de eliminacao (LGPD art. 18,
 *     VI) — nome, telefone, endereco, documento.
 *   - A mesma lei preserva esse direito quando ha obrigacao legal ou
 *     regulatoria de guarda (art. 16, I). Documento fiscal, registro contabil e
 *     evidencia de pagamento sao exatamente isso.
 *
 * As duas convivem de UMA maneira: apaga-se o PESSOAL e preserva-se o FISCAL.
 * E por isso que a operacao se chama anonimizacao e nao exclusao.
 *
 * ================================================================
 * POR QUE O `DELETE` INGENUO NAO EXISTE — medido, nao suposto
 * ================================================================
 *
 * 29 modelos apontam para `Tenant` com `onDelete: Restrict` neste schema.
 * Entre eles: EventStoreEntry, OutboxEvent, InboxMessage, IdempotencyKey,
 * TenantSubscription, BillingInvoice, BillingPayment, BillingEventReceipt,
 * UsageEvent, UsageReservation, RefundIntent, DataRetentionRun e
 * DataRetentionHold. Outros 24 fazem o mesmo contra `Branch`.
 *
 * `Restrict` nao e acidente de geracao: e a recusa do banco, escrita de
 * proposito, a deixar sumir a linha que prova que dinheiro entrou. Um
 * `tenant.delete()` num cliente real levanta P2003 na primeira dessas tabelas.
 * O caminho de remocao que existe hoje — `TenantsService.rollbackProvision` —
 * so aceita conta NUNCA ATIVADA, e falha fechado justamente por isso.
 *
 * ================================================================
 * O QUE ESTE ARQUIVO E
 * ================================================================
 *
 * A lista, modelo a modelo, do que a anonimizacao de uma conta faz com cada
 * pedaco de dado pessoal que o inventario declara. Ela existe separada do
 * servico por um motivo: uma fronteira que mora dentro de um `if` no meio de
 * uma transacao nao pode ser lida por quem precisa aprova-la, e nao reprova
 * nada quando alguem esquece uma tabela.
 *
 * Aqui ela e comparada, no teste, contra `PERSONAL_DATA_MODELS`, como CONJUNTO
 * INTEIRO. Modelo pessoal novo sem decisao de encerramento reprova. Coluna
 * pessoal nova num modelo ja decidido reprova. E o servico que executa e
 * comparado contra ESTA lista, coluna por coluna — declaracao e execucao nao
 * podem divergir em silencio.
 *
 * ================================================================
 * POR QUE ISTO NAO E — E NAO PODE SER — O MOTOR DE RETENCAO
 * ================================================================
 *
 * A pergunta certa foi feita: ja existe `RetentionService`, com dry-run,
 * arquivo cifrado, transacao Serializable, trava por tenant e recusa por
 * bloqueio legal. Por que nao passar por ele?
 *
 * Porque ele responde outra pergunta. O relogio de retencao corta por UMA
 * COLUNA DE TEMPO dentro de uma CLASSE de dado, e `classesPurgaveis` so libera
 * a classe cujos recursos sejam TODOS `DELETE`. `PERSONAL_REGISTRY` — onde
 * mora `Customer` — e `ARCHIVE_ONLY` DE PROPOSITO, com a razao escrita em
 * `retention-policy.ts`: nenhum carimbo daquela tabela mede ATIVIDADE, entao
 * cortar por `createdAt` apagaria primeiro o cliente mais fiel. O relogio
 * jamais tocara o cadastro, por decisao — e esta bem assim.
 *
 * O encerramento de uma conta nao e "venceu o prazo": e "a finalidade acabou,
 * agora, para esta conta inteira". O repositorio ja atravessou exatamente esta
 * bifurcacao uma vez, e resolveu do mesmo jeito: a eliminacao a pedido do
 * titular NAO entrou no relogio, virou `DataSubjectService.erase`, uma escrita
 * propria. Este arquivo e o irmao dela no nivel da conta.
 *
 * O QUE E REAPROVEITADO, e nao reescrito: `RETENTION_POLICY_VERSION` (carimbada
 * na conta anonimizada, para que se saiba QUAL fronteira foi aplicada),
 * `PERSONAL_DATA_MODELS` (a lista de onde ha dado pessoal — este plano e
 * conferido contra ela, nao contra o schema) e `DataRetentionHold` (bloqueio
 * legal ativo RECUSA a anonimizacao, exatamente como recusa a eliminacao
 * individual). O que nao se reaproveita e o corte por tempo, porque nao ha
 * tempo nenhum sendo cortado.
 *
 * ================================================================
 * O QUE ELE NAO E
 * ================================================================
 *
 * Nao e parecer juridico. As linhas marcadas `PRESERVE` carregam a razao
 * declarada da guarda; validar essa razao contra a legislacao fiscal e
 * trabalhista aplicavel e decisao do dono com apoio juridico. O que este
 * arquivo garante e que a decisao esteja ESCRITA e que ninguem a mude sem
 * mudar uma linha que alguem assinou.
 */

/** O que substitui um texto pessoal que nao pode ser nulo. */
export const TENANT_ANONYMIZATION_MARKER = '<conta encerrada e anonimizada>';

/**
 * Coordenada neutra para latitude/longitude NAO ANULAVEIS.
 *
 * Zero e a unica constante disponivel num `Float` obrigatorio, e ela aponta
 * para o Golfo da Guine. Isso e um MARCADOR, e nao um endereco: qualquer
 * relatorio que some distancia percorrida depois de uma anonimizacao vai ver
 * numeros absurdos, e deve. Um dado apagado que finge continuar plausivel e
 * pior do que um que se denuncia.
 */
export const TENANT_ANONYMIZATION_COORDINATE = 0;

export type TenantOffboardingDisposition =
  /** A linha sobrevive; as colunas pessoais viram marcador ou nulo. */
  | 'REDACT'
  /** A linha inteira sai: nao sustenta obrigacao fiscal nem historico util. */
  | 'DELETE'
  /** Nada acontece. A razao declarada da guarda vale mais que a minimizacao. */
  | 'PRESERVE'
  /** O modelo nao tem `tenantId`: impossivel escopar por conta. */
  | 'OUT_OF_TENANT_SCOPE';

export type TenantOffboardingEntry = {
  model: string;
  disposition: TenantOffboardingDisposition;
  /**
   * Colunas TRATADAS por esta decisao. Em `REDACT` e `DELETE` precisa ser
   * subconjunto das declaradas no inventario.
   */
  fields: readonly string[];
  /**
   * Colunas do inventario deliberadamente NAO tratadas. Existe para que
   * "esqueci" e "decidi manter" nunca se pareçam: a uniao de `fields` com
   * `preservedFields` tem de dar o inventario inteiro daquele modelo.
   */
  preservedFields?: readonly string[];
  rationale: string;
};

export const TENANT_OFFBOARDING_PLAN: readonly TenantOffboardingEntry[] = [
  {
    model: 'ApprovalGrant',
    disposition: 'REDACT',
    fields: ['approverName'],
    preservedFields: ['approverUserId', 'requestedByUserId'],
    rationale:
      'O comprovante da aprovacao do gerente e evidencia de quem autorizou dinheiro: a linha fica, o nome copiado sai. Os ids ficam pela mesma razao de AuditLog.userId (o User vira anonimo pela redacao dele).',
  },
  {
    model: 'Bill',
    disposition: 'REDACT',
    fields: [
      'discountNote',
      'discountApprovedByName',
      'serviceNote',
      'serviceApprovedByName',
    ],
    rationale:
      'A conta e documento financeiro e fica inteira; o motivo escrito do ajuste e o nome copiado de quem aprovou saem (ajustes do pedido, 11/11/2026).',
  },
  {
    model: 'BillReceiptDeclaration',
    disposition: 'PRESERVE',
    fields: [],
    preservedFields: [
      'declaredBy',
      'declaredByName',
      'reviewedBy',
      'reviewedByName',
      'note',
      'proofReference',
      'reviewNote',
    ],
    rationale:
      'A declaracao e sua conferencia explicam dinheiro recebido, recusado ou confirmado, com autoria, comprovante externo e motivo. Preservar a evidencia segue DeliveryDoorDeclaration e DeliveryRunReceiptRevision, cujo countReason permanece mesmo podendo nomear uma pessoa. A anonimização da conta nao reescreve essa prova financeira nem a apresenta como dado eliminado; o relatorio explicita os campos preservados. A politica AUDIT/ARCHIVE_ONLY existente permite arquivo em 1.825 dias, nao exclusao automatica.',
  },
  {
    model: 'ShiftHandoff',
    disposition: 'DELETE',
    fields: ['notes', 'snapshot', 'createdBy', 'receivedBy'],
    rationale:
      'Recibo de comunicação operacional sem autoridade financeira; remover notas e responsáveis no encerramento da finalidade.',
  },
  {
    model: 'AiRestaurantMemory',
    disposition: 'DELETE',
    fields: ['texto', 'createdByUserId'],
    rationale:
      'Notas operacionais humanas deixam de ter finalidade quando a conta e anonimizada; excluir a linha elimina o texto e a autoria sem deixar copia no diario.',
  },
  {
    model: 'AiChatAttachment',
    disposition: 'DELETE',
    fields: ['extraction'],
    rationale:
      'Extracao redigida nao e a nota fiscal original nem prova financeira; texto humano residual perde a finalidade no encerramento da conta.',
  },
  {
    model: 'CourierDeliveryTrace',
    disposition: 'DELETE',
    fields: ['outbound', 'returning'],
    rationale:
      'Trajeto pessoal do entregador e coordenadas de destinos. Nao e evidencia financeira; o encerramento remove a linha inteira.',
  },
  {
    model: 'Customer',
    disposition: 'REDACT',
    fields: [
      'name',
      'phone',
      'searchFolded',
      'searchPhone',
      'email',
      'birthDate',
      'preferences',
    ],
    rationale:
      'REDACT e nao DELETE porque a ficha e apontada por conta fechada e sessao de mesa, que sustentam o fechamento de caixa e a nota. Apagar a linha ou quebraria a chave estrangeira ou deixaria a venda orfa. Sem nome, telefone, e-mail, aniversario e preferencias, o que resta e um identificador de ticket medio. searchFolded/searchPhone sao tratados indiretamente: GENERATED STORED recalcula ao redigir name/email e phone; nunca executar UPDATE nessas colunas geradas.',
  },
  {
    model: 'CustomerNote',
    disposition: 'DELETE',
    fields: ['note', 'createdBy'],
    rationale:
      'Texto livre que a equipe escreveu SOBRE uma pessoa. Nao sustenta obrigacao fiscal nenhuma e e o dado mais sensivel do cadastro. A linha inteira sai — redigir uma nota e apagar a nota.',
  },
  {
    model: 'PublicOrderTicket',
    disposition: 'REDACT',
    fields: [
      'customerName',
      'customerPhone',
      'customerNote',
      'fiscalRecipientTaxId',
      'addressLabel',
      'addressStreet',
      'addressNumber',
      'addressComplement',
      'addressDistrict',
      'addressCity',
      'addressState',
      'addressPostalCode',
      'addressReference',
      'latitude',
      'longitude',
      'paymentIntentNote',
      'sourceIpHash',
    ],
    rationale:
      'O pedido do link publico e apontado por PaymentCharge e RefundIntent com onDelete: Restrict — o banco RECUSA apagar um ticket que movimentou dinheiro. Redigir e o unico caminho que respeita as duas leis ao mesmo tempo: some o endereco da casa da pessoa, fica a evidencia de que a cobranca existiu.',
  },
  {
    model: 'DeliveryOrder',
    disposition: 'REDACT',
    fields: [
      'customerName',
      'phone',
      'addressLine',
      'neighborhood',
      'latitude',
      'longitude',
      'arrivedLatitude',
      'arrivedLongitude',
      'routeGeometry',
      'returnGeometry',
      'legTargetLatitude',
      'legTargetLongitude',
      'deliveryProofNote',
      'feeOverrideNote',
      'feeApprovedByName',
    ],
    rationale:
      'Mesma trava: RefundIntent restringe DeliveryOrder. A GEOMETRIA DA ROTA sai junto com o endereco — o tracado ate a porta reidentifica a casa mesmo sem o texto do endereco, e deixa-lo seria anonimizar a etiqueta e guardar o mapa. `returnGeometry` (19/09/2026) sai pelo MESMO motivo e no mesmo gesto: ele COMECA na porta do cliente, entao guardar so a volta seria apagar a ida e manter o mapa do mesmo endereco.',
  },
  {
    model: 'DeliveryRunPlanRevision',
    disposition: 'DELETE',
    fields: ['startPoint', 'legs', 'reasonNote'],
    rationale:
      'O plano de cada corrida guarda o tracado ate a porta dos clientes e pode guardar a posicao do entregador (Entregas V3 5.2). Nenhuma tabela aponta para ele e nenhum dinheiro depende dele: a corrida, as paradas e o recibo ficam; o documento do plano sai inteiro.',
  },
  {
    model: 'DeliveryProofPhoto',
    disposition: 'DELETE',
    fields: ['bytes', 'latitude', 'longitude'],
    rationale:
      'Foto da porta da casa do cliente com coordenada, guardada como bytes no banco. Serve para contestar "nao recebi", e depois do encerramento da conta nao ha mais o que contestar. A linha inteira sai.',
  },
  {
    model: 'CourierRunToken',
    disposition: 'DELETE',
    fields: ['lastLatitude', 'lastLongitude', 'tokenHash'],
    rationale:
      'Ultima posicao conhecida do entregador e o segredo do link do portal. O link vive trinta dias e e renovado a cada envio; numa conta encerrada ele nao serve para nada e continua sendo rastro de localizacao de um trabalhador — e uma credencial viva para os enderecos dos clientes daquela conta.',
  },
  {
    model: 'DeliveryIncident',
    disposition: 'REDACT',
    fields: ['note', 'instruction'],
    rationale:
      'A ocorrencia da entrega (Entregas V3 4.4) fica: ela explica uma volta de mercadoria ou um conflito de pagamento que o razao e a custodia registraram. O texto livre sai — a nota do motoboy vira nula e a instrucao da loja vira marcador (a CHECK exige texto quando ha instrucao registrada).',
  },
  {
    model: 'DeliveryIncidentEntry',
    disposition: 'REDACT',
    fields: ['body'],
    rationale:
      'O fio da ocorrencia repete o texto livre de cada relato e instrucao. As entradas ficam (tipo, hora, autor e ids), o texto vira nulo.',
  },
  {
    model: 'Reservation',
    disposition: 'REDACT',
    fields: ['name', 'phone', 'notes'],
    rationale:
      'Guarda copia PROPRIA do nome e do telefone, independente do cadastro. A reserva redigida continua contando quantas pessoas, que horario e quantos no-show — historico operacional que nao identifica ninguem. Mesmo tratamento que a eliminacao individual ja aplica.',
  },
  {
    model: 'WaitlistEntry',
    disposition: 'REDACT',
    fields: ['name', 'phone', 'notes'],
    rationale:
      'Mesma copia propria da reserva, mesmo tratamento. A fila redigida continua medindo espera media.',
  },
  {
    model: 'Order',
    disposition: 'REDACT',
    fields: [
      'customerName',
      'customerPhone',
      'fulfillmentNote',
      'discountNote',
      'discountApprovedByName',
    ],
    rationale:
      'O pedido e a base da NOTA FISCAL e do fechamento de caixa: a linha NAO pode sair, e apagar Order arrastaria itens, conta e pagamento. As tres colunas de identificacao do cliente, porem, nao sao parte do documento fiscal — sao conveniencia de balcao e endereco de entrega. Elas saem; o pedido fica inteiro. `fulfillmentNote` entrou em 02/09/2026 (achado LGPD-04): ela recebe o `addressLabel` do ticket no aceite do link publico e a rua/complemento/referencia no canal de marketplace, e ficava de fora do plano enquanto as duas vizinhas saiam — uma conta encerrada continuava carregando o endereco de porta de quem pediu.',
  },
  {
    model: 'CouponRedemption',
    disposition: 'REDACT',
    fields: ['customerPhone'],
    rationale:
      'O telefone existe para impor o teto de uso por pessoa. Numa conta encerrada nao ha proximo resgate a limitar. A linha fica porque o resgate abateu valor de uma venda que a contabilidade enxerga.',
  },
  {
    model: 'ChannelOrderLink',
    disposition: 'REDACT',
    fields: [
      'customerPhoneLocalizer',
      'customerDocument',
      'courierName',
      'courierPhotoUrl',
    ],
    rationale:
      'CPF/CNPJ do cliente do marketplace e nome e foto do entregador do parceiro. Nenhum dos quatro compoe o repasse financeiro do canal, que e o que sustenta a conciliacao. Saem; o vinculo e os valores ficam.',
  },
  {
    model: 'ChannelDriverRequest',
    disposition: 'REDACT',
    fields: [
      'addressStreet',
      'addressNumber',
      'addressComplement',
      'addressDistrict',
      'addressCity',
      'addressState',
      'addressPostalCode',
      'customerPhone',
    ],
    rationale:
      'Endereco completo enviado ao parceiro de logistica. O diario de comandos do parceiro sobrevive porque e a prova de efeito desconhecido num comando de dinheiro; o endereco dentro dele, nao.',
  },
  {
    model: 'ChannelReview',
    disposition: 'REDACT',
    fields: ['customerName'],
    rationale:
      'Avaliacao publica espelhada do marketplace. A nota e o comentario podem continuar como historico de qualidade; o nome de quem avaliou, nao.',
  },
  {
    model: 'Courier',
    disposition: 'REDACT',
    fields: ['name', 'phone', 'document', 'plate'],
    rationale:
      'Cadastro de entregador com documento e placa. REDACT e nao DELETE porque a entrega feita aponta para o entregador e a entrega e evidencia de servico prestado. ATENCAO DO DONO: se o entregador for empregado, o prazo trabalhista tem regra propria e NAO e o mesmo da guarda fiscal — validar com apoio juridico antes de anonimizar uma conta com vinculo empregaticio ativo.',
  },
  {
    model: 'User',
    disposition: 'REDACT',
    fields: ['name', 'email'],
    rationale:
      'O usuario do sistema e AUTOR da trilha de auditoria: AuditLog.userId aponta para ele e apagar a linha apagaria a autoria de todo movimento de dinheiro registrado. O identificador fica, a pessoa sai. O e-mail vira um endereco unico e invalido por linha, e nao um marcador repetido, porque a coluna e unica globalmente e um marcador comum colidiria no segundo usuario. A senha e neutralizada e a identidade fica INACTIVE: um login anonimizado nao pode voltar a entrar.',
  },
  {
    model: 'ProvisionAttempt',
    disposition: 'REDACT',
    fields: ['ownerEmail', 'tenantName'],
    rationale:
      'Journal do provisionamento: guarda o e-mail de quem pediu a conta. O journal em si e a prova de como a conta nasceu e fica; o e-mail e o nome digitados no formulario, nao.',
  },
  {
    model: 'EmailDeliveryAttempt',
    disposition: 'REDACT',
    fields: ['recipient'],
    rationale:
      'Endereco de destino de cada envio, guardado como evidencia de entregabilidade. Depois do encerramento nao ha reclamacao de entrega a investigar; a linha fica porque conta quantos e-mails sairam, o destinatario sai.',
  },
  /*
   * A CONTA DO CLIENTE DA LOJA PUBLICA (Loja App v5, 29/09/2026). A pessoa que
   * fez login pelo celular numa loja que esta fechando: nada aqui sustenta
   * obrigacao fiscal do restaurante — o pedido (PublicOrderTicket) ja e
   * tratado acima — entao o que tem linha propria SAI e o que e apontado por
   * evidencia (a conta) e REDIGIDO.
   */
  {
    model: 'StoreCustomerAccount',
    disposition: 'REDACT',
    fields: ['phoneE164', 'name', 'recoveryEmail', 'passwordHash'],
    rationale:
      'REDACT e nao DELETE porque PublicOrderTicket, Coupon e LoyaltyLedgerEntry apontam para a conta com RESTRICT: o pedido, o cupom emitido e o razao de pontos sao evidencia e ficam. O telefone vira uma lapide unica por linha (`#` + 15 hex do id, a unica forma que o CHECK do banco aceita fora do E.164, e so com erasedAt preenchido) — um marcador repetido colidiria na unicidade (tenantId, phoneE164) no segundo cliente. O nome sai; erasedAt e carimbado.',
  },
  {
    model: 'StoreCustomerOtp',
    disposition: 'DELETE',
    fields: ['phoneE164', 'sourceIpHash'],
    rationale:
      'Desafio de login: telefone, HMAC do codigo e hash do IP. Vale minutos e ja tem prazo de 1 dia no relogio; no encerramento a linha inteira sai, porque nao ha o que preservar de um codigo que ninguem mais pode usar.',
  },
  {
    model: 'StoreCustomerAuthToken',
    disposition: 'DELETE',
    fields: ['accountId', 'tokenHash'],
    rationale:
      'Provas de e-mail e recuperacao sao credenciais efemeras, sem finalidade depois do encerramento da conta do restaurante.',
  },
  {
    model: 'StoreCustomerBranchContact',
    disposition: 'DELETE',
    fields: ['accountId', 'customerId'],
    rationale:
      'Associacao explicita entre conta, filial e contato CRM. O contato e anonimizado pelo passo Customer; o vinculo sai no mesmo encerramento, depois de drenar as escritas da conta. Nenhum pedido ou lancamento financeiro depende desta associacao.',
  },
  {
    model: 'StoreCustomerPaymentProfile',
    disposition: 'PRESERVE',
    fields: [],
    preservedFields: [
      'accountId',
      'providerCustomerId',
      'providerRecoveryEmailRef',
    ],
    rationale:
      'Conservar somente a referencia PSP e o envelope cifrado de recuperacao de uma criacao incerta ate o monitor purgeErasedProfiles confirmar exclusao externa. A conta anonimizada bloqueia seu uso imediatamente; o monitor abrange tenants encerrados e registra pendencia se o merchant foi revogado. Apagar antes perderia a autoridade para localizar e excluir os cartoes no provedor. O envelope nunca e exportado em claro nem entra em logs.',
  },
  {
    model: 'StoreCustomerAddress',
    disposition: 'DELETE',
    fields: [
      'label',
      'postalCode',
      'street',
      'number',
      'complement',
      'district',
      'city',
      'state',
      'reference',
      'latitude',
      'longitude',
    ],
    rationale:
      'A casa da pessoa, salva para o proximo pedido numa loja que nao vai mais entregar. Nao sustenta obrigacao fiscal nenhuma (o endereco do pedido feito mora no ticket, redigido acima) e e o dado mais sensivel da conta. A linha inteira sai.',
  },
  {
    model: 'StoreOrderReview',
    disposition: 'DELETE',
    fields: ['comment'],
    rationale:
      'A avaliacao do pedido: nota, etiquetas e um comentario livre que pode nomear alguem. Nao e evidencia financeira, e a nota publica da loja esta materializada em BranchSettings — apagar a linha nao move numero nenhum. Redigir so o comentario deixaria uma avaliacao orfa de uma loja fechada; a linha inteira sai.',
  },
  {
    model: 'Supplier',
    disposition: 'PRESERVE',
    fields: [],
    preservedFields: ['name', 'phone', 'email', 'document'],
    rationale:
      'DECISAO DO DONO COM APOIO JURIDICO — nao anonimizado por padrao. O fornecedor nao e titular deste encerramento: e a CONTRAPARTE de compras, e nome e documento dele aparecem na nota fiscal de entrada que sustenta credito e escrituracao. Redigir o documento do emitente de uma nota de entrada danifica prova fiscal de terceiro. Se o contato for pessoa fisica, ele tem direito proprio de eliminacao, e o caminho correto e um pedido de titular contra o fornecedor, nao o encerramento do restaurante.',
  },
  {
    model: 'SaasBillingCustomer',
    disposition: 'PRESERVE',
    fields: [],
    preservedFields: ['displayName'],
    rationale:
      'Identificacao do LOJISTA junto ao provedor de cobranca — e a contraparte do contrato entre a plataforma e o restaurante, e nao dado de cliente final. Faz parte do ledger comercial com obrigacao fiscal de cinco anos declarada em COMMERCIAL_LEDGER. Some junto com a fatura, quando a fatura puder sumir, e nao antes.',
  },
  {
    model: 'FiscalNumberVoid',
    disposition: 'PRESERVE',
    fields: [],
    preservedFields: ['cnpj', 'reason', 'requestedBy', 'statusMessage'],
    rationale:
      'A inutilizacao de numeracao e sua autoria sustentam o controle fiscal da filial. Motivo e desfecho acompanham o XML original, com a mesma politica COMMERCIAL_LEDGER/ARCHIVE_ONLY da NFC-e; encerrar a conta nao altera essa prova.',
  },
  {
    model: 'FiscalDocument',
    disposition: 'PRESERVE',
    fields: [],
    preservedFields: ['recipientTaxId'],
    rationale:
      'A NOTA FISCAL (NFC-e) autorizada pela SEFAZ e prova fiscal do restaurante por cinco anos (COMMERCIAL_LEDGER, ARCHIVE_ONLY). O CPF/CNPJ do destinatario esta no XML autorizado e na nota que o fisco guarda; redigir a coluna faria o registro local divergir do documento oficial sem apagar o dado de lugar nenhum. A guarda vence a minimizacao (LGPD art. 16, I); a linha some quando o prazo fiscal puder vencer, nao no encerramento.',
  },
  {
    model: 'FiscalConfigurationRevision',
    disposition: 'PRESERVE',
    fields: [],
    preservedFields: ['content'],
    rationale:
      'Cadastro utilizado no calculo e prova fiscal privada; segue a mesma guarda da NFC-e sem apagar historico no encerramento.',
  },
  {
    model: 'FiscalConfigurationActivation',
    disposition: 'PRESERVE',
    fields: [],
    preservedFields: ['actorId', 'reason'],
    rationale:
      'Autoria e vigencia das revisoes fiscais sustentam a evidencia da nota e acompanham sua guarda.',
  },
  {
    model: 'FiscalCalculationRevision',
    disposition: 'PRESERVE',
    fields: [],
    preservedFields: ['content', 'actorId'],
    rationale:
      'Snapshot fiscal e parametros originais nao sao recalculados nem anonimizados pelo encerramento; mesma obrigacao e politica da NFC-e.',
  },
  {
    model: 'FiscalEmissionDispatch',
    disposition: 'PRESERVE',
    fields: [],
    preservedFields: ['requestBody'],
    rationale:
      'Bytes privados de cada envio comprovam o pedido fiscal apos timeout e seguem a guarda do documento, sem exclusao por cascata.',
  },
  {
    model: 'SignupAttempt',
    disposition: 'OUT_OF_TENANT_SCOPE',
    fields: [],
    preservedFields: ['email', 'restaurantName', 'ownerName', 'requestIpRef'],
    rationale:
      'A tabela NAO tem coluna tenantId: registra quem TENTOU se cadastrar, inclusive quem nunca virou conta. Nao existe consulta escopada por conta que a alcance, e apagar por e-mail apagaria tentativas de outras pessoas homonimas de outros funis. O caminho correto e um prazo curto proprio no relogio de retencao, que a lacuna do inventario ja aponta como o candidato mais claro.',
  },
  {
    model: 'EmailSuppression',
    disposition: 'OUT_OF_TENANT_SCOPE',
    fields: [],
    preservedFields: ['email'],
    rationale:
      'PERMANENTE POR DESENHO, e sem tenantId. A lista de quem pediu para NAO receber e-mail so cumpre a funcao enquanto existir: apagar a supressao no encerramento e voltar a enviar para quem se opos. Manter aqui e cumprir a oposicao, nao descumprir a minimizacao.',
  },
] as const;

/**
 * A COBRANCA. Roda no import, como `validateRetentionPolicy`, porque uma
 * fronteira que so e conferida quando alguem lembra de rodar o teste certo nao
 * e uma fronteira.
 */
export function validateTenantOffboardingPlan(): void {
  assertOffboardingPlan(TENANT_OFFBOARDING_PLAN);
}

/**
 * A regra, aplicavel a QUALQUER plano.
 *
 * Exportada de proposito: e a unica forma de o teste provar que o validador
 * REPROVA sem reescrever a regra do lado dele — e uma segunda implementacao no
 * teste divergiria em silencio, que e precisamente o defeito que esta lista
 * existe para impedir.
 */
export function assertOffboardingPlan(
  plan: readonly TenantOffboardingEntry[],
): void {
  const inventory = new Map(
    PERSONAL_DATA_MODELS.map((entry) => [entry.model, entry]),
  );
  const seen = new Set<string>();

  for (const entry of plan) {
    if (seen.has(entry.model)) {
      throw new Error(`Duplicate tenant offboarding model: ${entry.model}`);
    }
    seen.add(entry.model);

    const declared = inventory.get(entry.model);
    if (!declared) {
      throw new Error(
        `Tenant offboarding plan decides about ${entry.model}, which is not in the personal data inventory`,
      );
    }
    if (entry.rationale.trim().length < 40) {
      throw new Error(
        `Tenant offboarding decision without a written reason: ${entry.model}`,
      );
    }

    const treated = new Set(entry.fields);
    const preserved = new Set(entry.preservedFields ?? []);
    for (const field of [...treated, ...preserved]) {
      if (!declared.fields.includes(field)) {
        throw new Error(
          `Tenant offboarding plan for ${entry.model} names ${field}, which the inventory does not declare as personal`,
        );
      }
    }
    for (const field of treated) {
      if (preserved.has(field)) {
        throw new Error(
          `Tenant offboarding plan for ${entry.model} both treats and preserves ${field}`,
        );
      }
    }

    /*
     * O INVARIANTE QUE VALE POR TODOS OS OUTROS: cada coluna pessoal declarada
     * no inventario precisa aparecer de UM dos dois lados. Sem isto, adicionar
     * uma coluna de telefone a um modelo ja decidido passaria despercebida — o
     * plano continuaria "cobrindo" o modelo e a coluna nova sairia intacta da
     * anonimizacao.
     */
    const missing = declared.fields.filter(
      (field) => !treated.has(field) && !preserved.has(field),
    );
    if (missing.length > 0) {
      throw new Error(
        `Tenant offboarding plan for ${entry.model} decides nothing about: ${missing.join(', ')}`,
      );
    }

    if (
      (entry.disposition === 'PRESERVE' ||
        entry.disposition === 'OUT_OF_TENANT_SCOPE') &&
      entry.fields.length > 0
    ) {
      throw new Error(
        `Tenant offboarding plan for ${entry.model} claims to treat columns while declaring ${entry.disposition}`,
      );
    }
    if (
      (entry.disposition === 'REDACT' || entry.disposition === 'DELETE') &&
      entry.fields.length === 0
    ) {
      throw new Error(
        `Tenant offboarding plan for ${entry.model} declares ${entry.disposition} without naming a column`,
      );
    }
  }

  const undecided = PERSONAL_DATA_MODELS.filter(
    (entry) => !seen.has(entry.model),
  ).map((entry) => entry.model);
  if (undecided.length > 0) {
    throw new Error(
      `Personal data models without a tenant offboarding decision: ${undecided.join(', ')}`,
    );
  }
}

/** Modelos que a anonimizacao de conta realmente escreve. */
export function tenantOffboardingWriteTargets(): readonly TenantOffboardingEntry[] {
  return TENANT_OFFBOARDING_PLAN.filter(
    (entry) => entry.disposition === 'REDACT' || entry.disposition === 'DELETE',
  );
}

/** O que sobra depois da anonimizacao, com a razao — para a tela e o relatorio. */
export function tenantOffboardingRemainders(): readonly TenantOffboardingEntry[] {
  return TENANT_OFFBOARDING_PLAN.filter(
    (entry) =>
      entry.disposition === 'PRESERVE' ||
      entry.disposition === 'OUT_OF_TENANT_SCOPE',
  );
}

validateTenantOffboardingPlan();
