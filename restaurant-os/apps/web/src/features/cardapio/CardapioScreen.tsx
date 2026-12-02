import type { RemoteDataState } from "../../lib/remote-data-state";
import { CardapioCasa } from "./casa/CardapioCasa";

/*
 * A TELA DO CARDAPIO NOVO (P9b, a troca de 01/12/2026): a casa "Prato"
 * (`casa/CardapioCasa.tsx`), com o trilho dos 7 destinos, o palco do destino
 * e a coluna de quem recebe. A entrada do painel (`cardapio-entry.ts`)
 * continua importando este arquivo, e o painel passa as mesmas props do
 * `MenuCenter` (o painel troca um pelo outro): so a tela mudou. A pagina
 * unica do #596 saiu com a troca.
 * Comentario sem acento (catraca de i18n).
 */

export type CardapioScreenProps = {
  token: string | null;
  canView: boolean;
  canManage: boolean;
  canViewInventory: boolean;
  canManageInventory: boolean;
  canManageBrands?: boolean;
  realtimeActive: boolean;
  onRemoteStateChange?: (state: RemoteDataState, updatedAt: number) => void;
};

export function CardapioScreen(props: CardapioScreenProps) {
  return <CardapioCasa {...props} />;
}
