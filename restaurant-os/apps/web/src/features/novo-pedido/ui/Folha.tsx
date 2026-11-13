import { useId, type ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import { useNp } from "../np-context";

/*
 * A FOLHA da Comanda viva (prototipo aprovado em 13/11/2026; so de 1280 px
 * para cima): cobre o trilho e o cardapio, com a comanda a vista ao lado.
 * Cabecalho (voltar, titulo, o que mais couber e o Esc), corpo e, quando ha,
 * o rodape (resumo a esquerda e a acao a direita). Os Ajustes usam hoje; as
 * folhas da Entrega ("Cliente e endereco") e da Mesa ("Qual mesa?") vem na
 * proxima etapa e entram aqui sem mudar a moldura.
 *
 * As regras visuais moram em `novo-pedido-comanda.css` (vem com o modal; a
 * folha so existe dentro dele). Quem a usa poe a folha dentro de uma coluna
 * `.np-col.npf-col` do corpo. Comentario sem acento (catraca de i18n).
 */

export type FolhaBack = { id: string; label: string; onClick: () => void };

export function Folha({
  title,
  back,
  aside,
  actions,
  summary,
  foot,
  className,
  children,
}: {
  title: ReactNode;
  /** O "Voltar" do topo (a mesma acao do Esc). */
  back?: FolhaBack;
  /** Um dado curto ao lado do titulo (ex.: o total). */
  aside?: ReactNode;
  /** Acoes do cabecalho, antes do Esc (ex.: "Itens primeiro"). */
  actions?: ReactNode;
  /** Rodape: o resumo (o que falta, ou o que ficou escolhido). */
  summary?: ReactNode;
  /** Rodape: a acao principal da folha. */
  foot?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const { t } = useNp();
  const titleId = useId();
  return (
    <div className={className ? `npf ${className}` : "npf"} role="group" aria-labelledby={titleId}>
      <header className="npf-h">
        {back ? (
          <button type="button" className="np-btn npf-back" data-v="ghost" id={back.id} onClick={back.onClick}>
            <ChevronLeft size={18} aria-hidden="true" />
            {back.label}
          </button>
        ) : null}
        <h3 className="npf-t" id={titleId}>
          {title}
        </h3>
        {aside}
        <span className="npf-sp" />
        {actions}
        <kbd className="npf-esc" aria-hidden="true">
          {t("novoPedido.sheet.esc")}
        </kbd>
      </header>
      <div className="npf-b">{children}</div>
      {summary || foot ? (
        <footer className="npf-f">
          <div className="npf-sum">{summary}</div>
          {foot}
        </footer>
      ) : null}
    </div>
  );
}
