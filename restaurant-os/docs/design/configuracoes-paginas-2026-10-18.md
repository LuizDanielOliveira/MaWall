# Configurações: conteúdo e edição na página

## Contrato visual

Geral e Loja pública são a referência de acabamento. As demais 18 seções usam
o mesmo vocabulário de cores, superfícies, tipografia e trilho de navegação.
Um módulo completo não deve depender de um cartão vazio e de uma gaveta para
ficar disponível.

- As dez seções de regras da filial mantêm um início com valores lidos,
  cartões por tarefa, estados explícitos e ilustrações do contexto. Cada
  tarefa abre um editor na página, com espaço para os controles e a ajuda.
- As oito seções especializadas abrem seu primeiro módulo diretamente.
  Equipe usa lista e detalhe; recebimento oferece conta, terminal e
  conciliação; personalização oferece cor e desempenho no trilho.
- Os exemplos de conta, estoque, tempos, salão e impressão são identificados
  como ilustrações. Não certificam transações, impressão ou prontidão fiscal.
  O início mostra valores persistidos; a prévia identifica rascunhos.
- Em celular os cartões e campos ficam em uma coluna. O trilho permite
  rolagem horizontal entre tarefas. A prévia abre por uma ação explícita e
  devolve o foco sem perder a edição.
- A ajuda expandida participa do fluxo da página. Os botões de usuários
  podem quebrar linha e não competem com o nome ou o e-mail.

## Autoridade e persistência

O novo modo `page` é opcional no kit. Geral e os editores pontuais existentes
continuam com seu contrato anterior. As regras da filial continuam usando o
motor, os mesmos campos, validações cruzadas e a sessão de rascunho. Salvar
uma tarefa envia somente suas mudanças. Não existe salvamento global novo.

Os módulos especializados preservam suas consultas, permissões e
confirmações. A URL de retorno de OAuth continua sendo consumida uma vez e
o servidor continua confirmando a vinculação. Voltar ao módulo abre o
conteúdo, sem reapresentar o resultado do callback consumido.

## Verificação

Os testes comportamentais cobrem navegação com rascunho, descarte explícito,
releitura e conflitos, permissões, isolamento entre tarefas, retorno OAuth,
prévia móvel e compatibilidade dos diálogos anteriores. A nova folha CSS foi
incluída no contrato de design; as regras de tokens e geometria continuam
obrigatórias. Compilação e lint do frontend foram executados localmente.

A conferência visual usa o painel local autenticado, em desktop e celular.
Isso não substitui homologação fiscal, equipamento físico ou deploy em
produção. A integração na main exige a atestação completa da árvore final
segundo CONTRIBUTING.md.

Os rótulos do consumo da assinatura chegam nas partes de idioma existentes
de Configurações e Plataforma, com um catálogo compartilhado. As duas rotas
registram o mesmo texto antes de montar o medidor; a troca de idioma segue
o registro de partes. O núcleo não carrega esse texto nas demais rotas. Essa
fronteira mantém os orçamentos de bundle existentes, sem aumentar seus tetos.
