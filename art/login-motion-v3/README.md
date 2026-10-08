# MaWall — motion de login V3 / continuidade

**Trabalho interrompido a pedido do usuário em 07/10/2026. A animação não está aprovada nem finalizada.**

Abra `mawall-login-motion-v3-blender-4.5.14.blend` no Blender **4.5.14 LTS**. O arquivo foi construído e salvo nessa versão, com materiais procedurais, geometria, animações editáveis e fontes empacotadas. Não precisa da Área de Trabalho, de `/tmp` ou dos arquivos do outro computador. A cópia anterior `.blend1` e o checkpoint `mawall-login-motion-v3-before-portability.blend` também foram preservados.

## Pedido e decisões vigentes

- O usuário quer qualidade de direção, construção, movimento e acabamento, incluindo detalhes de continuidade; aumentar resolução e quadros não basta.
- Manter oito segundos. Alvo atual: **2160 × 2160, 60 fps, 480 quadros úteis**, com endpoint de continuidade no quadro 481. Esse master ainda não foi renderizado.
- Entregas planejadas: master, desktop 1080 × 1080/30 fps e mobile 720 × 480/30 fps; posters extraídos do primeiro quadro decodificado; revisão completa do loop e relatório.
- O tomate decorativo foi removido por crítica do usuário. “Mise en place” virou **“Ingredientes”**.
- A grande caixa/túnel de destino foi substituída por **mesa de bistrô 08**, com cadeira, talheres, guardanapo e cobertura articulada. O prato vai para essa mesa, sem reaparecer exposto na bandeja.
- A bandeja de ingredientes tem uma tampa articulada, que fecha antes da reposição oculta. A cobertura da cozinha e a cobertura de serviço escondem a troca de prato no ciclo.
- Foco no Blender e nos assets. Não alterar autenticação, publicar produção, fazer merge ou push em main.

O brief integral recebido está em `references/brief-original.txt`.

## O que existe agora

- `scripts/build.py`: constrói a cena inteira e salva nativamente; direção lógica a 30 fps, retemporizada no fim para 60 fps.
- `scripts/brand.py`: paths oficiais, anel e círculo; fonte Space Grotesk Semibold, tracking medido, terracota do login `#c33c18` com hierarquia tonal. Nenhum fundo escuro do ícone desktop.
- `scripts/food.py`: prato com perfil, molho com volume, óleo, 32 fatias distintas de vegetais, polpa/sementes e manjericão.
- `scripts/animate_food.py`: movimentos rígidos, saída da pilha, corredor livre da tampa, aproximação e inserção oblíqua no leque. Keyframes editáveis, sem handlers.
- `scripts/receipt.py`: papel de comprimento físico constante alimentado por abertura real; impressão acompanha a curvatura, por shape keys absolutas. Não retemporizar o eixo interno das shape keys; só as actions que controlam `feed`.
- `scripts/dining.py`: mesa de bistrô e cobertura de serviço.
- `scripts/render.py`, `export.py`: render retomável e exportação com FFmpeg; três vídeos, posters, contatos e relatório. **Não executaram uma entrega final completa.**
- `scripts/validate.py`, `trajectories.py`: validação geométrica de vapor/tampa, continuidade e trajetórias de ingredientes.
- `review.html`: reprodutor de revisão local; aponta para entregas futuras e informa quando o arquivo está ausente. Não é o frontend do login.
- `references/v2-original/`: `.blend` V2 original, backup, MP4s e referência visual, preservados para comparação. O V2 era Blender 5.2.2 e abriu no 4.5.14 com avisos de migração; não foi sobrescrito.
- `review/experiments/`: sondas e imagens de modelagem preservadas como histórico. Não são pontos de entrada da produção.
- `animatic-frames/`: **sequência parcial antiga**, anterior às últimas correções. Não confundir com render da versão atual.
- `benchmark-radeon/`: quadro de teste em 2160 px/128 samples, ainda do cenário antigo com túnel. Não é aprovação estética nem entrega final.

## Evidência disponível e limites

