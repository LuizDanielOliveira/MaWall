# MaWall — cozinha ao entardecer

Continuação local do trabalho recebido do Mac, na direção enviada em 07/10/2026.
O ponto de partida preservado é `art/login-motion-v3/`, commits `9805339c` e
`417c1cde`. A V3 e seus checkpoints continuam disponíveis para comparação.

## Direção atual

Uma cozinha parisiense original, sem personagens, com uma bancada de madeira
escura, prato de legumes assados, azulejos verdes, cobre, cerâmica e luz dourada
de janela. A câmera, a comida, os pratos, os móveis e os utensílios ficam imóveis.
Somente vapor delicado de uma panela aberta, chama, cortina e reflexos do fogo
produzem movimento. Não há textos, logos ou elementos de interface no vídeo.
Marca e frases pertencem ao HTML do login.

O loop tem oito segundos, uma única tomada e movimentos periódicos suaves.
As regiões superior esquerda e inferior esquerda ficam calmas para a interface;
prato e panela devem continuar legíveis nos recortes desktop e mobile.

## Continuidade do trabalho do Mac

A modelagem procedural do prato e dos vegetais é reaproveitada do módulo
`art/login-motion-v3/scripts/food.py`, sem a coreografia de montagem/transporte
nem os elementos de marca da direção anterior. A nova cena é independente e
salva nativamente no Blender 4.5.14. As alterações no login permanecem um
experimento local nesta etapa.

## Ambiente de produção

Foi preparado um Blender 4.5.14 portável em
`restaurant-os/.local/dev/tools/blender-4.5.14/blender-4.5.14-windows-x64/`.
O ZIP veio de `download.blender.org`, com SHA-256 oficial verificado:
`b9533d2397ac1984db4466fb23a7a4649391cca93f6e84209f9bcc60d071c8b9`.
O projeto do Mac foi aberto nessa versão; os 324 objetos e a fonte empacotada
foram encontrados. A RTX 3070 Ti foi enumerada em CUDA e OPTIX.

Scripts de construção e validação ficam em `scripts/`. Renders intermediários,
recibos e arquivos de trabalho ficam em
`restaurant-os/.local/dev/design/login-motion-kitchen/`, fora do Git.

## Projeto editável

Abra `mawall-login-kitchen-blender45.blend` no Blender **4.5.14 LTS**.
O arquivo durável nesta pasta é uma cópia idêntica ao master congelado de
renderização. SHA-256:
`f7d939e2bfa09b8e5590a1ad80392805f95e2fd5d149368236c1b9087c4d33a4`.

A cena contém 577 objetos organizados em coleções, materiais procedurais e
keyframes editáveis. Não usa imagens, fontes, cache de simulação, handlers ou
drivers Python externos. O destino de render salvo é relativo: `//frames/frame_`.
O mesmo `.blend` pode ser aberto no Windows e no Mac; o helper escolhe um backend
GPU disponível em cada processo e usa CPU se não houver backend compatível.

O master usa Cycles, 1536 × 1536, 128 samples, denoising, seed fixo, 30 fps e
240 quadros úteis. Renderize **1 a 240**; o quadro 241 existe para verificar a
continuidade e não deve entrar no vídeo. Os guard frames 0 e 242 auxiliam as
tangentes periódicas. A câmera, o foco e a exposição permanecem fixos.

O prato reaproveita a geometria do Mac, com acabamento assado aplicado na nova
cena. A panela está aberta e o vapor percorre uma coluna livre. Cada parcela de
vapor fica com densidade exatamente zero antes de voltar à origem. A cortina
tem topo preso e a chama mantém a base apoiada no queimador.

## Reprodução

Os comandos abaixo partem da raiz do repositório. Substitua `blender` e `node`
pelos executáveis do computador. No Windows desta produção foi usado o Blender
portável descrito acima; o Node do projeto é 22.23.3.
O `.blend` abre sozinho. Os comandos de automação abaixo precisam do repositório
completo, pois os helpers de render e exportação ficam em
`restaurant-os/scripts/design/`.

Para renderizar alterações feitas à mão, **não execute o construtor**, pois ele
cria uma nova cena. Abra ou renderize diretamente o `.blend` editado:

```sh
blender --background --disable-autoexec art/login-motion-kitchen/mawall-login-kitchen-blender45.blend --python-exit-code 1 --python art/login-motion-kitchen/scripts/validate.py -- --out art/login-motion-kitchen/review/validation-report.json
blender --background --disable-autoexec art/login-motion-kitchen/mawall-login-kitchen-blender45.blend --python-exit-code 1 --python restaurant-os/scripts/design/render-login-motion.py -- --gpu-denoise
```

O helper sobrescreve toda a sequência no diretório `frames/` ao lado do arquivo
aberto e escreve um recibo com o SHA do projeto. `-- --review` limita o render
aos quadros 1, 61 e 151. Ele não salva o projeto nem altera preferências globais.
`--gpu-denoise` mantém o OpenImageDenoise e só ativa sua execução na GPU quando
o Blender confirma suporte. Qualidade `HIGH`, prefilter `ACCURATE` e passes
RGB/albedo/normal são preservados. A opção não grava essa preferência no `.blend`.
O teste local dos quadros 1, 61 e 151 obteve SSIM mínimo de 0,999597 contra o
mesmo algoritmo na CPU; o tempo estável caiu de 12,64 para 5,66 s por quadro.
O manifesto desta pasta usa o nome relativo do `.blend`. Mantendo a resolução
e o tempo da cena, a sequência renderizada aqui pode ser exportada com
`--work ../art/login-motion-kitchen`; se mudar esses parâmetros, atualize também
o manifesto para que a exportação confira os valores novos.
O exportador atual aceita masters quadrados até 2160 px, em 24, 30 ou 60 fps,
com exatamente oito segundos. A base de 30 fps precisa de pelo menos 1080 px;
o perfil de 60 fps usa entrega de 1440 px e exige master ao menos desse tamanho.
Um exemplo de exportação desta pasta, após renderizar, é:

