import {
  NFCE_BUILD_ERROR,
  type NfceBuildError,
  type NfceBuildErrorCode,
} from './nfce-payload';
import type { FocusNfeError, FocusNfeErrorKind } from './focus-nfe.port';
import { FISCAL_CODE_FIELDS } from '../fiscal-codes';
import { FISCAL_TAX_PERIOD_ISSUES } from '../fiscal-tax-period';
import type { IfoodFiscalBlocker } from './ifood-fiscal-sale';

/**
 * A REJEICAO EXPLICADA (nota fiscal, passo F3): toda nota que nao sai leva um
 * CODIGO estruturado e uma frase em portugues simples, curta (cabe em duas
 * linhas a 360 px), que diz o que aconteceu e o que fazer.
 *
 * O codigo e o que a tela traduz (i18n pt-BR e en-US, passo F5) e o que vai
 * para `FiscalDocument.statusCode`; a frase e a reserva que vai para
 * `statusMessage`, para quem le o banco ou a API crua. Tres familias:
 *   FISCAL_NFCE_*  o MaWall recusou antes de enviar (o montador, a conta);
 *   FOCUS_NFE_*    o provedor recusou o pedido (token, cadastro, formato);
 *   SEFAZ_<cStat>  a SEFAZ respondeu e recusou (ou denegou) a nota.
 *
 * `owner` diz DE QUEM e o proximo passo, para a tela nunca pedir ao
 * restaurante o que e da equipe do MaWall:
 *   BRANCH      o restaurante resolve (cadastro, CPF, pagamento);
 *   ACCOUNTANT  o contador resolve (codigo fiscal, regime);
 *   MAWALL      a equipe do MaWall resolve (conta na Focus, defeito);
 *   SEFAZ       ninguem aqui: a SEFAZ ou o provedor estao fora, e o MaWall
 *               tenta de novo sozinho.
 *
 * `retry` COMANDA o servico de emissao, nao e so rotulo:
 *   AUTOMATIC  o MaWall tenta de novo sem ninguem tocar. A recusa da SEFAZ
 *              com AUTOMATIC (fora do ar, hora vencida) deixa a nota ENVIADA
 *              e a passada reenvia o mesmo `ref` com hora nova (D4); o erro
 *              do provedor com AUTOMATIC e o repetivel do adaptador;
 *   AFTER_FIX  a nota fica REJEITADA e espera alguem corrigir e tocar em
 *              "Emitir de novo".
 *
 * Nenhuma frase promete um aviso que nao existe: o que e da equipe do MaWall
 * manda falar com o suporte (o alerta de recusa e do passo F5).
 *
 * Nada da conta vai na frase nem no detalhe: nem CPF, nem nome, nem valor.
 * Funcao pura. Comentario e frase sem acento (catraca de i18n da API).
 */

export type FiscalProblemOwner =
  'BRANCH' | 'ACCOUNTANT' | 'MAWALL' | 'SEFAZ' | 'REGULATOR';

export type FiscalRejection = {
  /** O codigo que vai para `statusCode` (`^[A-Za-z0-9_.-]{1,64}$`). */
  code: string;
  owner: FiscalProblemOwner;
  retry: 'AUTOMATIC' | 'AFTER_FIX';
  /** A frase de reserva, sem dado da conta, ate 120 caracteres. */
  message: string;
  /** ONDE: campos sanitizados (nome de campo, nunca o valor). */
  fields: string[];
  /** O `status_sefaz` quando foi a SEFAZ que respondeu. */
  sefazStatus: string | null;
};

/** Teto da frase: duas linhas na tela de 360 px. */
export const FISCAL_REJECTION_MESSAGE_MAX = 120;

/** O codigo do MaWall quando o token da empresa nao esta configurado. */
export const FISCAL_CREDENTIAL_MISSING = 'FISCAL_NFCE_CREDENTIAL_MISSING';

