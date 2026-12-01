import { Skeleton } from "../../../../../ui/components/Skeleton";
import { useCasa } from "../../casa-contexto";
import { LugarGuardado } from "../../pecas/LugarGuardado";
import { BandejaAcabou } from "./BandejaAcabou";
import { BandejaFalta } from "./BandejaFalta";
import { HeroiDoInicio } from "./HeroiDoInicio";
import { useAcabou } from "./use-acabou";
import { useConsertos } from "./use-falta";
import "./inicio.css";

/*
 * O CORPO DO INICIO (conceito 4.1 e 9), o mesmo nas tres arvores:
 *   - "palco": o heroi (200, com miniaturas e o anel de 104) ocupando as duas
 *     colunas do quadro, e as duas bandejas iguais, cada uma rolando por
 *     dentro. Com o conteiner abaixo de 960 (a 1366 com a coluna a vista, palco
 *     de 658) o Inicio vira pagina: o corpo rola por dentro e a moldura fica, o
 *     heroi fica com 150 (anel de 72, sem miniaturas) e as bandejas uma
 *     embaixo da outra ("O que acabou?" com 453).
 *   - "celular" (a camada 2, janela ate 767): a pagina rola; o heroi compacto
 *     e as duas bandejas inteiras, uma embaixo da outra.
 *   - "camada" (a camada 1 do celular, antes dos 7 destinos): o heroi compacto
 *     e "O que acabou?" inteiro.
 * O estado do "O que acabou?" mora na casa (troca de arvore nao perde a busca)
 * e o heroi le a busca: com texto, o "Pausar os 5" e o dourado e o lider recua.
 * UMA CONTA SO DOS PAUSADOS: o heroi completo diz o "PAUSADOS AGORA" da
 * bandeja (as linhas: produto, sabor e opcao), nunca uma conta propria.
 * Sem cardapio (vazio, ou tudo fora), so o heroi: nao ha o que pausar nem o
 * que consertar. Carregando: o lugar guardado na moldura do Inicio (o heroi
 * do tamanho dele, na largura cheia, e as linhas de 72 nas bandejas, lado a
 * lado no palco largo), sem giro: nada pula quando o dado chega.
 * Comentario sem acento (catraca de i18n).
 */

export type VarianteDoInicio = "palco" | "celular" | "camada";

/** Quantas linhas de 72 o lugar guardado de cada bandeja tem: cinco no palco; tres no celular. */
const LINHAS_GUARDADAS = { palco: 5, celular: 3, camada: 3 } as const;

export function InicioDaCasa({ variante }: { variante: VarianteDoInicio }) {
  const { data, prontidao } = useCasa();
  const consertos = useConsertos();
  const acabou = useAcabou();
  const comFaltaNaVariante = variante !== "camada";
  if (!data.hasData) {
    const quantas = LINHAS_GUARDADAS[variante];
    return (
      <div className={`cda-ini-casa cda-ini-casa--${variante}`}>
        <div className="cda-ini-corpo" aria-hidden="true">
          <div className="cda-ini-guardado__heroi">
            <Skeleton height="100%" radius="var(--ros-radius-md)" />
          </div>
          <div className="cda-ini-quadro">
            <LugarGuardado forma="linhas" quantos={quantas} />
            {comFaltaNaVariante ? <LugarGuardado forma="linhas" quantos={quantas} /> : null}
          </div>
        </div>
      </div>
    );
  }
  const temCardapio = prontidao.total > 0;
  const comFalta = temCardapio && comFaltaNaVariante;
  const inteira = variante !== "palco";
  return (
    <div className={`cda-ini-casa cda-ini-casa--${variante}`}>
      <div className="cda-ini-corpo">
        <HeroiDoInicio
          variante={variante === "palco" ? "palco" : "compacto"}
          tarefaLocal={acabou.temTexto}
          comFalta={comFalta}
          pausados={acabou.pausadosAgora}
          consertos={consertos}
        />
        {temCardapio ? (
          <div className="cda-ini-quadro">
            <BandejaAcabou estado={acabou} inteira={inteira} />
            {comFalta ? <BandejaFalta consertos={consertos} inteira={inteira} /> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
