import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Modifier } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { CasaSegmentado, type CasaTentarDeNovo } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { BuscaDoDestino } from "../../pecas/BuscaDoDestino";
import { ChaveDeVenda } from "../../pecas/ChaveDeVenda";
import { ItemDoPainel, PainelPreso } from "../../pecas/PainelPreso";
import { useGravacao, useTextosDaChave, useTextosDoCampo } from "../../use-gravacao";
import { CampoDoPreco } from "./CelulaDePreco";
import { FotoDoSabor, MetaDoSabor } from "./CelulaDoSabor";
import { useAoLadoDaFoto } from "./fase-da-foto";
import { familiaDaLista } from "./familias";
import { devolverFoco } from "./foco";
import { buscarNaGrade, celulaDaFoto, linhasDaGrade, recheioDaLinha, type ColunaDaGrade, type LinhaDaGrade } from "./grade";
import { PizzaDoCliente } from "./PizzaDoCliente";
import { colunasVisiveis, familiasVisiveis, useAcoesDosSabores, useSaboresDaLoja } from "./use-sabores";
import "./sabores.css";

/*
 * SABORES NO CELULAR (conceito 9, camada 2; janela ate 767). A casca desenha
 * a cabeca ("Cardapio", o nome, a pergunta e "Ver como o cliente ve"); aqui
 * mora o conteudo: o segmentado das familias, a busca e "Lista: Grande"
 * (qual preco a linha mostra). A linha tem 2 andares: a miniatura de 44 e o
 * nome com a 2a linha ("Por foto" quando a miniatura vazia e botao, e o
 * recheio); depois, o preco da lista escolhida (o mesmo campo da grade,
 * que grava ao sair) e a chave dela. "A PIZZA DO CLIENTE" e uma faixa de 56
 * que abre o disco de 160 ao tocar. Tudo a 44; a pagina rola.
 * Comentario sem acento (catraca de i18n).
 */

function ChaveDaLista({
  coluna,
  linha,
  opcao,
  editar,
  aoErro,
}: {
  coluna: ColunaDaGrade;
  linha: LinhaDaGrade;
  opcao: Modifier;
  editar: boolean;
  aoErro: (mensagem: string | null) => void;
}) {
  const acoes = useAcoesDosSabores();
  const rotulos = useTextosDaChave(linha.name);
  const { naoSalvo } = useTextosDoCampo();
  const [recusa, setRecusa] = useState<string | null>(null);
  const { gravacao, gravar } = useGravacao(recusa);
  /* A recusa vai para a linha (e sai dela quando some ou a chave desmonta). */
  const avisar = useRef(aoErro);
  avisar.current = aoErro;
  const mensagem = gravacao?.estado === "erro" ? (gravacao.mensagem ?? naoSalvo) : null;
  useEffect(() => {
    avisar.current(mensagem);
  }, [mensagem]);
  useEffect(() => () => avisar.current(null), []);
  if (!editar) return <span className="cda-sab-venda__leitura">{opcao.isActive ? rotulos.vendendo : rotulos.pausado}</span>;
  return (
    <span data-inv="5.pausar">
      <ChaveDeVenda
        nome={linha.name}
        ligado={opcao.isActive}
        modo="lista"
        gravacao={gravacao}
        rotulos={rotulos}
        aoTrocar={(ligado) => {
          void gravar(async () => {
            const saida = await acoes.mudarVenda([{ coluna, opcao }], linha.name, ligado);
            setRecusa(saida && saida.recusados ? saida.motivo : null);
            return !saida || saida.recusados === 0;
          });
        }}
      />
    </span>
  );
}

/**
 * A linha de dois andares do sabor no celular. A recusa do preco (ou da
 * chave, ou o erro da foto) nao cabe em 2 linhas embaixo do campo de 148: vai
 * para a largura da linha, embaixo do segundo andar.
 */
function LinhaDoCelular({
  linha,
  colunas,
  familia,
  lista,
  editar,
}: {
  linha: LinhaDaGrade;
  colunas: readonly ColunaDaGrade[];
  familia: readonly ColunaDaGrade[];
  lista: ColunaDaGrade;
  editar: boolean;
}) {
  const [erroDoPreco, setErroDoPreco] = useState<string | null>(null);
  /* Na recusa do servidor do preco, como tentar de novo (o objeto do campo; o formato errado nao se repete). */
  const [tentarDoPreco, setTentarDoPreco] = useState<CasaTentarDeNovo | null>(null);
  const [erroDaChave, setErroDaChave] = useState<string | null>(null);
  const [erroDaFoto, setErroDaFoto] = useState<string | null>(null);
  const { tentar: rotuloDoTentar } = useTextosDoCampo();
  const celula = celulaDaFoto(linha, colunas);
  const recheio = recheioDaLinha(linha, colunas);
  const { aoLado, aoEnvio } = useAoLadoDaFoto(celula, editar);
  const opcao = linha.cells[lista.id] ?? null;
  const erro = erroDoPreco ?? erroDaChave ?? erroDaFoto;
  const tentar = erroDoPreco ? tentarDoPreco : null;
  return (
    <li className="cda-sab-celular__linha" data-sabor={linha.key}>
      <div className="cda-sab-celular__andar">
        {celula ? <FotoDoSabor celula={celula} linha={linha} familia={familia} nome={linha.name} editar={editar} aoErro={setErroDaFoto} aoEnvio={aoEnvio} /> : null}
        <span className="cda-sab-celular__texto">
          <span className="cda-sab-celular__nome">{linha.name}</span>
          <MetaDoSabor aoLado={aoLado} recheio={recheio} />
        </span>
      </div>
      <div className="cda-sab-celular__andar cda-sab-celular__andar--preco">
        <CampoDoPreco coluna={lista} linha={linha} nome={linha.name} opcao={opcao} editar={editar} aoErro={setErroDoPreco} aoTentar={setTentarDoPreco} />
        {opcao ? <ChaveDaLista coluna={lista} linha={linha} opcao={opcao} editar={editar} aoErro={setErroDaChave} /> : null}
      </div>
      {erro ? (
        <p className="cda-sab-celular__erro" role="alert">
          <span>{erro}</span>
          {tentar ? (
            <button type="button" className="cdf-field__retry cda-sab-tentar" onClick={() => tentar.tentar()}>
              <RefreshCw size={16} aria-hidden="true" />
              {rotuloDoTentar}
            </button>
          ) : null}
        </p>
      ) : null}
    </li>
  );
}

