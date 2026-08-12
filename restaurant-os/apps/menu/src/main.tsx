import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { PublicErrorBoundary } from "./components/PublicErrorBoundary";

// Apenas os dois pesos realmente usados. O admin carrega tres familias
// variaveis inteiras; aqui cada byte de fonte disputa espaco com a foto do
// prato na primeira tela.
import "@fontsource-variable/space-grotesk/wght.css";
import "@fontsource-variable/hanken-grotesk/wght.css";
import "./shop.css";
// Depois de shop.css de proposito: aquele continua dono dos tokens e das telas
// de endereco/checkout; este acrescenta a vitrine nova sem colidir de nome.
import "./shop-v2.css";
import "./shop-checkout.css";
import "./error-boundary.css";

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <PublicErrorBoundary
        surface="public-application"
        resetKey={location.pathname}
      >
        <App />
      </PublicErrorBoundary>
    </StrictMode>,
  );
}
