import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * QUEM LE "DISPATCHED" SABE QUE A TENTATIVA PODE TER ACABADO
 * (Entregas V3 4.5, §10 do projeto do incremento 4).
 *
 * Desde o 4.5 uma parada DISPATCHED pode estar com a tentativa ENCERRADA pela
 * loja (`attemptEndedAt`): a comida continua na moto, o status continua
 * DISPATCHED, mas ninguem vai mais ao cliente. O maior risco de regressao e o
 * leitor que olha so o status e continua tratando a parada como "a caminho
 * do cliente". Este contrato lista TODO leitor de `.status === 'DISPATCHED'`
 * (e `!==`) do dominio de entregas da API e dos componentes de entrega do
 * painel, e exige que cada um esteja CLASSIFICADO, com o motivo:
 *
 *   - `TENTATIVA`: le a tentativa encerrada (ou a ocorrencia) na MESMA
 *     decisao — a janela de linhas em volta cita o campo;
 *   - `MERCADORIA_NA_RUA`: ali DISPATCHED quer dizer "a mercadoria saiu e nao
 *     voltou", o que continua verdade com a tentativa encerrada;
 *   - `FATO_FISICO_D9`: relato do fato fisico — o "Entreguei" vence a volta
 *     autorizada e limpa `attemptEndedAt` (D9);
 *   - `GUARDA`: guarda de transicao cuja recusa da tentativa encerrada mora no
 *     mesmo gesto, sob a trava;
 *   - `ADIADO`: leitura de TELA/geometria cuja mudanca pertence a um subpasso
 *     nomeado (`4.7` portal, `4.8` Central, `inc-5` replanejamento).
 *
 * Leitor novo sem classificacao, ou classificacao de leitor que sumiu,
 * reprova: a lista e exata, arquivo por arquivo e linha por linha (o texto da
 * linha, sem espacos nas pontas, com a contagem das repetidas).
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCANNED = [
  "services/api/src/delivery",
  "apps/web/src/components/delivery",
];
const SOURCE = /\.(ts|tsx|js|mjs)$/;
const SKIPPED = /(\.spec\.ts|\.test\.(ts|tsx|js|mjs))$/;
const READER =
  /\.status\s*[!=]==?\s*(?:(['"])DISPATCHED\1|DeliveryStatus\.DISPATCHED)|(?:(['"])DISPATCHED\2|DeliveryStatus\.DISPATCHED)\s*[!=]==?\s*[\w.?]*\.status\b/;
const ATTEMPT_WORDS =
  /attemptEndedAt|returningGoods|returnMayCarryGoods|openGoodsIncidentIds/;
const CLASSES = new Set([
  "TENTATIVA",
  "MERCADORIA_NA_RUA",
  "FATO_FISICO_D9",
  "GUARDA",
  "ADIADO",
]);
const SUBSTEPS = new Set(["4.7", "4.8", "inc-5"]);

const API = "services/api/src/delivery";
const WEB = "apps/web/src/components/delivery";

/** @type {Record<string, Array<{ line: string, count?: number, kind: string, substep?: string, why: string }>>} */
const CLASSIFIED = {
  [`${API}/delivery-run-collect.ts`]: [
    {
      line: "(stop.status === 'DISPATCHED' && (stop.attemptEndedAt ?? null) !== null)",
      kind: "TENTATIVA",
      why: "stopOutOfRoute: a parada com a tentativa encerrada sai da rota e e recebida como GOODS_RETURN.",
    },
    {
      line: "stop.status === 'DISPATCHED' &&",
      kind: "TENTATIVA",
      why: "planStop: DISPATCHED com attemptEndedAt, ou com 'mercadoria voltou' sobre ocorrencia aberta, vira GOODS_RETURN — nunca DELIVERED.",
    },
    {
      line: "stop.status === 'DISPATCHED' && (stop.attemptEndedAt ?? null) === null,",
      kind: "TENTATIVA",
      why: "deriveRunPhase: ON_ROUTE so com parada na rua SEM tentativa encerrada (§2.3).",
    },
  ],
  [`${API}/courier-run.ts`]: [
    {
      line: "delivery.status === 'DISPATCHED' &&",
      count: 2,
      kind: "TENTATIVA",
      why: "returningGoods e canArrive: a volta autorizada vira o estado returning-goods, sem 'Cheguei' (§2.3).",
    },
    {
      line: "canDeliver: delivery.status === 'DISPATCHED' && reported === null,",
      kind: "FATO_FISICO_D9",
      why: "D9: a volta autorizada nao tira o 'Entreguei' — se ele entregou, o fato fisico vence.",
    },
    {
      line: "(row.status === 'DISPATCHED' || row.status === 'DELIVERED'),",
      kind: "MERCADORIA_NA_RUA",
      why: "readReturnState: quem saiu com a mercadoria deve a volta, com ou sem tentativa encerrada.",
    },
    {
      line: "row.status === 'DISPATCHED' &&",
      kind: "TENTATIVA",
      why: "O 'Voltei' relaxado: a parada que pode voltar com a comida (returnMayCarryGoods) nao segura a volta.",
    },
  ],
  [`${API}/delivery-run-state.ts`]: [
    {
      line: ".filter((stop) => stop.status === 'DISPATCHED')",
      kind: "MERCADORIA_NA_RUA",
      why: "O estado fisico (despacho, liberacao, Sinapse) conta a parada voltando como na rua ate o Recolher: ninguem despacha nem solta quem carrega comida.",
    },
  ],
  [`${API}/delivery-incident.service.ts`]: [
    {
      line: "delivery.status === 'DISPATCHED' &&",
      kind: "TENTATIVA",
      why: "Correcao do destino (4.6): o alvo antigo da perna so e gravado na parada que ainda e destino na rua — tentativa viva, numa corrida; a voltando ja saiu do progresso.",
    },
  ],
  [`${API}/delivery-map-intel.ts`]: [
    {
      line: "if (d.courierId && (d.status === 'ASSIGNED' || d.status === 'DISPATCHED')) {",
      kind: "ADIADO",
      substep: "inc-5",
      why: "Paradas do entregador para a rota do mapa: a perna da tentativa encerrada e redesenhada no replanejamento.",
    },
    {
      line: "d.status === 'DISPATCHED' &&",
      kind: "TENTATIVA",
      why: "Atraso no mapa da Central (4.8): a parada voltando com a comida nao esta atrasada para o cliente; a Central mostra a ocorrencia e a mercadoria voltando.",
    },
  ],
  [`${API}/courier-link.service.ts`]: [
    {
      line: "delivery.status === 'DISPATCHED' &&",
      kind: "FATO_FISICO_D9",
      why: "'Cheguei' e relato do fato fisico; a vista ja esconde o botao na volta (canArrive falso).",
    },
    {
      line: "delivery.status !== 'DISPATCHED' ||",
      kind: "FATO_FISICO_D9",
      why: "'Entreguei': o CAS aceita a tentativa encerrada e limpa attemptEndedAt (D9).",
    },
    {
      line: "if (locked.status !== 'DISPATCHED' && !afterDoor) {",
      kind: "MERCADORIA_NA_RUA",
      why: "Relatar problema vale enquanto a mercadoria esta com ele — inclusive voltando com ela.",
    },
  ],
  [`${API}/courier-journey.service.ts`]: [
    {
      line: "stop.status === 'DISPATCHED' && !stop.courierReportedDeliveredAt,",
      kind: "ADIADO",
      substep: "inc-5",
      why: "O traco GPS da tentativa encerrada segue como perna de ida ate o Recolher (evidencia, nao dinheiro); as pernas sao redefinidas no replanejamento.",
    },
  ],
  [`${API}/delivery.service.ts`]: [
    {
      line: "if (d.status !== 'DISPATCHED' && d.status !== 'DELIVERED') return false;",
      kind: "MERCADORIA_NA_RUA",
      why: "Retorno atrasado: quem volta com a comida ainda deve a volta.",
    },
    {
      line: "d.status === 'DISPATCHED' ||",
      count: 2,
      kind: "MERCADORIA_NA_RUA",
      why: "'Na rua' do mapa e a faixa 'Em rota': a parada voltando continua pedindo acao da loja.",
    },
    {
      line: "d.status === 'DISPATCHED' && !d.attemptEndedAt",
      count: 2,
      kind: "TENTATIVA",
      why: "Duracao e origem da perna ao cliente no DTO da Central (4.8): com a tentativa encerrada ninguem vai mais ao cliente, e a perna some.",
    },
    {
      line: "(d.status === 'DISPATCHED' || d.status === 'DELIVERED') &&",
      kind: "MERCADORIA_NA_RUA",
      why: "Aguardando acerto: sem acerto ate o Recolher devolver a parada a fila.",
    },
    {
      line: "row.status === 'DISPATCHED' ||",
      kind: "MERCADORIA_NA_RUA",
      why: "A corrida fica na tela ate o Recolher receber a mercadoria.",
    },
    {
      line: "(delivery.status === 'DISPATCHED' ||",
      count: 2,
      kind: "MERCADORIA_NA_RUA",
      why: "Fila de acerto do entregador (contagem e centavos) ate o Recolher devolver a parada a fila.",
    },
    {
      line: "goodsOut: delivery.status === 'DISPATCHED' && delivery.runId !== null,",
      kind: "MERCADORIA_NA_RUA",
      why: "Cancelar com a comida na moto abre a custodia (STORE_CANCELLED_IN_ROUTE, WITH_COURIER) — so na parada com corrida; a legada segue o 5.1.",
    },
    {
      line: "runOnTheRoad: delivery.status === 'DISPATCHED' ? delivery.runId : null,",
      kind: "MERCADORIA_NA_RUA",
      why: "Juncao com o 5.3: cancelar na rua pede a derivacao da volta da corrida — vale com ou sem tentativa encerrada, porque a parada saiu da cadeia e a volta pode ter mudado de origem.",
    },
    {
      line: "delivery.status !== 'DISPATCHED' &&",
      kind: "GUARDA",
      why: "unassign: a leitura de cima so da o 400 rapido; sob a trava a tentativa encerrada recusa com 409 DELIVERY_ATTEMPT_ENDED.",
    },
    {
      line: "current.status === 'DISPATCHED' &&",
      kind: "TENTATIVA",
      why: "unassign sob a trava: a tentativa encerrada nao volta a fila com a comida na moto (409 DELIVERY_ATTEMPT_ENDED).",
    },
    {
      line: "if (current.status === 'ASSIGNED' || current.status === 'DISPATCHED') {",
      kind: "GUARDA",
      why: "unassignDecision roda depois da recusa da tentativa encerrada, sob a mesma trava.",
    },
  ],
  // O inc. 5 tirou a ordem da fila do `delivery.service.ts` (5.1/5.4) e criou
  // a referencia da corrida e o replanejamento. Classificados na juncao com o
  // 4.5 (28/09/2026).
  [`${API}/courier-queue-order.ts`]: [
    {
      line: ".filter((s) => s.status === 'DISPATCHED')",
      kind: "MERCADORIA_NA_RUA",
      why: "Otimizar a fila do entregador: quem ja saiu (inclusive voltando com a comida) nao e reordenado; quem tira a parada voltando das pernas restantes e a referencia da corrida, que le a tentativa encerrada.",
    },
    {
      line: "const naFila = stops.filter((s) => s.status !== 'DISPATCHED');",
      kind: "MERCADORIA_NA_RUA",
      why: "A fila reordenada depois da rua: a parada voltando continua 'ja na rua', nunca volta a fila por aqui (o Recolher a devolve).",
    },
  ],
  [`${API}/run-progress.ts`]: [
    {
      line: "stop.status === 'DISPATCHED' &&",
      kind: "TENTATIVA",
      why: "isOpen da referencia da corrida: a tentativa encerrada nao e destino — nao e a proxima, nao segura a volta nem a previsao (o 'sobrou alguem na rua?' do 4.5 no Entreguei).",
    },
  ],
  [`${API}/delivery-run-replan.service.ts`]: [
    {
      line: "stop.status === 'DISPATCHED' &&",
      kind: "TENTATIVA",
      why: "isOpen do replanejamento: a parada com a tentativa encerrada nunca e mantida num plano novo; a aplicacao recusa (409) se a loja encerrou depois da previa.",
    },
  ],
  [`${WEB}/courier-report.js`]: [
    {
      line: '(delivery.status === "DISPATCHED" || delivery.status === "DELIVERED") &&',
      kind: "FATO_FISICO_D9",
      why: "'Entregue pelo motoboy · confirmar': o 'Entreguei' limpa a tentativa encerrada no servidor (D9).",
    },
    {
      line: 'delivery.status === "DISPATCHED" &&',
      kind: "TENTATIVA",
      why: "Selo 'Cheguei' no cartao (4.8): com a tentativa encerrada quem fala e a ocorrencia (a mercadoria volta), e 'chegou' nao pede mais nada da loja.",
    },
  ],
  [`${WEB}/RoutesDeliveries.tsx`]: [
    {
      line: 'const dispatched = delivery.status === "DISPATCHED";',
      kind: "TENTATIVA",
      why: "Aviso ao cliente (4.8): com a tentativa encerrada nao ha aviso — nem 'saiu para entrega' nem previsao; a comida volta para a loja.",
    },
    {
      line: 'd.status === "DISPATCHED" ||',
      kind: "MERCADORIA_NA_RUA",
      why: "O relogio da linha: a parada voltando continua na rua.",
    },
    {
      line: 'd.status === "DISPATCHED" &&',
      kind: "TENTATIVA",
      why: "Contagem ate o cliente (4.8): a tentativa encerrada nao conta ate o cliente — ninguem vai la; o cartao mostra a ocorrencia e a mercadoria voltando.",
    },
    {
      line: 'if (d.status === "DISPATCHED" && d.dispatchedAt) {',
      kind: "MERCADORIA_NA_RUA",
      why: "'Saiu ha N min' continua verdade para quem volta com a comida.",
    },
    {
      line: '(d.status === "DISPATCHED" || d.status === "DELIVERED") &&',
      kind: "TENTATIVA",
      why: "Botao 'Baixar' (4.8): escondido na tentativa encerrada, que o servidor recusa (409 DELIVERY_ATTEMPT_ENDED); o Recolher recebe a mercadoria.",
    },
    {
      line: '(d.status === "DISPATCHED" ||',
      count: 2,
      kind: "MERCADORIA_NA_RUA",
      why: "Avatar e cronometro de quem esta na rua: continua na rua com a mercadoria.",
    },
  ],
  [`${WEB}/delivery-dock-views.ts`]: [
    {
      line: 'delivery.status === "DISPATCHED" ||',
      kind: "MERCADORIA_NA_RUA",
      why: "Corrida solo (reserva) de quem nao veio numa corrida do servidor: a parada voltando com a comida continua na rua ate o Recolher.",
    },
  ],
  [`${WEB}/geo-sim.ts`]: [
    {
      line: 'delivery.status === "DISPATCHED" ||',
      kind: "MERCADORIA_NA_RUA",
      why: "onTheRoad so escolhe a parada SEM corrida do servidor (solo): a mercadoria na rua continua desenhada. A tentativa encerrada sempre tem corrida (409 DELIVERY_INCIDENT_RETURN_NEEDS_RUN), e as pernas dela saem da referencia do servidor (5.4), que ja a exclui.",
    },
    {
      line: 'if ((delivery.status !== "DISPATCHED" || delivery.attemptEndedAt) && !returning)',
      kind: "TENTATIVA",
      why: "Perna simulada ate o cliente da parada solta (4.8): sem ida com a tentativa encerrada.",
    },
    {
      line: '} else if (delivery.status !== "DISPATCHED" || delivery.attemptEndedAt)',
      kind: "TENTATIVA",
      why: "Ida da moto na corrida (4.8): so anda com a tentativa viva; a referencia do servidor ja nao aponta para a encerrada, e a tela nao inventa o contrario.",
    },
  ],
};

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== "__tests__" && name !== "node_modules") walk(path, out);
      continue;
    }
    if (SOURCE.test(name) && !SKIPPED.test(name)) out.push(path);
  }
  return out;
}

