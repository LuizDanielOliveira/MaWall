Ao ativar o Turnstile, a validação do ambiente converte o tempo limite para número. O leitor de configuração do CAPTCHA ainda esperava texto e chamava `.trim()`, interrompendo a inicialização da API e dos workers. A correção aceita os tipos validados para as opções escalares e preserva a recusa de configurações incompletas ou inválidas. A reprodução local apresentou o mesmo fingerprint do erro em produção; as migrações já tinham passado.

Os campos da loja pública e de suas configurações também exibiam dois contornos ao receber foco, especialmente quando o nome do titular apresentava erro. O foco agora usa um único contorno no próprio campo; campos compostos recebem o destaque no contêiner. Estados de erro, navegação por teclado e alto contraste continuam disponíveis.

Sem alterações na tokenização, nos campos seguros ou nas funções de pagamento. SMS permanece desligado e a proteção CAPTCHA permanece ativa.

A gaveta de entrega separa o formulário rolável do rodapé, evitando que “Usar este endereço” atravesse os campos. A folha de endereço é carregada diretamente pela tela, inclusive quando a entrega é aberta pela home.

Validação do backend: 61 testes de configuração/CAPTCHA/grafo de dependências, revisão independente com 58 testes, build, typecheck e lint dos quatro arquivos. O código compilado também inicializou pelo Nest com o timeout numérico validado; token ausente foi recusado sem chamada de rede. Não há alteração de migrações.

Validação do frontend: builds completos da loja e do painel; testes existentes de CSS/acessibilidade e seis pins de pagamento; gates de design, tokens e orçamento. Conferência no navegador de nome do titular com erro, busca, telefone e campos simples/compostos do painel. Nenhuma cobrança real realizada.

Publicação em etapas: API e quatro workers primeiro; loja e painel somente após confirmação do schema, inicialização e disponibilidade dos cinco processos.

Publicação confirmada em 01/10/2026 UTC: merge f394796ffe875050ef45f6826f1adc2f8e7083e2 presente na main; sete serviços Railway em SUCCESS nesse commit. API e quatro workers passaram na verificação estrita de configuração, schema e disponibilidade. Loja e painel responderam HTTP 200 com a versão correta, e o autodeploy original de ambos foi restaurado.

Conferência da gaveta publicada em 390 × 844: campos terminam em y=775, rodapé começa em y=775 e termina em y=844, sem sobreposição ou overflow horizontal. A prova local também preservou endereço, taxa e total até o checkout. O fluxo comercial da conta Design segue bloqueado pelo período de assinatura vencido; sua reativação administrativa foi adiada pelo usuário. Não foi realizada compra ou cobrança real. Não há prova de CI remoto nesta publicação.
Monitor externo confirmado às 02:30:29 UTC: quatro sondas de versão/frota saudáveis, todas vinculadas ao commit de merge e com observações posteriores à marcação da versão. O estado anterior dos frontends foi substituído na janela regular de 15 minutos; não houve nova publicação para forçar a observação.