import { TERMINAL_ORDERS_SOFTWARE_READY } from '../payments/terminal-orders-software-readiness';

/**
 * Capacidades publicaveis do perfil de release.
 *
 * Este catalogo e deliberadamente menor que o conjunto inteiro de variaveis
 * da aplicacao: ele responde somente quais superficies de alto risco podem
 * existir num candidato. Disponibilidade de provider, permissao RBAC e
 * configuracao de filial continuam sendo dependencias adicionais; nunca
 * substituem este kill switch global.
 */
export const RELEASE_CAPABILITY_DEFINITIONS = {
  PUBLIC_STOREFRONT: { kind: 'boolean', scope: 'global', safeDefault: false },
  PUBLIC_PICKUP: { kind: 'boolean', scope: 'global', safeDefault: false },
  PUBLIC_DELIVERY: { kind: 'boolean', scope: 'global', safeDefault: false },
  PUBLIC_PIX_ONLINE: { kind: 'boolean', scope: 'global', safeDefault: false },
  PUBLIC_CARD_ONLINE: { kind: 'boolean', scope: 'global', safeDefault: false },
  /*
   * A MAQUININHA — e o nome NAO comeca com `PUBLIC_` de proposito.
   *
   * As duas de cima sao trilhos que um cliente anonimo alcanca. Esta e o
   * oposto: quem toca e um funcionario, ao lado da mesa, num aparelho que
   * pertence a casa. O prefixo errado convidaria a proxima pessoa a amarra-la
   * a vitrine — exatamente o acoplamento que acabou de sair daqui.
   */
  TERMINAL_PAYMENTS: { kind: 'boolean', scope: 'global', safeDefault: false },
  /*
   * A MAQUININHA PELA API DE ORDERS (15/10/2026, especificacao da maquininha
   * §6.13, saida B). Chave PROPRIA, e nao uma segunda leitura de
   * `TERMINAL_PAYMENTS`, de proposito.
   *
   * `TERMINAL_PAYMENTS` e o trilho LEGADO (Point Integration API, aparelho com
   * `apiVersion = 'LEGACY'`) e continua trancado em producao sob BLK-TEF-001.
   * Esta e a Point Smart pela API de Orders do Mercado Pago, o trilho que o
   * dono escolheu ("envio para a Smart agora") e o mesmo que o SmartApp vai
   * usar. Se as duas morassem numa chave so, liberar a Smart destrancaria o
   * legado junto — ou o legado trancado seguraria a Smart para sempre.
   *
   * Software manual e autorizacao por filial implementados em 21/10/2026.
   * Producao exige opt-in e certificacao, alem do grant vigente conferido
   * no despacho. O padrao continua desligado e sem certificacao; estas
   * alteracoes nao substituem a prova fisica nem ativam uma filial.
   * Consulta, cancelamento e liquidacao de cobrancas existentes continuam.
   */
  TERMINAL_ORDERS: { kind: 'boolean', scope: 'global', safeDefault: false },
  PUBLIC_VOUCHER_ON_DELIVERY: {
    kind: 'boolean',
    scope: 'global',
    safeDefault: false,
  },
  AI_MODE: { kind: 'ai-mode', scope: 'global', safeDefault: 'off' },
  IFOOD_ENABLED: { kind: 'boolean', scope: 'global', safeDefault: false },
  IFOOD_MANAGEMENT_ENABLED: {
    kind: 'boolean',
    scope: 'global',
    safeDefault: false,
  },
  IFOOD_ORDERS_ENABLED: {
    kind: 'boolean',
    scope: 'global',
    safeDefault: false,
  },
  INTEGRATION_WRITES_ENABLED: {
    kind: 'boolean',
    scope: 'global',
    safeDefault: false,
  },
  IMPERSONATION_ENABLED: {
    kind: 'boolean',
    scope: 'global',
    safeDefault: false,
  },
  SELF_SERVICE_ONBOARDING: {
    kind: 'boolean',
    scope: 'global',
    safeDefault: false,
  },
  DELIVERY_ENABLED: { kind: 'boolean', scope: 'global', safeDefault: false },
  PUBLIC_COUPON: { kind: 'boolean', scope: 'global', safeDefault: false },
  PUBLIC_ADDRESS_MAP: {
    kind: 'boolean',
    scope: 'global',
    safeDefault: false,
  },
  /*
   * O PORTAL DO ENTREGADOR POR LINK (18/09/2026).
   *
   * A segunda superficie ANONIMA que muda entrega de verdade, depois do
   * cancelamento pelo cliente: o motoboy abre `/pedir/e/<token>` no celular
   * e relata "cheguei", "entreguei" e "voltei". Nasce desligada e resolve
   * `false` sem `DELIVERY_ENABLED` — sem o modulo de entregas nao ha corrida
   * para relatar. NAO entra na lista de paredes condicionais: nao e parede
   * de certificacao, e decisao do dono ligar com `COURIER_LINK=true`.
   */
  COURIER_LINK: { kind: 'boolean', scope: 'global', safeDefault: false },
  /*
   * LOJA APP V5 (29/09/2026, D29): SO DUAS chaves novas, de proposito. Cada
   * chave do catalogo quebra o proximo deploy dos CINCO servicos da Railway
   * ate o dono criar a variavel em cada um (o incidente de 18/09 esta em
   * deploy/railway/capability-inventory.json). Avaliacao, clube e seletor de
   * filiais sao politica por tenant/filial mais `capabilities.*` no payload da
   * loja — nao entram aqui.
   *
   * PUBLIC_CUSTOMER_LOGIN — a conta do cliente por codigo no celular (D8). A
   * env e a INTENCAO do dono; a capacidade so resolve `true` quando o captcha
   * do checkout esta ATIVO (as tres envs, provedor valido) E o canal de
   * mensagem e real (`CUSTOMER_OTP_CHANNEL=whatsapp|sms`) E a credencial dele
   * e uma referencia do cofre (`MESSAGING_PROVIDER_SECRET_REF`). Sem captcha,
   * a rota de pedir codigo e uma maquina de SMS pumping e de assedio (S-02);
   * sem canal real, "receber codigo no WhatsApp" seria mentira na tela. O
   * canal `fake` NUNCA liga a capacidade, nem fora de producao: quem testa o
   * login injeta a capacidade resolvida, e o ambiente nao ganha uma vitrine
   * de login que manda codigo para lugar nenhum.
   *
   * PUBLIC_TABLE — pedido na mesa pelo QR (D5). Segunda chave por filial
   * (`publicOrderAcceptsTable`) e, no pedido, uma TableSession ABERTA.
   *
   * As duas cascateiam de PUBLIC_STOREFRONT e NAO entram na parede beta: sao
   * decisao do dono, nao parede de certificacao.
   */
  PUBLIC_CUSTOMER_LOGIN: {
    kind: 'boolean',
    scope: 'global',
    safeDefault: false,
  },
  PUBLIC_CUSTOMER_PASSWORD_LOGIN: {
    kind: 'boolean',
    scope: 'global',
    safeDefault: false,
  },
  PUBLIC_TABLE: { kind: 'boolean', scope: 'global', safeDefault: false },
} as const;

export const RELEASE_CAPABILITY_KEYS = Object.freeze(
  Object.keys(RELEASE_CAPABILITY_DEFINITIONS) as ReleaseCapabilityKey[],
);

export type ReleaseCapabilityKey = keyof typeof RELEASE_CAPABILITY_DEFINITIONS;
/**
 * `confirm`: tudo do `read-only` e, alem disso, a Sinapse PREPARA acoes
 * (prato novo com ficha tecnica, preco, configuracao) que so acontecem quando
 * uma pessoa com a permissao da acao clica em confirmar. Nada roda sozinho:
 * o piloto automatico continua exclusivo de `autonomous`.
 */
