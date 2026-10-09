# MaWall — cozinha, revisão de acabamento e 60 fps

Revisão solicitada pelo usuário em 07/10/2026: máximo detalhe visual e 60 fps,
aceitando mais tempo de renderização e arquivos maiores. A base de 30 fps
continua preservada em `../login-motion-kitchen/`; o trabalho do Mac permanece
em `../login-motion-v3/`.

## Direção e prioridades

Mantém o roteiro mais recente: cozinha parisiense original ao entardecer,
câmera fixa, oito segundos, sem pessoas, animais, texto, marca ou interface no
vídeo. Comida, utensílios, pratos e móveis ficam imóveis. Somente vapor, chama,
cortina e reflexos do fogo se movem. Marca e texto oficiais pertencem ao HTML.

Esta revisão trabalha as formas e a leitura dos objetos: legumes assentados e
menos uniformes, colher côncava, tecido com bainhas e gravidade, azulejo artesanal,
janela com profundidade, chama afilada apoiada e vapor delicado livre de obstáculos.
Os materiais recebem microestrutura em escala coerente e variações sutis de cor e
aspereza. A iluminação deve conduzir primeiro ao prato e depois à panela.

A riqueza da cena precisa continuar legível nos recortes do login. Mais objetos,
mais samples e mais fps, isoladamente, não são critérios de aprovação artística.

## Parâmetros de entrega

- Blender 4.5.14 LTS, arquivo nativo e materiais procedurais portáveis.
- Master: 2048 × 2048, Cycles com até 256 samples, adaptive threshold 0,015.
- Oito segundos a 60 fps: quadros 1–480; 481 é o endpoint exclusivo da emenda.
- Desktop: H.264 Main, 1440 × 1440, 60 fps, orçamento de 9 MB.
- Mobile: H.264 Main, 720 × 480, 60 fps, orçamento de 3 MB.
- Posters obtidos do primeiro quadro do respectivo vídeo decodificado.
- Imagem estática para movimento reduzido, economia de dados e modo leve.

A exportação usa pixels quadrados (SAR 1:1) e identifica matriz, primárias e
transferência BT.709 em faixa limitada. O exportador confere essas propriedades
no primeiro quadro realmente decodificado, além de decodificar a sequência
inteira e medir sua fidelidade. Os flags do codec sozinhos deixavam primárias e
transferência indefinidas nesta versão do FFmpeg; `setparams` corrigiu a
identificação, com pixels YUV e RGB idênticos nos probes de um quadro.

O perfil de 60 fps usa quantização constante, com I/P/B uniformes: CQP 6 no
desktop e CQP 4 no mobile. Na sequência completa da V2, CRF 12 e até CRFs menores
deixavam um salto de textura entre o fim do GOP e o primeiro I-frame. A análise
dos PNGs confirmou a continuidade original; a mudança vinha da compressão.
Os perfis escolhidos passaram no mesmo diagnóstico sem afrouxar os critérios.
Dois threads de encoding mantêm as decisões de codec reproduzíveis.

Os limites de download foram ampliados de 6/1,4 MB para 9/3 MB, seguindo a
escolha explícita de mais detalhe e 60 fps com arquivos maiores. Posters leves,
carregamento posterior ao formulário, pausa em segundo plano e modo estático
para economia continuam importantes. Não há crossfade, interpolação por IA,
duplicação do endpoint ou redução automática da fidelidade para caber no limite.

O valor máximo de samples é um limite técnico, não uma garantia de qualidade.
A aprovação depende de quadros renderizados, revisão do loop, validação de
geometria/movimento e testes reais do frontend nesta máquina.

## Continuidade no Blender 4.5.14

O projeto editável se chama `mawall-login-kitchen-v2-blender45.blend`. Ele usa
geometria, materiais procedurais, shape keys e keyframes nativos. Não depende de
texturas, fontes, simulações em cache ou execução de Python para abrir e tocar
a animação. O destino de render é relativo (`//frames/frame_`). Os scripts de
automação abaixo precisam do repositório completo.

Execute da raiz do repositório, substituindo `blender`, `node` e o FFmpeg pelos
executáveis do computador. Para continuar um arquivo editado manualmente,
renderize esse arquivo diretamente: o construtor `build.py` gera uma cena nova.

