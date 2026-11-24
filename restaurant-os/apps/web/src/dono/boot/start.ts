/**
 * PRIMEIRO MODULO DA ENTRADA DO DONO: so efeito colateral.
 *
 * Importado antes de qualquer outro em `entry.tsx`, entao roda antes de o
 * React ser avaliado: as leituras de `/owner/bootstrap` e `/owner/home` saem
 * agora, em paralelo com a avaliacao do resto do pacote.
 */
import { startEarlyReads } from "./early";

startEarlyReads();
