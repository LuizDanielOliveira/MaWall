/**
 * O DESAFIO DO EMISSOR, ABERTO NUMA PAGINA NOSSA — e por que ela nao aceita
 * mais um endereco pelo link.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * O QUE ESTAVA ERRADO, medido em 01/09/2026
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Ate esta data a pagina lia o destino do FRAGMENTO (`#u=https://...`) e o
 * unico teste era o esquema: `url.protocol !== 'https:'` recusava, e qualquer
 * outra coisa passava. O comentario antigo ja tinha visto a metade certa do
 * problema — "o endereco vem do provedor, mas chega por um fragmento que
 * qualquer um pode montar, basta mandar o link" — e escolheu a defesa errada:
 * conferiu o ESQUEMA quando o que precisava ser conferido era a PROCEDENCIA.
 *
 * O ataque que isso permitia nao era teorico, e nao dependia de nenhuma falha
 * do navegador:
 *
 *   1. o atacante monta `https://<a-loja-de-verdade>/3ds.html#u=https://site-dele`
 *   2. manda o link para a vitima, por WhatsApp, como se fosse da loja
 *   3. a barra de endereco mostra o dominio REAL da loja, com o cadeado
 *   4. o cabecalho desta pagina diz "Confirmacao do seu banco / Conclua a
 *      verificacao abaixo"
 *   5. o corpo e a pagina do atacante, em tela cheia, recebendo um POST
 *
 * A Same-Origin Policy impede o atacante de LER a loja por dentro, e ela nunca
 * foi o ponto: a vitima digita a senha do banco voluntariamente, porque tudo o
 * que ela tem para julgar diz que esta no lugar certo. A pagina emprestava a
 * reputacao do dominio da loja para um conteudo que nao era dela.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * POR QUE A ALLOWLIST DE HOST NAO RESOLVE
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * A resposta obvia — "so aceite dominios do provedor" — nao funciona aqui, e a
 * CSP `frame-src https:` desta pagina existe por causa disso. Quem hospeda o
 * desafio 3-D Secure e o ACS do BANCO EMISSOR, nao o provedor de pagamento: sao
 * centenas de dominios, um por emissor, que mudam sem aviso. Uma lista fecharia
 * a porta para cartoes legitimos de bancos que ninguem cadastrou.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * O QUE PASSOU A VALER: o destino tem de ter sido REGISTRADO POR ESTE
 * NAVEGADOR, na tentativa de pagamento dele
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * A tela do pedido grava o endereco que a API devolveu num registro de uso
 * unico no `localStorage` da loja, e abre esta pagina com apenas uma CHAVE
 * OPACA no fragmento. Aqui o endereco e lido daquele registro — nunca do link.
 *
 * Isso fecha o ataque pela raiz: o atacante nao consegue escrever no
 * `localStorage` do dominio da loja no aparelho da vitima. Um link montado a
 * mao chega aqui sem registro correspondente e recebe uma recusa, em vez de
 * emoldurar o site dele. O envelope continua fora do log de servidor e do
 * `Referer`, porque a chave continua no fragmento.
 *
 * TRES PROTECOES QUE ANDAM JUNTAS COM ISSO:
 *
 *   USO UNICO. O registro e apagado assim que e lido. Um link reaberto depois
 *   nao ressuscita um desafio que o emissor ja consumiu — o mesmo motivo pelo
 *   qual o `creq` nunca viaja no recibo congelado do kernel.
 *
 *   PRAZO. O registro carrega validade e e recusado depois dela. Desafio de
 *   ontem nao abre hoje.
 *
 *   O ESQUEMA CONTINUA CONFERIDO. Ele deixou de ser a unica tranca, mas segue
 *   sendo a primeira: um `javascript:` no `action` de um formulario e execucao
 *   de script, e um `http:` mandaria o envelope de autenticacao em texto claro.
 *
 * SEM `innerHTML` EM NENHUM PONTO. Tudo o que esta pagina desenha vem de
 * `createElement` e de atribuicao a `.value`/`.textContent`.
 */
