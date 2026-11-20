/**
 * OS ICONES DO APP DO DONO, desenhados aqui.
 *
 * Nao vem da biblioteca do painel: um icone novo de la muda o pedaco
 * compartilhado de icones e cobra bytes de toda rota. Traco de 24 x 24, linha
 * de 1,8, ponta redonda (o mesmo desenho do prototipo aprovado).
 *
 * Uso: `<OwnerIcon name="bell" />`. Sempre decorativo (`aria-hidden`): quem da
 * nome ao controle e o texto ou o `aria-label` do botao.
 */
import type { ReactNode } from "react";

const PATHS = {
  hoje: <path d="M3 12h4l2.5-6 4 12 2.5-6h5" />,
  cardapio: <path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3V4zM9 9h6M9 13h4" />,
  relatorios: <path d="M5 19v-6M12 19V5M19 19v-9" />,
  lojas: (
    <path d="M4 10v9h16v-9M3 10l2-5h14l2 5a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z" />
  ),
  bell: <path d="M6 9a6 6 0 1 1 12 0c0 6 2.5 7 2.5 7h-17S6 15 6 9zM10 20a2 2 0 0 0 4 0" />,
  down: <path d="m6 9 6 6 6-6" />,
  right: <path d="m9 6 6 6-6 6" />,
  left: <path d="m15 6-6 6 6 6" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  check: <path d="m5 12.5 4.5 4.5L19 7" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  box: <path d="M4 8l8-4 8 4v8l-8 4-8-4V8zM4 8l8 4 8-4M12 12v8" />,
  plug: <path d="M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0V8zM12 16v5" />,
  bag: <path d="M5 8h14l-1 12H6L5 8zM9 8a3 3 0 0 1 6 0" />,
  cash: (
    <>
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
    </>
  ),
  table: <path d="M4 9h16M6 9v10M18 9v10M8 5h8" />,
  alert: <path d="M12 4 2.8 19.5h18.4L12 4zM12 10v4.5M12 17v.3" />,
  dish: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
    </>
  ),
  retry: <path d="M4 12a8 8 0 0 1 13.7-5.6L20 8.5M20 4v4.5h-4.5M20 12a8 8 0 0 1-13.7 5.6L4 15.5M4 20v-4.5h4.5" />,
  chart: <path d="M4 19h16M6 15l4-4 3 3 5-6" />,
} satisfies Record<string, ReactNode>;

export type OwnerIconName = keyof typeof PATHS;

export function OwnerIcon({
  name,
  className,
}: {
  name: OwnerIconName;
  className?: string;
}) {
  return (
    <svg
      className={className ? `ow-icon ${className}` : "ow-icon"}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}
