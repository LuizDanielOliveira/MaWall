import { useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import type { Change } from "../../../model/historico";
import { CasaCampoFoto } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { nomeCurto } from "../../coluna/alcance";
import { PerguntaNoLugar } from "../../pecas/PerguntaNoLugar";
import { useFotoDoProduto, useTextosDaFoto, useTextosDoCampo } from "../../use-gravacao";
import { useFotoQueAssenta } from "./cena-da-foto";
import { DesfazerDaEntrada } from "./pecas-do-produto";
import { useTrocaComFoto } from "./troca-com-foto";
import { useEntradaDoCampo } from "./use-produto-aberto";

/*
 * A FOTO DO PRODUTO ABERTO (conceito 4.3 e 5.2, "A FOTO"): o campo da foto
 * da casa (`CasaCampoFoto`) na variante palco (360 x 270, a camera de 32
 * sempre a vista, os botoes embaixo) ou faixa (160 x 120, a 1366), com o
 * envio de sempre (`useFotoDoProduto`): o alvo fica preso no comeco do envio,
 * entao "Proximo" com a foto subindo grava no produto certo e a linha dele
 * mostra "Enviando a foto nova - 42%". As tres fases no proprio botao, o
 * "Cancelar envio" ao lado (armado 300 ms depois), os erros curtos, a pergunta
 * de "Remover" no lugar e o "Salvo as 19:41 - Desfazer" no selo. Quando o
 * envio termina, a foto assenta e voa ao celular (cena 3).
 * `lider`: "Trocar foto" e o unico fundo dourado da vista; quando uma tarefa
 * do produto abre (colar link, video, pedido ao fotografo, "Por de volta"), o
 * dourado passa a ela e a foto recua para o tonal.
 * A troca de marca com a foto subindo pergunta aqui, embaixo dos botoes da foto
 * (a 1366, na coluna deles na faixa): "A foto do Calzone ainda esta subindo."
 * com "Esperar" e "Cancelar o envio" (troca-com-foto.ts). Enquanto ela pergunta,
 * o "Cancelar envio" do campo sai: um cancelar so, o da pergunta. Quando ela
 * some, o foco volta a "Trocar foto".
 * Comentario sem acento (catraca de i18n).
 */

const CAMPOS_DA_FOTO: readonly (keyof Change)[] = ["imageUrl"];

export function FotoPrincipal({ produto, variante, lider }: { produto: Product; variante: "palco" | "faixa"; lider: boolean }) {
  const { t } = useTranslation();
  const { actions, pode } = useCasa();
  const caixa = useRef<HTMLDivElement | null>(null);
  const rotulo = useMemo(() => ({ key: "cardapio.history.image", params: { name: produto.name } }), [produto.name]);
  const foto = useFotoDoProduto(produto, actions, rotulo);
  const textos = useTextosDaFoto(produto.name, Boolean(produto.imageUrl));
  const textosCampo = useTextosDoCampo();
  const desfazer = useEntradaDoCampo(produto.id, CAMPOS_DA_FOTO);
  const troca = useTrocaComFoto(produto.id, pode.editar);
  useFotoQueAssenta(caixa, produto.id, foto.envio, foto.erroDoEnvio, foto.cancelado, produto.imageUrl);
  const devolverFoco = () => caixa.current?.querySelector<HTMLElement>(".cdf-photo__trocar") ?? null;
  return (
    <div
      ref={caixa}
      className={troca.aberta ? `cda-ed-foto cda-ed-foto--${variante} cda-ed-foto--troca` : `cda-ed-foto cda-ed-foto--${variante}`}
      data-inv="2.remover E2 E2.foto.formato E2.foto.tamanho E2.foto.megapixels E2.foto.ilegivel E2.envio.fases E2.envio.cancelar E2.envio.continua E2.erro.falha E2.erro.demora E2.erro.sem-armazenamento E2.erro.sem-permissao E2.erro.muitos-envios E2.remover.pergunta"
    >
      <CasaCampoFoto
        fotoUrl={produto.imageUrl}
        nome={produto.name}
        textos={textos}
        gravacao={foto.gravacao}
        textosCampo={textosCampo}
        envio={foto.envio}
        erroDoEnvio={foto.erroDoEnvio}
        cancelado={foto.cancelado}
        onEscolher={(arquivo) => void foto.enviar(arquivo)}
        onCancelar={foto.cancelar}
        onRemover={foto.remover}
        onTentar={foto.tentar}
        variante={variante}
        lider={lider}
        chave={`produto.foto:${produto.id}`}
        aposSalvo={desfazer ? <DesfazerDaEntrada nome={produto.name} entrada={desfazer.entrada} hora={desfazer.hora} /> : undefined}
      />
      {troca.aberta ? (
        <div className="cda-ed-troca" data-inv="D9">
          <PerguntaNoLugar
            pergunta={t("cardapio.casa.produto.estado.trocaComFoto", { nome: nomeCurto(produto.name) })}
            manter={t("cardapio.casa.produto.estado.esperar")}
            confirmar={t("cardapio.casa.produto.estado.cancelarEnvio")}
            perigo
            devolverA={devolverFoco}
            aoManter={troca.esperar}
            aoConfirmar={troca.cancelar}
          />
        </div>
      ) : null}
    </div>
  );
}
