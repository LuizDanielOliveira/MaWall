import { useId, useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Product, ProductType } from "../../../../../lib/api";
import type { Change } from "../../../model/historico";
import { CasaCampo, CasaPasso, CasaSegmentado } from "../../casa-campos";
import { useCasa, useSegundaOnda } from "../../casa-contexto";
import { ItemDoPainel, PainelPreso } from "../../pecas/PainelPreso";
import { SegundaOnda } from "../../pecas/SegundaOnda";
import { useGravacaoDoCampo, useTextosDoCampo } from "../../use-gravacao";
import { CampoLido, DesfazerDaEntrada } from "./pecas-do-produto";
import { ajudaDaPraca, pracaMostrada, pracasDoProduto, pracasNoSegmentado } from "./regras-do-produto";
import { useEntradaDoCampo, useErroDoCampo, useTraduzir } from "./use-produto-aberto";
import "./produto.css";

/*
 * O BLOCO PREPARO do produto aberto (conceito 5.2, "Quem prepara e em quanto
 * tempo?"; a coluna troca para a comanda). So o corpo (a cabeca e da pagina):
 *   - Tipo: Simples, Combo ou Servico ("Servico nao vai para a cozinha.");
 *   - Quem prepara: o segmentado ate 4 pracas (com mais, o painel preso ao
 *     botao); a desligada com "(desligada)"; sem praca propria a ajuda diz
 *     "Vai para a Cozinha, a padrao." e a padrao aparece marcada (tocar nela
 *     nao grava nada); sem nenhuma ligada, "o produto nao vende ate ligar uma";
 *   - Tempo de preparo: o passo compacto de 132 (o mesmo de Producao), de 5
 *     em 5, aceita digitar, de 1 a 240 ("No Bar, vira o prazo do item.");
 *   - a 2a onda do nome na comanda.
 * Cada escolha grava no toque, pela acao de sempre, com o selo e o Desfazer.
 * Comentario sem acento (catraca de i18n).
 */

const CAMPOS_DO_TIPO: readonly (keyof Change)[] = ["type"];
const CAMPOS_DA_PRACA: readonly (keyof Change)[] = ["kitchenStationId"];
const CAMPOS_DO_TEMPO: readonly (keyof Change)[] = ["preparationTimeMinutes"];

const TIPOS: readonly { valor: ProductType; chave: string }[] = [
  { valor: "SIMPLE", chave: "cardapio.casa.produto.campo.tipoSimples" },
  { valor: "COMBO", chave: "cardapio.casa.produto.campo.tipoCombo" },
  { valor: "SERVICE", chave: "cardapio.casa.produto.campo.tipoServico" },
];

/* O tempo de preparo: de 1 a 240 minutos, de 5 em 5 (o mesmo passo do lote de Producao). */
const TEMPO_MIN = 1;
const TEMPO_MAX = 240;
const TEMPO_PASSO = 5;

export default function BlocoPreparo({ produto }: { produto: Product }) {
  const { pode } = useCasa();
  const segundaOnda = useSegundaOnda();
  const { t } = useTranslation();
  if (!pode.editar) return <PreparoLido produto={produto} />;
  return (
    <div className="cda-ed-campos" data-simetria="livre">
      <CampoTipo produto={produto} />
      <CampoTempo produto={produto} />
      <CampoPraca produto={produto} />
      {segundaOnda ? (
        <div className="cda-ed-campo cda-ed-campo--largo">
          <SegundaOnda
            rotulo={t("cardapio.casa.produto.campo.nomeComanda")}
            frase={t("cardapio.casa.produto.campo.nomeComandaFrase")}
            selo={t("cardapio.casa.comum.segundaOnda")}
          />
        </div>
      ) : null}
    </div>
  );
}

