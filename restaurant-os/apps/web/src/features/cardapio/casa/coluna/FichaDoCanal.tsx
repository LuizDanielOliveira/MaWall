import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ModifierGroup, Product } from "../../../../lib/api";
import { precoNaLoja } from "../../model/a-partir-de";
import { formatMoney } from "../../model/dinheiro";
import { useCasa } from "../casa-contexto";
import { usePrecosDoCanal } from "../casa-dados";
import { blocosDaFicha, precoNoCanal, regrasDaFicha, type BlocoDaFicha } from "./ficha";
import type { ProvedorDoCanal } from "./objeto-da-coluna";

/*
 * "COMO CHEGA NO IFOOD" (conceito 3.4 e 4.9): a ficha do canal mostra o
 * efeito, nao a regra. No topo, "Regras de cada canal. Nao e a tela do
 * iFood."; depois um bloco por conexao que vende o produto, com o ponto de
 * origem e o nome da conexao (o canal e a loja): o nome do produto como chega (na
 * 99Food, o que ela perde vem riscado depois de uma barra na letra 50), a
 * foto em 104 quadrado (ou a casa tracejada com "nao leva", na 99Food) e o
 * preco com a origem ("igual a loja" ou "preco proprio", pela consulta de
 * Canais). No pe, uma linha por regra sem desenho. Com mais blocos do que
 * cabem, a coluna rola por dentro.
 * Pedaco sob demanda (a coluna importa so o tipo das props): a ficha, as
 * regras dela e a consulta de preco do canal baixam quando a coluna mostra
 * um canal.
 * Comentario sem acento (catraca de i18n).
 */

export type PropsDaFichaDoCanal = {
  produto: Pick<Product, "id" | "name" | "imageUrl" | "category" | "priceCents" | "modifierGroups" | "builderKind">;
  gruposPorId: ReadonlyMap<string, ModifierGroup>;
  provedor: ProvedorDoCanal;
};

const TEXTO = {
  precoIgual: "cardapio.casa.coluna.ficha.precoIgual",
  precoProprio: "cardapio.casa.coluna.ficha.precoProprio",
  naoLeva: "cardapio.casa.coluna.ficha.naoLeva",
  corte: "cardapio.casa.coluna.ficha.corte",
  semCanal: "cardapio.casa.coluna.ficha.semCanal",
  semAcesso: "cardapio.casa.estado.semConfigCanais",
} as const;

function FotoDoCanal({ bloco, nome }: { bloco: BlocoDaFicha; nome: string }) {
  const { t } = useTranslation();
  const [falhou, setFalhou] = useState(false);
  if (bloco.foto.tipo === "naoLeva") {
    return <span className="cdm-ficha__foto cdm-ficha__foto--vazia">{t(TEXTO.naoLeva)}</span>;
  }
  if (bloco.foto.tipo === "semFoto" || falhou) {
    return (
      <span className="cdm-ficha__foto cdm-ficha__foto--vazia" aria-hidden="true">
        {(Array.from(nome.trim())[0] ?? "").toLocaleUpperCase()}
      </span>
    );
  }
  return <img className="cdm-ficha__foto" src={bloco.foto.url} alt="" loading="lazy" decoding="async" onError={() => setFalhou(true)} />;
}

function BlocoDoCanal({ bloco, produto, daLoja }: { bloco: BlocoDaFicha; produto: Pick<Product, "id" | "name">; daLoja: number }) {
  const { t } = useTranslation();
  const precos = usePrecosDoCanal(bloco.conexao.publicId);
  const preco = precoNoCanal(precos.porProduto.get(produto.id), daLoja);
  const valor = formatMoney(preco.centavos);
  return (
    <section className="cdm-ficha__bloco" data-provedor={bloco.provedor}>
      <p className="cdm-ficha__canal">
        <span className="cdm-ponto" data-marca={bloco.provedor} data-forma="cheio" aria-hidden="true" />
        {bloco.conexao.nome}
      </p>
      <div className="cdm-ficha__corpo">
        <FotoDoCanal bloco={bloco} nome={produto.name} />
        <div className="cdm-ficha__texto">
          <p className="cdm-ficha__nome">
            {bloco.nome.fica}
            {bloco.nome.perde ? (
              <>
                <span className="cdm-ficha__corte" aria-hidden="true" />
                <span className="ros-sr-only">{t(TEXTO.corte)}</span>
                <s className="cdm-ficha__perde">{bloco.nome.perde}</s>
              </>
            ) : null}
          </p>
          <p className="cdm-ficha__preco">
            {preco.origem === "proprio"
              ? t(TEXTO.precoProprio, { preco: valor })
              : preco.origem === "loja"
                ? t(TEXTO.precoIgual, { preco: valor })
                : valor}
          </p>
        </div>
      </div>
    </section>
  );
}

export default function FichaDoCanal({ produto, gruposPorId, provedor }: PropsDaFichaDoCanal) {
  const { t } = useTranslation();
  const { conexoes, pode } = useCasa();
  const blocos = blocosDaFicha(produto, conexoes, provedor);
  const regras = regrasDaFicha(blocos);
  const daLoja = precoNaLoja(produto, gruposPorId).centavos;
  return (
    <div className="cdm-ficha">
      {blocos.length ? (
        <div className="cdm-ficha__blocos" data-espelho="canal">
          {blocos.map((bloco) => (
            <BlocoDoCanal key={bloco.conexao.publicId} bloco={bloco} produto={produto} daLoja={daLoja} />
          ))}
        </div>
      ) : (
        <p className="cdm-objeto__vazio">{t(pode.editarConfig ? TEXTO.semCanal : TEXTO.semAcesso)}</p>
      )}
      {regras.length ? (
        <ul className="cdm-ficha__regras">
          {regras.map((regra) => (
            <li key={regra.key}>{t(regra.key)}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
