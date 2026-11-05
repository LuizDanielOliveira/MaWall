import {
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Toggle } from "../../../ui/components/Toggle";
import { PanelHostContext, panelTabId, panelTabpanelId } from "./panel-chrome";
/*
 * ONDA 2 (SPEC §6.4, integracao R1/R2 de 02/10/2026): as duas folhas da aba
 * antiga (`storefront-panel.css`, `storefront-v5-blocks.css`) sairam. Nenhum
 * painel usa mais a moldura dos blocos antigos; campo, selo de pagamento, peso
 * da imagem e impressao do QR moram em `storefront-panels.css`.
 */

/*
 * O KIT DOS PAINEIS (base da folha `storefront-panels.css`, SPEC §6.2).
 *
 * Pecas que os 32 paineis dividem e que nao podem ter duas versoes: a aba
 * (montada na primeira visita e mantida, para trocar de aba nunca apagar um
 * rascunho), a linha de interruptor (o UNICO switch da aba — o `Toggle` do
 * design system — com a confirmacao no proprio cartao), a secao, a moldura dos
 * blocos antigos e os dois campos numericos que moravam dentro do motor.
 */

/**
 * Uma aba do painel. Monta na primeira vez que fica ativa e continua montada
 * (escondida) depois: o rascunho de uma aba sobrevive a ida a outra.
 */
export function PanelTab({
  tab,
  children,
}: {
  tab: string;
  children: ReactNode;
}) {
  const host = useContext(PanelHostContext);
  const current = host?.tab ?? null;
  const [seen, setSeen] = useState(current === tab);
  if (current === tab && !seen) setSeen(true);
  if (!host) return null;
  // Antes da primeira visita fica a CASCA vazia e escondida (m5 da revisao de
  // fidelidade): a aba aponta `aria-controls` para este id, e um id que nao
  // existe no DOM e referencia quebrada para o leitor de tela. O conteudo so
  // monta na primeira visita, como antes.
  return (
    <div
      className="sfx-tabpanel"
      role="tabpanel"
      id={panelTabpanelId(host.panel, tab)}
      aria-labelledby={panelTabId(host.panel, tab)}
      hidden={current !== tab}
      data-tab={tab}
    >
      {seen ? children : null}
    </div>
  );
}

/** Um bloco do corpo do painel, com titulo de secao e frase opcional. */
export function PanelSection({
  title,
  hint,
  children,
  className,
}: {
  title?: ReactNode;
  hint?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section className={["sfx-psec", className].filter(Boolean).join(" ")}>
      {title ? <h4 className="sfx-psec__title">{title}</h4> : null}
      {hint ? <p className="sfx-psec__hint">{hint}</p> : null}
      {children}
    </section>
  );
}

/** Uma nota com tom: informacao, aviso ou perigo. */
export function PanelNote({
  tone = "info",
  icon,
  children,
  role,
}: {
  tone?: "info" | "warn" | "bad" | "ok";
  icon?: ReactNode;
  children: ReactNode;
  role?: "note" | "status" | "alert";
}) {
  return (
    <div className={`sfx-note sfx-note--${tone}`} role={role ?? "note"}>
      {icon ? (
        <span className="sfx-note__icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <div className="sfx-note__text">{children}</div>
    </div>
  );
}

/**
 * A LINHA DE INTERRUPTOR — o unico switch da aba (SPEC §1.2 item 4).
 *
 * O trilho e o do design system (`Toggle`, 38x22, `--ros-brand-action`
 * ligado), dentro de uma linha de pelo menos 44 px. O nome do interruptor e
 * so o rotulo (`ariaLabel`): sem ele, o `<label>` do `Toggle` daria como
 * nome a frase inteira, rotulo e explicacao juntos. `confirmOff` e para as
 * quatro chaves que tiram venda do ar (Loja no ar, Retirada, Entrega, Na mesa):
 * desligar pergunta no proprio cartao, com o foco em "Manter", e nunca num
 * modal. Ligar nao pergunta: ligar nao tira venda de ninguem.
 */
export function SwitchRow({
  label,
  hint,
  status,
  checked,
  disabled,
  onChange,
  confirmOff,
  field,
}: {
  label: string;
  hint?: ReactNode;
  /** Selo ao lado (estado publicado, estado de gravacao). */
  status?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
  confirmOff?: {
    question: string;
    keep: string;
    confirm: string;
    /** Chamado quando a pergunta abre: quem tem caixa a devolve ao padrao. */
    onAsk?: () => void;
    /** Uma escolha dentro da pergunta (ex.: fechar o iFood junto). */
    option?: {
      label: string;
      checked: boolean;
      onChange: (value: boolean) => void;
    };
  };
  /** Nome do campo gravado, para testes e para o realce da previa. */
  field?: string;
}) {
  const [asking, setAsking] = useState(false);
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (asking) keep.current?.focus();
  }, [asking]);
  useEffect(() => {
    if (!checked || disabled) setAsking(false);
  }, [checked, disabled]);
  return (
    <div
      className="sfx-switch"
      data-field={field}
      data-on={checked ? "true" : "false"}
    >
      <Toggle
        checked={checked}
        disabled={disabled}
        ariaLabel={label}
        label={label}
        description={hint}
        onChange={(value) => {
          if (!value && confirmOff) {
            confirmOff.onAsk?.();
            setAsking(true);
            return;
          }
          onChange(value);
        }}
      />
      {status ? <div className="sfx-switch__status">{status}</div> : null}
      {asking && confirmOff ? (
        <div
          className="sfx-confirm"
          role="group"
          aria-label={confirmOff.question}
          // Esc aqui e "Manter ligado" e fecha so a pergunta (m4 da revisao
          // de fidelidade), em vez de fechar a gaveta.
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            // O foco volta ao interruptor, que continua ligado.
            const toggle = event.currentTarget
              .closest(".sfx-switch")
              ?.querySelector<HTMLInputElement>("input");
            setAsking(false);
            toggle?.focus();
          }}
        >
          <p className="sfx-confirm__question">{confirmOff.question}</p>
          {confirmOff.option ? (
            <label className="sfx-confirm__opt">
              <input
                type="checkbox"
                checked={confirmOff.option.checked}
                onChange={(event) =>
                  confirmOff.option?.onChange(event.target.checked)
                }
              />
              <span>{confirmOff.option.label}</span>
            </label>
          ) : null}
          <div className="sfx-confirm__actions">
            <button
              ref={keep}
              type="button"
              className="sfx-btn"
              onClick={() => setAsking(false)}
            >
              {confirmOff.keep}
            </button>
            <button
              type="button"
              className="sfx-btn sfx-btn--danger"
              onClick={() => {
                setAsking(false);
                onChange(false);
              }}
            >
              {confirmOff.confirm}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
