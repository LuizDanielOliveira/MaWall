import type { SealedCard } from '../api.ts';
import type { CardHolderFields } from './card-form.ts';

/**
 * A FRONTEIRA DO ESCOPO PCI — e ela ficou MAIS ESTREITA que a anterior.
 *
 * O trilho antigo (PagBank) era: os nossos `<input>` do React seguravam o
 * número, a validade e o CVV, e o SDK cifrava os valores que NÓS líamos. Isso
 * já mantinha o PAN fora do servidor, mas não fora do nosso JavaScript: os
 * dezesseis dígitos passavam por `useState`, por props, por um `onChange` a
 * cada tecla, e por qualquer coisa que alguém pendurasse ali sem perceber.
 *
 * O trilho novo (Mercado Pago Secure Fields) tira o PAN até do navegador NOSSO:
 * os campos de número, validade e código de segurança são IFRAMES hospedados
 * pelo provedor, montados dentro de retângulos que emprestamos. O que o cliente
 * digita nasce e morre dentro do documento DELES. Nosso código não tem como ler
 * — não há `value` a que ele tenha acesso, não há evento que carregue o valor,
 * não há `ref` que aponte para dentro. Um `console` esquecido nesta loja não
 * teria o que registrar, porque a informação nunca esteve no alcance dele.
 *
 * POR QUE ISSO IMPORTA e não é preciosismo: com os inputs próprios, a prova de
 * que o PAN não vaza era uma prova sobre o COMPORTAMENTO do nosso código, e
 * comportamento se altera numa linha. Com os iframes, é uma prova sobre a
 * ARQUITETURA — origem diferente, política de mesma-origem do navegador no meio
 * —, e ela não some porque alguém acrescentou uma telemetria.
 *
 * O QUE ATRAVESSA O NOSSO JAVASCRIPT, e é bom dizer com todas as letras: o BIN
 * (os seis primeiros dígitos), que o SDK devolve num evento para que se possa
 * perguntar a bandeira. BIN não é PAN: ele identifica o EMISSOR e a faixa do
 * produto, é o mesmo para milhões de cartões, não identifica portador e não
 * paga nada. Ele existe aqui por uma razão concreta — a API de cobrança exige
 * `paymentMethodId`, e quem sabe traduzir `411111` em `visa` é o provedor.
 *
 * O QUE SAI DAQUI não é mais um blob cifrado: é um CARD TOKEN de uso único
 * (`SealedCard.token`), emitido pelo provedor dentro do navegador contra a
 * chave pública DA CONTA QUE RECEBE. Ele não é reversível, não vale duas vezes
 * e expira.
 *
 * POR QUE O SDK VEM DO CDN DELES E NÃO DO NOSSO PACOTE. Mesma razão de antes, e
 * agora com um segundo motivo: hospedar a biblioteca significaria assumir a
 * integridade do código que toca o cartão — e, com Secure Fields, significaria
 * também servir o documento dos iframes da NOSSA origem, que é literalmente
 * desmontar o isolamento que os torna melhores que os inputs antigos.
 *
 * CARREGADO SOB DEMANDA, e só quando o cliente escolhe cartão. Quem paga em
 * dinheiro — a maioria — não busca nada.
 *
 * TUDO DESLIGADO POR PADRÃO. Nada disto aparece enquanto a filial não publicar
 * a política de cartão, o que hoje nenhuma API faz: a capability
 * `PUBLIC_CARD_ONLINE` está fechada por BLK-CARD-001, que é decisão humana
 * (provedor, KYC, 3DS, antifraude, escopo PCI) e não pendência técnica.
 *
 * ISTO JÁ FOI MEDIDO CONTRA O SDK REAL — e o parágrafo anterior, que dizia o
 * contrário, era verdade até 27/08/2026. Vale registrar a troca inteira, porque
 * o que a medição achou é o argumento a favor de medir.
 *
 * Até aqui a forma da biblioteca vinha da documentação pública do MercadoPago.js
 * V2 e do que a porta do servidor já declara (`services/api/src/payments/
 * card-online-provider.port.ts`), e nenhuma chamada desta loja tinha saído num
 * navegador de verdade. O primeiro cartão digitado em produção não passou de um
 * formulário que não aceitava tecla: a CSP listava as origens que a documentação
 * cita e NENHUMA das que o SDK realmente usa para montar os campos. Ver
 * `CARD_FIELDS_ORIGIN`.
 *
 * O que segue descrito a partir de documentação — e continua sendo — é o
 * COMPORTAMENTO das chamadas (`getPaymentMethods`, `createCardToken`, o formato
 * do token). O que passou a ser medido é a FORMA de carregamento: origens,
 * preflight dos iframes, e as duas opções que o construtor liga sozinho
 * (`createCardSdk`). Onde este arquivo disser "o SDK devolve X", continue lendo
 * "a documentação do provedor diz que devolve X".
 */

