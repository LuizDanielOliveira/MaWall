import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import {
  packStorefrontPages,
  resetStorefrontPagination,
  storefrontPageForElement,
  storefrontPieces,
  type StorefrontPiece,
} from "./storefront-workspace-layout";
import "./storefront-workspace.css";

type Layout = { pieces: StorefrontPiece[]; pages: number[][] };

function pageLabel(piece?: StorefrontPiece): string {
  const nativeLabel =
    piece instanceof HTMLInputElement ||
    piece instanceof HTMLSelectElement ||
    piece instanceof HTMLTextAreaElement
      ? piece.labels?.[0]?.textContent
      : null;
  const text = (
    nativeLabel ??
    piece?.querySelector("label, legend, h3, h4, strong, span")?.textContent ??
    piece?.textContent ??
    ""
  )
    .trim()
    .slice(0, 100);
  const record = piece?.closest(".sfv__records > li, .coupons__list > li");
  const recordName = record?.querySelector("strong")?.textContent?.trim();
  return recordName && recordName !== text
    ? `${recordName} · ${text}`.slice(0, 100)
    : text;
}

/** A bounded workspace, rather than a long settings document.
 * Size, uploads, validation errors and newly loaded records can all change the page map.
 * React owns the forms as before; pagination only owns its own data attributes/classes.
 */
