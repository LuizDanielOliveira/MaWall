# Motion do login

O painel visual do login mostra a marca do Restaurant OS se abrindo nas quatro
estações da operação, em ilustração chapada sobre papel. Os quatro cantos da
marca puxam as janelas de Salão, Cozinha, Caixa e Entrega. O anel vira uma
rosca, um pedido percorre as estações (chega, cozinha, pronto, entregue, pago)
acendendo os segmentos, e tudo volta a ser a marca. São 16 s a 30 fps, em laço
sem corte. A linguagem visual parte de uma referência aprovada pelo dono
(ilustração modular em traço fino); os desenhos são originais.

## Fonte

A arte é código: `art/login-motion-flat/` (SVG montado por um motor
determinístico em JavaScript, sem dependências). O `README.md` da pasta tem os
comandos; o roteiro está em `03-storyboard-final.md` e a gramática visual em
`01-estilo.md`. A paleta usa a terracota da marca (`#c33c18`), creme, carvão
e apoio em sálvia e mostarda.

```sh
cd art/login-motion-flat
node capture.mjs --res 2880                 # 480 quadros supersampled (2x do master 1440)
node validate.mjs --video render/preview-2880.mp4   # emenda q480 = q0 e zonas calmas do login
node export-login.mjs --start 382 --install         # vídeos + pôsteres + login-motion-assets.ts
```

`export-login.mjs` gira o laço para abrir no quadro 382 (o conjunto montado e
parado) e gera:

| Arquivo | Conteúdo |
| --- | --- |
| `login-motion.mp4` | 2160 × 2160, H.264 Main, CRF 12, `-tune animation`, faststart |
| `login-motion-mobile.mp4` | 1440 × 960, recorte de largura inteira do master a partir de y 8, CRF 15 |
| `login-motion-poster.svg` | o quadro de abertura em vetor (nítido em qualquer densidade) |
| `login-motion-poster-mobile.svg` | o mesmo quadro com o recorte do celular |

Cada vídeo é decodificado por inteiro e comparado com os quadros de origem
(SSIM mínimo 0,999). As URLs em `apps/web/src/auth/login-motion-assets.ts`
carregam o prefixo SHA-256 de cada arquivo, então o cache imutável nunca serve
uma versão antiga.

## Comportamento no navegador

`apps/web/src/auth/LoginMotion.tsx` mostra o pôster primeiro e só baixa o vídeo
depois que a política de desempenho do aparelho resolve e o navegador fica
ocioso. Movimento reduzido, Save-Data, o modo leve e a faixa de 140 px (celular
com tela baixa) ficam no pôster, sem baixar vídeo. Aba oculta, painel fora da
tela e teclado do celular pausam; há um botão de pausar de 44 px, e a pausa
escolhida pela pessoa persiste. `apps/web/serve.mjs` atende `Range` em MP4
(Safari e iOS exigem).

O painel é papel (`#fbf9f5`) com texto carvão. Enquadramento: `center 55%` no
desktop, `70% 55%` entre 821 e 1100 px, `50% 55%` em tablet em pé; no celular,
a borda de baixo da faixa (240, 200 ou 140 px) mostra sempre a linha 830 do
master, e a marca vira um disco de 44 px só com o símbolo.

Provas: `apps/web/src/lib/login-motion.behavior.test.mjs` (políticas de
carregamento e pausa, bytes = versões), `spa-video-range.behavior.test.mjs`
(Range do servidor) e `login-ilustracao-cabe-na-tela.contract.test.mjs`
(painel em papel, pôsteres vetoriais e autocontidos).