function isComment(trimmed) {
  return (
    trimmed.startsWith("*") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/*") ||
    trimmed.startsWith("{/*")
  );
}

/** { arquivo: { linha: { count, windows[] } } } do codigo de hoje. */
function scanReaders() {
  const found = {};
  for (const base of SCANNED) {
    for (const path of walk(join(ROOT, base), [])) {
      const lines = readFileSync(path, "utf8").split("\n");
      lines.forEach((raw, index) => {
        const trimmed = raw.trim();
        if (isComment(trimmed) || !READER.test(trimmed)) return;
        const file = relative(ROOT, path).split("\\").join("/");
        found[file] ??= {};
        found[file][trimmed] ??= { count: 0, windows: [] };
        found[file][trimmed].count += 1;
        found[file][trimmed].windows.push(
          lines.slice(Math.max(0, index - 4), index + 5).join("\n"),
        );
      });
    }
  }
  return found;
}

const found = scanReaders();

test("todo leitor de DISPATCHED esta classificado, e toda classificacao tem leitor", () => {
  const actual = Object.fromEntries(
    Object.entries(found)
      .map(([file, lines]) => [
        file,
        Object.fromEntries(
          Object.entries(lines).map(([line, seen]) => [line, seen.count]),
        ),
      ])
      .sort(([a], [b]) => a.localeCompare(b)),
  );
  const expected = Object.fromEntries(
    Object.entries(CLASSIFIED)
      .map(([file, entries]) => [
        file,
        Object.fromEntries(
          entries.map((entry) => [entry.line, entry.count ?? 1]),
        ),
      ])
      .sort(([a], [b]) => a.localeCompare(b)),
  );
  assert.deepEqual(actual, expected);
});

test("cada classificacao usa o vocabulario fechado e diz o motivo", () => {
  for (const [file, entries] of Object.entries(CLASSIFIED)) {
    for (const entry of entries) {
      const where = `${file}: ${entry.line}`;
      assert.ok(CLASSES.has(entry.kind), `classe desconhecida em ${where}`);
      assert.ok(entry.why.length >= 30, `motivo curto demais em ${where}`);
      if (entry.kind === "ADIADO") {
        assert.ok(
          SUBSTEPS.has(entry.substep),
          `ADIADO sem subpasso em ${where}`,
        );
      } else {
        assert.equal(
          entry.substep,
          undefined,
          `subpasso fora de ADIADO em ${where}`,
        );
      }
    }
  }
});

test("TENTATIVA e so de quem le a tentativa encerrada ali mesmo", () => {
  for (const [file, entries] of Object.entries(CLASSIFIED)) {
    for (const entry of entries) {
      if (entry.kind !== "TENTATIVA") continue;
      const windows = found[file]?.[entry.line]?.windows ?? [];
      assert.ok(windows.length > 0, `leitor sumiu: ${file}: ${entry.line}`);
      for (const window of windows) {
        assert.match(
          window,
          ATTEMPT_WORDS,
          `${file}: "${entry.line}" diz TENTATIVA mas nao le a tentativa encerrada em volta`,
        );
      }
    }
  }
});

test("o varredor acha as duas formas (=== e !==) e ignora comentario", () => {
  assert.ok(READER.test("if (d.status !== 'DISPATCHED') return;"));
  assert.ok(READER.test('x = delivery.status === "DISPATCHED";'));
  assert.ok(READER.test("s.status === DeliveryStatus.DISPATCHED"));
  assert.ok(READER.test("'DISPATCHED' === row.status"));
  assert.equal(READER.test("statusFilter === 'DISPATCHED'"), false);
  assert.equal(isComment("* `status === 'DISPATCHED'` e entregue"), true);
});