function CampoTipo({ produto }: { produto: Product }) {
  const { t } = useTranslation();
  const { actions } = useCasa();
  const id = useId();
  const textos = useTextosDoCampo();
  const { gravacao, gravar, tentar } = useGravacaoDoCampo(useErroDoCampo(produto.id, "type"), `produto:${produto.id}:type`);
  const desfazer = useEntradaDoCampo(produto.id, CAMPOS_DO_TIPO);
  const opcoes = useMemo(() => TIPOS.map((tipo) => ({ valor: tipo.valor, rotulo: t(tipo.chave) })), [t]);
  return (
    <div className="cda-ed-campo" data-inv="1.tipo E1.tipo.servico">
      <CasaCampo
        id={id}
        rotulo={t("cardapio.casa.produto.campo.tipo")}
        gravacao={gravacao}
        textos={textos}
        ajuda={t("cardapio.casa.produto.campo.tipoAjuda")}
        onTentar={tentar}
        aposSalvo={desfazer ? <DesfazerDaEntrada nome={produto.name} entrada={desfazer.entrada} hora={desfazer.hora} /> : undefined}
      >
        <CasaSegmentado
          rotulo={t("cardapio.casa.produto.campo.tipo")}
          opcoes={opcoes}
          valor={produto.type}
          chave={`produto.tipo:${produto.id}`}
          onEscolher={(tipo) => {
            if (tipo === produto.type) return;
            void gravar(
              () => actions.setField(produto, "type", { type: tipo }, { key: "cardapio.casa.produto.historico.tipo", params: { name: produto.name } }),
              () => !actions.isPending(produto.id),
            );
          }}
        />
      </CasaCampo>
    </div>
  );
}

function CampoTempo({ produto }: { produto: Product }) {
  const { t } = useTranslation();
  const { actions } = useCasa();
  const id = useId();
  const textos = useTextosDoCampo();
  const { gravacao, gravar, tentar } = useGravacaoDoCampo(useErroDoCampo(produto.id, "prep"), `produto:${produto.id}:prep`);
  const desfazer = useEntradaDoCampo(produto.id, CAMPOS_DO_TEMPO);
  const minutos = produto.preparationTimeMinutes ?? 0;
  return (
    <div className="cda-ed-campo" data-inv="1.tempo E1.tempo.faixa E1.tempo.prazo">
      <CasaCampo
        id={id}
        rotulo={t("cardapio.casa.produto.campo.tempo")}
        gravacao={gravacao}
        textos={textos}
        ajuda={t("cardapio.casa.produto.campo.tempoAjuda")}
        onTentar={tentar}
        aposSalvo={desfazer ? <DesfazerDaEntrada nome={produto.name} entrada={desfazer.entrada} hora={desfazer.hora} /> : undefined}
      >
        <CasaPasso
          rotulo={t("cardapio.casa.produto.campo.tempo")}
          valor={minutos}
          min={TEMPO_MIN}
          max={TEMPO_MAX}
          passo={TEMPO_PASSO}
          digitavel
          compacto
          sufixo={t("cardapio.casa.comum.passo.minutos")}
          menos={t("cardapio.casa.produto.campo.tempoMenos")}
          mais={t("cardapio.casa.produto.campo.tempoMais")}
          mostrar={(valor) => (valor > 0 ? String(valor) : t("cardapio.casa.produto.campo.tempoVazio"))}
          chave={`produto.tempo:${produto.id}`}
          onMudar={(valor) => {
            void gravar(
              () =>
                actions.setField(
                  produto,
                  "prep",
                  { preparationTimeMinutes: valor },
                  { key: "cardapio.casa.produto.historico.tempo", params: { name: produto.name } },
                ),
              () => !actions.isPending(produto.id),
            );
          }}
        />
      </CasaCampo>
    </div>
  );
}

