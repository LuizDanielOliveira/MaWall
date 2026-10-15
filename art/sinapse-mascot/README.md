# Mascote da Sinapse

Projeto-fonte do mascote animado da Sinapse: as camadas recortadas da imagem original, os scripts que
montaram o arquivo no Rive, o roteiro das animações, a demonstração interativa e o contrato com o app.

> **Decisão atual: recriação por código.** Após a entrega com a abertura oficial,
> o usuário pediu recriar a animação e usar a mesma personagem em toda a Sinapse,
> incluindo as respostas da conversa. O app passa a renderizar as cinco camadas
> originais em Canvas 2D, com a coreografia escrita em código. Não carrega Rive,
> WebAssembly nem o `.riv`. O projeto e a exportação do Rive abaixo permanecem
> intactos como histórico de autoria; nenhuma marca foi removida do arquivo.

## Integração nativa atual

- `restaurant-os/apps/web/src/components/brain/SinapseMascot.tsx` controla carga
  sob demanda, visibilidade, preferência por movimento reduzido e modo leve.
- `sinapse-mascot-runtime.ts` desenha as camadas originais e recebe os mesmos sete
  estados funcionais, olhar, hover, aperto e gatilhos pontuais.
- `public/assets/sinapse/native/` contém cópias byte a byte das cinco texturas
  de `layers/riv/`. Suas URLs são versionadas pelo conteúdo no contrato.
- Tela inicial, respostas, menu e busca de navegação mantêm a personagem azul,
  inclusive em falhas de carga e com animações desligadas. Respostas antigas não
  inicializam um renderizador; a resposta ativa acompanha o estado real do chat.
- O renderer e as texturas são opcionais e ficam fora do precache do PWA. A pose
  estática ocupa a mesma geometria, evitando mudança de posição quando carregam.
- O estado `success` continua reservado à confirmação de uma ação pelo servidor.
  A recriação não muda contratos de IA, autorização ou efeitos das ações.

Os dados compactos são gerados pelo script
`restaurant-os/apps/web/scripts/generate-sinapse-native.mjs` a partir do roteiro,
do rig e da paleta originais deste diretório. Execute com Node 22.23.3 e
`--check` para conferir a reprodução sem alterar arquivos. A suíte
`sinapse-mascot-native.behavior.test.mjs` verifica a fidelidade dos canais,
cores, geometria e transições; as capturas visuais complementam esses testes.

Os resultados e limitações da validação desta versão são registrados na entrega
correspondente; as evidências e os custos de Rive abaixo são **históricos**.

## O que tem aqui

| Pasta | Conteúdo |
| --- | --- |
| `original/` | A imagem original, intacta (`.webp` recebido e a conversão sem perda para `.png`). |
| `layers/full/` | As 5 camadas em resolução cheia (1254 px): `lobe-small`, `body`, `lobe-big`, `eye-left`, `eye-right`. |
| `layers/riv/` | As mesmas camadas a 50%, que são as que estão dentro do arquivo Rive. |
| `rive/sinapse-mascot.riv` | Exportação atual (425 KB; 220 KB com gzip), **com a abertura da marca d'água**. |
| `rive/contract.json` | Nomes reais do arquivo: prancheta, View Model, estados, animações, ossos, nós, binds. |
| `rive/ids.json` | Ids dos objetos no documento do Rive (os scripts dependem deles). |
| `rive/project/` | **Fonte editável em disco**: o mesmo arquivo como projeto da CLI do Rive (`scene.rml` + imagens). |
| `scripts/animations.mjs` | **O roteiro**: cada animação escrita como funções do tempo. |
| `scripts/` | Preparação das camadas e construção do arquivo pelo MCP do editor. |
| `demo/` | Demonstração interativa, teste de lógica e a "câmera" quadro a quadro do runtime. |
| `preview/` | Prévia em movimento (runtime) e a imagem parada usada como fallback. |
| `qa/` | Evidências apenas locais, fora do Git: recomposição das camadas, diferenças e pranchas do runtime em `qa/film/`. |

