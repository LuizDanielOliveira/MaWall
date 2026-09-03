/**
 * Impressao digital da CONFIGURACAO PUBLICA embutida no artefato da loja.
 *
 * Gemeo de `apps/web/src/lib/public-config-fingerprint.mjs` — mesmo algoritmo,
 * outra lista de chaves. Leia o cabecalho de la para o porque; o resumo e: os
 * dois frontends resolvem `VITE_*` em tempo de BUILD e congelam o resultado no
 * bundle, entao trocar a variavel no painel da Railway sem rebuild deixa o
 * artefato antigo no ar servindo a config antiga, com o MESMO commit no
 * `/version.json`. Sem este carimbo nao existe pergunta que distinga esse
 * estado de "esta tudo certo".
 *
 * Na loja publica a aposta e maior que no admin: aqui nao ha sessao, nao ha
 * login e o unico endereco que o cliente anonimo alcanca e o que foi compilado
 * dentro do bundle. Uma `VITE_API_URL` velha nao mostra erro de permissao —
 * mostra "falha de rede" para quem esta com fome.
 *
 * MORA NA RAIZ DO APP, NAO EM `src/`, de proposito: `src` e o grafo que vai
 * para o navegador, e este modulo importa `node:crypto`. O `tsconfig.json`
 * inclui apenas `src`, entao um arquivo aqui nao entra no typecheck do bundle
 * nem tem como ser importado por engano por uma tela.
 *
 * DUPLICADO, NAO COMPARTILHADO: ver o cabecalho de `vite.config.ts`. O que
 * impede a divergencia silenciosa e um teste que alimenta as DUAS
 * implementacoes com a mesma entrada e exige a mesma saida.
 */
import { createHash } from "node:crypto";

/**
 * O que decide o comportamento publico da loja: com qual API ela fala e com
 * qual credencial publica ela desenha o mapa de confirmacao do pino.
 *
 * Como no admin, quem mantem esta lista e a varredura de
 * `apps/web/src/lib/public-config-fingerprint.test.mjs`: toda
 * `import.meta.env.VITE_*` consumida em `apps/menu/src/**` precisa estar
 * declarada aqui, e toda chave declarada precisa ser consumida.
 */
export const MENU_PUBLIC_CONFIG_KEYS = Object.freeze([
  "VITE_API_URL",
  "VITE_MAPBOX_PUBLIC_TOKEN",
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
