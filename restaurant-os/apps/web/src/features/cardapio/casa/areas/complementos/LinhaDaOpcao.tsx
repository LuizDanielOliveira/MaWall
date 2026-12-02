import { useState } from "react";
import { ArrowDown, ArrowUp, ChevronRight, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Modifier, ModifierGroup } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { formatTime } from "../../../../../ui/formatters";
import { moneyParts } from "../../../model/dinheiro";
import { CasaCampoDinheiro, CasaCampoTexto, CasaPasso } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { ChaveDeVenda } from "../../pecas/ChaveDeVenda";
import { DesfazerNoLugar } from "../../pecas/DesfazerNoLugar";
import { FotoMini } from "../../pecas/FotoMini";
import { PerguntaNoLugar } from "../../pecas/PerguntaNoLugar";
import {
  useFotoDaOpcao,
  useGravacaoDoCampo,
  useTextoDaFase,
  useTextosDaChave,
  useTextosDaFoto,
  useTextosDoCampo,
  useTextosDoDesfazer,
} from "../../use-gravacao";
import { mesmaOpcaoEmGrupos, papelDe } from "./regras-do-grupo";
import { itemDaOpcao, useAcoesDeComplementos } from "./use-complementos";
import "./complementos.css";

/*
 * A LINHA DA OPCAO (conceito 4.5, OPCOES, e 5.2, o grupo aberto no produto):
 * uma peca so, nos dois lugares. A linha de 52 da regua 4.2:
 *   - subir e descer (44 cada; "Subir Catupiry", "Descer Catupiry");
 *   - a miniatura de 44 (tocar abre o arquivo; soltar e colar tambem valem),
 *     com "Por foto" ao lado quando esta vazia e e botao;
 *   - o nome com a seta, que abre a linha no lugar (nome e descricao); sem
 *     quem abra (`aoAbrir`) ou sem permissao de editar, o nome e so texto,
 *     sem botao e sem seta (nada promete abrir o que nao abre);
 *   - o preco (o dinheiro compacto, 148): zero vale e aparece "Incluso". A
 *     palavra e a dica do campo vazio, nao o valor dele: clicar e digitar "5"
 *     grava R$ 5,00, e apagar o preco volta a "Incluso";
 *   - no grupo Tamanho, o "x 1,60" (de 0,25 a 10, ate 4 casas);
 *   - a chave de venda.
 * Pausar uma opcao que esta em outros grupos da loja pergunta no lugar:
 * "Catupiry esta em 3 grupos. Pausar so aqui ou nos 3?" com "So aqui" e "Nos
 * 3" (o Esc desiste). "Nos 3" vai num lote so ("Pausou Catupiry em 3 grupos.
 * - Desfazer"), nunca no "esgotar por nome" do servidor, que nao volta.
 * Sem permissao de editar: tudo em leitura, sem controle.
 * `data-campo="complementos.opcao:OPCAO"` e o foco que o toque no celular pede.
 * Comentario sem acento (catraca de i18n).
 */

export type LinhaDaOpcaoProps = {
  grupo: ModifierGroup;
  opcao: Modifier;
  /** A posicao na lista e quantas ha (subir e descer). */
  indice?: number;
  total?: number;
  aoMover?: (passo: -1 | 1) => void;
  /** Os grupos da loja: a opcao com o mesmo nome noutro grupo pede a pergunta. */
  gruposDaLoja?: readonly ModifierGroup[];
  /** "Selecionar": a caixa de marcar e o estado dela. */
  marcar?: { marcada: boolean; aoMarcar: (marcada: boolean) => void } | null;
  aberta?: boolean;
  aoAbrir?: (aberta: boolean) => void;
};

const BPS_NEUTRO = 10_000;

