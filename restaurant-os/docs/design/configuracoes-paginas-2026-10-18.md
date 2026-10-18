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

## Revisão do acabamento e dos fluxos

A revisão do proprietário rejeitou a primeira composição das demais abas.
O conteúdo agora começa pelo objeto e pela decisão de cada área:

- As 26 tarefas das regras têm exemplos próprios: conta com serviço,
  desconto e recebimento; abertura e fechamento de caixa; estoque zerado e
  consumo; etapas do pedido; atraso e urgência; janela da reserva; limpeza
  e permanência; grade e marcações do salão; destinos de impressão; sessão
  e canais de aviso. Controles ilustrativos não enviam gravações.
- ALI Chegada separa modo efetivo, limite do servidor, liberação da empresa
  e escolha salva da filial. Modo, tempos, roteirizador, qualidade,
  entregadores e resultados têm navegação própria. O exemplo de tempos
  acompanha o rascunho sem se apresentar como previsão real de entrega.
- Equipe oferece busca e filtro, ações individuais agrupadas e permissões
  por área. Plano agrupa recursos e diferencia consumo, reserva e inclusão
  sem inventar percentual para recursos ilimitados.
- Fiscal distingue pendências do restaurante e do servidor e dá acesso às
  etapas, documentos e numeração. Inputs de credenciais só montam na
  primeira visita à etapa; permanecem montados depois para preservar a
  edição. Isso evita preenchimento automático involuntário de senha numa
  etapa ainda oculta. A senha do certificado tem finalidade própria de
  autocomplete, diferente da senha de acesso.
- Cor tem prévia no painel e na loja; desempenho distingue preferência e
  efeito neste aparelho. MFA indica o próximo passo real. Recebimento
  explica a sequência conta, terminal e conciliação sem declarar uma
  integração concluída ou liberar hardware bloqueado.

A página estabelece seu próprio bloco de posicionamento para que textos
de acessibilidade não escapem da área rolável. Em desktop, uma tela longa
não aumenta o documento por fora da aplicação. Em celular, o conteúdo
segue o fluxo natural e os últimos controles continuam alcançáveis.

A prévia considera a largura real disponível, não só a janela. Quando não
cabe como coluna, possui abertura explícita, backdrop real, bloqueio da
rolagem externa e o ciclo compartilhado de foco dos diálogos. Fechar
preserva o rascunho e retorna ao gatilho. O indicador de rascunho pertence
somente à tarefa aberta.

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
