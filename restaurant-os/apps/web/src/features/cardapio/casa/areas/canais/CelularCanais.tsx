import { useCallback, useState } from "react";
import { ChevronDown, ClipboardList, Plug } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../../ui/components/Button";
import { EmptyState } from "../../../../../ui/components/EmptyState";
import { useCasa } from "../../casa-contexto";
import type { ConexaoDaCasa } from "../../casa-dados";
import { LinkParaFora } from "../../pecas/LinkParaFora";
import { LugarGuardado } from "../../pecas/LugarGuardado";
import { focoDaConexao, liderDosCanais } from "./conexoes";
import { PainelQualIfood, QuadroDosCanais, type PedidoDeEscolha } from "./CartoesDosCanais";
import { LinhaDaRecusa } from "./pecas-dos-canais";
import { useConexoesDaLente, useLeituraDasConexoes, useNomeDaPagina } from "./use-canais";
import "./canais.css";

/*
 * Canais na camada 2 do celular (janela ate 767; conceito 9: "um cartao por
 * linha; a pagina da conexao na camada 3"). A casca desenha a cabeca da
 * camada (voltar ao Cardapio, o nome, a pergunta e "Ver como o cliente ve");
 * aqui mora o conteudo: o lider na largura cheia (o mesmo do palco, que segue
 * a lente), a nota de so leitura e o quadro de cartoes, um por linha. Os
 * estados sao os do palco.
 * Comentario sem acento (catraca de i18n).
 */

export default function CelularCanais() {
  const { t } = useTranslation();
  const { pode, ir } = useCasa();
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

  if (!pode.editarConfig) {
    return (
      <div className="cda-can-celular" data-casa-area="canais" data-simetria="livre">
        <EmptyState
          icon={<Plug size={24} aria-hidden="true" />}
          title={t("cardapio.casa.estado.semConfigCanais")}
          actions={<LinkParaFora id="conectarCanal" rotulo={t("cardapio.casa.fora.conectarCanal.rotulo")} />}
        />
      </div>
    );
  }
  if (leitura.lendo) {
    return (
      <div className="cda-can-celular" data-casa-area="canais" data-simetria="livre">
        <LugarGuardado forma="cartoes" quantos={2} />
      </div>
    );
  }
  if (leitura.falhou) {
    return (
      <div className="cda-can-celular" data-casa-area="canais" data-simetria="livre">
        <LinhaDaRecusa texto={t("cardapio.casa.canais.quadro.falhou")} tentar={{ rotulo: t("cardapio.casa.comum.tentarDeNovo"), aoTentar: leitura.reler }} />
      </div>
    );
  }
  if (!visiveis.length) {
    return (
      <div className="cda-can-celular" data-casa-area="canais" data-simetria="livre">
        <EmptyState
          icon={<Plug size={24} aria-hidden="true" />}
          title={t("cardapio.casa.canais.quadro.vazioTitulo")}
          description={t("cardapio.casa.canais.quadro.vazioTexto")}
          actions={<LinkParaFora id="conectarCanal" rotulo={t("cardapio.casa.fora.conectarCanal.rotulo")} />}
        />
      </div>
    );
  }

  const lider = liderDosCanais(visiveis);
  return (
    <div className="cda-can-celular" data-casa-area="canais" data-simetria="livre">
      {lider?.tipo === "publicar" ? (
        <Button variant="primary" block iconLeft={<ClipboardList size={16} aria-hidden="true" />} data-inv="11.publicar V7.publicar P2" onClick={() => abrirLendo(lider.conexao)}>
          {t("cardapio.casa.canais.lider.verOQueMuda", { conexao: nomeDaPagina(lider.conexao) })}
        </Button>
      ) : lider?.tipo === "qual" ? (
        <Button
          variant="primary"
          block
          iconLeft={<ClipboardList size={16} aria-hidden="true" />}
          iconRight={<ChevronDown size={16} aria-hidden="true" />}
          aria-haspopup="menu"
          aria-expanded={escolha !== null}
          data-inv="11.publicar V7.publicar P2"
          onClick={(evento) => {
            const ancora = evento.currentTarget;
            const conexoes = lider.conexoes;
            setEscolha((antes) => (antes ? null : { ancora, conexoes, aoEscolher: abrirLendo }));
          }}
        >
          {t("cardapio.casa.canais.lider.verOQueMudaQual")}
        </Button>
      ) : null}
      {!pode.canais ? (
        <p className="cdk-note">
          <span className="cdk-note__text">
            <span>{t("cardapio.casa.estado.canaisSoLeitura")}</span>
          </span>
        </p>
      ) : null}
      <QuadroDosCanais visiveis={visiveis} aoEscolher={setEscolha} />
      <PainelQualIfood pedido={escolha} aoFechar={fecharEscolha} />
    </div>
  );
}
