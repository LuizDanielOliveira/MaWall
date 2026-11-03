import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Salad, TriangleAlert } from "lucide-react";
import { StorefrontTablesQrBlock } from "../../StorefrontTablesQrBlock";
import { StorefrontSwitchField } from "../../storefront-v5-fields";
import { useStorefrontEngine } from "../engine-context";
import { usePanelChrome } from "../panel-chrome";

/*
 * Pedidos e entrega › Mesas e QR (D12): a chave "Aceitar pedido na mesa" (a
 * MESMA do cartao Na mesa de "Como o cliente recebe") e o QR de CADA mesa —
 * o QR da loja mora no Inicio. Ligar exige um QR ativo (o servidor recusa sem
 * ele); desligar pergunta no lugar, porque os QR impressos deixam de abrir o
 * pedido na mesa.
 */
export function MesasPanel() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const [asking, setAsking] = useState(false);
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (asking) keep.current?.focus();
  }, [asking]);
  usePanelChrome({ footer: { mode: "simple" } });
  const { view, data } = engine;
  const lockedOn = !view.acceptsTable && data.activeTableQrCount < 1;
  return (
    <div className="sfx-pbody">
      <StorefrontSwitchField
        {...engine.blockProps}
        field="acceptsTable"
        icon={<Salad size={19} />}
        label={t("storefrontV5.ops.mesas.switch")}
        on={t("storefrontV5.ops.mesas.on")}
        off={
          lockedOn
            ? t("storefrontV5.ops.recebe.tableNeedsQr")
            : t("storefrontV5.ops.mesas.off")
        }
        locked={lockedOn}
        onChange={(value) => {
          if (value) void engine.onCommit({ acceptsTable: true });
          else setAsking(true);
        }}
      />
      {asking ? (
        <div
          className="sfx-confirm"
          role="group"
          aria-label={t("storefrontV5.shell.confirm.tableOff")}
        >
          <p className="sfx-confirm__question">
            <TriangleAlert size={16} aria-hidden="true" />
            {t("storefrontV5.shell.confirm.tableOff")}
          </p>
          <div className="sfx-confirm__actions">
            <button
              type="button"
              className="sfx-btn"
              ref={keep}
              onClick={() => setAsking(false)}
            >
              {t("storefrontV5.shell.confirm.keep")}
            </button>
            <button
              type="button"
              className="sfx-btn sfx-btn--danger"
              onClick={() => {
                setAsking(false);
                void engine.onCommit({ acceptsTable: false });
              }}
            >
              {t("storefrontV5.shell.confirm.turnOff")}
            </button>
          </div>
        </div>
      ) : null}
      <StorefrontTablesQrBlock
        token={engine.token}
        publicLink={
          engine.mainData.slug ? engine.linkFor(engine.mainData.slug) : null
        }
        storeName={engine.branch.data?.name ?? engine.storeName}
        canView={engine.canViewTables}
        canManage={engine.canManageTables}
      />
    </div>
  );
}
