# MaWall — cozinha parisiense, revisão de dez segundos

Direção final fornecida pelo usuário em 08/10/2026: cozinha parisiense original
ao entardecer, sem pessoas, animais, personagens, texto, logotipos ou interface
dentro do vídeo. A marca oficial continua no HTML do login. Esta instrução
substitui a proposta intermediária de animar o fluxo de pedidos entre telas.

## Cena e movimento

Bancada de madeira escura, prato central de legumes assados e ervas pequenas,
azulejos verdes, cobre, cerâmica, prateleiras, janela e luz dourada. Câmera fixa;
comida, utensílios e móveis imóveis. Apenas vapor fino, chama, cortina e reflexos
locais do fogo se movem. Cantos esquerdos reservados à composição do login.

Esta revisão parte da cozinha V2 preservada e melhora a aparência do prato:
fatias menos inclinadas, bordas relaxadas e tostadas, menor guarnição e reflexos
de molho/azeite menos uniformes. A madeira recebe veios mais discretos; o
fogareiro passa a ter um comando para uma boca. O exterior ganha telhados em
planos distintos. Dois filamentos de vapor mais leves substituem a coluna
única; suas partículas ficam invisíveis antes de serem reposicionadas.

## Parâmetros

- Blender 4.5.14 LTS, geometria e materiais procedurais editáveis.
- Dez segundos, 60 fps, quadros úteis 1–600; endpoint exclusivo 601.
- Master 2048 × 2048, Cycles até 256 samples, adaptive threshold 0,012.
- Desktop 1440 × 1440; mobile 720 × 480; posters por recorte.
- Sem interpolação de vídeo: os 600 quadros são renderizados da cena nativa.
- Fonte anterior e vídeo de oito segundos permanecem preservados na V2.

## Estado

Fonte de 729 objetos construída e quadros 1, 121 e 301 revisados em 2048 pixels.
SHA-256 do master: `e08a5ee334f29417564618c11beef69105f1d68927e7df73a71c88a2a1f90d9d`.
O arquivo editável possui 26.593.435 bytes. Fonte de trabalho e cópia nesta pasta
foram comparadas por SHA-256. A prévia renderizada está em `preview.png`.

A auditoria de 2.400 amostras passou em 387,859 segundos, com delta zero de
matrizes e vértices dos objetos estáticos. A fonte permaneceu com o mesmo SHA.
A cópia editável desta pasta também foi reaberta no Blender 4.5.14 com execução
automática desabilitada: nenhum arquivo externo, biblioteca vinculada, driver
ou módulo de texto automático foi necessário.

A sequência integral de 600 quadros terminou em 13.061,693 segundos (cerca de
3h38), mantendo o SHA do `.blend`. O helper foi executado no Blender 4.5.14 com
Cycles/OPTIX na RTX 3070 Ti e OpenImageDenoise em qualidade alta. Não houve
interpolação ou reaproveitamento dos frames da versão de oito segundos.

Os quatro arquivos exportados foram instalados no login local, com bytes e
SHA-256 conferidos antes e depois da cópia. O módulo de URLs versionadas foi
instalado por último. O checkout continua em `codex/login-v5-main-20261007`, HEAD
`417c1cde7fb6f1c4821f209263aaf8fd671e8313`. Não há commit, push ou publicação
desta revisão.

| Arquivo | Resolução | Bytes | SSIM com os renders |
| --- | --- | ---: | ---: |
| `login-motion.mp4` | 1440 × 1440 | 8.603.601 | 0,998274 |
| `login-motion-mobile.mp4` | 720 × 480 | 2.963.654 | 0,999148 |
| `login-motion-poster.webp` | 1440 × 1440 | 124.252 | — |
| `login-motion-poster-720w.webp` | 720 × 480 | 43.758 | — |

Ambos os MP4 decodificaram todos os 600 quadros, com dez segundos, pixels
quadrados, H.264 Main/YUV420p, faststart e BT.709 conferido no quadro decodificado.
Continuam dentro dos orçamentos de 9/3 MB; o exportador registra aviso por ambos
ocuparem mais de 90% desses limites. Foram mantidos CQP 6/4, quantização I/P/B
uniforme e dois threads, sem reduzir a fidelidade para caber no orçamento.