export type AiMode = 'off' | 'shadow' | 'read-only' | 'confirm' | 'autonomous';

export type ReleaseCapabilities = {
  PUBLIC_STOREFRONT: boolean;
  PUBLIC_PICKUP: boolean;
  PUBLIC_DELIVERY: boolean;
  PUBLIC_PIX_ONLINE: boolean;
  PUBLIC_CARD_ONLINE: boolean;
  TERMINAL_PAYMENTS: boolean;
  TERMINAL_ORDERS: boolean;
  PUBLIC_VOUCHER_ON_DELIVERY: boolean;
  AI_MODE: AiMode;
  IFOOD_ENABLED: boolean;
  IFOOD_MANAGEMENT_ENABLED: boolean;
  IFOOD_ORDERS_ENABLED: boolean;
  INTEGRATION_WRITES_ENABLED: boolean;
  IMPERSONATION_ENABLED: boolean;
  SELF_SERVICE_ONBOARDING: boolean;
  DELIVERY_ENABLED: boolean;
  PUBLIC_COUPON: boolean;
  PUBLIC_ADDRESS_MAP: boolean;
  COURIER_LINK: boolean;
  PUBLIC_CUSTOMER_LOGIN: boolean;
  PUBLIC_CUSTOMER_PASSWORD_LOGIN?: boolean;
  PUBLIC_TABLE: boolean;
};

export type ReleaseCapabilityIssue = {
  code: string;
  name: ReleaseCapabilityKey;
};

/**
 * Pacotes condicionais que NAO pertencem ao primeiro beta.
 *
 * Esta lista e uma trava de compilacao deliberada, nao mais uma env capaz de
 * ser ligada por engano. Enquanto o pacote indicado nao for certificado, um
 * processo de producao resolve a capacidade como desligada mesmo que alguem
 * tenha configurado `true`; o preflight tambem nomeia a contradicao e recusa o
 * boot. Remover uma entrada exige, portanto, uma mudanca de codigo revisavel.
 *
 * Uma decisao de risco nao substitui certificacao. A auditoria definitiva de
 * 20/08/2026 reclassificou Pix online e escritas de integracao como stop-ship:
 * nao ha waiver silencioso para dinheiro nem para efeito externo obrigatorio.
 * DELIVERY_ENABLED e AI read-only deterministico continuam fora desta lista
 * porque possuem certificacao restrita; isso nao promove delivery publico,
 * provider de IA, iFood ou escrita generica de integracao.
 */
