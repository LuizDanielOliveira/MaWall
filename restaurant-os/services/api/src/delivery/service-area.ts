/**
 * A ÁREA ATENDIDA: o endereço é da SUA cidade, ou não é endereço.
 *
 * RECLAMAÇÃO DO DONO, 18/09/2026, e ela está certa: "quando coloco um endereço
 * ele pega o endereço do Brasil inteiro! NÃO PODE... eu estou em Sorocaba,
 * tudo que eu pesquisar TEM QUE SER EM SOROCABA".
 *
 * O QUE O SISTEMA FAZIA. Dois caminhos, os dois nacionais:
 *  - `geocoding-provider.ts` mandava `country=br` e mais nada: sem proximidade,
 *    sem caixa, sem tipo. O palpite único da Mapbox virava coordenada gravada.
 *  - `address-search.service.ts` mandava `proximity` — que ORDENA e não FILTRA.
 *    A Mapbox continua livre para devolver cinco linhas no Tocantins se nada
 *    perto casar com o texto. E a reserva ia com `bounded: '0'`, o que torna a
 *    caixa uma sugestão.
 *
 * POR QUE A REGRA É O NOME DA CIDADE, e não um raio em quilômetros. O dono
 * escolheu assim em 18/09, depois de eu colocar as duas opções na mesa: um
 * raio de 10 km em Sorocaba pega pedaço de Votorantim e de Itu, que são outras
 * cidades — o raio responde "está perto", e a pergunta dele é "é aqui". Cidade
 * é um fato administrativo, não uma distância: o CEP devolve município e UF
 * estruturados, a Mapbox devolve o contexto, e comparar nome com nome não
 * depende de nenhuma geometria dar certo.
 *
 * O ESTADO ENTRA JUNTO, SEMPRE. "Santa Rita", "Bom Jesus" e dezenas de outros
 * nomes existem em vários estados brasileiros. Cidade sem UF é um nome
 * ambíguo; a chave é o par.
 *
 * TRÊS RESPOSTAS, E NÃO DUAS. Um candidato pode ser:
 *  - `dentro`  — a cidade dele é uma das atendidas;
 *  - `fora`    — a cidade dele é OUTRA, e isso é sabido;
 *  - `incerto` — o provedor não disse a cidade.
 * O `incerto` existe porque esconder o que não se sabe é o mesmo defeito, de
 * cabeça para baixo: some da tela um endereço que talvez fosse o certo, sem
 * dizer por quê. `fora` sai da lista; `incerto` fica, marcado, e quem decide é
 * o operador — que conhece a rua e o sistema não.
 */

/** Uma cidade atendida. O par nome+UF é a identidade; só o nome é ambíguo. */
export interface ServiceCity {
  name: string;
  state: string;
}

export interface ServiceArea {
  /**
   * As cidades que esta filial atende. A primeira é a da própria loja; as
   * outras são as que o dono acrescentou à mão.
   *
   * VAZIO SIGNIFICA "AINDA NÃO SEI", E NÃO "ATENDO TUDO". Quem recebe uma área
   * vazia não pode filtrar — filtrar contra uma lista vazia recusaria o mundo
   * inteiro, inclusive a rua ao lado da loja. Ver `hasServiceArea`.
   */
  cities: ServiceCity[];
}

export const EMPTY_SERVICE_AREA: ServiceArea = { cities: [] };

/** Sem acento, sem caixa, sem espaço dobrado — é o que a pessoa digita. */
function fold(value: unknown): string {
  return typeof value === 'string'
    ? value
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase()
    : '';
}

/**
 * A chave de uma cidade: nome dobrado + UF dobrada.
 *
 * A UF é normalizada para duas letras quando vem por extenso, porque os
 * provedores discordam: o ViaCEP devolve "SP", a Mapbox devolve "São Paulo" no
 * contexto de região, e o Nominatim devolve "State of São Paulo". Sem esta
 * conversão, a mesma cidade teria três chaves e o filtro recusaria o endereço
 * certo — que é pior do que não filtrar, porque parece que o endereço não
 * existe.
 */
export function cityKey(name: unknown, state: unknown): string {
  return `${fold(name)}|${normalizeState(state)}`;
}

const UF_POR_NOME = new Map<string, string>([
  ['acre', 'ac'],
  ['alagoas', 'al'],
  ['amapa', 'ap'],
  ['amazonas', 'am'],
  ['bahia', 'ba'],
  ['ceara', 'ce'],
  ['distrito federal', 'df'],
  ['espirito santo', 'es'],
  ['goias', 'go'],
  ['maranhao', 'ma'],
  ['mato grosso', 'mt'],
  ['mato grosso do sul', 'ms'],
  ['minas gerais', 'mg'],
  ['para', 'pa'],
  ['paraiba', 'pb'],
  ['parana', 'pr'],
  ['pernambuco', 'pe'],
  ['piaui', 'pi'],
  ['rio de janeiro', 'rj'],
  ['rio grande do norte', 'rn'],
  ['rio grande do sul', 'rs'],
  ['rondonia', 'ro'],
  ['roraima', 'rr'],
  ['santa catarina', 'sc'],
  ['sao paulo', 'sp'],
  ['sergipe', 'se'],
  ['tocantins', 'to'],
]);