/** O codigo da nota que gastou as tentativas da conta (CHECK 1..100). */
export const FISCAL_ATTEMPTS_EXHAUSTED = 'FISCAL_NFCE_ATTEMPTS_EXHAUSTED';

type Entry = {
  owner: FiscalProblemOwner;
  retry: FiscalRejection['retry'];
  message: string;
};

const BUILD: Readonly<Record<NfceBuildErrorCode, Entry>> = {
  [NFCE_BUILD_ERROR.REF_INVALID]: {
    owner: 'MAWALL',
    retry: 'AFTER_FIX',
    message: 'Falha interna ao montar a nota. Fale com o suporte do MaWall.',
  },
  [NFCE_BUILD_ERROR.ORIGIN_OUT_OF_SCOPE]: {
    owner: 'MAWALL',
    retry: 'AFTER_FIX',
    message:
      'Origem do pedido sem integracao fiscal. Fale com o suporte do MaWall.',
  },
  [NFCE_BUILD_ERROR.MARKETPLACE_INVALID]: {
    owner: 'MAWALL',
    retry: 'AFTER_FIX',
    message:
      'A identidade fiscal do pedido iFood nao confere. Fale com o suporte antes de emitir.',
  },
  [NFCE_BUILD_ERROR.IFOOD_PAYMENT_EVIDENCE_REQUIRED]: {
    owner: 'MAWALL',
    retry: 'AFTER_FIX',
    message:
      'Faltam dados fiscais do pagamento iFood. Fale com o suporte antes de emitir.',
  },
  [NFCE_BUILD_ERROR.TAX_PERIOD_BLOCKED]: {
    owner: 'MAWALL',
    retry: 'AFTER_FIX',
    message:
      'O MaWall precisa concluir e validar as regras deste periodo. Fale com o suporte.',
  },
  [NFCE_BUILD_ERROR.EMITTER_INVALID]: {
    owner: 'BRANCH',
    retry: 'AFTER_FIX',
    message:
      'Dados do emitente incompletos. Confira em Configuracoes > Nota fiscal.',
  },
  [NFCE_BUILD_ERROR.AMOUNT_INVALID]: {
    owner: 'MAWALL',
    retry: 'AFTER_FIX',
    message: 'Valores da conta fora do formato da nota. Fale com o suporte.',
  },
  [NFCE_BUILD_ERROR.LINE_INVALID]: {
    owner: 'MAWALL',
    retry: 'AFTER_FIX',
    message:
      'Um item da conta esta fora do formato da nota. Fale com o suporte.',
  },
  [NFCE_BUILD_ERROR.EMPTY_SALE]: {
    owner: 'BRANCH',
    retry: 'AFTER_FIX',
    message: 'A conta nao tem item para a nota.',
  },
  [NFCE_BUILD_ERROR.ITEM_CODES_MISSING]: {
    owner: 'ACCOUNTANT',
    retry: 'AFTER_FIX',
    message:
      'Um produto esta sem codigo fiscal. Complete o codigo e emita de novo.',
  },
  [NFCE_BUILD_ERROR.ITEM_NEEDS_TAX_RATE]: {
    owner: 'ACCOUNTANT',
    retry: 'AFTER_FIX',
    message:
      'Um produto precisa de aliquota. Complete os parametros confirmados pelo contador em Nota fiscal.',
  },
  [NFCE_BUILD_ERROR.ITEM_TAX_CONFIGURATION_INVALID]: {
    owner: 'ACCOUNTANT',
    retry: 'AFTER_FIX',
    message:
      'Tributacao incompleta ou incompativel com NFC-e. Confira as pendencias em Nota fiscal com o contador.',
  },
  [NFCE_BUILD_ERROR.ITEM_TAX_BASE_INVALID]: {
    owner: 'ACCOUNTANT',
    retry: 'AFTER_FIX',
    message:
      'A base tributaria calculada e invalida. Confira aliquotas, reducoes e bases com o contador.',
  },
  [NFCE_BUILD_ERROR.TAX_RULES_YEAR_UNSUPPORTED]: {
    owner: 'MAWALL',
    retry: 'AFTER_FIX',
    message:
      'O MaWall precisa atualizar as regras fiscais para este ano. Fale com o suporte antes de emitir.',
  },
  [NFCE_BUILD_ERROR.LINE_CODES_MISSING]: {
    owner: 'ACCOUNTANT',
    retry: 'AFTER_FIX',
    message: 'A taxa da conta esta sem codigo fiscal. Complete em Nota fiscal.',
  },
  [NFCE_BUILD_ERROR.DISCOUNT_EXCEEDS_ITEMS]: {
    owner: 'BRANCH',
    retry: 'AFTER_FIX',
    message: 'O desconto passou do valor dos itens. Confira a conta.',
  },
  [NFCE_BUILD_ERROR.NON_POSITIVE_TOTAL]: {
    owner: 'BRANCH',
    retry: 'AFTER_FIX',
    message: 'A conta ficou sem valor a declarar. Nada sai na nota.',
  },
  [NFCE_BUILD_ERROR.NO_PAYMENT]: {
    owner: 'BRANCH',
    retry: 'AFTER_FIX',
    message: 'A conta nao tem pagamento registrado. Registre e emita de novo.',
  },
  [NFCE_BUILD_ERROR.PAYMENT_OUT_OF_SCOPE]: {
    owner: 'BRANCH',
    retry: 'AFTER_FIX',
    message: 'Uma forma de pagamento da conta nao vai na nota por aqui.',
  },
  [NFCE_BUILD_ERROR.CHANGE_NOT_CASH]: {
    owner: 'BRANCH',
    retry: 'AFTER_FIX',
    message: 'Ha troco fora do dinheiro. Confira os pagamentos da conta.',
  },
  [NFCE_BUILD_ERROR.PAYMENT_MISMATCH]: {
    owner: 'BRANCH',
    retry: 'AFTER_FIX',
    message: 'Os pagamentos nao fecham com o total. Confira e emita de novo.',
  },
  [NFCE_BUILD_ERROR.RECIPIENT_INVALID]: {
    owner: 'BRANCH',
    retry: 'AFTER_FIX',
    message: 'O CPF ou CNPJ do cliente esta errado. Corrija e emita de novo.',
  },
  [NFCE_BUILD_ERROR.DELIVERY_RECIPIENT_REQUIRED]: {
    owner: 'BRANCH',
    retry: 'AFTER_FIX',
    message: 'Nota de entrega pede o CPF do cliente. Informe e emita de novo.',
  },
  [NFCE_BUILD_ERROR.DELIVERY_ADDRESS_REQUIRED]: {
    owner: 'BRANCH',
    retry: 'AFTER_FIX',
    message:
      'Nota de entrega pede o endereco com CEP. Complete e emita de novo.',
  },
};

