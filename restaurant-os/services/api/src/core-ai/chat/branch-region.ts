/**
 * A CIDADE DA FILIAL, E SO ELA (decisao do dono de 12/10/2026).
 *
 * "Onde comprar", "concorrencia na regiao" e "analise meu local" so fazem
 * sentido com o lugar do restaurante. A filial guarda o endereco como texto
 * livre (`Branch.addressLabel`, o que a pessoa digitou em Configuracoes), e a
 * camada de privacidade corta endereco, bairro e coordenadas de tudo que vai
 * para a IA (`ai-privacy.ts`). Daqui sai so o grao grosso: a cidade e a UF.
 * Rua, numero, bairro e CEP nunca saem, e quando o texto nao deixa claro qual
 * parte e a cidade, nao sai nada: a resposta fica sem regiao, nunca com a
 * regiao errada.
 *
 * Formas reconhecidas (separadas por virgula):
 *   "Avenida Paulista, Sao Paulo"                  -> Sao Paulo
 *   "Rua das Flores, 111, Curitiba - PR"           -> Curitiba, PR
 *   "Rua X, 111 - Centro, Belo Horizonte - MG, 30130-000, Brasil"
 *                                                  -> Belo Horizonte, MG
 *   "Rua das Flores, 111, Recife, PE"              -> Recife, PE
 */

export type BranchRegion = Readonly<{
  /** A cidade, como a pessoa escreveu. */
  city: string;
  /** A UF em duas letras, quando o texto traz. */
  state: string | null;
  /** O nome do estado por extenso (para a busca), quando ha UF. */
  stateName: string | null;
}>;

const STATE_NAMES: Readonly<Record<string, string>> = {
  AC: 'Acre',
  AL: 'Alagoas',
  AP: 'Amapá',
  AM: 'Amazonas',
  BA: 'Bahia',
  CE: 'Ceará',
  DF: 'Distrito Federal',
  ES: 'Espírito Santo',
  GO: 'Goiás',
  MA: 'Maranhão',
  MT: 'Mato Grosso',
  MS: 'Mato Grosso do Sul',
  MG: 'Minas Gerais',
  PA: 'Pará',
  PB: 'Paraíba',
  PR: 'Paraná',
  PE: 'Pernambuco',
  PI: 'Piauí',
  RJ: 'Rio de Janeiro',
  RN: 'Rio Grande do Norte',
  RS: 'Rio Grande do Sul',
  RO: 'Rondônia',
  RR: 'Roraima',
  SC: 'Santa Catarina',
  SP: 'São Paulo',
  SE: 'Sergipe',
  TO: 'Tocantins',
};

/** Comeco de logradouro: isto e rua, nunca cidade. */
const STREET =
  /^(?:rua|r\.|avenida|av\.?|alameda|al\.|travessa|tv\.|estrada|estr\.|rodovia|rod\.|pra[cç]a|p[cç]a\.|largo|viela|beco|via|quadra|qd\.?|setor|bloco|conjunto|loteamento)(?:\s|$)/iu;
/**
 * Bairro que aparece sozinho no fim ("Rua A, 10, Centro"): com a mesma forma
 * de "Avenida Paulista, Sao Paulo", viraria a cidade "Centro". Os nomes que
 * sao bairro em qualquer cidade ficam de fora; os ambiguos (Jardim, Vila)
 * passam, porque tambem sao nome de cidade.
 */
const NEIGHBORHOOD =
  /^(?:centro(?:\s+hist[oó]rico)?|bairro(?:\s|$)|zona\s+(?:norte|sul|leste|oeste|central|rural))/iu;
const POSTAL_CODE = /^\d{5}-?\d{3}$/u;
const COUNTRY = /^(?:brasil|brazil)$/iu;
const CITY_WITH_STATE = /^(.+?)\s*[-–/]\s*([A-Za-z]{2})$/u;
const MAX_CITY_LENGTH = 60;

function stateCode(value: string): string | null {
  const code = value.trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(STATE_NAMES, code) ? code : null;
}

/** Um pedaco que pode ser nome de cidade: sem digito, sem cara de rua. */
function cityName(value: string): string | null {
  const name = value.replace(/\s+/gu, ' ').trim();
  if (!name || name.length > MAX_CITY_LENGTH) return null;
  if (/\d/u.test(name) || STREET.test(name) || NEIGHBORHOOD.test(name)) {
    return null;
  }
  return name;
}

function region(city: string, state: string | null): BranchRegion {
  return {
    city,
    state,
    stateName: state ? (STATE_NAMES[state] ?? null) : null,
  };
}

export function branchRegionFromAddress(
  label: string | null | undefined,
): BranchRegion | null {
  if (typeof label !== 'string') return null;
  const parts = label
    .split(',')
    .map((part) => part.trim())
    .filter(
      (part) =>
        part.length > 0 && !POSTAL_CODE.test(part) && !COUNTRY.test(part),
    );
  // Um pedaco so e o endereco inteiro numa linha: nao da para saber qual
  // parte e a cidade.
  if (parts.length < 2) return null;
  const last = parts[parts.length - 1];

  // "Curitiba - PR"
  const withState = CITY_WITH_STATE.exec(last);
  if (withState) {
    const state = stateCode(withState[2]);
    const city = cityName(withState[1]);
    if (state && city) return region(city, state);
  }

  // "Recife, PE": a UF sozinha no fim, a cidade logo antes.
  const lonelyState = stateCode(last);
  if (lonelyState && last.trim().length === 2) {
    const before = parts[parts.length - 2];
    // "111 - Centro, Recife, PE" ja caiu fora: aqui so o pedaco anterior.
    const city = cityName(before.split(/\s+[-–]\s+/u).pop() ?? before);
    return city ? region(city, lonelyState) : null;
  }

  const city = cityName(last);
  return city ? region(city, null) : null;
}

/** Como a cidade aparece para a IA e na busca: "Curitiba - PR". */
export function branchRegionLabel(value: BranchRegion): string {
  return value.state ? `${value.city} - ${value.state}` : value.city;
}
