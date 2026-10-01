import { useId, useRef, type CSSProperties, type FormEvent } from "react";
import { ChevronRight, Sparkles } from "lucide-react";
import type { StorefrontLoyaltyTeaser } from "../../lib/api";
import { StoreMediaField } from "../../ui/components/StoreMediaField";
import { StorefrontFieldStatus, type StorefrontBlockProps } from "./storefront-v5-fields";
import "./storefront-club-teaser.css";

const DEFAULTS: StorefrontLoyaltyTeaser = {
  enabled: true, eyebrow: "CLUBE DA CASA", title: "Seu pedido vale recompensas",
  description: "Peça o que você gosta e troque seus pontos por recompensas.", imageUrl: null,
  backgroundFrom: "#173F36", backgroundTo: "#0C2B25", textColor: "#FFFFFF", accentColor: "#F8CD81",
  buttonLabel: "Conhecer o Clube", destination: "ACCOUNT", showPoints: true, showRate: true,
};
function accentText(hex: string) {
  const [red, green, blue] = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255)
    .map((value) => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  const luminance = .2126 * red + .7152 * green + .0722 * blue;
  return (luminance + .05) / .05 >= 1.05 / (luminance + .05) ? "#000000" : "#FFFFFF";
}
export function StorefrontClubTeaserEditor(props: StorefrontBlockProps) {
  const id = useId();
  const design = { ...DEFAULTS, ...props.data.loyaltyTeaser };
  const latestDesign = useRef(design);
  latestDesign.current = design;
  const busy = props.disabled || props.states.loyaltyTeaser?.state === "saving";
  const change = (patch: Partial<StorefrontLoyaltyTeaser>) => props.onDraft({ loyaltyTeaser: { ...latestDesign.current, ...patch } });
  const text = (key: "eyebrow" | "title" | "description" | "buttonLabel", label: string, maxLength: number) =>
    <div className="sfv__field" key={key}>
      <label htmlFor={`${id}-${key}`}>{label}</label>
      <input id={`${id}-${key}`} value={design[key] ?? ""} maxLength={maxLength} disabled={busy}
        required={key !== "description"} onChange={(event) => change({ [key]: event.target.value || (key === "description" ? null : "") })} />
    </div>;
  async function save(event: FormEvent) {
    event.preventDefault();
    await props.onCommit({ loyaltyTeaser: {
      ...design, eyebrow: design.eyebrow.trim(), title: design.title.trim(),
      description: design.description?.trim() || null, buttonLabel: design.buttonLabel.trim(),
    } });
  }
  const style = {
    "--sfc-from": design.backgroundFrom, "--sfc-to": design.backgroundTo,
    "--sfc-text": design.textColor, "--sfc-accent": design.accentColor,
    "--sfc-button-text": accentText(design.accentColor),
  } as CSSProperties;
  return <section className="sfp__block sfv__block sfc-editor" aria-labelledby={`${id}-heading`}>
    <h4 id={`${id}-heading`}>Banner do Clube</h4>
    <p className="sfv__hint">Convide seus clientes a ganhar recompensas no meio do cardápio. O saldo e a regra de pontos vêm do Clube.</p>
    <form onSubmit={(event) => void save(event)}>
      <div className="sfc-preview" data-custom-art={Boolean(design.imageUrl)} style={style} aria-label="Prévia do banner do Clube">
        <div><small><Sparkles size={12} />{design.eyebrow}</small><strong>{design.title}</strong>
          {design.description ? <p>{design.description}</p> : null}</div>
        <img src={design.imageUrl ?? "/assets/club-rewards-v1.webp"} width={512} height={512} alt="" />
        <span className="sfc-preview__action">{design.buttonLabel}<ChevronRight size={14} /></span>
      </div>
      <div className="sfv__field sfc-check">
        <label><input type="checkbox" checked={design.enabled} disabled={busy} onChange={(event) => change({ enabled: event.target.checked })} />Mostrar o banner no cardápio</label>
      </div>
      <fieldset className="sfc-group"><legend>Mensagem</legend>
        {text("eyebrow", "Chamada curta", 24)}
        {text("title", "Título", 48)}
        {text("description", "Descrição opcional", 96)}
      </fieldset>
      <fieldset className="sfc-group"><legend>Arte e cores</legend>
        <StoreMediaField kind="STORE_LOGO" value={design.imageUrl} label="Arte do banner" aspect={1}
          hint="Sem imagem personalizada, usamos a arte 3D do Clube. Escolha uma imagem quadrada, de preferência com fundo transparente."
          disabled={busy} storageConfigured={props.data.imageStorageActive}
          onDraft={(imageUrl) => change({ imageUrl })}
          onChange={(imageUrl) => props.onCommit({ loyaltyTeaser: { ...latestDesign.current, imageUrl } })} />
        <div className="sfc-colors">{([
          ["backgroundFrom", "Fundo inicial"], ["backgroundTo", "Fundo final"],
          ["textColor", "Texto"], ["accentColor", "Botão"],
        ] as const).map(([key, label]) => <div className="sfv__field" key={key}>
          <label htmlFor={`${id}-${key}`}>{label}</label>
          <div className="sfc-color"><input id={`${id}-${key}`} type="color" value={design[key]} disabled={busy}
            onChange={(event) => change({ [key]: event.target.value.toUpperCase() })} /><span>{design[key]}</span></div>
        </div>)}</div>
        <p className="sfv__hint">O sistema verifica o contraste do texto antes de salvar.</p>
      </fieldset>
      <fieldset className="sfc-group"><legend>O que o cliente pode fazer</legend>
        {text("buttonLabel", "Texto do botão", 32)}
        <div className="sfv__field"><label htmlFor={`${id}-destination`}>Ao tocar, abrir</label>
          <select id={`${id}-destination`} value={design.destination} disabled={busy}
            onChange={(event) => change({ destination: event.target.value as StorefrontLoyaltyTeaser["destination"] })}>
            <option value="ACCOUNT">Conta e Clube</option><option value="COUPONS">Cupons desta filial</option>
          </select></div>
        <div className="sfv__field sfc-check"><label><input type="checkbox" checked={design.showRate} disabled={busy}
          onChange={(event) => change({ showRate: event.target.checked })} />Mostrar quantos pontos cada R$ 1 rende</label></div>
        <div className="sfv__field sfc-check"><label><input type="checkbox" checked={design.showPoints} disabled={busy}
          onChange={(event) => change({ showPoints: event.target.checked })} />Mostrar o saldo do cliente conectado</label></div>
      </fieldset>
      <div className="sfc-actions"><button className="sfp__btn sfp__btn--primary" type="submit" disabled={busy}>Salvar banner</button>
        <button className="sfp__btn" type="button" disabled={busy} onClick={() => change(DEFAULTS)}>Usar visual padrão</button>
        <StorefrontFieldStatus {...props} field="loyaltyTeaser" />
      </div>
    </form>
  </section>;
}