export const BETA_BLOCKED_CONDITIONAL_CAPABILITIES = {
  /*
   * O QUE EXISTIA AQUI, E POR QUE SAIU EM 27/08/2026.
   *
   * A entrada era `PUBLIC_DELIVERY: 'DL_01_NOT_CERTIFIED'`, cobrando quatro
   * aceites do storefront: 422 na cotacao sem origem/zona, paymentMethods por
   * modalidade, geocoding, e um PILOTO dedicado de delivery publico.
   *
   * TRES DOS QUATRO JA EXISTEM NO CODIGO: a cotacao recusa filial sem
   * origem/zona (fail-closed em delivery-quote.service), os metodos por
   * modalidade sao o proprio payload (`onDeliveryPayment` e por modalidade
   * desde que nasceu), e o geocoding roda com token em producao (Mapbox +
   * ViaCEP, public-geocoding.service). O QUARTO ERA IMPOSSIVEL COM A PAREDE
   * DE PE — o mesmo ciclo do Pix: o piloto exige um pedido de entrega real
   * pelo link, e o link so oferece entrega com esta capacidade ligada.
   *
   * A saida NAO e waiver. E canario autorizado pelo dono em 27/08/2026
   * (docs/releases/delivery-publico-decisao-do-dono-2026-08-27.md), com o
   * criterio de reversao escrito ANTES:
   *   1. o primeiro pedido de entrega e o PILOTO do dono — endereco proprio,
   *      valor minimo, acompanhado ate a baixa;
   *   2. cotacao que aceite filial sem origem/zona configurada, ou taxa/zona
   *      divergente do configurado, faz esta entrada VOLTAR;
   *   3. qualquer pedido de entrega perdido ou dinheiro divergente no trilho
   *      faz esta entrada VOLTAR.
   *
   * O QUE NAO AFROUXOU JUNTO: a capacidade continua opt-in por env
   * (safeDefault false), continua atras da cascata PUBLIC_STOREFRONT &&
   * DELIVERY_ENABLED, cada FILIAL continua com acceptsDelivery desligado por
   * default, e PUBLIC_ADDRESS_MAP continua dependente desta. Derrubar a
   * parede de catalogo nao liga entrega em lugar nenhum — abre a fechadura
   * para quem configurar origem, zonas e o aceite por filial.
   */
  /*
   * O QUE EXISTIA AQUI, E POR QUE SAIU EM 25/08/2026.
   *
   * A entrada era `PUBLIC_PIX_ONLINE: 'PX_01_PX_02_NOT_CERTIFIED'`, e cobrava
   * DUAS evidencias: prova same-SHA do pipeline completo (emissao, settle,
   * refund, reconcile) E conciliacao D+1 contra fonte externa.
   *
   * A PRIMEIRA FOI ENTREGUE, e esta versionada. O caso
   * "LIVE: pipeline completo contra o sandbox REAL do PagBank" em
   * pix-online-webhook.integration.spec.ts fala com o provedor de verdade:
   * emite o QR, paga, deixa a varredura liquidar, e exige UM unico lancamento
   * no razao pelo valor certo, conta em PAID e estorno aceito. Nao ha
   * transporte injetado nesse caso — o cliente e o mesmo que roda em producao.
   *
   * A SEGUNDA ERA IMPOSSIVEL DE PRODUZIR COM A PAREDE DE PE — e este e o ponto.
   * A conciliacao D+1 le a API de extrato do PagBank, que a documentacao deles
   * descreve como nao tendo ambiente de teste: as chamadas retornam operacoes
   * reais. Logo so existe extrato depois de uma cobranca real; e cobranca real
   * exige PUBLIC_PIX_ONLINE ligado, que era exatamente o que esta linha
   * impedia. Ciclo fechado: a parede exigia a prova que ela propria proibia.
   *
   * A saida NAO e waiver. E canario com criterio de reversao escrito ANTES de
   * comecar, autorizado pelo dono em 25/08/2026 depois de informado do ciclo:
   *   1. o primeiro pagamento e de R$ 0,01, do dono para a propria conta,
   *      pelo PDV, sem cliente exposto;
   *   2. a conciliacao D+1 e devida em ate 24h desse pagamento;
   *   3. se ela nao vier, ou nao bater centavo a centavo, esta entrada VOLTA.
   *      Ate ela existir o cartorio mantem a capacidade como PARCIAL — o
   *      canario nao promove nada sozinho.
   *
   * O QUE NAO AFROUXOU JUNTO, e precisa continuar assim:
   *   - autenticidade do callback e sempre obrigatoria em producao
   *     (PagSeguroWebhookAuthenticityPolicy ignora `off` fora do sandbox, e o
   *     env schema reprova o boot na contradicao);
   *   - o reconciliador continua sendo quem decide "pago", por re-consulta
   *     autenticada — o corpo do callback nunca move dinheiro;
   *   - o veredito de cada callback agora sai em metrica
   *     (restaurant_os_pagseguro_webhook_verdicts_total), entao "producao
   *     tambem nao assina" deixa de ser uma descoberta de madrugada.
   */
  // INT-01 segue sem homologacao real de provider. Credencial ausente e uma
  // dependencia adicional, nao a parede principal: mesmo com credencial e sync
  // configurados, producao deve continuar sem efeito externo.
  IFOOD_ENABLED: 'INT_01_NOT_CERTIFIED',
  INTEGRATION_WRITES_ENABLED: 'INT_01_NOT_CERTIFIED',
  /*
   * O QUE EXISTIA AQUI, E POR QUE SAIU EM 26/08/2026.
   *
   * A entrada era `PUBLIC_CARD_ONLINE: 'BLK_CARD_001_NOT_APPROVED'`, e o
   * proprio comentario dela dizia a coisa mais importante: NAO era falta de
   * certificacao, era falta de CONTRATO. `BLK-CARD-001` e
   * `BLOCKED_EXTERNAL_CONTRACT` com dono Owner/Payments/Legal, e a acao humana
   * registrada e "aprovar provider/modelo, KYC, 3DS, antifraude e escopo PCI".
   *
   * NENHUM teste fecha um bloqueio desses — e o comentario antigo dizia isso
   * com todas as letras. O que fecha e a decisao do dono, e ela foi tomada em
   * 26/08/2026. Ver docs/releases/cartao-online-decisao-do-dono-2026-08-26.md,
   * que registra o que foi aceito e o criterio de reversao.
   *
   * DUAS COISAS MUDARAM ENTRE A ESCRITA DA PAREDE E A DECISAO, e as duas
   * baratearam o que estava sendo decidido:
   *
   *   1. O PROVEDOR. A parede foi escrita quando o trilho era PagBank, cuja
   *      homologacao de cartao era uma fila externa. O trilho hoje e Mercado
   *      Pago por OAuth de filial, e o Checkout API nao tem esse portao: a
   *      credencial de producao transaciona. O que sobrava do bloqueio era
   *      mesmo so a decisao.
   *
   *   2. O ESCOPO PCI. Com Secure Fields o numero, a validade e o CVV moram em
   *      iframes do provedor: nao ha `value` para ler, nao ha evento que
   *      carregue o valor, nao ha `ref` que aponte para dentro. O PAN nao passa
   *      pelo servidor NEM pelo nosso JavaScript. Isso e o regime PCI mais leve
   *      que existe, e era justamente "escopo PCI" que o bloqueio mandava
   *      aprovar.
   *
   * UMA LINHA DESTE BLOCO FICOU FALSA, e o registro fica aqui porque o bloco
   * justifica uma decisao de release do cartao. Ate 03/09/2026 estava escrito
   * que "o POST do desafio 3DS continua NAO implementado" e que, quando o
   * emissor pede confirmacao, "a loja diz isso e manda usar outra forma". Era
   * verdade quando foi escrito (26/08). Deixou de ser no dia SEGUINTE, com
   * `dba19bb9` — "o desafio 3DS chega ao navegador" — e o comentario nao
   * acompanhou. Quem lesse concluiria que a loja perde a venda quando o banco
   * pede confirmacao; ela nao perde, abre a tela do banco. O caminho inteiro:
   *
   *   mercadopago-card.client.ts:567   PEDE o desafio
   *                                    (`three_d_secure_mode: 'optional'`,
   *                                    literal e nao configuravel, pelo motivo
   *                                    escrito ali).
   *   :886-891                         `desafioDe()` monta o bloco com
   *                                    `external_resource_url` e `creq`.
   *   apps/menu/public/3ds.js:178-196  monta `<form method="POST"
   *                                    action="<url do emissor>"
   *                                    target="desafio">` com o campo `creq` e
   *                                    submete.
   *   apps/menu/public/3ds.html        CSP propria para isso
   *                                    (`form-action https:`) e o iframe alvo.
   *   3ds-challenge-origin.test.mjs    cobre o registro de origem.
   *
   * O QUE NAO ANDOU JUNTO, e precisa continuar visivel:
   *   - nada foi medido contra conta real com cartao habilitado. Os cabecalhos
   *     dos adapters distinguem, com todas as letras, o que foi medido do que
   *     veio do contrato publicado;
   *   - `PUBLIC_CARD_ONLINE` continua nascendo `false`. Sair daqui torna
   *     POSSIVEL ligar, e nao liga nada sozinho: a filial ainda precisa de
   *     vinculo OAuth com chave publica, e a politica local dela e a segunda
   *     chave.
   */
  /*
   * BLK-TEF-001 e BLOCKED_HARDWARE, dono Owner/Payments/Hardware Partner. A
   * evidencia que o fecha nao e um teste: e venda, cancelamento, QUEDA,
   * retomada e settlement em aparelho real. Nada escrito aqui dentro produz
   * isso — e a queda no meio de uma cobranca, com o cliente segurando o cartao,
   * e justamente o caso que so o hardware conta.
   *
   * O que o proprio registro do bloqueio autoriza — "protocolo tipado e
   * terminal fake" — cabe inteiro atras desta parede, e e o que existe hoje.
   *
   * Orders usa sua propria certificacao configurada + grant vivo por filial,
   * conta e ambiente (terminal-orders-authorization). A ausencia de ambos
   * continua recusando qualquer cobranca de producao.
   */
  TERMINAL_PAYMENTS: 'BLK_TEF_001_NOT_CERTIFIED',
  /*
   * O QUE EXISTIA AQUI, E POR QUE SAIU EM 14/09/2026.
   *
   * Duas entradas, `PUBLIC_VOUCHER_ON_DELIVERY` e `PUBLIC_COUPON`, ambas com o
   * codigo `PUBLIC_LINK_NOT_REVALIDATED`, instaladas em `a4867302`
   * (20/08/2026) e retiradas em `2996baed` (14/09/2026), que entrou no main
   * pelo PR 250. Desde entao as duas admitem opt-in por env em producao.
   *
   * O QUE NAO AFROUXOU JUNTO: safeDefault false (ausencia de env nunca liga);
   * a cascata `&& PUBLIC_STOREFRONT` no resolver e o
   * `PUBLIC_STOREFRONT_REQUIRED` no preflight; e, para o vale, a politica da
   * filial (`publicOrderAcceptsVoucher`) como segunda chave.
   *
   * EM 24/09/2026 (tarefa 22) o dono decidiu "preparar tudo; eu ligo depois":
   * o perfil beta passou a declarar "true" para as duas, com o freio em
   * `BETA_PROFILE_CANARY_REVERSIBLE` (scripts/lib/release-candidate.mjs), e
   * nenhuma env foi ligada. ISTO NAO E CERTIFICADO: BLK-PUBLIC-LINK-001 segue
   * aguardando a prova de navegador no SHA final e a publicacao, e vale na
   * porta nunca prova liquidacao externa. Decisao, pendencias e criterio de
   * reversao: docs/releases/cupom-vale-decisao-do-dono-PENDENTE-2026-09-24.md.
   */
  IMPERSONATION_ENABLED: 'SUP_01_NOT_CERTIFIED',
  SELF_SERVICE_ONBOARDING: 'SELF_SERVICE_ONBOARDING_NOT_CERTIFIED',
} as const satisfies Partial<Record<ReleaseCapabilityKey, string>>;

/**
 * Teto de AI_MODE no beta de producao.
 *
 * `read-only` foi certificado em 14/08/2026 sobre o adapter deterministico
 * (docs/releases/ai01-readonly-certification-2026-08-14.md). `shadow` e
 * `autonomous` continuam bloqueados ate AI-01 completo com provider real e
 * AI-02.
 *
 * `confirm` (10/10/2026) nao esta na parede: e decisao do dono, tomada ao
 * trocar `AI_MODE` para `confirm`. A IA so prepara; cada efeito exige o
 * clique de quem tem a permissao da acao, executa pelo mesmo servico da tela,
 * na mesma transacao idempotente, e fica na auditoria como confirmado via
 * Sinapse. Sem provider de rede o modo cai para `read-only` (o adapter
 * deterministico nao prepara acao).
 *
 * Provider de rede em producao: so o Claude, e so com o aceite explicito do
 * dono em `AI_PRODUCTION_APPROVED_PROVIDER=anthropic` (liberado em 09/10/2026
 * depois do teste ao vivo e do eval verdes — BLK-AI-CLAUDE-001). Sem o
 * aceite, ou com a OpenAI (em retirada, BLK-AI-RETIRE-001), o modo resolve
 * `off` e o preflight recusa o deploy.
 */
