/**
 * O RELOGIO DE ABERTURA DA LOJA NESTA ABA (S-10, Loja App v5 — 29/09/2026).
 *
 * O QUE ELE PROTEGE. O envio do pedido manda `elapsedMs` — quanto tempo passou
 * entre a loja abrir e a pessoa tocar em "Enviar". O servidor trata
 * `elapsedMs < 3000` (ou ausente) como robo e responde um 202 SINTETICO sem
 * gravar nada (`public-order.service.ts`, `looksAutomated`): a isca funciona
 * porque um humano nao monta uma sacola e paga em menos de tres segundos.
 *
 * O DEFEITO QUE ELE EVITA. Ate aqui o relogio era `performance.now()` no
 * primeiro render de `App` — o instante em que ESTA carga da pagina comecou.
 * Isso zera a cada F5, e a v5 cria justamente o caminho em que zerar mente:
 * "Pedir de novo" de um pedido antigo, a partir de um boot frio (link do
 * historico, aba restaurada, PWA no futuro), monta a sacola inteira num toque
 * e leva ao envio em menos de tres segundos. O servidor engoliria o pedido em
 * silencio e a pessoa ficaria olhando um recibo de um pedido que nao existe —
 * o pior defeito possivel, porque nao tem mensagem de erro para ninguem
 * investigar.
 *
 * A CURA. O instante da PRIMEIRA abertura da loja nesta aba fica gravado em
 * `sessionStorage` (`shop:opened-at:v1`), e o relogio do envio passa a contar
 * a partir dele. `sessionStorage` e o armazenamento certo por tres razoes:
 * sobrevive ao F5 e ao "voltar" do navegador (que e o cenario do defeito), e
 * POR ABA (outra aba aberta agora e de fato uma abertura nova), e morre com a
 * aba (nada fica no aparelho — nao e PII, mas tambem nao e lixo para deixar).
 *
 * POR QUE A CONTA E FEITA NA LINHA DO TEMPO DO `performance.now()`. O bloco
 * congelado do envio (`App.tsx`, `submit`) calcula
 * `performance.now() - openedAt.current` e NAO PODE mudar — o hash dele e
 * provado por `payment-rail-freeze.test.mjs`. Entao o que este modulo devolve
 * e o instante de abertura TRADUZIDO para essa linha do tempo: o relogio de
 * parede (`Date.now()`) so serve para atravessar o F5, e a idade que ele da e
 * subtraida do `performance.now()` atual. O envio continua monotonico e o
 * retry continua congelando o mesmo `elapsedMs` de sempre.
 *
 * O QUE ELE NAO FAZ. Nao decide nada sobre o pedido: quem recusa enviar antes
 * dos tres segundos e mostra "Confira seu pedido antes de enviar" e a tela do
 * checkout (onda 2), lendo o mesmo relogio. Este modulo so responde "quando
 * esta aba abriu a loja?" — e responde a mesma coisa depois do F5.
 *
 * FALHAS SAO SILENCIOSAS E CAEM NO COMPORTAMENTO ANTIGO: `sessionStorage`
 * bloqueado (aba anonima em alguns navegadores), valor editado, relogio de
 * parede que andou para tras — tudo devolve `performance.now()` de agora, que
 * e exatamente o que a loja fazia antes deste arquivo existir.
 */

export const BOOT_CLOCK_KEY = 'shop:opened-at:v1';

/**
 * TETO DE IDADE do carimbo: 12 h. Uma aba restaurada dias depois nao e "a
 * mesma visita" — a sacola dela ja venceu (24 h) e a transacao tambem; um
 * `elapsedMs` de tres dias nao e mentira perigosa (o servidor so pune valor
 * PEQUENO), mas um carimbo velho tambem nao e informacao. Acima do teto o
 * relogio recomeca agora, como um boot frio de verdade.
 */
export const BOOT_CLOCK_MAX_AGE_MS = 12 * 60 * 60 * 1000;

/** O minimo do `Storage` que este modulo usa. */
export type BootClockStore = Pick<Storage, 'getItem' | 'setItem'>;

function tabStorage(): BootClockStore | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * O instante em que ESTA ABA abriu a loja, na linha do tempo de
 * `performance.now()` — o valor que vai para `openedAt.current`.
 *
 * Primeira abertura: grava o relogio de parede e devolve `nowPerf`. Aberturas
 * seguintes (F5, voltar): le o carimbo, calcula a idade e devolve
 * `nowPerf - idade`, de modo que `performance.now() - openedAt` no envio ja
 * inclua o tempo ANTES do recarregamento.
 *
 * Os tres relogios sao parametros com padrao por um motivo de prova: a regra
 * que importa aqui (a idade atravessa o F5; carimbo ilegivel, futuro ou velho
 * recomeça) so pode ser medida com relogios que este teste controla.
 */
export function bootOpenedAt(
  storage: BootClockStore | null = tabStorage(),
  nowEpoch: number = Date.now(),
  nowPerf: number = typeof performance === 'undefined' ? 0 : performance.now(),
): number {
  if (!storage) return nowPerf;
  try {
    const raw = storage.getItem(BOOT_CLOCK_KEY);
    const stamped = raw === null ? Number.NaN : Number(raw);
    const age = nowEpoch - stamped;
    if (
      Number.isFinite(stamped) &&
      Number.isFinite(age) &&
      age >= 0 &&
      age <= BOOT_CLOCK_MAX_AGE_MS
    ) {
      return nowPerf - age;
    }
    // Sem carimbo, carimbo ilegivel, no futuro (relogio de parede andou para
    // tras) ou velho demais: esta e a abertura que conta a partir de agora.
    storage.setItem(BOOT_CLOCK_KEY, String(nowEpoch));
    return nowPerf;
  } catch {
    // Armazenamento bloqueado: o comportamento de antes deste modulo.
    return nowPerf;
  }
}
