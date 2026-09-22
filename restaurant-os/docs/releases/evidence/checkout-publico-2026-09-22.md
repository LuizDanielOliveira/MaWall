# Checkout público: implementação e provas de 22/09/2026

## Resultado e limite de publicação

A evolução do checkout está implementada na branch `codex/checkout-publico-20260922`,
base `74339ecb89581eb70e0adce96af77026038d2d7c` de `origin/main`.
O checkout original com alterações de outras tarefas foi preservado. O trabalho
fica no worktree `C:/Users/Luiz/.codex/worktrees/checkout-publico-20260922/MaWall`.
Esta evidência não declara publicação em produção ou validação em celulares físicos.

[Captura do checkout integrado em 390 px](./checkout-integrado-mobile-2026-09-22.png),
com dados fictícios e cor personalizada da filial. O selo preto identifica somente
a prévia local, não faz parte do aplicativo publicado.

## Comportamento entregue

- Identidade da filial preservada por suas variáveis de tema, tipografia e cores.
  O checkout mantém o formulário conhecido e reduz a altura das opções de pagamento.
- Dados de contato podem ser conferidos e recolhidos, com botão Alterar. Campos
  inválidos permanecem abertos e recebem foco. Esse passo não aceita privacidade.
- Total e taxa ficam visíveis antes da confirmação no mobile; observação é opcional
  e pode ser expandida. Valores continuam calculados pelos mesmos helpers.
- Editar o endereço preserva forma de pagamento, troco, observação, agendamento,
  cupom em edição e contato conferido. Rascunho apenas em memória; não contém
  cartão, token, CVV ou consentimento e é descartado ao concluir o pedido.
- Resumo e rodapé distinguem pagamento online de pagamento na entrega/retirada.
  O cartão não promete aprovação instantânea. O aviso de dados preparados não
  tem aparência de aprovação e desaparece quando o envio é recusado.
- Durante preparação do cartão, voltar e alterar escolhas ficam bloqueados.
  Falha da preparação libera o formulário sem criar pedido.
- O aceite selecionado usa contraste adequado com a cor da filial.

Os fluxos de tokenização, 3DS, política financeira, cotação e idempotência não
foram substituídos por uma implementação de demonstração. A prévia local usa
respostas fictícias explicitamente identificadas para validar a interface real.

## Navegador: comportamento observado

Build real de `apps/menu`, servido em loopback com API e SDK fictícios, sem
comunicação com PSP, banco de produção ou serviços externos. Interação pela
ferramenta CUA, com nomes, endereço e cartão fictícios. Não constitui nova prova
de captura financeira, tokenização do SDK real ou comportamento de teclado iOS.

| Cenário | Resultado observado |
| --- | --- |
| Larguras 320, 360, 390 e 430 px | Sem rolagem horizontal; rodapé utilizável |
| Contato inválido/conferido | Não recolhe inválidos; recolhe dados válidos e permite Alterar |
| Editar endereço de entrega 100 → 102 | Dinheiro, troco para 50,00, observação e contato mantidos |
| Consentimento após retorno do endereço | Não aceito automaticamente |
| Pix escolhido | Rodapé informa pagamento na próxima etapa, sem pagamento na porta |
| Cartão com latência de 1.200 ms por chamada | Feedback e bloqueio de mudanças durante envio |
| HTTP 402 de cartão | Exibe recusa, mantém a compra e permite outro pagamento |
| Trocar cartão recusado por Pix | Recibo com código Pix e total original recuperado |
| Resposta de envio perdida | Mantém incerteza e bloqueia um pedido concorrente |
| Verificar sem duplicar | Recupera o recibo pelo fluxo existente de replay |
| Cancelar pedido fictício ainda não aceito | Confirmação explícita e estado cancelado na interface |
| Mensagem após recusa no build final | Sem aviso antigo de cartão confirmado; formulário editável e sem erros no console |

O simulador de tracking foi corrigido antes de concluir esses cenários: ele
incluía `chargeId` em `paymentAction`, rejeitado pelo schema público estrito.
O aplicativo não teve seu schema nem a proteção de navegação relaxados.
Os nove cenários da fixture passaram pelos schemas reais; recuperação na mesma
página foi observada. Reload/F5 da prévia reinicia a fixture e não é prova de
recuperação persistida.

## Verificações automatizadas e limites do gate

- API: 597 suítes, 7.853 testes aprovados, build/typecheck e orçamento de lint
  aprovados. O orçamento de lint admite dívida preexistente; não significa zero avisos.