export function LinhaDaOpcao({ grupo, opcao, indice = 0, total = 1, aoMover, gruposDaLoja = [], marcar = null, aberta = false, aoAbrir }: LinhaDaOpcaoProps) {
  const { t, i18n } = useTranslation();
  const { pode, historico } = useCasa();
  const acoes = useAcoesDeComplementos();
  const textos = useTextosDoCampo();
  const textosDaChave = useTextosDaChave(opcao.name);
  const textosDoDesfazer = useTextosDoDesfazer(opcao.name);
  const fase = useTextoDaFase();
  const foto = useFotoDaOpcao(grupo, opcao);
  const textosDaFoto = useTextosDaFoto(opcao.name, Boolean(opcao.imageUrl));
  const editar = pode.editar;
  const preco = useGravacaoDoCampo(acoes.errorOf("modifier", opcao.id, "price"), `catalogo:modifier:${opcao.id}:price`);
  const [recusaDaVenda, setRecusaDaVenda] = useState<string | null>(null);
  /* A recusa do preco (formato, vazio ou a do servidor) mora na linha do erro, na largura da linha. */
  const [erroDoPreco, setErroDoPreco] = useState<string | null>(null);
  const venda = useGravacaoDoCampo(recusaDaVenda ?? acoes.errorOf("modifier", opcao.id, "active"), `catalogo:modifier:${opcao.id}:active`);
  const nome = useGravacaoDoCampo(acoes.errorOf("modifier", opcao.id, "name"), `catalogo:modifier:${opcao.id}:name`);
  const descricao = useGravacaoDoCampo(acoes.errorOf("modifier", opcao.id, "description"), `catalogo:modifier:${opcao.id}:description`);
  const multiplicador = useGravacaoDoCampo(acoes.errorOf("modifier", opcao.id, "multiplier"), `catalogo:modifier:${opcao.id}:multiplier`);
  const [pergunta, setPergunta] = useState<{ ativo: boolean } | null>(null);
  const [emGrupos, setEmGrupos] = useState<{ desde: number; chave: string } | null>(null);
  const tamanho = papelDe(grupo) === "SIZE";
  const iguais = mesmaOpcaoEmGrupos(opcao.name, gruposDaLoja.some((item) => item.id === grupo.id) ? gruposDaLoja : [grupo, ...gruposDaLoja]);
  const incluso = t("cardapio.casa.complementos.opcoes.incluso");
  const entradaDosGrupos = emGrupos ? (historico.entries.find((entrada) => entrada.id > emGrupos.desde && entrada.catalog?.label.key === emGrupos.chave) ?? null) : null;

  const trocarVenda = (ativo: boolean, todas: boolean) => {
    setPergunta(null);
    if (todas && iguais.length > 1) {
      const desde = historico.entries[0]?.id ?? 0;
      const chave = ativo ? "cardapio.casa.complementos.historico.voltouEmGrupos" : "cardapio.casa.complementos.historico.pausouEmGrupos";
      const itens = iguais.filter((item) => item.opcao.isActive !== ativo).map((item) => itemDaOpcao(item.grupo, item.opcao, { isActive: ativo }));
      void venda.gravar(async () => {
        const saida = await acoes.mudarOpcoes(itens, { key: chave, params: { name: opcao.name } });
        if (saida) setEmGrupos({ desde, chave });
        setRecusaDaVenda(saida && saida.failed.length ? saida.reason : null);
        return Boolean(saida && !saida.failed.length);
      });
      return;
    }
    void venda.gravar(async () => {
      setRecusaDaVenda(null);
      return acoes.mudarOpcao(grupo, opcao, { isActive: ativo }, "active", {
        key: ativo ? "cardapio.casa.complementos.historico.opcaoVolta" : "cardapio.casa.complementos.historico.opcaoPausa",
        params: { name: opcao.name, grupo: grupo.name },
      });
    }, () => !acoes.isPending(opcao.id));
  };

  /* A linha do erro, na largura da linha: o preco, a venda ou o multiplicador
     recusados, com "Tentar de novo" so onde mandar de novo pode dar certo (o
     formato errado do preco nao se repete: a pessoa corrige no campo). */
  const naoSalvo = textos.naoSalvo;
  const precoDoServidor = preco.gravacao?.estado === "erro" ? (preco.gravacao.mensagem ?? naoSalvo) : null;
  const erroDaLinha: { texto: string; tentar: (() => void) | null } | null = erroDoPreco
    ? { texto: erroDoPreco, tentar: precoDoServidor !== null && precoDoServidor === erroDoPreco ? preco.tentar : null }
    : venda.gravacao?.estado === "erro"
      ? { texto: venda.gravacao.mensagem ?? naoSalvo, tentar: venda.tentar }
      : multiplicador.gravacao?.estado === "erro"
        ? { texto: multiplicador.gravacao.mensagem ?? naoSalvo, tentar: multiplicador.tentar }
        : null;
  const classes = ["cda-com-opcao", opcao.isActive ? "" : "cda-com-opcao--pausada", aberta ? "cda-com-opcao--aberta" : ""].filter(Boolean).join(" ");
  return (
    <div className={classes} data-grupo={grupo.id} data-opcao={opcao.id}>
      <div className="cda-com-opcao__grade">
        {marcar ? (
          <label className="cda-com-opcao__marcar">
            <input
              type="checkbox"
              checked={marcar.marcada}
              aria-label={t("cardapio.casa.complementos.opcoes.lote.marcar", { nome: opcao.name })}
              onChange={(evento) => marcar.aoMarcar(evento.target.checked)}
            />
          </label>
        ) : null}
        {editar && aoMover ? (
          <span className="cda-com-opcao__mover" data-inv="4.ordem H14">
            <Button
              variant="ghost"
              className="cda-com-opcao__seta"
              aria-label={t("cardapio.casa.complementos.opcoes.subir", { nome: opcao.name })}
              aria-disabled={indice === 0 ? true : undefined}
              onClick={() => indice > 0 && aoMover(-1)}
            >
              <ArrowUp size={20} aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              className="cda-com-opcao__seta"
              aria-label={t("cardapio.casa.complementos.opcoes.descer", { nome: opcao.name })}
              aria-disabled={indice >= total - 1 ? true : undefined}
              onClick={() => indice < total - 1 && aoMover(1)}
            >
              <ArrowDown size={20} aria-hidden="true" />
            </Button>
          </span>
        ) : null}
        <span className="cda-com-opcao__foto" data-inv="2.foto H7">
          <FotoMini
            tamanho={44}
            url={opcao.imageUrl ?? null}
            nome={opcao.name}
            rotulo={opcao.imageUrl ? t("cardapio.casa.comum.foto.trocarDe", { nome: opcao.name }) : t("cardapio.casa.comum.foto.porEm", { nome: opcao.name })}
            envio={foto.envio ? { fase: fase(foto.envio), porcento: foto.envio.porcento } : null}
            aoArquivo={editar ? (arquivo) => void foto.enviar(arquivo) : undefined}
          />
          {/* A miniatura de 44 nao tem selo (regua 4.5): vazia e botao, "Por foto" fica ao lado e o toque nele e o da foto
              (o nome acessivel ja esta no botao da foto). Enviando, a fase toma o lugar. */}
          {editar && !opcao.imageUrl ? (
            <span
              className="cda-com-opcao__porfoto"
              aria-hidden="true"
              onClick={(evento) => evento.currentTarget.parentElement?.querySelector<HTMLButtonElement>(".cdk-ph__botao")?.click()}
            >
              {foto.envio ? fase(foto.envio) : t("cardapio.casa.comum.foto.por")}
            </span>
          ) : null}
        </span>
        <span className="cda-com-opcao__texto">
          {/* A linha aberta so tem campos para quem edita: sem isso (ou sem quem abra), o nome nao e botao. */}
          {editar && aoAbrir ? (
            <button
              type="button"
              className="cda-com-opcao__nome"
              aria-expanded={aberta}
              aria-label={aberta ? t("cardapio.casa.complementos.opcoes.fechar", { nome: opcao.name }) : t("cardapio.casa.complementos.opcoes.abrir", { nome: opcao.name })}
              data-campo={`complementos.opcao:${opcao.id}`}
              data-inv="H8 4.opcao-renomear"
              onClick={() => aoAbrir(!aberta)}
            >
              <span className="cda-com-opcao__nome-texto">{opcao.name}</span>
              <ChevronRight className="cda-com-opcao__seta-nome" size={16} aria-hidden="true" />
            </button>
          ) : (
            <span className="cda-com-opcao__rotulo cda-com-opcao__nome-texto" data-campo={`complementos.opcao:${opcao.id}`} tabIndex={-1}>
              {opcao.name}
            </span>
          )}
          {opcao.description ? <span className="cda-com-opcao__descricao">{opcao.description}</span> : null}
          {foto.erroDoEnvio ? (
            <span className="cda-com-opcao__erro" role="alert">
              {textosDaFoto.erro(foto.erroDoEnvio)}
            </span>
          ) : null}
        </span>
        <span className="cda-com-opcao__preco" data-inv="4.opcao-preco H8.sem-acrescimo">
          {editar ? (
            <CasaCampoDinheiro
              variante="compacto"
              centavos={opcao.priceCents}
              prefixo={opcao.priceCents === 0 ? "" : undefined}
              formatar={(centavos) => (centavos === 0 ? "" : moneyParts(centavos).amount)}
              placeholder={incluso}
              permitirVazio
              rotuloAcessivel={t("cardapio.casa.complementos.opcoes.precoDe", { nome: opcao.name })}
              zero="aceita"
              gravacao={preco.gravacao}
              textos={textos}
              erroDe={(codigo) => t(codigo === "ZERO" ? "cardapio.casa.comum.dinheiro.zero" : codigo === "EMPTY" ? "cardapio.casa.comum.dinheiro.vazio" : "cardapio.casa.comum.dinheiro.formato")}
              chave={`complementos.preco:${opcao.id}`}
              vizinho={`complementos:${grupo.id}`}
              aoErro={setErroDoPreco}
              onGravar={(centavos) => {
                /* O campo vazio e "Incluso" (zero). */
                const novo = centavos ?? 0;
                if (novo === opcao.priceCents) return;
                void preco.gravar(
                  () => acoes.precoDaOpcao(grupo, opcao, novo),
                  () => !acoes.isPending(opcao.id),
                );
              }}
            />
          ) : (
            <span className="cda-com-opcao__leitura">{opcao.priceCents === 0 ? incluso : moneyParts(opcao.priceCents).amount}</span>
          )}
        </span>
        {tamanho ? (
          <span className="cda-com-opcao__vezes" data-inv="H7.multiplicador T8">
            <span className="cda-com-opcao__sinal" aria-hidden="true">
              {t("cardapio.casa.sabores.multiplicador.vezes")}
            </span>
            {editar ? (
              <CasaPasso
                rotulo={t("cardapio.casa.complementos.opcoes.multiplicador", { nome: opcao.name })}
                valor={(opcao.priceMultiplierBps ?? BPS_NEUTRO) / BPS_NEUTRO}
                min={0.25}
                max={10}
                passo={0.05}
                casas={4}
                digitavel
                compacto
                chave={`complementos.multiplicador:${opcao.id}`}
                mostrar={(valor) => new Intl.NumberFormat(i18n.language, { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(valor)}
                menos={t("cardapio.casa.comum.passo.diminuir")}
                mais={t("cardapio.casa.comum.passo.aumentar")}
                onMudar={(valor) => {
                  const bps = Math.round(valor * BPS_NEUTRO);
                  void multiplicador.gravar(
                    () => acoes.mudarOpcao(grupo, opcao, { priceMultiplierBps: bps }, "multiplier", { key: "cardapio.casa.complementos.historico.opcaoMultiplicador", params: { name: opcao.name } }),
                    () => !acoes.isPending(opcao.id),
                  );
                }}
              />
            ) : (
              <span className="cda-com-opcao__leitura">
                {new Intl.NumberFormat(i18n.language, { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format((opcao.priceMultiplierBps ?? BPS_NEUTRO) / BPS_NEUTRO)}
              </span>
            )}
          </span>
        ) : null}
        <span className="cda-com-opcao__venda" data-inv="H9 H10 T9 4.esgotar">
          {editar ? (
            <ChaveDeVenda
              nome={opcao.name}
              ligado={opcao.isActive}
              modo="lista"
              gravacao={venda.gravacao}
              rotulos={textosDaChave}
              aoTrocar={(ativo) => {
                if (iguais.length > 1) setPergunta({ ativo });
                else trocarVenda(ativo, false);
              }}
            />
          ) : (
            <span className="cda-com-opcao__leitura">{opcao.isActive ? textosDaChave.vendendo : textosDaChave.pausado}</span>
          )}
        </span>
      </div>
      {pergunta ? (
        <div className="cda-com-opcao__pergunta" data-inv="H10.so-com-2-grupos">
          <PerguntaNoLugar
            pergunta={
              pergunta.ativo
                ? t("cardapio.casa.complementos.opcoes.voltarEmOutros", { nome: opcao.name, count: iguais.length })
                : t("cardapio.casa.complementos.opcoes.emOutros", { nome: opcao.name, count: iguais.length })
            }
            manter={t("cardapio.casa.complementos.opcoes.soAqui")}
            confirmar={t("cardapio.casa.complementos.opcoes.nosN", { count: iguais.length })}
            aoManter={() => trocarVenda(pergunta.ativo, false)}
            aoConfirmar={() => trocarVenda(pergunta.ativo, true)}
            aoDesistir={() => setPergunta(null)}
          />
        </div>
      ) : null}
      {entradaDosGrupos ? (
        <p className="cda-com-opcao__resultado" data-inv="H10.resultado">
          <DesfazerNoLugar
            entrada={entradaDosGrupos}
            hora={formatTime(new Date(entradaDosGrupos.at))}
            textos={{
              ...textosDoDesfazer,
              salvoAs: () =>
                entradaDosGrupos.catalog?.label.key === "cardapio.casa.complementos.historico.voltouEmGrupos"
                  ? t("cardapio.casa.complementos.opcoes.voltou", { nome: opcao.name, count: entradaDosGrupos.catalog?.items.length ?? 0 })
                  : t("cardapio.casa.complementos.opcoes.pausou", { nome: opcao.name, count: entradaDosGrupos.catalog?.items.length ?? 0 }),
            }}
          />
        </p>
      ) : null}
      {erroDaLinha ? (
        <p className="cda-com-opcao__erro" role="alert">
          <span>{erroDaLinha.texto}</span>
          {erroDaLinha.tentar ? (
            <button type="button" className="cdf-field__retry cda-com-tentar" onClick={erroDaLinha.tentar}>
              <RefreshCw size={16} aria-hidden="true" />
              {textos.tentar}
            </button>
          ) : null}
        </p>
      ) : null}
      {aberta && editar ? (
        <div className="cda-com-opcao__aberta" data-inv="H7 H7.nome.obrigatorio">
          <CasaCampoTexto
            rotulo={t("cardapio.casa.complementos.opcoes.nome")}
            valor={opcao.name}
            max={120}
            chave={`complementos.nome:${opcao.id}`}
            gravacao={nome.gravacao}
            textos={textos}
            onGravar={(texto) => {
              if (!texto.trim()) return;
              void nome.gravar(
                () => acoes.mudarOpcao(grupo, opcao, { name: texto }, "name", { key: "cardapio.casa.complementos.historico.opcaoNome", params: { name: texto } }),
                () => !acoes.isPending(opcao.id),
              );
            }}
          />
          <CasaCampoTexto
            rotulo={t("cardapio.casa.complementos.opcoes.descricao")}
            valor={opcao.description ?? ""}
            max={300}
            linhas={2}
            ajuda={t("cardapio.casa.complementos.opcoes.descricaoAjuda")}
            chave={`complementos.descricao:${opcao.id}`}
            gravacao={descricao.gravacao}
            textos={textos}
            onGravar={(texto) => {
              void descricao.gravar(
                () =>
                  acoes.mudarOpcao(grupo, opcao, { description: texto.trim() ? texto : null }, "description", {
                    key: "cardapio.casa.complementos.historico.opcaoDescricao",
                    params: { name: opcao.name },
                  }),
                () => !acoes.isPending(opcao.id),
              );
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
