import {
  formatDateTime as formatCanonicalDateTime,
  parseExplicitInstant,
} from "@restaurant-os/money-core";

/**
 * O INSTANTE DA PLATAFORMA, EM UTC E COM O FUSO ESCRITO (23/11/2026).
 *
 * A plataforma mostra instantes em UTC e diz isso na tela ("30/11/2026, 11:49
 * UTC"), porque o operador atende clientes em fusos diferentes.
 *
 * O formato era `{ dateStyle, timeStyle, timeZoneName }`, e o `Intl` RECUSA
 * essa mistura: `dateStyle`/`timeStyle` nao aceitam nenhum componente avulso
 * ao lado, e `timeZoneName` e um. O construtor lanca `TypeError` em todo
 * navegador. Onde nao havia `try`, a tela inteira caia: provisionar um
 * cliente criava a conta e derrubava a pagina no recibo do convite, e a aba
 * Mensalidade caia ao listar uma fatura paga. Onde havia `try`, a data nunca
 * aparecia.
 *
 * Por isso os componentes vao escritos um a um, com o fuso entre eles.
 */
const PLATFORM_UTC_DATE_TIME: Intl.DateTimeFormatOptions = {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZoneName: "short",
};

export function formatPlatformUtcDateTime(
  value: string,
  locale: string,
  options: { seconds?: boolean } = {},
): string {
  return formatCanonicalDateTime(
    parseExplicitInstant(value),
    { locale, timeZone: "UTC" },
    options.seconds
      ? { ...PLATFORM_UTC_DATE_TIME, second: "2-digit" }
      : PLATFORM_UTC_DATE_TIME,
  );
}
