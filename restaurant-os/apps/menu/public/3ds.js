/*
 * A PAGINA DO DESAFIO 3-D SECURE — e por que ela e um documento SEPARADO.
 *
 * O desafio do 3-D Secure e um POST de formulario para o BANCO EMISSOR, num
 * dominio que so se conhece na resposta da cobranca. A CSP da loja proibe as
 * duas coisas de que ele precisa, e proibe de proposito:
 *
 *     form-action 'none'     nenhum formulario sai desta origem
 *     frame-src <so o SDK>   nenhum iframe alem dos campos seguros
 *
 * Afrouxar aquelas duas diretivas na LOJA custaria caro: `form-action` e o que
 * impede um XSS de exfiltrar o carrinho, o endereco e o telefone por um POST
 * para um dominio de terceiro, e a loja e uma superficie anonima.
 *
 * A saida e que a CSP completa da loja chega por `<meta>` no `index.html`, e
 * `<meta>` vale por DOCUMENTO. O unico cabecalho que o servidor manda e
 * `frame-ancestors 'none'` (ver `serve.mjs`), que continua valendo aqui e
 * continua sendo o que importa. Entao esta pagina carrega a sua propria
 * politica, larga apenas no que o desafio exige e fechada em tudo o mais:
 * sem `connect-src`, sem `img-src`, sem nada que a loja tenha.
 *
 * O QUE ELA NAO TEM, e a ausencia e o desenho: nenhum codigo da loja, nenhuma
 * leitura de carrinho, nenhuma chamada de rede nossa. Ela le o proprio
 * endereco, monta um formulario e o submete. Mais nada.
 *
 * OS DADOS CHEGAM NO FRAGMENTO (`#`), e nao na query. Fragmento nao viaja no
 * pedido HTTP: ele nao entra em log de servidor, nao entra em `Referer` e nao
 * aparece em proxy. O `creq` e de uso unico e opaco, mas e um envelope de
 * autenticacao — o lugar certo dele e o que menos o registra.
 *
 * SEM `innerHTML` EM NENHUM PONTO. Tudo o que esta pagina desenha vem de
 * `createElement` e de atribuicao a `.value`/`.textContent`. O fragmento e
 * entrada nao confiavel — quem manda o link manda o conteudo dele —, e a
 * unica forma de ele virar script seria eu concatenar HTML.
 */
(function abrirDesafio() {
  var alvo = document.getElementById('alvo');
  var aviso = document.getElementById('aviso');

  function falhar(texto) {
    aviso.textContent = texto;
    aviso.hidden = false;
  }

  var bruto = window.location.hash.slice(1);
  if (!bruto) {
    falhar('Não recebemos os dados da confirmação. Volte ao pedido e tente de novo.');
    return;
  }

  var campos = new URLSearchParams(bruto);
  var endereco = campos.get('u');
  var creq = campos.get('c');

  if (!endereco) {
    falhar('Não recebemos o endereço do seu banco. Volte ao pedido e tente de novo.');
    return;
  }

  /*
   * SO https, E A CONFERENCIA E AQUI PORQUE E AQUI QUE SE NAVEGA.
   *
   * O endereco vem do provedor, mas chega por um fragmento que qualquer um
   * pode montar — basta mandar o link. Um `javascript:` no `action` de um
   * formulario e execucao de script; um `http:` mandaria o envelope de
   * autenticacao em texto claro. A CSP desta pagina ja limita `form-action` a
   * `https:`, e esta linha e a segunda tranca: ela recusa ANTES de o navegador
   * precisar recusar, e recusa dizendo o que aconteceu.
   */
  var url;
  try {
    url = new URL(endereco);
  } catch (erro) {
    falhar('O endereço da confirmação não é válido. Volte ao pedido e tente de novo.');
    return;
  }
  if (url.protocol !== 'https:') {
    falhar('A confirmação precisa acontecer numa página segura. Volte ao pedido e tente de novo.');
    return;
  }

  /*
   * O FRAGMENTO E APAGADO ASSIM QUE E LIDO.
   *
   * Ele fica na barra de endereco, no historico do navegador e no que a pessoa
   * compartilha por engano. `replaceState` tira o envelope de todos os tres
   * sem recarregar a pagina — os dados ja estao nas variaveis acima.
   */
  try {
    window.history.replaceState(null, '', window.location.pathname);
  } catch (erro) {
    // Navegador que recusa mexer no historico nao impede a confirmacao.
  }

  var form = document.createElement('form');
  form.method = 'POST';
  form.action = url.href;
  form.target = 'desafio';

  if (creq) {
    var campo = document.createElement('input');
    campo.type = 'hidden';
    // O nome do campo e do PROVEDOR: o Mercado Pago devolve `creq` e o emissor
    // o espera de volta com esse nome. Renomear aqui produz um desafio que
    // abre em branco.
    campo.name = 'creq';
    campo.value = creq;
    form.appendChild(campo);
  }

  document.body.appendChild(form);
  alvo.hidden = false;
  form.submit();
})();