(function abrirDesafio() {
  var alvo = document.getElementById('alvo');
  var aviso = document.getElementById('aviso');

  /** O mesmo prefixo que `DoneScreen` usa para gravar. */
  var PREFIXO = 'mawall.3ds.';

  function falhar(texto) {
    aviso.textContent = texto;
    aviso.hidden = false;
  }

  /*
   * A RECUSA E SEMPRE A MESMA FRASE, e isso e deliberado.
   *
   * Chave ausente, registro inexistente, registro vencido e registro corrompido
   * dizem a mesma coisa para quem le. Distinguir os casos ensinaria a quem
   * monta link qual metade da defesa ele acabou de acertar, e nao ajudaria em
   * nada quem esta so tentando pagar: para o cliente as quatro situacoes tem a
   * mesma saida, que e voltar ao pedido e tentar de novo.
   */
  function recusar() {
    falhar(
      'Nao foi possivel abrir a confirmacao do seu banco. ' +
        'Volte para a pagina do pedido e toque em confirmar de novo.',
    );
  }

  var bruto = window.location.hash.slice(1);
  if (!bruto) {
    recusar();
    return;
  }

  var campos = new URLSearchParams(bruto);
  var chave = campos.get('k');

  /*
   * A CHAVE E CONFERIDA ANTES DE VIRAR NOME DE REGISTRO.
   *
   * Ela e usada para montar um `localStorage.getItem`, entao o formato precisa
   * ser fechado: so hexadecimal, so o tamanho que a tela do pedido gera. Sem
   * isso, um `k` de fantasia poderia sondar chaves de outros registros da loja
   * — o carrinho, o pedido congelado — e transformar esta pagina num leitor do
   * armazenamento dela.
   */
  if (!chave || !/^[0-9a-f]{32}$/.test(chave)) {
    recusar();
    return;
  }

  /*
   * O FRAGMENTO E APAGADO ASSIM QUE E LIDO. Ele fica na barra de endereco, no
   * historico e no que a pessoa compartilha por engano.
   */
  try {
    window.history.replaceState(null, '', window.location.pathname);
  } catch (erro) {
    // Navegador que recusa mexer no historico nao impede a confirmacao.
  }

  var registro;
  try {
    var cru = window.localStorage.getItem(PREFIXO + chave);
    // USO UNICO: sai do armazenamento antes de ser usado, e nao depois. Se algo
    // abaixo falhar, o registro ja nao existe — recusar duas vezes e melhor que
    // deixar um desafio reabrivel.
    window.localStorage.removeItem(PREFIXO + chave);
    if (!cru) {
      recusar();
      return;
    }
    registro = JSON.parse(cru);
  } catch (erro) {
    // Armazenamento bloqueado (aba anonima, configuracao do navegador) ou JSON
    // corrompido. Nos dois casos nao ha destino confiavel para abrir.
    recusar();
    return;
  }

  if (!registro || typeof registro.u !== 'string') {
    recusar();
    return;
  }

  // O PRAZO. `exp` e milissegundos desde a epoca, gravado pela tela do pedido.
  if (typeof registro.exp !== 'number' || !(Date.now() < registro.exp)) {
    recusar();
    return;
  }

  var url;
  try {
    url = new URL(registro.u);
  } catch (erro) {
    recusar();
    return;
  }
  if (url.protocol !== 'https:') {
    falhar(
      'A confirmacao precisa acontecer numa pagina segura. ' +
        'Volte ao pedido e tente de novo.',
    );
    return;
  }

  var form = document.createElement('form');
  form.method = 'POST';
  form.action = url.href;
  form.target = 'desafio';

  if (typeof registro.c === 'string' && registro.c) {
    var campo = document.createElement('input');
    campo.type = 'hidden';
    // O nome do campo e do PROVEDOR: o Mercado Pago devolve `creq` e o emissor
    // o espera de volta com esse nome. Renomear aqui produz um desafio que
    // abre em branco.
    campo.name = 'creq';
    campo.value = registro.c;
    form.appendChild(campo);
  }

  document.body.appendChild(form);
  alvo.hidden = false;
  form.submit();
})();