/**
 * O endereço da biblioteca do provedor.
 *
 * Constante e exportada de propósito: ela precisa bater, byte a byte, com o
 * `script-src` da CSP em `vite.config.ts` e com o espelho hermético do release
 * candidate. Um host aqui que a política não permite é uma tela que carrega,
 * aceita os dados e falha no último toque — com o navegador barrando antes de
 * qualquer requisição sair.
 */
export const CARD_SDK_ORIGIN = 'https://sdk.mercadopago.com';
export const CARD_SDK_URL = `${CARD_SDK_ORIGIN}/js/v2`;

/**
 * A SEGUNDA ORIGEM, e ela é nova nesta migração.
 *
 * O SDK do PagBank cifrava localmente: uma origem bastava para tudo. O do
 * Mercado Pago não — `getPaymentMethods` e `createCardToken` são chamadas de
 * REDE para a API do provedor, e é lá que o token nasce. Sem este host em
 * `connect-src`, o formulário monta, os iframes aparecem, o cliente digita
 * tudo e o toque em "Pagar" morre no navegador sem um byte na rede: o pior
 * momento possível para descobrir uma diretiva faltando.
 */
export const CARD_API_ORIGIN = 'https://api.mercadopago.com';

/**
 * A TERCEIRA E A QUARTA ORIGENS — as que faltavam, e que só uma medição acharia.
 *
 * O QUE O SDK FAZ, lido do bundle servido em produção (`/js/v2`): antes de
 * criar o iframe de cada campo ele faz um PREFLIGHT — `fetchPage(cacheUrl)`,
 * com `fetchPage(sourceUrl)` como reserva — e só então aponta o `src` do iframe
 * para a URL que respondeu. Em produção essas duas são:
 *
 *   cacheUrl   https://secure-fields.mercadopago.com/
 *   sourceUrl  https://api-static.mercadopago.com/secure-fields
 *
 * NENHUMA das duas é `sdk.mercadopago.com`. Com a política anterior o preflight
 * era barrado em `connect-src`, o SDK rejeitava a promessa SEM ARGUMENTO
 * (`Promise.reject()` literal, no caminho de esgotamento de tentativas), o
 * próprio `catch` dele quebrava em `Cannot read properties of undefined
 * (reading 'message')` — e os três retângulos ficavam na tela sem aceitar uma
 * tecla. O sintoma que o cliente relata não é "erro ao pagar": é "o campo não
 * deixa eu digitar".
 *
 * AS DUAS PRECISAM ESTAR NAS DUAS DIRETIVAS. Em `connect-src` porque o
 * preflight é um `fetch`; em `frame-src` porque o `src` do iframe sai
 * justamente da que respondeu — inclusive a reserva, que só entra em cena
 * quando a primeira falha, ou seja, exatamente quando ninguém está olhando.
 *
 * O QUE DELIBERADAMENTE NÃO ENTROU, tendo aparecido no bundle:
 *   `http2.mlstatic.com`    assets do Bricks. Esta loja usa Secure Fields.
 *   `api.mercadolibre.com`  melidata, a telemetria de comportamento do
 *                           provedor. Ver `createCardSdk`: ela é DESLIGADA na
 *                           construção, e não apenas barrada aqui.
 */
export const CARD_FIELDS_ORIGIN = 'https://secure-fields.mercadopago.com';
export const CARD_ASSETS_ORIGIN = 'https://api-static.mercadopago.com';

/**
 * A QUINTA ORIGEM — a do ANTIFRAUDE, e ela nao tem "mercadopago" no nome.
 *
 * O QUE ACONTECEU. O `security.js` subiu, rodou, e foi barrado pela nossa
 * propria politica antes de coletar coisa alguma. Dois erros no console de
 * producao, os dois apontando para o MESMO host:
 *
 *   Connecting to 'https://www.mercadolibre.com/jms/lgz/background/etid'
 *     violates connect-src
 *   Framing 'https://www.mercadolibre.com/'
 *     violates frame-src
 *
 * EU JA TINHA INSPECIONADO O `security.js` E PAREI CEDO DEMAIS. Ele so cita
 * `api.mercadopago.com`, e eu tomei aquilo como a lista completa. Nao era: o
 * script pede `POST /v1/device_sessions/web_device`, e a RESPOSTA traz um campo
 * `widget` com ~58 KB de codigo que ele executa inline. Os hosts do antifraude
 * de verdade estao dentro do widget, nao do carregador — e o widget so existe
 * depois de uma chamada autenticada. Seguir a cadeia ate o fim era o trabalho;
 * parar no primeiro arquivo custou um deploy e uma recusa real.
 *
 * DUAS DIRETIVAS, e as duas sao obrigatorias:
 *   `connect-src` — `getEtag()` faz XHR em `/jms/lgz/background/etid`, disparado
 *                   incondicionalmente quando o widget e avaliado;
 *   `frame-src`   — `createIframe()` monta um iframe em
 *                   `/jms/lgz/background?dps=armor`, registrado no `load`.
 *
 * `img-src` NAO PRECISA DE MUDANCA e vale dizer por que: o widget tambem
 * dispara `new Image()` para `www.mercadolibre.com`, `www.mercadopago.com.br` e
 * `www.mercadolivre.com`, e todos passam pelo `img-src 'self' data: https:` que
 * a politica ja tem. Fica registrado para quem um dia apertar aquela diretiva:
 * apertar sem incluir estes tres quebra o antifraude em silencio.
 */
