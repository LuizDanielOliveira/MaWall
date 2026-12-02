import {
  Component,
  lazy,
  Suspense,
  useState,
  type ComponentType,
  type CSSProperties,
  type LazyExoticComponent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import "./owner-ui.css";
import type { OwnerAppAccess, OwnerTab } from "../lib/owner-app-access";
import { AlertsBell } from "./AlertsBell";
import { LensButton } from "./LensButton";
import { OwnerProvider } from "./owner-context";
import { OwnerIcon } from "./ui/Icon";
import { ErrorRetry, Loading } from "./ui/States";
import { useOwner } from "./use-owner";
import type { OwnerContextValue } from "./use-owner";

/*
 * UMA ABA, UM PEDACO. Cada aba chega por `import()` proprio: quem so abre Hoje
 * nao baixa o Cardapio, e cada pedaco fica abaixo do teto de 70 KiB da rota
 * preguicosa. As ondas seguintes trocam SO o arquivo da propria aba
 * (`tabs/MenuTab.tsx`, `tabs/ReportsTab.tsx`, `tabs/StoresTab.tsx`).
 */
const TAB_SCREENS: Record<OwnerTab, LazyExoticComponent<ComponentType>> = {
  hoje: lazy(() => import("./tabs/TodayTab").then((module) => ({ default: module.TodayTab }))),
  cardapio: lazy(() => import("./tabs/MenuTab").then((module) => ({ default: module.MenuTab }))),
  relatorios: lazy(() =>
    import("./tabs/ReportsTab").then((module) => ({ default: module.ReportsTab })),
  ),
  lojas: lazy(() => import("./tabs/StoresTab").then((module) => ({ default: module.StoresTab }))),
};

/*
 * FOLHAS QUE ABREM DE QUALQUER ABA. O aviso (`?aviso=`) e o produto
 * (`?produto=`) abrem do sino, do "Precisa de voce", do "Mais pedidos" e do
 * toque na notificacao, entao moram na casca e nao numa aba. Cada uma e um
 * pedaco proprio, de uma onda propria: `sheets/AlertsHost.tsx` (avisos) e
 * `sheets/ProductHost.tsx` (cardapio). O pedaco so e baixado na primeira vez
 * que a rota pede a folha e, depois disso, fica montado, para a folha poder
 * animar a saida quando a rota limpa.
 */
const AlertsHost = lazy(() =>
  import("./sheets/AlertsHost").then((module) => ({ default: module.AlertsHost })),
);
const ProductHost = lazy(() =>
  import("./sheets/ProductHost").then((module) => ({ default: module.ProductHost })),
);

/** Verdadeiro a partir da primeira vez que a condicao valeu. */
function useOnceTrue(condition: boolean) {
  const [seen, setSeen] = useState(condition);
  if (condition && !seen) setSeen(true);
  return seen;
}

/**
 * Pedaco que nao chegou (deploy novo, rede caiu): a aba mostra "Tentar de
 * novo" no lugar dela, e o resto do app (topo, abas) continua de pe.
 */
class TabBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return <ErrorRetry height="12rem" onRetry={() => window.location.reload()} />;
    }
    return this.props.children;
  }
}

/**
 * A barreira de UMA folha global. Diferente da aba, a folha que quebrou nao
 * desenha nada no lugar (ela mora fora do `<main>`, e um "Tentar de novo"
 * solto ali ficaria por cima da tela de baixo): avisa a casca, que limpa a
 * rota, e a proxima abertura tenta de novo, porque `resetKey` (o id pedido na
 * rota) muda. Cada folha tem a sua: o produto que quebra nao leva os avisos.
 */
class SheetBoundary extends Component<
  { children: ReactNode; resetKey: string | null; onFail: () => void },
  { failed: boolean; resetKey: string | null }
> {
  state = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  static getDerivedStateFromProps(
    props: { resetKey: string | null },
    state: { failed: boolean; resetKey: string | null },
  ) {
    return props.resetKey === state.resetKey
      ? null
      : { failed: false, resetKey: props.resetKey };
  }

  componentDidCatch() {
    this.props.onFail();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function Screen() {
  const { t } = useTranslation();
  const { tab, access, route, openTab, openAlertList, closeDetail } = useOwner();
  const alertsWanted = useOnceTrue(route.alertId !== null && access.can.alerts);
  const productWanted = useOnceTrue(route.productId !== null && access.can.menu);
  const tabs = access.tabs;
  const TabScreen = TAB_SCREENS[tab];
  const style = {
    "--ow-tabs": tabs.length,
    "--ow-tab-index": Math.max(0, tabs.indexOf(tab)),
  } as CSSProperties;

  return (
    <>
      <header className="ow-top">
        <LensButton />
        <span className="ow-top__gap" />
        {/* Encaixe da onda F2: o sino abre a lista (`?aviso=todos`). */}
        <AlertsBell onOpen={openAlertList} />
      </header>

      <main
        id="main-content"
        className="ow-view"
        key={tab}
        aria-label={t(`owner.tabs.${tab}`)}
      >
        <TabBoundary>
          <Suspense fallback={<Loading height="12rem" />}>
            <TabScreen />
          </Suspense>
        </TabBoundary>
      </main>

      {/* Fora do <main>: a aba troca e anima, a folha fica. Um pedaco que
          falhou em chegar nao derruba a tela de baixo. */}
      <SheetBoundary resetKey={route.alertId} onFail={closeDetail}>
        <Suspense fallback={null}>{alertsWanted ? <AlertsHost /> : null}</Suspense>
      </SheetBoundary>
      <SheetBoundary resetKey={route.productId} onFail={closeDetail}>
        <Suspense fallback={null}>{productWanted ? <ProductHost /> : null}</Suspense>
      </SheetBoundary>

      <nav
        className="ow-tabs"
        aria-label={t("owner.tabs.aria")}
        style={style}
        data-ow-equal="tabs"
        data-ow-equal-width=""
      >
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
            <OwnerIcon name={item} />
            <span>{t(`owner.tabs.${item}`)}</span>
          </button>
        ))}
      </nav>
    </>
  );
}

export function OwnerShell({
  access,
  user,
}: {
  access: OwnerAppAccess;
  user: OwnerContextValue["user"];
}) {
  // A camada das folhas mora DENTRO do app (tokens e tema valem) e FORA da aba
  // que rola e anima (um `transform` da aba prenderia a folha dentro dela).
  const [sheetHost, setSheetHost] = useState<HTMLElement | null>(null);
  return (
    <div className="ow-app" data-ui-version="2">
      <OwnerProvider access={access} user={user} sheetHost={sheetHost}>
        <Screen />
      </OwnerProvider>
      <div className="ow-layer" ref={setSheetHost} />
    </div>
  );
}
