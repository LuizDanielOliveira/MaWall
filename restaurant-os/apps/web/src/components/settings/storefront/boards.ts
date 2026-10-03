import type { ComponentType } from "react";
import type { StorefrontAreaId } from "./areas";
import { AparenciaCards } from "./cards/AparenciaCards";
import { AvancadoCards } from "./cards/AvancadoCards";
import { ClientesCards } from "./cards/ClientesCards";
import { PagamentosCards } from "./cards/PagamentosCards";
import { PedidosCards } from "./cards/PedidosCards";
import { VitrineCards } from "./cards/VitrineCards";
import { HomeBoard } from "./home/HomeBoard";

/**
 * O quadro de cada area. Cada dono (SPEC §13) troca o CONTEUDO do proprio
 * arquivo de quadro; este mapa so muda quando uma area nasce ou morre.
 */
export const AREA_BOARDS: Readonly<Record<StorefrontAreaId, ComponentType>> = {
  inicio: HomeBoard,
  aparencia: AparenciaCards,
  vitrine: VitrineCards,
  pedidos: PedidosCards,
  pagamentos: PagamentosCards,
  clientes: ClientesCards,
  avancado: AvancadoCards,
};