export const BETA_BLOCKED_AI_MODES: ReadonlySet<AiMode> = new Set<AiMode>([
  'shadow',
  'autonomous',
]);
export const BETA_BLOCKED_AI_MODE_CODE = 'AI_01_AI_02_NOT_CERTIFIED';

const AI_MODES = new Set<AiMode>([
  'off',
  'shadow',
  'read-only',
  'confirm',
  'autonomous',
]);

/** Os modos em que uma pessoa pode confirmar uma acao preparada pela IA. */
export const AI_MODES_WITH_CONFIRMED_ACTIONS: readonly AiMode[] = [
  'confirm',
  'autonomous',
];

/**
 * O unico provedor de rede que producao aceita: o Claude, com o aceite
 * explicito no ambiente. A OpenAI nao tem aceite possivel — esta em retirada.
 */
export function productionApprovedAiProvider(
  values: Readonly<Record<string, unknown>>,
): boolean {
  return (
    values.AI_PROVIDER === 'anthropic' &&
    values.AI_PRODUCTION_APPROVED_PROVIDER === 'anthropic'
  );
}

/** Os canais que mandam codigo para um telefone DE VERDADE. */
const REAL_OTP_CHANNELS = new Set(['whatsapp', 'sms']);
/** A mesma forma exigida de MAIL_PROVIDER_SECRET_REF: referencia do cofre. */
const VAULT_SECRET_REF = /^(sealed|scoped):v\d+:/;

/**
 * Codigo da contradicao do login do cliente no preflight: a env pede `true` e
 * falta captcha ativo, canal real ou credencial do cofre. Exportado para o
 * teste nomear o mesmo codigo sem copiar a string.
 */
export const PUBLIC_CUSTOMER_LOGIN_PREREQUISITES_CODE =
  'PUBLIC_CUSTOMER_LOGIN_PREREQUISITES_REQUIRED';

/**
 * "CAPTCHA ATIVO" com as MESMAS regras de `antifraud/captcha.config.ts`
 * (`resolveCaptchaSetup`): as tres envs presentes e nao vazias, o provedor
 * conhecido e os hosts exatos obrigatorios no Turnstile. Meio configurado NAO e
 * "ativo" — la sao `misconfigured` e recusam o boot; aqui sao `false`.
 *
 * ESTE ARQUIVO NAO IMPORTA NADA, DE PROPOSITO: o ensaio de release
 * (scripts/tests/migration-review-local.test.mjs) transpila este fonte
 * sozinho e o roda numa sandbox sem `require`, para provar a parede beta sem
 * subir nada. Um `import` aqui vira `require` na sandbox e derruba o ensaio.
 * A paridade com `resolveCaptchaSetup` e PROVADA no spec deste modulo, que
 * importa os dois e os compara numa matriz — a regra nao pode divergir em
 * silencio.
 */
const CAPTCHA_ENV_KEYS = {
  provider: 'PUBLIC_CHECKOUT_CAPTCHA_PROVIDER',
  secret: 'PUBLIC_CHECKOUT_CAPTCHA_SECRET',
  siteKey: 'PUBLIC_CHECKOUT_CAPTCHA_SITE_KEY',
  hostnames: 'PUBLIC_CHECKOUT_CAPTCHA_HOSTNAMES',
} as const;
const CAPTCHA_PROVIDERS = new Set(['turnstile', 'recaptcha']);

export function captchaActiveFor(values: Record<string, unknown>): boolean {
  const read = (key: string) => {
    const value = values[key];
    return typeof value === 'string' ? value.trim() : '';
  };
  const provider = read(CAPTCHA_ENV_KEYS.provider);
  const hosts = read(CAPTCHA_ENV_KEYS.hostnames)
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  const validHosts =
    (provider !== 'turnstile' || hosts.length > 0) &&
    hosts.length <= 100 &&
    hosts.every(
      (host) =>
        host.length <= 253 &&
        /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/.test(
          host,
        ),
    );
  return (
    CAPTCHA_PROVIDERS.has(provider) &&
    validHosts &&
    read(CAPTCHA_ENV_KEYS.secret) !== '' &&
    /^[A-Za-z0-9_-]{1,200}$/.test(read(CAPTCHA_ENV_KEYS.siteKey))
  );
}

/**
 * As tres pre-condicoes do login do cliente (D8, S-02), lidas do ambiente:
 *
 *   1. captcha do checkout ATIVO (`captchaActiveFor`, acima) — sem ele a rota
 *      anonima de pedir codigo e uma maquina de SMS pumping;
 *   2. canal de mensagem REAL — `whatsapp` ou `sms`. `fake` e `noop` nunca
 *      satisfazem, nem fora de producao;
 *   3. credencial do canal como referencia do cofre (`sealed:`/`scoped:`),
 *      nunca segredo cru em env.
 *
 * Funcao pura e exportada pelo mesmo motivo de `resolveCaptchaSetup`: a regra
 * que decide se uma rota anonima de envio de codigo existe precisa ser
 * provavel sem subir o Nest.
 */
export function customerLoginPrerequisitesMet(
  values: Record<string, unknown>,
): boolean {
  if (!captchaActiveFor(values)) return false;
  const channel = values.CUSTOMER_OTP_CHANNEL;
  if (typeof channel !== 'string' || !REAL_OTP_CHANNELS.has(channel)) {
    return false;
  }
  const secretRef = values.MESSAGING_PROVIDER_SECRET_REF;
  if (typeof secretRef !== 'string' || !VAULT_SECRET_REF.test(secretRef))
    return false;
  if (!customerOtpTrialConfigured(values)) return false;
  return channel !== 'sms' || smsTransportConfigured(values);
}

/** Trial recipients stay server-side and never enter a public capability payload. */
export function customerOtpTrialConfigured(
  values: Record<string, unknown>,
): boolean {
  const mode = values.CUSTOMER_OTP_TRIAL_MODE;
  if (mode === undefined || mode === 'false') return true;
  if (
    mode !== 'true' ||
    typeof values.CUSTOMER_OTP_TRIAL_ALLOWED_PHONES !== 'string'
  )
    return false;
  const phones = values.CUSTOMER_OTP_TRIAL_ALLOWED_PHONES.split(',').map(
    (phone) => phone.trim(),
  );
  return (
    phones.length >= 1 &&
    phones.length <= 5 &&
    new Set(phones).size === phones.length &&
    phones.every((phone) => /^\+55[1-9]\d9\d{8}$/.test(phone))
  );
}

export function customerOtpTrialAllowsPhone(
  values: Record<string, unknown>,
  phone: string,
): boolean {
  if (!customerOtpTrialConfigured(values)) return false;
  if (values.CUSTOMER_OTP_TRIAL_MODE !== 'true') return true;
  return (values.CUSTOMER_OTP_TRIAL_ALLOWED_PHONES as string)
    .split(',')
    .map((value) => value.trim())
    .includes(phone);
}

