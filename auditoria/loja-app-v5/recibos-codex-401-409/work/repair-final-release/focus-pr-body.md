Ao ativar o Turnstile, a validação do ambiente converte o tempo limite para número. O leitor de configuração do CAPTCHA ainda esperava texto e chamava `.trim()`, interrompendo a inicialização da API e dos workers. A correção aceita os tipos validados para as opções escalares e preserva a recusa de configurações incompletas ou inválidas. A reprodução local apresentou o mesmo fingerprint do erro em produção; as migrações já tinham passado.

Os campos da loja pública e de suas configurações também exibiam dois contornos ao receber foco, especialmente quando o nome do titular apresentava erro. O foco agora usa um único contorno no próprio campo; campos compostos recebem o destaque no contêiner. Estados de erro, navegação por teclado e alto contraste continuam disponíveis.

Sem alterações na tokenização, nos campos seguros ou nas funções de pagamento. SMS permanece desligado e a proteção CAPTCHA permanece ativa.

A gaveta de entrega separa o formulário rolável do rodapé, evitando que “Usar este endereço” atravesse os campos. A folha de endereço é carregada diretamente pela tela, inclusive quando a entrega é aberta pela home.

Validação do backend: 61 testes de configuração/CAPTCHA/grafo de dependências, revisão independente com 58 testes, build, typecheck e lint dos quatro arquivos. O código compilado também inicializou pelo Nest com o timeout numérico validado; token ausente foi recusado sem chamada de rede. Não há alteração de migrações.

Validação do frontend: builds completos da loja e do painel; testes existentes de CSS/acessibilidade e seis pins de pagamento; gates de design, tokens e orçamento. Conferência no navegador de nome do titular com erro, busca, telefone e campos simples/compostos do painel. Nenhuma cobrança real realizada.

Publicação em etapas: API e quatro workers primeiro; loja e painel somente após confirmação do schema, inicialização e disponibilidade dos cinco processos.
