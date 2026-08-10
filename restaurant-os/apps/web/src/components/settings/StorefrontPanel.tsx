import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, ExternalLink, Link2, TriangleAlert } from "lucide-react";
import {
  api,
  type StorefrontConfig,
  type StorefrontConfigInput,
} from "../../lib/api";
import "./storefront-panel.css";

type Props = {
  token: string | null;
  canManage: boolean;
};

/**
 * A origem publica do storefront. Em desenvolvimento o app do cardapio roda
 * numa porta propria; em producao vem da variavel de build, porque o link e de
 * outro dominio — o admin e a loja publica NAO compartilham origem de proposito.
 */
const STOREFRONT_ORIGIN =
  (import.meta.env.VITE_STOREFRONT_ORIGIN as string | undefined) ??
  (import.meta.env.DEV ? "http://localhost:5176" : window.location.origin);

function linkFor(slug: string) {
  return `${STOREFRONT_ORIGIN}/pedir/${slug}`;
}

/** Mesma forma canonica que o backend aceita. Validar aqui evita ida a rede. */
const SLUG_SHAPE = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;

function normalize(raw: string) {
  return raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

export function StorefrontPanel({ token, canManage }: Props) {
  const queryClient = useQueryClient();
  const [slugDraft, setSlugDraft] = useState("");
  const [copied, setCopied] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["storefront-config"],
    queryFn: () => api.storefront.config(token as string),
    enabled: Boolean(token),
  });

  useEffect(() => {
    if (data?.slug) setSlugDraft(data.slug);
  }, [data?.slug]);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["storefront-config"] });

  const claim = useMutation({
    mutationFn: (slug: string) =>
      api.storefront.claimSlug(token as string, slug),
    onSuccess: () => {
      setFailure(null);
      void invalidate();
    },
    onError: (error: unknown) =>
      setFailure(
        error instanceof Error ? error.message : "Nao foi possivel salvar.",
      ),
  });

  const update = useMutation({
    // O que ENTRA no PUT, nao o que sai do GET: `slug` e `retiredSlugs` sao de
    // leitura, e o backend rejeita corpo com campo desconhecido.
    mutationFn: (patch: Partial<StorefrontConfigInput>) =>
      api.storefront.update(token as string, patch),
    onSuccess: () => {
      setFailure(null);
      void invalidate();
    },
    onError: (error: unknown) =>
      setFailure(
        error instanceof Error ? error.message : "Nao foi possivel salvar.",
      ),
  });

  if (isLoading || !data) {
    return <p className="sfp__loading">Carregando…</p>;
  }

  const normalized = normalize(slugDraft);
  const slugChanged = normalized !== (data.slug ?? "");
  const slugValid = SLUG_SHAPE.test(normalized);

  async function copyLink(slug: string) {
    try {
      await navigator.clipboard.writeText(linkFor(slug));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Area de transferencia bloqueada (http, permissao negada): o link fica
      // visivel na tela de qualquer forma, entao nao ha o que reportar.
    }
  }

  return (
    <div className="sfp">
      <header className="sfp__head">
        <h3>Link público de pedidos</h3>
        <p>
          Um endereço só seu para compartilhar com seus clientes. Quem abrir vê
          o cardápio e faz o pedido sem precisar de conta.
        </p>
      </header>

      {failure ? (
        <p className="sfp__failure" role="alert">
          <TriangleAlert size={14} /> {failure}
        </p>
      ) : null}

      <section className="sfp__block">
        <label className="sfp__field">
          <span className="sfp__label">Endereço do link</span>
          <div className="sfp__slug">
            <span className="sfp__prefix">{STOREFRONT_ORIGIN}/pedir/</span>
            <input
              type="text"
              value={slugDraft}
              onChange={(event) => setSlugDraft(event.target.value)}
              onBlur={() => setSlugDraft(normalize(slugDraft))}
              placeholder="nome-do-seu-restaurante"
              disabled={!canManage}
              spellCheck={false}
              autoCapitalize="off"
            />
          </div>
          {/* O aviso mais importante da tela. Sem ele, o dono troca o endereco
              achando que e reversivel e descobre depois que o cartao impresso
              parou de funcionar. */}
          <p className="sfp__hint">
            Letras minúsculas, números e hífen. Ao trocar, o endereço anterior
            continua funcionando e redireciona para o novo — mas fica reservado
            para sempre e não pode ser usado por outro restaurante.
          </p>
        </label>

        {slugChanged ? (
          <button
            type="button"
            className="sfp__btn sfp__btn--primary"
            disabled={!slugValid || claim.isPending || !canManage}
            onClick={() => claim.mutate(normalized)}
          >
            {claim.isPending ? "Salvando…" : "Salvar endereço"}
          </button>
        ) : null}
      </section>

      {data.slug ? (
        <section className="sfp__block sfp__block--link">
          <div className="sfp__linkrow">
            <Link2 size={16} />
            <code className="sfp__url">{linkFor(data.slug)}</code>
          </div>
          <div className="sfp__actions">
            <button
              type="button"
              className="sfp__btn sfp__btn--ghost"
              onClick={() => void copyLink(data.slug as string)}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? "Copiado" : "Copiar link"}
            </button>
            <a
              className="sfp__btn sfp__btn--ghost"
              href={linkFor(data.slug)}
              target="_blank"
              rel="noreferrer noopener"
            >
              <ExternalLink size={14} />
              Abrir
            </a>
          </div>
        </section>
      ) : null}

      <section className="sfp__block">
        <Toggle
          label="Link publicado"
          hint={
            data.enabled
              ? "Seus clientes conseguem abrir o link e pedir agora."
              : "O link responde como inexistente. Ninguém consegue pedir."
          }
          checked={data.enabled}
          disabled={!canManage || !data.slug}
          onChange={(enabled) => update.mutate({ enabled })}
        />

        {/* As duas modalidades decidem o que o cliente ve na primeira tela do
            link. Elas moram no banco desde o comeco, mas nao tinham como ser
            mudadas: a loja nascia so com retirada e a entrega inteira ficava
            inalcancavel. */}
        <Toggle
          label="Aceitar retirada"
          hint={
            data.acceptsPickup
              ? "O cliente pode escolher buscar o pedido na loja."
              : "Ninguem consegue pedir para buscar na loja; sobra apenas a entrega."
          }
          checked={data.acceptsPickup}
          disabled={!canManage}
          onChange={(acceptsPickup) => update.mutate({ acceptsPickup })}
        />

        <Toggle
          label="Aceitar entrega"
          hint={
            data.acceptsDelivery
              ? "O cliente informa o endereco, o sistema calcula a taxa e o pedido nasce como entrega."
              : "O link nao oferece entrega. Marque antes onde a filial fica, em Entregas, ou a taxa sai zerada."
          }
          checked={data.acceptsDelivery}
          disabled={!canManage}
          onChange={(acceptsDelivery) => update.mutate({ acceptsDelivery })}
        />

        {/*
          O INTERRUPTOR VOLTOU A FUNCIONAR.

          Ele passou um tempo desligado e rotulado como "ainda nao esta em
          funcionamento", porque gravava a preferencia e nenhum ponto do caminho
          de entrada lia o valor — o dono podia liga-lo e seguir com pedidos
          parados, acreditando estar no automatico.

          Agora o aceite automatico chama o MESMO caminho do aceite humano: as
          mesmas travas de preco divergente, item esgotado e prazo vencido. Se
          alguma barrar, o pedido volta para a fila e espera decisao — que e o
          comportamento correto, porque preco que mudou no meio do caminho e
          decisao de gente.

          O texto assume os dois lados da escolha, porque os dois sao legitimos
          e dependem de haver alguem olhando a tela.
        */}
        <Toggle
          label="Aceitar pedidos automaticamente"
          hint={
            data.autoAccept
              ? "O pedido do link vira comanda sozinho e vai para a cozinha. Se o preço tiver mudado ou faltar item, ele volta para a fila esperando você."
              : "Cada pedido do link espera você aceitar antes de virar comanda. É o mais seguro."
          }
          checked={data.autoAccept}
          disabled={!canManage}
          onChange={(autoAccept) => update.mutate({ autoAccept })}
        />
      </section>

      <section className="sfp__block sfp__grid">
        <NumberField
          label="Pedido mínimo"
          unit="R$"
          value={data.minOrderCents / 100}
          step={1}
          disabled={!canManage}
          onCommit={(value) =>
            update.mutate({ minOrderCents: Math.round(value * 100) })
          }
        />
        <NumberField
          label="Preparo — mínimo"
          unit="min"
          value={data.prepMinutesMin}
          step={5}
          disabled={!canManage}
          onCommit={(value) =>
            update.mutate({ prepMinutesMin: Math.round(value) })
          }
        />
        <NumberField
          label="Preparo — máximo"
          unit="min"
          value={data.prepMinutesMax}
          step={5}
          disabled={!canManage}
          onCommit={(value) =>
            update.mutate({ prepMinutesMax: Math.round(value) })
          }
        />
      </section>

      <section className="sfp__block">
        <label className="sfp__field">
          <span className="sfp__label">Aviso no topo da loja</span>
          <input
            type="text"
            value={data.notice ?? ""}
            maxLength={200}
            disabled={!canManage}
            onChange={(event) =>
              queryClient.setQueryData<StorefrontConfig>(
                ["storefront-config"],
                (current) =>
                  current
                    ? { ...current, notice: event.target.value }
                    : current,
              )
            }
            onBlur={(event) =>
              update.mutate({ notice: event.target.value.trim() || null })
            }
            placeholder="Ex.: hoje a entrega sai só até as 22h"
          />
          <p className="sfp__hint">
            Aparece para todo mundo que abrir o link. Deixe vazio para não
            mostrar nada.
          </p>
        </label>
      </section>

      {data.retiredSlugs.length > 0 ? (
        <section className="sfp__block">
          <span className="sfp__label">Endereços anteriores</span>
          <p className="sfp__hint">
            Continuam redirecionando para o link atual e seguem reservados.
          </p>
          <ul className="sfp__retired">
            {data.retiredSlugs.map((slug) => (
              <li key={slug}>
                <code>/pedir/{slug}</code>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function Toggle({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="sfp__toggle">
      <div className="sfp__toggle-text">
        <span className="sfp__label">{label}</span>
        <p className="sfp__hint">{hint}</p>
      </div>
      <label className="sfp__switch">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span aria-hidden="true" />
      </label>
    </div>
  );
}

function NumberField({
  label,
  unit,
  value,
  step,
  disabled,
  onCommit,
}: {
  label: string;
  unit: string;
  value: number;
  step: number;
  disabled?: boolean;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => setDraft(String(value)), [value]);

  return (
    <label className="sfp__field">
      <span className="sfp__label">{label}</span>
      <div className="sfp__number">
        <span className="sfp__unit">{unit}</span>
        <input
          type="number"
          inputMode="decimal"
          value={draft}
          step={step}
          min={0}
          disabled={disabled}
          onChange={(event) => setDraft(event.target.value)}
          // Salva ao SAIR do campo, nao a cada tecla: digitar "20" nao pode
          // gravar "2" no caminho.
          onBlur={() => {
            const parsed = Number(draft);
            if (Number.isFinite(parsed) && parsed >= 0) onCommit(parsed);
            else setDraft(String(value));
          }}
        />
      </div>
    </label>
  );
}
