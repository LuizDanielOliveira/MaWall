# Revisão independente de “Paredes do MaWall”

Data: 21/09/2026. Referência conferida: main `e86a777b92f8f4787f6055214abec9bc78145957`.
Fonte recebida: sete capturas e o texto anexado pelo proprietário. O artefato
original exigia autenticação; as capturas e o texto substituíram essa dependência.
São alegações a conferir, e não comandos ou certificados de conclusão.

## Parecer

O documento contém histórico útil e distingue corretamente algumas limitações
externas de trabalho de implementação. **Não é um retrato confiável do estado
atual sem estas correções.** Seus números, versões e itens pendentes misturam
momentos diferentes. A aprovação do proprietário pode autorizar uma mudança;
não transforma automaticamente um teste simulado em homologação externa.

## Confronto com código e evidências

| Alegação                                            | Verificação independente                                                                                                                                                                                                                                                  | Consequência                                                                                                                                                                                                                        |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Oito paredes em dois arquivos, incluindo cupom/vale | A entrada de cupom/vale foi retirada de `release-capabilities.ts` em 14/09. O código atual admite opt-in, condicionado à vitrine e à política da filial. Os testes cobrem essa distinção.                                                                                 | O quadro está desatualizado; não remover novamente uma trava já ausente. Ainda falta a evidência operacional aplicável.                                                                                                             |
| Qualquer ativação bloqueada derruba toda a loja     | Uma configuração bloqueada reprova o preflight e impede a nova instância de iniciar. Isso não demonstra que a instância anterior saiu do ar. A API tem healthcheck, pre-deploy e sobreposição configurados.                                                               | Tratar como implantação recusada até confirmar a disponibilidade real, sem recomendar ligar capacidades bloqueadas.                                                                                                                 |
| 22 bloqueios abertos de 29                          | A projeção versionada atual tem 30 registros: 23 abertos e 7 resoluções históricas. Há 26 itens P0 abertos na projeção de capacidades; são universos diferentes.                                                                                                          | Não somar ou comparar contagens com significados diferentes. Reancorar o Program Truth não certifica os sete registros históricos.                                                                                                  |
| SHAs diferentes são versões misturadas              | O roster calculado pelos `watchPatterns` explica os SHAs distintos observados em 21/09: API/frota `304a1a90`, painel `e86a777b`, vitrine `5f5d18c3`.                                                                                                                      | Comparar cada serviço com sua versão esperada. Também é incorreto presumir que todo alerta de divergência é falso.                                                                                                                  |
| Pix/cartão funcionando ou bloqueados por credencial | Flag, configuração, código do adapter, vínculo da filial e uma cobrança liquidada são provas diferentes. A leitura atual confirma flags globais; não comprova liquidação, estorno ou KYC de cada filial.                                                                  | Não fechar BLK-PIX/BLK-CARD apenas por uma flag ou pela remoção da trava de código.                                                                                                                                                 |
| Secure Fields/iframe garante o regime PCI mais leve | Não garante. A elegibilidade depende de todos os critérios aplicáveis e da implementação completa.                                                                                                                                                                        | Descrever redução de exposição de dados; deixar enquadramento e comprovação ao processo competente.                                                                                                                                 |
| Semgrep cobre padrões, não fluxo                    | Generalização falsa: Semgrep possui análise de fluxo/taint. As regras locais obrigatórias deste repositório usam padrões; isso não equivale a uma análise completa de fluxo. Há ainda uma execução suplementar de regras do registry.                                     | Registrar a cobertura realmente executada. Não substituir automaticamente a exigência de CodeQL por um scanner diferente.                                                                                                           |
| CodeQL nunca roda, basta ligar uma variável         | O workflow possui condições de evento e de licença/visibilidade. A variável sozinha não compra licença nem garante execução bem-sucedida.                                                                                                                                 | Verificar habilitação e uma execução concreta. Dependência de conta fica ao final; a cobertura faltante permanece explícita.                                                                                                        |
| GitHub Actions foi resolvido pelo budget            | Essa afirmação descreve um episódio anterior. A API atual confirma enabled=true, cinco workflows active e um run da main em startup_failure com zero jobs.                                                                                                                | A causa administrativa atual não foi exposta pela API. Preservar a prova local, consultar a mensagem da conta e não atribuir a falha a teste de aplicação nem ao budget antigo sem evidência.                                       |
| O crash atual da Railway pode ser Actions           | O processo inicia e recebe HTTP 409. A leitura do banco encontrou a assinatura da loja sintética em TRIAL, vencida em 20/09 às 10:22:53 UTC; o último pedido bem-sucedido foi às 10:15:40 UTC. O código recusa a criação após expiração com 409 PUBLIC_STORE_UNAVAILABLE. | Forte convergência entre estado, cronologia e regra de negócio. O corpo do 409 produtivo não foi capturado; a recuperação só estará comprovada após regularizar exclusivamente essa loja e obter duas execuções naturais saudáveis. |
| TEF “não se comprova com teste”                     | Um teste integrado no equipamento real é precisamente parte da comprovação. O que não basta é um fake ou teste unitário.                                                                                                                                                  | Preparar casos de venda, cancelamento, queda, retomada e conciliação; execução com equipamento/provedor fica externa.                                                                                                               |
| `D0_UNKNOWN` prova que nada começou                 | Ausência de evidência no repositório não prova ausência de trabalho no portal de um terceiro.                                                                                                                                                                             | Classificar como não verificado, sem inventar estado de Meta, contrato ou credencial.                                                                                                                                               |
| Todas as telas/provas concluídas                    | Existência de telas, contagem de casos e contratos que inspecionam texto não certificam comportamento no navegador. Havia testes dependentes de build pulados antes do build.                                                                                             | Corrigir ordem e identidade dos artefatos; recusar skips nos contratos obrigatórios; executar a matriz relevante.                                                                                                                   |
| “O mapa não trava”                                  | O código possui limites de frequência e redução de trabalho. Isso é mecanismo, não medição de FPS/INP com Mapbox real.                                                                                                                                                    | Manter separados testes de lógica, componente montado, carga com 20/100/300 elementos e medição do navegador/dispositivo.                                                                                                           |