/** Metadados do adapter Twilio. Não lê, resolve ou publica a credencial. */
export function smsTransportConfigured(
  values: Record<string, unknown>,
): boolean {
  const read = (key: string) => {
    const value = values[key];
    return typeof value === 'string' ? value.trim() : '';
  };
  const from = read('MESSAGING_TWILIO_FROM');
  const service = read('MESSAGING_TWILIO_MESSAGING_SERVICE_SID');
  const provider = read('CUSTOMER_OTP_SMS_PROVIDER') || 'twilio-messaging';
  if (provider === 'twilio-verify') {
    return (
      /^AC[0-9a-fA-F]{32}$/.test(read('MESSAGING_TWILIO_ACCOUNT_SID')) &&
      /^SK[0-9a-fA-F]{32}$/.test(read('MESSAGING_TWILIO_API_KEY_SID')) &&
      /^VA[0-9a-fA-F]{32}$/.test(read('MESSAGING_TWILIO_VERIFY_SERVICE_SID'))
    );
  }
  if (provider !== 'twilio-messaging') return false;
  return (
    /^AC[0-9a-fA-F]{32}$/.test(read('MESSAGING_TWILIO_ACCOUNT_SID')) &&
    /^SK[0-9a-fA-F]{32}$/.test(read('MESSAGING_TWILIO_API_KEY_SID')) &&
    Boolean(from) !== Boolean(service) &&
    (from === '' || /^\+[1-9]\d{7,14}$/.test(from)) &&
    (service === '' || /^MG[0-9a-fA-F]{32}$/.test(service))
  );
}

/**
 * OS PAPEIS DE PROCESSO QUE NAO SERVEM ROTA ANONIMA (`FLEET_PROCESS_ROLE`,
 * mesma lista de `env.schema.ts`): os tres workers de fila e o consumidor
 * Kafka. So a API (`api`) expõe `/public/v1`.
 */
const ROLES_WITHOUT_ANONYMOUS_ROUTES = new Set([
  'critical',
  'outbound',
  'analytics',
  'kafka',
]);

/**
 * ONDE A CONTRADICAO DO LOGIN E COBRADA (revisao adversarial da onda 0 da
 * Loja App v5, 29/09/2026 — achado M3, decisao (a)).
 *
 * `PUBLIC_CUSTOMER_LOGIN` e a primeira capacidade do catalogo cuja RESOLUCAO
 * le envs que nao sao capacidade — o captcha triplo do checkout, o canal de
 * OTP e a referencia do cofre. Essas envs sao da API: e ela quem serve a rota
 * anonima de pedir codigo. Os quatro workers nunca as tiveram e nao tem por
 * que te-las — mas o inventario (`deploy/railway/capability-inventory.json`)
 * obriga a CHAVE da capacidade nos cinco servicos, entao no dia em que o dono
 * ligar `PUBLIC_CUSTOMER_LOGIN=true` os quatro workers avaliariam `true` sem
 * captcha, emitiriam PUBLIC_CUSTOMER_LOGIN_PREREQUISITES_REQUIRED e FALHARIAM
 * o deploy — o vermelho de 18/09 outra vez, com outro nome.
 *
 * A saida escolhida e cobrar a contradicao SO no processo que serve a rota,
 * mantendo a RESOLUCAO fail-closed em todos: um worker sem captcha resolve
 * `PUBLIC_CUSTOMER_LOGIN=false` e segue, porque nele a capacidade nao abre
 * porta nenhuma. A alternativa (replicar o segredo do captcha e do canal em
 * quatro servicos que nao os usam) foi rejeitada: e mais segredo em mais
 * lugar para proteger nada.
 *
 * FAIL-CLOSED NO PAPEL: ausente, vazio ou desconhecido cobra como se fosse a
 * API. So os quatro papeis que comprovadamente nao servem HTTP anonimo ficam
 * de fora. Se um dia um worker passar a expor rota publica, ele sai desta
 * lista — e o spec que a espelha reprova ate isso acontecer.
 */
export function servesAnonymousRoutes(
  values: Record<string, unknown>,
): boolean {
  const role = values.FLEET_PROCESS_ROLE;
  return !(
    typeof role === 'string' && ROLES_WITHOUT_ANONYMOUS_ROUTES.has(role.trim())
  );
}

/** Integracao de maquininha adiada: nenhum opt-in libera producao ou ambiente ausente. */
export function allowsDeferredCardMachineIntegration(
  nodeEnv: unknown,
): boolean {
  return nodeEnv === 'development' || nodeEnv === 'test';
}

/**
 * Resolve a configuracao efetiva sem nunca habilitar uma capacidade arriscada
 * por ausencia ou valor desconhecido.
 *
 * `PUBLIC_STORE_ENABLED` e mantido como fallback TEMPORARIO para N-1: o
 * ambiente publicado antes de REL-00 ainda usa esse nome. O preflight de um
 * novo candidato exige todas as chaves canonicas explicitamente, portanto o
 * fallback preserva rollback sem permitir uma promocao ambigua.
 */
