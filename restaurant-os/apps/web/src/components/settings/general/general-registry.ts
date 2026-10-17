import {
  Banknote,
  Bike,
  CalendarClock,
  CircleDollarSign,
  LayoutGrid,
  Languages,
  MapPin,
} from "lucide-react";
import type { KitTabDef } from "../kit/kit-types";
import { GeneralEntregasBoard, GeneralInicioBoard } from "./GeneralBoards";
import {
  FaixasPanel,
  FusoPanel,
  IdiomaPanel,
  MoedaPanel,
  SaidaPanel,
} from "./GeneralPanels";

/*
 * O REGISTRO DA ABA GERAL (o `areas.ts` da Loja publica, em ponto pequeno):
 * dois destinos e cinco paineis. Os textos saem do catalogo
 * `settings.general.areas/panels` (contrato `settings-general.behavior`).
 */
const AREAS = {
  inicio: { id: "inicio", icon: LayoutGrid, tone: "brand" },
  entregas: { id: "entregas", icon: Bike, tone: "cat2" },
} as const;

const REGION_PANELS = {
  fuso: {
    id: "fuso",
    area: "inicio",
    icon: CalendarClock,
    tabs: [],
    save: "simple",
  },
  moeda: {
    id: "moeda",
    area: "inicio",
    icon: Banknote,
    tabs: [],
    save: "simple",
  },
  idioma: {
    id: "idioma",
    area: "inicio",
    icon: Languages,
    tabs: [],
    save: "simple",
  },
} as const;

const DELIVERY_PANELS = {
  saida: {
    id: "saida",
    area: "entregas",
    icon: MapPin,
    tabs: ["endereco", "mapa"],
    save: "list",
  },
  faixas: {
    id: "faixas",
    area: "entregas",
    icon: CircleDollarSign,
    tabs: [],
    save: "list",
  },
} as const;

/** O registro da aba para as permissoes de quem esta vendo. */
export function generalTabDef({
  canView,
  canReachDelivery,
}: {
  canView: boolean;
  canReachDelivery: boolean;
}): KitTabDef {
  return {
    id: "general",
    i18n: "settings.general",
    areas: [
      ...(canView ? [AREAS.inicio] : []),
      ...(canReachDelivery ? [AREAS.entregas] : []),
    ],
    panels: {
      ...(canView ? REGION_PANELS : {}),
      ...(canReachDelivery ? DELIVERY_PANELS : {}),
    },
    boards: {
      ...(canView ? { inicio: GeneralInicioBoard } : {}),
      ...(canReachDelivery ? { entregas: GeneralEntregasBoard } : {}),
    },
    panelComponents: {
      ...(canView
        ? { fuso: FusoPanel, moeda: MoedaPanel, idioma: IdiomaPanel }
        : {}),
      ...(canReachDelivery ? { saida: SaidaPanel, faixas: FaixasPanel } : {}),
    },
  };
}
