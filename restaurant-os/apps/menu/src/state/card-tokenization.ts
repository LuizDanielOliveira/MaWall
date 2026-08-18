import type { SealedCard } from '../api.ts';
import type { CardFields } from './card-form.ts';
import type { OnlineCardPolicy } from './online-payment.ts';

/**
 * A FRONTEIRA DO ESCOPO PCI — e ela é este arquivo, literalmente.
 *
 * O número do cartão, a validade, o CVV, o nome e o CPF do portador entram
 * aqui e não saem. O que sai é `SealedCard`: um blob que o SDK do provedor
 * cifrou com a chave PÚBLICA dele, no navegador, e que só ele consegue abrir.
 * Nosso servidor nunca vê o PAN — não em log, não em DTO, não em banco — e é
 * exatamente isso que mantém a empresa FORA do escopo do PCI-DSS.
 *
 * POR QUE O SDK VEM DO CDN DELES E NÃO DO NOSSO PACOTE. Não é preguiça nem
 * economia de bytes: hospedar a biblioteca de criptografia do provedor
 * significaria que a integridade do código que toca o cartão passa a ser
 * responsabilidade nossa — e é isso que puxa a empresa de volta para dentro do
 * escopo, com auditoria de mudança sobre cada byte servido. A lib mora no
 * domínio deles, versionada por eles.
 *
 * CARREGADO SOB DEMANDA, e só quando o cliente escolhe cartão. Quem paga em
 * dinheiro — a maioria — não busca nada.
 *
 * TUDO DESLIGADO POR PADRÃO. Nada disto aparece enquanto a filial não
 * publicar a política de cartão, o que hoje nenhuma API faz: a capability
 * `PUBLIC_CARD_ONLINE` está fechada por BLK-CARD-001, que é decisão humana
 * (provedor, KYC, 3DS, antifraude, escopo PCI) e não pendência técnica.
 */

/**
 * O endereço da biblioteca do provedor.
 *
 * Constante e exportada de propósito: ela precisa bater, byte a byte, com o
 * `script-src` da CSP em `vite.config.ts` e em `serve.mjs`. Um host aqui que a
 * política não permite é uma tela que carrega, aceita os dados e falha no
 * último toque — com o navegador barrando antes de qualquer requisição sair.
 */
export const CARD_SDK_ORIGIN = 'https://assets.pagseguro.com.br';
export const CARD_SDK_URL = `${CARD_SDK_ORIGIN}/checkout-sdk-js/rc/dist/browser/pagseguro.min.js`;

/** Teto de espera do script. Ver `api.ts`: rede sem teto não falha, trava. */
export const CARD_SDK_TIMEOUT_MS = 12_000;

/**
 * O QUE ESTA LOJA USA DO SDK — e nada além disso.
 *
 * O tipo é nosso e descreve a superfície mínima. Duas razões: o SDK não
 * publica tipos que possamos consumir sem empacotá-lo, e uma superfície
 * estreita é o que permite um teste injetar um dublê e provar o caminho todo
 * sem rede — inclusive as recusas, que são o caminho que mais quebra.
 */
export type CardSdk = {
  encryptCard(input: Record<string, string>): {
    encryptedCard?: string | null;
    hasErrors?: boolean;
    errors?: unknown;
  };
  /** Prepara a sessão 3DS. Só existe quando a filial exige autenticação. */
  setUp?(input: { session: string; env: string }): void;
  authenticate3DS?(input: Record<string, unknown>): Promise<{
    status?: string;
    id?: string | null;
  }>;
};

type SdkHost = {
  document: Pick<Document, 'createElement' | 'querySelector'> & {
    head: Pick<HTMLHeadElement, 'appendChild'>;
  };
  /** Onde o SDK se pendura ao carregar. */
  global: Record<string, unknown>;
  timeoutMs?: number;
};

/**
 * A busca em voo, para dois toques não baixarem o script duas vezes.
 *
 * Guardar a PROMESSA e não o SDK é o que torna a segunda chamada gratuita
 * mesmo antes de a primeira terminar — e a falha limpa o cache, porque uma
 * rede que caiu uma vez precisa poder ser tentada de novo.
 */
let pending: Promise<CardSdk> | null = null;

function hostOf(host?: SdkHost): SdkHost {
  if (host) return host;
  return {
    document: document as unknown as SdkHost['document'],
    global: window as unknown as Record<string, unknown>,
  };
}

function sdkFrom(global: Record<string, unknown>): CardSdk | null {
  const candidate = global.PagSeguro as CardSdk | undefined;
  return candidate && typeof candidate.encryptCard === 'function'
    ? candidate
    : null;
}

/**
 * Traz a biblioteca do provedor, uma vez.
 *
 * Rejeita — em vez de resolver com um objeto vazio — quando o script carrega
 * mas não expõe `encryptCard`. Esse caso é real (CDN servindo uma página de
 * erro com 200, bloqueador de conteúdo devolvendo um stub) e resolver aqui
 * levaria a falha para dentro do `encryptCard`, onde ela já teria os dados do
 * cartão em mãos.
 */