export function resolveReleaseCapabilities(
  values: Record<string, unknown>,
): ReleaseCapabilities {
  const legacyStorefront = configuredBoolean(
    values.PUBLIC_STORE_ENABLED,
    false,
  );
  const storefrontRequested = configuredBoolean(
    values.PUBLIC_STOREFRONT,
    legacyStorefront,
  );
  // O preflight nomeia contradicoes para o operador, mas o estado efetivo
  // tambem falha fechado se um consumidor for iniciado fora daquele caminho.
  const storefront = storefrontRequested && legacyStorefront;
  const deliveryEnabled = configuredBoolean(values.DELIVERY_ENABLED, false);
  const publicDelivery =
    configuredBoolean(values.PUBLIC_DELIVERY, false) &&
    storefront &&
    deliveryEnabled;
  const integrationWrites =
    configuredBoolean(values.INTEGRATION_WRITES_ENABLED, false) &&
    values.INTEGRATION_SYNC_ENABLED === 'true';
  const requestedAiMode = aiMode(values.AI_MODE);
  // AI_PROVIDER ausente/vazio equivale ao default do schema: 'deterministic'.
  const externalAiProvider =
    typeof values.AI_PROVIDER === 'string' &&
    values.AI_PROVIDER !== '' &&
    values.AI_PROVIDER !== 'deterministic';
  const approvedProductionProvider = productionApprovedAiProvider(values);
  // 'read-only' e servido pelo adapter deterministico e nao exige provider de
  // rede; 'shadow' e 'autonomous' so existem com um provider real configurado.
  // 'confirm' sem provider de rede vira 'read-only': quem le continua lendo.
  const effectiveAiMode =
    requestedAiMode === 'off' || requestedAiMode === 'read-only'
      ? requestedAiMode
      : externalAiProvider
        ? requestedAiMode
        : requestedAiMode === 'confirm'
          ? 'read-only'
          : 'off';

  const resolved: ReleaseCapabilities = {
    PUBLIC_STOREFRONT: storefront,
    PUBLIC_PICKUP:
      configuredBoolean(values.PUBLIC_PICKUP, legacyStorefront) && storefront,
    PUBLIC_DELIVERY: publicDelivery,
    // TRILHO DE PAGAMENTO, NAO SUPERFICIE DO LINK PUBLICO.
    //
    // Ate 26/08/2026 estas duas linhas terminavam em `&& storefront`. O efeito
    // pratico era este: para cobrar Pix numa MESA do salao — `POST
    // /payments/bills/:billId/pix-charges`, atras de JwtAuthGuard e da permissao
    // `bill.payment.register`, mais o recebimento manual em bills.service — o
    // dono era obrigado a ligar junto a vitrine anonima na internet. Duas
    // decisoes de risco que nao tem nada em comum (aceitar Pix de um cliente que
    // esta na frente do garcom; publicar um link de pedidos para o mundo)
    // ficavam amarradas num interruptor so, e a unica saida para a primeira era
    // aceitar a segunda.
    //
    // DESACOPLAR NAO ABRE A LOJA PUBLICA, e a prova disso nao esta neste
    // arquivo: esta em public-store.guard.ts. O `PublicStoreGuard` entra por
    // `@UseGuards` de CLASSE sobre `@Controller('public/v1')` e a PRIMEIRA coisa
    // que ele faz e devolver 404 quando `PUBLIC_STOREFRONT` e falso — para todas
    // as rotas do controller, antes de resolver slug, vincular tenant ou tocar
    // no banco. Quem fecha a vitrine e o guard. O `&& storefront` daqui nao
    // acrescentava fechadura nenhuma sobre o link; so cobrava do dono uma
    // decisao que ele nao queria tomar.
    //
    // ATE 26/08/2026 havia aqui uma ressalva dizendo que `PUBLIC_CARD_ONLINE`
    // continuava atras de BLK-CARD-001. O dono decidiu o bloqueio naquele dia e
    // a parede saiu; a ressalva ficaria mentindo. As DUAS linhas abaixo agora
    // dependem so de si mesmas — o que continua sendo o ponto deste bloco:
    // trilho de pagamento nao e superficie de vitrine, e quem fecha o link
    // publico e o `PublicStoreGuard`, nao o `&& storefront` que morava aqui.
    PUBLIC_PIX_ONLINE: configuredBoolean(values.PUBLIC_PIX_ONLINE, false),
    PUBLIC_CARD_ONLINE: configuredBoolean(values.PUBLIC_CARD_ONLINE, false),
    // Sem acoplamento com a vitrine, pela mesma razao dos trilhos acima: a
    // maquininha cobra a mesa, e a mesa nao depende de haver link publico.
    TERMINAL_PAYMENTS: configuredBoolean(values.TERMINAL_PAYMENTS, false),
    // A Smart pela API de Orders: sem cascata nenhuma. Nao depende da vitrine
    // (mesmo motivo de cima) nem de `TERMINAL_PAYMENTS` (o legado trancado nao
    // segura a Smart, e a Smart liberada nao destranca o legado).
    TERMINAL_ORDERS:
      (allowsDeferredCardMachineIntegration(values.NODE_ENV) ||
        (TERMINAL_ORDERS_SOFTWARE_READY &&
          values.TERMINAL_ORDERS_CERTIFICATION_STATE ===
            'PRODUCTION_CERTIFIED')) &&
      configuredBoolean(values.TERMINAL_ORDERS, false),
    PUBLIC_VOUCHER_ON_DELIVERY:
      configuredBoolean(values.PUBLIC_VOUCHER_ON_DELIVERY, false) && storefront,
    AI_MODE: effectiveAiMode,
    IFOOD_ENABLED:
      configuredBoolean(values.IFOOD_ENABLED, false) && integrationWrites,
    IFOOD_MANAGEMENT_ENABLED:
      configuredBoolean(values.IFOOD_MANAGEMENT_ENABLED, false) &&
      values.INTEGRATION_SYNC_ENABLED === 'true',
    IFOOD_ORDERS_ENABLED:
      configuredBoolean(values.IFOOD_ORDERS_ENABLED, false) &&
      values.INTEGRATION_SYNC_ENABLED === 'true',
    INTEGRATION_WRITES_ENABLED: integrationWrites,
    IMPERSONATION_ENABLED: configuredBoolean(
      values.IMPERSONATION_ENABLED,
      false,
    ),
    SELF_SERVICE_ONBOARDING:
      configuredBoolean(values.SELF_SERVICE_ONBOARDING, false) &&
      values.SELF_SIGNUP_ENABLED === 'true',
    DELIVERY_ENABLED: deliveryEnabled,
    PUBLIC_COUPON: configuredBoolean(values.PUBLIC_COUPON, false) && storefront,
    PUBLIC_ADDRESS_MAP:
      configuredBoolean(values.PUBLIC_ADDRESS_MAP, false) && publicDelivery,
    // O portal do entregador depende do modulo de entregas e SO dele: nao
    // passa pelo storefront (o motoboy nao e cliente da loja publica).
    COURIER_LINK:
      configuredBoolean(values.COURIER_LINK, false) && deliveryEnabled,
    // Loja App v5: a env e a intencao; captcha ativo + canal real + credencial
    // do cofre sao as tres chaves em serie (ver o catalogo). Sem elas a conta
    // do cliente nao existe, nem com `true` escrito na Railway.
    PUBLIC_CUSTOMER_LOGIN:
      configuredBoolean(values.PUBLIC_CUSTOMER_LOGIN, false) &&
      storefront &&
      customerLoginPrerequisitesMet(values),
    PUBLIC_CUSTOMER_PASSWORD_LOGIN:
      configuredBoolean(values.PUBLIC_CUSTOMER_PASSWORD_LOGIN, false) &&
      storefront &&
      captchaActiveFor(values),
    PUBLIC_TABLE: configuredBoolean(values.PUBLIC_TABLE, false) && storefront,
  };

  // REL-00 e o primeiro beta. Em producao, os pacotes da secao 28 nao podem
  // ser ativados por uma env isolada; homologacao futura remove a entrada do
  // catalogo no mesmo change que entrega a prova do pacote.
  if (values.NODE_ENV === 'production') {
    for (const capability of Object.keys(
      BETA_BLOCKED_CONDITIONAL_CAPABILITIES,
    ) as Array<keyof typeof BETA_BLOCKED_CONDITIONAL_CAPABILITIES>) {
      resolved[capability] = false;
    }
    // Teto de IA do beta: 'confirm' (a IA prepara e uma pessoa confirma;
    // producao desde 12/10/2026). Modo na parede (shadow, autonomous) OU
    // provider de rede sem o aceite de producao resolve 'off' mesmo fora do
    // preflight — que, por sua vez, ja recusa a credencial.
    if (
      BETA_BLOCKED_AI_MODES.has(resolved.AI_MODE) ||
      (resolved.AI_MODE !== 'off' &&
        externalAiProvider &&
        !approvedProductionProvider)
    ) {
      resolved.AI_MODE = 'off';
    }
  }

  // Recalcule dependencias DEPOIS da parede beta. Antes desta etapa,
  // `PUBLIC_ADDRESS_MAP=true` sobrevivia ao hard-off de PUBLIC_DELIVERY e o
  // resolver devolvia um contrato impossivel para consumidores que nao passam
  // pelo preflight de boot.
  resolved.PUBLIC_PICKUP = resolved.PUBLIC_PICKUP && resolved.PUBLIC_STOREFRONT;
  resolved.PUBLIC_DELIVERY =
    resolved.PUBLIC_DELIVERY &&
    resolved.PUBLIC_STOREFRONT &&
    resolved.DELIVERY_ENABLED;
  // Pix e cartao online NAO reaparecem nesta lista de proposito: sao trilhos de
  // dinheiro do PDV/comanda, e reaplicar `PUBLIC_STOREFRONT` aqui devolveria,
  // por um caminho diferente, exatamente o acoplamento removido acima — o dono
  // teria de expor a loja publica na internet para cobrar Pix numa mesa. A
  // parede que importa para o cartao (BLK-CARD-001) roda logo acima, no bloco
  // de producao, e nao depende do storefront para valer.
  resolved.PUBLIC_VOUCHER_ON_DELIVERY =
    resolved.PUBLIC_VOUCHER_ON_DELIVERY && resolved.PUBLIC_STOREFRONT;
  resolved.PUBLIC_COUPON = resolved.PUBLIC_COUPON && resolved.PUBLIC_STOREFRONT;
  resolved.PUBLIC_ADDRESS_MAP =
    resolved.PUBLIC_ADDRESS_MAP && resolved.PUBLIC_DELIVERY;
  resolved.COURIER_LINK = resolved.COURIER_LINK && resolved.DELIVERY_ENABLED;
  resolved.PUBLIC_CUSTOMER_LOGIN =
    resolved.PUBLIC_CUSTOMER_LOGIN && resolved.PUBLIC_STOREFRONT;
  resolved.PUBLIC_CUSTOMER_PASSWORD_LOGIN =
    resolved.PUBLIC_CUSTOMER_PASSWORD_LOGIN && resolved.PUBLIC_STOREFRONT;
  resolved.PUBLIC_TABLE = resolved.PUBLIC_TABLE && resolved.PUBLIC_STOREFRONT;

  return resolved;
}

