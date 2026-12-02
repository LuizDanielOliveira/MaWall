import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import { useCasa } from "../../casa-contexto";
import { IrPara } from "../../pecas/IrPara";
import { useCopiaDaVisita } from "../produto/publico";
import { FalhaNoLugar } from "./pecas-do-custo";
import { chaveDaCopia, guardarCopia, lerCopiaGuardada, partesRecusadas, type CopiaGuardada, type ParteGuardada } from "./regras-do-custo";
import { podeRepetir, useCopiarDaOriginal, useFalhaPorFora, useFraseDoErro, type ParteCopiada } from "./use-custo";

/*
 * A COPIA QUE ACABOU DE NASCER (conceito 5.3; INVENTARIO D4): "Fazer uma
 * copia" leva quase tudo, menos a ficha tecnica e os codigos fiscais. No
 * topo do bloco, so na copia desta visita (o registro do produto aberto,
 * pelo `publico.ts` dele): "A copia nao leva ficha tecnica nem codigos
 * fiscais. Copiar da original". O "ir" copia da original a ficha (com acesso
 * ao estoque) e os codigos proprios (com acesso as configuracoes); cada parte
 * diz o que o servidor guardou, ou a recusa, com "Tentar de novo". A parte
 * recusada fica no lugar e no selo da casa ("custo:copia:ID",
 * `useFalhaPorFora`): a pergunta de saida diz o produto e o "Tentar de novo"
 * dela refaz o mesmo envio, so das partes recusadas; sai quando elas passam
 * ou quando a nota sai da tela (sair do produto). O resultado desta visita
 * mora na casa (a recusa ja dita, `guardarCopia`): o bloco que remonta pela
 * largura traz de volta a frase de cada parte, e o selo com a recusada.
 * Comentario sem acento (catraca de i18n).
 */

export function CopiarDaOriginal({ produto }: { produto: Product }) {
  const copia = useCopiaDaVisita(produto.id);
  if (!copia) return null;
  return <NotaDaCopia produto={produto} origem={copia.origem} />;
}

type Partes = { ficha: boolean; codigos: boolean };