export const CARD_DEVICE_ORIGIN = 'https://www.mercadolibre.com';

/** Teto de espera do script. Ver `api.ts`: rede sem teto não falha, trava. */
export const CARD_SDK_TIMEOUT_MS = 12_000;

/** O script carregado não garante que as chamadas seguintes respondam. */
export const CARD_OPERATION_TIMEOUT_MS = 12_000;

class CardOperationTimeout extends Error {}

/**
 * O SDK não oferece cancelamento. Uma resposta tardia é descartada: este
 * limite envolve só uma consulta ou tokenização, nunca o envio do pedido.
 */
async function boundedCardOperation<T>(operation: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new CardOperationTimeout()),
          CARD_OPERATION_TIMEOUT_MS,
        );
      }),
      operation(),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * ONDE OS IFRAMES DO PROVEDOR ENTRAM — por NOME, e não por referência.
 *
 * O SDK recebe o id do contêiner como string e procura o elemento sozinho. Um
 * id digitado duas vezes na página, ou escrito diferente aqui e no JSX, é um
 * campo que simplesmente não aparece — sem erro, sem aviso, com o resto do
 * formulário funcionando. Constante compartilhada é o que impede isso.
 */
export const SECURE_FIELD_IDS = Object.freeze({
  cardNumber: 'card-secure-number',
  expirationDate: 'card-secure-expiry',
  securityCode: 'card-secure-cvc',
});

export type SecureFieldKind = keyof typeof SECURE_FIELD_IDS;

/**
 * O QUE ESTA LOJA USA DO SDK — e nada além disso.
 *
 * O tipo é nosso e descreve a superfície mínima. Duas razões: o SDK não publica
 * tipos que possamos consumir sem empacotá-lo, e uma superfície estreita é o
 * que permite um teste injetar um dublê e provar o caminho todo sem rede —
 * inclusive as recusas, que são o caminho que mais quebra.
 *
 * Repare no que NÃO existe aqui: nenhum método que aceite número, validade ou
 * código de segurança. Não é omissão — é a forma do provedor, e é ela que
 * torna impossível esta loja enviar o PAN mesmo que alguém queira.
 */
export type CardSdkField = {
  /** Recebe o id do contêiner. O iframe nasce dentro dele. */
  mount(containerId: string): unknown;
  unmount?(): unknown;
  /**
   * `binChange` é o único evento que esta loja escuta, e ele carrega o BIN —
   * nunca o número. Ver o cabeçalho do arquivo.
   */
  on?(
    event: string,
    handler: (payload: { bin?: string | null; errorMessages?: readonly unknown[] } | null) => void,
  ): unknown;
};

export type CardSdkFields = {
  create(
    kind: SecureFieldKind,
    options?: Record<string, unknown>,
  ): CardSdkField;
  /**
   * O token nasce aqui, e repare no que entra: SÓ os dados do titular. O
   * número, a validade e o código são lidos pelo SDK de dentro dos iframes
   * dele, sem passar por nós.
   */
  createCardToken(
    input: Record<string, string>,
  ): Promise<{ id?: string | null } | null>;
};

export type CardSdk = {
  fields: CardSdkFields;
  /** Traduz o BIN em bandeira e emissor. Ver `resolvePaymentMethod`. */
  getPaymentMethods(input: { bin: string }): Promise<{
    results?:
      | readonly {
          id?: string | null;
          issuer?: { id?: string | number | null } | null;
        }[]
      | null;
  } | null>;
};

/**
 * O SDK do Mercado Pago é uma CLASSE, e não um objeto pronto.
 *
 * Diferença estrutural em relação ao PagBank, e ela governa o desenho deste
 * módulo: a chave pública entra no CONSTRUTOR, não em cada chamada. Como a
 * chave agora é a da conta da filial que recebe (e não mais um valor global do
 * MaWall), instanciar cedo demais — antes de a política chegar — produziria um
 * SDK amarrado à conta errada, cobrando na conta errada, sem nenhum sintoma no
 * caminho.
 */
