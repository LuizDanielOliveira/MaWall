import {
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { AuthContext } from "../../auth/use-auth";
import {
  authorizationFingerprint,
  onAuthenticationTransition,
  readAuthenticationTransition,
} from "../../lib/authorization-session";

/** Catalog drafts belong to the confirmed actor, branch and authorization, never to the cookie marker. */
export function CatalogIdentityBoundary({ children }: { children: ReactNode }) {
  const auth = useContext(AuthContext);
  const current = useRef(auth);
  current.current = auth;
  const { t } = useTranslation();
  const ready = useCallback(() => {
    if (!current.current) return true;
    const [phase, fingerprint] = readAuthenticationTransition();
    const user = current.current.user;
    return (
      phase === 0 &&
      (fingerprint === undefined ||
        fingerprint === (user && authorizationFingerprint(user)))
    );
  }, []);
  const identity = auth
    ? [
        auth.user ? authorizationFingerprint(auth.user) : "",
        auth.sessionVersion,
        auth.authorizationIdentity,
      ].join(":")
    : "";
  const [blocked, setBlocked] = useState(!ready());
  useEffect(() => {
    const sync = () => setBlocked(!ready());
    sync();
    return onAuthenticationTransition(sync);
  }, [identity, ready]);
  if (blocked || !ready())
    return <p role="status">{t("menu.storefrontFields.identityTransition")}</p>;
  return <Fragment key={identity}>{children}</Fragment>;
}