export default function CelularSabores() {
  const { t } = useTranslation();
  const { pode, lugar } = useCasa();
  const pedidas = useMemo(() => (lugar.lista ? [lugar.lista] : []), [lugar.lista]);
  const sabores = useSaboresDaLoja(null, pedidas);
  const familias = useMemo(() => familiasVisiveis(sabores.familias, false, pedidas), [sabores.familias, pedidas]);
  const [familiaId, setFamiliaId] = useState<string | null>(null);
  const familia = familias.find((item) => item.id === familiaId) ?? familiaDaLista(familias, lugar.lista) ?? familias[0] ?? null;
  const colunas = useMemo(() => colunasVisiveis(familia, false, pedidas), [familia, pedidas]);
  /* A foto nova do sabor vale em todas as listas da familia, as escondidas inclusive. */
  const listasDaFamilia = useMemo(() => colunasVisiveis(familia, true, pedidas), [familia, pedidas]);
  const [listaId, setListaId] = useState<string | null>(lugar.lista);
  const lista = colunas.find((item) => item.id === listaId) ?? colunas[0] ?? null;
  const [busca, setBusca] = useState("");
  const linhas = useMemo(() => buscarNaGrade(linhasDaGrade(colunas), colunas, busca), [colunas, busca]);
  const caixa = useRef<HTMLSpanElement | null>(null);
  const [ancora, setAncora] = useState<HTMLElement | null>(null);
  const fechar = () => {
    setAncora(null);
    devolverFoco(caixa.current);
  };

  if (!familia || !lista) {
    return (
      <div className="cda-sab-celular" data-casa-area="sabores" data-inv="I9.nenhuma-lista">
        <p className="cda-sab-nota">{t("cardapio.casa.sabores.estado.vazioTitulo")}</p>
        <p className="cda-sab-nota">{t("cardapio.casa.sabores.estado.vazioTexto")}</p>
      </div>
    );
  }

  return (
    <div className="cda-sab-celular" data-casa-area="sabores">
      {familias.length > 1 ? (
        <CasaSegmentado
          rotulo={t("cardapio.casa.sabores.barra.familias")}
          opcoes={familias.map((item) => ({ valor: item.id, rotulo: item.nome }))}
          valor={familia.id}
          onEscolher={(id) => {
            setFamiliaId(id);
            setListaId(null);
          }}
        />
      ) : null}
      <span data-inv="I4">
        <BuscaDoDestino valor={busca} aoMudar={setBusca} marcador={t("cardapio.casa.sabores.barra.buscar")} rotulo={t("cardapio.casa.sabores.barra.buscar")} />
      </span>
      {colunas.length > 1 ? (
        <span ref={caixa} className="cda-sab-celular__lista-de-preco">
          <Button
            variant="secondary"
            aria-haspopup="menu"
            aria-expanded={ancora !== null}
            iconRight={<ChevronDown size={16} aria-hidden="true" />}
            onClick={() => (ancora ? fechar() : setAncora(caixa.current))}
          >
            {t("cardapio.casa.sabores.celular.lista", { lista: lista.rotulo })}
          </Button>
          <PainelPreso ancora={ancora} aberto={ancora !== null} aoFechar={fechar} rotulo={t("cardapio.casa.sabores.celular.listaPainel")}>
            {colunas.map((item) => (
              <ItemDoPainel
                key={item.id}
                escolhido={item.id === lista.id}
                aoEscolher={() => {
                  setListaId(item.id);
                  fechar();
                }}
              >
                {item.rotulo}
              </ItemDoPainel>
            ))}
          </PainelPreso>
        </span>
      ) : null}
      <PizzaDoCliente colunas={colunas} lista={lista.id} aoEscolherLista={setListaId} produtos={sabores.produtos} digitado={null} modo="celular" />
      {linhas.length ? (
        <ul className="cda-sab-celular__linhas" data-inv="5.grade I1" data-simetria="livre">
          {linhas.map((linha) => (
            <LinhaDoCelular key={linha.key} linha={linha} colunas={colunas} familia={listasDaFamilia} lista={lista} editar={pode.editar} />
          ))}
        </ul>
      ) : (
        <p className="cda-sab-nota" role="status" data-inv="I9.nada-achado">
          {t("cardapio.casa.sabores.grade.nadaAchado", { termo: busca.trim() })}
        </p>
      )}
    </div>
  );
}