export type CardSdkConstructor = new (
  publicKey: string,
  options?: {
    locale?: string;
    /** Ver `createCardSdk`: o perfil de dispositivo pede script inline. */
    advancedFraudPrevention?: boolean;
    /** Ver `createCardSdk`: a telemetria de comportamento sai da loja. */
    trackingDisabled?: boolean;
  },
) => CardSdk;

/**
 * O PEDACINHO DO NAVEGADOR QUE O CARREGADOR TOCA — e o motivo de ele ser
 * injetável.
 *
 * Exportado porque `apps/menu` não tem renderizador de DOM nos testes: sem um
 * host substituível, o caminho que MAIS quebra em produção (CDN fora do ar,
 * bloqueador de conteúdo, rede que trava sem falhar) seria o único sem nenhuma
 * cobertura — e ele é o caminho que decide se o cliente vê um erro explicado ou
 * um botão parado.
 */
export type CardSdkHost = {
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
 * Guardar a PROMESSA e não o SDK é o que torna a segunda chamada gratuita mesmo
 * antes de a primeira terminar — e a falha limpa o cache, porque uma rede que
 * caiu uma vez precisa poder ser tentada de novo.
 */
let pending: Promise<CardSdkConstructor> | null = null;

function hostOf(host?: CardSdkHost): CardSdkHost {
  if (host) return host;
  return {
    document: document as unknown as CardSdkHost['document'],
    global: window as unknown as Record<string, unknown>,
  };
}

function sdkFrom(global: Record<string, unknown>): CardSdkConstructor | null {
  const candidate = global.MercadoPago;
  return typeof candidate === 'function'
    ? (candidate as CardSdkConstructor)
    : null;
}

/**
 * Traz a biblioteca do provedor, uma vez.
 *
 * Rejeita — em vez de resolver com um objeto vazio — quando o script carrega
 * mas não expõe o construtor. Esse caso é real (CDN servindo uma página de erro
 * com 200, bloqueador de conteúdo devolvendo um stub) e resolver aqui levaria a
 * falha para dentro da tokenização, ou seja, depois de o cliente ter digitado
 * tudo.
 */
export function loadCardSdk(host?: CardSdkHost): Promise<CardSdkConstructor> {
  const scope = hostOf(host);
  const ready = sdkFrom(scope.global);
  if (ready) return Promise.resolve(ready);
  if (pending) return pending;

  pending = new Promise<CardSdkConstructor>((resolve, reject) => {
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
export function prefetchCardSdk(host?: CardSdkHost): void {
  void loadCardSdk(host).catch(() => {
    // Silêncio proposital, igual ao `prefetchCheckout`: o erro pertence ao
    // momento em que o cliente aperta "Pagar", não a uma busca que ele nem
    // pediu.
  });
}

/**
 * O SDK AMARRADO À CONTA QUE RECEBE.
 *
 * Existe como função própria — e não como um `new` solto no componente — porque
 * é o único ponto em que a chave pública da filial encontra a biblioteca. Um
 * `new` a mais em outro lugar seria uma segunda instância, possivelmente com
 * outra chave, e "de quem é o dinheiro?" voltaria a ser uma pergunta que o
 * código responde por acidente.
 *
 * `locale` não é enfeite: ele decide o idioma das mensagens que aparecem DENTRO
 * dos iframes do provedor — os únicos textos desta tela que não passam por
 * `card-strings.ts`. Sem ele o cliente brasileiro lê "Invalid card number" no
 * meio de um formulário em português.
 */
export function createCardSdk(
  Sdk: CardSdkConstructor,
  publicKey: string,
  locale = 'pt-BR',
): CardSdk {
  return new Sdk(publicKey, {
    locale,
    /*
     * AS DUAS OPÇÕES QUE O SDK LIGA SOZINHO — uma volta a ligada, a outra fica
     * desligada, e os motivos são diferentes.
     *
     * O `advancedFraudPrevention` ESTAVA DESLIGADO POR UM ARGUMENTO ERRADO, e o
     * erro merece ficar escrito porque custou dinheiro real.
     *
     * O argumento era: ligado, ele busca `POST /devices/widgets`, recebe HTML
     * com um script dentro, arranca as tags e pendura o corpo como `<script>`
     * INLINE nesta página — e permitir isso custaria `'unsafe-inline'` em
     * `script-src`, o que é péssimo negócio numa tela que recebe cartão. A
     * primeira metade é verdade. A CONCLUSÃO NÃO É. Lendo o bundle servido:
     *
     *   const d = async () => { ...
     *     const t = await (await y.fetch("/devices/widgets", ...)).json(),
     *           r = document.createElement("script");
     *     r.appendChild(document.createTextNode(t.widget...));
     *     document.head.appendChild(r);
     *     return Promise.resolve(t.session_id);   // <- DA RESPOSTA HTTP
     *   }
     *
     * O perfil que interessa é `t.session_id`, e ele vem do CORPO DA RESPOSTA —
     * não do script injetado. Pendurar um script que a CSP bloqueia não lança
     * exceção: o navegador dispara `securitypolicyviolation` e não executa. O
     * `catch` não roda, a promessa resolve, e o SDK guarda o perfil.
     *
     * E é esse perfil que vai para a TOKENIZAÇÃO:
     *
     *   const l = c.getDeviceProfile();
     *   return l && (d.device = { meli: { session_id: l } }), d
     *
     * Ou seja: desligado, o token do cartão saía SEM `device.meli.session_id`.
     * Nós desligamos exatamente o sinal antifraude que depois fomos buscar de
     * outro jeito, pelo `security.js`. Ligado, ele volta, e a CSP continua
     * inteira — `connect-src` para `api.mercadopago.com` já é permitido, e o
     * script inline permanece bloqueado.
     *
     * O QUE SE PAGA, dito sem maquiagem: uma violação de CSP no console a cada
     * carregamento, do script inline que não executa. É barulho, e é o preço de
     * não trocar a defesa contra XSS por um sinal. Os sinais extras que aquele
     * widget colheria continuam perdidos; o `session_id`, que é o que viaja no
     * token, não.
     *
     * OS DOIS CAMINHOS CONVIVEM DE PROPÓSITO. O SDK põe o perfil DENTRO do
     * token; o `security.js` publica `window.MP_DEVICE_SESSION_ID`, que é o
     * único valor que o NOSSO código consegue ler e mandar no cabeçalho
     * `X-meli-session-id` da cobrança. São dois lugares diferentes do mesmo
     * pedido, e o provedor documenta os dois.
     *
     * `trackingDisabled` CONTINUA DESLIGANDO O RASTREIO, e aqui o argumento se
     * sustentou: ligado, o SDK abre um cliente melidata para
     * `api.mercadolibre.com/tracks` e um de métricas para
     * `api.mercadopago.com/op-frontend-metrics`, e passa a reportar navegação
     * do comprador. Desligado, ele instala trackers no-op no lugar — não há
     * requisição para bloquear porque não há requisição. Lendo o bundle, essa
     * opção NÃO toca em `_deviceProfile` e não aparece em nenhum ponto do
     * caminho antifraude: desligar não custa aprovação.
     */
    advancedFraudPrevention: true,
    trackingDisabled: true,
  });
}

/** Only non-sensitive SDK status reaches the decorative projection. */
export type SecureFieldFeedback = { valid?: boolean; focused?: boolean; edited?: boolean };

export type SecureFieldsHandle = {
  /**
   * O BIN mais recente, ou `null` enquanto o cliente não digitou o suficiente.
   * Ver o cabeçalho: BIN não é PAN.
   */
  bin(): string | null;
  destroy(): void;
};

/**
 * MONTA OS TRÊS IFRAMES DO PROVEDOR nos retângulos que a tela emprestou.
 *
 * Devolve `null` quando qualquer um dos três não sobe. Falha fechada, e por um
 * motivo que só aparece em produção: um formulário com dois campos montados e o
 * terceiro faltando parece um formulário incompleto por CSS, não por erro — o
 * cliente preenche o que vê, aperta "Pagar" e leva uma recusa que ninguém sabe
 * explicar. Melhor não oferecer o cartão do que oferecer um campo a menos.
 *
 * O `destroy` existe porque o cliente pode trocar de forma de pagamento e
 * voltar: iframes órfãos empilhados no mesmo contêiner é como o campo passa a
 * mostrar o que foi digitado antes.
 */
export function mountSecureFields(
  sdk: CardSdk,
  placeholders?: Partial<Record<SecureFieldKind, string>>,
  /**
   * Avisa a TELA quando o BIN muda (ou some) — e a bandeira que acende junto
   * dos primeiros digitos. Recebe o MESMO valor ja validado que `bin()`
   * devolve: a tela nunca ve nada alem dos 6-8 digitos do prefixo publico.
   */
  onBin?: (bin: string | null) => void,
  onFeedback?: (kind: SecureFieldKind, state: SecureFieldFeedback) => void,
): SecureFieldsHandle | null {
  const created: CardSdkField[] = [];
  let bin: string | null = null;
  let active = true;
  const notify = (kind: SecureFieldKind, state: SecureFieldFeedback) => { if (active) { try { onFeedback?.(kind, state); } catch { /* Presentation cannot interrupt the provider. */ } } };
  try {
    for (const kind of ['cardNumber', 'expirationDate', 'securityCode'] as const) {
      const field = sdk.fields.create(kind, {
        placeholder: placeholders?.[kind] ?? '',
      });
      field.mount(SECURE_FIELD_IDS[kind]);
      created.push(field);
      // SDK documented events contain validation status, never field values.
      // https://github.com/mercadopago/sdk-js/blob/main/docs/fields.md
      if (onFeedback && typeof field.on === 'function') {
        field.on('validityChange', payload => notify(kind, { valid: Array.isArray(payload?.errorMessages) && payload.errorMessages.length === 0 }));
        field.on('change', () => notify(kind, { edited: true }));
        field.on('focus', () => notify(kind, { focused: true }));
        field.on('blur', () => notify(kind, { focused: false }));
      }
      if (kind === 'cardNumber' && typeof field.on === 'function') {
        field.on('binChange', (payload) => {
          const value = payload?.bin ?? null;
          // Só dígitos, e no máximo oito: é o que o provedor devolve e o que a
          // consulta de bandeira aceita. Repassar o que vier sem conferir
          // transformaria um evento inesperado numa consulta malformada.
          bin =
            typeof value === 'string' && /^\d{6,8}$/.test(value) ? value : null;
          try {
            onBin?.(bin);
          } catch {
            // A tela que falhar ao pintar a bandeira nao pode derrubar o
            // campo do provedor.
          }
        });
      }
    }
  } catch {
    active = false;
    for (const field of created) field.unmount?.();
    return null;
  }
  return {
    bin: () => bin,
    destroy: () => {
      active = false;
      for (const field of created) {
        try {
          field.unmount?.();
        } catch {
          // Desmontar já desmontado não é falha, e propagar aqui derrubaria a
          // limpeza do componente por causa de um iframe que já morreu.
        }
      }
    },
  };
}

export type SealFailureReason = 'sdk' | 'fields' | 'brand' | 'tokenize' | 'timeout';

export type SealResult =
  | { ok: true; sealed: SealedCard }
  | { ok: false; reason: SealFailureReason };

export type ResolvedPaymentMethod = {
  paymentMethodId: string;
  issuerId: string | null;
};

/**
 * A BANDEIRA, PERGUNTADA AO PROVEDOR — e não adivinhada por nós.
 *
 * O trilho antigo tinha uma tabela de prefixos nossa (`detectBrand`), porque o
 * que ela decidia era cosmético: quantos dígitos tem o CVV e onde pôr espaço. A
 * tabela podia envelhecer sem custo.
 *
 * Agora `paymentMethodId` é campo OBRIGATÓRIO da cobrança (ver
 * `CardOnlineChargeInput` na porta do servidor) e o vocabulário é o do provedor
 * — `master`, e não `mastercard`. Uma tabela nossa aqui erraria o nome de um
 * cartão perfeitamente bom, e o defeito apareceria como recusa no último toque.
 * Quem tem a lista atualizada é quem cobra.
 *
 * `issuerId` pode faltar e isso é legítimo: a porta do servidor declara a
 * ausência como aceitável. Inventar um número aqui seria afirmar um emissor que
 * ninguém resolveu.
 */
export async function resolvePaymentMethod(
  sdk: CardSdk,
  bin: string | null,
): Promise<ResolvedPaymentMethod | null> {
  try {
    return await queryPaymentMethod(sdk, bin);
  } catch {
    return null;
  }
}

async function queryPaymentMethod(
  sdk: CardSdk,
  bin: string | null,
): Promise<ResolvedPaymentMethod | null> {
  if (!bin) return null;
  const response = await boundedCardOperation(() =>
    sdk.getPaymentMethods({ bin }),
  );
  const first = response?.results?.[0];
  const paymentMethodId =
    typeof first?.id === 'string' && first.id.trim() !== ''
      ? first.id.trim()
      : null;
  if (!paymentMethodId) return null;
  const issuer = first?.issuer?.id;
  return {
    paymentMethodId,
    issuerId:
      typeof issuer === 'string' && issuer.trim() !== ''
        ? issuer.trim()
        : typeof issuer === 'number' && Number.isFinite(issuer)
          ? String(issuer)
          : null,
  };
}

/**
 * O ÚNICO LUGAR DA LOJA QUE PEDE UM TOKEN DE CARTÃO.
 *
 * Recebe os dados do TITULAR — nome impresso e CPF —, pede o token ao SDK e
 * devolve `SealedCard`. Nada aqui registra, mede, guarda ou repassa o que
 * entrou: não há registro, não há telemetria, não há retorno com os quatro
 * últimos dígitos. A fronteira do escopo PCI é a lista de campos de
 * `SealedCard`, e um campo a mais nele é um campo a mais atravessando o nosso
 * servidor.
 *
 * O CPF VIAJA PARA DENTRO DO TOKEN, e não numa chave ao lado. É a diferença
 * entre um dado do portador que o provedor guarda e um dado do portador em
 * claro no nosso corpo de requisição. `payerDocument` no `SealedCard` existe
 * porque a API de cobrança do provedor pede o documento do pagador junto do
 * token; ele sai daqui só porque a porta do servidor declara o campo, e não
 * porque alguma tela nossa precise dele.
 *
 * A ORDEM IMPORTA EM DINHEIRO: a bandeira é resolvida ANTES, o token DEPOIS. O
 * token é de uso único e expira; emiti-lo primeiro para descobrir em seguida
 * que a bandeira não veio produziria um token queimado a cada tentativa.
 */
export async function prepareCardPayment(input: {
  sdk: CardSdk;
  fields: CardHolderFields;
  installments: number;
  bin: string | null;
  /**
   * E-mail do pagador. HOJE É SEMPRE `null` nesta loja, e isso é decisão e não
   * esquecimento: o checkout público pede nome e telefone, e nada mais. Um
   * campo de e-mail que existisse só para satisfazer o provedor acrescentaria
   * uma linha ao formulário mais curto do produto — e quem decide o que mandar
   * quando o cliente não informou é o servidor, que é o único lado com uma
   * identidade de fallback legítima (ver `CardOnlineChargeInput.payerEmail`).
   */
  payerEmail?: string | null;
}): Promise<SealResult> {
  let method: ResolvedPaymentMethod | null;
  try {
    method = await queryPaymentMethod(input.sdk, input.bin);
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof CardOperationTimeout ? 'timeout' : 'brand',
    };
  }
  if (!method) return { ok: false, reason: 'brand' };

  const taxDigits = input.fields.taxId.replace(/\D+/g, '');
  let token: { id?: string | null } | null;
  try {
    token = await boundedCardOperation(() =>
      input.sdk.fields.createCardToken({
        cardholderName: input.fields.holder.trim().replace(/\s+/g, ' '),
        // `CPF` fixo porque este checkout só aceita CPF (`isValidTaxId`). Mandar
        // o tipo errado é uma recusa muda: o provedor valida documento contra
        // tipo, e "CNPJ" com onze dígitos não passa.
        identificationType: 'CPF',
        identificationNumber: taxDigits,
      }),
    );
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof CardOperationTimeout ? 'timeout' : 'tokenize',
    };
  }
  const id = typeof token?.id === 'string' ? token.id.trim() : '';
  // Um token vazio com promessa resolvida é o caso real de uma chave pública
  // que não pertence à conta cobrada. Seguir daqui mandaria uma cobrança sem
  // cartão.
  if (id === '') return { ok: false, reason: 'tokenize' };

  return {
    ok: true,
    sealed: {
      token: id,
      installments: input.installments,
      paymentMethodId: method.paymentMethodId,
      issuerId: method.issuerId,
      payerEmail: input.payerEmail ?? null,
      payerDocument: taxDigits === '' ? null : taxDigits,
      deviceId: await esperarPerfilDeDispositivo(),
    },
  };
}

/**
 * O PERFIL DE DISPOSITIVO, lido do global que o `security.js` publica.
 *
 * QUEM COLOCA O SCRIPT NA PAGINA e `apps/menu/serve.mjs`, com um `nonce` por
 * requisicao — nao este modulo, e nao o build. O motivo esta escrito la: o
 * script injeta um `<script>` inline e propaga o nonce da propria tag para ele,
 * e e isso que permite ter o dado antifraude sem `'unsafe-inline'` na tela que
 * recebe cartao.
 *
 * LIDO NO MOMENTO DE SELAR, e nao guardado quando a tela monta: a coleta e
 * assincrona e pode terminar depois do primeiro render. Perguntar aqui e
 * perguntar no ultimo instante em que a resposta ainda serve.
 *
 * TUDO QUE NAO FOR UMA STRING UTIL VIRA `null`. O campo e opcional no contrato,
 * e mandar `undefined` serializado ou um objeto inesperado seria trocar uma
 * cobranca boa por um 400 de validacao — o servidor restringe a forma dele
 * justamente porque a rota e anonima.
 *
 * A FORMA FOI MEDIDA, E A REGRA ANTERIOR RECUSAVA O QUE CHEGA AQUI. Ate pouco
 * tempo esta linha era `/^[A-Za-z0-9_-]{8,128}$/`, escrita a partir do formato
 * do `id` da primeira resposta (64 hexadecimais).
 *
 * O PROVEDOR SERVE DOIS BUNDLES PARA A MESMA URL, e quem escolhe e o `Referer`
 * — isto foi medido, requisicao por requisicao:
 *
 *   sem `Referer`, ou `Referer` de outro dominio  -> 4.940 bytes,
 *       `MP_DEVICE_SESSION_ID = id` (64 hexadecimais)
 *   `Referer` do NOSSO dominio                    -> 31.778 bytes,
 *       `MP_DEVICE_SESSION_ID = dps` (o `armor.`, 231 caracteres)
 *
 * Um navegador que carrega o script a partir da nossa pagina SEMPRE manda o
 * `Referer` da nossa origem. Ou seja: em producao chega o segundo. O bundle que
 * responde ao nosso dominio traz o perfil cravado no proprio arquivo e publica
 * ELE:
 *
 *   Z = "armor.<64 hex>...<32 hex>"        // 231 caracteres, DOIS pontos
 *   window.MP_DEVICE_SESSION_ID = dps      // = Z
 *
 * O ponto esta fora da classe e 231 estoura o teto de 128 — a regra falhava
 * pelos dois lados, em cem por cento das compras. E o pior tipo de defeito:
 * MUDO. `perfilDeDispositivo()` devolvia `null`, a cobranca saia sem o
 * cabecalho, e o resultado era identico ao de um cliente com bloqueador. Toda
 * a CSP, o nonce e o cabecalho existiam e nao carregavam nada.
 *
 * O PONTO ENTRA, O RESTO NAO MUDA. A classe continua sendo lista de permissao
 * porque este valor vira CABECALHO HTTP no servidor: aceitar CR, LF ou espaco
 * seria oferecer injecao de cabecalho a uma rota anonima. O teto de 512 da
 * folga sobre os 231 medidos sem deixar a rota anonima empurrar um cabecalho de
 * tamanho arbitrario. E a mesma classe que o proprio provedor usa para conferir
 * o valor no `localStorage` (`/^\d+-\d+-[a-zA-Z0-9._-]+$/`).
 */
/**
 * O PERFIL, ESPERANDO O QUE FOR PRECISO — ATE UM TETO.
 *
 * `perfilDeDispositivo()` le uma variavel global que o `security.js` publica
 * DEPOIS de coletar. A tag e injetada com `async`, entao existe uma janela real
 * entre a pagina abrir e o valor existir — e quem toca em "Pagar" rapido selava
 * o cartao com `null`, mandando a cobranca sem sinal antifraude nenhum.
 *
 * Isso era invisivel dos dois lados: para o cliente, nada; para nos, uma
 * cobranca identica a de quem usa bloqueador de conteudo. Toda a CSP, o nonce e
 * a regra de forma existiam para um valor que, na pressa, nao chegava.
 *
 * O TETO E CURTO DE PROPOSITO. Nao esperamos o perfil como se ele fosse
 * obrigatorio — ausencia continua sendo legitima e a compra sai sem ele. O que
 * este laco compra e o caso comum: o valor chega em algumas centenas de
 * milissegundos e a espera termina no primeiro giro. O teto existe para o caso
 * em que ele NUNCA vem, e ai um segundo e meio e o maximo que se pode tirar de
 * quem ja decidiu pagar.
 *
 * SEM `setInterval` E SEM ESTADO: um laco com `await` de 100ms termina sozinho
 * quando a promessa resolve, e nao deixa temporizador vivo para um componente
 * que pode ter sido desmontado no meio.
 */
export async function esperarPerfilDeDispositivo(
  tetoMs = 1_500,
  passoMs = 100,
  agora: () => number = () => Date.now(),
): Promise<string | null> {
  const limite = agora() + Math.max(0, tetoMs);
  for (;;) {
    const perfil = perfilDeDispositivo();
    if (perfil !== null) return perfil;
    if (agora() >= limite) return null;
    await new Promise((resolva) => setTimeout(resolva, passoMs));
  }
}

function perfilDeDispositivo(): string | null {
  if (typeof window === 'undefined') return null;
  const escopo = window as unknown as Record<string, unknown>;
  const bruto =
    escopo.MP_DEVICE_SESSION_ID ??
    /*
     * O SEGUNDO LUGAR ONDE O PERFIL PODE ESTAR.
     *
     * O provedor serve DOIS bundles diferentes de `security.js` para a mesma
     * URL, e quem escolhe e o `Referer`. O bundle que responde ao nosso dominio
     * publica so `MP_DEVICE_SESSION_ID`; o outro publica tambem
     * `MELI_SESSION_ID = { meli_session_id }` e, no fluxo anonimo, chega a
     * ZERAR `MP_DEVICE_SESSION_ID` por alguns segundos antes de repo-lo.
     *
     * Ler o segundo quando o primeiro falta custa uma linha e cobre tanto a
     * janela em que o global esta zerado quanto o dia em que o provedor decidir
     * servir o outro bundle para nos. Nao ha ambiguidade: os dois sao o mesmo
     * identificador de sessao desta compra.
     */
    (escopo.MELI_SESSION_ID as Record<string, unknown> | undefined)
      ?.meli_session_id;
  if (typeof bruto !== 'string') return null;
  const limpo = bruto.trim();
  return /^[A-Za-z0-9_.-]{8,512}$/.test(limpo) ? limpo : null;
}
