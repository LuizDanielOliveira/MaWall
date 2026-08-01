/**
 * SUGESTAO de endereco estruturado a partir da linha livre da entrega.
 *
 * O parceiro exige rua, numero, cidade, UF e CEP em campos separados; a
 * `DeliveryOrder` guarda uma linha so ("Rua das Flores, 100 - Centro, Sao
 * Paulo - SP, 01234-567"). Alguem tem de separar.
 *
 * A REGRA QUE MANDA AQUI: isto sugere, nao decide. O que sai daqui cai em
 * campos EDITAVEIS que o operador precisa salvar com um clique — e o clique e
 * a confirmacao humana. Nada disto vai para o parceiro sem passar por ele.
 * Por isso cada extracao abaixo so acontece quando e inequivoca, e desiste
 * (devolve null) na duvida: um CEP errado silenciosamente preenchido e pior
 * que um campo vazio, porque o campo vazio o operador enxerga.
 *
 * E por isso tambem que a cidade nao e "o que sobrou": ela so e extraida
 * quando esta ancorada na UF, o unico token do endereco brasileiro que da para
 * reconhecer com certeza.
 */

/** UFs brasileiras — lista fechada, igual a do backend. */
const BRAZIL_STATES = [
  "AC",
  "AL",
  "AM",
  "AP",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MG",
  "MS",
  "MT",
  "PA",
  "PB",
  "PE",
  "PI",
  "PR",
  "RJ",
  "RN",
  "RO",
  "RR",
  "RS",
  "SC",
  "SE",
  "SP",
  "TO",
];

/**
 * A UF precisa estar em MAIUSCULAS e isolada de letras.
 *
 * Sem o cuidado com maiusculas, "se" de "Rua se..." e "pa" de "Lapa" virariam
 * estado. As bordas usam classe de letras acentuadas em vez de `\b` porque
 * `\b` considera "ç" e "ã" separadores — "Maranhão SP" e o caso simples, mas
 * "SÃO" quebraria a borda no meio da palavra.
 */
const STATE_RE = new RegExp(
  `(?<![A-Za-zÀ-ÿ])(${BRAZIL_STATES.join("|")})(?![A-Za-zÀ-ÿ])`,
  "g",
);

/** CEP: 5 digitos + 3, com ou sem hifen, isolado de outros digitos. */
const POSTAL_RE = /(?<!\d)(\d{5})-?(\d{3})(?!\d)/;

/** "100", "100A", "S/N" — numero de porta, incluindo o "sem numero" real. */
const NUMBER_TOKEN = String.raw`(\d+\s?[A-Za-z]?|[Ss]\/?[Nn]º?)`;

/**
 * Rua e numero separados por VIRGULA — a forma que o nosso geocoder produz.
 *
 * Vem primeiro de proposito. A virgula e a unica separacao explicita entre via
 * e porta; sem ela, "Rua 25 de Marco 100" faria qualquer regra por espaco
 * parar no "25" e mandar o entregador para o numero errado da rua certa.
 */
const STREET_WITH_COMMA_RE = new RegExp(
  `^([^,]+?),\\s*${NUMBER_TOKEN}(?=$|[,\\s-])`,
);

/**
 * Rua e numero separados por ESPACO ("Av. Paulista 1000, Bela Vista").
 *
 * O prefixo e preguicoso e o numero precisa ser seguido de virgula, hifen ou
 * fim: isso obriga a regra a pegar o ULTIMO numero do trecho, que e a porta —
 * "Rua 25 de Marco 100, Centro" resolve como "Rua 25 de Marco" + "100".
 */
const STREET_WITH_SPACE_RE = new RegExp(
  `^(.+?)\\s+${NUMBER_TOKEN}\\s*(?:[,-]|$)`,
);

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

/** Sobrou pontuacao de separador nas pontas? Ela nao e parte do nome. */
function trimSeparators(value) {
  return clean(value)
    .replace(/^[\s,\-–—/]+/, "")
    .replace(/[\s,\-–—/]+$/, "");
}

/**
 * CEP em 8 digitos, ou null.
 *
 * Sete ou nove digitos nao sao "quase certo": sao invalidos, e o backend
 * recusa exatamente assim. Repetir a regra aqui existe para a tela nao
 * preencher um campo que ela sabe que sera rejeitado.
 */
