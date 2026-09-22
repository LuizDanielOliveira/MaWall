# Portal do motoboy e revisão das evidências — 2026-09-22

## Escopo e conclusão

Esta revisão compara o texto fornecido pelo usuário, as evidências do
repositório, o código implementado e o estado dos PRs no
GitHub. Não foram realizadas novas cobranças ou novos pedidos de estorno.
No Mapbox, foi incluído o domínio público na restrição do token já utilizado;
o usuário concluiu a confirmação de senha e a configuração salva foi conferida.

O texto anexado identifica fatos documentados sobre pagamento e restauração,
mas seu retrato de integração ficou desatualizado: os PRs 304, 305, 306 e 307
estão mesclados. A falha de autorização sem captura na cobrança SaaS recebeu
uma correção adicional. Permanecem pendentes a confirmação externa de
estorno, a validação completa de recuperação do serviço e as provas em
aparelhos físicos. O mapa público foi validado após corrigir o domínio. As alterações
novas do portal descritas aqui são trabalho local; este documento, por si só,
não comprova sua publicação.

## O que o texto anexado acerta e o que precisa de atualização

| Afirmação                                                                     | Avaliação e limite da evidência                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Cartão e Pix reais funcionaram.                                               | Há registro histórico de confirmação de uma compra real de cartão de R$ 1,00 e de Pix real. Isso comprova esses casos observados, sem generalizar para todas as bandeiras, bancos, restaurantes ou condições de rede. Esta revisão não repetiu uma cobrança nem fez uma nova consulta ao Mercado Pago. |
| A main estava em `74339ecb`, após o PR 305.                                   | Era a base das provas anteriores. Na consulta desta revisão, a main remota estava em `4592acbdee81241700e6c2f1cd61840a68098004`, depois da integração do PR 304.                                                                                                                                       |
| PRs 304 e 306 ainda precisavam de integração.                                 | Desatualizado: ambos estão mesclados, assim como o PR 307. A tabela abaixo registra os commits.                                                                                                                                                                                                        |
| Um backup de produção foi restaurado com 433 métricas conferidas.             | Confirmado pelo relatório de restauração local. Os números medem aquela execução em banco descartável; não representam failover de produção nem retorno do serviço completo.                                                                                                                           |
| O adapter de estorno aceitava respostas insuficientes como sucesso.           | O problema foi reproduzido e corrigido no trabalho integrado pelo PR 306. Resposta pendente, identidade divergente ou comprovante incompleto não devem gerar compensação contábil. A conclusão real do estorno no PSP continua sem prova.                                                              |
| `authorized` era tratado como cobrança SaaS concluída.                        | O achado corresponde ao código anterior. A correção `a8692c67e84e0465b47fdd5ddb554eeeb4f0aee1` impede a quitação por `authorized` e por `approved` com `captured: false`. Sua publicação deve ser verificada separadamente.                                                                            |
| O mapa público falha por restrição de domínio do token.                       | A ausência de `pedir.mawall.com.br` na configuração foi confirmada e corrigida após a confirmação de senha feita pelo usuário. A lista salva contém cinco domínios. Em produção, o mapa carregou, localizou o endereço comercial e permitiu ajustar o pino pelo teclado.                                                                                                   |
| Uma avaliação geral muito favorável significa que o produto está certificado. | Não decorre das provas disponíveis. Notas ou elogios não substituem validação de cada fluxo, ambiente e dependência externa.                                                                                                                                                                           |

## Integrações confirmadas no GitHub

Os horários abaixo são UTC, conforme os metadados de merge do GitHub.