export function loadCardSdk(host?: SdkHost): Promise<CardSdk> {
  const scope = hostOf(host);
  const ready = sdkFrom(scope.global);
  if (ready) return Promise.resolve(ready);
  if (pending) return pending;

  pending = new Promise<CardSdk>((resolve, reject) => {
    const timeoutMs = scope.timeoutMs ?? CARD_SDK_TIMEOUT_MS;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const settle = (error: Error | null) => {
      if (timer !== null) clearTimeout(timer);
      const loaded = sdkFrom(scope.global);
      if (!error && loaded) return resolve(loaded);
      // A promessa cacheada morre junto com a falha: a próxima tentativa do
      // cliente precisa poder baixar de novo, e não herdar esta rejeição.
      pending = null;
      reject(error ?? new Error('card_sdk_incomplete'));
    };

    const existing = scope.document.querySelector(
      `script[src="${CARD_SDK_URL}"]`,
    ) as HTMLScriptElement | null;
    const script = existing ?? scope.document.createElement('script');
    script.addEventListener('load', () => settle(null), { once: true });
    script.addEventListener(
      'error',
      () => settle(new Error('card_sdk_unreachable')),
      { once: true },
    );
    timer = setTimeout(() => settle(new Error('card_sdk_timeout')), timeoutMs);
    if (!existing) {
      script.src = CARD_SDK_URL;
      script.async = true;
      scope.document.head.appendChild(script);
    }
  });
  return pending;
}

/** Busca antecipada: o cliente tocou em "Cartão agora" e ainda vai digitar. */
export function prefetchCardSdk(host?: SdkHost): void {
  void loadCardSdk(host).catch(() => {
    // Silêncio proposital, igual ao `prefetchCheckout`: o erro pertence ao
    // momento em que o cliente aperta "Pagar", não a uma busca que ele nem
    // pediu.
  });
}

export type SealFailureReason =
  | 'sdk'
  | 'encrypt'
  | 'three_ds_failed'
  | 'three_ds_rejected';

export type SealResult =
  | { ok: true; sealed: SealedCard }
  | { ok: false; reason: SealFailureReason };

/**
 * O ÚNICO LUGAR DA LOJA QUE MONTA O PACOTE COM OS DADOS DO CARTÃO.
 *
 * Recebe os campos crus, chama o `encryptCard` do provedor e devolve APENAS o
 * blob. Nada aqui registra, mede, guarda ou repassa o que entrou: não há
 * `console`, não há telemetria, não há retorno com os quatro últimos dígitos —
 * a fronteira do escopo PCI é a lista de campos de `SealedCard`, e um campo a
 * mais nele é um campo a mais atravessando o nosso servidor.
 *
 * O CPF ENTRA NA CRIPTOGRAFIA e não numa chave ao lado. É a diferença entre um
 * dado do portador cifrado e um dado do portador em claro no nosso corpo de
 * requisição — e a segunda opção coloca a empresa dentro do escopo por causa
 * de um campo de antifraude.
 */
export function sealCard(
  sdk: CardSdk,
  fields: CardFields,
  input: { publicKey: string; installments: number; authenticationId?: string },
): SealResult {
  const digits = fields.number.replace(/\D+/g, '');
  const expiry = fields.expiry.replace(/\D+/g, '');
  const encrypted = sdk.encryptCard({
    publicKey: input.publicKey,
    holder: fields.holder.trim().replace(/\s+/g, ' '),
    number: digits,
    expMonth: expiry.slice(0, 2),
    expYear: `20${expiry.slice(2, 4)}`,
    securityCode: fields.cvc.replace(/\D+/g, ''),
    taxId: fields.taxId.replace(/\D+/g, ''),
  });
  if (encrypted.hasErrors === true || !encrypted.encryptedCard) {
    return { ok: false, reason: 'encrypt' };
  }
  return {
    ok: true,
    sealed: {
      encrypted: encrypted.encryptedCard,
      installments: input.installments,
      authenticationId: input.authenticationId ?? null,
    },
  };
}

/**
 * O QUE O 3-D SECURE RESPONDE, traduzido para as três coisas que a tela faz.
 *
 * `AUTH_FLOW_COMPLETED` é o desfecho bom, com ou sem desafio na tela do banco.
 * `AUTH_NOT_SUPPORTED` é o emissor que não participa do protocolo: seguir sem
 * autenticação é legítimo, e é o próprio provedor quem assume o risco nesse
 * caminho — travar aqui recusaria cartões perfeitamente bons.
 * `CHANGE_PAYMENT_METHOD` é o emissor dizendo NÃO: insistir com o mesmo cartão
 * só produz uma recusa mais cara, então a tela manda trocar.
 */
