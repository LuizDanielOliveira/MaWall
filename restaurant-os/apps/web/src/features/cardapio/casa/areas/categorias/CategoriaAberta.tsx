import { useContext, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Category } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { Toggle } from "../../../../../ui/components/Toggle";
import { joinList } from "../../../model/texto";
import { PUBLIC_NOTE_MAX, toggleStore } from "../../../model/categorias";
import { storesOfCategory } from "../../../model/lojas";
import { CasaCampoTexto } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { nomeCurto } from "../../coluna/alcance";
import { LinkParaFora } from "../../pecas/LinkParaFora";
import { SegundaOnda } from "../../pecas/SegundaOnda";
import { useGravacao, useTextosDoCampo } from "../../use-gravacao";
import { entradaDepoisDe, loteDepoisDe } from "./ordem";
import { FraseComDesfazer, RecusaNoLugar, SalvoComDesfazer } from "./resultado";
import { CAMPOS_DAS_LOJAS, ContextoDaSaidaDaLente, useAcoesDeCategorias, type FatoDaCategoria } from "./use-categorias";

/*
 * A LINHA ABERTA NO LUGAR (conceito 4.6, cerca de 330 de altura; campos em 2
 * colunas de 556 a 1920, numa coluna no palco estreito e no celular):
 *   - "Nome" (pelo menos 2 letras) e "Texto para o cliente" (ate 160, com a
 *     ajuda "Aparece embaixo do nome da categoria na loja."): gravam ao sair;
 *   - "Em quais marcas": uma chave de ligar por loja (o `Toggle` com o nome
 *     da loja em B 14/700, igual nos dois estados: aparecer numa loja nao e
 *     venda), so com acesso a filial; a ultima nao desliga ("Fica em pelo
 *     menos uma loja..."); sem a permissao, leitura ("As marcas mudam com
 *     acesso a filial."). Desligar a loja que a lente mostra tira a linha da
 *     lista: quem grava e diz o resultado e a area (`useSaidaDaLente`);
 *   - o destaque nao se escolhe aqui: liga a Loja publica (uma categoria por
 *     filial, so a Loja publica limpa a anterior);
 *   - "Pausar os 6 produtos" ou "Voltar os 6 a vender" (o lote do servidor,
 *     sem confirmacao, com o Desfazer), "Ordem dos produtos" (sem permissao
 *     de editar, "Ver a ordem dos produtos": a pagina mostra a posicao real e
 *     o motivo de quem nao aparece), "Codigos fiscais desta categoria" (fora
 *     do Cardapio) e "Fechar";
 *   - no prototipo, os tres lugares de 2a onda (foto, horario e excluir).
 * Cada selo e frase leva o Desfazer da entrada do proprio pedido (o campo
 * que ele gravou): o texto salvo depois do nome nao toma o Desfazer do nome.
 * Comentario sem acento (catraca de i18n).
 */

/* Os campos que cada pedido grava (a entrada do historico do Desfazer casa por eles). */
const CAMPOS_DO_NOME = ["name"] as const;
const CAMPOS_DO_TEXTO = ["publicNote"] as const;

type ResultadoDoLote = { desde: number; ids: readonly string[]; frase: string; acao: "pause" | "resume" } | null;
type RecusaDoLote = { texto: string; tentar: () => void } | null;

export type CategoriaAbertaProps = {
  fato: FatoDaCategoria;
  comMarcas: boolean;
  aoFechar: () => void;
};

