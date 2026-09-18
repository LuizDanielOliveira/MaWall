import {
  haversineMeters,
  type LatLng,
} from '../core-ai/routing/route-optimizer';
import type { RealRoute } from './routing-provider';

/**
 * O MEDIDOR DE DISTANCIA — uma conta, dois chamadores.
 *
 * Existiam dois. O link publico media por ROTA DE RUA
 * (`public-store/delivery-quote.service.ts`) e o balcao media por LINHA RETA
 * (`delivery.service.ts`), com a MESMA `feeForDistance` no fim. O resultado nao
 * era uma diferenca teorica: o mesmo endereco custava dois precos conforme
 * quem digitou, e o operador ficava sem resposta para o cliente que estava com
 * o celular na mao mostrando o outro numero. Endereco separado por rio, viaduto
 * ou via de mao unica e o caso extremo — barato na geometria, caro na gasolina
 * — e era o balcao quem pagava a diferenca, todo dia, sem ninguem ver.
 *
 * POR QUE MORA AQUI, EM `delivery`, E NAO NO STOREFRONT (K6 do plano). A seta
 * de dependencia ja existe no codigo e aponta para um lado so:
 * `public-store.module.ts` importa `RoutingProvider` de `../delivery`. Inverter
 * faria o modulo de entregas depender do storefront publico para cotar uma
 * entrega de BALCAO — o balcao passaria a nao funcionar sem a loja online.
 *
 * POR QUE E UMA FUNCAO E NAO UM `@Injectable`. Os dois chamadores ja injetam o
 * `RoutingProvider`; um provider novo obrigaria a religar dois modulos para
 * ganhar exatamente nada. A funcao recebe o roteirizador por parametro, o que
 * tambem e o que deixa o spec de paridade rodar sem banco e sem Nest.
 *
 * O QUE ELE NAO SABE, DE PROPOSITO: cupom. Desconto e camada do storefront,
 * acima do medidor (D1 do plano). Um medidor que conhecesse cupom levaria
 * desconto de campanha do link para dentro da cotacao do balcao.
 */

/** O contrato minimo que o medidor consome do `RoutingProvider`. */
export interface RouteMeasurer {
  route(origin: LatLng, destination: LatLng): Promise<RealRoute>;
}

export interface DistanceMeasurement {
  /** Metros inteiros: de rua quando houve rota, de linha reta quando nao. */
  distanceMeters: number;
  /**
   * Minutos de percurso — `null` no caminho degradado, e nao um palpite.
   *
   * Sem rota nao existe duracao honesta para prometer, e este numero vira
   * promessa ao cliente. Preferimos nao dizer nada a dizer um numero que a
   * cozinha vai ser cobrada por cumprir.
   */
  etaMinutes: number | null;
  /**
   * `true` = taxa por linha reta, roteirizador fora do ar.
   *
   * Vai para a tela do cliente e para a tela do operador: saber que o numero e
   * um palpite ANTES de mandar o entregador e o que separa uma estimativa de
   * uma mentira.
   */
  estimated: boolean;
  /**
   * O TRACADO DA RUA, `[lng, lat][]` — `null` no caminho degradado.
   *
   * Ele ja vinha na MESMA resposta que deu a distancia e era descartado aqui
   * dentro. Quem quisesse desenhar a rota no mapa tinha de pedir ao
   * roteirizador de novo, e o roteirizador e pago por chamada: o traçado
   * atravessar de graca e a diferenca entre a lupa de rotas existir e custar
   * o dobro.
   *
   * `null` no degradado NAO e "sem dados", e a verdade: em linha reta nao ha
   * rua nenhuma a desenhar, e ligar dois pinos com um risco reto seria dizer
   * ao dono que o motoboy corta quarteirao.
   */
  geometry: [number, number][] | null;
}

/**
 * Distancia de rua, caindo para linha reta e MARCANDO quando o roteador falha.
 *
 * `RoutingProvider.route()` nunca rejeita: ele proprio degrada para
 * `source: 'straight'`. Se olhassemos so a excecao, um roteador fora do ar
 * passaria despercebido e a taxa estimada seria apresentada como taxa real —
 * por isso a checagem e do `source`, e o `catch` existe so para o caso de o
 * provedor mudar esse contrato.
 *
 * A distancia do caminho degradado e a haversine PURA, e nao a do
 * `RoutingProvider.straight()` (que multiplica por um fator de sinuosidade):
 * inflar a estimativa cobraria do cliente por uma curva que ninguem mediu.
 */
export async function measureRouteDistance(
  routing: RouteMeasurer,
  origin: LatLng,
  destination: LatLng,
  onDegrade?: (detail: string) => void,
): Promise<DistanceMeasurement> {
  const route = await routing.route(origin, destination).catch((error) => {
    const detail = error instanceof Error ? error.message : String(error);
    onDegrade?.(detail);
    return null;
  });

  if (route && route.source !== 'straight' && route.distanceMeters > 0) {
    return {
      distanceMeters: route.distanceMeters,
      etaMinutes: Math.max(1, Math.round(route.durationSec / 60)),
      estimated: false,
      // O traçado so viaja quando e de rua. A mesma condicao que autoriza
      // `estimated: false` autoriza o desenho: os dois descrevem o mesmo fato.
      geometry: Array.isArray(route.geometry) ? route.geometry : null,
    };
  }

  return {
    distanceMeters: Math.round(haversineMeters(origin, destination)),
    etaMinutes: null,
    estimated: true,
    geometry: null,
  };
}