- Loja: 763 testes aprovados, nenhum ignorado. Os testes novos reproduziram
  perda de escolhas, texto contraditório, alteração durante preparo do cartão e
  aviso persistente após recusa antes de suas correções. Build e verificação de
  segredos nos artefatos finais aprovados.
- Admin: 2.775 testes aprovados e um ignorado; typecheck, build e orçamento de
  lint aprovados. Não houve alteração no admin neste trabalho.
- Gate `gate-local.mjs --required`: primeira execução terminou com 44/47 etapas
  aprovadas. O contrato da loja falhou por uma regex sensível à quebra de linha;
  a regex passou a aceitar whitespace sem mudar sua condição, e a suíte completa
  da loja foi reexecutada com sucesso.
- Duas etapas continuam sem comprovação integral: workflow lint não retornou
  resultado em duas tentativas limitadas com actionlint 1.7.12/ShellCheck 0.10.0;
  o navegador automático do salão 3D não estava disponível (`CHROME_BIN`).
  A inspeção CUA do salão confirmou canvas WebGL e renderização, sem erros de
  contexto ou shader, mas não substitui a checagem automática de tema/DPR.
  Houve avisos de depreciação de THREE.Clock e precisão numérica no driver.

Não houve relaxamento dos gates, substituição de resultado por PASS ou nova
aprovação do GitHub Actions. A execução integral original permanece registrada
como falha; as reexecuções focadas são evidência adicional, não reescrita histórica.

Hashes SHA256 dos logs locais (não contêm nova certificação de produção):

| Registro | SHA256 |
| --- | --- |
| Gate integral original | `394b7db90beed32601cbeeb82692b6b3f62b4e3ef6c2ac0f8b4cba3880530ac7` |
| Testes finais da loja | `cfd87e16ec1558c6d869d70b61427a4b4c770dc8e397ba896b60db4a417378ea` |
| Build final da loja | `1f1bc0c42320f9d9b0d28027334d266cfbedec0f4263eba81814938542ef4896` |

## Mapa: causa confirmada, configuração externa pendente

O token público atual respondeu 403 ao referer `https://pedir.mawall.com.br/`
e 200 com imagem ao referer da vitrine Railway, usando a mesma requisição.
O diagnóstico corresponde à restrição de URL do token. A correção é permitir
o domínio público correto no token existente, preservando as outras restrições.
Não se deve contornar a restrição com proxy, referer falso ou token secreto no front.

A aba de login do Mapbox foi aberta para o titular. Sem autenticação, a alteração
e a comprovação do mapa no domínio público permanecem pendentes. Referência:
[restrições de URL do Mapbox](https://docs.mapbox.com/accounts/guides/tokens/#url-restrictions).

## Provas operacionais

- [Backup atual](./restore-current-local-2026-09-22.md): restauração efetiva em
  PostgreSQL 18.6 isolado, migrations, sentinelas e 433 métricas financeiras
  idênticas. RTO do motor 136,21 s; RPO observado 23,74 h. Arquivos claros e
  cluster temporários removidos. Não inclui aplicação restaurada ou failover Railway.
- [Estorno](./mercadopago-refund-validation-2026-09-22.md): 162 testes distintos
  de adapter/domínio/PostgreSQL aprovados. Recibo pendente, incompleto ou de outra
  cobrança não compensa o financeiro. O único POST sandbox recebeu HTTP 500;
  consultas seguintes indicaram valor devolvido zero e listagens indisponíveis.
  Conclusão do estorno externo ainda não comprovada, causa do 500 indeterminada.

## Pendências concretas para certificação completa

1. Login do titular no Mapbox para corrigir a restrição do token e verificar a
   imagem no domínio público.
2. Android/Chrome e iPhone/Safari físicos: teclado aberto nos campos, rolagem e
   botão fixo, preencher/editar endereço, voltar do app bancário, recusa e retomada
   após perda de conexão. Registrar aparelho, SO, navegador e resultado; viewport
   de desktop não conta como aparelho físico.
3. Obter confirmação verificável de estorno no Mercado Pago e reconciliar a
   compensação, preservando a mesma intenção/chave. Não marcar um HTTP 500 como
   devolução concluída e não gerar uma segunda devolução às cegas.

Os registros acima distinguem evidência local, serviço externo e produção. As
aprovações históricas de pagamento real continuam históricas; estes testes de
interface não acrescentam uma nova transação real nem ativam contas recebedoras.