```sh
node restaurant-os/scripts/design/encode-login-motion.mjs --work ../art/login-motion-kitchen --validation review/validation-report.json --ffmpeg CAMINHO_DO_FFMPEG
```

Para reconstruir a cena a partir dos scripts, escolha uma **nova pasta de saída**:

```sh
blender --background --factory-startup --python-exit-code 1 --python art/login-motion-kitchen/scripts/build.py -- --output-dir restaurant-os/.local/dev/design/login-motion-kitchen-rebuilt --resolution 1536 --samples 128 --review
```

Esse comando gera um `.blend`, o manifesto da cena e uma prévia. Valide o
projeto reconstruído antes de renderizar a sequência completa:

```sh
blender --background --disable-autoexec restaurant-os/.local/dev/design/login-motion-kitchen-rebuilt/mawall-login-kitchen-blender45.blend --python-exit-code 1 --python art/login-motion-kitchen/scripts/validate.py -- --out restaurant-os/.local/dev/design/login-motion-kitchen-rebuilt/validation-report.json
```

O exportador exige manifesto, recibo completo de renderização e relatório de
validação aprovado para o mesmo SHA, intervalo de quadros e fps:

```sh
node restaurant-os/scripts/design/encode-login-motion.mjs --work .local/dev/design/login-motion-kitchen-rebuilt --ffmpeg CAMINHO_DO_FFMPEG
```

`--work` relativo é resolvido a partir de `restaurant-os/`. A exportação prepara
os quatro arquivos em `encoded/`; não modifica os arquivos públicos do login.
Por padrão, o relatório exigido é `validation-report.json` dentro de `--work`.
`--validation` permite indicar outro arquivo; caminhos relativos dessa opção
são resolvidos dentro da pasta da cena. Um relatório aprovado pode ser
reutilizado enquanto o SHA do projeto permanecer igual, inclusive após
reabrir o `.blend` sem modificar. Uma edição salva com SHA novo exige nova
validação antes da exportação; a data do relatório não impõe uma nova auditoria.
Vídeos entregues ao navegador usam H.264, YUV420p, BT.709, `faststart`, sem áudio.
O poster é extraído do primeiro quadro decodificado do próprio vídeo.

## Validação e estado

A auditoria do master passou com zero falhas em 960 amostras, incluindo
subframes. Matrizes e malhas estáticas tiveram diferença zero; os estados dos
quadros 1 e 241 coincidiram. A maior diferença numérica de velocidade na emenda
foi 5,72 × 10⁻⁶ por quadro. Foram verificados 5.663 envelopes de vapor ativos,
47.040 pontos presos da cortina e 11.520 bases de chama. A auditoria cobre os
obstáculos explicitamente marcados e não substitui a revisão visual.

Os quadros 1, 61 e 151 foram renderizados em 1536 × 1536 e revisados. O master
permaneceu com o mesmo SHA. A sequência de 240 quadros foi concluída em
1.397,683 segundos. A exportação produziu desktop de 761.412 bytes (SSIM 0,995725)
e mobile de 271.208 bytes (SSIM 0,993720), ambos decodificados integralmente.
O diagnóstico da emenda recomendou revisão por diferença RGB baixa, mas superior
aos percentis das transições interiores; isso permanece registrado, não foi
tratado como uma aprovação visual automática.

Antes da integração desta base no navegador, o usuário solicitou máximo detalhe
visual e 60 fps. Essa continuação está em `../login-motion-kitchen-v2/`.
Os vídeos desta base foram preparados em `.local/dev/design/login-motion-kitchen/encoded/`
e foram colocados no login local como prévia temporária. A revisão de 60 fps foi
concluída e substituiu essa prévia; seus resultados ficam no README da V2.
Os quatro assets anteriores estão preservados em `prior-assets-v2/`
no diretório de trabalho. Esta base permanece como referência histórica.
O navegador passou em 21/21 casos com estes assets de 30 fps, incluindo recortes,
contraste, posters, controle por teclado, aba oculta, teclado mobile, economia de
dados e modo leve. As sete medições estáveis tiveram zero quadros perdidos ou
corrompidos. A mídia final de 60 fps recebeu sua própria rodada de 21 cenários.

A foto V5 continua preservada e comentada em `AuthLayout.tsx`. O login usa a
marca canônica em HTML/SVG, preenchimento responsivo da área visual e imagem
estática quando movimento reduzido, economia de dados ou modo leve impedem o
vídeo. Não há renderização 3D nem loop JavaScript por quadro no navegador.

Esta produção é local. Não foi enviada para `main` nem publicada em produção.
O Blender foi validado neste Windows; Safari e Mac físicos não foram testados
nesta sessão. A compatibilidade desses ambientes não deve ser confundida com
a emulação de políticas de reprodução no teste automatizado.