/** "SP", "São Paulo" e "State of São Paulo" têm de virar a mesma coisa. */
export function normalizeState(raw: unknown): string {
  const texto = fold(raw).replace(/^state of /, '');
  if (texto.length === 0) return '';
  if (texto.length === 2) return texto;
  return UF_POR_NOME.get(texto) ?? texto;
}

/** Lê a área atendida de dentro do `deliveryConfig`, com defaults seguros. */
export function normalizeServiceArea(raw: unknown): ServiceArea {
  const bruto = (raw ?? {}) as { cities?: unknown };
  const lista = Array.isArray(bruto.cities) ? bruto.cities : [];
  const vistas = new Set<string>();
  const cities: ServiceCity[] = [];
  for (const item of lista) {
    const cidade = item as { name?: unknown; state?: unknown };
    const name = typeof cidade?.name === 'string' ? cidade.name.trim() : '';
    const state = normalizeState(cidade?.state).toUpperCase();
    // Cidade sem UF nao entra: o par e a identidade, e meia identidade
    // recusaria a cidade certa de outro estado ou aceitaria a homonima.
    if (name.length === 0 || state.length !== 2) continue;
    const chave = cityKey(name, state);
    if (vistas.has(chave)) continue;
    vistas.add(chave);
    cities.push({ name, state });
  }
  return { cities };
}

/**
 * Esta filial já sabe que cidade atende?
 *
 * Enquanto não souber, NINGUÉM FILTRA. Uma área vazia com filtro ligado
 * recusaria todo endereço do planeta, inclusive a casa em frente à loja — e o
 * operador veria "nada encontrado" sem nenhuma pista do porquê. Antes de
 * saber, a busca continua como estava, e a tela pede ao dono que confirme a
 * cidade.
 */
export function hasServiceArea(area: ServiceArea | null | undefined): boolean {
  return Boolean(area && area.cities.length > 0);
}

export type ServiceAreaVerdict = 'dentro' | 'fora' | 'incerto';

/** Onde este endereço cai em relação à área atendida. */
export function classifyAddress(
  candidate: { city?: string | null; state?: string | null },
  area: ServiceArea | null | undefined,
): ServiceAreaVerdict {
  if (!hasServiceArea(area)) return 'dentro';
  const cidade = typeof candidate?.city === 'string' ? candidate.city : '';
  const uf = normalizeState(candidate?.state);
  // Sem cidade OU sem UF o par nao existe, e um par pela metade nao decide
  // nada: "Sorocaba" sem estado poderia ser a de SP ou qualquer homonima.
  if (fold(cidade).length === 0 || uf.length === 0) return 'incerto';
  const chave = cityKey(cidade, uf);
  return (area as ServiceArea).cities.some(
    (c) => cityKey(c.name, c.state) === chave,
  )
    ? 'dentro'
    : 'fora';
}

export interface SiftedAddresses<T> {
  /** O que o operador vê como opção normal. */
  dentro: T[];
  /** O que fica na lista, marcado: o provedor não disse a cidade. */
  incertos: T[];
  /** Quantos foram descartados por serem de OUTRA cidade, sabidamente. */
  descartados: number;
  /** As cidades descartadas, para a tela poder nomeá-las. */
  cidadesDescartadas: string[];
}

/**
 * Peneira a lista de candidatos contra a área atendida.
 *
 * O NÚMERO DE DESCARTADOS SAI JUNTO, e ele não é estatística: é o que a tela
 * usa para dizer "descartei 4 resultados de outras cidades" em vez de mostrar
 * uma lista curta sem explicação. Uma busca que encolhe sozinha, calada, faz o
 * operador digitar de novo achando que errou.
 */
export function siftAddresses<
  T extends { city?: string | null; state?: string | null },
>(
  candidates: readonly T[],
  area: ServiceArea | null | undefined,
): SiftedAddresses<T> {
  const dentro: T[] = [];
  const incertos: T[] = [];
  const cidadesDescartadas: string[] = [];
  let descartados = 0;
  for (const candidato of candidates ?? []) {
    switch (classifyAddress(candidato, area)) {
      case 'dentro':
        dentro.push(candidato);
        break;
      case 'incerto':
        incertos.push(candidato);
        break;
      default: {
        descartados += 1;
        const nome =
          typeof candidato?.city === 'string' &&
          candidato.city.trim().length > 0
            ? candidato.city.trim()
            : '';
        if (nome.length > 0 && !cidadesDescartadas.includes(nome))
          cidadesDescartadas.push(nome);
      }
    }
  }
  return { dentro, incertos, descartados, cidadesDescartadas };
}

