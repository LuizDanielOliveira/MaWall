import { useCallback, useState, type ReactNode } from "react";
import { ChevronDown, ClipboardList, Plug } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../../ui/components/Button";
import { EmptyState } from "../../../../../ui/components/EmptyState";
import { useCasa } from "../../casa-contexto";
import type { ConexaoDaCasa } from "../../casa-dados";
import { CasaPalco } from "../../casa-pecas";
import { areaDe } from "../../casa-registro";
import { LinkParaFora } from "../../pecas/LinkParaFora";
import { LugarGuardado } from "../../pecas/LugarGuardado";
import { focoDaConexao, liderDosCanais } from "./conexoes";
import { PainelQualIfood, QuadroDosCanais, type PedidoDeEscolha } from "./CartoesDosCanais";
import { LinhaDaRecusa } from "./pecas-dos-canais";
import { useConexoesDaLente, useLeituraDasConexoes, useNomeDaPagina } from "./use-canais";
import "./canais.css";

/*
 * CANAIS (conceito 4.8): "Como o cardapio chega no iFood e na 99Food?".
 *   - O lider segue a lente: numa loja com o iFood que publica, "Ver o que
 *     muda no iFood da Caserita" (dourado; abre a pagina da conexao e ja le o
 *     plano, porque o gesto e explicito); em "Todas as marcas", "Ver o que muda
 *     no iFood" com "Qual iFood?"; sem conexao, a cabeca fica so com o titulo
 *     e a pergunta, e o vazio tem "Conectar em Integracoes" (sem dourado).
 *   - O quadro: as conexoes e as regras de todos os canais (`QuadroDosCanais`),
 *     os cartoes da altura do conteudo; so a lista do quadro rola.
 *   - Sem a permissao das configuracoes (a lista de conexoes pede
 *     settings.manage), so a frase e o atalho; sem a do cardapio dos canais, a
 *     nota de so leitura no topo.
 * Nada le o iFood ao abrir: o plano so sai do "Ver o que muda".
 * Comentario sem acento (catraca de i18n).
 */

export default function PalcoCanais() {
  const { t } = useTranslation();
  const { pode, coluna, ir } = useCasa();
  const area = areaDe("canais");
  const leitura = useLeituraDasConexoes();
  const visiveis = useConexoesDaLente();
  const nomeDaPagina = useNomeDaPagina();
  const [escolha, setEscolha] = useState<PedidoDeEscolha | null>(null);
  const fecharEscolha = useCallback(() => setEscolha(null), []);

  const abrirLendo = useCallback(
    (conexao: ConexaoDaCasa) =>
      ir({ area: "canais", pagina: "conexao", conexao: conexao.publicId }, { modo: "push", chegada: { foco: focoDaConexao("ler", conexao.publicId) } }),
    [ir],
  );

  const comConexoes = pode.editarConfig && !leitura.lendo && !leitura.falhou && visiveis.length > 0;
  const lider = comConexoes ? liderDosCanais(visiveis) : null;
  let direita: ReactNode = null;
  if (lider?.tipo === "publicar") {
    const conexao = lider.conexao;
    direita = (
      <Button variant="primary" iconLeft={<ClipboardList size={16} aria-hidden="true" />} data-inv="11.publicar V7.publicar P2" onClick={() => abrirLendo(conexao)}>
        {t("cardapio.casa.canais.lider.verOQueMuda", { conexao: nomeDaPagina(conexao) })}
      </Button>
    );
  } else if (lider?.tipo === "qual") {
    const conexoes = lider.conexoes;
    direita = (
      <Button
        variant="primary"
        iconLeft={<ClipboardList size={16} aria-hidden="true" />}
        iconRight={<ChevronDown size={16} aria-hidden="true" />}
        aria-haspopup="menu"
        aria-expanded={escolha !== null}
        data-inv="11.publicar V7.publicar P2"
        onClick={(evento) => {
          const ancora = evento.currentTarget;
          setEscolha((antes) => (antes ? null : { ancora, conexoes, aoEscolher: abrirLendo }));
        }}
      >
        {t("cardapio.casa.canais.lider.verOQueMudaQual")}
      </Button>
    );
  }

  let conteudo: ReactNode;
  if (!pode.editarConfig) {
    conteudo = (
      <div className="cda-can-estado">
        <EmptyState
          icon={<Plug size={24} aria-hidden="true" />}
          title={t("cardapio.casa.estado.semConfigCanais")}
          actions={<LinkParaFora id="conectarCanal" rotulo={t("cardapio.casa.fora.conectarCanal.rotulo")} />}
        />
      </div>
    );
  } else if (leitura.lendo) {
    conteudo = <LugarGuardado forma="cartoes" />;
  } else if (leitura.falhou) {
    conteudo = (
      <div className="cda-can-estado">
        <LinhaDaRecusa texto={t("cardapio.casa.canais.quadro.falhou")} tentar={{ rotulo: t("cardapio.casa.comum.tentarDeNovo"), aoTentar: leitura.reler }} />
      </div>
    );
  } else if (!visiveis.length) {
    conteudo = (
      <div className="cda-can-estado">
        <EmptyState
          icon={<Plug size={24} aria-hidden="true" />}
          title={t("cardapio.casa.canais.quadro.vazioTitulo")}
          description={t("cardapio.casa.canais.quadro.vazioTexto")}
          actions={<LinkParaFora id="conectarCanal" rotulo={t("cardapio.casa.fora.conectarCanal.rotulo")} />}
        />
      </div>
    );
  } else {
    conteudo = <QuadroDosCanais visiveis={visiveis} aoEscolher={setEscolha} />;
  }

  return (
    <CasaPalco
      id="cda-can-titulo"
      area={area.id}
      tom={area.tom}
      titulo={t(area.rotulo)}
      pergunta={t(area.pergunta)}
      direita={direita}
      notas={
        comConexoes && !pode.canais ? (
          <p className="cdk-note">
            <span className="cdk-note__text">
              <span>{t("cardapio.casa.estado.canaisSoLeitura")}</span>
            </span>
          </p>
        ) : null
      }
      verComoOClienteVe={{ rotulo: t("cardapio.casa.verComoOClienteVe"), aoAbrir: () => coluna.setRecolhida(false) }}
    >
      {conteudo}
      <PainelQualIfood pedido={escolha} aoFechar={fecharEscolha} />
    </CasaPalco>
  );
}
