/**
 * O BUILD DO PORTAL DO MOTOBOY — `courier.html`, servido em `/pedir/e/<token>`.
 *
 * E a MESMA fabrica de `vite.config.ts`, pedindo o outro documento. Roda depois
 * do build da loja (ver o script `build` em `package.json`), escreve no mesmo
 * `dist` sem apaga-lo e nao mexe em nada do que a loja produziu: o `index.html`
 * e os chunks `index-*` saem byte a byte iguais aos de um build sem o portal.
 * O porque de nao ser uma segunda entrada do mesmo build esta em
 * `vite.config.ts`, junto de `emptyOutDir`.
 */
import { menuViteConfig } from './vite.config.ts';

export default menuViteConfig('courier');
