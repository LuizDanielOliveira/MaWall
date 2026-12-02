import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../ui/components/Button";
import { useDialogLifecycle } from "../../../../ui/dialog-lifecycle";
import { EspelhoLoja } from "../espelho/EspelhoLoja";
import { Colchetes } from "./Colchetes";

/*
 * "VER MAIOR" E "VER O CELULAR INTEIRO" (conceito 4.9): uma camada sobre o
 * palco e a coluna (o trilho fica a vista), com raio 24, e o celular inteiro
 * no maior tamanho que cabe: 1,0 com a janela de 1000, perto de 0,75 com a de
 * 768. E o mesmo espelho da coluna (a mesma loja, a mesma tela, os mesmos
 * colchetes); tocar numa parte fecha a camada e leva ao lugar. Esc fecha e o
 * foco volta ao botao que abriu (`useDialogLifecycle`). Portal com
 * `data-ui-version="2"` e `data-ui-scope="portal"` (os tokens e o tema).
 * Comentario sem acento (catraca de i18n).
 */

type Caixa = { left: number; top: number; width: number; height: number };

/** A area do palco e da coluna na tela (a casca da casa que contem `ancora`). */
function areaDoPalcoEDaColuna(ancora: HTMLElement | null): Caixa | null {
  const casca = ancora?.closest<HTMLElement>(".cdk-shell") ?? null;
  if (!casca) return null;
  const palco = casca.querySelector<HTMLElement>(".cdk-palco") ?? casca.querySelector<HTMLElement>(".cdk-stage");
  const coluna = casca.querySelector<HTMLElement>(".cdk-preview");
  const fora = casca.getBoundingClientRect();
  const esquerda = palco ? palco.getBoundingClientRect().left : fora.left;
  const direita = coluna ? coluna.getBoundingClientRect().right : fora.right;
  return { left: esquerda, top: fora.top, width: Math.max(0, direita - esquerda), height: fora.height };
}

export function VerMaior({
  ancora,
  titulo,
  dica,
  espelho,
  seletor,
  chave,
  aoFechar,
}: {
  /** Um elemento da coluna: a camada mede a casca que o contem. */
  ancora: HTMLElement | null;
  titulo: string;
  dica: string;
  espelho: Omit<ComponentProps<typeof EspelhoLoja>, "moldura">;
  seletor: string | null;
  chave: string;
  aoFechar: () => void;
}) {
  const { t } = useTranslation();
  const camada = useRef<HTMLDivElement>(null);
  const celular = useRef<HTMLDivElement>(null);
  const [caixa, setCaixa] = useState<Caixa | null>(() => areaDoPalcoEDaColuna(ancora));
  useDialogLifecycle(camada, aoFechar);

  useLayoutEffect(() => {
    const medir = () => setCaixa(areaDoPalcoEDaColuna(ancora));
    medir();
    window.addEventListener("resize", medir);
    return () => window.removeEventListener("resize", medir);
  }, [ancora]);

  if (typeof document === "undefined") return null;
  const tocar: typeof espelho.onTocar = (alvo) => {
    if (alvo.parte !== "voltar") aoFechar();
    espelho.onTocar(alvo);
  };
  return createPortal(
    <div
      ref={camada}
      className="cdm-maior"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cdm-maior-titulo"
      tabIndex={-1}
      data-ui-version="2"
      data-ui-scope="portal"
      style={caixa ? { left: caixa.left, top: caixa.top, width: caixa.width, height: caixa.height } : undefined}
    >
      <div className="cdm-maior__cabeca">
        <div className="cdm-maior__nome">
          <h2 id="cdm-maior-titulo" className="cdm-maior__titulo">
            {titulo}
          </h2>
          <p className="cdm-maior__dica">{dica}</p>
        </div>
        <Button variant="ghost" iconLeft={<X size={16} aria-hidden="true" />} onClick={aoFechar} data-autofocus="">
          {t("cardapio.casa.coluna.acao.fechar")}
        </Button>
      </div>
      <div className="cdm-maior__celular" ref={celular}>
        <EspelhoLoja {...espelho} onTocar={tocar} />
        <Colchetes caixa={celular} seletor={seletor} chave={`maior:${chave}`} />
      </div>
    </div>,
    document.body,
  );
}