O diagnóstico dos MP4 não sinalizou outliers na emenda, no quadro inteiro nem
nas regiões de vapor, chama e cortina. Os critérios de pares/trios são os mesmos
da V2. Esse diagnóstico mede diferenças RGB em escala reduzida e complementa
a auditoria de geometria; não constitui uma garantia perceptual universal.
Os **21/21 cenários de navegador** passaram com essa mídia instalada, sem
exceções. As sete medições observaram 59,998–60,002 fps no compositor e zero
quadros perdidos ou corrompidos, incluindo DPR 2 com CPU limitada a 4×. Passaram
loop nativo de dez segundos, controles por teclado, troca real de aba, pausa
com teclado mobile, fallback e modos estáticos sem download de MP4. Poster e
primeiro quadro tiveram delta RGB médio de 1,484 no desktop e 1,758 no mobile,
abaixo do limite 4. URLs versionadas, tamanhos e hashes coincidiram com o recibo.

O recibo completo e as capturas ficam em `review/browser/`. Os nove testes
focados de componente e contrato de layout também passaram. A integração
mantém o formulário independente da mídia, carregamento posterior, pausa fora
de tela e fallback estático para movimento reduzido, economia de dados e modo
leve. A imagem V5 original permanece comentada no layout para este teste.

A evidência de navegador foi obtida no Windows/Chromium desta máquina.
Emulação de tamanho, DPR, CPU e política Mac não certifica um Mac/Safari ou
celular físico. Esses dispositivos e a autenticação com conta real não foram
testados nesta revisão. A abertura do `.blend` sem dependências externas
verifica a portabilidade do arquivo, não o desempenho de render em outro Mac.

Encoder e testes aceitam dez segundos apenas no perfil de 60 fps; perfis
anteriores de 24/30 fps permanecem em oito segundos. Os guards conferem fonte,
sequência completa, duração, endpoint e cobertura do auditor. Passaram 47 casos
estáticos, incluindo compatibilidade com o recibo V2 real e rejeição de dados
inconsistentes. Isso não é prova da mídia de dez segundos; o recibo está em
`review/ten-second-guard-report.json`.

## Reconstrução

Da raiz do repositório, com Blender 4.5.14 no PATH:

```sh
blender --background --factory-startup --python-exit-code 1 --python art/login-motion-kitchen-v3/scripts/build.py -- --output-dir restaurant-os/.local/dev/design/login-motion-kitchen-v3 --resolution 2048 --samples 256 --review
```

O construtor gera uma cena nova; não o use para sobrescrever edições manuais
que devam ser preservadas. Validação e render operam sobre a fonte salva, sem
alterá-la. Os resultados ficam vinculados ao SHA-256 do arquivo examinado.

Para continuar o arquivo editável desta pasta, em vez de reconstruí-lo:

```sh
blender --background --disable-autoexec art/login-motion-kitchen-v3/mawall-login-kitchen-v3-blender45.blend --python-exit-code 1 --python art/login-motion-kitchen-v3/scripts/validate.py -- --out art/login-motion-kitchen-v3/review/validation-report.json
blender --background --disable-autoexec art/login-motion-kitchen-v3/mawall-login-kitchen-v3-blender45.blend --python-exit-code 1 --python restaurant-os/scripts/design/render-login-motion.py -- --review --gpu-denoise
blender --background --disable-autoexec art/login-motion-kitchen-v3/mawall-login-kitchen-v3-blender45.blend --python-exit-code 1 --python restaurant-os/scripts/design/render-login-motion.py -- --gpu-denoise
node restaurant-os/scripts/design/encode-login-motion.mjs --work ../art/login-motion-kitchen-v3 --validation review/validation-report.json --ffmpeg CAMINHO_DO_FFMPEG
```

O caminho `--work` relativo é resolvido a partir de `restaurant-os/`; o manifesto
portável desta pasta aponta para o `.blend` pelo nome relativo. O render completo
sobrescreve os PNGs de `frames/`, mantendo o `.blend`. O helper detecta a GPU
disponível no processo e possui fallback CPU, sem salvar preferências globais.

O exportador prepara em `encoded/` os quatro arquivos de mídia e o módulo
`login-motion-assets.ts`. Depois da revisão, instale os quatro arquivos em
`restaurant-os/apps/web/public/assets/brand/` e publique o módulo em
`restaurant-os/apps/web/src/auth/` por último. As URLs incluem uma versão
derivada do SHA-256 de cada mídia, evitando reutilizar bytes antigos no cache.
O exportador recusa escrita direta na pasta pública para permitir a revisão
do conjunto antes da troca.