export function CategoriaAberta({ fato, comMarcas, aoFechar }: CategoriaAbertaProps) {
  const { t } = useTranslation();
  const { pode, historico, ir } = useCasa();
  const acoes = useAcoesDeCategorias();
  const textos = useTextosDoCampo();
  const { categoria } = fato;
  const id = categoria.id;
  const editar = pode.editar;
  const nome = useGravacao(acoes.errorOf("category", id, "name"), `catalogo:category:${id}:name`);
  const texto = useGravacao(acoes.errorOf("category", id, "publicNote"), `catalogo:category:${id}:publicNote`);
  const [nomeDoResultado, setNomeDoResultado] = useState<{ desde: number } | null>(null);
  const [textoDoResultado, setTextoDoResultado] = useState<{ desde: number } | null>(null);
  const [lote, setLote] = useState<ResultadoDoLote>(null);
  const [recusaDoLote, setRecusaDoLote] = useState<RecusaDoLote>(null);
  const [rodandoLote, setRodandoLote] = useState(false);

  const vendendo = fato.produtos.filter((produto) => produto.isAvailable);
  const pausados = fato.produtos.filter((produto) => !produto.isAvailable);
  const acaoDoLote: "pause" | "resume" | null = vendendo.length ? "pause" : pausados.length ? "resume" : null;
  const alvosDoLote = acaoDoLote === "pause" ? vendendo : pausados;

  const rodarLote = async (acao: "pause" | "resume", produtos: typeof alvosDoLote) => {
    if (rodandoLote) return;
    setRecusaDoLote(null);
    setLote(null);
    const desde = historico.entries[0]?.id ?? 0;
    setRodandoLote(true);
    try {
      const saida = await acoes.pausarOuVoltar(acao, produtos);
      if (!saida) return;
      const manter = new Set(saida.keepIds);
      const feitos = produtos.filter((produto) => !manter.has(produto.id));
      const razao = saida.lines.find((linha) => linha.tone === "bad")?.params?.reason;
      const motivo = typeof razao === "string" ? razao : textos.naoSalvo;
      if (feitos.length) {
        const chave = acao === "pause" ? "cardapio.casa.categorias.aberta.pausou" : "cardapio.casa.categorias.aberta.voltou";
        setLote({ desde, ids: feitos.map((produto) => produto.id), frase: t(chave, { count: feitos.length, nome: nomeCurto(categoria.name) }), acao });
      }
      if (manter.size) {
        const restantes = produtos.filter((produto) => manter.has(produto.id));
        setRecusaDoLote({
          texto: feitos.length
            ? t("cardapio.casa.categorias.aberta.loteParcial", { count: feitos.length, total: produtos.length, motivo })
            : t("cardapio.casa.categorias.aberta.loteFalhou", { motivo }),
          tentar: () => void rodarLote(acao, restantes),
        });
      }
    } finally {
      setRodandoLote(false);
    }
  };

  const entradaDoLote = lote ? loteDepoisDe(historico.entries, lote.desde, lote.ids, lote.acao) : null;
  const entradaDoNome = nomeDoResultado ? entradaDepoisDe(historico.entries, nomeDoResultado.desde, id, CAMPOS_DO_NOME) : null;
  const entradaDoTexto = textoDoResultado ? entradaDepoisDe(historico.entries, textoDoResultado.desde, id, CAMPOS_DO_TEXTO) : null;
  const destaque = categoria.isFeatured ? t("cardapio.casa.categorias.aberta.destaqueEsta") : t("cardapio.casa.categorias.aberta.destaqueOutras");

  return (
    <div className="cda-cat-aberta" role="group" aria-label={t("cardapio.casa.categorias.aberta.rotulo", { nome: categoria.name })} data-inv="G6 S4 V7.marca-da-categoria">
      {/* Um formulario: cada campo tem a altura dele (o texto tem duas linhas e a ajuda). */}
      <div className="cda-cat-aberta__campos" data-simetria="livre">
        <div className="cda-cat-aberta__campo" data-inv="G5 G6.nome.minimo G8">
          {editar ? (
            <CasaCampoTexto
              rotulo={t("cardapio.casa.categorias.aberta.nome")}
              valor={categoria.name}
              max={80}
              chave={`categorias.nome:${id}`}
              gravacao={nome.gravacao}
              textos={textos}
              aviso={(rascunho) => (rascunho.trim().length < 2 ? t("cardapio.casa.categorias.aberta.nomeCurto") : null)}
              aposSalvo={entradaDoNome ? <SalvoComDesfazer nome={categoria.name} entrada={entradaDoNome} /> : undefined}
              onGravar={(valor) => {
                if (valor.trim().length < 2) return;
                const desde = historico.entries[0]?.id ?? 0;
                void nome.gravar(() => acoes.renomear(categoria, valor), () => !acoes.isPending(id)).then((ok) => {
                  if (ok) setNomeDoResultado({ desde });
                });
              }}
            />
          ) : (
            <Lido rotulo={t("cardapio.casa.categorias.aberta.nome")}>{categoria.name}</Lido>
          )}
        </div>
        <div className="cda-cat-aberta__campo" data-inv="3.texto G6.texto.limite O5">
          {editar ? (
            <CasaCampoTexto
              rotulo={t("cardapio.casa.categorias.aberta.texto")}
              valor={categoria.publicNote ?? ""}
              max={PUBLIC_NOTE_MAX}
              linhas={2}
              ajuda={t("cardapio.casa.categorias.aberta.textoAjuda")}
              chave={`categorias.texto:${id}`}
              gravacao={texto.gravacao}
              textos={textos}
              aposSalvo={entradaDoTexto ? <SalvoComDesfazer nome={categoria.name} entrada={entradaDoTexto} /> : undefined}
              onGravar={(valor) => {
                const desde = historico.entries[0]?.id ?? 0;
                void texto.gravar(() => acoes.mudarTexto(categoria, valor), () => !acoes.isPending(id)).then((ok) => {
                  if (ok) setTextoDoResultado({ desde });
                });
              }}
            />
          ) : (
            <Lido rotulo={t("cardapio.casa.categorias.aberta.texto")}>{categoria.publicNote ?? ""}</Lido>
          )}
        </div>
        {comMarcas ? <MarcasDaCategoria categoria={categoria} lojas={fato.lojas} /> : null}
      </div>
      <p className="cda-cat-aberta__destaque">
        <span>{destaque}</span>{" "}
        <LinkParaFora id="destaqueDaCategoria" rotulo={t("cardapio.casa.fora.destaqueDaCategoria.rotulo")} inv="3.destacar O4 V7.destaque" />
      </p>
      <div className="cda-cat-aberta__acoes">
        {editar && acaoDoLote ? (
          <Button
            variant="secondary"
            className="cda-cat-aberta__lote"
            data-inv="3.pausar N.pausar-categoria"
            state={rodandoLote ? "loading" : "idle"}
            onClick={() => void rodarLote(acaoDoLote, alvosDoLote)}
          >
            {acaoDoLote === "pause"
              ? t("cardapio.casa.categorias.aberta.pausarOs", { count: alvosDoLote.length })
              : t("cardapio.casa.categorias.aberta.voltarOs", { count: alvosDoLote.length })}
          </Button>
        ) : null}
        <Button
          variant="ghost"
          className="cda-cat-aberta__ordem"
          data-inv="7.ordenar D8 N.posicao"
          onClick={() => ir({ pagina: "ordem", categoria: id }, { chegada: { veioDe: "categorias" } })}
        >
          {editar ? t("cardapio.casa.categorias.aberta.ordem") : t("cardapio.casa.categorias.aberta.verOrdem")}
        </Button>
        <LinkParaFora id="fiscalDaCategoria" rotulo={t("cardapio.casa.fora.fiscalDaCategoria.rotulo")} inv="9.codigos-categoria V7.fiscal-categoria" />
        <Button variant="ghost" className="cda-cat-aberta__fechar" onClick={aoFechar}>
          {t("cardapio.casa.categorias.aberta.fechar")}
        </Button>
      </div>
      {lote ? (
        <p className="cda-cat-resultado">
          <FraseComDesfazer frase={lote.frase} entrada={entradaDoLote} />
        </p>
      ) : null}
      {recusaDoLote ? <RecusaNoLugar classe="cda-cat-recusa" texto={recusaDoLote.texto} tentar={recusaDoLote.tentar} /> : null}
      <div className="cda-cat-aberta__onda">
        <SegundaOnda rotulo={t("cardapio.casa.categorias.aberta.foto")} frase={t("cardapio.casa.categorias.aberta.fotoFrase")} selo={t("cardapio.casa.comum.segundaOnda")} />
        <SegundaOnda rotulo={t("cardapio.casa.categorias.aberta.horario")} frase={t("cardapio.casa.categorias.aberta.horarioFrase")} selo={t("cardapio.casa.comum.segundaOnda")} />
        <SegundaOnda rotulo={t("cardapio.casa.categorias.aberta.excluir")} frase={t("cardapio.casa.categorias.aberta.excluirFrase")} selo={t("cardapio.casa.comum.segundaOnda")} />
      </div>
    </div>
  );
}

