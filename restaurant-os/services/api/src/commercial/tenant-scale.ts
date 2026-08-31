/**
 * O TERCEIRO DINHEIRO: quanto o CLIENTE vende — e por que a plataforma le
 * disso uma FAIXA, e nunca o numero.
 *
 * ================================================================
 * O QUE ESTE ARQUIVO DECIDE
 * ================================================================
 *
 * `dois-dinheiros.spec.ts` ja separou os dois dinheiros que o sistema MOVE: o
 * do restaurante (a conta da mesa 12) e o do SaaS (a mensalidade que ele paga
 * ao MaWall). Aquela separacao e sobre nao MISTURAR. Esta e outra pergunta, que
 * ate 30/08/2026 nao tinha resposta escrita em lugar nenhum: o dono da
 * plataforma pode LER o primeiro?
 *
 * A resposta que este arquivo implementa e "uma medida derivada, sim; o numero,
 * nao", e ela tem tres razoes, em ordem de forca.
 *
 * 1. O NUMERO EXATO NAO RESPONDE MELHOR NENHUMA PERGUNTA DO DONO. A demanda
 *    e uma mesa de comando comercial: quem esta crescendo, quem esta
 *    encolhendo, quem vai cancelar, quem esta no plano errado. As quatro sao
 *    respondidas por PORTE e DIRECAO. O centavo exato nao melhora nenhuma
 *    delas — ele so acrescenta uma copia do livro-caixa do cliente a uma tela
 *    que nao precisa dela.
 *
 * 2. A MAWALL E OPERADORA DESTE DADO, NAO CONTROLADORA
 *    (`docs/lgpd-baseline-operacional.md`: o restaurante e o controlador). Ela
 *    processa o faturamento para PRESTAR o servico. Derivar dele um indicador
 *    de porte para administrar o proprio contrato e uso compativel; republicar
 *    o valor apurado num painel de terceiro e outra coisa. A regra 2 da
 *    minimizacao do mesmo documento — "regiao/faixa e fatos agregados sempre
 *    que possivel" — foi escrita para o que se manda ao LLM, e nao para este
 *    caso; o que se empresta dela aqui e o CRITERIO, nao a jurisdicao: quando
 *    a faixa responde a pergunta, o valor nao tem por que sair.
 *
 * 3. FATURAMENTO E O SEGREDO COMERCIAL DO CLIENTE. Aqui a lei nem e a amarra
 *    principal — o contrato e a confianca sao. Um fornecedor que exibe o
 *    faturamento apurado dos clientes dele numa tela interna precisa poder
 *    dizer isso no DPA. Faixa e tendencia se dizem sem constrangimento; o
 *    numero, nao.
 *
 * ================================================================
 * A CONTA-DE-UM: POR QUE O PISO EXISTE
 * ================================================================
 *
 * Uma faixa mensal de um restaurante movimentado e um fato sobre o NEGOCIO:
 * centenas de contas se dissolvem nela. A mesma faixa, num mes com UMA conta
 * fechada, E aquela conta — e uma conta e a compra de uma pessoa, que na
 * entrega o MaWall guarda com nome, telefone e endereco. O agregado deixa de
 * ser agregado exatamente quando o denominador some.
 *
 * Por isso `TENANT_SCALE_FLOOR_BILLS`, e por isso ele nao e um numero redondo
 * escolhido por gosto: 30 contas em um mes e, grosso modo, UMA POR DIA. Abaixo
 * disso a conta nao esta operando — esta em implantacao, em teste, ou morta.
 *
 * E AQUI ESTA O QUE FAZ DO PISO UM GANHO, E NAO UM CUSTO: para essas contas o
 * dono nao perde informacao, ele TROCA de informacao. "Faixa: ate R$ 50 mil"
 * dito sobre tres contas fechadas e uma conclusao comercial falsa apresentada
 * com confianca. "Nao operou o suficiente para classificar", com o numero de
 * contas ao lado, e o sinal de churn que ele realmente estava procurando. O
 * piso serve a verdade antes de servir a privacidade.
 *
 * ================================================================
 * A JANELA QUE O LEITOR NAO PODE DESLIZAR
 * ================================================================
 *
 * O ataque contra uma serie agregada nao e ler um ponto: e SUBTRAIR dois. Uma
 * janela de "ultimos 30 dias", consultada hoje e amanha, difere por um dia de
 * contas; consultada com paciencia, isola uma conta por vez, e o piso nao
 * protege nada porque cada leitura, sozinha, esta acima dele.
 *
 * A cura e a janela que NAO SE MEXE quando o leitor a consulta: o ultimo mes de
 * calendario FECHADO. Duas leituras no mesmo mes devolvem exatamente a mesma
 * janela e exatamente os mesmos numeros — `tenant-scale.spec.ts` afirma isso, e
 * e a diferenca entre um agregado e uma torneira de diferencas.
 *
 * O CUSTO E REAL E ESTA ACEITO: o dono ve o mes passado, nao hoje. Nenhuma
 * decisao comercial de plano, de preco ou de retencao se toma com resolucao
 * menor que um mes — e a alternativa que dava "hoje" era a que vazava conta a
 * conta.
 *
 * E o mes tambem e o menor periodo em que faturamento de restaurante e um FATO
 * DO NEGOCIO e nao uma lista de transacoes: sabado nao se compara com terca, e
 * uma semana de feriado nao se compara com nada.
 *
 * ================================================================
 * O FUSO: UTC, DECLARADO
 * ================================================================
 *
 * `timezone` mora em `Branch`, nunca em `Tenant`: uma conta com filiais em
 * fusos diferentes nao TEM um mes local. Qualquer escolha por filial produziria
 * uma janela diferente por filial da mesma conta — um agregado da empresa
 * somando pedacos de meses distintos.
 *
 * UTC e a unica definicao que vale igual para a conta inteira, e o erro que ela
 * introduz e uma borda de horas num periodo de 30 dias, contra faixas cujo
 * degrau mais estreito e 2,5x. Nenhuma borda de fuso move uma faixa. O
 * relatorio DO RESTAURANTE continua no fuso da filial, onde o centavo importa
 * (`reports.service.ts`); aqui, onde o centavo nao sai, nao importa.
 */

