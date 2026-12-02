/**
 * ICONES DO APP DO DONO, desenhados aqui (sem biblioteca: um icone novo do
 * painel mudaria o pedaco compartilhado e cobraria bytes de toda rota).
 *
 * Traco de 24 x 24, linha de 1,8, ponta redonda (o desenho aprovado da v1).
 * Sempre decorativo (`aria-hidden`): quem da nome ao controle e o texto ou o
 * `label` do botao.
 *
 *   <Icon name="bell" />
 *   <Icon name="store" size="lg" />
 */
import type { ReactNode } from "react";

const PATHS = {
  store: <path d="M4 10v9h16v-9M3 10l2-5h14l2 5a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z" />,
  bell: <path d="M6 9a6 6 0 1 1 12 0c0 6 2.5 7 2.5 7h-17S6 15 6 9zM10 20a2 2 0 0 0 4 0" />,
  account: (
    <>
      <circle cx="12" cy="8.5" r="3.75" />
      <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
    </>
  ),
  pause: <path d="M9 5.5v13M15 5.5v13" />,
  play: <path d="M8 5.5v13l10.5-6.5L8 5.5z" />,
  alert: <path d="M12 4 2.8 19.5h18.4L12 4zM12 10v4.5M12 17v.3" />,
  check: <path d="m5 12.5 4.5 4.5L19 7" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  back: <path d="m15 6-6 6 6 6" />,
  forward: <path d="m9 6 6 6-6 6" />,
  down: <path d="m6 9 6 6 6-6" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  offline: (
    <path d="M3 3l18 18M8.6 16.3a5 5 0 0 1 6.3-.5M5.1 12.6a10 10 0 0 1 4-2.3M14.6 10.2a10 10 0 0 1 4.3 2.4M1.8 9a15 15 0 0 1 4.3-2.8M10.4 5.1A15 15 0 0 1 22.2 9M12 19.5h.01" />
  ),
  menu: <path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3V4zM9 9h6M9 13h4" />,
  chart: <path d="M5 19v-6M12 19V5M19 19v-9" />,
  bolt: <path d="M13 3 5 13.5h6L10 21l8-10.5h-6L13 3z" />,
  order: <path d="M5 8h14l-1 12H6L5 8zM9 8a3 3 0 0 1 6 0" />,
  retry: (
    <path d="M4 12a8 8 0 0 1 13.7-5.6L20 8.5M20 4v4.5h-4.5M20 12a8 8 0 0 1-13.7 5.6L4 15.5M4 20v-4.5h4.5" />
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof PATHS;

export type IconProps = {
  name: IconName;
  size?: "sm" | "md" | "lg";
  className?: string;
};

export function Icon({ name, size = "md", className }: IconProps) {
  return (
    <svg
      className={`dn-icon dn-icon--${size}${className ? ` ${className}` : ""}`}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}
