# Recuperação de telas que falham ao carregar — 23/09/2026

## Problema e mudança

Quando um carregador assíncrono rejeitava antes do primeiro commit, o wrapper
`retryableLazyComponent` descartava o payload rejeitado na próxima montagem.
Cada tentativa do React encontrava outra promessa pendente. A tela permanecia
em “Preparando esta área...” sem entregar a falha ao Error Boundary.

O wrapper agora conserva o payload rejeitado até uma tentativa explícita.
O botão da tela de erro e a mudança de `resetKey` liberam somente o carregador
que originou aquela falha. Uma nova falha volta à tela de erro; um carregamento
resolvido continua compartilhado entre remontagens.

Um envelope de erro por carregador preserva a causa e a classificação original,
permite rejeições primitivas e evita que dois carregadores que receberam o mesmo
objeto `Error` interfiram entre si. O registro usa `WeakMap`; um reset atrasado
não invalida um carregamento mais recente. O diagnóstico exibido continua
sanitizado.

Esse comportamento segue o contrato de
[React.lazy](https://react.dev/reference/react/lazy#parameters): a rejeição da
promessa deve chegar ao Error Boundary mais próximo.

## Prova reproduzível

Node 22.23.2, React 19.2.7 e JSDOM 26.1.0. O novo teste monta a árvore real,
controla a rejeição da promessa e verifica o resultado no DOM, sem sleeps.

- Antes: a regressão falhou com duas cargas e o fallback ainda visível.
- Depois: 20/20 testes focados passaram, inclusive nas fontes integradas.
- Typecheck e lint completos do painel passaram após a aplicação da mudança.
- Cobertura: StrictMode, clique para recuperar, falha persistente, reset de rota,
  retry delegado, primitivas, erro compartilhado entre fontes, remontagem após
  sucesso, exceção síncrona, reset atrasado e orçamento existente de reload.

Comando no diretório `apps/web`, usando o Node fixado do projeto:

```text
node --test src/lib/retryable-lazy.test.mjs src/lib/retryable-lazy.behavior.test.mjs src/lib/safe-error-boundary.behavior.test.mjs
```

A reprodução anterior e os hashes da proposta estão no recibo local
`.tmp/retryable-lazy-proposal/receipt.json`; o teste sobre as fontes aplicadas
está em `.tmp/lazy-final-focused-20260923.log`. Esses registros focados não
substituem o recibo de `release:verify` do SHA final.

## Limites da observação de produção

Uma aba autenticada manteve o entry antigo `index-CjGqYtS2.js`, enquanto o
servidor publicou `index-7L6vXOdk.js`. O chunk antigo de integrações respondeu
404. O diagnóstico HTTP dos 84 recursos do precache atual foi saudável, mas
não identificou qual controlador ou camada de cache forneceu o HTML da aba.

Esta mudança corrige o loop de rejeição reproduzido. Não altera a estratégia
de cache, não apaga sessão e não comprova atualização automática do service
worker de uma aba antiga. O ramo existente de bundle desatualizado conserva
o orçamento de uma recarga e o aviso após esgotá-lo. A validação física de
perda de conexão no iPhone permanece adiada pelo titular.

## Recibos e promoção

As URLs do preflight local de recuperação e de seus testes passaram a receber
senhas efêmeras geradas em memória. Nenhuma senha fica no literal versionado;
as recusas de host, usuário, banco, query e fragmento foram mantidas e a recusa
de URL sem senha ganhou um caso explícito. Os 13 testes focados e a varredura
oficial de credenciais passaram, sem alteração no scanner ou em sua allowlist.

O candidato anterior `6c05d585` concluiu 50 fases e reprovou na fase 51,
`fixture-secret-scan`. Seu recibo permanece `NO_GO`, sem reescrita para PASS.
Os testes Chromium desse candidato passaram nos 185 casos por tema; todos
os 14 gates de qualidade web, incluindo jornadas e Firefox, passaram.

A validação integral deve ser repetida no novo SHA integrado. Nenhum resultado
local remove por si só as pendências financeiras, de recuperação cloud,
inventário/rollback, prova física ou atestação externa da liberação.