```sh
blender --background --disable-autoexec art/login-motion-kitchen-v2/mawall-login-kitchen-v2-blender45.blend --python-exit-code 1 --python art/login-motion-kitchen-v2/scripts/validate.py -- --out art/login-motion-kitchen-v2/review/validation-report.json
blender --background --disable-autoexec art/login-motion-kitchen-v2/mawall-login-kitchen-v2-blender45.blend --python-exit-code 1 --python restaurant-os/scripts/design/render-login-motion.py -- --review --gpu-denoise
blender --background --disable-autoexec art/login-motion-kitchen-v2/mawall-login-kitchen-v2-blender45.blend --python-exit-code 1 --python restaurant-os/scripts/design/render-login-motion.py -- --gpu-denoise
node restaurant-os/scripts/design/encode-login-motion.mjs --work ../art/login-motion-kitchen-v2 --validation review/validation-report.json --ffmpeg CAMINHO_DO_FFMPEG
```

A revisão renderiza os quadros 1, 121 e 301, correspondentes a 0, 2 e 5 segundos.
A renderização integral sobrescreve os 480 PNGs. O helper escolhe uma GPU
disponível no processo, mantém OpenImageDenoise em qualidade alta e só ativa o
denoising na GPU quando suportado; há fallback CPU. Não salva preferências
globais nem modifica o `.blend`.

O exportador exige validação aprovada e render completo vinculados ao SHA do
arquivo atual. Após editar o `.blend`, valide e renderize novamente. O relatório
antigo continua válido apenas enquanto o arquivo permanecer idêntico.
`--work` relativo parte de `restaurant-os/`; `--validation` relativo parte de
`--work`. A exportação prepara os quatro assets e `login-motion-assets.ts` em
`encoded/` para revisão. Depois da aprovação, copie os quatro arquivos de mídia
para `restaurant-os/apps/web/public/assets/brand/` e o módulo TypeScript para
`restaurant-os/apps/web/src/auth/`, juntos. O módulo contém as dimensões e URLs
com versão derivada dos bytes de cada arquivo; isso evita reutilizar o vídeo ou
poster antigo no cache imutável após trocar a cena ou a compressão. O componente
não precisa buscar um manifesto pela rede.

Para reconstruir pelos scripts, use uma pasta nova:

```sh
blender --background --factory-startup --python-exit-code 1 --python art/login-motion-kitchen-v2/scripts/build.py -- --output-dir restaurant-os/.local/dev/design/login-motion-kitchen-v2-rebuilt --resolution 2048 --samples 256 --review
```

Antes da sequência completa, confira os quadros e execute o validador sobre o
arquivo reconstruído. O script `check-loop-continuity.mjs` complementa a análise
com diferenças RGB do vídeo final, sem substituir a revisão visual. O teste de
navegador fica em `restaurant-os/scripts/design/check-login-motion.mjs`.

## Estado

O master congelado contém 675 objetos e foi copiado, sem alteração, para esta
pasta. SHA-256: `21d2a2369d1ad8438a80c0cfbe173bfec461433a37b7b7f6eb5914333b8ec4a0`.
Tamanho do `.blend`: 20.704.215 bytes. Foi renderizado nos quadros 1, 121 e 301
em 2048 pixels. Tempos de revisão: 20,932 / 19,223 / 19,106 segundos.

A auditoria passou nas 1.920 amostras em 252,062 segundos: matrizes e malhas
estáticas sem deslocamento, estados da emenda idênticos e diferença máxima de
velocidade numérica de 9,22 × 10⁻⁶ por quadro. Foram verificados 11.303 envelopes
de vapor ativos, 124.800 pontos presos da cortina, 23.040 bases de chama e
3.686.995 pares com obstáculos explicitamente marcados. Isso não é uma
certificação geral de todas as colisões ou da aparência do vídeo comprimido.

A sequência integral de 480 quadros terminou em 9.222,341 segundos (cerca de
2h34), mantendo o SHA do `.blend`. A reabertura em 4.5.14, com execução automática
desabilitada, confirmou ausência de bibliotecas vinculadas, arquivos externos
desempacotados, drivers e módulos de texto automáticos. O script de conferência
está em `review/check-portability.py`; ele somente lê a cena e grava seu recibo.