/** Um campo so de leitura (sem permissao de editar): o rotulo e o valor, sem controle. */
function Lido({ rotulo, children }: { rotulo: string; children: string }) {
  return (
    <div className="cda-cat-lido">
      <span className="cda-cat-lido__rotulo">{rotulo}</span>
      <span className="cda-cat-lido__valor">{children}</span>
    </div>
  );
}

/**
 * "Em quais marcas": uma chave de ligar por loja (a principal primeiro), na
 * mesma gravacao da categoria (`brandIds` e `mainStoreHidden`). A chave e o
 * `Toggle` da casa com o nome da loja na frente, em B 14/700 nos dois estados
 * (a gramatica "Vendendo/Pausado" da chave de venda apagava a loja ligada e
 * destacava a desligada). A ultima loja nao desliga; a frase do resultado diz
 * onde a categoria deixou de aparecer. Desligar a loja que a lente mostra
 * tira a linha da lista na hora: esse pedido vai para a area
 * (`ContextoDaSaidaDaLente`), que diz o resultado e a recusa no topo.
 */
function MarcasDaCategoria({ categoria, lojas }: { categoria: Category; lojas: readonly string[] }) {
  const { t, i18n } = useTranslation();
  const { pode, data, historico } = useCasa();
  const acoes = useAcoesDeCategorias();
  const textos = useTextosDoCampo();
  const idDoRotulo = useId();
  const saidaDaLente = useContext(ContextoDaSaidaDaLente);
  const gravacao = useGravacao(acoes.errorOf("category", categoria.id, "stores"), `catalogo:category:${categoria.id}:stores`);
  const [aviso, setAviso] = useState<string | null>(null);
  const [resultado, setResultado] = useState<{ desde: number; frase: string } | null>(null);
  const todas = data.lens.brands;
  const lojaDaLente = data.lens.activeBrandId;
  const ligadas = useMemo(() => new Set(storesOfCategory(categoria, todas)), [categoria, todas]);

  if (!pode.marcas) {
    return (
      <div className="cda-cat-aberta__campo cda-cat-aberta__campo--largo" data-inv="3.quais R4">
        <div className="cda-cat-lido" data-campo={`categorias.marcas:${categoria.id}`} tabIndex={-1}>
          <span className="cda-cat-lido__rotulo">{t("cardapio.casa.categorias.aberta.marcas")}</span>
          <span className="cda-cat-lido__valor">{t("cardapio.casa.categorias.aberta.lojasLidas", { lojas: joinList(i18n.language, [...lojas]) })}</span>
          <span className="cda-cat-lido__nota">{t("cardapio.casa.estado.semMarcas")}</span>
        </div>
      </div>
    );
  }

  const gravando = gravacao.gravacao?.estado === "gravando";
  const trocar = (lojaId: string, nome: string, ligar: boolean) => {
    if (gravando) return;
    setAviso(null);
    setResultado(null);
    const corpo = toggleStore(categoria, lojaId, todas);
    if (!corpo) {
      setAviso(t("cardapio.casa.categorias.aberta.ultimaLoja"));
      return;
    }
    /* A loja que a lente mostra: a linha sai da lista; a area grava e diz o resultado no topo. */
    if (!ligar && lojaDaLente !== null && lojaId === lojaDaLente && saidaDaLente) {
      saidaDaLente({ categoria, corpo, loja: nome });
      return;
    }
    const desde = historico.entries[0]?.id ?? 0;
    void gravacao.gravar(() => acoes.mudarLojas(categoria, corpo), () => !acoes.isPending(categoria.id)).then((ok) => {
      if (ok)
        setResultado({
          desde,
          frase: ligar ? t("cardapio.casa.categorias.aberta.apareceNa", { loja: nome }) : t("cardapio.casa.categorias.aberta.naoAparece", { loja: nome }),
        });
    });
  };
  const erro = gravacao.gravacao?.estado === "erro" ? (gravacao.gravacao.mensagem ?? textos.naoSalvo) : null;
  const entrada = resultado ? entradaDepoisDe(historico.entries, resultado.desde, categoria.id, CAMPOS_DAS_LOJAS) : null;

  return (
    <div className="cda-cat-aberta__campo cda-cat-aberta__campo--largo" data-inv="3.quais G6.lojas.ultima R4">
      <div className="cda-cat-marcas" role="group" aria-labelledby={idDoRotulo} data-campo={`categorias.marcas:${categoria.id}`} aria-busy={gravando || undefined}>
        <span className="cda-cat-marcas__rotulo" id={idDoRotulo}>
          {t("cardapio.casa.categorias.aberta.marcas")}
        </span>
        <span className="cda-cat-marcas__chaves">
          {todas.map((loja) => (
            <span key={loja.id} className="cda-cat-marcas__chave" data-loja={loja.id}>
              <Toggle
                checked={ligadas.has(loja.id)}
                label={loja.name}
                ariaLabel={t("cardapio.casa.categorias.aberta.marca", { loja: loja.name })}
                ariaInvalid={gravacao.gravacao?.estado === "erro"}
                onChange={(ligar) => trocar(loja.id, loja.name, ligar)}
              />
            </span>
          ))}
        </span>
      </div>
      {aviso ? (
        <p className="cda-cat-aviso" role="status">
          {aviso}
        </p>
      ) : null}
      {erro ? <RecusaNoLugar classe="cda-cat-recusa" texto={erro} tentar={gravacao.tentar} /> : null}
      {resultado && !erro ? (
        <p className="cda-cat-resultado">
          <FraseComDesfazer frase={resultado.frase} entrada={entrada} />
        </p>
      ) : null}
    </div>
  );
}