/**
 * A caixa geográfica em volta da loja, para o provedor já vir mais limpo.
 *
 * ELA NÃO É A REGRA, É ECONOMIA. A regra é a cidade, decidida acima, sobre o
 * que o provedor respondeu. A caixa serve para a Mapbox não gastar as cinco
 * linhas da resposta com Manaus, e para o Nominatim ter o que limitar — mas um
 * provedor pode ignorá-la, e por isso ela nunca é a última palavra. Quem tem a
 * última palavra é `classifyAddress`, no nosso lado.
 *
 * O raio vem do que a loja já configurou em Entrega, com uma folga: a caixa
 * precisa CABER a cidade inteira, e o raio de entrega costuma ser menor que
 * ela. Apertar a caixa no raio esconderia o bairro distante da própria cidade.
 */
export function boundingBox(
  origin: { lat: number; lng: number },
  radiusKm: number,
): { minLng: number; minLat: number; maxLng: number; maxLat: number } | null {
  if (
    !Number.isFinite(origin?.lat) ||
    !Number.isFinite(origin?.lng) ||
    !Number.isFinite(radiusKm) ||
    radiusKm <= 0
  )
    return null;
  const grausLat = radiusKm / 111.32;
  const cos = Math.cos((origin.lat * Math.PI) / 180);
  // Perto do polo o cosseno tende a zero e a caixa explodiria em longitude.
  // O piso de 0,1 limita o exagero sem inventar precisao que nao existe.
  const grausLng = radiusKm / (111.32 * Math.max(0.1, Math.abs(cos)));
  return {
    minLng: clampLng(origin.lng - grausLng),
    minLat: clampLat(origin.lat - grausLat),
    maxLng: clampLng(origin.lng + grausLng),
    maxLat: clampLat(origin.lat + grausLat),
  };
}

function clampLat(v: number): number {
  return Math.max(-90, Math.min(90, Math.round(v * 1e6) / 1e6));
}
function clampLng(v: number): number {
  return Math.max(-180, Math.min(180, Math.round(v * 1e6) / 1e6));
}

/**
 * A folga da caixa sobre o raio de entrega.
 *
 * Três vezes o raio, com piso de 25 km: Sorocaba tem uns 25 km de ponta a
 * ponta e o raio de entrega típico é 10. Sem a folga, um bairro da própria
 * cidade a 14 km da loja ficaria fora da caixa e o provedor nem o ofereceria —
 * e aí o filtro de cidade nunca teria a chance de aprová-lo.
 */
export function boxRadiusKm(deliveryMaxKm: number): number {
  const base =
    Number.isFinite(deliveryMaxKm) && deliveryMaxKm > 0 ? deliveryMaxKm : 10;
  return Math.max(25, base * 3);
}

/**
 * A parte da chave de cache que representa a área.
 *
 * SEM ISTO, A FILIAL A RECEBE O RESULTADO QUE A FILIAL B PEDIU. O cache do
 * geocodificador é um Map de instância num provider singleton do Nest, com
 * chave `pais:texto`. No dia em que a resposta passar a depender da cidade
 * atendida, duas filiais com o mesmo texto compartilham a primeira resposta —
 * e a segunda recebe endereço da cidade da primeira. É vazamento entre
 * inquilinos, não é imprecisão.
 */
export function serviceAreaCacheKey(
  area: ServiceArea | null | undefined,
): string {
  if (!hasServiceArea(area)) return 'sem-area';
  return (area as ServiceArea).cities
    .map((c) => cityKey(c.name, c.state))
    .sort()
    .join(',');
}

/**
 * A cidade da LOJA vira a área atendida, sem o dono digitar nada.
 *
 * Marcar o ponto da loja já diz em que município ela está, e é esse município
 * que a busca do endereço do cliente passa a exigir. O dono continua podendo
 * corrigir e acrescentar cidades vizinhas — o que deixa de existir é a loja com
 * endereço e sem área nenhuma, que é o estado em que a busca ficava nacional.
 *
 * DUAS RECUSAS DELIBERADAS:
 *  - provedor que não devolveu cidade NÃO apaga a área que já existia. Um
 *    silêncio do geocodificador não pode desfazer uma regra que o dono já tinha;
 *  - a cidade da loja entra na FRENTE, e as que o dono acrescentou ficam. Trocar
 *    o endereço da loja não pode apagar a lista de cidades vizinhas que ele
 *    montou à mão.
 */
export function serviceAreaFromPlace(
  place: { city?: string | null; state?: string | null },
  atual: ServiceArea | null | undefined,
): ServiceArea {
  const base = normalizeServiceArea(atual ?? EMPTY_SERVICE_AREA);
  const name = typeof place?.city === 'string' ? place.city.trim() : '';
  const state = normalizeState(place?.state).toUpperCase();
  if (name.length === 0 || state.length !== 2) return base;
  const chave = cityKey(name, state);
  return normalizeServiceArea({
    cities: [
      { name, state },
      ...base.cities.filter((c) => cityKey(c.name, c.state) !== chave),
    ],
  });
}
