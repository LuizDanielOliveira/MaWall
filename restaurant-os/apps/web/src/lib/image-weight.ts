/**
 * A REGUA DA FOTO — o que e "grande demais" para cada lugar da loja.
 *
 * O DEFEITO QUE ISTO ATACA. Nao existe upload em ponto nenhum do sistema: toda
 * imagem e um endereco COLADO, e o servidor entrega ao cliente exatamente o
 * arquivo que o dono apontou, no tamanho original (`media-storage.ts` nao gera
 * variante e `public-menu.service.ts` devolve `imageUrl` cru). Uma foto tirada
 * no celular tem 4000 px e alguns megabytes; a loja a exibe com 160 px de
 * largura no card. O celular do cliente baixa os megabytes assim mesmo — e um
 * cardapio de trinta itens vira mais de 100 MB no 4G. Hoje ninguem descobre
 * isso no cadastro: descobre pelo cliente dizendo que a loja nao abre.
 *
 * POR QUE A REGUA MORA AQUI, SOZINHA E SEM DOM. As duas telas que colam
 * endereco (produto e identidade da loja) precisam do MESMO julgamento, e um
 * julgamento duplicado divergiria no primeiro ajuste. Separado do navegador,
 * ele tambem e testavel de verdade — `image-weight.test.mjs` fixa cada limite.
 *
 * DE ONDE VEM CADA NUMERO. Nao sao palpites: sao as larguras que a vitrine
 * REALMENTE pede, lidas nos componentes da loja publica. Se a loja mudar de
 * layout, estes numeros mudam junto — e por isso cada um carrega a origem.
 */

/** Os tres lugares onde uma imagem colada chega ao cliente. */
export type ImageUsage = 'product' | 'cover' | 'logo';

export type ImageMeasurement = {
  /** `naturalWidth`: legivel SEMPRE, inclusive em endereco de outro dominio. */
  width: number;
  height: number;
  /**
   * Bytes na rede, ou `null` quando o navegador nao deixa ler — o caso normal
   * de endereco colado de fora, que nao manda `Timing-Allow-Origin`. `null`
   * quer dizer "nao sei", e a tela precisa calar em vez de inventar numero.
   */
  bytes: number | null;
};

/*
 * POR QUE NAO HA TEMPO DE CARGA AQUI.
 *
 * Cronometrar o `onload` parece o terceiro sinal obvio, e ele foi descartado
 * por medir errado: nas duas telas existe uma PREVIA da mesma imagem, e na
 * identidade da loja ela comeca a carregar antes da sonda. A segunda busca cai
 * no cache do navegador e volta em milissegundos — o cronometro anunciaria
 * "carregou num instante" justamente sobre a capa de 6 MB que o cliente vai
 * esperar. Um numero que so esta certo em uma das duas telas nao e sinal
 * secundario, e ruido com aparencia de medida.
 */

export type ImageAdviceLevel = 'ok' | 'heavy' | 'raw';

export type ImageAdvice = {
  level: ImageAdviceLevel;
  /** Maior largura que a loja usa para esta imagem — entra no texto do aviso. */
  shownWidth: number;
  /** Largura que ja basta com folga: e o numero que o dono precisa alcancar. */
  idealWidth: number;
  /** Segundos numa 4G lenta, ou `null` quando o peso nao foi legivel. */
  slow4gSeconds: number | null;
};

type ImageProfile = {
  shownWidth: number;
  idealWidth: number;
  heavyWidth: number;
  rawWidth: number;
  heavyBytes: number;
  rawBytes: number;
};

/**
 * "4G lenta" = 1,6 Mb/s, a mesma referencia que o Lighthouse usa para simular
 * celular em rede movel. Em bytes por segundo da 200 mil — o divisor abaixo.
 * O numero existe para traduzir peso em ESPERA: "2,4 MB" nao diz nada ao dono,
 * "12 segundos ate a foto aparecer" diz.
 */
export const SLOW_4G_BYTES_PER_SECOND = 200_000;

