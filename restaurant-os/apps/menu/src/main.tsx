import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { PublicErrorBoundary } from "./components/PublicErrorBoundary";

// Apenas os dois pesos realmente usados. O admin carrega tres familias
// variaveis inteiras; aqui cada byte de fonte disputa espaco com a foto do
// prato na primeira tela.
import "@fontsource-variable/space-grotesk/wght.css";
import "@fontsource-variable/hanken-grotesk/wght.css";
// PRIMEIRO de todos: e ele que define os tokens que todas as outras folhas
// consomem. Importado depois, o cascade ainda funcionaria (variavel CSS resolve
// no uso, nao na declaracao), mas a ordem aqui documenta a hierarquia real.
import "./shop-tokens.css";
import "./shop.css";
// Depois de shop.css de proposito: aquele traz as telas de endereco/checkout;
// este acrescenta a vitrine nova sem colidir de nome.
import "./shop-v2.css";
import "./shop-checkout.css";
// A camada da Rodada 2 (faixa offline, toasts, esqueletos, duas colunas da
// confirmacao): depois das folhas de tela para poder vence-las por ordem, e
// antes dos invariantes de acesso, que continuam com a ultima palavra.
import "./shop-rodada2.css";
// A ONDA PARIDADE: o mockup como espec literal. Depois de TODAS as folhas de
// tela (vence por ordem de fonte) e antes dos invariantes de acesso, que
// continuam com a ultima palavra.
import "./shop-paridade.css";
import "./error-boundary.css";
// Ultimo de proposito: estes sao invariantes de acesso/reflow, nao um tema.
import "./shop-accessibility.css";

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      {/*
        O evento de foco DOBRA a revelacao do :focus do CSS: com a janela do
        navegador sem foco de sistema, o Chrome move o foco por Tab mas nao
        casa a pseudo-classe — e o link ficaria focado porem invisivel fora
        da tela. A classe entra pelo evento, que dispara sempre.
      */}
      <a
        className="shop-skip" href="#conteudo-principal"
        onFocus={(event) => event.currentTarget.classList.add("is-focused")}
        onBlur={(event) => {
          // A JANELA perdendo o foco de sistema dispara blur com o elemento
          // AINDA ativo no documento — e nesse instante o :focus do CSS
          // tambem deixa de casar. A revelacao segue o foco REAL: a classe
          // so sai quando o foco mudou de elemento de verdade.
          if (document.activeElement !== event.currentTarget) {
            event.currentTarget.classList.remove("is-focused");
          }
        }}
      >
        Pular para o conteúdo
      </a>
      <PublicErrorBoundary
        surface="public-application"
        resetKey={location.pathname}
      >
        <App />
      </PublicErrorBoundary>
    </StrictMode>,
  );
}
