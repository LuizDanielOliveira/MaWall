import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ExternalLink, MapPin } from "lucide-react";
import type { ChatPlace } from "../../lib/api";
import "./sinapse-places.css";

/*
 * OS LUGARES DA RESPOSTA, NUM MAPA DE VERDADE (16/10/2026).
 *
 * "Quem sao meus concorrentes?" pede nomes e onde ficam. O servidor so
 * devolve lugar cujo nome esta escrito numa pagina que a ALI leu nesta
 * pergunta; a consulta do mapa e o nome + a regiao. O mapa embutido e o do
 * Google Maps, que acha o lugar real (endereco, nota, horario) sem a tela
 * inventar coordenada. Cada lugar leva a pagina de onde veio e, quando ha, o
 * perfil do Instagram.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

function mapEmbedUrl(query: string, locale: string): string {
  const params = new URLSearchParams({
    q: query,
    z: "15",
    output: "embed",
    hl: locale,
  });
  return `https://maps.google.com/maps?${params.toString()}`;
}

function mapSearchUrl(query: string): string {
  const params = new URLSearchParams({ api: "1", query });
  return `https://www.google.com/maps/search/?${params.toString()}`;
}

function profileUrl(handle: string): string | null {
  const name = handle.replace(/^@/, "");
  return /^[A-Za-z0-9._]{2,30}$/.test(name)
    ? `https://www.instagram.com/${name}/`
    : null;
}

export function SinapsePlaces({
  places,
  live,
}: {
  places: readonly ChatPlace[];
  live: boolean;
}) {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const [selected, setSelected] = useState(0);
  if (places.length === 0) return null;
  const current = places[Math.min(selected, places.length - 1)];
  const locale = i18n.resolvedLanguage ?? i18n.language ?? "pt-BR";

  return (
    <section
      className={`bchat-places${live ? " is-live" : ""}`}
      aria-labelledby={titleId}
    >
      <header className="bchat-places-head">
        <strong id={titleId}>
          <MapPin size={16} aria-hidden="true" />
          {t("brain.sinapse.places.title")}
        </strong>
        <span>{t("brain.sinapse.places.count", { count: places.length })}</span>
      </header>
      <div className="bchat-places-body">
        <div className="bchat-places-map">
          <iframe
            key={current.id}
            title={t("brain.sinapse.places.mapTitle", { name: current.name })}
            src={mapEmbedUrl(current.mapQuery, locale)}
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
            sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          />
        </div>
        <ol
          className="bchat-places-list"
          aria-label={t("brain.sinapse.places.listAria")}
        >
          {places.map((place, index) => {
            const active = place.id === current.id;
            const profile = place.handle ? profileUrl(place.handle) : null;
            return (
              <li key={place.id} className={active ? "is-active" : undefined}>
                <button
                  type="button"
                  className="bchat-place-pick"
                  aria-pressed={active}
                  aria-label={t("brain.sinapse.places.showOnMap", {
                    name: place.name,
                  })}
                  onClick={() => setSelected(index)}
                >
                  <span className="bchat-place-index" aria-hidden="true">
                    {index + 1}
                  </span>
                  <span className="bchat-place-text">
                    <span className="bchat-place-name">{place.name}</span>
                    {place.area && (
                      <span className="bchat-place-area">{place.area}</span>
                    )}
                    {place.note && (
                      <span className="bchat-place-note">{place.note}</span>
                    )}
                  </span>
                </button>
                <span className="bchat-place-links">
                  {profile && place.handle && (
                    <a
                      href={profile}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={t("brain.sinapse.places.profile", {
                        handle: place.handle,
                      })}
                    >
                      {place.handle}
                    </a>
                  )}
                  <a
                    href={mapSearchUrl(place.mapQuery)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t("brain.sinapse.places.openMaps")}
                    <ExternalLink size={12} aria-hidden="true" />
                  </a>
                  {/^https?:\/\//i.test(place.url) && (
                    <a
                      href={place.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {t("brain.sinapse.places.source", { site: place.site })}
                    </a>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