const FOCUS: Readonly<Record<FocusNfeErrorKind, Entry>> = {
  INVALID_REQUEST: {
    owner: 'MAWALL',
    retry: 'AFTER_FIX',
    message:
      'O provedor recusou o pedido da nota. Fale com o suporte do MaWall.',
  },
  UNAUTHORIZED: {
    owner: 'MAWALL',
    retry: 'AFTER_FIX',
    message:
      'A conta da nota no provedor nao esta pronta. Fale com o suporte do MaWall.',
  },
  FORBIDDEN: {
    owner: 'MAWALL',
    retry: 'AFTER_FIX',
    message:
      'A conta da nota no provedor nao esta pronta. Fale com o suporte do MaWall.',
  },
  NOT_FOUND: {
    owner: 'MAWALL',
    retry: 'AFTER_FIX',
    message: 'O provedor nao achou a nota. Fale com o suporte do MaWall.',
  },
  ALREADY_PROCESSED: {
    owner: 'SEFAZ',
    retry: 'AUTOMATIC',
    message: 'A nota ja existe no provedor. O MaWall confere sozinho.',
  },
  PENDING_OPERATION: {
    owner: 'SEFAZ',
    retry: 'AUTOMATIC',
    message: 'A nota ainda esta em processamento. O MaWall confere sozinho.',
  },
  NOT_AUTHORIZED: {
    owner: 'MAWALL',
    retry: 'AFTER_FIX',
    message:
      'A nota nao esta autorizada no provedor. Fale com o suporte do MaWall.',
  },
  NOT_CONFIGURED: {
    owner: 'MAWALL',
    retry: 'AFTER_FIX',
    message:
      'A empresa ainda nao esta pronta no provedor. Fale com o suporte do MaWall.',
  },
  CERTIFICATE_REJECTED: {
    owner: 'BRANCH',
    retry: 'AFTER_FIX',
    message: 'O certificado digital foi recusado. Envie o certificado de novo.',
  },
  VALIDATION: {
    owner: 'MAWALL',
    retry: 'AFTER_FIX',
    message:
      'O provedor recusou um campo da nota. Fale com o suporte do MaWall.',
  },
  RATE_LIMITED: {
    owner: 'SEFAZ',
    retry: 'AUTOMATIC',
    message: 'Provedor da nota ocupado agora. O MaWall tenta de novo sozinho.',
  },
  TRANSIENT: {
    owner: 'SEFAZ',
    retry: 'AUTOMATIC',
    message: 'Provedor da nota sem resposta. O MaWall tenta de novo sozinho.',
  },
  UNKNOWN_OUTCOME: {
    owner: 'SEFAZ',
    retry: 'AUTOMATIC',
    message:
      'Resposta da nota nao chegou. O MaWall confere sozinho, sem duplicar.',
  },
};

