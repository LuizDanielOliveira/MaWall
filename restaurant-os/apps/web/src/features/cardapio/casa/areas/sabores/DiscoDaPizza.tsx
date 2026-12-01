import { forwardRef } from "react";
import "./sabores.css";

/*
 * O DISCO DA PIZZA DO CLIENTE (conceito 4.4 e 10: "o disco da pizza com a
 * conta"). A pizza vista de cima: com 2 sabores, cada metade mostra a foto do
 * sabor dela recortada no meio; com 1, o disco inteiro e a foto do sabor. A
 * metade sem sabor e tracejada (falta, e voce pode por aqui) e diz o que
 * fazer ("Escolha um sabor"). Sem foto, a inicial do nome no meio da metade,
 * no desenho do "sem foto" da casa.
 * CENA 6 (a pizza se monta): a metade que ganha sabor entra de .92 a 1 na
 * mola (a chave da metade e o sabor: trocar o sabor remonta a metade); com
 * movimento reduzido ou no modo leve, troca seca. A metade nova e dita pelo
 * LADO e pelo sabor: com o mesmo sabor nas duas metades (meio Alho + meio
 * Alho), so a que acabou de ganhar o sabor entra na mola; a outra fica
 * parada (pelo sabor so, as duas entravam e a cena passava do teto de 3).
 * Tamanhos (regua unica 4.5): 112 na faixa a 1366 e 160 no cartao e no
 * celular. A inicial e desenho, nao papel: o tamanho dela vem da tabela
 * LETRA_DO_DISCO, por numero. E desenho: o nome acessivel vem de quem usa
 * (`rotulo`).
 * Comentario sem acento (catraca de i18n).
 */

/** A inicial (px de desenho) de cada disco da regua: 112 na faixa, 160 no cartao e no celular. */
const LETRA_DO_DISCO: Readonly<Record<112 | 160, number>> = { 112: 18, 160: 26 };

export type MetadeDaPizza = { id?: string; nome: string; fotoUrl: string | null };

/** A metade que acabou de ganhar sabor: o lado (no disco inteiro, "esq") e o sabor dela. */
export type MetadeNova = { lado: "esq" | "dir"; id: string };

export type DiscoDaPizzaProps = {
  /** Uma ou duas metades, na ordem da escolha (null = metade sem sabor). */
  metades: readonly (MetadeDaPizza | null)[];
  /** Diametro em pixels de desenho: 112 na faixa, 160 no cartao e no celular. */
  tamanho: 112 | 160;
  /** O nome acessivel do disco ("Pizza com Abobrinha e Atum II"); sem ele, o disco e so desenho (escondido do leitor). */
  rotulo?: string;
  /** O texto da metade vazia ("Escolha um sabor"); sem ele, a metade vazia fica muda. */
  vazia?: string;
  /** A metade que acabou de ganhar sabor: so ela entra na mola (cena 6). */
  nova?: MetadeNova | null;
};

function inicialDe(nome: string): string {
  return (Array.from(nome.trim())[0] ?? "").toLocaleUpperCase();
}

function Metade({ metade, lado, vazia, inteira, nova }: { metade: MetadeDaPizza | null; lado: "esq" | "dir"; vazia?: string; inteira: boolean; nova: boolean }) {
  const classe = [
    "cda-sab-disco__metade",
    `cda-sab-disco__metade--${inteira ? "inteira" : lado}`,
    metade ? "" : "cda-sab-disco__metade--vazia",
    metade && nova ? "cda-sab-disco__metade--nova" : "",
  ]
    .filter(Boolean)
    .join(" ");
  if (!metade) {
    return (
      <span className={classe} data-lado={lado}>
        {vazia ? <span className="cda-sab-disco__vazia">{vazia}</span> : null}
      </span>
    );
  }
  return (
    <span className={classe} data-lado={lado} data-sabor={metade.id}>
      {metade.fotoUrl ? (
        <img className="cda-sab-disco__foto" src={metade.fotoUrl} alt="" decoding="async" />
      ) : (
        <span className="cda-sab-disco__inicial" data-inicial={inicialDe(metade.nome)} />
      )}
    </span>
  );
}

export const DiscoDaPizza = forwardRef<HTMLSpanElement, DiscoDaPizzaProps>(function DiscoDaPizza({ metades, tamanho, rotulo, vazia, nova = null }, ref) {
  const inteira = metades.length < 2;
  const [primeira = null, segunda = null] = metades;
  const lado = `${tamanho / 16}rem`;
  const letra = `${LETRA_DO_DISCO[tamanho] / 16}rem`;
  return (
    <span
      ref={ref}
      className={inteira ? "cda-sab-disco cda-sab-disco--inteira" : "cda-sab-disco"}
      role={rotulo ? "img" : undefined}
      aria-label={rotulo}
      aria-hidden={rotulo ? undefined : true}
      style={{ inlineSize: lado, blockSize: lado, fontSize: letra }}
      data-metades={metades.length}
    >
      <Metade
        key={`a:${primeira?.id ?? primeira?.nome ?? "vazia"}`}
        metade={primeira}
        lado="esq"
        vazia={vazia}
        inteira={inteira}
        nova={Boolean(nova && nova.lado === "esq" && primeira?.id === nova.id)}
      />
      {inteira ? null : (
        <Metade
          key={`b:${segunda?.id ?? segunda?.nome ?? "vazia"}`}
          metade={segunda}
          lado="dir"
          vazia={vazia}
          inteira={false}
          nova={Boolean(nova && nova.lado === "dir" && segunda?.id === nova.id)}
        />
      )}
    </span>
  );
});