function CampoPraca({ produto }: { produto: Product }) {
  const { t } = useTranslation();
  const { actions, data } = useCasa();
  const traduzir = useTraduzir();
  const id = useId();
  const [aberto, setAberto] = useState(false);
  const [ancora, setAncora] = useState<HTMLButtonElement | null>(null);
  const textos = useTextosDoCampo();
  const { gravacao, gravar, tentar } = useGravacaoDoCampo(useErroDoCampo(produto.id, "station"), `produto:${produto.id}:station`);
  const desfazer = useEntradaDoCampo(produto.id, CAMPOS_DA_PRACA);
  const pracas = useMemo(() => pracasDoProduto(produto, data.stations), [produto, data.stations]);
  const opcoes = useMemo(
    () =>
      pracas.map((praca) => ({
        valor: praca.id,
        rotulo: praca.desligada ? t("cardapio.casa.produto.campo.pracaDesligada", { nome: praca.nome }) : praca.nome,
      })),
    [pracas, t],
  );
  const mostrada = pracaMostrada(produto, pracas);
  const ajuda = traduzir(ajudaDaPraca(produto, data.stations));
  const escolher = (pracaId: string) => {
    setAberto(false);
    /* A mostrada sem praca propria e a padrao: escolher de novo nao muda nada. */
    if (pracaId === (produto.kitchenStationId ?? mostrada)) return;
    void gravar(
      () =>
        actions.setField(produto, "station", { kitchenStationId: pracaId }, { key: "cardapio.casa.produto.historico.praca", params: { name: produto.name } }),
      () => !actions.isPending(produto.id),
    );
  };
  const segmentado = pracasNoSegmentado(opcoes.map((opcao) => opcao.rotulo));
  return (
    <div
      className="cda-ed-campo cda-ed-campo--largo"
      data-inv="1.praca E1.praca.desligada E1.aviso-praca.padrao E1.aviso-praca.nenhuma"
    >
      <CasaCampo
        id={id}
        rotulo={t("cardapio.casa.produto.campo.praca")}
        gravacao={gravacao}
        textos={textos}
        ajuda={ajuda}
        onTentar={tentar}
        aposSalvo={desfazer ? <DesfazerDaEntrada nome={produto.name} entrada={desfazer.entrada} hora={desfazer.hora} /> : undefined}
      >
        {!opcoes.length ? null : segmentado && mostrada ? (
          <CasaSegmentado rotulo={t("cardapio.casa.produto.campo.praca")} opcoes={opcoes} valor={mostrada} chave={`produto.praca:${produto.id}`} onEscolher={escolher} />
        ) : (
          <span className="cdf-ctl cda-ed-escolha">
            <button
              ref={setAncora}
              id={id}
              type="button"
              className="cda-ed-escolha__botao"
              data-campo={`produto.praca:${produto.id}`}
              aria-labelledby={`${id}-rotulo ${id}`}
              aria-haspopup="menu"
              aria-expanded={aberto}
              aria-busy={gravacao?.estado === "gravando" || undefined}
              onClick={() => setAberto((antes) => !antes)}
            >
              <span className="cda-ed-escolha__texto">{opcoes.find((opcao) => opcao.valor === mostrada)?.rotulo ?? ""}</span>
              <ChevronDown className="cda-ed-escolha__seta" size={16} aria-hidden="true" />
            </button>
          </span>
        )}
      </CasaCampo>
      <PainelPreso ancora={ancora} aberto={aberto} aoFechar={() => setAberto(false)} rotulo={t("cardapio.casa.produto.campo.escolherPraca", { nome: produto.name })}>
        {opcoes.map((opcao) => (
          <ItemDoPainel key={opcao.valor} escolhido={opcao.valor === mostrada} aoEscolher={() => escolher(opcao.valor)}>
            {opcao.rotulo}
          </ItemDoPainel>
        ))}
      </PainelPreso>
    </div>
  );
}

function PreparoLido({ produto }: { produto: Product }) {
  const { t } = useTranslation();
  const { data } = useCasa();
  const tipo = TIPOS.find((item) => item.valor === produto.type);
  const praca = data.stations.find((item) => item.id === produto.kitchenStationId)?.name ?? produto.fallbackStation?.name ?? null;
  const minutos = produto.preparationTimeMinutes;
  return (
    <div className="cda-ed-campos" data-simetria="livre">
      <div className="cda-ed-campo" data-inv="1.tipo">
        <CampoLido rotulo={t("cardapio.casa.produto.campo.tipo")}>{tipo ? t(tipo.chave) : produto.type}</CampoLido>
      </div>
      <div className="cda-ed-campo" data-inv="1.tempo">
        <CampoLido rotulo={t("cardapio.casa.produto.campo.tempo")}>
          {typeof minutos === "number" && minutos > 0 ? `${minutos} ${t("cardapio.casa.comum.passo.minutos")}` : t("cardapio.casa.produto.campo.tempoVazio")}
        </CampoLido>
      </div>
      <div className="cda-ed-campo cda-ed-campo--largo" data-inv="1.praca">
        <CampoLido rotulo={t("cardapio.casa.produto.campo.praca")}>{praca ?? t("cardapio.casa.produto.campo.pracaNenhuma")}</CampoLido>
      </div>
    </div>
  );
}
