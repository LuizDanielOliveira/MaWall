import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import type { OwnerAppAccess, OwnerTab } from "../lib/owner-app-access";
import { ownerHref, parseOwnerRoute } from "../lib/owner-route";

/*
 * Icones desenhados aqui, e nao importados da biblioteca do painel: um icone
 * novo vindo de la muda o pedaco compartilhado de icones e cobra bytes de toda
 * rota do painel. Quatro tracos locais nao custam nada a ninguem.
 */
function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      className="ow-icon"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

const TAB_ICON: Record<OwnerTab, ReactNode> = {
  hoje: <path d="M3 12h4l2.5-6 4 12 2.5-6h5" />,
  cardapio: (
    <path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3V4zM9 9h6M9 13h4" />
  ),
  relatorios: <path d="M5 19v-6M12 19V5M19 19v-9" />,
  lojas: (
    <path d="M4 10v9h16v-9M3 10l2-5h14l2 5a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z" />
  ),
};

function greetingKey(hour: number) {
  if (hour >= 5 && hour < 12) return "owner.greeting.morning";
  if (hour >= 12 && hour < 18) return "owner.greeting.afternoon";
  return "owner.greeting.evening";
}

function firstName(name: string) {
  return name.trim().split(/\s+/)[0] ?? "";
}

/** Ja instalado (aberto pelo icone) nao precisa aprender a instalar. */
function isStandalone() {
  if (typeof window === "undefined") return false;
  const iosStandalone =
    (window.navigator as Navigator & { standalone?: boolean }).standalone ===
    true;
  return (
    iosStandalone || window.matchMedia("(display-mode: standalone)").matches
  );
}

function ComingSoon({ tab }: { tab: OwnerTab }) {
  const { t } = useTranslation();
  return (
    <section className="ow-card ow-soon" aria-labelledby="ow-soon-title">
      <span className="ow-soon__icon">
        <Icon>{TAB_ICON[tab]}</Icon>
      </span>
      <div>
        <h1 id="ow-soon-title">{t(`owner.tabs.${tab}`)}</h1>
        <p>{t(`owner.soon.${tab}`)}</p>
        <span className="ow-chip">{t("owner.soon.badge")}</span>
      </div>
    </section>
  );
}

function InstallHint() {
  const { t } = useTranslation();
  return (
    <section className="ow-card ow-install" aria-labelledby="ow-install-title">
      <h2 id="ow-install-title">{t("owner.install.title")}</h2>
      <p>{t("owner.install.ios")}</p>
      <p>{t("owner.install.android")}</p>
    </section>
  );
}

export function OwnerShell({
  access,
  userName,
}: {
  access: OwnerAppAccess;
  userName: string;
}) {
  const { t } = useTranslation();
  const tabs = access.tabs;
  const [route, setRoute] = useState(() =>
    parseOwnerRoute(window.location.search, tabs),
  );
  const [standalone] = useState(isStandalone);

  /*
   * O voltar do navegador (e o gesto de voltar do celular) troca a aba pelo
   * historico; a tela acompanha em vez de ficar na aba antiga.
   *
   * O TRATADOR E REGISTRADO UMA VEZ, e isso nao e detalhe. No celular a trava
   * de largura do painel (`useViewportAccess`) tambem escuta `popstate`, roda
   * ANTES deste e redesenha o app na hora. Com `[tabs]` nas dependencias, esse
   * redesenho removia e recolocava o tratador NO MEIO do disparo do evento, e o
   * navegador nao chama um tratador trocado durante o disparo: o endereco
   * voltava e a aba ficava na anterior (so abaixo de 768 px; num monitor
   * funcionava). As abas permitidas chegam por referencia, sempre atuais.
   */
  const tabsRef = useRef(tabs);
  useEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);
  useEffect(() => {
    const sync = () =>
      setRoute(parseOwnerRoute(window.location.search, tabsRef.current));
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);

  const openTab = useCallback(
    (tab: OwnerTab) => {
      const next = { tab, alertId: null, productId: null };
      window.history.pushState(null, "", ownerHref(next, tabs));
      setRoute(next);
    },
    [tabs],
  );

  const tab = route.tab ?? tabs[0];
  const name = firstName(userName);
  const style = {
    "--ow-tabs": tabs.length,
    "--ow-tab-index": Math.max(0, tabs.indexOf(tab)),
  } as CSSProperties;

  return (
    <div className="ow-app" data-ui-version="2" style={style}>
      <header className="ow-top">
        <span className="ow-mark" aria-hidden="true">
          <svg viewBox="0 0 48 48" focusable="false">
            <g transform="translate(6 6) scale(.75)">
              <path d="M7 19V13a6 6 0 0 1 6-6h7v8h-4.5a.5.5 0 0 0-.5.5V19H7Z" />
              <path
                d="M28 7h7a6 6 0 0 1 6 6v7h-8v-4.5a.5.5 0 0 0-.5-.5H28V7Z"
                opacity=".72"
              />
              <path d="M41 29v6a6 6 0 0 1-6 6h-7v-8h4.5a.5.5 0 0 0 .5-.5V29h8Z" />
              <path
                d="M20 41h-7a6 6 0 0 1-6-6v-7h8v4.5a.5.5 0 0 0 .5.5H20v8Z"
                opacity=".72"
              />
              <circle cx="24" cy="24" r="5.5" />
            </g>
          </svg>
        </span>
        <div className="ow-top__text">
          <strong>{t("owner.title")}</strong>
          <span>
            {name
              ? t(greetingKey(new Date().getHours()), { name })
              : t("owner.greeting.plain")}
          </span>
        </div>
      </header>

      <main id="main-content" className="ow-view" key={tab}>
        <ComingSoon tab={tab} />
        {standalone ? null : <InstallHint />}
      </main>

      <nav className="ow-tabs" aria-label={t("owner.tabs.aria")}>
        <span className="ow-tabs__ind" aria-hidden="true" />
        {tabs.map((item, index) => (
          <button
            key={item}
            type="button"
            className="ow-tab"
            // Coluna explicita: o realce mora na coluna 1 da mesma linha, e a
            // colocacao automatica empurraria as abas uma coluna para o lado.
            style={{ gridColumn: index + 1 }}
            aria-current={item === tab ? "page" : undefined}
            onClick={() => openTab(item)}
          >
            <Icon>{TAB_ICON[item]}</Icon>
            <span>{t(`owner.tabs.${item}`)}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
