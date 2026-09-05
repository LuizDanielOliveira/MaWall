# MaWall — correções da auditoria e fronteira de lançamento

Data: 05/09/2026. Base revisada: `ca7ebbecb6d2670811123f1cfdfaf574a4b23549`.
Este registro descreve alterações propostas no PR, não um deploy, aceite de
produção ou receipt de promoção. O veredito continua **NO_GO** até as provas
operacionais serem coletadas, autenticadas e aceitas no candidato final.
O resultado atualizado das verificações está no
[PR #204](https://github.com/LuizDanielOliveira/MaWall/pull/204); conferir o SHA
de cada execução antes de usá-la como evidência.

## Invariante de produto: dinheiro real

Pix e cartão reais devem funcionar na conta Mercado Pago do restaurante.
Este patch não muda `PUBLIC_PIX_ONLINE`, `PUBLIC_CARD_ONLINE`, credenciais,
vínculo comercial, Railway ou dados financeiros. Não executa cobranças,
estornos nem contestações. Testes locais usam transportes simulados.

O sandbox é somente uma parte da certificação: nunca substitui a prova de
captura, conciliação e devolução reais. Não se provoca uma disputa fictícia,
não se desvincula a conta da loja e não se prejudica o Pix para testar cartão.

## O que foi corrigido no código

| Frente                | Mudança                                                                                                                                                                 | Limite da conclusão                                                                               |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Cartão/3DS            | Uma chamada de criação conserva `three_d_secure_mode: optional`; não há segundo POST removendo 3DS após erro do PSP. Consulta por referência recupera resposta perdida. | Teste de adapter não prova aprovação real ou funcionamento do checkout em produção.               |
| Prova financeira      | Pack v2 separa dinheiro real e cenários controlados; perfil vem de manifesto revisado com digest independente. Pix/cartão são obrigatórios, Point é condicional.        | CLI valida estrutura e vínculos; não autentica fontes remotas nem emite GO.                       |
| 3DS e disputa         | Prova declarada de autenticação deve estar vinculada a evidência do provedor. Disputa e estorno não podem reutilizar a mesma cobrança.                                  | Leitor autenticado e contrato do receipt precisam validar a origem e a política.                  |
| Segurança/SARIF       | Severidade usa resultado explícito, default da regra e, por último, `warning`. Resultado inválido não vira relatório limpo.                                             | Nove achados existentes exigem triagem; contagem não significa nove vulnerabilidades confirmadas. |
| Política de segurança | Documentação passa a refletir CodeQL obrigatório e rejeição de jobs pulados. Semgrep é complementar.                                                                    | Alternativa formal ao CodeQL ainda não foi implementada/aceita.                                   |
| Backup/restore        | Receipt exige restore do backup mais recente entre os três profundamente verificados; posição no array não define recência.                                             | Não houve novo backup ou restore de produção nesta alteração.                                     |
| Chat IA               | Retry pertence à pergunta que falhou; histórico distingue erro/403/vazio e ignora seleções atrasadas; Clipboard/feedback informam falhas.                               | Aceite visual, acessibilidade e Chromium no candidato continuam necessários.                      |
| Configurações         | Rascunho genérico de BranchSettings permanece em memória acima da navegação, isolado por identidade/permissões; há proteção de unload.                                  | Formulários independentes Storefront/Point/Admin não estão abrangidos.                            |

## Verificação local reproduzível

Executar a partir de `restaurant-os/`, com a instalação completa e versões
fixadas do repositório:

```sh
node --test scripts/tests/go-promotion-receipt.test.mjs scripts/tests/payment-live-evidence.test.mjs scripts/tests/semgrep-registry-summary.test.mjs scripts/tests/go-promotion-producer-workflows.test.mjs
node --test scripts/tests/go-promotion-gate.test.mjs scripts/tests/go-promotion-git.test.mjs
node --test apps/web/src/lib/chat-interactions.test.mjs apps/web/src/lib/settings-draft-session.test.mjs apps/web/src/lib/settings-center-contract.test.mjs apps/web/src/lib/ai-chat-ux-contract.test.mjs apps/web/src/lib/catalog-core-parts-contract.test.mjs
pnpm --filter api exec jest --config ./test/jest-unit.json --runInBand --runTestsByPath src/payments/mercadopago-card-risk-signals.spec.ts src/payments/mercadopago-disputa.client.spec.ts
```

Resultado na preparação do patch: 68 testes de evidências/segurança/backup,
26 regressões adicionais do coletor/verificador de promoção,
25 de comportamento/contratos de interface e 42 testes Jest de adapters
passaram, sem skips nessas execuções. Prettier 3.9.6 foi aplicado aos arquivos
alterados. Ambiente local de verificação: Node 24.19.0; a certificação oficial
continua dependendo do CI com as versões fixadas pelo projeto.

Limitações explícitas: snapshot local parcial, sem banco/Prisma/Nest completos.
A suíte `mercadopago-card-environment.spec.ts` não carregou por dependência
ausente (`@nestjs/common`). O typecheck integral e Chromium não foram
certificados localmente. Isso não pode ser anotado como CI verde.

O primeiro CI remoto do PR encontrou um import de tipo sem uso e a exceção
obsoleta de parsing Semgrep do dashboard. O follow-up remove o import sem uso
e substitui consultas de tipo inline por imports **somente de tipo**, sem
antecipar o carregamento dos módulos. A sintaxe foi conferida com Semgrep
1.162.0 e as seis regras originais: zero achados, zero erros de parsing e
100% do arquivo analisado. Não se ampliou a exceção do scanner. Essas
correções ainda precisam da nova execução integral do CI remoto.

Na execução remota inicial `33935710680`, o SHA `40d3987` passou nas 546
suítes/6.945 testes unitários da API. O gate ainda reprovou no lint: duas
asserções de tipo `as never` tornaram-se desnecessárias após completar o
input do teste. Elas também foram removidas, com 42 testes de adapters
reexecutados e aprovados. Não reutilizar essa execução inicial como prova
same-SHA do candidato que contém os follow-ups.

## Retomada após o CI de `6dd645b`

A execução `33936364176` passou em lint/typecheck e, no gate local, nas 546
suítes/6.945 testes da API. A falha nos dois jobs foi o mesmo contrato de
frontend: a regex do botão Salvar não admitia uma quebra de linha inserida
pelo Prettier. A condição de proteção continuava no código. O contrato foi
ajustado para tolerar whitespace e manter obrigatórios o salvamento pendente,
a autoridade do servidor e as regras de validação. Remover qualquer proteção
continua reprovando o teste.

A revisão dessa superfície encontrou ainda uma corrida real: a conclusão de
um PATCH apagava edições feitas depois de seu envio. A confirmação agora
remove apenas os valores enviados que continuam iguais, preserva novas
edições e não recria um rascunho descartado. O estado de mutação compartilhado
impede outro PATCH enquanto o anterior continua pendente, inclusive depois
de navegar. Respostas de um token/escopo antigo não injetam dados no cache
atual nem exibem mensagens de sucesso/erro em outro contexto.

O cofre de credenciais passou a declarar `authTagLength: TAG_BYTES` (16 bytes)
na cifragem e decifragem AES-GCM. Os envelopes já continham tags desse tamanho;
não houve migração nem troca de chave. A regressão inclui referências legadas
seladas e vinculadas a escopo, em chave atual e anterior, além de tags curtas
com ciphertext longo. Isso é endurecimento da implementação, não alegação
de vazamento anterior. Ver a
[triagem de segurança](../releases/evidence/semgrep-triage-2026-09-05.md).

Provas locais adicionais desta retomada: 27/27 testes de rascunho/contratos
de configurações/UI-01 e 12/12 testes Jest do cofre, com lint focado e
Prettier. O novo candidato ainda deve concluir o CI integral e Chromium.
Esses testes não alteram o veredito de lançamento nem substituem a
certificação financeira real.

## Verificação seguinte: relógio do fixture de agendamento

Na execução de CI `33938640629`, o follow-up `43a3f6e` passou em lint,
typecheck e nos contratos da interface (1.631 aprovados, um skip preexistente).
A suíte do cardápio revelou um fixture que misturava o relógio real na
criação do pedido com uma confirmação fixa de agosto. A janela calculada
acabava anterior à criação, e o validador corretamente podava o registro.
O teste passa a usar o mesmo relógio injetado em criação e confirmação;
as regras de retenção, validação e privacidade continuam intactas.
Os nove testes de agendamento passaram com o relógio normal e com
`Date.now()` avançado para 01/01/2030 em um preload temporário.
Também foi corrigido o comentário de `challengeRequested`: suporte a 3DS
na requisição não comprova desafio executado nem autenticação do titular.

O scan registry desse SHA terminou com oito achados (um `error`, sete
`warning`), contra nove no anterior. Isso não constitui aceite de risco nem
dispensa dos jobs CodeQL/ZAP, que continuaram pulados.

## Compatibilidade: pack financeiro não é receipt

`check:payment-live-evidence` passa a exigir schema v2 e parâmetros externos
de candidato, filial, perfil, manifesto e digest. O pack v1 falha fechado;
não basta trocar seu número de versão. Ver [mercadopago-go.md](mercadopago-go.md).

O receipt assinado principal conserva seu contrato próprio e recusa sandbox.
Logo, o pack v2 misto **não pode ser enviado diretamente como receipt** nem
usado para contornar essa recusa. Antes da promoção é necessário revisar,
implementar e testar a separação formal entre duas classes de evidência:

1. Dinheiro real: conta comercial, ambiente production, Pix e cartão reais,
   captura e estorno conferidos em fontes autoritativas.
2. Certificação controlada: filial/conta/ambiente explicitamente distintos,
   cenários determinísticos de 3DS e falhas permitidos pelo provedor.

O coletor deve verificar o manifesto no git tree candidato, a origem remota
de cada comprovante, valores e identidades. Não remover globalmente a recusa
de `SANDBOX`, não relaxar `production` na evidência financeira e não aceitar
um booleano escrito pelo próprio produtor como certificação.

## Caminho restante, na ordem de execução

1. **Validar o PR.** Revisão de código, lint/typecheck/build e CI integral.
   O marcador `<!-- mawall-full-ci -->` no corpo do PR solicita os oito shards
   Chromium e agregado exigido. Se faltar job ou houver erro, corrigir e
   executar de novo; não reaproveitar evidência de outro SHA como same-SHA.
2. **Concluir os contratos ainda não implementados.** Separação assinada das
   provas controladas/reais descrita acima; triagem de segurança; CodeQL real
   ou mudança formal revisada de política com implementação e testes.
3. **Congelar o candidato final.** Em clone completo autenticado, usar o
   projetor existente de Program Truth; revisar fonte e projeções juntas.
   Não editar apenas o Markdown gerado nem inventar um SHA para o snapshot.
   O workflow de promoção deve validar os bytes no git tree final. Ver
   [go-promotion.md](go-promotion.md).
4. **CI e segurança do candidato.** Confirmar core, banco, integrações,
   isolamento de tenant, loja beta/online, oito shards e agregado do painel.
   Confirmar CodeQL, scans, dependências, SBOM e ZAP; registrar triagem/aceites
   com responsável e validade quando a política admitir.
5. **Identidade de produção.** Captura autenticada de SHA esperado por
   serviço, imagem, schema head e fingerprints. Diferenças permitidas por
   roster/path filters exigem prova, não suposição. Confirmar migrations
   realmente aplicadas; 243 na base não prova o banco implantado.
6. **Recuperação atual.** Três backups consecutivos verificados no schema
   atual; restore do mais recente com sentinelas e comparação financeira;
   rollback de aplicação/serviços e RTO medido. Tempo de restore isolado não
   equivale a tempo de recuperação da frota.
7. **Proteções operacionais.** Canário de dois tenants e prova de
   `TENANT_GUARD_MODE=enforce`; watchdog, alerta e recebimento humano;
   evidência da execução de reconcile, refund e DLQ. Reconcile já usa default
   `auto`: ausência da string literal `true` não demonstra job desligado.
8. **Cerimônia financeira autorizada.** Definir comprador autorizado, valor,
   limite financeiro, janela, conciliação e estorno; executar Pix e cartão
   reais na conta correta. Separar os cenários de falha/3DS conforme o
   runbook, sem manipular consumidores, falsificar disputa ou desligar Pix.
9. **Integrações e campo.** Fechar homologações e configuração operacional
   de iFood/Sinapse conforme escopo aprovado, além de aceite do link público,
   suporte, autoatendimento, IA e ensaio FIELD. Não ligar flags com bloqueios
   de inicialização ainda presentes: isso pode derrubar a API.
10. **Promoção.** Executar `release:preflight`, `release:verify` e cerimônia
    assinada com trust roots/aprovações válidas. Só o conjunto de provas aceito
    pode alterar o veredito; merge, deploy ou teste unitário não são GO.

Este documento é um registro de implementação complementar, não substitui os
runbooks especializados nem a fonte canônica de Program Truth. Nenhum gate
operacional é encerrado apenas porque o instrumento que o verifica foi corrigido.
