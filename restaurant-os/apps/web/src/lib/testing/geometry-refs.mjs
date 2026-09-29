import { createHash } from "node:crypto";

/**
 * O SERVIDOR DO MODO POR REFERENCIA, PARA OS TESTES DA CENTRAL (Entregas V3 —
 * V2-P23).
 *
 * Espelho de `services/api/src/delivery/map-geometry-ref.ts`: a referencia e
 * o sha256 do JSON das coordenadas (16 primeiros hex), so a perna de mais de
 * dois pontos vai por referencia, o campo da perna fica `null` no lugar e a
 * referencia entra no fim da entrega. O valor fixado em
 * `a-geometria-vem-por-referencia.spec.ts` (API) e em
 * `o-instantaneo-por-referencia.test.mjs` (web) e o mesmo: se um lado mudar a
 * conta, o outro reprova.
 */
export function geometryRef(line) {
  return createHash("sha256")
    .update(JSON.stringify(line))
    .digest("hex")
    .slice(0, 16);
}

/**
 * O instantaneo inteiro -> o mesmo instantaneo por referencia, e as
 * coordenadas por referencia (o que `GET /delivery/map-geometry` acharia na
 * filial).
 */
export function toGeometryRefs(snapshot) {
  const lines = {};
  const deliveries = snapshot.deliveries.map((delivery) => {
    let out = delivery;
    for (const key of ["routeGeometry", "returnGeometry"]) {
      const line = delivery[key];
      if (!Array.isArray(line) || line.length <= 2) continue;
      const ref = geometryRef(line);
      lines[ref] = line;
      out = { ...out, [key]: null, [`${key}Ref`]: ref };
    }
    return out;
  });
  return { snapshot: { ...snapshot, deliveries }, lines };
}

/**
 * `GET /delivery/map-geometry` dublado: responde as referencias que conhece,
 * no maximo 100 por leitura (o teto do servidor), e grava cada leitura.
 */
export function geometryServer(lines) {
  const calls = [];
  const read = async (refs) => {
    calls.push([...refs]);
    if (refs.length > 100) throw new Error("mais de 100 referencias");
    // Pelo fio: arrays novos a cada resposta, como o `JSON.parse` do fetch.
    return JSON.parse(
      JSON.stringify(
        Object.fromEntries(
          refs.filter((ref) => ref in lines).map((ref) => [ref, lines[ref]]),
        ),
      ),
    );
  };
  return { read, calls };
}
