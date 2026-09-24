# Checkout mobile: recusa, recuperação e conexão lenta

Validação executada em 23/09/2026 (timestamps UTC), no worktree
`C:/Users/Luiz/.codex/worktrees/auditoria-main-20260921/MaWall`, branch
`codex/operacao-producao-20260923`, HEAD
`0fa0374535d722a55a64adacea55c806313c67b4`.

**Resultado: PASS local nos cenários executados. Dispositivo físico, teclado
nativo, Safari/iOS e pagamento externo não foram comprovados nesta frente.**
Nenhuma alteração de tela de checkout/portal foi necessária; nenhuma flag,
configuração de pagamento, baseline, cobrança ou estado produtivo foi alterado.

## Artefato e instrumento

- Node `22.23.2`; Chrome `153.0.8010.53` headless via CDP.
- Build fresco: `tsc -b`, `vite build` e
  `vite build --config vite.courier.config.ts` concluídos com exit 0.
- A execução copia `apps/menu/dist` para um diretório temporário exclusivo e usa
  o servidor real `apps/menu/serve.mjs`. O relatório registra SHA-256 dos arquivos
  copiados. `version.json` deste build local tem `commit: null`; a prova associa
  o HEAD acima e os hashes concretos, sem alegar que esse campo contém um SHA.
- `scripts/check-menu-mobile-operations.mjs` reaproveita os fixtures, SDK
  simulado, campos seguros em iframes de outra origem e sondas do gate existente.
  O transporte simulado aceita um comando e perde sua resposta, ou responde com
  recusa, sem acessar o PSP real. O replay só é aprovado se a chave e o snapshot
  forem os mesmos e se o segundo comando não carregar novamente o cartão.
- Relógio `Date` controlado e intervalos longos suprimidos como no gate original;
  `setTimeout` nativo restaurado para os atrasos e timeouts deste exercício.
  Isso não certifica polling prolongado, background do sistema operacional ou
  reconciliação produtiva.
- O gate original conserva a limpeza de storage como padrão. Somente o novo
  cenário opta por preservar o comando durante reload, com limpeza própria no
  início de cada caso. Não houve alteração dos fixtures/baselines originais.

| Arquivo servido                      | SHA-256                                                            |
| ------------------------------------ | ------------------------------------------------------------------ |
| `assets/index-NhF9P6Rf.js`           | `d47c58c858a40a3acedbe154cedec64cbf45b5f2f34c665104ac2b4d6171c583` |
| `assets/CheckoutScreen-B6hpUk7Z.js`  | `0c637228b460be6d54b0bc5d954c6408f289dd0f146a113d440e2d6683d491be` |
| `assets/CardPaymentForm-DMO_4GmB.js` | `a68cc4527ee9df311f7cfb16783ecc158e8da43d9505075f3ecb60959b5ebb81` |
| `assets/index-B5ViI8jP.css`          | `fc9bf5199d49ba91ac61bd35e3301b6f17e6455c1743bdd2578a0046390c3066` |
| `assets/courier-Dn8hhPw5.js`         | `ef6aefa587943e7c98f7709e523cc9f516db4375b159fd217058ab0d4f62cdce` |
| `assets/courier-CxVGPrQk.css`        | `ed23dfd338a4a007aa50625380434a8803dec2f3ca6419651cabc957fdc73f3f` |

## Matriz operacional executada

Execução: `2026-09-23T02:44:56.256Z` a `02:45:28.209Z`, **4/4 PASS**.
O viewport decide o layout responsivo; CDP usa `mobile: false`, como o gate
existente, para interações determinísticas. Não se trata de hardware móvel.