1. Blender instalado: **4.5.14 LTS**, build `62c1db4208e8`. Marca e fonte foram conferidas na geometria e no arquivo real.
2. Comida estática: 496 pares das 32 malhas de fatias testados por BVH, sem interseção de faces na pose final. Contato alimento/molho é construtivo.
3. Em uma revisão intermediária, 960 amostras de vapor/tampa não mostraram interseções; distância mínima 1,179 unidade. O relatório registra seu próprio SHA e não certifica automaticamente o arquivo mais recente.
4. A primeira coreografia tinha colisões: seis ingredientes/tampa e 68 pares de ingredientes. O relatório `trajectory-validation-before-fixes.json` preserva essa reprovação.
5. A coreografia substituta passou no experimento `flight-experiment-01.json`: zero colisões com a tampa e entre ingredientes nas 191 amostras lógicas, com 4.647 pares após triagem. A checagem mais densa em subframes nativos foi **interrompida**; não declarar aprovação completa.
6. A comanda foi refeita depois de colisões comprovadas com a carcaça. O módulo isolado foi executado e inspecionado no Blender; ainda falta validar todas as colisões e oclusões da montagem completa, incluindo descarte/arquivo.
7. A última cena integrada foi salva **antes** de interromper seu render de revisão. Os PNGs intermediários não representam automaticamente essa cena. Os logs preservam o estado real de interrupção.
8. **Falta**: revisar a nova mesa e as duas tampas em movimento; testar toda a trajetória contra cenário, talheres e papel; comprovar por ray casting que a reposição fica completamente oculta; conferir recorte mobile; revisar materiais, ruído temporal e emenda; assistir pelo menos cinco loops em tamanho final; produzir os vídeos/posters finais.

Não retomar diretamente um render definitivo sem resolver essas verificações.

## Hardware deste Mac

MacBookPro16,1, i9-9880H/8 núcleos, 32 GB, **AMD Radeon Pro 5500M/4 GB**, além da Intel UHD 630. O usuário autorizou CPU e GPU e pediu usar a Radeon, não a Intel Graphics.

`review/gpu-window.json` confirma **AMD Radeon Pro 5500M / Metal** na janela do Blender. O Cycles 4.5 no macOS exclui AMD/Intel de seus dispositivos Metal; a enumeração retornou apenas a CPU. O código oficial que explica a restrição é `intern/cycles/device/metal/util.mm` do branch `blender-v4.5-release`.

Foi iniciado um benchmark Cycles 2160/128 samples, interrompido por solicitação do usuário. O teste Eevee/Radeon de um quadro terminou em 264,253 s incluindo compilação inicial de shaders; não extrapolar esse número como tempo estável por quadro. Nenhum render em segundo plano foi deixado ativo na parada.

## Reprodução na próxima sessão

Requisitos de ferramentas: Blender 4.5.14; Python com Pillow/numpy para exportação; FFmpeg 7+ disponível como executável. Esses são programas de trabalho, não assets ausentes do `.blend`. As dependências Python estão em `requirements.txt`. Não há cache de simulação externo.

No diretório deste pacote (ajuste o executável Blender conforme o computador):

```sh
blender --background --factory-startup --python scripts/build.py -- --review
blender --background --disable-autoexec mawall-login-motion-v3-blender-4.5.14.blend --python scripts/validate.py
blender --background --disable-autoexec mawall-login-motion-v3-blender-4.5.14.blend --python scripts/trajectories.py
```

O primeiro comando reconstrói e sobrescreve o V3 a partir dos scripts: **preserve antes eventuais alterações manuais feitas no Blender**. Para renderizar o arquivo editado à mão, use diretamente `render.py`, sem reconstruir:

```sh
blender --background --disable-autoexec mawall-login-motion-v3-blender-4.5.14.blend --python scripts/render.py -- --out frames-master --size 2160 --samples 128 --start 1 --end 480
python3 scripts/export.py --frames-dir frames-master --out-dir deliverables --ffmpeg /caminho/para/ffmpeg --input-fps 60 --frame-count 480
python3 -m http.server 8768 --bind 127.0.0.1
```

O render retoma arquivos presentes. Use um diretório novo ao mudar a cena para não misturar quadros de revisões diferentes. A exportação mobile admite sequência própria; seu fallback preserva a cena com barras, mas **a composição mobile ainda precisa de revisão**, conforme o brief.

## Salvamento posterior da janela Blender

Depois do commit `9805339c`, a janela ainda aberta salvou uma versão anterior de 30 fps/1080 px sobre o caminho principal. Esse salvamento e seu backup foram preservados sem alterações em `checkpoints/`. O arquivo principal de 60 fps/2160 px foi recuperado do commit já verificado. Nenhum salvamento foi perdido. Para continuar a cena integrada mais recente, use o `.blend` principal; para comparar alterações da janela, abra o checkpoint de 30 fps.

## Git e escopo

Branch de trabalho: `codex/login-v5-main-20261007`, criada neste Mac sobre `17796c58` (mesmo commit da captura recebida). Todo o trabalho desta sessão está sob `art/login-motion-v3/`; nenhum arquivo de autenticação ou asset de produção foi substituído. Três arquivos locais de desenvolvimento já existentes e não relacionados foram preservados fora do commit.

`package-manifest.json` inventaria os arquivos da entrega de continuidade e seus SHA-256. `review/portability-report.json` registra a reabertura do `.blend` e a ausência de assets não empacotados. Os caminhos absolutos em logs antigos são proveniência histórica, não dependências do projeto.
