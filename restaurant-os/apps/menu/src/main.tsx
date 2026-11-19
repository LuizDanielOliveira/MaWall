// PRIMEIRO de todos, ANTES ATE DO App (02/10/2026): e esta folha que declara
// a ORDEM das camadas (`@layer reset, tokens, ..., screens, a11y;`), e a ordem
// e fixada pela PRIMEIRA mencao no CSS construido. O Vite emite o CSS na ordem
// do grafo de imports, e o App importa estaticamente componentes com folha
// propria (o banner do Clube): com o App antes, um `@layer screens {}` dele
// saia no topo do bundle e rebaixava a camada de telas inteira para a ultima
// prioridade — a barra da sacola caiu por cima das abas. Tambem e ela que
// define os tokens que todas as outras folhas consomem.
import "./shop-tokens.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { PublicErrorBoundary } from "./components/PublicErrorBoundary";
import { api } from "./api";
import { slugFromPath } from "./state/steps";
import { armRum } from "./rum";
import { armStorefrontTelemetry } from "./telemetry";

// Apenas os dois pesos realmente usados. O admin carrega tres familias
// variaveis inteiras; aqui cada byte de fonte disputa espaco com a foto do
// prato na primeira tela.
import "@fontsource-variable/space-grotesk/wght.css";
import "@fontsource-variable/hanken-grotesk/wght.css";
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
import "./shop-experience.css";
import "./checkout-experience.css";
// LOJA APP v5 (onda 0, 29/09/2026): a casca do app, as telas do catalogo e
// as telas da pessoa. Registradas VAZIAS, na camada `screens`, antes de
// qualquer regra: a ordem entre as folhas e decidida pela declaracao de
// camadas em shop-tokens.css, nao por esta lista — importar aqui e o que faz
// o Vite empacota-las; a posicao documenta a hierarquia real.
import "./shop-app.css";
import "./shop-catalog.css";
import "./shop-home-v6.css";
import "./shop-account.css";
import "./shop-order.css";
import "./error-boundary.css";
// Ultimo de proposito: estes sao invariantes de acesso/reflow, nao um tema.
import "./shop-accessibility.css";

/*
 * A TELEMETRIA É ARMADA ANTES DO PRIMEIRO RENDER, e a ordem é o ponto.
 *
 * O erro que mais dói é o do BOOT: um módulo que não avalia, um `undefined` no
 * caminho do primeiro render. Ele acontece antes de qualquer borda de erro
 * existir, e é exatamente o caso em que o cliente vê tela branca — o único
 * defeito da loja que ninguém consegue nem descrever no WhatsApp. Armar aqui,
 * acima do `createRoot`, é o que faz esse erro ter para onde ir.
 *
 * SEM SLUG, TELEMETRIA MUDA. Fora de `/pedir/:slug` não há loja a que atribuir
 * o sinal, e a rota do servidor é escopada pelo slug — mandar sem ele seria
 * inventar um destino. O `?? ""` guarda o caso e o envio simplesmente não sai.
 */
const storeSlug = slugFromPath(window.location.pathname);
armStorefrontTelemetry((sinal) => {
  if (storeSlug) api.beacon(storeSlug, sinal);
});

/*
 * A MEDIDA DE CAMPO ARMA AQUI PELO MESMO MOTIVO DA TELEMETRIA ACIMA, e por um
 * a mais: `PerformanceObserver` com `buffered: true` recupera o que aconteceu
 * ANTES de ele existir, mas so enquanto o navegador ainda guarda o buffer.
 * Armar depois do primeiro render arriscaria perder justamente o LCP da
 * primeira tela — a unica medida que responde "a vitrine abriu rapido?".
 *
 * SEM SLUG TAMBEM MEDE, ao contrario do beacon logo acima: a rota do servidor
 * nao e escopada por loja, e a pagina de erro e o link errado sao onde o
 * cliente tem a pior experiencia. `armRum` nao faz nada quando a amostragem
 * esta em zero, que e o padrao.
 *
 * SEM TAXA NO BUILD, SEM O CODIGO DA MEDIDA (10/10/2026). O perfil de release
 * grava `VITE_RUM_SAMPLE_RATE` vazio, e ai `armRum` sempre voltava na primeira
 * linha — mas os observadores, o sorteio e o envio viajavam no JS de entrada
 * assim mesmo, porque o minificador nao enxerga a taxa atraves da chamada.
 * Com a leitura AQUI, o vazio vira `if ("")` no build e o minificador corta a
 * chamada e tudo que so ela usava. Taxa preenchida: a chamada de antes, e
 * `armRum` continua decidindo (zero, invalida, dev e teste nao medem).
 */
if (import.meta.env.VITE_RUM_SAMPLE_RATE) armRum((amostra) => api.rum(amostra));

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
