# Estudo de motion para o Login V5

> A direção atual é a cozinha parisiense ao entardecer, com câmera fixa e
> movimento ambiental. A continuação do projeto recebido do Mac, seus scripts
> Blender 4.5.14 e o estado de produção estão em
> [Cozinha de dez segundos e 60 fps](../../../art/login-motion-kitchen-v3/README.md).
> A [versão de oito segundos a 60 fps](../../../art/login-motion-kitchen-v2/README.md)
> e a [base de 30 fps](../../../art/login-motion-kitchen/README.md) ficam preservadas
> como referências históricas. A versão de dez segundos está instalada no login local.
> As seções abaixo preservam o histórico dos experimentos anteriores.

“A cozinha em movimento” é uma composição original de motion 3D para o MaWall,
com fundo claro, cerâmica terracota, sage e iluminação de estúdio. A referência
visual é a linguagem de formas arredondadas e composição gráfica do curso
[2D to 3D, da Motion Design School](https://motiondesign.school/courses/2d-to-3d/).
A cena usa modelos próprios feitos por script; não incorpora arquivos ou modelos
do curso.

A cloche e o prato representam a cozinha. O terminal e o ticket representam
pedidos. A mesa representa o salão e a bolsa representa expedição. Uma rota baixa
liga os módulos. A segunda versão organiza os movimentos em uma sequência:
preparo, abertura da cloche, progresso do pedido, confirmação da expedição e
retorno suave. O prato tem cascas, sementes, molho e folhas com veios. Terminal,
ticket, mesa e sacola têm detalhes próprios de construção e acabamento.

O arquivo fonte é `scripts/design/create-login-motion.py`. Ele funciona dentro do
Python do Blender e cria uma cena independente, sem modificar a instância do
Blender que já estiver aberta. Por padrão, salva um projeto editável e renderiza
apenas uma imagem para revisão. Não renderiza toda a animação automaticamente.

```powershell
& 'C:\Program Files\Blender Foundation\Blender 5.2\blender.exe' `
  --background --python .\scripts\design\create-login-motion.py -- `
  --output-dir .\.local\dev\design\login-motion-v2
```

O diretório de saída contém:

- `mawall-login-motion-v2.blend`: câmera, materiais, iluminação, objetos e animações.
- `preview.png`: quadro de revisão durante a abertura, por padrão o quadro 102.
- `scene-manifest.json`: parâmetros, contagem de objetos e verificação do loop.

Os parâmetros opcionais são `--resolution 1080`, `--samples 64`, `--frames 240`,
`--fps 30`, `--engine cycles`, `--preview-frame 102` e `--preview-only`.
Este último evita salvar o `.blend`. A resolução é quadrada para facilitar
recortes do painel do login. A segunda versão usa Cycles com GPU e denoising;
`--engine eevee` está disponível para estudos. Não depende de simulações físicas,
texturas remotas ou modelos externos.

## Loop e exportação

A animação padrão tem 240 quadros a 30 fps: oito segundos. Os movimentos
periódicos são gravados em keyframes; o projeto funciona sem habilitar execução
de Python embutido. O script compara as transformações avaliadas dos quadros
1 e 241 e falha se a emenda não fechar. Renderize somente 1 a 240: incluir 241
duplicaria o primeiro quadro e acrescentaria uma pausa.

Após revisar o preview, renderize PNGs em outro processo:

```powershell
& 'C:\Program Files\Blender Foundation\Blender 5.2\blender.exe' `
  --background .\.local\dev\design\login-motion-v2\mawall-login-motion-v2.blend `
  --python-exit-code 1 --python .\scripts\design\render-login-motion.py
```

O helper inicializa a GPU em cada processo sem salvar preferências do Blender;
essa configuração não fica dentro do `.blend`. Preserva o engine, os samples,
o denoiser, a resolução e o FPS do projeto. `-- --review` renderiza somente os
quadros 1, 61 e 151. A sequência completa produz `render-report.json`, com
hash do projeto, dispositivo, estado de conclusão e tempo de cada quadro.

O projeto Blender e os PNGs são arquivos de trabalho locais. A versão entregue
ao navegador deve ser um vídeo comprimido, com poster e fallback estático,
sem depender de Blender, WebGL ou JavaScript 3D no dispositivo do usuário.

Este estudo é um teste visual local. Avaliar composição e movimento no login,
tamanho dos arquivos, primeira carga, mobile, reprodução em Safari e preferência
por movimento reduzido antes de promover a versão para produção.

## Histórico da primeira versão — 07/10/2026

A sequência completa foi renderizada em EEVEE na RTX 3070 Ti local. O projeto
contém 116 objetos e oito grupos animados; a verificação da emenda encontrou
erro de transformação 0.0 entre os quadros 1 e 145. A janela anterior do Blender,
com uma cena não salva, foi preservada. O projeto novo foi aberto separadamente.

`scripts/design/encode-login-motion.mjs` comprime a sequência com FFmpeg, sem
áudio, em H.264 Main/YUV420p com `faststart`. Ele verifica os 144 quadros, decodifica
os vídeos inteiros e aplica limites de download. O executável do FFmpeg é passado
por `--ffmpeg` ou `FFMPEG_BIN`; não existe dependência de Blender no navegador.

```powershell
node .\scripts\design\encode-login-motion.mjs --ffmpeg 'CAMINHO_DO_FFMPEG'
```

| Arquivo público                 | Resolução | Tamanho                   |
| ------------------------------- | --------- | ------------------------- |
| `login-motion.mp4`              | 960 × 960 | 192.741 bytes / 188,2 KiB |
| `login-motion-mobile.mp4`       | 480 × 320 | 54.120 bytes / 52,9 KiB   |
| `login-motion-poster.webp`      | 960 × 960 | 14.068 bytes              |
| `login-motion-poster-480w.webp` | 480 × 320 | 5.724 bytes               |

O recorte mobile remove as áreas vazias do estúdio. `<picture>` seleciona o
poster com o mesmo recorte do vídeo, inclusive em Retina. O vídeo só começa
depois da imagem, da política canônica de desempenho do aparelho e de uma
oportunidade ociosa. Preferência de movimento reduzido, Save-Data e modo leve
mantêm o poster sem baixar o MP4. Aba oculta, teclado mobile aberto e visual
fora da tela pausam a reprodução. Há um controle acessível de 44 px; uma pausa
escolhida pela pessoa permanece após trocar de aba. Falha de decodificação ou
da política do aparelho conserva o poster. Não há um loop JavaScript por quadro.

`AuthLayout.tsx` monta o experimento `LoginMotion.tsx`; o JSX completo da foto V5
está comentado, e os quatro arquivos originais continuam intactos. O painel
visual usa texto escuro e fundo claro. A frase sobreposta é omitida no mobile
para manter a composição legível. Fluxos e regras de autenticação não mudaram.

Para restaurar a foto, retire `<LoginMotion />` e `data-auth-visual="motion-test"`,
descomente o bloco `login-human-scene` e remova o import de `LoginMotion`.

Validação local: build/TypeScript e lint dos componentes passaram; 63 testes
de login, política de desempenho, motion e preservação da imagem passaram.
Os orçamentos do bundle passaram, incluindo entrada 164,71/165 KiB e Entregas
399,97/400 KiB; os assets decorativos não entram no precache obrigatório da PWA.

`scripts/design/check-login-motion.mjs` validou 17 cenários em Chromium isolado:
reprodução nativa, controles por Tab/Enter, desktop, mobile 390/320, paisagem,
poster correspondente, redução de movimento inicial e ao vivo, Save-Data,
modo leve inicial e ao vivo, política atrasada, Mac conservador/`full` emulado,
teclado, bitstream inválido, Retina/CPU limitada e troca real de aba. Os testes
usam respostas HTTP sintéticas para autenticação e não acessam contas/banco.
Relatórios e capturas ficam em `.local/dev/design/login-motion/`, ignorados pelo
Git. Safari/Mac físicos e produção não foram homologados nesta etapa.

As alterações permanecem no checkout local como experimento; não foram
commitadas, enviadas para `main` ou publicadas neste pedido.

## Exportação da segunda versão

O encoder lê FPS, resolução e contagem de quadros do manifesto da cena. Produz
H.264 Main/YUV420p sem áudio e com `faststart`: 1080 × 1080 no desktop e
720 × 480 no mobile, com posters WebP correspondentes. O recorte mobile é uma
faixa central de 1080 × 720 do render; `--crop-y` permite ajustar sua posição.
Em janelas de 821 a 1100 px, o painel usa `contain` para preservar as laterais.

```powershell
node .\scripts\design\encode-login-motion.mjs --ffmpeg 'CAMINHO_DO_FFMPEG'
```

Os quatro assets são preparados em `.local/dev/design/login-motion-v2/encoded/`
antes de substituir os arquivos públicos. O encoder exige toda a sequência,
confere o hash e o recibo de renderização, decodifica todos os quadros,
verifica `faststart`, aplica os mesmos limites de
2.000.000 bytes no desktop e 700.000 bytes no mobile e compara cada quadro com
o render na resolução entregue. O SSIM médio precisa ser pelo menos 0,97.
O novo poster mobile se chama `login-motion-poster-720w.webp`.

Os renders, o Blender editável e os assets da primeira versão permanecem em
`.local/dev/design/login-motion/`; a segunda versão tem seu próprio diretório.
A foto V5 original continua comentada em `AuthLayout.tsx`. As regras de
autenticação e a política de desempenho do vídeo continuam as mesmas.

## Entrega local da segunda versão — 07/10/2026

A cena final contém 489 objetos, sendo 41 animados. Foram renderizados os 240
quadros em Cycles/OPTIX na RTX 3070 Ti, com 64 samples e OpenImageDenoise.
O recibo registra conclusão em 1.254,6 segundos. A diferença de transformação
entre os quadros 1 e 241 é 2,79 × 10⁻¹⁸; o quadro duplicado não entra no vídeo.

| Arquivo público                 | Resolução   | Tamanho                   | SSIM médio |
| ------------------------------- | ----------- | ------------------------- | ---------- |
| `login-motion.mp4`              | 1080 × 1080 | 914.480 bytes / 893,0 KiB | 0,995573   |
| `login-motion-mobile.mp4`       | 720 × 480   | 320.979 bytes / 313,5 KiB | 0,993651   |
| `login-motion-poster.webp`      | 1080 × 1080 | 33.362 bytes / 32,6 KiB   | —          |
| `login-motion-poster-720w.webp` | 720 × 480   | 18.384 bytes / 18,0 KiB   | —          |

Os dois vídeos têm oito segundos a 30 fps. A exportação converte explicitamente
para BT.709 com faixa limitada e grava os mesmos metadados no H.264, usando os
controles de [matriz e faixa do FFmpeg](https://ffmpeg.org/ffmpeg-filters.html#scale-1).
Isso evita depender da matriz padrão do encoder ao alternar entre poster e vídeo.
Cada poster vem do primeiro quadro decodificado de seu MP4 final, convertido
para RGB antes da compressão WebP. Isso preserva o mesmo recorte e evita
reinterpretar o YUV BT.709 do vídeo como a matriz de WebP. Os 240 quadros de
cada MP4 foram decodificados e comparados com os renders; os limites de tamanho
passaram.

A comparação de poster com o quadro zero usa pixels na resolução nativa, sem
reduzir imagem e vídeo por caminhos diferentes. O limite de diferença média RGB
é 4/255; os valores finais ficaram em 1,303 no desktop e 1,378 no mobile.
As amostras pequenas de 64 px são usadas somente para detectar movimento entre
dois momentos. Os diagnósticos anteriores foram preservados no diretório local.

Build/TypeScript, lint dos componentes e oito testes focados de comportamento
e preservação da foto passaram. Os orçamentos do bundle passaram: entrada
164,70/165 KiB e Entregas 399,96/400 KiB. O motion não exige renderização 3D no
navegador e continua fora do precache obrigatório.

O recibo final do navegador passou em 21/21 cenários, sem exceções não tratadas:
desktop 1920, painéis compactos 821/1024, mobile 320/390 e paisagem, quadro zero,
movimento real entre 2 e 5 segundos, emenda do loop, controles por teclado,
troca de aba, movimento reduzido, Save-Data, modo leve, política atrasada,
Mac conservador/`full` emulado, teclado mobile, bitstream inválido e Retina com
CPU limitada a 4×. A reprodução normal e as amostras desktop/mobile não tiveram
quadros perdidos ou corrompidos. No cenário Retina/CPU 4×, foram perdidos 3 de
60 quadros, sem corrupção, e a reprodução continuou avançando.

O relatório e as capturas ficam em `browser/browser-report.json` e `browser/`
dentro do diretório da segunda versão. Os testes de navegador usam respostas
sintéticas de autenticação e não certificam login com conta real.

Os recibos finais ficam em `.local/dev/design/login-motion-v2/`: `render-report.json`
e `encoding-report.json`. O `.blend` editável e a sequência PNG permanecem nesse
diretório local; os quatro assets comprimidos estão em `apps/web/public/assets/brand/`.
A primeira versão foi preservada, inclusive seus assets, em
`.local/dev/design/login-motion/assets-v1/`.

Este resultado continua como teste no checkout local. Não foi commitado,
enviado à `main` ou publicado em produção nesta etapa. Safari e Mac físicos
ainda precisam de validação; a política de Mac é verificada por emulação.