/**
 * As recusas da SEFAZ que mais aparecem em restaurante, pelo `cStat`. O
 * resto cai na frase geral com o codigo, para o contador procurar.
 */
const SEFAZ: ReadonlyMap<string, Entry> = new Map([
  [
    // Hora de emissao atrasada: o reenvio do mesmo `ref` monta a hora nova.
    '704',
    {
      owner: 'SEFAZ',
      retry: 'AUTOMATIC',
      message:
        'A hora da nota passou do prazo da SEFAZ. O MaWall envia de novo.',
    },
  ],
  [
    '703',
    {
      owner: 'BRANCH',
      retry: 'AFTER_FIX',
      message: 'A hora da nota saiu do prazo da SEFAZ. Emita de novo.',
    },
  ],
  [
    '391',
    {
      owner: 'MAWALL',
      retry: 'AFTER_FIX',
      message:
        'Faltaram dados do cartao na nota. Fale com o suporte do MaWall.',
    },
  ],
  [
    '539',
    {
      owner: 'MAWALL',
      retry: 'AFTER_FIX',
      message: 'O numero da nota ja foi usado. Fale com o suporte do MaWall.',
    },
  ],
  [
    '778',
    {
      owner: 'ACCOUNTANT',
      retry: 'AFTER_FIX',
      message: 'O NCM de um produto nao existe. Peca o NCM certo ao contador.',
    },
  ],
  [
    '777',
    {
      owner: 'ACCOUNTANT',
      retry: 'AFTER_FIX',
      message: 'Um produto esta sem NCM valido. Peca o NCM certo ao contador.',
    },
  ],
  [
    '386',
    {
      owner: 'ACCOUNTANT',
      retry: 'AFTER_FIX',
      message:
        'O CFOP de um produto nao serve para esta venda. Fale com o contador.',
    },
  ],
  [
    '787',
    {
      owner: 'BRANCH',
      retry: 'AFTER_FIX',
      message:
        'Nota de entrega pede o CPF do cliente. Informe e emita de novo.',
    },
  ],
  [
    '788',
    {
      owner: 'BRANCH',
      retry: 'AFTER_FIX',
      message:
        'Nota de entrega pede o endereco com CEP. Complete e emita de novo.',
    },
  ],
  [
    '785',
    {
      owner: 'ACCOUNTANT',
      retry: 'AFTER_FIX',
      message:
        'A SEFAZ desta UF nao aceita nota de entrega. Fale com o contador.',
    },
  ],
  [
    '225',
    {
      owner: 'MAWALL',
      retry: 'AFTER_FIX',
      message:
        'A nota saiu fora do formato da SEFAZ. Fale com o suporte do MaWall.',
    },
  ],
  [
    '301',
    {
      owner: 'ACCOUNTANT',
      retry: 'AFTER_FIX',
      message:
        'A SEFAZ denegou a nota: emitente irregular. Fale com o contador.',
    },
  ],
  [
    '302',
    {
      owner: 'ACCOUNTANT',
      retry: 'AFTER_FIX',
      message:
        'A SEFAZ denegou a nota: cliente irregular. Fale com o contador.',
    },
  ],
  [
    '108',
    {
      owner: 'SEFAZ',
      retry: 'AUTOMATIC',
      message: 'A SEFAZ esta fora do ar. O MaWall tenta de novo sozinho.',
    },
  ],
  [
    '109',
    {
      owner: 'SEFAZ',
      retry: 'AUTOMATIC',
      message: 'A SEFAZ esta fora do ar. O MaWall tenta de novo sozinho.',
    },
  ],
]);

