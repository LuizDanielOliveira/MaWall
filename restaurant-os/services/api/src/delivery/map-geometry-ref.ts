import { createHash } from 'node:crypto';

/*
 * A GEOMETRIA ESTAVEL VIAJA UMA VEZ (Entregas V3 — V2-P23).
 *
 * `GET /delivery/map-snapshot` e relido a cada 30 s e a cada evento de
 * entrega, e ate aqui cada releitura trazia de novo as pernas que o
 * roteirizador gravou: 81% (10 entregas) a 91% (250 entregas) do instantaneo
 * comprimido, byte a byte iguais entre duas releituras (medido em
 * `apps/web/src/lib/o-instantaneo-em-bytes.test.mjs`).
 *
 * O MODO POR REFERENCIA (`?geometry=ref`, pedido explicito do cliente): no
 * lugar das coordenadas de cada perna gravada o instantaneo leva uma
 * referencia pelo CONTEUDO — os 16 primeiros hex (64 bits) do sha256 das
 * coordenadas, exatamente como elas sairiam no modo inteiro (ja afinadas). A
 * mesma perna da sempre a mesma referencia, em qualquer releitura; perna nova
 * (replanejamento, volta derivada) da referencia nova. O cliente guarda as
 * coordenadas por referencia e pede so as que nao tem a
 * `GET /delivery/map-geometry`.
 *
 * O QUE CONTINUA INTEIRO:
 *  - sem `?geometry=ref` a resposta e a de sempre, campo a campo — o cliente
 *    antigo (e o bundle velho em cache) nao muda nada;
 *  - a linha de ate dois pontos (o trecho reto da loja ao cliente quando o
 *    roteirizador nao mediu) vai inline: e menor que a propria referencia, e
 *    nao vem de coluna gravada — a leitura por referencia so acha o que o
 *    banco guarda.
 *
 * O ENDERECO E O CONTEUDO, MAS A LEITURA E ESCOPADA: `map-geometry` so procura
 * nas pernas da filial de quem pede (tenant + filial do token). Uma referencia
 * de outra filial simplesmente nao e achada — saber o hash nao abre o dado.
 */

/** 16 hex = 64 bits: colisao numa filial (centenas de pernas vivas) ~1e-14. */
export const MAP_GEOMETRY_REF_LENGTH = 16;

/** Quantas referencias uma leitura de `map-geometry` aceita (URL < 2 KB). */
export const MAP_GEOMETRY_MAX_REFS = 100;

export const MAP_GEOMETRY_REFS_PATTERN = new RegExp(
  `^[0-9a-f]{${MAP_GEOMETRY_REF_LENGTH}}(,[0-9a-f]{${MAP_GEOMETRY_REF_LENGTH}}){0,${MAP_GEOMETRY_MAX_REFS - 1}}$`,
);

export type LngLat = [number, number];

/** A referencia de uma perna: funcao so das coordenadas, estavel. */
export function mapGeometryRef(points: readonly LngLat[]): string {
  return createHash('sha256')
    .update(JSON.stringify(points))
    .digest('hex')
    .slice(0, MAP_GEOMETRY_REF_LENGTH);
}

/** A perna que vai por referencia: mais que o trecho reto de dois pontos. */
export function isReferencedGeometry(points: unknown): points is LngLat[] {
  return Array.isArray(points) && points.length > 2;
}

type WithGeometry = {
  routeGeometry: LngLat[] | null;
  returnGeometry: LngLat[] | null;
};

export type GeometryRefs = {
  routeGeometryRef?: string;
  returnGeometryRef?: string;
};

/**
 * O instantaneo por referencia: a MESMA montagem do modo inteiro, com cada
 * perna referenciada trocada por `null` no proprio campo e a referencia num
 * campo novo no fim da entrega. O cliente que hidrata poe as coordenadas de
 * volta no campo (a ordem das chaves e a de sempre) e apaga o campo novo:
 * depois disso a entrega e identica a do modo inteiro.
 */
export function withGeometryRefs<
  D extends WithGeometry,
  S extends { deliveries: D[] },
>(snapshot: S): Omit<S, 'deliveries'> & { deliveries: (D & GeometryRefs)[] } {
  return {
    ...snapshot,
    deliveries: snapshot.deliveries.map((delivery) => {
      const route = isReferencedGeometry(delivery.routeGeometry)
        ? mapGeometryRef(delivery.routeGeometry)
        : null;
      const back = isReferencedGeometry(delivery.returnGeometry)
        ? mapGeometryRef(delivery.returnGeometry)
        : null;
      if (!route && !back) return delivery;
      return {
        ...delivery,
        ...(route ? { routeGeometry: null, routeGeometryRef: route } : {}),
        ...(back ? { returnGeometry: null, returnGeometryRef: back } : {}),
      };
    }),
  };
}
