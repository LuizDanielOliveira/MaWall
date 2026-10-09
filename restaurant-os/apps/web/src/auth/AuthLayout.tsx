import { memo, useLayoutEffect, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { RestaurantOsMark } from "../design-system/v2/BrandMark";
import { useAuthViewport } from "./use-auth-viewport";
import { LoginMotion } from "./LoginMotion";
import "../login.css";

let mountedIdentityLayouts = 0;

/** The decorative scene stays mounted across every identity step. */
const AuthScene = memo(function AuthScene() {
  const { t } = useTranslation();
  return (
    <section
      className="login-visual"
      data-auth-visual="brand-motion"
      aria-label={t("auth.login.brandAria")}
    >
      <LoginMotion />
      <header className="login-brand">
        <RestaurantOsMark width={22} height={22} aria-hidden="true" />
        <strong>{t("auth.loginV5.brand")}</strong>
      </header>
      <div className="login-visual-copy">
        <h2>
          {t("auth.login.heroTitle")} <em>{t("auth.login.heroTitleEm")}</em>
        </h2>
      </div>
    </section>
  );
});

export function AuthLayout({
  children,
  stage,
  labelledBy = "login-title",
}: {
  children: ReactNode;
  stage: string;
  labelledBy?: string;
}) {
  const { t } = useTranslation();
  const frameRef = useAuthViewport();
  useLayoutEffect(() => {
    mountedIdentityLayouts += 1;
    document.documentElement.dataset.authV5 = "true";
    return () => {
      mountedIdentityLayouts -= 1;
      if (mountedIdentityLayouts === 0)
        delete document.documentElement.dataset.authV5;
    };
  }, []);
  const Root = stage === "welcome" ? "div" : "main";
  return (
    <Root
      id={stage === "welcome" ? undefined : "main-content"}
      className="login-shell"
      data-ui-version="2"
      data-login-version="5"
    >
      <div className="login-frame" ref={frameRef}>
        <AuthScene />
        <section
          className="login-access"
          aria-labelledby={labelledBy}
          data-auth-stage={stage}
        >
          <div className="login-access-inner">
            <div className="login-mobile-brand" aria-hidden="true">
              <RestaurantOsMark width={22} height={22} />
              <strong>{t("auth.loginV5.brand")}</strong>
            </div>
            {children}
          </div>
        </section>
      </div>
    </Root>
  );
}