const SEFAZ_STATUS = /^[0-9]{1,4}$/u;
const FIELD = /^[a-z0-9_.[\]]{1,80}$/u;
const MAX_FIELDS = 10;
// Internal field identifiers are camelCase; do not broaden the provider's
// sanitization to arbitrary uppercase/free text just to retain these names.
const INTERNAL_FIELDS = new Set<string>([
  ...FISCAL_CODE_FIELDS,
  ...FISCAL_TAX_PERIOD_ISSUES,
  'gtin',
  'taxRegime',
]);

function sanitizedFields(fields: readonly string[] | undefined): string[] {
  return [
    ...new Set(
      (fields ?? []).filter(
        (field) => FIELD.test(field) || INTERNAL_FIELDS.has(field),
      ),
    ),
  ].slice(0, MAX_FIELDS);
}

function rejection(
  code: string,
  entry: Entry,
  fields: readonly string[] | undefined,
  sefazStatus: string | null = null,
): FiscalRejection {
  return {
    code,
    owner: entry.owner,
    retry: entry.retry,
    message: entry.message,
    fields: sanitizedFields(fields),
    sefazStatus,
  };
}

/** A recusa do montador, antes de qualquer envio. */
export function explainBuildError(error: NfceBuildError): FiscalRejection {
  if (error.code === NFCE_BUILD_ERROR.TAX_PERIOD_BLOCKED) {
    const pending = error.detail.fields ?? [];
    if (pending.includes('CBS_REFERENCE_RATE_PENDING')) {
      return rejection(
        error.code,
        {
          owner: 'REGULATOR',
          retry: 'AFTER_FIX',
          message:
            'CBS deste periodo aguarda publicacao oficial. Consulte as pendencias em Nota fiscal.',
        },
        pending,
      );
    }
    if (pending.includes('RTC_2027_REGIME_RULES_PENDING')) {
      return rejection(
        error.code,
        {
          owner: 'REGULATOR',
          retry: 'AFTER_FIX',
          message:
            'Regras deste regime aguardam publicacao oficial. Consulte as pendencias em Nota fiscal.',
        },
        pending,
      );
    }
  }
  return rejection(error.code, BUILD[error.code], error.detail.fields);
}