/**
 * Adaptador pequeno para consumidores Nest. Mantem a regra de resolucao neste
 * modulo sem acoplar o catalogo ao ConfigService nem copiar listas de chaves
 * por guards e workers.
 */
export function resolveReleaseCapabilitiesFrom(
  getValue: (key: string) => unknown,
): ReleaseCapabilities {
  const values: Record<string, unknown> = {};
  for (const key of RELEASE_CAPABILITY_KEYS) values[key] = getValue(key);
  for (const dependency of [
    'NODE_ENV',
    'TERMINAL_ORDERS_CERTIFICATION_STATE',
    'PUBLIC_STORE_ENABLED',
    'SELF_SIGNUP_ENABLED',
    'INTEGRATION_SYNC_ENABLED',
    'AI_PROVIDER',
    'AI_PRODUCTION_APPROVED_PROVIDER',
    // As pre-condicoes do login do cliente (Loja App v5). O segredo do captcha
    // e a referencia do cofre so sao TESTADOS quanto a presenca/forma; nada
    // deles sai deste modulo.
    'PUBLIC_CHECKOUT_CAPTCHA_PROVIDER',
    'PUBLIC_CHECKOUT_CAPTCHA_SECRET',
    'PUBLIC_CHECKOUT_CAPTCHA_SITE_KEY',
    'PUBLIC_CHECKOUT_CAPTCHA_HOSTNAMES',
    'CUSTOMER_OTP_CHANNEL',
    'CUSTOMER_OTP_SMS_PROVIDER',
    'CUSTOMER_OTP_TRIAL_MODE',
    'CUSTOMER_OTP_TRIAL_ALLOWED_PHONES',
    'MESSAGING_PROVIDER_SECRET_REF',
    'MESSAGING_TWILIO_ACCOUNT_SID',
    'MESSAGING_TWILIO_API_KEY_SID',
    'MESSAGING_TWILIO_FROM',
    'MESSAGING_TWILIO_MESSAGING_SERVICE_SID',
    'MESSAGING_TWILIO_VERIFY_SERVICE_SID',
  ]) {
    values[dependency] = getValue(dependency);
  }
  return resolveReleaseCapabilities(values);
}

/**
 * Contrato adicional do candidato. O schema valida formato; esta funcao valida
 * intencao explicita e dependencias entre capacidades.
 */
export function releaseCapabilityIssues(
  values: Record<string, unknown>,
): ReleaseCapabilityIssue[] {
  const issues: ReleaseCapabilityIssue[] = [];
  for (const key of RELEASE_CAPABILITY_KEYS) {
    const value = values[key];
    // Additive opt-in: older deployments do not need an environment edit to
    // keep management disabled. Invalid explicit values still fail closed.
    if (key === 'IFOOD_MANAGEMENT_ENABLED' && value === undefined) continue;
    if (typeof value !== 'string' || value.trim() === '') {
      addIssue(issues, 'RELEASE_CAPABILITY_REQUIRED', key);
    } else if (
      (key === 'AI_MODE' && !AI_MODES.has(value as AiMode)) ||
      (key !== 'AI_MODE' && strictBoolean(value) === null)
    ) {
      addIssue(issues, 'RELEASE_CAPABILITY_INVALID', key);
    }
  }

  const flags = requestedReleaseCapabilities(values);

  if (
    flags.TERMINAL_ORDERS &&
    !allowsDeferredCardMachineIntegration(values.NODE_ENV) &&
    values.TERMINAL_ORDERS_CERTIFICATION_STATE === 'PRODUCTION_CERTIFIED' &&
    !TERMINAL_ORDERS_SOFTWARE_READY
  ) {
    addIssue(issues, 'TERMINAL_ORDERS_SOFTWARE_NOT_READY', 'TERMINAL_ORDERS');
  }

  if (
    flags.TERMINAL_ORDERS &&
    !allowsDeferredCardMachineIntegration(values.NODE_ENV) &&
    values.TERMINAL_ORDERS_CERTIFICATION_STATE !== 'PRODUCTION_CERTIFIED'
  ) {
    addIssue(
      issues,
      'TERMINAL_ORDERS_CERTIFICATION_REQUIRED',
      'TERMINAL_ORDERS',
    );
  }

  if (values.NODE_ENV === 'production') {
    for (const [name, code] of Object.entries(
      BETA_BLOCKED_CONDITIONAL_CAPABILITIES,
    ) as Array<[keyof typeof BETA_BLOCKED_CONDITIONAL_CAPABILITIES, string]>) {
      if (flags[name]) addIssue(issues, code, name);
    }
    // 'read-only' e permitido em producao; provider de rede sem aceite junto
    // dele e recusado pelo preflight, que nomeia a credencial — a
    // contradicao real — e nao o modo.
    if (BETA_BLOCKED_AI_MODES.has(flags.AI_MODE)) {
      addIssue(issues, BETA_BLOCKED_AI_MODE_CODE, 'AI_MODE');
    }
  }

  if (flags.PUBLIC_STOREFRONT && values.PUBLIC_STORE_ENABLED !== 'true') {
    addIssue(
      issues,
      'PUBLIC_STOREFRONT_LEGACY_GATE_REQUIRED',
      'PUBLIC_STOREFRONT',
    );
  }
  if (flags.PUBLIC_PICKUP && !flags.PUBLIC_STOREFRONT) {
    addIssue(issues, 'PUBLIC_STOREFRONT_REQUIRED', 'PUBLIC_PICKUP');
  }
  if (
    flags.PUBLIC_DELIVERY &&
    (!flags.PUBLIC_STOREFRONT || !flags.DELIVERY_ENABLED)
  ) {
    addIssue(issues, 'PUBLIC_DELIVERY_DEPENDENCY_REQUIRED', 'PUBLIC_DELIVERY');
  }
  // Nao existe `PUBLIC_STOREFRONT_REQUIRED` para Pix nem para cartao online, e
  // a ausencia e deliberada. Enquanto existiu, o preflight recusava o boot de um
  // ambiente perfeitamente coerente — salao cobrando Pix na comanda, link
  // publico fechado — obrigando o operador a "consertar" a contradicao ligando a
  // vitrine anonima. A recusa relatava um risco que o PublicStoreGuard ja
  // eliminava sozinho (404 em todo /public/v1 sem PUBLIC_STOREFRONT), e o
  // conserto que ela sugeria era o unico caminho realmente perigoso.
  if (flags.PUBLIC_VOUCHER_ON_DELIVERY && !flags.PUBLIC_STOREFRONT) {
    addIssue(
      issues,
      'PUBLIC_STOREFRONT_REQUIRED',
      'PUBLIC_VOUCHER_ON_DELIVERY',
    );
  }
  if (flags.PUBLIC_COUPON && !flags.PUBLIC_STOREFRONT) {
    addIssue(issues, 'PUBLIC_STOREFRONT_REQUIRED', 'PUBLIC_COUPON');
  }
  if (flags.PUBLIC_ADDRESS_MAP && !flags.PUBLIC_DELIVERY) {
    addIssue(issues, 'PUBLIC_DELIVERY_REQUIRED', 'PUBLIC_ADDRESS_MAP');
  }
  if (flags.COURIER_LINK && !flags.DELIVERY_ENABLED) {
    addIssue(issues, 'DELIVERY_ENABLED_REQUIRED', 'COURIER_LINK');
  }
  // Loja App v5: o preflight NOMEIA a pre-condicao que falta em vez de deixar
  // a capacidade resolver `false` em silencio — um `PUBLIC_CUSTOMER_LOGIN=true`
  // sem captcha ou sem canal real e uma contradicao do operador, e recusar o
  // boot dizendo qual e vale mais que uma vitrine sem botao de login.
  if (flags.PUBLIC_CUSTOMER_LOGIN && !flags.PUBLIC_STOREFRONT) {
    addIssue(issues, 'PUBLIC_STOREFRONT_REQUIRED', 'PUBLIC_CUSTOMER_LOGIN');
  }
  // ...mas SO no processo que serve a rota (ver `servesAnonymousRoutes`): um
  // worker sem captcha resolve `false` e segue, porque nele nao existe rota
  // anonima para proteger — cobrar la derrubaria quatro deploys por uma
  // variavel que so a API usa.
  if (
    flags.PUBLIC_CUSTOMER_LOGIN &&
    servesAnonymousRoutes(values) &&
    !customerLoginPrerequisitesMet(values)
  ) {
    addIssue(
      issues,
      PUBLIC_CUSTOMER_LOGIN_PREREQUISITES_CODE,
      'PUBLIC_CUSTOMER_LOGIN',
    );
  }
  if (flags.PUBLIC_TABLE && !flags.PUBLIC_STOREFRONT) {
    addIssue(issues, 'PUBLIC_STOREFRONT_REQUIRED', 'PUBLIC_TABLE');
  }
  if (flags.PUBLIC_CUSTOMER_PASSWORD_LOGIN && !flags.PUBLIC_STOREFRONT) {
    addIssue(
      issues,
      'PUBLIC_STOREFRONT_REQUIRED',
      'PUBLIC_CUSTOMER_PASSWORD_LOGIN',
    );
  }
  if (
    flags.PUBLIC_CUSTOMER_PASSWORD_LOGIN &&
    servesAnonymousRoutes(values) &&
    !captchaActiveFor(values)
  ) {
    addIssue(
      issues,
      'PUBLIC_CUSTOMER_PASSWORD_CAPTCHA_REQUIRED',
      'PUBLIC_CUSTOMER_PASSWORD_LOGIN',
    );
  }
  if (flags.IFOOD_ENABLED && !flags.INTEGRATION_WRITES_ENABLED) {
    addIssue(issues, 'INTEGRATION_WRITES_REQUIRED', 'IFOOD_ENABLED');
  }
  if (flags.SELF_SERVICE_ONBOARDING && values.SELF_SIGNUP_ENABLED !== 'true') {
    addIssue(
      issues,
      'SELF_SIGNUP_LEGACY_GATE_REQUIRED',
      'SELF_SERVICE_ONBOARDING',
    );
  }
  if (
    flags.INTEGRATION_WRITES_ENABLED &&
    values.INTEGRATION_SYNC_ENABLED !== 'true'
  ) {
    addIssue(
      issues,
      'INTEGRATION_SYNC_GATE_REQUIRED',
      'INTEGRATION_WRITES_ENABLED',
    );
  }
  // 'read-only' roda sobre o adapter deterministico (default do schema), sem
  // exigir provider. 'shadow'/'autonomous' continuam exigindo provider real.
  if (
    (flags.AI_MODE === 'shadow' || flags.AI_MODE === 'autonomous') &&
    (typeof values.AI_PROVIDER !== 'string' ||
      values.AI_PROVIDER === '' ||
      values.AI_PROVIDER === 'deterministic')
  ) {
    addIssue(issues, 'AI_PROVIDER_REQUIRED', 'AI_MODE');
  }

  return issues.sort((left, right) =>
    `${left.code}:${left.name}`.localeCompare(`${right.code}:${right.name}`),
  );
}