export function threeDSOutcome(
  status: string | undefined,
): 'authenticated' | 'unsupported' | 'rejected' | 'failed' {
  if (status === 'AUTH_FLOW_COMPLETED') return 'authenticated';
  if (status === 'AUTH_NOT_SUPPORTED') return 'unsupported';
  if (status === 'CHANGE_PAYMENT_METHOD') return 'rejected';
  return 'failed';
}

export type ThreeDSResult =
  | { ok: true; authenticationId: string | null }
  | { ok: false; reason: 'three_ds_failed' | 'three_ds_rejected' };

/**
 * O DESAFIO DO BANCO EMISSOR, no navegador.
 *
 * Quem desenha o desafio é o SDK do provedor, num iframe do domínio DELE — a
 * senha do cliente e o app do banco nunca passam por esta página, e muito
 * menos pelo nosso servidor. Daqui volta um identificador de autenticação,
 * que é o que segue junto da cobrança.
 *
 * Uma falha do próprio fluxo (rede caindo no meio, iframe recusado) NÃO é
 * recusa do banco e por isso tem motivo próprio: mandar trocar de cartão
 * quando o que caiu foi a conexão faz o cliente ligar para o banco à toa.
 */
export async function authenticateThreeDS(
  sdk: CardSdk,
  fields: CardFields,
  input: {
    session: string;
    environment: string;
    amountCents: number;
    currency: string;
    installments: number;
    customer: { name: string; phone: string };
    /**
     * Onde o iframe do emissor vai aparecer. É um elemento NOSSO, dentro do
     * formulário: sem ele o SDK abre o desafio numa camada própria, por cima
     * de tudo, e no celular o cliente perde de vista o pedido que está
     * pagando. O conteúdo continua sendo do provedor — nós emprestamos o
     * retângulo, não lemos o que entra nele.
     */
    challengeContainerId?: string;
    onChallenge?: () => void;
  },
): Promise<ThreeDSResult> {
  if (typeof sdk.setUp !== 'function' || typeof sdk.authenticate3DS !== 'function') {
    return { ok: false, reason: 'three_ds_failed' };
  }
  const expiry = fields.expiry.replace(/\D+/g, '');
  try {
    sdk.setUp({ session: input.session, env: input.environment });
    const result = await sdk.authenticate3DS({
      customer: {
        name: fields.holder.trim(),
        taxId: fields.taxId.replace(/\D+/g, ''),
        phones: [{ country: '55', number: input.customer.phone }],
      },
      paymentMethod: {
        type: 'CREDIT_CARD',
        installments: input.installments,
        card: {
          number: fields.number.replace(/\D+/g, ''),
          expMonth: expiry.slice(0, 2),
          expYear: `20${expiry.slice(2, 4)}`,
          holder: { name: fields.holder.trim() },
        },
      },
      amount: { value: input.amountCents, currency: input.currency },
      dataOnly: false,
      challengeContainer: input.challengeContainerId,
      beforeChallenge: input.onChallenge,
    });
    const outcome = threeDSOutcome(result?.status);
    if (outcome === 'rejected') return { ok: false, reason: 'three_ds_rejected' };
    if (outcome === 'failed') return { ok: false, reason: 'three_ds_failed' };
    // `unsupported` segue sem identificador: não houve autenticação, e
    // inventar um id aqui seria afirmar ao servidor uma prova que não existe.
    return { ok: true, authenticationId: result?.id ?? null };
  } catch {
    return { ok: false, reason: 'three_ds_failed' };
  }
}

/**
 * O CAMINHO INTEIRO, do campo digitado ao blob — na ordem que importa.
 *
 * A autenticação vem ANTES da cifra porque o 3-D Secure é o passo que pode
 * demorar e que pode ser recusado: cifrar primeiro só produziria um blob de
 * uso único para jogar fora. E o blob nasce no último instante possível,
 * porque ele expira.
 */
export async function prepareCardPayment(input: {
  sdk: CardSdk;
  fields: CardFields;
  policy: OnlineCardPolicy;
  installments: number;
  amountCents: number;
  currency: string;
  environment: string;
  customer: { name: string; phone: string };
  challengeContainerId?: string;
  onChallenge?: () => void;
}): Promise<SealResult> {
  let authenticationId: string | undefined;
  if (input.policy.threeDSecure === 'required') {
    const authenticated = await authenticateThreeDS(input.sdk, input.fields, {
      session: input.policy.threeDSecureSession,
      environment: input.environment,
      amountCents: input.amountCents,
      currency: input.currency,
      installments: input.installments,
      customer: input.customer,
      challengeContainerId: input.challengeContainerId,
      onChallenge: input.onChallenge,
    });
    if (!authenticated.ok) return { ok: false, reason: authenticated.reason };
    authenticationId = authenticated.authenticationId ?? undefined;
  }
  return sealCard(input.sdk, input.fields, {
    publicKey: input.policy.publicKey,
    installments: input.installments,
    authenticationId,
  });
}