| PR                                                                                                                          | Estado   | Commit de merge                            | Merge em UTC        |
| --------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------ | ------------------- |
| [304 — Integrar auditoria, checkout público e entregas Mapbox](https://github.com/LuizDanielOliveira/MaWall/pull/304)       | `MERGED` | `4592acbdee81241700e6c2f1cd61840a68098004` | 2026-09-22 08:02:02 |
| [305 — Recuperar checkout e separar OAuth de teste e produção](https://github.com/LuizDanielOliveira/MaWall/pull/305)       | `MERGED` | `74339ecb89581eb70e0adce96af77026038d2d7c` | 2026-09-22 02:07:24 |
| [306 — Aprimorar checkout público e verificar estorno e restauração](https://github.com/LuizDanielOliveira/MaWall/pull/306) | `MERGED` | `5806ced0c62193eb55c4204e3ce5135aab80a3b7` | 2026-09-22 08:00:52 |
| [307 — Doca organizada, Mapbox 3D e movimento suave](https://github.com/LuizDanielOliveira/MaWall/pull/307)                 | `MERGED` | `59cf9da3a2f4377cb3178d5051446ab1c833974f` | 2026-09-22 08:00:56 |

Merge não equivale a comprovação do deploy de cada serviço. Também não se
atribui aprovação de GitHub Actions a checks que não executaram por
indisponibilidade da conta.

## Pagamentos e cobrança SaaS

A evidência histórica do PR 305 associa o pagamento real de cartão a
`approved/accredited`, captura confirmada e `live_mode: true`, com ID, conta
recebedora, referência, BRL e valor correspondentes. O MaWall registrou a
cobrança liquidada, liberou o pedido e manteve um pagamento de 100 centavos.
A conta recebedora foi verificada como conta real. Há também verificação
histórica de Pix real. Essas informações não constituem uma nova prova
executada em 22/09 por este relatório.

A correção SaaS `a8692c67` trata um fluxo diferente: cobrança comercial do
MaWall. Uma autorização de cartão pode reservar limite sem concluir captura.
O provider agora lança erro de protocolo para `authorized` e para `approved`
com captura explicitamente falsa. A tentativa fica sujeita à reconciliação;
não se declara quitação, recusa definitiva ou necessidade de uma nova
cobrança com base nessa resposta. A evidência de restaurante pago não
substitui os testes desse fluxo SaaS.

O [relatório de estorno](../releases/evidence/mercadopago-refund-validation-2026-09-22.md)
registra um único POST em sandbox, em um pagamento já existente, que recebeu
HTTP 500. O intent ficou em `RETRYING`. As consultas posteriores ainda
mostravam pagamento aprovado, capturado e valor devolvido zero; as consultas
à listagem de estornos retornaram 405/404. Esses códigos não comprovam lista
vazia e o HTTP 500, isoladamente, não identifica a causa.

O estorno externo permanece aberto. Não houve novo POST nesta revisão. O
próximo diagnóstico deve preservar a identidade e a idempotência da operação
anterior, esclarecer seu desfecho e verificar a compensação local após
confirmação do PSP. Não há comprovação de devolução de dinheiro real nesse
ensaio de sandbox.

## Restauração de backup

O [relatório da restauração](../releases/evidence/restore-current-local-2026-09-22.md)
e seu [resumo estruturado](../releases/evidence/restore-current-local-summary-2026-09-22.json)
documentam leitura de um backup real de produção no R2 e restauração em um
PostgreSQL 18.6 descartável local. Foram conferidas **433 métricas**, sem
divergências. O tempo medido de download, descriptografia, restauração e
verificação foi **136,21 segundos**. A idade do backup na execução foi
**23,74 horas**.

Não foi conectado nem alterado o banco original, e a aplicação não foi
iniciada contra esse banco restaurado. O ensaio demonstra recuperabilidade
daquele backup, mas não mede tempo de decisão humana, reconstrução de toda a
infraestrutura, retomada da aplicação ou failover. Esses limites precisam
permanecer explícitos ao utilizar os valores como referências de RTO e RPO.

## Portal do motoboy: implementação desta etapa

As seguintes mudanças estão presentes no código candidato:

- Navegação para entrega e retorno por Google Maps e Waze, com coordenadas
  válidas ou endereço como alternativa. Os links usam HTTPS, solicitam modo
  de moto e deixam o aplicativo de navegação determinar a posição atual.
  O token de acesso ao portal não é incluído nesses links.
- Acesso aos detalhes da viagem a partir da entrega e do histórico, com
  origem, destino, horários e separação entre ida e volta. A tela distingue
  rota prevista de segmentos efetivamente observados por GPS.
- Imagem Mapbox do trajeto, com seleção de origem dos dados e trecho, suporte
  a tema claro/escuro e alternativa textual quando a imagem não carrega. A
  atribuição do mapa é preservada; o `Referer` da imagem contém somente a
  origem, evitando enviar o caminho com o token do portal ao Mapbox.
- Instruções de chegada e confirmação explícita de cada etapa. O GPS não
  confirma chegada, entrega ou retorno automaticamente. Itens, pagamento,
  endereço e contato ficam associados à entrega correspondente.
- Paradas ativas aparecem antes das já relatadas, sem reescrever a sequência
  operacional. Detalhes abertos, filtros e navegação são preservados ao
  atualizar a consulta e ao abrir ou fechar uma viagem.
- Registro de trajeto mediante consentimento próprio, versionado e aceito
  pelo servidor. A localização do aparelho permanece uma escolha separada.
  Desligar o registro interrompe o GPS local imediatamente, inclusive quando
  há falha na confirmação remota; a interface informa a falha de salvamento.
- Proteções contra respostas atrasadas restaurarem um consentimento revogado
  ou reiniciarem a localização depois de o usuário a desligar.

O candidato funcional é `cd80357eb866646100d123c9d00c3073481aa04c`.
A existência de uma tela local ou de uma imagem de rota não comprova uma
viagem realizada por um motoboy. A publicação é verificada separadamente.

Durante a verificação do mapa público, a importação da etapa de endereço
falhou transitoriamente. O arquivo existia (HTTP 200), mas a rejeição ficava
guardada pelo `React.lazy`; o botão de tentar novamente repetia o erro.
Foi corrigida a recuperação por clique, mantendo o App e seu rascunho de
checkout. A nova tentativa só pode carregar o chunk da própria tela, na
mesma origem. Não há nova submissão de pedido ou cobrança. Isso não garante
recuperação de um arquivo removido definitivamente após um deploy.

Também foi corrigida a identificação da versão na tela de falha: o acesso
indireto à variável impedia sua substituição pelo Vite e mostrava “build local”
em produção. O artefato final contém o SHA literal correto.

## Limites do GPS e da distância registrada

O envio de posição é programado em intervalos de **30 segundos**; a
atualização periódica do portal e da viagem usa **60 segundos**. São
intervalos de execução, não garantia de chegada de dados dentro desse prazo.
O registro depende de consentimento, permissão de localização, rede e página
visível. Trocar para Maps/Waze, bloquear o aparelho ou deixar o navegador em
segundo plano pode interrompê-lo. Não há promessa de rastreamento contínuo em
segundo plano por PWA.

As amostras inválidas, antigas ou com precisão insuficiente são rejeitadas.
Lacunas são representadas como interrupções, sem inventar pontos nem unir
automaticamente todo intervalo sem sinal. O traçado observado expira após
**30 dias** e possui limites de armazenamento. A revogação impede novos
registros; ela não é apresentada como exclusão imediata dos trechos já
armazenados.

A distância observada é informativa e está marcada como
`affectsPay: false`. **A remuneração do motoboy e a cobrança de entrega não
são alteradas por esses quilômetros.** Transformar essa medição em base
financeira exigiria regra de negócio explícita e provas próprias de precisão,
lacunas, múltiplas entregas e contestação.

## Validação do candidato

| Frente                                      | Registro desta revisão                                                                                                                              |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Integração PostgreSQL do backend            | 65/65 casos da rodada principal; depois 28/28 na rodada com a anonimização integral concorrente. A migração transacional foi reaplicada do zero com 10/10 casos. As rodadas se sobrepõem e não devem ser somadas como testes únicos. |
| Testes unitários do backend                 | 601 suítes e 7.928 testes aprovados na rodada final, após a correção da anonimização integral. |
| Loja e portal, parsers, GPS e controller | 833/833 testes no gate que constrói e confere o artefato do candidato, sem skips. Inclui regressões de consentimento, callbacks atrasados, filtros/foco, links hostis e recuperação do checkout. |
| Typecheck, lint e build do candidato        | Typechecks e builds API/menu aprovados. Lint completo API aprovado, baseline sem aumento (162/162 atribuições inseguras legadas; 913 ocorrências totais). Isolamento de tenant, registro de specs, isolamento público e scanner de segredos frontend aprovados. |
| Navegador e Mapbox                          | Fluxo de chegada, código, entrega, retorno e histórico em API simulada isolada. Layouts de 390px e iframe de 320px, claro/escuro; imagem Mapbox real. Domínio público salvo e mapa/pino verificados em produção, sem enviar pedido. |
| Celulares físicos e percurso real           | Pendente. Simulação de navegador/JSDOM não comprova teclado, troca de apps, GPS, bateria ou conexão móvel de aparelhos reais.                       |
| Estorno concluído no PSP                    | Pendente; a tentativa externa documentada recebeu HTTP 500.                                                                                         |
| Recuperação do serviço completo             | Pendente; o restore local de banco não constitui failover.                                                                                          |

## Próximos passos decorrentes das evidências

1. Checks do candidato concluídos. Conferir merge e publicação das novas
   mudanças, incluindo a correção SaaS, pelos registros do PR e da Railway.
2. Mapbox: domínio público incluído e carregamento conferido em produção.
   Manter as restrições de origem; não ampliar o token para qualquer domínio.
3. Executar uma viagem consentida em aparelho físico, com ida, entrega e
   retorno; testar troca para navegação, perda de rede, tela bloqueada e
   revogação. Conferir se as interrupções aparecem sem distância fabricada.
4. Esclarecer o estorno pendente no PSP e concluir a prova de reconciliação
   sem duplicação, mantendo a identidade da operação anterior.
5. Complementar o restore de banco com um exercício isolado de retomada da
   aplicação e medir o tempo total de recuperação do serviço.

As evidências históricas de checkout e integração estão em
[checkout público](../releases/evidence/checkout-publico-2026-09-22.md) e
[integração de 22/09](../audits/integracao-2026-09-22.md). Cada uma deve ser lida
com seu ambiente, data, commit e restrições; nenhuma substitui automaticamente
as provas pendentes listadas acima.