O arquivo editável vive na nuvem do Rive (<https://editor.rive.app/file/untitled/2651850>) e, desde
13/10, também em `rive/project/`, baixado pela CLI oficial (`rive create --from-remote-file`). Esse projeto
abre e compila sozinho (`rive rive/project` mostra a prévia; `--verify` passou sem erros). O backup `.rev`
do editor continua sendo recurso de plano pago.

> **Cuidado com a sincronização.** O Rive Desktop só envia as mudanças para a nuvem quando a janela dele
> está ativa. Depois de uma sessão de edição pelo MCP, clique na janela do Rive e espere um instante antes
> de fechá-la; foi assim que a reescrita das animações chegou à nuvem. `rive push rive/project`
> **sobrescreve** o arquivo da nuvem com o que está em disco — não use como prévia.

## O roteiro

Quem ele é: curioso, esperto, acolhedor. Uma pelúcia com duas saliências no topo. A **maior** é a mão e
o humor dele (acena, aponta, murcha, se ergue); a **menor** é uma antena (dispara quando vem uma ideia,
gira como radar quando ele procura). Sem boca: quem fala são os olhos — eles saltam de um ponto a outro em
vez de deslizar, apertam quando ele comemora, se inclinam quando ele se preocupa, arregalam quando algo o
pega de surpresa.

| Estado | O que ele faz |
| --- | --- |
| **idle** (30 s) | Respira e troca o peso de lado. Entre as partes calmas, cinco cenas: olha para um lado, pisca, olha para o outro; dois pulinhos de alegria; confere a própria saliência maior; cochila, cabeceia, dorme um instante de olhos fechados (respiração lenta, "z z z") e acorda se sacudindo; inclina-se para espiar. |
| **focused** (7 s) | A pessoa está digitando: ele se debruça e lê junto. Os olhos correm a linha da esquerda para a direita, voltam, piscam, próxima linha. Saliências erguidas, atentas. |
| **thinking** (15 s) | Três pensamentos. "Hmm": inclina, olha para cima, um olho aperta, a antena procura. "Calculando": os olhos saltam entre pontos, as saliências fazem gangorra, o corpo marca o compasso. "Espera...": fica imóvel, aperta os olhos — a antena dispara duas vezes, ele se ergue... não. Balança a cabeça e volta. Nunca gira, nunca finge progresso. |
| **searching** (12 s) | Procurando a resposta lá fora: estica-se como um periscópio e varre o horizonte inclinando o corpo; a antena gira como radar, a saliência maior aponta para onde ele olha. Uma olhada dupla, um pulo para ver mais longe. |
| **responding** (8 s) | Fala com o corpo todo, em compasso de meio segundo (forte, fraco, médio, fraco): balança, dá passinhos de lado, a saliência maior gesticula nos tempos fortes, a menor acena. Duas vezes aperta os olhos para dar ênfase; uma vez se aproxima. Não finge sincronia com voz. |
| **success** | No instante: agacha com olhar decidido, dá o maior salto que tem (saliências abertas, olhos arregalados), cai como pelúcia, pula para um lado, para o outro, um último pulinho, e se estufa orgulhoso. Enquanto o app fica em `success`: uma dancinha de vitória. |
| **error** | No instante: um susto (olhos arregalados, saliências baixas como orelhas), um "não" lento com olhar preocupado, uma expiração de olhos quase fechados, e ele se recompõe: ergue-se um pouco, o olhar firma, as saliências sobem. Enquanto o app fica em `error`: inclinado, olhar suave, e a cada poucos segundos um aceno de incentivo. Sem tremor, sem pânico. |

Reações pontuais: **greet** (percebe a pessoa, agacha, pula de alegria, cai como pelúcia e acena três vezes
com a saliência maior), **tap** (amassa como pelúcia, olhos apertados, volta com um pulinho e balança),
**pressed** (fica amassado enquanto o ponteiro segura; solta e salta), **hover** (apruma-se, saliências
erguidas, olhos maiores), **blink**, **celebrate** (a comemoração sem mudar o estado).

### Adereços

Em volta dele há 42 adereços vetoriais, todos no mesmo estilo de adesivo (branco com contorno azul, pontas
redondas; amarelo para os brilhos, cores da marca para o confete). Eles dizem em voz alta o que o corpo já
está dizendo, e **todos descansam com opacidade 0**: só a animação dona de um adereço o mostra, e a mistura
da troca de estado faz a entrada e a saída.

| Onde | Adereço |
| --- | --- |
| **thinking** | Balão de pensamento com três pontinhos quicando, puxado por duas bolhas menores. Encolhe no "espera...", incha com um brilho quando a ideia vem, e some no "não". Acompanha a cabeça. |
| **searching** | Lupa que vai para onde ele olha, passando por cima da cabeça; ondas de radar saindo da antena (presas ao osso da saliência menor). |
| **responding** | Balão de fala: três linhas se escrevem a cada compasso e o balão acena no tempo forte. |
| **success** | No instante: confete (12 peças lançadas de trás dele, com gravidade e giro), brilhos e tracinhos de impacto em cada queda. Enquanto dura: quatro brilhos piscando em volta. |
| **error** | No instante: um "!" salta acima da cabeça. Enquanto dura: uma gota de suor escorre de tempos em tempos. |
| **idle** | "z z z" subindo enquanto ele dorme, tracinhos de susto quando acorda e quando espia, brilhos nos pulinhos. |
| **focused** | Um tracinho de atenção no fim de cada linha lida. |
| **greet / tap / pressed** | Arcos de aceno presos à ponta da saliência maior; tracinhos de impacto no chão. |

O ícone do menu não mostra adereços (a 26 px seriam ruído), com uma exceção: o "!" do susto de erro, que
é da reação compartilhada e aparece ali como um ponto coral (`qa/film/p-sidebar.png`). Eles foram criados por
`scripts/b30-props.mjs` e atuam em `PROPS`, no fim de `scripts/animations.mjs`.

O ícone do menu (`variant = sidebar`) tem o seu próprio conjunto (`sb_*`), exagerado de propósito: a 26 px
um pixel equivale a ~27 unidades da prancheta.

As saliências **não têm keyframes feitos à mão**: são molas amortecidas simuladas a partir do que o corpo
faz (`withLobes` em `scripts/anim-lib.mjs`) — a maior mais pesada e lenta, a menor mais leve e rápida. O
atraso, o chicote e o balanço depois de uma parada saem do próprio movimento; por cima entra só a atuação
(acenar, erguer, murchar).

## Rig

Prancheta `Mascot`, 960 × 960, fundo transparente. O corpo ocupa 573 de largura, centrado em x = 480, com o
chão em y = 905; o resto é espaço para salto, inclinação e adereços. (O rig foi montado num quadro de
800 × 800; só o nó `root` carrega o deslocamento de 80 × 160 para a prancheta atual.)

```
root                        hover: apruma o corpo
└ react                     reações pontuais: salto, aperto, comemoração, susto
  └ pose                    laços de estado: pulinho, passo de lado, inclinação
    └ lean                  inclinação para o ponteiro (data bind)
      ├ spine_base > spine_mid > spine_top           ossos do corpo
      │   spine_mid └ face_mount > face_look > face_attn > face_state > face_react
      │                 └ eyeL/R_look > _state > _blink > imagem do olho
      │   spine_top ├ lobeBig_mount > _look > _attn > _react > lobeBig_a > _tip > lobeBig_b
      │             └ lobeSmall_mount > _look > _attn > _react > lobeSmall_a > _tip > lobeSmall_b
      └ lobe-big, body, lobe-small                   imagens com malha
```

- 7 ossos; 3 malhas em grade presas a eles (corpo 17 × 17 = 289 vértices, cada saliência 9 × 9 = 81).
- Cada fonte de movimento tem o seu nó (`*_look` ponteiro, `*_attn` hover, `*_state`/`pose` estado,
  `*_react`/`*_tip` reações, `*_blink` piscadas), então as quatro camadas da máquina de estados se somam
  em vez de disputar a mesma propriedade.

## Contrato com o app

State Machine `Mascot`, View Model `SinapseMascot` (instância padrão `Instance`).

| Propriedade | Tipo | Inicial | O que faz |
| --- | --- | --- | --- |
| `status` | enum `SinapseStatus`: `idle`, `focused`, `thinking`, `searching`, `responding`, `success`, `error` | `idle` | Estado real do app. Escolhe o laço do corpo; `success` e `error` também disparam a reação, uma vez. |
| `variant` | enum `SinapseVariant`: `hero`, `sidebar` | `hero` | `sidebar` usa o conjunto compacto (`sb_*`), que não sai da caixa do ícone. |
| `lookX`, `lookY` | número, −1 a 1 | 0 | Direção do ponteiro. Inclina o corpo (4°), desloca os olhos e leva as saliências com atraso. |
| `hovered` | booleano | `false` | Ponteiro por perto. Ignorado em `thinking`, `searching` e `responding`. |
| `pressed` | booleano | `false` | Aperta e segura; ao soltar, volta com mola. |
| `motionIntensity` | número, 0 a 1 | 1 | Multiplica o movimento que segue o ponteiro. **Não** escala as animações com keyframes; para menos movimento use `variant = sidebar` ou `reducedMotion`. |
| `reducedMotion` | booleano | `false` | Pose neutra, sem movimento contínuo, sem piscadas e sem reações. |

Gatilhos: `greet` (só `hero`), `blink`, `tap`, `celebrate` (recusado enquanto `status = error`).

Camadas da máquina de estados (30 estados, 61 transições):

- **status** — `idle`, `focused`, `thinking`, `searching`, `responding`, `success`, `error`, `still`,
  `sb_idle`, `sb_thinking`, `sb_searching`, `sb_responding`.
- **attention** — `attn_rest`, `attn_hover`.
- **reactions** — `react_rest`, `greet`, `tap`, `press_in`, `press_out`, `celebrate`, `sb_celebrate`,
  `err_gesture`, mais duas esperas (`ok_wait`, `err_wait`) que seguram a reação até o app sair de
  `success`/`error`, para ela não se repetir sozinha.
- **blink** — `blink_auto` (laço de 19 s, intervalos de 3,8 a 6 s e uma piscada dupla), `sb_blink_auto`,
  `blink_once`, `blink_slow` (no erro, na hora da expiração), `blink_err`, `blink_rest`.

Regras embutidas no arquivo:

- O estado do app vence os gestos decorativos: hover não tira de `thinking`; clique não comemora.
- Falha nunca comemora; uma comemoração é cortada se o `status` virar `error`.
- Uma reação em andamento ignora novos cliques (não enfileira).
- Enquanto `status` fica em `success` ou `error`, `tap` e `pressed` são ignorados.
- O runtime informa o estado pelo nome da animação: `ok_wait` e `err_wait` aparecem como `react_rest`, e
  `blink_err` como `blink_auto`.

As 27 animações e suas durações estão em `rive/contract.json` (13.747 keyframes no total, adereços incluídos).

## Demonstração e testes

```bash
npm install
node serve.mjs
```

- `http://127.0.0.1:8791/` — os dois mascotes juntos (centro e ícone do menu), todos os estados e gatilhos,
  cenários do chat, fundo claro, escuro e transparente, tamanhos, falha de carga, pausa. Com o arquivo
  atual, espere a abertura da marca do Rive passar.
- `http://127.0.0.1:8791/demo/logic-test.html` — 21 cenários da máquina de estados (`?rt=canvas` troca
  para o runtime completo).
- `http://127.0.0.1:8791/demo/film.html` — a câmera: `await film({...})` no console desenha uma prancha
  quadro a quadro com o runtime real. Com `node scripts/film-server.mjs` rodando, as pranchas são gravadas
  em `qa/film/`.

O que foi verificado e como:

| Verificação | Resultado | Como |
| --- | --- | --- |
| Camadas recompostas = original | ✅ média 0,20 em 255; 621 px (0,07%) acima de 24, numa linha de ~3 px | `scripts/prep-layers.mjs` |
| Pose neutra no Rive = original | ✅ média 3,9 em 255 (compressão da textura) | captura do editor |
| Malha e nós novos não alteram a pose neutra | ✅ diferença 0 | captura antes e depois |
| Movimento de cada estado, no runtime | ✅ revisto quadro a quadro | `qa/film/*.png` |
| Adereços de cada estado, no runtime | ✅ revistos quadro a quadro | `qa/film/p-*.png` |
| Olhar seguindo o ponteiro, no runtime | ✅ corpo, olhos e saliências com atraso | `qa/film/look-binds.png` |
| Lógica da máquina de estados | ✅ 21/21 no `canvas-lite` 2.44.2 | `demo/logic-test.html` |
| Componente sem `.riv` / exportação marcada não aprovada | ✅ fica na imagem parada | testes de contrato e comportamento |
| Tela real da Sinapse com o mascote ligado | ⛔ não aberta | fica atrás do login |

Ressalvas:

- A câmera e o teste de lógica usam a API de baixo nível do runtime (`advance` + `draw` por quadro). É o
  mesmo arquivo e o mesmo renderizador, mas esse caminho não passa pela abertura da marca d'água; servem
  para o autor revisar o arquivo, não para publicá-lo.
- As pranchas de `qa/film/` ficam apenas locais, fora do repositório, e mostram o que o runtime desenha, em quadros. Fluidez em tempo real e sensação de ritmo só se
  julgam olhando a demonstração.
- Um defeito que a marca d'água escondia foi corrigido nesta passagem: os binds de rotação estavam em
  graus e o runtime lê radianos (as saliências apareciam dobradas).

## Histórico: integração Rive no MaWall (substituída pelo renderizador nativo)

O app já tem o componente (`restaurant-os/apps/web/src/components/brain/`):

| Arquivo | Papel |
| --- | --- |
| `SinapseMascot.tsx` + `sinapse-mascot.css` | O componente (`variant`, `status`, `intensity`, `interactive`, `greet`, `paused`). |
| `sinapse-mascot-runtime.ts` | Único módulo que importa `@rive-app/canvas` 2.44.2; pedaço sob demanda. |
| `sinapse-mascot-contract.ts` | Tipos, URLs e reexportação da chave `SINAPSE_MASCOT_ENABLED`. |
| `sinapse-mascot-enabled.ts` | A única flag global; módulo sem efeitos para não carregar o contrato pelo menu. |
| `sinapse-mascot-status.ts` | Estado funcional publicado pelo chat e lido pelo ícone do menu. |
| `SinapseNavIcon.tsx` / `SinapseNavMascot.tsx` | Ícone do item `ai` do menu. |

O chat publica o estado real: `focused` ao digitar, `thinking` e `searching` durante o pedido (este último
quando os passos reais indicam busca na web), `responding` ao chegar a resposta, `success` só quando o
servidor confirma uma ação, `error` em falha (cancelar não é erro).

A chave global está **ligada** em `sinapse-mascot-enabled.ts`. A exportação gratuita aprovada foi copiada
sem alteração para o app, e sua abertura oficial é parte da experiência. Para trocar o arquivo:

1. Exportar pelo editor oficial (`node scripts/export.mjs` com o arquivo aberto). Se o objetivo
   for retirar a abertura, o workspace precisa permitir exportação sem splash.
2. Inspecionar sem alterar arquivos: `node scripts/import-runtime-export.mjs rive/sinapse-mascot.riv`.
   O comando rejeita arquivos incorretos e marcas sem aprovação para os mesmos bytes. Isso é uma
   checagem estática; a resposta indica `runtimeValidation: NOT_RUN`.
3. Com a chave global desligada, acrescentar `--install` ao comando para copiar os bytes intactos e
   versionar a URL pelo conteúdo. Ele não compra, assina, publica ou ativa nada.
4. Conferir no app com `localStorage.setItem("ros:sinapse-mascot", "1")` e recarregar: abertura
   completa, centro/menu, estados reais, pausa, movimento reduzido e fallback.
5. Depois da prévia e das verificações da entrega, definir `SINAPSE_MASCOT_ENABLED = true`.

`src/lib/sinapse-mascot-contract.test.mjs` falha se a chave for ligada sem o arquivo, ou se a exportação
marcada não corresponder ao hash aprovado; o runtime também confere esse SHA antes de criar o canvas
animado. O enquadramento de uma exportação com splash permanece inteiro antes e depois da abertura.
Ao trocar a imagem parada depois de publicada, suba também o `?v=` da URL dela.

Histórico de custo medido com `canvas-lite` no build (Vite, 13/10/2026):

| Item | Tamanho | Quando baixa |
| --- | --- | --- |
| Casca do componente + CSS | 4,2 KB (1,8 KB gzip) + 1,0 KB | com o chat da Sinapse |
| Runtime `sinapse-mascot-runtime` | 190 KB (52,7 KB gzip) | só quando o mascote pode animar; fora do precache do PWA |
| `rive.wasm` | 754 KB (311 KB gzip, 244 KB brotli) | idem |
| `sinapse-mascot.riv` | 425 KB (220 KB gzip, 196 KB brotli) | idem |
| Imagem parada | 26,7 KB | sempre (é o fallback) |
| JS de entrada do app | +0,22 KiB (164,71 de 165 KiB) | — |

O orçamento do JS de entrada já estava em 164,49 de 165 KiB antes desta mudança; sobram 0,29 KiB.

### Histórico: integração com a main na entrega Agency #443 em 14/10/2026

Os números acima pertencem ao checkout de autoria de 13/10. O build combinado,
com Node 22.23.3 e pnpm 11.26.0, mediu entrada de **163,09/165 KiB gzip**,
maior rota lazy de **57,06/70 KiB gzip** e rota de entregas de
**399,55/400 KiB** no orçamento de transferência (brotli e cabeçalhos, 119 respostas).
O runtime Rive tem 195.006 bytes, permanece sob demanda e fora do precache.
Nenhum orçamento ou baseline foi aumentado.

Na entrega #443, sem override, a esfera, seu olhar e o ícone do #442 permaneceram. Com
`ros:sinapse-mascot=1`, a ausência do `.riv` público mantém a imagem parada;
um arquivo marcado também é recusado. A animação atual pode ser conferida na
demo, onde a marca d'água é esperada. A integração também acompanha frases
recebidas por streaming e limpa reações ao cancelar ou trocar de conversa.

Na continuação de 14/10, o usuário aprovou a abertura oficial e a flag foi ligada para
o candidato seguinte. O arquivo público tem exatamente o SHA aprovado, sem transformação.
Uma comparação visual no navegador mostrou que `canvas-lite` 2.44.2 desenhava um quadrado
preto durante a abertura, inclusive dimensionando o canvas antes da criação. O runtime
completo `@rive-app/canvas` 2.44.2 exibiu a marca branca RIVE e depois o mascote. Por isso,
o app e a demonstração interativa usam o runtime completo, pela API oficial de alto nível.
Os WASMs desse pacote medem 2.057.365 bytes (principal) e 2.081.621 bytes (fallback),
antes da compressão HTTP; são alternativas de compatibilidade, servidas pelo próprio app.
O JS, os WASMs e o `.riv` continuam fora do precache. Os números de build acima são
históricos e não representam o tamanho final deste candidato.
Os 32 testes focados de mascote e PWA passaram com a flag ligada e o runtime completo,
incluindo rejeição de outro arquivo marcado,
cancelamento de carga, pausa, modo leve, movimento reduzido e saudação única por montagem.
A validação visual e a publicação desse candidato têm seus próprios recibos de entrega;
esses testes não afirmam prova em aparelhos físicos ou sessão autenticada de produção.

## Refazer ou alterar

Os scripts falam com o Rive Desktop pelo MCP local (`http://127.0.0.1:9791/mcp`), com o arquivo aberto.
Ordem em que foram usados: `b01-assets` → `b02-rig` → `b03-place` → `b04-mesh` → `b05-viewmodel` →
`b07-assets-png` → `b08-layers` → `b08b-pose` → `b09-binds-rad` → `b10-animations` →
`b20-statemachine` → `b21-searching` → `b30-props` → `b31-props-rest` → `b32-open-paths` → `export`.

- **Mudar uma animação**: edite `scripts/animations.mjs`, rode `node scripts/b10-animations.mjs <nome>`
  (regrava só aquela) e `node scripts/export.mjs`; depois filme com `demo/film.html`.
- `b03-place` devolve o rig à pose de repouso; pode ser rodado a qualquer hora.
- Os scripts que criam objetos (`b02`, `b04`, `b05`, `b08`, `b08b`, `b09`, `b20`, `b21`, `b30`) rodam uma vez só.
- **Adereços**: depois de mover ou criar um adereço no editor, rode `node scripts/b31-props-rest.mjs`
  (relê as posições de repouso que as animações usam como base). O editor **fecha todo caminho que cria**:
  traços que devem ficar abertos (z, arcos, tracinhos) passam por `node scripts/b32-open-paths.mjs`.
- `node scripts/still.mjs` refaz a imagem parada (e a cópia do app; suba o `?v=` em
  `sinapse-mascot-contract.ts`); `node scripts/contract.mjs` atualiza `rive/contract.json`.
- Limites do MCP desta versão (servidor 0.6): não cria ossos (o primeiro foi desenhado pela ferramenta Bone
  e os outros são cópias), não cria estados de mistura, não simula propriedades enum, não aplica data binds
  na captura, e `generateMesh` sobre uma malha existente a subdivide em vez de refazê-la.
- A **CLI do Rive** (1.5.1, em `~/.rive`, logada na conta `mawall`) baixa o arquivo como projeto RML e
  publica com `--publish`. Testado em 13/10 com o projeto vinculado ao arquivo: a CLI respondeu
  `watermarked` — no plano gratuito ela também marca o `.riv`. Não é um atalho para a exportação.
  `rive logout` encerra a sessão.
- `scripts/lib.mjs` usa o `sharp` instalado no monorepo (`restaurant-os/node_modules/.pnpm`).
