import type { DeliveryOverview } from "../../lib/api";

/*
 * A GEOMETRIA ESTAVEL VIAJA UMA VEZ (Entregas V3 — V2-P23).
 *
 * O instantaneo do mapa e relido a cada 30 s e a cada evento de entrega, e as
 * pernas que o roteirizador gravou eram 81% a 91% dele (gzip), iguais byte a
 * byte entre duas releituras. A Central pede o modo por referencia
 * (`?geometry=ref`): no lugar de cada perna gravada vem a referencia do
 * conteudo dela (`routeGeometryRef`/`returnGeometryRef`, sha256 truncado no
 * servidor), e as coordenadas das referencias que este tablet ainda nao tem
 * vem de `GET /delivery/map-geometry`, uma vez.
 *
 * A HIDRATACAO ACONTECE AQUI, antes de o instantaneo entrar no cache do
 * TanStack: as coordenadas voltam ao proprio campo e a referencia sai. Os
 * dois motores, a doca e o ajuste do GPS (V3-PER02) recebem a MESMA forma de
 * sempre — e a mesma perna e o MESMO array em toda releitura, entao o
 * structural sharing reconhece a geometria sem percorrer um vertice.
 *
 * O CACHE E O CONJUNTO DE TRABALHO: depois de cada leitura ele guarda so as
 * pernas do ultimo instantaneo. O limite e o proprio instantaneo — nunca mais
 * que o modo inteiro traria —, e a perna de quem voltou sai com ele.
 *
 * O QUE CAI NO INSTANTANEO INTEIRO (a leitura de sempre), sem mudar a tela:
 *  - API anterior a V2-P23: o parametro desconhecido e 400; a partir dai esta
 *    aba so pede o inteiro;
 *  - referencia que a leitura da geometria nao achou (a perna mudou entre as
 *    duas leituras) ou a leitura da geometria falhou.
 * Resposta sem referencia nenhuma (API antiga que ignora o parametro, ou
 * ninguem na rua) passa como chegou.
 */
type Line = [number, number][];
type Refs = Record<string, Line | string | undefined>;

export function mapSnapshotReader() {
  let cache = new Map<string, Line>();
  let whole = false;
  let generation = 0;
  let sequence = 0;
  let committed = 0;
  const reader = async (
    read: (geometry?: "ref") => Promise<DeliveryOverview>,
    lines: (refs: string[]) => Promise<Record<string, Line>>,
    signal?: AbortSignal,
  ): Promise<DeliveryOverview> => {
    const epoch = generation;
    const request = ++sequence;
    const current = () => {
      signal?.throwIfAborted();
      if (epoch !== generation)
        throw new DOMException("Map session changed", "AbortError");
    };
    const readWhole = async () => {
      current();
      const snapshot = await read();
      current();
      if (request >= committed) {
        committed = request;
        cache = new Map();
      }
      return snapshot;
    };
    current();
    if (whole) return readWhole();
    let snapshot: DeliveryOverview;
    try {
      snapshot = await read("ref");
    } catch (error) {
      current();
      if ((error as { status?: number }).status !== 400) throw error;
      if (request >= committed) whole = true;
      return readWhole();
    }
    current();
    // Cada perna por referencia: a entrega, o campo e a referencia.
    const legs: [Refs, string, string][] = [];
    for (const d of snapshot.deliveries as unknown as Refs[])
      for (const key of ["routeGeometry", "returnGeometry"]) {
        const ref = d[key + "Ref"] as string;
        if (ref) legs.push([d, key, ref]);
      }
    // Outra leitura pode terminar durante a hidratacao. As pernas que esta
    // leitura ja tinha continuam validas pelo hash, mesmo se sairem do cache.
    const available = cache;
    const missing = [...new Set(legs.map((leg) => leg[2]))].filter(
      (ref) => !available.has(ref),
    );
    // Ate 100 referencias por leitura (o teto do servidor), em paralelo.
    const batches = [];
    for (let i = 0; i < missing.length; i += 100)
      batches.push(lines(missing.slice(i, i + 100)));
    let got: Record<string, Line>;
    try {
      got = Object.assign({}, ...(await Promise.all(batches)));
    } catch {
      current();
      return readWhole();
    }
    current();
    const next = new Map<string, Line>();
    for (const [, , ref] of legs) {
      const line = cache.get(ref) ?? available.get(ref) ?? got[ref];
      if (!line) return readWhole();
      next.set(ref, line);
    }
    // Uma resposta atrasada pode ser reconciliada pelo leitor operacional,
    // mas nao expulsa a geometria da leitura mais nova que ja terminou.
    if (request >= committed) {
      committed = request;
      cache = next;
    }
    for (const [d, key, ref] of legs) {
      d[key] = next.get(ref);
      delete d[key + "Ref"];
    }
    return snapshot;
  };
  return Object.assign(reader, {
    clear() {
      generation += 1;
      cache = new Map();
      whole = false;
    },
  });
}