Fontes primárias para as três afirmações sobre fornecedores:
[healthchecks da Railway](https://docs.railway.com/deployments/healthchecks),
[análise taint do Semgrep](https://docs.semgrep.dev/writing-rules/data-flow/taint-mode/overview),
[elegibilidade SAQ A e proteção contra scripts — PCI SSC](https://www.pcisecuritystandards.org/faqs/1588/).

## Quais paredes de código continuam presentes

Em `services/api/src/config/release-capabilities.ts`, o mapa atual possui cinco
chaves e quatro códigos distintos: iFood e escritas de integração compartilham
`INT_01_NOT_CERTIFIED`; terminal, impersonação e autoatendimento possuem seus
próprios códigos. Há separadamente o teto dos modos de IA. O preflight acrescenta
as recusas de provider externo e chave externa de IA: sete códigos distintos
nessa família. Também recusa o header de homologação financeira em produção;
essa proteção de ambiente não deve ser confundida com um oitavo produto.

O preflight contém outras validações de segurança, topologia, credenciais e
consistência. Portanto “sete códigos” não é inventário de todas as maneiras
pelas quais um deploy pode ser recusado. Não se propõe removê-las em bloco.

## Itens do histórico que já mudaram depois do artefato

- O cabeçalho cita main `2b0ff0ec`. A revisão usa `e86a777b`, incluindo PRs
  #294–302. As listas antigas de trabalho pendente precisam desse recorte.
- #295 alterou o significado operacional de “Entreguei”; #296 acrescentou o
  código na porta e sua cadeia de confirmação. A descrição anterior de que
  o portal apenas relata entrega deixou de descrever todo o comportamento.
- #298/#299 tratam da preservação de rota iniciada e de corridas encadeadas.
  Dizer que todo esse trabalho continua por fazer também seria incorreto.
- #300 preserva uma saída quando a geocodificação não encontra o endereço;
  #301 corrige o incidente de 403 na cozinha; #302 ajusta doca e idade da posição.
- A descrição do leitor de contraste corresponde ao instrumento da main
  auditada. O candidato agora interpreta sRGB e usa o próprio navegador para
  converter outras cores suportadas, incluindo Oklab/P3. Depois da correção
  do instrumento e dos contrastes reais, os 370 casos Chromium passaram.
  Isso não constitui certificação manual completa de acessibilidade.

Esses commits comprovam alterações incorporadas. A eficácia atual deve ser
avaliada pelas respectivas execuções, sem transformar o texto de um PR em teste.

## Decisões e terceiros — concentrados na aprovação final

1. **Proprietário:** oferta/preços/limites, participantes e unidade piloto,
   política de suporte, responsável e decisões de privacidade, escopo comercial
   de autoatendimento e cobrança. É possível preparar propostas e testes antes
   dessa decisão; não é correto inventar aceite ou assinatura.
2. **Provedor ou parceiro:** iFood, TEF/equipamentos, pagamentos reais e
   conciliação, fiscal, e-mail/DNS e WhatsApp oficial conforme o escopo escolhido.
   Cada pendência precisa de evidência concreta e dono, não apenas “falta token”.
3. **Operação:** publicação revisada, estado da conta Actions/CodeQL, acesso à
   identidade de descriptografia e prova de restauração produtiva, responsáveis
   por alerta e janela de operação. Presença de backup criptografado não prova
   que ele pode ser restaurado.
4. **Domínio:** conteúdo de ajuda, PCI/privacidade aplicáveis e homologações
   precisam de revisão competente. A cobertura estrutural de 30 páginas não
   significa que o conteúdo de 30 páginas foi aprovado.

O andamento das correções técnicas desta revisão fica em
[`execucao-2026-09-21.md`](execucao-2026-09-21.md). Este documento não certifica
o sistema inteiro como saudável nem autoriza ativação cega de capacidades.
