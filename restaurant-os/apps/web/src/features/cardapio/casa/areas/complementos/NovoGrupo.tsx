import { useId, useRef, useState } from "react";
import { CircleDot, CirclePlus, CupSoda, ListPlus, Pizza, Ruler, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ModifierGroup } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { CasaCampo } from "../../casa-campos";
import { CartaoDeEscolha } from "../../pecas/CartaoDeEscolha";
import { useTextosDoCampo } from "../../use-gravacao";
import { corpoDoModelo, modeloTemNome, MODELOS_DE_GRUPO, type ModeloDeGrupo } from "./regras-do-grupo";
import { useAcoesDeComplementos } from "./use-complementos";
import "./complementos.css";

/*
 * "NOVO GRUPO" (conceito 4.5): o papel primeiro. "Que tipo de escolha e?" com
 * seis cartoes de escolha numa grade de 3 e 3. Borda, adicional e bebida sao
 * atalhos da loja: criam um grupo comum com o nome ja posto e a regra
 * preenchida (`corpoDoModelo`); Tamanho e Sabores criam o grupo com o papel e
 * a regra fixa dele. Depois vem o nome e "Criar grupo" (dourado). Quem chama
 * decide para onde ir: o grupo novo abre no detalhe; a lista de sabores abre
 * em Sabores.
 * Comentario sem acento (catraca de i18n).
 */

const ICONE: Readonly<Record<ModeloDeGrupo, LucideIcon>> = {
  tamanho: Ruler,
  sabores: Pizza,
  borda: CircleDot,
  adicional: CirclePlus,
  bebida: CupSoda,
  outro: ListPlus,
};

const TITULO: Readonly<Record<ModeloDeGrupo, string>> = {
  tamanho: "cardapio.casa.complementos.novo.tamanho",
  sabores: "cardapio.casa.complementos.novo.sabores",
  borda: "cardapio.casa.complementos.novo.borda",
  adicional: "cardapio.casa.complementos.novo.adicional",
  bebida: "cardapio.casa.complementos.novo.bebida",
  outro: "cardapio.casa.complementos.novo.outro",
};

const FRASE: Readonly<Record<ModeloDeGrupo, string>> = {
  tamanho: "cardapio.casa.complementos.novo.tamanhoFrase",
  sabores: "cardapio.casa.complementos.novo.saboresFrase",
  borda: "cardapio.casa.complementos.novo.bordaFrase",
  adicional: "cardapio.casa.complementos.novo.adicionalFrase",
  bebida: "cardapio.casa.complementos.novo.bebidaFrase",
  outro: "cardapio.casa.complementos.novo.outroFrase",
};

const NOME_PRONTO: Readonly<Record<ModeloDeGrupo, string | null>> = {
  tamanho: null,
  sabores: null,
  borda: "cardapio.casa.complementos.novo.nomeBorda",
  adicional: "cardapio.casa.complementos.novo.nomeAdicional",
  bebida: "cardapio.casa.complementos.novo.nomeBebida",
  outro: null,
};

export type NovoGrupoProps = {
  /** O grupo nasceu: quem chama abre o detalhe (ou Sabores, na lista de sabores). */
  aoCriar: (grupo: ModifierGroup, modelo: ModeloDeGrupo) => void;
};

export function NovoGrupo({ aoCriar }: NovoGrupoProps) {
  const { t } = useTranslation();
  const acoes = useAcoesDeComplementos();
  const textos = useTextosDoCampo();
  const id = useId();
  const entrada = useRef<HTMLInputElement | null>(null);
  const [modelo, setModelo] = useState<ModeloDeGrupo | null>(null);
  const [nome, setNome] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [criando, setCriando] = useState(false);

  const escolher = (proximo: ModeloDeGrupo) => {
    setModelo(proximo);
    setErro(null);
    const pronto = NOME_PRONTO[proximo];
    setNome(modeloTemNome(proximo) && pronto ? t(pronto) : "");
    window.requestAnimationFrame(() => entrada.current?.focus({ preventScroll: false }));
  };

  const criar = async () => {
    if (!modelo || criando) return;
    const limpo = nome.replace(/\s+/g, " ").trim();
    if (!limpo) {
      setErro(t("cardapio.casa.complementos.novo.nomeVazio"));
      entrada.current?.focus();
      return;
    }
    setCriando(true);
    const saida = await acoes.criarGrupo(corpoDoModelo(modelo, limpo));
    setCriando(false);
    if (!saida.ok) {
      setErro(saida.erro || t("cardapio.casa.comum.gravacao.naoSalvo"));
      return;
    }
    aoCriar(saida.grupo, modelo);
  };

  return (
    <section className="cda-com-novo" aria-labelledby={`${id}-titulo`} data-inv="4.criar H5">
      <h3 id={`${id}-titulo`} className="cda-com-novo__titulo">
        {t("cardapio.casa.complementos.novo.pergunta")}
      </h3>
      <div className="cdk-choices cda-com-novo__cartoes">
        {MODELOS_DE_GRUPO.map((item) => (
          <CartaoDeEscolha
            key={item}
            titulo={t(TITULO[item])}
            frase={t(FRASE[item])}
            icone={ICONE[item]}
            escolhido={modelo === item}
            aoEscolher={() => escolher(item)}
          />
        ))}
      </div>
      {modelo ? (
        <div className="cda-com-novo__nome">
          <CasaCampo id={`${id}-nome`} rotulo={t("cardapio.casa.complementos.novo.nome")} textos={textos} erro={erro}>
            <span className="cdf-ctl">
              <input
                ref={entrada}
                id={`${id}-nome`}
                type="text"
                value={nome}
                maxLength={120}
                autoComplete="off"
                aria-invalid={erro ? true : undefined}
                onChange={(evento) => {
                  setNome(evento.target.value);
                  if (erro) setErro(null);
                }}
                onKeyDown={(evento) => {
                  if (evento.key === "Enter") {
                    evento.preventDefault();
                    void criar();
                  }
                }}
              />
            </span>
          </CasaCampo>
          <Button variant="primary" state={criando ? "loading" : "idle"} onClick={() => void criar()}>
            {t("cardapio.casa.complementos.novo.criar")}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
