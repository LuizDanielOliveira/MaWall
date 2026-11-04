import { MAIN_STORE_ID, useBrandLens } from "../../lib/brand-lens";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Palette, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, api, type BranchSettings } from "../../lib/api";
import {
  ACCENT_PRESETS,
  DEFAULT_ACCENT,
  applyAccentColor,
  previewAccentColor,
  derivePreview,
} from "../../design-system/v2/accent-runtime";
import { useToast } from "../../ui/components";
import { Button } from "../../ui/components/Button";
import "./personal-workspaces.css";

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

function normalizeHex(raw: string): string | null {
  const value = raw.trim().startsWith("#") ? raw.trim() : `#${raw.trim()}`;
  return HEX_RE.test(value) ? value.toLowerCase() : null;
}

export function PersonalizationPanel({
  token,
  canManage,
}: {
  token: string | null;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();

  const settingsQuery = useQuery({
    queryKey: ["branch-settings"],
    queryFn: () => api.branchSettings(token as string),
    enabled: Boolean(token),
  });
  const savedAccent = settingsQuery.data?.accentColor ?? null;

  // Cor em edição (null = coral padrão). Preview aplica ao vivo; ao desmontar
  // sem salvar, restaura a cor persistida.
  const [draft, setDraft] = useState<string | null>(savedAccent);
  const [customText, setCustomText] = useState(savedAccent ?? DEFAULT_ACCENT);
  const savedRef = useRef(savedAccent);
  savedRef.current = savedAccent;

  useEffect(() => {
    setDraft(savedAccent);
    setCustomText(savedAccent ?? DEFAULT_ACCENT);
  }, [savedAccent]);

  // Preview ao vivo da cor escolhida; restaura o valor salvo ao sair.
  useEffect(() => {
    previewAccentColor(draft);
    return () => applyAccentColor(savedRef.current);
  }, [draft]);

  const dirty = (draft ?? null) !== (savedAccent ?? null);
  const effective = draft ?? DEFAULT_ACCENT;
  // Esta cor e a do painel da filial; a da marca se muda no cadastro dela.
  const lensBrand = useBrandLens().activeBrand;
  const preview = useMemo(() => derivePreview(effective), [effective]);

  const save = useMutation({
    mutationFn: () =>
      api.updateBranchSettings(token as string, { accentColor: draft }),
    onSuccess: (updated: BranchSettings) => {
      queryClient.setQueryData(["branch-settings"], updated);
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
      applyAccentColor(updated.accentColor ?? null);
      toast.success(
        t("settings.personalization.saved", "Cor do sistema atualizada."),
      );
    },
    onError: (error: unknown) => {
      const message =
        error instanceof ApiError &&
        (error.payload as { message?: string } | undefined)?.message
          ? (error.payload as { message: string }).message
          : t("settings.personalization.saveError", "Não foi possível salvar.");
      toast.danger(message);
    },
  });

  function pick(hex: string) {
    const normalized = normalizeHex(hex);
    if (!normalized) return;
    setDraft(normalized);
    setCustomText(normalized);
  }

  const customValid = normalizeHex(customText) !== null;

  if (settingsQuery.isLoading) {
    return (
      <p className="pws-context" role="status">
        {t("settings.personalWorkspace.loading")}
      </p>
    );
  }
  if (!settingsQuery.data || settingsQuery.isError) {
    return (
      <div className="pws-context" role="alert">
        <p>{t("settings.personalWorkspace.unavailable")}</p>
        <Button
          type="button"
          variant="secondary"
          onClick={() => void settingsQuery.refetch()}
        >
          {t("common.retry")}
        </Button>
      </div>
    );
  }

  return (
    <div className="set-panel personalization-panel pws-color">
      <div className="set-panel-head">
        <span className="cc-kicker">
          <Palette size={13} />
          {t("settings.personalization.kicker", "Personalização")}
        </span>
        <h3>{t("settings.personalization.title", "Cor do sistema")}</h3>
        {lensBrand && lensBrand.id !== MAIN_STORE_ID ? (
          <p>{t("shell.brand.personalization", { name: lensBrand.name })}</p>
        ) : null}
        {/*
          O ALCANCE DIZ A VERDADE. O texto antigo prometia "toda a operacao" e
          parava ai — mas a cor tambem atravessa para a LOJA PUBLICA: o payload
          do link (`public-store.controller.ts`) devolve `accentColor` e a
          vitrine pinta botoes e destaques com ela. Quem escolhia um tom "de
          uso interno" estava mudando a cara da loja diante do cliente sem ter
          como saber. O subtitulo agora conta o alcance inteiro, e a linha de
          aviso repete o lado que surpreende — sem defaultValue inline, porque
          a verdade mora nos DOIS catalogos, nao numa string embutida.
        */}
        <p>{t("settings.personalization.subtitle")}</p>
        <em className="set-warn">
          {t("settings.personalization.publicScope")}
        </em>
      </div>

      {/* Prévia da cor derivada, clara e escura. */}
      {preview && (
        <section
          className="pz-preview"
          aria-label={t("settings.personalWorkspace.color.preview")}
        >
          <div className="pws-preview-caption">
            <strong>{t("settings.personalWorkspace.color.preview")}</strong>
            <span>
              {t(`settings.personalWorkspace.${dirty ? "draft" : "saved"}`)}
            </span>
          </div>
          <div
            className="pz-preview-card is-light"
            style={
              {
                "--pz-bg": "#f3efe7",
                "--pz-surface": "#ffffff",
                "--pz-text": "#201c18",
                "--pz-brand": preview.brand,
                "--pz-soft": preview.soft,
                "--pz-on": preview.onBrand,
                "--pz-strong": preview.strong,
              } as React.CSSProperties
            }
          >
            <span className="pz-preview-label">
              {t("settings.personalization.previewLight", "Claro")}
            </span>
            <div className="pws-sample-order">
              <div className="pws-sample-head">
                <span>{t("settings.personalWorkspace.example")}</span>
                <span>01</span>
              </div>
              <strong>{t("settings.personalWorkspace.color.order")}</strong>
              <span className="pz-preview-chip">
                {t("settings.personalWorkspace.color.preparing")}
              </span>
              <span className="pz-preview-btn">
                {t("settings.personalWorkspace.color.ready")}
              </span>
            </div>
          </div>
          <div
            className="pz-preview-card is-dark"
            style={
              {
                "--pz-bg": "#171719",
                "--pz-surface": "#252529",
                "--pz-text": "#f5f1eb",
                "--pz-brand": preview.brandDark,
                "--pz-soft": "rgba(0,0,0,0)",
                "--pz-on": "#1c0d07",
                "--pz-strong": preview.brandDark,
              } as React.CSSProperties
            }
          >
            <span className="pz-preview-label">
              {t("settings.personalization.previewDark", "Escuro")}
            </span>
            <div className="pws-sample-order">
              <div className="pws-sample-head">
                <span>{t("settings.personalWorkspace.example")}</span>
              </div>
              <strong>{t("settings.personalWorkspace.color.store")}</strong>
              <span className="pz-preview-btn">
                {t("settings.personalWorkspace.color.menu")}
              </span>
            </div>
          </div>
          <p className="pws-eyebrow">
            {t("settings.personalWorkspace.color.impact")}
          </p>
        </section>
      )}

      {/* Presets */}
      <div className="pz-section">
        <span className="pz-section-label">
          {t("settings.personalization.presets", "Cores sugeridas")}
        </span>
        <div className="pz-swatches" role="group">
          {ACCENT_PRESETS.map((preset) => {
            const isActive =
              (draft ?? DEFAULT_ACCENT).toLowerCase() ===
              preset.hex.toLowerCase();
            const isDefault = preset.hex.toLowerCase() === DEFAULT_ACCENT;
            return (
              <button
                key={preset.id}
                type="button"
                className={isActive ? "pz-swatch is-active" : "pz-swatch"}
                style={{ background: preset.hex }}
                disabled={!canManage}
                onClick={() => pick(preset.hex)}
                aria-pressed={isActive}
                aria-label={t(`settings.personalization.preset.${preset.id}`, {
                  defaultValue: preset.id,
                })}
                title={
                  isDefault
                    ? t("settings.personalization.defaultTag", "Padrão")
                    : undefined
                }
              >
                {isActive && <Check size={15} />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Cor personalizada */}
      <div className="pz-section">
        <span className="pz-section-label">
          {t("settings.personalization.custom", "Cor personalizada")}
        </span>
        <div className="pz-custom">
          <input
            type="color"
            className="pz-color-input"
            value={normalizeHex(customText) ?? DEFAULT_ACCENT}
            disabled={!canManage}
            onChange={(event) => pick(event.target.value)}
            aria-label={t(
              "settings.personalization.pickerAria",
              "Seletor de cor",
            )}
          />
          <span className="ds-input pz-hex">
            <input
              value={customText}
              disabled={!canManage}
              spellCheck={false}
              onChange={(event) => {
                setCustomText(event.target.value);
                const normalized = normalizeHex(event.target.value);
                if (normalized) setDraft(normalized);
              }}
              placeholder="#c63817"
              aria-label={t("settings.personalization.hexAria", "Código hex")}
            />
          </span>
          {!customValid && customText.trim().length > 0 && (
            <span className="pz-hex-hint">
              {t("settings.personalization.hexHint", "Use um hex #rrggbb.")}
            </span>
          )}
        </div>
      </div>

      {/* Ações */}
      <div className="pz-actions">
        <Button
          type="button"
          variant="primary"
          iconLeft={<Check size={16} aria-hidden="true" />}
          disabled={!canManage || !dirty || save.isPending}
          onClick={() => save.mutate()}
        >
          {save.isPending
            ? t("common.saving", "Salvando…")
            : t("settings.personalization.apply", "Aplicar cor")}
        </Button>
        <Button
          type="button"
          variant="secondary"
          iconLeft={<RotateCcw size={15} aria-hidden="true" />}
          disabled={!canManage || (draft === null && !dirty)}
          onClick={() => {
            setDraft(null);
            setCustomText(DEFAULT_ACCENT);
          }}
          title={t(
            "settings.personalization.resetHint",
            "Voltar ao coral padrão",
          )}
        >
          {t("settings.personalization.reset", "Restaurar padrão")}
        </Button>
      </div>

      {!canManage && (
        <p className="pz-readonly">
          {t(
            "settings.personalization.readonly",
            "Você não tem permissão para alterar a cor do sistema.",
          )}
        </p>
      )}
    </div>
  );
}
