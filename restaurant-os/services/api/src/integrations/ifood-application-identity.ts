/**
 * IDENTIDADE DA APLICACAO DO IFOOD — a borda que toca credencial.
 *
 * Aqui mora a UNICA leitura de `config.clientId` do caminho de uso indevido.
 * O que sai daqui e material de credencial e nao circula: quem viaja em
 * metrica, log, rota, tela ou linha de banco e sempre a impressao digital de
 * `ifoodApplicationRef(...)`, em `ifood-misuse-metrics.ts`.
 *
 * POR QUE ESTE ARQUIVO EXISTE, e nao um trecho dentro do nucleo. Ha um
 * contrato do front (`apps/web/src/lib/ifood-misuse-contract.test.mjs`) que
 * afirma, com todas as letras, que `ifood-misuse-metrics.ts` **nao pode ler
 * `clientId`** — nem a palavra pode aparecer no arquivo. Esse contrato existe
 * porque o nucleo e a peca pura que todo mundo importa e inspeciona; manter
 * credencial fora dele e o que impede um `clientId` de vazar para uma serie
 * Prometheus ou para o corpo de uma rota por descuido de quem editar depois.
 *
 * Entao a consolidacao (29/08/2026) parou UM ARQUIVO ANTES do nucleo: a regra
 * virou uma so, como devia, e a fronteira de credencial continua onde estava.
 *
 * 29/08/2026 — O QUE ESTA FUNCAO RESOLVEU. Ela existia em TRES copias privadas
 * identicas: `ifood-misuse.controller.ts` (a rota), `alerts-engine.service.ts`
 * (o alerta operacional) e `integration-observability.service.ts` (a sonda que
 * alimenta o Prometheus). Divergir uma delas faria a serie agrupar diferente
 * do alerta e da rota — duas verdades sobre o mesmo aplicativo, e nada
 * acusando a discordancia. Uma copia so, um agrupamento so.
 */

/**
 * Material identificador da aplicacao — a ENTRADA de `ifoodApplicationRef`.
 *
 * `config.clientId` e o caminho normal do assistente de conexao (o adapter
 * aceita o par "segredo cru + config.clientId"). Quando o segredo selado
 * guarda o JSON `{clientId, clientSecret}`, o clientId esta inacessivel sem
 * abrir o cofre, e ali a `secretRef` serve de aproximacao: conexoes que
 * apontam para a MESMA ref selada sao a mesma credencial, e as demais ficam
 * separadas. Esse e o lado seguro do erro — mede-se menos, nunca se inventa um
 * total que nenhum aplicativo tem.
 *
 * O parametro e tipado ESTRUTURALMENTE (`config: unknown`), e nao com
 * `Prisma.JsonValue`: assim o arquivo nao precisa conhecer Prisma, e `unknown`
 * e a assinatura mais frouxa que serve as tres chamadoras sem `any` — a rota
 * passava `unknown` e as outras duas `Prisma.JsonValue | null`, que e
 * atribuivel a `unknown`.
 */
export function ifoodApplicationMaterial(connection: {
  config: unknown;
  secretRef: string | null;
}): string | null {
  const config = connection.config;
  if (config && typeof config === 'object' && !Array.isArray(config)) {
    const clientId = (config as Record<string, unknown>).clientId;
    if (typeof clientId === 'string' && clientId.trim()) {
      return clientId.trim();
    }
  }
  return connection.secretRef ?? null;
}