function NotaDaCopia({ produto, origem }: { produto: Product; origem: string }) {
  const { t } = useTranslation();
  const { pode, campos, coluna } = useCasa();
  const { visita } = coluna;
  const copiar = useCopiarDaOriginal(produto.id, origem);
  const fraseDoErro = useFraseDoErro();
  const chave = chaveDaCopia(produto.id);
  const falha = useFalhaPorFora(chave);
  const [copiando, setCopiando] = useState(false);
  /* O resultado desta visita volta com o bloco que remonta (a largura que troca a arvore). */
  const [resultado, setResultado] = useState<CopiaGuardada | null>(() => lerCopiaGuardada(campos.lerRascunho(chave), visita));
  /* O resultado de agora, para juntar a parte pedida com a que ficou (e saber o que ainda falha). */
  const resultadoAgora = useRef(resultado);
  /* Uma copia por vez: o "Tentar de novo" do lugar e o da pergunta de saida nao mandam duas. */
  const emCurso = useRef(false);
  const podeAlgo = (pode.verEstoque && pode.editarEstoque) || (pode.verConfig && pode.editarConfig);
  /* A recusa vira o que a casa guarda: a frase ja dita e se repetir o mesmo envio ajuda. */
  const paraGuardar = (parte: ParteCopiada | null): ParteGuardada | null =>
    parte?.tipo === "falhou" ? { tipo: "falhou", frase: fraseDoErro(parte.erro), repete: podeRepetir(parte.erro) } : parte;
  const fazer = async (partes: Partes) => {
    if (emCurso.current) return;
    emCurso.current = true;
    setCopiando(true);
    const feito = await copiar(partes).finally(() => {
      emCurso.current = false;
    });
    setCopiando(false);
    /* A parte que nao foi pedida agora (o "Tentar de novo" de uma so) fica como estava. */
    const antes = resultadoAgora.current;
    const proximo: CopiaGuardada = {
      ficha: partes.ficha ? paraGuardar(feito.ficha) : (antes?.ficha ?? null),
      codigos: partes.codigos ? paraGuardar(feito.codigos) : (antes?.codigos ?? null),
    };
    resultadoAgora.current = proximo;
    setResultado(proximo);
    /* A recusa no lugar acende o selo; o "Tentar de novo" da pergunta de saida refaz o envio das partes recusadas. */
    const recusadas = partesRecusadas(proximo);
    if (recusadas.ficha || recusadas.codigos) falha.registrar(produto.name, () => fazerAgora.current(recusadas));
    else falha.soltar();
  };
  const fazerAgora = useRef(fazer);
  fazerAgora.current = fazer;

  /* O resultado a vista mora na casa nesta visita (o bloco que remonta o traz de volta). */
  const guardado = resultado ? guardarCopia(visita, resultado) : undefined;
  useEffect(() => {
    campos.guardarRascunho(chave, guardado);
  }, [campos, chave, guardado]);
  /* A recusa a vista e a falha no selo andam juntas: a que voltou com o bloco (a largura) acende o selo de novo. */
  useEffect(() => {
    const recusadas = partesRecusadas(resultadoAgora.current);
    if (recusadas.ficha || recusadas.codigos) falha.registrar(produto.name, () => fazerAgora.current(recusadas));
  }, [falha, produto.name]);

  const linha = (parte: ParteGuardada | null, qual: "ficha" | "codigos") => {
    if (!parte) return null;
    if (parte.tipo === "falhou") {
      const motivo = parte.frase;
      return (
        <FalhaNoLugar
          key={qual}
          texto={qual === "ficha" ? t("cardapio.casa.custo.copia.fichaFalhou", { motivo }) : t("cardapio.casa.custo.copia.codigosFalharam", { motivo })}
          aoTentar={parte.repete ? () => void fazer({ ficha: qual === "ficha", codigos: qual === "codigos" }) : null}
        />
      );
    }
    let texto: string;
    if (parte.tipo === "semPermissao") texto = qual === "ficha" ? t("cardapio.casa.estado.estoqueSoLeitura") : t("cardapio.casa.estado.fiscalSoLeitura");
    else if (parte.tipo === "sem") texto = qual === "ficha" ? t("cardapio.casa.custo.copia.semFicha") : t("cardapio.casa.custo.copia.semCodigos");
    else if (qual === "codigos") texto = t("cardapio.casa.custo.copia.codigos");
    /* Zero nao tem numero na frase (o plural de 0 em pt-BR e o "one"). */
    else texto = parte.itens > 0 ? t("cardapio.casa.custo.copia.ficha", { count: parte.itens }) : t("cardapio.casa.custo.copia.semFicha");
    return (
      <p key={qual} className="cda-cus-resultado" role="status">
        {texto}
      </p>
    );
  };
  return (
    <div className="cda-cus-copia" data-inv="D4.sem-ficha-fiscal">
      <p className="cda-cus-copia__frase">
        {t("cardapio.casa.custo.copia.nota")}
        {podeAlgo && !resultado ? (
          <>
            {" "}
            <span aria-hidden="true">{t("cardapio.casa.comum.separador")}</span>{" "}
            {copiando ? (
              <span className="cda-cus-copia__andando" role="status">
                {t("cardapio.casa.custo.copia.copiando")}
              </span>
            ) : (
              <IrPara rotulo={t("cardapio.casa.custo.copia.copiar")} aoIr={() => void fazer({ ficha: pode.verEstoque, codigos: pode.verConfig })} />
            )}
          </>
        ) : null}
      </p>
      {resultado ? (
        <>
          {linha(resultado.ficha, "ficha")}
          {linha(resultado.codigos, "codigos")}
        </>
      ) : null}
    </div>
  );
}
