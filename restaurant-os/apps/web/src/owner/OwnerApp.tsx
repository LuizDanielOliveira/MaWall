import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import "./owner.css";
import { useAuth } from "../auth/use-auth";
import { resolveOwnerAppAccess } from "../lib/owner-app-access";
import { OwnerShell } from "./OwnerShell";

const OWNER_MANIFEST_HREF = "/dono.webmanifest";

/**
 * O documento certo, mesmo quando o servidor entregou o errado.
 *
 * Em producao `/dono` chega pelo `dono.html`, que ja nasce com o manifesto e o
 * titulo do app. Mas o mesmo codigo tambem monta a partir do `index.html`: no
 * `vite dev`, no shell offline do service worker e quando a pessoa navega do
 * painel para ca sem recarregar. Nesses casos o `<link rel="manifest">` ainda
 * aponta para o app do garcom, e "Adicionar a tela inicial" instalaria o app
 * errado. Aqui o documento e alinhado ao app que esta de fato na tela.
 */
function useOwnerDocument(title: string) {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = title;
    const manifest = document.querySelector<HTMLLinkElement>(
      'link[rel="manifest"]',
    );
    const previousHref = manifest?.getAttribute("href") ?? null;
    if (manifest && previousHref !== OWNER_MANIFEST_HREF) {
      manifest.setAttribute("href", OWNER_MANIFEST_HREF);
    }
    return () => {
      document.title = previousTitle;
      if (manifest && previousHref !== null) {
        manifest.setAttribute("href", previousHref);
      }
    };
  }, [title]);
}

export function OwnerApp() {
  const { t } = useTranslation();
  const { user } = useAuth();
  // Uma decisao por usuario, nao por redesenho: as abas chegam ao shell com a
  // mesma identidade enquanto as permissoes nao mudarem.
  const access = useMemo(() => resolveOwnerAppAccess(user), [user]);
  const owner = useMemo(
    () => ({
      id: user?.id ?? "",
      tenantId: user?.tenantId ?? "",
      branchId: user?.branchId ?? null,
      name: user?.name ?? "",
    }),
    [user?.branchId, user?.id, user?.name, user?.tenantId],
  );
  useOwnerDocument(t("owner.title"));

  if (!access.allowed) {
    return (
      <main id="main-content" className="ow-denied" data-ui-version="2">
        <h1>{t("owner.denied.title")}</h1>
        <p>{t("owner.denied.body")}</p>
        <a className="ow-btn" href="/">
          {t("owner.denied.back")}
        </a>
      </main>
    );
  }

  return <OwnerShell access={access} user={owner} />;
}