/** No provider call is made when the marketplace facts cannot be reconciled. */
export function explainIfoodFiscalBlocker(
  code: IfoodFiscalBlocker,
): FiscalRejection {
  const messages: Partial<Record<IfoodFiscalBlocker, string>> = {
    IFOOD_FISCAL_OWNERSHIP_CHANGED:
      'A responsabilidade fiscal mudou depois deste pedido iFood. Confira se ja houve nota antes de emitir.',
    IFOOD_FISCAL_POLICY_NOT_GRANTED:
      'O MaWall nao esta autorizado a emitir por esta conexao iFood. Confira a matriz de autoridade.',
    IFOOD_FISCAL_SNAPSHOT_MISSING:
      'Faltam os dados fiscais originais deste pedido iFood. Fale com o suporte antes de emitir.',
    IFOOD_FISCAL_IDENTITY_MISMATCH:
      'Os dados iFood nao pertencem a este pedido e loja. Fale com o suporte antes de emitir.',
    IFOOD_FISCAL_AMOUNTS_INVALID:
      'Os valores originais iFood nao fecham. Fale com o suporte antes de emitir.',
    IFOOD_FISCAL_BENEFITS_UNSUPPORTED:
      'O desconto ou subsidio iFood precisa de conferencia fiscal. Fale com o suporte.',
    IFOOD_FISCAL_FEES_UNSUPPORTED:
      'O responsavel pelas taxas iFood nao esta comprovado. Fale com o suporte antes de emitir.',
    IFOOD_FISCAL_PAYMENT_UNSUPPORTED:
      'A forma de pagamento iFood precisa de conferencia fiscal. Fale com o suporte.',
    IFOOD_FISCAL_PAYMENT_EVIDENCE_REQUIRED:
      'Falta autorizacao ou credenciadora do pagamento iFood. Fale com o suporte antes de emitir.',
    IFOOD_FISCAL_ITEMS_MISMATCH:
      'Os itens da conta diferem do pedido iFood original. Fale com o suporte antes de emitir.',
    IFOOD_FISCAL_ADJUSTED_ORDER:
      'O pedido iFood foi ajustado ou estornado. Confira a venda com o suporte antes de emitir.',
    IFOOD_FISCAL_TEST_ORDER:
      'Pedido iFood de teste nao pode emitir nota de producao. Confira o ambiente da integracao.',
  };
  return rejection(
    code,
    {
      owner: 'MAWALL',
      retry: 'AFTER_FIX',
      message:
        messages[code] ??
        'A emissao fiscal deste pedido iFood nao esta autorizada. Confira a integracao com o suporte.',
    },
    [],
  );
}

/** A recusa do provedor (ou da rede ate ele). */
export function explainFocusError(error: FocusNfeError): FiscalRejection {
  return rejection(`FOCUS_NFE_${error.kind}`, FOCUS[error.kind], [
    ...error.fields,
  ]);
}

/**
 * A resposta da SEFAZ que nao autorizou (rejeitada ou denegada). O codigo e
 * `SEFAZ_<cStat>`; sem `cStat` legivel, `SEFAZ_REJECTED`.
 */
export function explainSefazRefusal(input: {
  sefazStatus: string | null;
  fields?: readonly string[];
  denied?: boolean;
}): FiscalRejection {
  const status =
    input.sefazStatus && SEFAZ_STATUS.test(input.sefazStatus)
      ? input.sefazStatus
      : null;
  const listed = status ? SEFAZ.get(status) : undefined;
  // A denegada gastou o numero e nunca se resolve sozinha: um cStat que o
  // MaWall reenvia (fora do ar) nao vale para ela.
  const known =
    input.denied && listed?.retry === 'AUTOMATIC' ? undefined : listed;
  const entry: Entry = known ?? {
    owner: 'ACCOUNTANT',
    retry: 'AFTER_FIX',
    message: input.denied
      ? 'A SEFAZ denegou a nota. Fale com o contador.'
      : status
        ? `A SEFAZ recusou a nota (codigo ${status}). Veja com o contador.`
        : 'A SEFAZ recusou a nota. Veja com o contador e emita de novo.',
  };
  return rejection(
    status
      ? `SEFAZ_${status}`
      : input.denied
        ? 'SEFAZ_DENIED'
        : 'SEFAZ_REJECTED',
    entry,
    input.fields,
    status,
  );
}

