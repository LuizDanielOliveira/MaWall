import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';

// Apenas os dois pesos realmente usados. O admin carrega tres familias
// variaveis inteiras; aqui cada byte de fonte disputa espaco com a foto do
// prato na primeira tela.
import '@fontsource-variable/space-grotesk/wght.css';
import '@fontsource-variable/hanken-grotesk/wght.css';
import './shop.css';

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