| Cenário                                        | Layout                                      | Evidência observada                                                                                                                                        | Resultado |
| ---------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| Cartão recusado, troca para Pix                | 320 × 568, claro                            | Recusa visível, nenhuma confirmação falsa, CTA reabilitado, nome/telefone/observação preservados. Troca para Pix termina com código de pagamento pendente. | PASS      |
| Resposta perdida após aceite, verificar pedido | 390 × 844, escuro                           | Aviso de resultado incerto bloqueia novo envio. Verificação manual recupera o pedido pago usando a mesma chave e snapshot, sem repetir cartão.             | PASS      |
| Resposta perdida após aceite, recarregar       | 360 × 800, claro                            | Confirmação nativa `beforeunload` presente; após aceitar o reload, recuperação automática do pedido pago com mesma chave e snapshot, sem repetir cartão.   | PASS      |
| Cartão, conexão lenta e viewport reduzido      | 430 × 800, escuro; altura reduzida para 340 | Campo de e-mail focado e CTA alcançáveis após redução; envio bloqueado enquanto aguarda resposta, sem sucesso antecipado; confirmação após resposta.       | PASS      |

Todos os quatro casos criaram **1 pedido no servidor simulado** e terminaram sem
erros JavaScript. As nove sondas de superfície não encontraram overflow
horizontal, controles cobertos/sem nome, alvos menores que o limite ou campos de
formulário menores que o limite. Isso mede as superfícies percorridas, não todas
as combinações possíveis de conteúdo e dispositivo.

Nos dois casos de resultado incerto, não foram encontrados o token sintético,
PAN sintético ou CPF sintético no `localStorage` do produto. A sessão do fixture
guarda apenas a simulação necessária para representar o servidor entre reloads;
os relatórios removem o payload e gravam hashes da identidade do comando.

| Recuperação | SHA-256 da chave, igual nos dois comandos                          | SHA-256 do snapshot, igual nos dois comandos                       |
| ----------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Manual      | `ee34fefc8511d02a266626aaf51029f488cf258a5b6d7d87a5fef4748184a3a7` | `1b2d6fad7351ec78496db75116a4f8603e49445286a0216c747e91e1159e4293` |
| Reload      | `b703a02cca8cdce8fdeb7ccf206be55ee4201c941d2aad40ade5b44903d70562` | `acd3cd5654d5245ddd6554d67a0e3cd98ef433160a395633f5ddec88bed968da` |

Conexão lenta: assets com 150 ms de latência, 200.000 B/s de download e 75.000 B/s
de upload; respostas da API simulada com atraso real de 850 ms em leituras e
1.800 ms em comandos. Na altura web de 340 px, cabeçalho `0–73,47`, área rolável
`73,47–243,41`, rodapé `243,41–340`; CTA `248,41–308,41`, altura 60 px.
O campo focado e o centro do CTA responderam ao hit-test. Isso exercita o
refluxo do layout quando falta altura, **não abre nem certifica um teclado IME**.

As primeiras tentativas do instrumento encontraram dois problemas de medição,
resolvidos antes da matriz final: o reload aguardava a confirmação nativa do
produto, e uma medição logo após resize antecedia o relayout do navegador. O
harness agora aceita apenas o diálogo `beforeunload` no caso explícito de reload
e aguarda dois frames antes de medir a altura reduzida. Nenhuma proteção do
produto foi removida.

## Regressões existentes verificadas

- **77/77** testes existentes: continuidade/preparação do checkout,
  formulário de cartão, seletor/status de pagamento, recuperação de pedido,
  classificação de falha, transação persistida e tokenização.
- **28/28** testes do gate de navegador: baseline, public-link, performance e INP.
- Gate de navegador original: **4/4 jornadas** em 390 × 844 — Pix, cartão,
  portal do motoboy claro e portal escuro — sem falhas duras ou erros JavaScript.
  Os portais percorreram atribuições, chegada, entrega, retorno e abas Hoje/Posição,
  sem controles cobertos, CTA fora da tela ou alvos destrutivos pequenos.
