/**
 * A POLITICA DE CARTAO QUE A LOJA PUBLICA — e as quatro coisas que precisam
 * estar de pe ao mesmo tempo para o formulario de cartao existir.
 *
 * Funcao pura, fora do controller, pelo mesmo motivo de `payment-intent.ts`: a
 * decisao "esta loja oferece cartao?" tem quatro entradas de origens
 * diferentes (release, banco, ambiente, provedor) e nenhuma delas e obvia. Num
 * `return` de controller ela viraria uma expressao de cinco linhas que ninguem
 * consegue testar sem subir o Nest inteiro.
 *
 * FALHA FECHADA EM TODOS OS CAMINHOS. Faltando qualquer peca, a resposta e
 * `disabled` — e nao "oferece e da erro depois". Quem paga com cartao e nao
 * encontra a opcao paga de outro jeito; quem encontra a opcao, digita os
 * dezesseis digitos e leva um erro no ultimo toque, fecha a aba.
 */

/** O que a vitrine consome. Minusculas de proposito: contrato pequeno e estavel. */
export type PublicOnlineCardPolicy = {
  mode: 'disabled' | 'offered';
  /**
   * A chave PUBLICA do provedor, usada exclusivamente dentro do navegador.
   *
   * PUBLICAR ESTA CHAVE E SEGURO E E O DESENHO DO PAGBANK: ela existe para
   * cifrar o cartao no cliente e aparece no HTML de qualquer loja que use o
   * SDK deles. O que nunca sai daqui e o TOKEN da conta (`PAGSEGURO_TOKEN`),
   * que so existe dentro do processo da API.
   *
   * `null` quando a instalacao nao configurou — e nesse caso `mode` ja e
   * `disabled`, porque sem ela a unica alternativa seria o numero do cartao
   * passar pelo nosso servidor, que e exatamente o que esta frente existe para
   * impedir.
   */
  publicKey: string | null;
  maxInstallments: number;
  minInstallmentCents: number;
  threeDSecure: 'off' | 'required';
  /**
   * Sessao 3-D Secure de curta duracao.
   *
   * HOJE E SEMPRE `null`, e isso e uma pendencia declarada e nao um esquecimento:
   * a sessao nasce de um endpoint do provedor cujo contrato so e confirmado na
   * homologacao (BLK-CARD-001). Com `threeDSecure: 'required'` e sessao nula a
   * loja NAO oferece cartao — falhar fechado aqui custa uma venda; falhar
   * aberto entrega ao lojista uma cobranca sem autenticacao, e o prejuizo do
   * chargeback e dele.
   */
  threeDSecureSession: string | null;
  /**
   * Qual credencial o SERVIDOR esta usando. Quem sabe isso e ele, nunca o modo
   * de build da loja: apontar o SDK para producao com chave de teste (ou o
   * contrario) produz uma recusa sem mensagem, no ultimo toque do fluxo.
   */
  environment: 'sandbox' | 'production';
};

export type OnlineCardPolicyInput = {
  /** `release.PUBLIC_CARD_ONLINE` — a parede do AMBIENTE (BLK-CARD-001). */
  releaseEnabled: boolean;
  /** `BranchSettings` — a politica da FILIAL. */
  branch: {
    acceptsOnlineCard: boolean;
    maxInstallments: number;
    minInstallmentCents: number;
  } | null;
  /** O que a instalacao configurou. Ver `env.schema.ts`. */
  environment: {
    /**
     * A instalacao tem `PAGSEGURO_TOKEN`? — a pergunta que faltava, e cuja
     * ausencia produzia o pior tipo de defeito: um que so aparece no ULTIMO
     * toque.
     *
     * A chave publica e o token sao duas variaveis independentes. Uma
     * instalacao com a chave publica e sem o token ofereceria o formulario,
     * aceitaria os dezesseis digitos e morreria com 503 dentro do comando
     * (`requireCardEnabled`), depois de o cliente ja ter escolhido a comida.
     * Aqui a mesma condicao vira "a loja nao oferece cartao" — e o cliente paga
     * de outro jeito, sem descobrir nada.
     *
     * SO A PRESENCA atravessa este parametro, nunca o valor: o token e o
     * segredo da conta e nao pode chegar perto de um payload publico.
     */
    apiTokenConfigured?: boolean;
    publicKey?: string | null;
    /** `PAGSEGURO_ENV`. Qualquer coisa diferente de `production` e sandbox. */
    providerEnvironment?: string | null;
    /** `PAGSEGURO_CARD_3DS`. Ausente = `required`, que e o lado seguro. */
    threeDSecure?: string | null;
    /** Sessao 3DS ja emitida, quando um dia existir quem a emita. */
    threeDSecureSession?: string | null;
  };
};

/**
 * `null` significa "esta API nao tem cartao", e e diferente de
 * `{ mode: 'disabled' }`.
 *
 * O primeiro e o estado de hoje: a capability esta fechada, e a loja se comporta
 * exatamente como se esta frente nao existisse. O segundo e uma loja numa
 * instalacao COM cartao que escolheu nao usar — e a diferenca importa para quem
 * for depurar, porque so o segundo prova que a configuracao chegou ate aqui.
 */
export function resolveOnlineCardPolicy(
  input: OnlineCardPolicyInput,
): PublicOnlineCardPolicy | null {
  if (!input.releaseEnabled) return null;

  const publicKey = (input.environment.publicKey ?? '').trim();
  const threeDSecure =
    (input.environment.threeDSecure ?? 'required').trim().toLowerCase() ===
    'off'
      ? 'off'
      : 'required';
  const threeDSecureSession = (
    input.environment.threeDSecureSession ?? ''
  ).trim();
  const providerEnvironment =
    input.environment.providerEnvironment === 'production'
      ? 'production'
      : 'sandbox';

  /*
   * O TETO E O PISO SAO PUBLICADOS MESMO COM O CARTAO DESLIGADO.
   *
   * A tela nao usa nenhum dos dois quando `mode` e `disabled`, e devolve-los
   * assim mesmo custa dois numeros no JSON e evita a classe de defeito em que
   * ligar o cartao no painel exige um segundo carregamento para o teto de
   * parcelas aparecer.
   */
  const maxInstallments = Math.min(
    12,
    Math.max(1, Math.trunc(input.branch?.maxInstallments ?? 1) || 1),
  );
  const minInstallmentCents = Math.max(
    0,
    Math.trunc(input.branch?.minInstallmentCents ?? 0) || 0,
  );

  const offered =
    input.branch?.acceptsOnlineCard === true &&
    // Sem credencial da conta a cobranca morreria com 503 DEPOIS de o cliente
    // digitar o cartao. Aqui a opcao simplesmente nao aparece.
    input.environment.apiTokenConfigured === true &&
    // Sem chave publica nao ha como cifrar no navegador.
    publicKey.length > 0 &&
    // Exigir autenticacao e nao ter com que autenticar e uma promessa que
    // quebra no ultimo passo, com os dezesseis digitos ja digitados.
    (threeDSecure === 'off' || threeDSecureSession.length > 0);

  return {
    mode: offered ? 'offered' : 'disabled',
    // A chave so viaja quando a loja de fato oferece: publicar credencial de
    // uma instalacao que nao usa cartao seria expor superficie a toa.
    publicKey: offered ? publicKey : null,
    maxInstallments,
    minInstallmentCents,
    threeDSecure,
    threeDSecureSession:
      offered && threeDSecureSession ? threeDSecureSession : null,
    environment: providerEnvironment,
  };
}
