import type { ReactNode } from "react";
import { useAuth } from "./auth-context";
import { hasAllPermissions, hasAnyPermission, hasPermission } from "./permissions";

/**
 * O `Can` mora aqui, e nao junto dos predicados, por causa do Fast Refresh: um
 * modulo que exporta componente E funcao/hook perde o hot reload (regra
 * react-refresh/only-export-components). Separando, `permissions.ts` fica sem
 * JSX e este arquivo exporta so o componente.
 */
type CanProps = {
  permission?: string;
  anyOf?: string[];
  allOf?: string[];
  fallback?: ReactNode;
  children: ReactNode;
};

/** Renderiza children apenas se o usuario tiver a(s) permissao(oes). */
export function Can({ permission, anyOf, allOf, fallback = null, children }: CanProps) {
  const { user } = useAuth();
  const allowed =
    (permission ? hasPermission(user, permission) : true) &&
    (anyOf ? hasAnyPermission(user, anyOf) : true) &&
    (allOf ? hasAllPermissions(user, allOf) : true);
  return <>{allowed ? children : fallback}</>;
}
