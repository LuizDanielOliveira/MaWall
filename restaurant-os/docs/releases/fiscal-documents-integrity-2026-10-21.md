# Integridade do XML e do DANFE — 21/10/2026

## Comportamento corrigido

O DANFE autorizado passa a ler exclusivamente o XML arquivado, com hash e
identidade fiscal conferidos. Razão social, endereço, código, descrição, unidade,
quantidade, descontos, pagamentos, troco, destinatário e horários são históricos.
Alterar ou remover perfil/códigos fiscais atuais não altera a reimpressão. O
contrato de dados do navegador e da impressão ESC/POS permanece o mesmo.

Antes do PUT imutável, um parser SAX verifica o envelope `nfeProc`, namespace,
versão, chave e seus componentes, modelo 65, ambiente, emitente, número, série,
protocolo autorizado, valor e destinatário contra o documento da filial. HTML,
XML truncado, outra nota, outra identidade e DTD não podem ocupar a chave.
Há limites de bytes, profundidade, elementos e campos numéricos. CDATA do QR e
prefixos de namespace válidos continuam aceitos. Isto **não** é validação XSD
completa, verificação criptográfica da assinatura ou homologação SEFAZ.

## Objetos legados

A migração `20261021150000_fiscal_xml_recovery_identity` expande somente o CHECK
da chave arquivada: uma revisão pode ter o hash SHA-256 no nome, vinculado ao
`xmlSha256`. Não há alteração do schema Prisma, remoção ou sobrescrita de objetos.

A passada valida os objetos antigos em lotes limitados, começando pelos menos
recentes. Erro de transporte ou integridade preserva o ponteiro e move a próxima
tentativa para o fim da fila. Conteúdo comprovadamente inválido, lido com o hash
original correto, tem seu ponteiro liberado por compare-and-swap e sua referência
preservada no diário append-only `RECONCILED`. A recuperação confere novamente
o objeto antigo e o novo, grava uma revisão imutável e associa o hash por CAS.
A leitura do DANFE também detecta e sinaliza esse legado. Não altera a autorização
fiscal nem reemite a nota.

## Contingência e confirmação de papel

Uma contingência ainda sem XML autorizado abre o DANFE original da Focus por
ação explícita. A interface aceita apenas HTTPS nos hosts configurados da Focus,
informa quando o documento ainda não está disponível e continua consultando.
Não remonta uma venda offline usando o cadastro atual. O mesmo documento original
fica acessível enquanto o XML de uma autorização aguarda arquivamento.

Abrir a prévia ou o documento original não marca uma nota como impressa. A memória
do aparelho só é atualizada após confirmação do papel. Uma troca de sessão oculta
imediatamente o documento externo da sessão anterior.

## Provas locais

- Integração fiscal PostgreSQL: 53 casos aprovados, incluindo HTML → documento
  correto, XML de outra chave, XML malformado, cadastro alterado/removido,
  isolamento entre tenants, protocolo de 17 dígitos, concorrência na quarentena,
  preservação do objeto antigo, revisão com hash e CHECK contra divergência.
- Parser, armazenamento e recuperação: 52 testes unitários aprovados, incluindo
  notação exponencial recusada, limites numéricos, XML 1.1/controles recusados,
  falha de transporte e CAS perdido sem evento falso.
- Interface fiscal: 23 casos aprovados, incluindo espera do XML, contingência
  sem URL e recuperação, confirmação explícita e troca de sessão.

Nenhuma emissão, consulta de provedor real, pagamento, deploy ou impressora física
foi acionado. A atestação completa da árvore integrada é uma etapa separada.

Referências: [manuais oficiais NF-e/NFC-e](https://www.nfe.fazenda.gov.br/portal/listaConteudo.aspx?tipoConteudo=ndIjl+iEFdE%3D)
e [documentação oficial da API Focus](https://www.postman.com/focusnfe/focus-nfe/documentation/906jrtc/focus-nfe).