/**
 * A DEFINICAO DE FATURAMENTO — E ELA NAO E NOVA DE PROPOSITO.
 *
 * `reports.service.ts:196` apura o `netSalesCents` que o dono do restaurante ve
 * como `_sum` de `Bill.totalCents` sobre `status: CLOSED`, cortado por
 * `closedAt`. Este arquivo usa A MESMA, byte a byte.
 *
 * Inventar aqui uma terceira definicao (liquido de estorno, ou `paidCents` como
 * faz `daily-summary.service.ts:124`) criaria o pior defeito possivel desta
 * frente: a plataforma e o cliente dizendo numeros diferentes para a mesma
 * palavra, e ninguem errado. A faixa TEM de ser a faixa do numero que o proprio
 * cliente le no relatorio dele.
 */
export const TENANT_SCALE_REVENUE_SOURCE = 'Bill.totalCents@CLOSED.closedAt';

/**
 * O PISO. Contas fechadas no mes abaixo do qual a faixa NAO e publicada.
 *
 * Ver "A CONTA-DE-UM" acima. Trinta e aproximadamente uma conta por dia: e o
 * limiar em que a palavra "mes de operacao" passa a ter significado.
 */
export const TENANT_SCALE_FLOOR_BILLS = 30;

/** Meses anteriores que formam a base de comparacao da tendencia. */
export const TENANT_SCALE_BASELINE_MONTHS = 3;

/**
 * A ZONA MORTA DA TENDENCIA — o que a mantem DIRECAO em vez de TAXA.
 *
 * Publicar "cresceu 7,3%" seria publicar o numero por outro caminho: com a
 * faixa do mes anterior em maos, uma porcentagem de duas casas reconstroi o
 * valor deste mes dentro de poucos por cento. Uma direcao com zona morta de 10%
 * diz apenas "mexeu para cima mais do que ruido de calendario" — que e o sinal
 * comercial inteiro — e nao inverte para valor nenhum.
 *
 * 10% tambem tem sentido no negocio: um mes com um feriado a mais ou um sabado
 * a menos anda alguns por cento sozinho. Abaixo disso a tendencia acusaria o
 * calendario e chamaria de crescimento.
 */
export const TENANT_SCALE_TREND_DEADBAND = 0.1;

/**
 * FAIXA DE PORTE. Nunca um valor, nunca um intervalo estreito.
 *
 * Os degraus sao largos de proposito (o mais estreito e 2,5x): faixa dividida
 * pelo numero de contas — que e publicado ao lado — nao pode reconstruir um
 * ticket medio util para ninguem, muito menos uma conta.
 */
export type TenantRevenueBand =
  | 'UP_TO_50K'
  | 'FROM_50K_TO_150K'
  | 'FROM_150K_TO_400K'
  | 'FROM_400K_TO_1M'
  | 'ABOVE_1M';

/**
 * Direcao contra o PROPRIO historico da conta — nunca contra outros clientes.
 *
 * Comparar clientes entre si e o que a regra 5 da minimizacao proibe
 * ("dados de outro tenant jamais entram em benchmark identificavel"), e seria
 * tambem uma leitura sem sentido: um bistro e uma churrascaria nao competem na
 * mesma escala.
 */
export type TenantScaleTrend = 'RISING' | 'STEADY' | 'FALLING' | 'NO_BASELINE';

/** Por que a faixa nao foi publicada. `null` quando ela foi. */
export type TenantScaleWithheld = 'BELOW_FLOOR';

export type TenantScaleWindow = { start: Date; end: Date };

