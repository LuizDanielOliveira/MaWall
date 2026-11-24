/**
 * A FOLHA LOJAS: todas as lojas e canais conectados (sem lente), e a pagina
 * de pausa dentro dela (`?folha=pausa&loja=<id|todas>`).
 *
 * Lista: "Pausar todas as lojas" e a primeira acao; cada canal numa linha
 * com o estado, quem fez e a frase do servidor; "Reabrir" e um toque, sem
 * confirmacao. Depois de uma escrita, cada canal confirma na propria linha;
 * o que falhou fica na linha com "Tentar de novo"; "Desfazer" / "Pausar de
 * novo" por 10 s no topo. Nada trava a tela.
 *
 * Pausa: canais como fichas (abertos ja marcados), prazos 30 min / 1 h / 2 h
 * / "Ate fechar hoje" (so com fechamento informado), a linha fixa do que
 * continua, e o botao com a frase exata. Tocar dispara e volta para a lista,
 * onde o retorno aparece; a folha nunca fecha sem resposta.
 */
import { memo, useEffect, useState, useRef } from "react";
import {
  DONO_PAUSE_DEFAULT,
  durationOptions,
  pauseButton,
  pauseChips,
  pausePairs,
  pauseTiming,
  targetStores,
} from "../../../lib/dono-stores-model";
import type { ChannelKey } from "../../contract";
import { serverNow } from "../../data/clock";
import { usePauseStores } from "../../data/mutations";
import { useStores } from "../../data/queries";
import { useApp, useRoute } from "../../shell/context";
import { useNavigatorOnline, useTick } from "../../shell/hooks";
import { Button, ChipGroup, EmptyState, ErrorLine, Sheet, Skeleton } from "../../ui";
import { say, t, type ScreenKey } from "../texts";
import { StoresList } from "./StoresList";
import "./lojas.css";

type Form = { target: string; channels: ChannelKey[]; option: string };

export const StoresSheet = memo(function StoresSheet() {
  const { nav, can, region } = useApp();
  const route = useRoute();
  const open = route.folha === "lojas" || route.folha === "pausa";
  const page = route.folha === "pausa" ? "pausa" : "lista";
  const target = page === "pausa" ? (route.loja === "todas" || !route.loja ? "all" : route.loja) : "all";
  const query = useStores(open);
  const stores = query.data ?? null;
  const online = useNavigatorOnline();
  useTick(15_000, open && page === "pausa");
  const { pause } = usePauseStores();
  // A escrita que a lista acompanha no topo (a ultima disparada desta folha).
  const [followId, setFollowId] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);

  const nowMs = serverNow();
  const chips = page === "pausa" ? pauseChips(stores, target, nowMs) : [];
  const defaults: Form = {
    target,
    channels: chips.filter((chip) => chip.preselected).map((chip) => chip.key),
    option: DONO_PAUSE_DEFAULT,
  };
  const current = form && form.target === target ? form : defaults;
  const durations = durationOptions(stores?.closesAt ?? null, nowMs, region);
  const option = durations.some((item) => item.id === current.option) ? current.option : DONO_PAUSE_DEFAULT;
  const pairs = page === "pausa" ? pausePairs(stores, target, current.channels) : [];
  const go = pauseButton({ pairs, optionId: option, nowMs, region, closesAt: stores?.closesAt ?? null, offline: !online });

  // Ao sair da pagina de pausa, a proxima abre com as escolhas do zero.
  const leaving = useRef(false);
  useEffect(() => {
    if (page !== "pausa") setForm(null);
    leaving.current = false;
  }, [page]);

  const submit = () => {
    // O segundo toque chega antes de a pagina trocar: sem isto voltava duas telas.
    if (go.disabled || !can?.storesPause || leaving.current) return;
    leaving.current = true;
    const handle = pause(pairs, pauseTiming(option));
    setFollowId(handle.id);
    nav.back();
  };

  const storeName = target === "all" ? null : targetStores(stores, target)[0]?.name ?? null;
  const title =
    page === "pausa"
      ? target === "all"
        ? t("pause.title.all")
        : t("pause.title.store", { store: storeName ?? "" })
      : t("stores.title");

  return (
    <Sheet
      open={open}
      onClose={nav.close}
      title={title}
      tall
      back={page === "pausa" ? nav.back : undefined}
      pageKey={page}
      depth={page === "pausa" ? 1 : 0}
      footer={
        page === "pausa" && chips.length > 0 ? (
          <Button variant="primary" full size="lg" disabled={go.disabled} onPress={submit} className="dn-lojas__go">
            {say(go)}
          </Button>
        ) : undefined
      }
    >
      {page === "lista" ? (
        <StoresList
          query={query}
          focusStoreId={route.loja}
          followId={followId}
          onFollow={setFollowId}
          online={online}
        />
      ) : !stores ? (
        query.isError ? (
          <ErrorLine message={t("stores.error")} busy={query.isFetching} onRetry={() => void query.refetch()} />
        ) : (
          <Skeleton lines={3} height="3rem" />
        )
      ) : chips.length === 0 ? (
        <EmptyState icon="store" title={t("pause.gone")} />
      ) : (
        <div className="dn-lojas__pause">
          <p className="dn-lojas__lead">{t("pause.lead")}</p>
          <ChipGroup
            mode="multiple"
            label={t("pause.channels")}
            value={current.channels}
            onChange={(next) => setForm({ ...current, option, channels: next as ChannelKey[] })}
            options={chips.map((chip) => ({
              value: chip.key,
              label: t(chip.nameKey as ScreenKey),
              disabled: !chip.selectable,
            }))}
          />
          {chips
            .filter((chip) => chip.note && (!chip.selectable || current.channels.includes(chip.key)))
            .map((chip) => (
              <p key={chip.key} className="dn-lojas__note" data-dn-message="">
                {t("pause.noteLine", { channel: t(chip.nameKey as ScreenKey), note: chip.note ?? "" })}
              </p>
            ))}
          <p className="dn-lojas__keep" data-dn-message="">
            {t("pause.keep")}
          </p>
          <ChipGroup
            mode="single"
            label={t("pause.when")}
            value={option}
            onChange={(next) => setForm({ ...current, option: next })}
            options={durations.map((item) => ({ value: item.id, label: t(item.labelKey as ScreenKey) }))}
          />
        </div>
      )}
    </Sheet>
  );
});
