/**
 * Impressao digital da CONFIGURACAO PUBLICA embutida no artefato do admin.
 *
 * POR QUE ISTO EXISTE. Ate 07/08/2026 o `dist/version.json` dos dois frontends
 * respondia apenas `{service, commit, builtAt}`. Isso identifica o CODIGO, e
 * so. Mas nenhum dos dois le configuracao em runtime: `VITE_API_URL`,
 * `VITE_REALTIME_URL` e a CSP derivada delas sao resolvidas em tempo de BUILD e
 * congeladas dentro do bundle. Consequencia medida: trocar `VITE_API_URL` no
 * painel da Railway sem disparar rebuild deixa o artefato antigo no ar
 * chamando o endereco antigo — e o `/version.json` responde o MESMO commit,
 * porque o commit realmente nao mudou. O sintoma ("o app fala com a API
 * errada") nao tem nenhuma pergunta que o distinga de "esta tudo certo".
 *
 * O carimbo fecha essa cegueira: com o fingerprint, "mesmo commit + fingerprint
 * diferente" significa exatamente "alguem mudou config e rebuildou", e "config
 * mudou no painel + fingerprint igual" significa "o rebuild NAO aconteceu".
 *
 * NAO E SEGREDO, E NAO PODE VIRAR UM. So entram chaves `VITE_*` — que por
 * definicao ja viajam dentro do bundle para o navegador de qualquer visitante —
 * e a CSP resolvida, que viaja no `<meta>` do HTML. O valor nunca e emitido:
 * sai um hash truncado. E `sk.`/`tk.` (credencial de servidor da Mapbox, que
 * mora no mesmo painel e tem nome parecido com a publica) faz a funcao LANCAR,
 * nao hashear — porque um segredo que chegou ate aqui ja e um bug de
 * configuracao, e falhar o build e a ultima hora em que ele ainda e reversivel.
 *
 * DUPLICADO, NAO COMPARTILHADO. `apps/menu/public-config-fingerprint.mjs` e o
 * gemeo desta funcao. Os dois apps nao compartilham dependencia por decisao
 * registrada no cabecalho de `apps/menu/vite.config.ts`, e um pacote de
 * workspace so para 30 linhas custaria mais que a duplicacao — alem de
 * adicionar `scripts/**` ou `packages/**` ao gatilho de deploy da loja publica.
 * O que impede os dois de divergirem em silencio e um teste que alimenta as
 * DUAS implementacoes com a mesma entrada e exige a mesma saida
 * (`public-config-fingerprint.test.mjs`).
 */
import { createHash } from "node:crypto";

/**
 * As variaveis de build que decidem COM QUEM o admin fala e para onde ele
 * aponta o cliente.
 *
 * QUEM MANTEM ESTA LISTA E UM TESTE, NAO A MEMORIA DE QUEM EDITA. A versao
 * original desta lista trazia so as tres que montam `connect-src` e afirmava,
 * no comentario, que por isso ela "nao tem como ficar fora de sincronia" — e
 * ja nascia errada: `VITE_STOREFRONT_ORIGIN` (lida em
 * `components/settings/StorefrontPanel.tsx` para montar o link publico da loja)
 * ficava de fora, entao trocar o dominio da loja e rebuildar produzia
 * fingerprint IDENTICO. O carimbo respondia "nada mudou" exatamente no estado
 * que ele existe para tornar perguntavel.
 *
 * O criterio nao e "o que alimenta a CSP": e TODA configuracao publica
 * congelada no bundle. `public-config-fingerprint.test.mjs` varre
 * `apps/web/src/**` atras de `import.meta.env.VITE_*` e exige que cada chave
 * encontrada esteja aqui (e vice-versa) — a proxima variavel nasce dentro do
 * carimbo ou derruba a suite.
 */
export const WEB_PUBLIC_CONFIG_KEYS = Object.freeze([
  "VITE_API_URL",
  "VITE_REALTIME_URL",
  "VITE_SOCKET_URL",
  "VITE_STOREFRONT_ORIGIN",
  // Amostragem da medicao de campo (LCP/INP/CLS). Nasce vazia = desligada; e
  // configuracao publica que muda o artefato, entao entra no carimbo.
  "VITE_RUM_SAMPLE_RATE",
]);

/** Nome da entrada derivada que carrega a politica resolvida. */
export const CONTENT_SECURITY_POLICY_INPUT = "contentSecurityPolicy";

const PUBLIC_INPUT_NAME = /^(?:VITE_[A-Z0-9_]+|contentSecurityPolicy)$/;
const SERVER_CREDENTIAL_PREFIX = /^(?:sk|tk)\./;
const FINGERPRINT_HEX_LENGTH = 16;

/** Formato do carimbo publicado. Gate e sonda validam contra este padrao. */
export const PUBLIC_CONFIG_FINGERPRINT_PATTERN = /^sha256:[0-9a-f]{16}$/;

/**
 * @param {Record<string, string | null | undefined>} inputs
 * @returns {string} `sha256:<16 hex>`
 */
export function publicConfigFingerprint(inputs) {
  const entries = Object.entries(inputs ?? {});
  if (entries.length === 0) {
    throw new Error(
      "PUBLIC_CONFIG_FINGERPRINT_EMPTY: um carimbo sobre conjunto vazio seria constante e nao provaria nada.",
    );
  }

  // Ordem canonica: a mesma configuracao precisa dar o mesmo hash independente
  // da ordem em que o chamador montou o objeto.
  const canonical = entries
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([name, value]) => {
      if (!PUBLIC_INPUT_NAME.test(name)) {
        throw new Error(
          `PUBLIC_CONFIG_FINGERPRINT_INPUT_NOT_PUBLIC:${name} — so entram VITE_* e ${CONTENT_SECURITY_POLICY_INPUT}.`,
        );
      }
      if (value !== undefined && value !== null && typeof value !== "string") {
        throw new Error(
          `PUBLIC_CONFIG_FINGERPRINT_INPUT_NOT_STRING:${name}:${typeof value}`,
        );
      }
      if (typeof value === "string" && SERVER_CREDENTIAL_PREFIX.test(value)) {
        throw new Error(
          `PUBLIC_CONFIG_FINGERPRINT_INPUT_IS_SERVER_CREDENTIAL:${name} — ` +
            "um token `sk.`/`tk.` nao pode ser publicado nem carimbado; troque pela credencial publica na origem.",
        );
      }
      // Ausente e vazio sao a MESMA coisa em configuracao de build: os dois
      // significam "nao configurado" e o Vite entrega os dois como `''`.
      // Colapsar evita um falso "a config mudou" quando ninguem mudou nada.
      return [
        name,
        value === undefined || value === null || value === "" ? null : value,
      ];
    });

  return `sha256:${createHash("sha256")
    .update(JSON.stringify(canonical), "utf8")
    .digest("hex")
    .slice(0, FINGERPRINT_HEX_LENGTH)}`;
}

/**
 * Monta o objeto de entrada a partir de um `env` do Vite mais a CSP resolvida.
 * As chaves ausentes entram como `null` de propósito: assim REMOVER uma
 * variavel e uma mudanca de fingerprint, e nao um silencio.
 *
 * @param {Record<string, string>} env
 * @param {readonly string[]} keys
 * @param {string} contentSecurityPolicy
 */
export function publicConfigInputs(env, keys, contentSecurityPolicy) {
  /** @type {Record<string, string | null>} */
  const inputs = { [CONTENT_SECURITY_POLICY_INPUT]: contentSecurityPolicy };
  for (const key of keys) inputs[key] = env?.[key] ?? null;
  return inputs;
}