export type TenantScale = {
  /** O ultimo mes de calendario FECHADO, em UTC. */
  window: TenantScaleWindow;
  /**
   * Contas fechadas na janela. VOLUME, nao valor — a mesma classe de fato que
   * `_count` de usuarios e filiais e que `usageSummary` ja atravessam hoje.
   *
   * Zero e um FATO ("nao operou"), e nao ausencia de leitura. A distincao tem
   * endereco nesta casa: `apps/web/src/lib/platform-kpi.ts` existe porque a
   * tira de KPIs do console exibia travessao para zero de verdade, e o
   * super-admin lia "nao sei" onde o sistema sabia perfeitamente.
   */
  closedBills: number;
  /** A faixa, ou `null` quando o piso nao foi atingido. */
  band: TenantRevenueBand | null;
  /** O motivo de `band` ser `null`. Nunca ambiguo. */
  withheld: TenantScaleWithheld | null;
  /**
   * O piso, PUBLICADO junto com o resultado. A tela nao pode explicar ao
   * operador uma regra que ela nao recebeu — e sem isto "faixa vazia" vira
   * "esta quebrado" na cabeca de quem olha.
   */
  floorBills: number;
  trend: TenantScaleTrend;
  /** A definicao usada, para que a tela nunca precise adivinhar qual e. */
  revenueSource: typeof TENANT_SCALE_REVENUE_SOURCE;
};

/** Teto de cada faixa, em centavos. A ultima e aberta. */
const BAND_CEILINGS: readonly {
  band: TenantRevenueBand;
  upToCents: number;
}[] = [
  { band: 'UP_TO_50K', upToCents: 5_000_000 },
  { band: 'FROM_50K_TO_150K', upToCents: 15_000_000 },
  { band: 'FROM_150K_TO_400K', upToCents: 40_000_000 },
  { band: 'FROM_400K_TO_1M', upToCents: 100_000_000 },
];

/**
 * O ultimo mes de calendario FECHADO, em UTC. `end` e EXCLUSIVO — o mesmo
 * `gte`/`lt` que `reports.service.ts` usa, para que nenhuma conta fechada a
 * meia-noite seja contada duas vezes ou nenhuma.
 */
export function lastClosedMonth(now: Date): TenantScaleWindow {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const start = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1),
  );
  return { start, end };
}

/** Os `TENANT_SCALE_BASELINE_MONTHS` meses imediatamente anteriores a janela. */
export function baselineWindow(measured: TenantScaleWindow): TenantScaleWindow {
  const start = new Date(
    Date.UTC(
      measured.start.getUTCFullYear(),
      measured.start.getUTCMonth() - TENANT_SCALE_BASELINE_MONTHS,
      1,
    ),
  );
  return { start, end: measured.start };
}

/** A faixa de um valor em centavos. Total-only: nunca recebe uma conta. */
export function revenueBand(totalCents: number): TenantRevenueBand {
  for (const step of BAND_CEILINGS) {
    if (totalCents <= step.upToCents) return step.band;
  }
  return 'ABOVE_1M';
}

export type TenantScaleInput = {
  window: TenantScaleWindow;
  measuredCents: number;
  measuredBills: number;
  baselineCents: number;
  baselineBills: number;
};

/**
 * A UNICA FUNCAO DESTE MODULO QUE VE CENTAVOS — E ELA NAO DEVOLVE NENHUM.
 *
 * A protecao nao e uma regra escrita num revisor, e a FORMA do retorno:
 * `TenantScale` nao tem campo capaz de carregar um valor. Quem quisesse vazar o
 * faturamento teria de acrescentar um campo aqui, o que e uma mudanca visivel
 * em revisao — e nao um `select` a mais escondido num service la longe.
 */
export function tenantScale(input: TenantScaleInput): TenantScale {
  const belowFloor = input.measuredBills < TENANT_SCALE_FLOOR_BILLS;
  return {
    window: input.window,
    closedBills: input.measuredBills,
    band: belowFloor ? null : revenueBand(input.measuredCents),
    withheld: belowFloor ? 'BELOW_FLOOR' : null,
    floorBills: TENANT_SCALE_FLOOR_BILLS,
    trend: belowFloor ? 'NO_BASELINE' : scaleTrend(input),
    revenueSource: TENANT_SCALE_REVENUE_SOURCE,
  };
}

/**
 * Direcao contra a MEDIA MENSAL dos meses de base.
 *
 * A base tambem tem piso, e pela mesma razao do mes medido: comparar contra um
 * trimestre em que a conta mal operou nao produz "cresceu", produz ruido com
 * nome de veredito. Sem base suficiente a resposta e `NO_BASELINE` — que e uma
 * resposta, e nao um `STEADY` inventado.
 */
function scaleTrend(input: TenantScaleInput): TenantScaleTrend {
  const floor = TENANT_SCALE_FLOOR_BILLS * TENANT_SCALE_BASELINE_MONTHS;
  if (input.baselineBills < floor) return 'NO_BASELINE';

  const baselineMonthly = input.baselineCents / TENANT_SCALE_BASELINE_MONTHS;
  if (baselineMonthly <= 0) return 'NO_BASELINE';

  const delta = (input.measuredCents - baselineMonthly) / baselineMonthly;
  if (delta > TENANT_SCALE_TREND_DEADBAND) return 'RISING';
  if (delta < -TENANT_SCALE_TREND_DEADBAND) return 'FALLING';
  return 'STEADY';
}