Esta versão de oito segundos foi instalada e validada localmente; foi
substituída pela [revisão de dez segundos](../login-motion-kitchen-v3/README.md).
Os recibos e números abaixo pertencem à V2 preservada:

| Arquivo | Resolução | Bytes | SSIM com os renders |
| --- | --- | ---: | ---: |
| `login-motion.mp4` | 1440 × 1440 | 7.906.112 | 0,998259 |
| `login-motion-mobile.mp4` | 720 × 480 | 2.636.248 | 0,999149 |
| `login-motion-poster.webp` | 1440 × 1440 | 137.010 | — |
| `login-motion-poster-720w.webp` | 720 × 480 | 47.474 | — |

Cada MP4 decodificou os 480 quadros, tem oito segundos, faststart, pixels
quadrados e metadados BT.709 conferidos no quadro decodificado. Ambos passaram
no diagnóstico de emenda, incluindo vapor, chama e cortina, com os critérios
originais. Os comparativos de codec ficam em `review/`; os estudos anteriores e
PNGs completos continuam no diretório local de trabalho.

Os **21/21 cenários de navegador** passaram sobre essa mídia final em 08/10/2026,
sem exceções. O [recibo completo](review/browser/browser-report.json) e oito
capturas originais estão preservados em `review/browser/`: desktop 1920, mobile
390 e 320, compacto 821 e quadros apresentados aos 2 e 5 segundos em desktop e
mobile. As cópias foram conferidas por SHA-256. Os testes anteriores da base de
30 fps continuam preservados separadamente.

As sete medições de reprodução no Windows/Chromium, após aquecimento, observaram
59,998–60,001 fps no compositor e 150 ou 151 frames em janelas de 2,5 segundos,
sem frames perdidos ou corrompidos. Isso inclui DPR 2 com CPU limitada a 4×,
um perfil artificial de esforço. Loop nativo, controles por teclado, pausa e
retomada por troca real de aba, teclado mobile, fallback de vídeo inválido e
políticas de poster estático sem download de MP4 passaram. As quatro URLs com
versão, SHA-256 e tamanhos coincidiram com os arquivos instalados e o recibo do
exportador. Os recortes preencheram os painéis e mantiveram os centros do prato
e da panela visíveis, sem deslocamento entre poster e vídeo.

A comparação de cor em resolução nativa entre poster e primeiro quadro teve
delta RGB médio de 1,531 no desktop e 1,790 no mobile, abaixo do limite original
de 4/255. O movimento local de vapor, chama e cortina passou nos limites
originais. Os contrastes medidos foram 16,13:1 no formulário e pelo menos 6,61:1
no controle, inclusive sobre uma região clara. As capturas foram inspecionadas
para composição e legibilidade.

Os cenários com identificação de Mac usam hints emulados no Chromium do
Windows; não certificam hardware Mac, Safari ou dispositivos móveis físicos.
O teste de teclado usa `visualViewport` sintético. Não houve autenticação de
conta real nem alteração de banco de dados: as APIs foram interceptadas com
respostas de sessão não autenticada. O Chromium isolado foi encerrado ao final,
preservando o navegador do usuário.

O build final do frontend passou com Node 22.23.3 e pnpm 11.26.0. Os nove
testes focados do componente e da preservação da imagem V5 passaram com a mídia
final instalada. O orçamento de bundles também passou sem ampliar seus limites:
entrada de 164,70 KiB gzip / teto de 165 KiB e CSS global de 64,70 KiB / 70 KiB.
Logs dessas verificações ficam em `review/`.

O arquivo desta pasta também foi aberto na interface do Blender 4.5.14 neste
Windows. A prévia renderizada foi conferida sem salvar alterações no master;
a sessão preexistente do Blender 5.2 foi preservada. O acabamento final deve ser
avaliado no MP4 ou nos PNGs, pois a prévia interativa usa sua própria amostragem.

Esta produção é local. Nada desta revisão foi enviado para `main` ou produção.
Windows/Chromium foram exercitados nesta máquina; Mac e Safari físicos ainda
precisam de teste próprio. O `.blend` é nativo do Blender 4.5.14, não do 5.2.
