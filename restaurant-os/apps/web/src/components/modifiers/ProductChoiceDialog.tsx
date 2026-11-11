import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { UtensilsCrossed } from "lucide-react";
import { api, type Product } from "../../lib/api";
import { formatCurrency } from "../../ui/formatters";
import { Modal } from "../../ui/components";
import {
  choosableGroups,
  describeSelections,
  groupsWithoutOption,
  type DirectCartEntry,
} from "../orders/direct-cart";
import { ModifierSelector } from "./ModifierSelector";
import type { ModifierSelection } from "./modifiers.types";
import {
  getModifierSelectionError,
  getSelectedModifiersTotal,
} from "./modifiers.utils";
import "./choice-dialog.css";

/**
 * ESCOLHER O COMPLEMENTO ANTES DE VENDER.
 *
 * A venda de balcao (Vender) e a de Novo Pedido montavam o corpo com
 * `{ productId, quantity }` e nada mais. Um produto com grupo obrigatorio
 * ("Ponto da carne") entrava na sacola normalmente e o registro devolvia 400 em
 * TODA tentativa, sem lugar nenhum na tela para fazer a escolha: o balcao
 * simplesmente nao vendia o hamburguer da casa.
 *
 * O seletor em si (`ModifierSelector`) e o mesmo do compositor de mesa, e a
 * regra de "o que falta" e a mesma do servidor. O que este dialogo acrescenta e
 * a honestidade dos estados: a lista de opcoes NAO vem no endpoint da lista de
 * produtos, entao ela e buscada aqui, e falha de carga aparece como falha com
 * botao de tentar de novo — nunca como "este produto nao tem complemento", que
 * levaria o operador de volta ao mesmo 400.
 */
export function ProductChoiceDialog({
  token,
  product,
  onClose,
  onConfirm,
}: {
  token: string;
  product: Pick<Product, "id" | "name" | "priceCents">;
  onClose: () => void;
  onConfirm: (entry: DirectCartEntry) => void;
}) {
  const { t } = useTranslation();
  const [selections, setSelections] = useState<ModifierSelection[]>([]);
  const [touched, setTouched] = useState(false);
  const autoAdded = useRef(false);

  const detailQuery = useQuery({
    // Mesma chave do compositor de mesa: quem ja abriu o produto por la nao
    // paga a espera de novo.
    queryKey: ["product-detail", product.id],
    queryFn: () => api.product(token, product.id),
    enabled: Boolean(token),
  });

  const detail = detailQuery.data ?? null;
  const groups = choosableGroups(detail);
  const basePriceCents = detail?.priceCents ?? product.priceCents;
  // Os grupos so existem com o detalhe carregado: o tipo do montador vem dele.
  const unitPriceCents =
    basePriceCents +
    getSelectedModifiersTotal(groups, selections, detail?.builderKind);
  const missing = groups
    .map((group) => getModifierSelectionError(group, selections))
    .filter(Boolean);
  /**
   * Grupo obrigatorio SEM opcao ativa: o servidor recusa este produto sempre, e
   * abrir um grupo vazio pedindo "escolha 1" apenas mudaria o beco sem saida de
   * lugar. A tela nomeia o grupo e manda para onde o conserto existe.
   */
  const blockedGroups = groupsWithoutOption(groups);

  /**
   * Produto vinculado a grupos que estao todos INATIVOS nao tem escolha a
   * fazer. O resumo do endpoint da lista nao diz `isActive`, entao so aqui da
   * para saber — e abrir um dialogo vazio para o operador fechar seria um passo
   * inventado no meio da venda.
   */
  useEffect(() => {
    if (autoAdded.current || !detail || groups.length > 0) return;
    autoAdded.current = true;
    onConfirm({
      productId: product.id,
      name: detail.name,
      unitPriceCents: detail.priceCents,
      modifiers: [],
      modifierSummary: "",
    });
  }, [detail, groups.length, onConfirm, product.id]);

  function confirm() {
    setTouched(true);
    if (missing.length > 0 || blockedGroups.length > 0) return;
    onConfirm({
      productId: product.id,
      name: detail?.name ?? product.name,
      unitPriceCents,
      modifiers: selections,
      modifierSummary: describeSelections(groups, selections),
    });
  }

  return (
    <Modal
      title={detail?.name ?? product.name}
      subtitle={t("modifiers.choice.subtitle")}
      icon={<UtensilsCrossed size={19} />}
      onClose={onClose}
      className="choice-dialog-v2"
      /*
       * O FUNDO DESTE DIALOGO FICA ACIMA DO MODAL QUE O ABRE. Ele nasce dentro
       * do "Editar pedido" (fundo `.ndl-overlay`, z-index 2700) e vai para o
       * MESMO portal como irmao (o "Novo pedido" monta as escolhas na propria
       * tela desde 08/11/2026); com o z-index padrao do `Modal`
       * (1200) ele ficava atras do modal: visivel no DOM, invisivel na tela, e
       * o clique em "Adicionar" caia na grade de produtos. Medido com
       * `elementFromPoint` em 05/11/2026 (simulacao das 3 marcas): o balcao
       * nunca conseguiu escolher o ponto da carne por aqui.
       */
      backdropClassName="choice-dialog-backdrop"
      bodyClassName="choice-dialog-body"
      footerClassName="choice-dialog-foot"
      footer={
        <>
          {touched && missing.length > 0 && (
            <p className="choice-dialog-blocked" role="alert">
              {t("modifiers.choice.blocked")}
            </p>
          )}
          <button type="button" onClick={onClose}>
            {t("modifiers.common.cancel")}
          </button>
          <button
            type="button"
            className="is-primary"
            onClick={confirm}
            disabled={
              detailQuery.isLoading ||
              detailQuery.isError ||
              blockedGroups.length > 0
            }
          >
            {t("modifiers.choice.add", {
              price: formatCurrency(unitPriceCents),
            })}
          </button>
        </>
      }
    >
      {detailQuery.isLoading ? (
        <p className="choice-dialog-state">{t("modifiers.choice.loading")}</p>
      ) : detailQuery.isError ? (
        <div className="choice-dialog-state" role="alert">
          <span>{t("modifiers.choice.loadError")}</span>
          <button type="button" onClick={() => void detailQuery.refetch()}>
            {t("common.retry")}
          </button>
        </div>
      ) : (
        <>
          {blockedGroups.length > 0 && (
            <p className="choice-dialog-blocked" role="alert">
              {t("modifiers.choice.groupWithoutOption", {
                name: blockedGroups[0].name,
              })}
            </p>
          )}
          <p className="choice-dialog-price">
            <span>{t("modifiers.choice.unitPrice")}</span>
            <strong>{formatCurrency(unitPriceCents)}</strong>
          </p>
          <ModifierSelector
            groups={groups}
            selections={selections}
            touched={touched}
            onChange={setSelections}
          />
        </>
      )}
    </Modal>
  );
}
