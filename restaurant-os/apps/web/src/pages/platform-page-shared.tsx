import type { QueryKey } from "@tanstack/react-query";
import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { platformReadPresentation } from "../lib/platform-read-presentation";
import {
  platformDate,
  usePlatformReadPermitted,
  type PlatformQueryRead,
} from "./platform-page-model";
import { Button, Skeleton } from "../ui/components";

export type PlatformNavigate = (
  href: string,
  options?: { replace?: boolean; restore?: boolean },
) => void;
export function PlatformLink({
  href,
  navigate,
  children,
  ...rest
}: {
  href: string;
  navigate: PlatformNavigate;
  children: ReactNode;
  className?: string;
  id?: string;
  "aria-current"?: "page";
  "aria-label"?: string;
}) {
  function follow(event: MouseEvent<HTMLAnchorElement>) {
    if (
      event.button ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    navigate(href);
  }
  return (
    <a {...rest} href={href} onClick={follow}>
      {children}
    </a>
  );
}

export function PlatformReadState({
  query,
  queryKey,
  label,
}: {
  query: PlatformQueryRead;
  queryKey: QueryKey;
  label: string;
}) {
  const { t, i18n } = useTranslation();
  const { failed, loading } = platformReadPresentation(query);
  const permitted = usePlatformReadPermitted(query, queryKey);
  const prior = query.dataUpdatedAt > 0 && permitted;
  const state = failed
    ? prior
      ? "previousError"
      : "readError"
    : loading
      ? "loading"
      : query.isFetching
        ? "updating"
        : query.isSuccess
          ? "confirmed"
          : "unknown";
  return (
    <div
      className={`pa-read-state${failed ? " is-error" : ""}`}
      aria-busy={query.isFetching}
    >
      <p role="status">
        <strong>{label}</strong> · {t(`platformPage.redesign.${state}`)}
        {prior && (
          <>
            {" "}
            ·{" "}
            <time dateTime={new Date(query.dataUpdatedAt).toISOString()}>
              {platformDate(query.dataUpdatedAt, i18n.language)}
            </time>
          </>
        )}
      </p>
      {loading && <Skeleton className="pa-read-skeleton" />}
      {failed && query.error instanceof Error && (
        <span role="alert">{query.error.message}</span>
      )}
      {failed && (
        <Button
          size="sm"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
        >
          {t("platformPage.common.retry")}
        </Button>
      )}
    </div>
  );
}

export function CopyLinkButton({
  value,
  label,
}: {
  value: string;
  label: string;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const generation = useRef(0);
  useEffect(() => {
    generation.current += 1;
    setState("idle");
    return () => {
      generation.current += 1;
    };
  }, [value]);
  async function copy() {
    const current = generation.current;
    try {
      await navigator.clipboard.writeText(value);
      if (current === generation.current) setState("copied");
    } catch {
      if (current === generation.current) setState("failed");
    }
  }
  return (
    <div>
      <Button size="sm" onClick={() => void copy()}>
        {state === "copied" ? t("platformPage.accounts.copied") : label}
      </Button>
      {state === "failed" && (
        <p className="pc-copy-failed" role="alert">
          {t("platformPage.accounts.copyFailed")}
        </p>
      )}
    </div>
  );
}
