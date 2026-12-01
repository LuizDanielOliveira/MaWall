import { useMemo } from "react";
import { usePermissions } from "../../../auth/permissions";
import type { CardapioScreenProps } from "../CardapioScreen";
import type { CasaPode } from "./casa-contexto";

/*
 * O QUE A PESSOA PODE NA CASA (plano 2.3, conceito 4.11). Cinco permissoes
 * chegam por prop do painel (as mesmas da tela de antes); tres a tela le da
 * conta, como as telas de Integracoes fazem (`usePermissions().can`):
 * settings.view, settings.manage e menu.manage. Sem ver produtos nao ha o que
 * editar neles. `editarConfig` e settings.manage sozinho (plano 2.3), como a
 * rota das conexoes pede (GET /integrations/connections, so settings.manage):
 * o cargo com settings.manage e sem settings.view le as conexoes. Quem quiser
 * "sem ver nao edita" diz isso no ponto de uso, nunca no portao da leitura.
 * Comentario sem acento (catraca de i18n).
 */

export type PropsDePermissao = Pick<
  CardapioScreenProps,
  "canView" | "canManage" | "canViewInventory" | "canManageInventory" | "canManageBrands"
>;

/** A conta pura: props da tela mais o que a conta permite. */
export function podeDaCasa(props: PropsDePermissao, permite: (permissao: string) => boolean): CasaPode {
  const ver = props.canView;
  return {
    ver,
    editar: ver && props.canManage,
    verEstoque: props.canViewInventory,
    editarEstoque: props.canViewInventory && props.canManageInventory,
    marcas: props.canManageBrands === true,
    verConfig: permite("settings.view"),
    editarConfig: permite("settings.manage"),
    canais: permite("menu.manage"),
  };
}

export function usePodeDaCasa(props: PropsDePermissao): CasaPode {
  const { can } = usePermissions();
  const { canView, canManage, canViewInventory, canManageInventory, canManageBrands } = props;
  const verConfig = can("settings.view");
  const editarConfig = can("settings.manage");
  const canais = can("menu.manage");
  return useMemo(
    () =>
      podeDaCasa({ canView, canManage, canViewInventory, canManageInventory, canManageBrands }, (permissao) =>
        permissao === "settings.view" ? verConfig : permissao === "settings.manage" ? editarConfig : permissao === "menu.manage" ? canais : false,
      ),
    [canView, canManage, canViewInventory, canManageInventory, canManageBrands, verConfig, editarConfig, canais],
  );
}