export function extractPostalCode(addressLine) {
  const match = POSTAL_RE.exec(clean(addressLine));
  return match ? `${match[1]}${match[2]}` : null;
}

/** A UF, quando ela aparece isolada e em maiusculas. */
export function extractState(addressLine) {
  const matches = [...clean(addressLine).matchAll(STATE_RE)];
  // A ULTIMA ocorrencia: o endereco brasileiro termina em "Cidade - UF", e uma
  // rua chamada "Rua PR" no comeco da linha nao pode vencer o estado real.
  return matches.length > 0 ? matches[matches.length - 1][1] : null;
}

/** Rua e numero, quando a linha permite separa-los sem chutar. */
export function extractStreetAndNumber(addressLine) {
  // O CEP sai antes: ele tem digitos e competiria com o numero da porta.
  const line = trimSeparators(clean(addressLine).replace(POSTAL_RE, " "));
  if (!line) return { street: null, number: null };
  const head = line.split(",").slice(0, 2).join(",");
  const match =
    STREET_WITH_COMMA_RE.exec(head) ?? STREET_WITH_SPACE_RE.exec(head);
  if (!match) {
    // Sem numero reconhecivel a rua ainda vale: o primeiro trecho e a via, e o
    // operador so precisa digitar a porta. Devolver nada obrigaria a redigitar
    // o que ja esta na tela.
    const street = trimSeparators(line.split(",")[0]);
    return { street: street || null, number: null };
  }
  const number = clean(match[2]).replace(/\s+/g, "").toUpperCase();
  return {
    street: trimSeparators(match[1]) || null,
    // "s/n", "SN", "s/nº" sao a mesma coisa e viram a forma canonica.
    number: /^S\/?Nº?$/.test(number) ? "S/N" : number,
  };
}

/**
 * A cidade, ancorada na UF.
 *
 * So existe cidade reconhecivel quando ha UF: "Sao Paulo - SP" da "Sao Paulo",
 * e "..., Sao Paulo, SP" da o trecho anterior. Sem UF nao ha ancora e a funcao
 * desiste — chutar "o penultimo trecho" transformaria bairro em cidade na
 * metade dos enderecos.
 */
export function extractCity(addressLine) {
  const line = clean(addressLine).replace(POSTAL_RE, " ");
  const matches = [...line.matchAll(STATE_RE)];
  if (matches.length === 0) return null;
  const at = matches[matches.length - 1].index ?? 0;
  const before = line.slice(0, at);
  const segments = before.split(",");
  const inline = trimSeparators(segments[segments.length - 1]);
  if (inline) return inline;
  // A UF abriu o proprio trecho (", SP"): a cidade e o trecho anterior.
  const previous =
    segments.length > 1 ? trimSeparators(segments[segments.length - 2]) : "";
  return previous || null;
}

/**
 * A sugestao completa, SEM sobrescrever o que ja foi salvo.
 *
 * O rascunho gravado vence sempre: ele passou pelo operador uma vez, e uma
 * releitura da linha livre nao pode desfazer a correcao que ele fez a mao.
 */
export function suggestExternalOrderAddress(addressLine, draft) {
  const current = draft ?? {};
  const parsed = extractStreetAndNumber(addressLine);
  return {
    street: clean(current.street) || parsed.street || "",
    number: clean(current.number) || parsed.number || "",
    complement: clean(current.complement),
    district: clean(current.district),
    city: clean(current.city) || extractCity(addressLine) || "",
    state: clean(current.state) || extractState(addressLine) || "",
    postalCode:
      clean(current.postalCode) || extractPostalCode(addressLine) || "",
    phone: clean(current.phone),
  };
}

/**
 * Telefone em digitos -> forma legivel.
 *
 * O campo guarda digitos (55 + DDD + numero) porque e assim que o parceiro
 * cobra `CountryCode`/`AreaCode` separados; mostrar "5511999990000" na tela
 * faria o operador achar que o dado esta corrompido.
 */
export function formatBrazilPhone(value) {
  const digits = clean(value).replace(/\D+/g, "");
  const local =
    digits.length > 11 && digits.startsWith("55") ? digits.slice(2) : digits;
  if (local.length === 11) {
    return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  }
  if (local.length === 10) {
    return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  }
  // Tamanho que nao e telefone brasileiro sai CRU: mascarar um numero errado
  // esconderia justamente o que o operador precisa ver para corrigir.
  return clean(value);
}