function requestedReleaseCapabilities(
  values: Record<string, unknown>,
): ReleaseCapabilities {
  const legacyStorefront = configuredBoolean(
    values.PUBLIC_STORE_ENABLED,
    false,
  );
  return {
    PUBLIC_STOREFRONT: configuredBoolean(
      values.PUBLIC_STOREFRONT,
      legacyStorefront,
    ),
    PUBLIC_PICKUP: configuredBoolean(values.PUBLIC_PICKUP, legacyStorefront),
    PUBLIC_DELIVERY: configuredBoolean(values.PUBLIC_DELIVERY, false),
    PUBLIC_PIX_ONLINE: configuredBoolean(values.PUBLIC_PIX_ONLINE, false),
    PUBLIC_CARD_ONLINE: configuredBoolean(values.PUBLIC_CARD_ONLINE, false),
    TERMINAL_PAYMENTS: configuredBoolean(values.TERMINAL_PAYMENTS, false),
    TERMINAL_ORDERS: configuredBoolean(values.TERMINAL_ORDERS, false),
    PUBLIC_VOUCHER_ON_DELIVERY: configuredBoolean(
      values.PUBLIC_VOUCHER_ON_DELIVERY,
      false,
    ),
    AI_MODE: aiMode(values.AI_MODE),
    IFOOD_ENABLED: configuredBoolean(values.IFOOD_ENABLED, false),
    IFOOD_MANAGEMENT_ENABLED: configuredBoolean(
      values.IFOOD_MANAGEMENT_ENABLED,
      false,
    ),
    IFOOD_ORDERS_ENABLED: configuredBoolean(values.IFOOD_ORDERS_ENABLED, false),
    INTEGRATION_WRITES_ENABLED: configuredBoolean(
      values.INTEGRATION_WRITES_ENABLED,
      false,
    ),
    IMPERSONATION_ENABLED: configuredBoolean(
      values.IMPERSONATION_ENABLED,
      false,
    ),
    SELF_SERVICE_ONBOARDING: configuredBoolean(
      values.SELF_SERVICE_ONBOARDING,
      false,
    ),
    DELIVERY_ENABLED: configuredBoolean(values.DELIVERY_ENABLED, false),
    PUBLIC_COUPON: configuredBoolean(values.PUBLIC_COUPON, false),
    PUBLIC_ADDRESS_MAP: configuredBoolean(values.PUBLIC_ADDRESS_MAP, false),
    COURIER_LINK: configuredBoolean(values.COURIER_LINK, false),
    PUBLIC_CUSTOMER_LOGIN: configuredBoolean(
      values.PUBLIC_CUSTOMER_LOGIN,
      false,
    ),
    PUBLIC_CUSTOMER_PASSWORD_LOGIN: configuredBoolean(
      values.PUBLIC_CUSTOMER_PASSWORD_LOGIN,
      false,
    ),
    PUBLIC_TABLE: configuredBoolean(values.PUBLIC_TABLE, false),
  };
}

/**
 * Ausencia pode usar um fallback de compatibilidade. Presenca invalida nunca:
 * `INVALID`, string vazia e null sao configuracoes explicitas e falham off.
 */
function configuredBoolean(value: unknown, absentFallback: boolean): boolean {
  if (value === undefined) return absentFallback;
  return strictBoolean(value) ?? false;
}

function strictBoolean(value: unknown): boolean | null {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return null;
}

function aiMode(value: unknown): AiMode {
  return typeof value === 'string' && AI_MODES.has(value as AiMode)
    ? (value as AiMode)
    : 'off';
}

function addIssue(
  issues: ReleaseCapabilityIssue[],
  code: string,
  name: ReleaseCapabilityKey,
) {
  if (!issues.some((issue) => issue.code === code && issue.name === name)) {
    issues.push({ code, name });
  }
}
