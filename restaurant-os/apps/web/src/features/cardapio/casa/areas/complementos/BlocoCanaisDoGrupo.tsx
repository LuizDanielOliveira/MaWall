import { useId, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ModifierGroup, Product } from "../../../../../lib/api";
import { storeOfSaved } from "../../../../../lib/brand-lens-scope";
import { Button } from "../../../../../ui/components/Button";
import { useCasa } from "../../casa-contexto";
import type { ConexaoDaCasa } from "../../casa-dados";
import { BlocoDaCasa } from "../../pecas/EditorDaCasa";
import { IrPara } from "../../pecas/IrPara";
import { resultadoDoReenvio, type ResultadoDoReenvio } from "./textos-do-grupo";
import { conexoesDoGrupo, useAcoesDeComplementos } from "./use-complementos";
import "./complementos.css";

/*
 * CANAIS, "Como vai para o iFood?" (conceito 4.5):
 *   - a frase de que pausa e preco das opcoes vao sozinhos;
 *   - "Reenviar Bordas ao iFood" (fantasma), so quando alguma conexao do
 *     iFood que vende um produto deste grupo publica. O servidor poe na fila
 *     cada opcao do grupo e diz quantos comandos foram e quantos pulou; a
 *     frase sai dessa resposta (`resultadoDoReenvio`): "Reenviado ao iFood da
 *     Caserita e da Dom Vitorio." so com algum comando na fila, e "Nada foi
 *     para a fila do iFood." quando nada foi (o iFood ainda sem o grupo, a
 *     gestao do cardapio desligada). A conexao com erro vem do papel dela
 *     ("Sabor que Vicia: a conexao esta com erro.");
 *   - sem conexao que publica, a frase de que nenhuma publica (com ou sem
 *     permissao de editar);
 *   - "Nome e ordem chegam quando voce publica o cardapio em Canais".
 * Comentario sem acento (catraca de i18n).
 */

export function BlocoCanaisDoGrupo({ grupo, produtos, aoFicarAVista }: { grupo: ModifierGroup; produtos: readonly Product[]; aoFicarAVista?: () => void }) {
  const { t, i18n } = useTranslation();
  const { conexoes, data, pode, ir } = useCasa();
  const acoes = useAcoesDeComplementos();
  const id = useId();
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<ResultadoDoReenvio | null>(null);
  const doGrupo = conexoesDoGrupo(conexoes, produtos);
  const publicam = doGrupo.filter((conexao) => conexao.papel === "publica");
  const comErro = doGrupo.filter((conexao) => conexao.papel === "com-erro");
  const lojaDe = (conexao: ConexaoDaCasa) => data.lens.brands.find((marca) => marca.id === storeOfSaved(conexao.loja))?.name ?? conexao.nome;

  const reenviar = async () => {
    if (enviando) return;
    setEnviando(true);
    const saida = await acoes.reenviar(grupo);
    setEnviando(false);
    setResultado(
      resultadoDoReenvio((chave, params) => t(chave, params), i18n.language, saida, {
        publicam: publicam.map(lojaDe),
        comErro: comErro.map(lojaDe),
      }),
    );
  };

  return (
    <BlocoDaCasa
      id={`${id}-canais`}
      olho={t("cardapio.casa.complementos.canais.olho")}
      pergunta={t("cardapio.casa.complementos.canais.pergunta")}
      bloco="grupo-canais"
      aoFicarAVista={aoFicarAVista}
    >
      <div className="cda-com-canais">
        <p className="cda-com-nota" data-inv="H9.vai-aos-canais">
          {t("cardapio.casa.complementos.canais.sozinhos")}
        </p>
        {!publicam.length ? (
          <p className="cda-com-nota cda-com-canais__nenhuma">{t("cardapio.casa.complementos.canais.nenhumaPublica")}</p>
        ) : pode.editar ? (
          <span className="cda-com-canais__reenviar" data-inv="H11 4.reenviar T9">
            <Button variant="ghost" state={enviando ? "loading" : "idle"} iconLeft={<RefreshCw size={16} aria-hidden="true" />} onClick={() => void reenviar()}>
              {t("cardapio.casa.complementos.canais.reenviar", { grupo: grupo.name })}
            </Button>
          </span>
        ) : null}
        {resultado ? (
          <div className="cda-com-canais__resultado" role="status" data-inv="H11.resultado">
            <p className={resultado.tipo === "erro" ? "cda-com-erro" : resultado.tipo === "ok" ? "cda-com-canais__feito" : "cda-com-canais__nada"}>{resultado.frase}</p>
            {resultado.extras.map((extra) => (
              <p key={extra} className="cda-com-canais__extra">
                {extra}
              </p>
            ))}
            {resultado.erros.map((erro) => (
              <p key={erro} className="cda-com-erro">
                {erro}
              </p>
            ))}
          </div>
        ) : null}
        <IrPara rotulo={t("cardapio.casa.complementos.canais.publicar")} aoIr={() => ir({ area: "canais" })} />
      </div>
    </BlocoDaCasa>
  );
}