const PROFILES: Record<ImageUsage, ImageProfile> = {
  /*
   * Produto. O card do cardapio pede 160 px (`ProductCard.tsx`, `sizes`
   * "(max-width: 48rem) 7.5rem, 10rem") e a tela de detalhe pede no maximo
   * 720 px de CSS sobre um intrinseco de 900 (`ProductConfigurator.tsx`). 900
   * e, portanto, o maior uso real; 1200 cobre isso com folga para tela densa.
   */
  product: {
    shownWidth: 900,
    idealWidth: 1200,
    heavyWidth: 1600,
    rawWidth: 2500,
    heavyBytes: 300_000,
    rawBytes: 1_000_000,
  },
  /*
   * Capa. E a imagem mais cara da loja inteira: `StoreCover` a declara
   * 1200x630 com `loading="eager"` e `fetchPriority="high"`, ou seja, ela
   * disputa a rede ANTES de qualquer prato aparecer. Capa pesada nao deixa a
   * loja lenta — deixa a loja aparentemente quebrada nos primeiros segundos.
   */
  cover: {
    shownWidth: 1200,
    idealWidth: 1600,
    heavyWidth: 2400,
    rawWidth: 3500,
    heavyBytes: 500_000,
    rawBytes: 1_500_000,
  },
  /*
   * Logo. `.shop-mark` mede 52 px e o cartao de identidade 88 px. Uma marca
   * acima de 600 px ja e desperdicio puro, e ela tambem carrega em `eager`.
   */
  logo: {
    shownWidth: 88,
    idealWidth: 256,
    heavyWidth: 600,
    rawWidth: 1200,
    heavyBytes: 100_000,
    rawBytes: 400_000,
  },
};

/**
 * O veredito.
 *
 * A DIMENSAO E O SINAL PRIMARIO porque e o unico que sempre chega: qualquer
 * endereco carregado num `<img>` entrega `naturalWidth`, sem CORS no caminho.
 * O PESO entra quando o navegador deixa ler, e so pode AGRAVAR o veredito —
 * nunca aliviar. Uma foto de 4000 px cujo peso nao foi legivel continua sendo
 * uma foto de 4000 px, e o silencio do servidor sobre os bytes nao a absolve.
 */
export function adviseImage(
  usage: ImageUsage,
  measurement: ImageMeasurement,
): ImageAdvice {
  const profile = PROFILES[usage];
  const { width, bytes } = measurement;

  let level: ImageAdviceLevel = 'ok';
  if (width > profile.heavyWidth) level = 'heavy';
  if (width > profile.rawWidth) level = 'raw';

  if (bytes !== null) {
    if (bytes > profile.heavyBytes && level === 'ok') level = 'heavy';
    if (bytes > profile.rawBytes) level = 'raw';
  }

  return {
    level,
    shownWidth: profile.shownWidth,
    idealWidth: profile.idealWidth,
    slow4gSeconds: bytes === null ? null : estimateSlow4gSeconds(bytes),
  };
}

/**
 * Espera estimada numa 4G lenta.
 *
 * Abaixo de dez segundos a casa decimal ainda informa ("1,5 s" e diferente de
 * "1 s"); acima dela ninguem le decimo de segundo, so o tamanho do problema.
 */
export function estimateSlow4gSeconds(bytes: number): number {
  const seconds = bytes / SLOW_4G_BYTES_PER_SECOND;
  return seconds < 10 ? Math.round(seconds * 10) / 10 : Math.round(seconds);
}

/**
 * Peso em MB/kB DECIMAIS, e nao em KiB.
 *
 * E o mesmo criterio que o gerenciador de arquivos e o proprio celular do dono
 * mostram. Casar com o que ele ja viu na galeria vale mais do que a precisao
 * binaria: o aviso precisa bater com a realidade dele, nao com a do disco.
 */
export function formatImageBytes(bytes: number, locale = 'pt-BR'): string {
  if (bytes >= 1_000_000) {
    const mb = new Intl.NumberFormat(locale, {
      maximumFractionDigits: 1,
    }).format(bytes / 1_000_000);
    return `${mb} MB`;
  }
  const kb = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 0,
  }).format(bytes / 1000);
  return `${kb} kB`;
}
