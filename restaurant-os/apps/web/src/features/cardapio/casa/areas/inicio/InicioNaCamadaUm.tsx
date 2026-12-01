import { InicioDaCasa } from "./InicioDaCasa";
import "./inicio.css";

/*
 * O INICIO NA CAMADA 1 DO CELULAR (conceito 9): o que vem antes dos 7
 * destinos, depois de "Buscar no cardapio": o heroi compacto (a manchete, o
 * anel de 72 e o lider) e "O que acabou?" inteiro. A casca (CamadaDaCasa, em
 * CardapioCasa.tsx) o carrega sob demanda e o poe como filho da
 * `CascaDoCelular` de camada 1. Sem "O que falta" na tela, o lider de preco e
 * de categoria abre o produto no campo.
 * Comentario sem acento (catraca de i18n).
 */
export default function InicioNaCamadaUm() {
  return (
    <div className="cda-ini-camada">
      <InicioDaCasa variante="camada" />
    </div>
  );
}