/** O token da empresa na Focus nao esta nas variaveis de ambiente. */
export function explainMissingCredential(): FiscalRejection {
  return rejection(
    FISCAL_CREDENTIAL_MISSING,
    {
      owner: 'MAWALL',
      retry: 'AFTER_FIX',
      message:
        'A conta da nota no provedor nao esta pronta. Fale com o suporte do MaWall.',
    },
    [],
  );
}

/**
 * A conta gastou as 100 tentativas (CHECK do F2) e a Focus confirmou que a
 * nota nao existe la: nada foi autorizado, e so o suporte desfaz.
 */
export function explainAttemptsExhausted(): FiscalRejection {
  return rejection(
    FISCAL_ATTEMPTS_EXHAUSTED,
    {
      owner: 'MAWALL',
      retry: 'AFTER_FIX',
      message:
        'A nota passou do limite de tentativas. Fale com o suporte do MaWall.',
    },
    [],
  );
}

/**
 * Por que a nota aberta da conta nao deve mais sair (a venda saiu do plano
 * depois de a nota abrir): a conta foi cancelada, e venda de aplicativo de
 * entrega, fechou sem valor, e de antes de a filial ligar a nota, ou a
 * conta ficou aberta tempo demais (a nota criada pelo "CPF na nota" nao
 * guarda o CPF para sempre numa venda que nunca fechou).
 */
export type FiscalWithdrawnSale =
  | 'CANCELLED'
  | 'MARKETPLACE'
  | 'NOTHING_TO_ISSUE'
  | 'BEFORE_ENABLED'
  | 'ABANDONED';

const WITHDRAWN: Readonly<
  Record<FiscalWithdrawnSale, { code: string; message: string }>
> = {
  CANCELLED: {
    code: 'FISCAL_NFCE_SALE_CANCELLED',
    message: 'A conta foi cancelada antes de a nota sair. Nao ha nota.',
  },
  MARKETPLACE: {
    code: 'FISCAL_NFCE_SALE_MARKETPLACE',
    message: 'Venda de aplicativo de entrega nao sai nota por aqui.',
  },
  NOTHING_TO_ISSUE: {
    code: 'FISCAL_NFCE_SALE_NOTHING_TO_ISSUE',
    message: 'A conta fechou sem valor a declarar. Nao ha nota.',
  },
  BEFORE_ENABLED: {
    code: 'FISCAL_NFCE_SALE_BEFORE_ENABLED',
    message: 'Venda de antes de a nota ser ligada. Ela nao sai sozinha.',
  },
  ABANDONED: {
    code: 'FISCAL_NFCE_SALE_ABANDONED',
    message: 'A conta ficou aberta tempo demais. A nota nao sai sozinha.',
  },
};

/**
 * A NOTA QUE NAO DEVE MAIS SAIR: a recusa local que antecede o descarte
 * (REJECTED -> DISCARDED, F2). E informacao, nao um problema a resolver:
 * ninguem precisa tocar em nada.
 */
export function explainWithdrawnSale(
  reason: FiscalWithdrawnSale,
): FiscalRejection {
  const entry = WITHDRAWN[reason];
  return rejection(
    entry.code,
    { owner: 'BRANCH', retry: 'AFTER_FIX', message: entry.message },
    [],
  );
}

/**
 * O detalhe do diario (`FiscalDocumentEvent.detail`): codigo, dono, campos e
 * `cStat`. Pequeno por construcao (a CHECK limita a 4 KB) e sem dado da conta.
 */
export function rejectionDetail(
  value: FiscalRejection,
): Record<string, string | string[]> {
  return {
    code: value.code,
    owner: value.owner,
    retry: value.retry,
    ...(value.fields.length > 0 ? { fields: value.fields } : {}),
    ...(value.sefazStatus ? { sefazStatus: value.sefazStatus } : {}),
  };
}