export function StorefrontWorkspace({
  children,
  context,
  title,
}: {
  children: ReactNode;
  context: string;
  title: string;
}) {
  const { t } = useTranslation();
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const map = useRef<Layout>({ pieces: [], pages: [[]] });
  const current = useRef(0);
  const [position, setPosition] = useState({ page: 0, total: 1, label: "" });
  // `null` = sem aviso; `""` = campo invalido sem mensagem nativa, e a frase
  // generica e traduzida ao pintar (o efeito abaixo nao depende do idioma).
  const [validation, setValidation] = useState<string | null>(null);
  const id = useId();

  const show = (page: number, focus = false) => {
    const layout = map.current;
    const selected = Math.max(0, Math.min(page, layout.pages.length - 1));
    current.current = selected;
    const visible = new Set(layout.pages[selected]);
    layout.pieces.forEach((piece, index) => {
      piece.dataset.sfwHidden = visible.has(index) ? "false" : "true";
    });
    const first = layout.pieces[layout.pages[selected]?.[0]];
    setPosition({
      page: selected,
      total: layout.pages.length,
      label: pageLabel(first),
    });
    if (focus) {
      const target = first?.querySelector<HTMLElement>(
        "input:not([type=hidden],[type=file]):not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled), summary, a[href]",
      );
      (target ?? viewport.current)?.focus({ preventScroll: true });
    }
  };

  useLayoutEffect(() => {
    const host = viewport.current;
    const body = content.current;
    if (!host || !body) return;
    let frame = 0;
    let disposed = false;
    let pendingTarget: Element | undefined;
    const refresh = () => {
      if (disposed) return;
      mutation?.disconnect();
      const active = document.activeElement;
      const anchor =
        pendingTarget ??
        (active instanceof Element && body.contains(active)
          ? active
          : map.current.pieces[map.current.pages[current.current]?.[0]]);
      pendingTarget = undefined;
      resetStorefrontPagination(body);
      const viewportStyle = getComputedStyle(host);
      const available =
        host.clientHeight -
        (parseFloat(viewportStyle.paddingTop) || 0) -
        (parseFloat(viewportStyle.paddingBottom) || 0);
      // Decorative artwork scales with the usable page at high browser zoom.
      host.style.setProperty("--sfw-available", `${Math.max(0, available)}px`);
      const roots = Array.from(
        body.querySelectorAll<HTMLElement>(
          ".sfv__content > [data-sfp-section]",
        ),
      ).filter((item) => getComputedStyle(item).display !== "none");
      const pieces = roots.flatMap((root) => storefrontPieces(root, available));
      // Zero margins and structural spacing are applied before taking final sizes.
      const heights = pieces.map(
        (piece) => piece.getBoundingClientRect().height,
      );
      map.current = {
        pieces,
        pages: packStorefrontPages(
          heights,
          available,
          12,
          pieces.map((piece) => piece.dataset.sfwKeep === "true"),
        ),
      };
      host.dataset.sfwOversize = String(
        map.current.pages.filter(
          (page) =>
            page.reduce((sum, index) => sum + heights[index], 0) +
              Math.max(0, page.length - 1) * 12 >
            available,
        ).length,
      );
      const anchored = anchor
        ? storefrontPageForElement(map.current.pages, pieces, anchor)
        : -1;
      show(anchored >= 0 ? anchored : current.current);
      mutation?.observe(body, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["open", "disabled", "aria-invalid", "src", "value"],
      });
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(refresh);
    };
    current.current = 0;
    map.current = { pieces: [], pages: [[]] };
    const mutation = new MutationObserver((changes) => {
      for (const change of changes) {
        if (
          change.type === "attributes" &&
          change.attributeName === "aria-invalid" &&
          change.target instanceof HTMLElement &&
          change.target.getAttribute("aria-invalid") === "true"
        )
          pendingTarget = change.target;
        for (const item of change.addedNodes) {
          if (!(item instanceof HTMLElement)) continue;
          const alert = item.matches('[role="alert"]')
            ? item
            : item.querySelector('[role="alert"]');
          const editor = item.matches("form")
            ? item
            : item.querySelector("form");
          pendingTarget =
            alert ??
            editor?.querySelector(
              "input:not([type=hidden]), select, textarea",
            ) ??
            pendingTarget;
        }
      }
      schedule();
    });
    const resize = new ResizeObserver(schedule);
    resize.observe(host);
    refresh();
    body.addEventListener("load", schedule, true);
    body.addEventListener("toggle", schedule, true);
    document.fonts?.addEventListener("loadingdone", schedule);
    let invalidTarget: HTMLElement | undefined;
    const invalid = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const page = storefrontPageForElement(
        map.current.pages,
        map.current.pieces,
        target,
      );
      if (page < 0) return;
      // Native validation otherwise tries to focus a field on a different page.
      event.preventDefault();
      if (invalidTarget) return;
      invalidTarget = target;
      const message =
        target instanceof HTMLInputElement ||
        target instanceof HTMLSelectElement ||
        target instanceof HTMLTextAreaElement
          ? target.validationMessage
          : "";
      setValidation(message);
      show(page);
      pendingTarget = target;
      target.focus({ preventScroll: true });
      requestAnimationFrame(() => {
        invalidTarget = undefined;
      });
    };
    body.addEventListener("invalid", invalid, true);
    const clearValidation = () => setValidation(null);
    body.addEventListener("input", clearValidation, true);
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      mutation?.disconnect();
      resize.disconnect();
      body.removeEventListener("load", schedule, true);
      body.removeEventListener("toggle", schedule, true);
      document.fonts?.removeEventListener("loadingdone", schedule);
      body.removeEventListener("invalid", invalid, true);
      body.removeEventListener("input", clearValidation, true);
      resetStorefrontPagination(body);
    };
  }, [context]);

  // The outer application shell may grow a banner or change its mobile toolbar.
  useEffect(() => {
    const panel = viewport.current?.closest<HTMLElement>(".sfp");
    const settings = panel?.closest<HTMLElement>(".set-page");
    if (!panel || !settings) return;
    const measure = () => {
      const visible = window.visualViewport;
      const bottom =
        (visible?.height ?? window.innerHeight) + (visible?.offsetTop ?? 0);
      const mobileFooter = window.innerWidth <= 760 ? 76 : 12;
      settings.style.setProperty(
        "--sfw-height",
        `${Math.max(140, bottom - settings.getBoundingClientRect().top - mobileFooter)}px`,
      );
    };
    measure();
    window.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("resize", measure);
    const observer = new ResizeObserver(measure);
    const topbar = document.querySelector(".app-topbar");
    if (topbar) observer.observe(topbar);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("resize", measure);
      settings.style.removeProperty("--sfw-height");
    };
  }, []);

  return (
    <section className="sfw" aria-label={title}>
      <header className="sfw__topic">
        <strong>{title}</strong>
        <span>
          {position.page + 1} / {position.total}
        </span>
      </header>
      {validation !== null ? (
        <p className="sfw__validation" role="alert">
          {validation || t("storefrontV5.workspace.checkField")}
        </p>
      ) : null}
      <div className="sfw__viewport" ref={viewport} id={id} tabIndex={-1}>
        <div className="sfw__content" ref={content}>
          {children}
        </div>
      </div>
      <footer className="sfw__footer">
        <button
          type="button"
          onClick={() => show(position.page - 1, true)}
          disabled={position.page === 0}
          aria-controls={id}
        >
          <ChevronLeft size={18} />
          {t("storefrontV5.workspace.previous")}
        </button>
        <label className="sfw__page-select">
          <span className="sr-only">
            {t("storefrontV5.workspace.goToPage")}
          </span>
          <select
            value={position.page}
            onChange={(event) => show(Number(event.target.value), true)}
            aria-controls={id}
          >
            {Array.from({ length: position.total }, (_, page) => (
              <option key={page} value={page}>
                {t("storefrontV5.workspace.pageOf", {
                  page: page + 1,
                  total: position.total,
                })}
                {page === position.page && position.label
                  ? ` · ${position.label}`
                  : ""}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => show(position.page + 1, true)}
          disabled={position.page + 1 >= position.total}
          aria-controls={id}
        >
          {t("storefrontV5.workspace.next")}
          <ChevronRight size={18} />
        </button>
      </footer>
      <span className="sr-only" role="status">
        {t("storefrontV5.workspace.pageStatus", {
          page: position.page + 1,
          total: position.total,
          label: position.label,
        })}
      </span>
    </section>
  );
}
