/**
 * A LENTE DE MARCA no topo: o que a pessoa esta vendo, e a folha para trocar.
 *
 * Sem `branch.manage` (a lista de marcas exige) ou com uma marca so, fica um
 * rotulo fixo "Todas as marcas", sem botao que nao leva a lugar nenhum.
 * Na folha, cada opcao mostra quanto vendeu hoje quando a pessoa ve vendas (a
 * MESMA leitura da aba Hoje em "Todas": nada de pedido a mais).
 */
import { useQuery } from "@tanstack/react-query";
import { useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { ownerApi, ownerKeys } from "./owner-api";
import { BrandMark } from "./ui/Marks";
import { OwnerIcon } from "./ui/Icon";
import { Sheet, type SheetPage } from "./ui/Sheet";
import { useBranchDay } from "./use-branch-day";
import { useOwner } from "./use-owner";

export function LensButton() {
  const { t } = useTranslation();
  const { lens, access, money } = useOwner();
  const day = useBranchDay();
  const [open, setOpen] = useState(false);

  const sales = useQuery({
    queryKey: ownerKeys.channels(day, null),
    queryFn: ({ signal }) => ownerApi.channels(day, null, { signal }),
    enabled: open && access.can.sales && lens.selectable,
    staleTime: 30_000,
  });

  const mark =
    lens.brandId === null ? (
      <BrandMark app size={28} />
    ) : (
      <BrandMark
        name={lens.brandId === "none" ? t("owner.lens.main") : lens.label}
        logoUrl={lens.brand?.logoUrl ?? null}
        size={28}
      />
    );

  if (!lens.selectable) {
    return (
      <div className="ow-lens ow-lens--static">
        {mark}
        <span className="ow-lens__name">{lens.label}</span>
      </div>
    );
  }

  const salesOf = (id: string | null) => {
    const report = sales.data;
    if (!report || !access.can.sales) return null;
    const cents =
      id === null
        ? report.totals.revenueCents
        : id === "none"
          ? (report.withoutBrand?.totalCents ?? 0)
          : (report.byBrand?.find((row) => row.brandId === id)?.totalCents ?? 0);
    return cents > 0 ? t("owner.lens.sales", { value: money(cents) }) : t("owner.lens.noSale");
  };

  const pages: SheetPage[] = open
    ? [
        {
          key: "lente",
          title: t("owner.lens.sheetTitle"),
          content: (
            <div className="ow-options" data-ow-equal="lens-options">
              {lens.options.map((option, index) => {
                const name =
                  option.id === null
                    ? t("owner.lens.all")
                    : option.main
                      ? t("owner.lens.main")
                      : (option.name ?? "");
                const line = access.can.sales ? salesOf(option.id) : null;
                return (
                  <button
                    key={option.id ?? "todas"}
                    type="button"
                    className="ow-option ow-in"
                    style={{ "--ow-i": index } as CSSProperties}
                    aria-pressed={option.id === lens.brandId}
                    onClick={() => {
                      lens.select(option.id);
                      setOpen(false);
                    }}
                  >
                    {option.id === null ? (
                      <BrandMark app size={40} />
                    ) : (
                      <BrandMark name={name} logoUrl={option.logoUrl} size={40} />
                    )}
                    <span className="ow-option__text">
                      <span>{name}</span>
                      {access.can.sales ? (
                        <small>{line ?? " "}</small>
                      ) : null}
                    </span>
                    <span className="ow-option__tick" aria-hidden="true">
                      <OwnerIcon name="check" />
                    </span>
                  </button>
                );
              })}
            </div>
          ),
        },
      ]
    : [];

  return (
    <>
      <button
        type="button"
        className="ow-lens"
        aria-haspopup="dialog"
        aria-label={t("owner.lens.choose", { name: lens.label })}
        onClick={() => setOpen(true)}
      >
        {mark}
        <span className="ow-lens__name">{lens.label}</span>
        <OwnerIcon name="down" className="ow-lens__chev" />
      </button>
      <Sheet pages={pages} onClose={() => setOpen(false)} />
    </>
  );
}