- PUB-03: **2/2 cenários**. `mobile-320-light`: LCP 196 ms, INP 24 ms, CLS 0;
  `mobile-360-android-slow`: LCP 1.432 ms, INP 32 ms, CLS 0. O primeiro inclui
  checkout com observação fechada/aberta/fechada e tracking; o cenário Android
  lento padrão mede catálogo/configurador. O novo exercício operacional acima
  é que percorre pagamento completo com atrasos de API.
- O cartão conserva a violação CSP inline esperada do dublê antifraude; nenhum
  host de pagamento foi bloqueado. A heurística histórica ainda registra a alça
  de arrastar da sacola como aparência de ação não semântica; o componente tem
  handlers de ponteiro e alternativas de fechar. Baseline não foi relaxada.
- Essas medições locais não são percentis de usuários reais e não atestam
  latência de autorização do banco, Mapbox ou entrega em produção.

## Aparelhos físicos: fronteira ainda aberta

Inspeção somente leitura no Windows: `adb` não encontrado no PATH; `ANDROID_HOME`
e `ANDROID_SDK_ROOT` não definidos; o binário padrão em
`%LOCALAPPDATA%/Android/Sdk/platform-tools/adb.exe` não existe; consulta de
dispositivos PnP por Android/ADB/Samsung/Pixel/MTP/Xiaomi/Motorola sem resultados.
Não foi instalado software nem pareado dispositivo. Isso identifica a ausência
de acesso detectável nesta máquina, não a inexistência de aparelhos do usuário.

Ainda falta executar em Android físico e Safari/iPhone: teclado nativo e seus
botões de avançar, autofill, foco nos três campos seguros, barras do navegador e
safe areas, perda/restauração de rede, suspensão/retomada do app e recuperação.
Recusa real, 3DS e repetição/consulta do comando no backend/PSP continuam provas
financeiras separadas. O roteiro local não autoriza nem cria cobranças reais.

## Reprodução e relatórios

Rodar do diretório `restaurant-os`, com Node 22 no PATH e `CHROME_BIN` apontando
para o Chrome instalado; sem instalar dependências. Construir `apps/menu` com
os três comandos de build acima antes de medir.

```powershell
node scripts/check-menu-mobile-operations.mjs --report=.tmp/mobile-checkout-operational-final-20260923.json
node scripts/check-menu-browser-quality.mjs --include-conditional-online-payment --journey=card-online --journey=pix-online --journey=courier-portal --journey=courier-portal-dark --viewport=mobile --pub03-scenario=mobile-320-light --pub03-scenario=mobile-360-android-slow --report=.tmp/mobile-existing-gate-final-20260923.json
node --test scripts/tests/menu-browser-quality-public-link.test.mjs scripts/tests/menu-browser-quality-performance.test.mjs scripts/tests/menu-browser-quality-inp.test.mjs scripts/tests/menu-browser-quality-baseline.test.mjs
```

Em `apps/menu`:

```powershell
node --test src/checkout-continuity.behavior.test.ts src/checkout-preparation.behavior.test.ts src/card-payment-form.behavior.test.ts src/payment-selector.behavior.test.ts src/payment-status-contract.test.ts src/active-strip-recovery.behavior.test.ts src/state/checkout-failure.test.ts src/state/public-order-transaction.test.ts src/state/card-tokenization.test.ts
```

Relatórios locais preservados em `.tmp` (não versionados):

| Relatório                                         | SHA-256                                                            |
| ------------------------------------------------- | ------------------------------------------------------------------ |
| `mobile-checkout-operational-final-20260923.json` | `cf9a9c0c90c042560d553f074b8568c5f589379d8b5a34d4e2efb50587209ac7` |
| `mobile-existing-gate-final-20260923.json`        | `4126c023db13371029a4e031a753a34cda415c7d2648e55f3a78358ad6d31ec0` |

Logs de testes: `.tmp/mobile-checkout-focused-20260923.log` e
`.tmp/mobile-existing-gate-unit-20260923.log`. Os comandos acima reconstroem a
evidência; hashes de comandos sintéticos e tempos variam entre execuções.
