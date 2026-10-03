/*
 * O CELULAR EM MINIATURA dos cartoes e das escolhas (SPEC §1.2 item 15): um
 * pedaco do que o cliente ve com cada opcao — capa ou promocoes na entrada,
 * pagina ou painel no produto, uma pagina ou etapas na finalizacao.
 *
 * Desenhado so com a folha (`storefront-cards.css`, tokens) e as imagens REAIS
 * da filial (capa, logo, foto de produto, banner) passadas por estilo inline.
 * Sem imagem, a cor da filial; sem cor, o tom neutro do sistema. Nunca uma
 * foto inventada.
 */
export type MiniPhoneKind =
  "CAPA" | "PROMO" | "PAGE" | "SHEET" | "SINGLE" | "STEPS";

export function MiniPhone({
  kind,
  size = "md",
  cover,
  logo,
  accent,
  product,
  banner,
}: {
  kind: MiniPhoneKind;
  size?: "sm" | "md" | "lg";
  cover?: string | null;
  logo?: string | null;
  accent?: string | null;
  product?: string | null;
  banner?: string | null;
}) {
  const image = (url?: string | null) =>
    url ? { backgroundImage: `url("${url}")` } : undefined;
  const tint = accent ? { backgroundColor: accent } : undefined;
  return (
    <span
      className={`sfx-mini sfx-mini--${size} sfx-mini--${kind.toLowerCase()}`}
      aria-hidden="true"
    >
      {kind === "CAPA" ? (
        <span className="sfx-mini__cover" style={image(cover) ?? tint}>
          <span className="sfx-mini__logo" style={image(logo)} />
        </span>
      ) : null}
      {kind === "PROMO" ? (
        <>
          <span className="sfx-mini__bar" />
          <span className="sfx-mini__banner" style={image(banner) ?? tint} />
        </>
      ) : null}
      {kind === "PAGE" ? (
        <span className="sfx-mini__photo" style={image(product) ?? tint} />
      ) : null}
      {kind === "SHEET" ? (
        <>
          <span className="sfx-mini__dim" style={image(cover) ?? tint} />
          <span className="sfx-mini__sheet">
            <span className="sfx-mini__photo" style={image(product) ?? tint} />
            <i />
            <i />
          </span>
        </>
      ) : null}
      {kind === "STEPS" ? (
        <span className="sfx-mini__steps">
          <i className="is-on" style={tint} />
          <i />
          <i />
        </span>
      ) : null}
      {kind === "SHEET" ? null : (
        <span className="sfx-mini__lines">
          <i />
          <i />
          {kind === "SINGLE" || kind === "STEPS" ? (
            <>
              <i />
              <i />
            </>
          ) : null}
        </span>
      )}
    </span>
  );
}
