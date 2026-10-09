# 03 — Referências e princípios para o motion da marca no login

Data: 08/10/2026. Base: `BRIEF.md` desta pasta (marca de 4 cantos em L + ponto + anel, terracota
em fundo escuro quente, loop mudo de 15–20 s atrás do formulário de login, feito no Blender 5.2).

Método: busca na web por idents de marca, esculturas cinéticas, sistemas de motion publicados e
pesquisa de usabilidade sobre animação de fundo, mais leitura do encoder
(`restaurant-os/scripts/design/encode-login-motion.mjs`: H.264 Main, `yuv420p` 8 bits; recorte
mobile = largura toda × 2/3 da altura, centralizado). As referências estão **descritas**, não
copiadas. Os vídeos em si não foram assistidos quadro a quadro: o que está dito sobre cada obra
vem das páginas dos estúdios e da imprensa especializada citadas. Os números marcados como
**regra de bolso** são heurísticas desta pesquisa, para validar na bancada, e não vêm de fonte.

---

## 0. Em uma tela

1. As referências mais fortes para nós **não são logos animados**. São esculturas cinéticas:
   muitas peças que, coordenadas, formam uma coisa só (ART+COM, Margolin, ManvsMachine). Isso é
   literalmente o significado da marca: quatro estações em volta de uma mesa, ligadas por um ritmo.
2. Motion premium tem **uma ideia só, tirada do significado da marca**: os pontos do Google andam
   em arcos porque "pensam"; o motion da Premier League copia a inércia de um passe. O de template
   tem efeito sem motivo (partícula, reflexo de lente, estilhaço, brilho dourado).
3. Num fundo de login a marca **nunca some**. O vídeo vai rodar por minutos enquanto a pessoa
   digita. Um "revelar logo" a cada 16 s vira tique. O movimento é de **serviço**, não de revelação.
4. Velocidade baixa, contraste baixo, **1 acontecimento principal por loop** e a emenda
   escondida no momento mais calmo, que também é o quadro 1 (o poster).
5. O orçamento de bytes manda na estética: 2 MB a 30 fps em 16 s são **~1 Mbit/s**. Detalhe
   parado custa quase nada; detalhe que se mexe (grão, partícula, cáustica, bokeh) é caro.
   Câmera travada ou quase travada compra detalhe.
6. Dois achados na geometria do `BrandMark.tsx`. Primeiro, a marca tem **simetria de 180°, não de
   90°** (§5.1): girar 90° ou espelhar entrega uma marca errada. Segundo, **o anel atravessa as
   pontas dos braços dos quatro L** (§4): ele costura as estações. Em 3D, é um canal por dentro
   das peças, não um aro solto.

---

## 1. Referências (14)

### A. Escultura cinética: muitas partes, um gesto

**1. ART+COM — *Kinetic Sculpture*, BMW Museum (Munique, 2008)**
Links: <https://artcom.de/?p=528> · <https://coolhunting.com/culture/bmw-kinetic-scu/>
- O que tem de bom: 714 esferas de metal penduradas em fios, cada uma com motor próprio. A
  narrativa de 7 min começa caótica, passa por formas que competem e se resolve no perfil de um
  carro. É o processo de desenho (achar a forma) virando movimento.
- Princípio: **a forma final ganha sentido porque a vimos ser negociada**. Peças independentes
  que convergem contam "coordenação" melhor do que um objeto que só gira. O caos inicial é lento
  e de baixa amplitude, nunca "explosão".

**2. ART+COM — *Kinetic Rain*, Aeroporto de Changi (Singapura, 2012)**
Links: <https://mymodernmet.com/art-com-kinetic-rain-singapore/> · <https://www.dezeen.com/?p=228702>
- O que tem de bom: duas metades de 608 gotas de alumínio revestidas de cobre, numa coreografia
  computacional de 15 min. As duas metades às vezes se espelham, às vezes se completam e às vezes
  respondem uma à outra. Foi encomendada como **peça calmante** num saguão de embarque lotado.
- Princípio: é exatamente o nosso caso (calma no meio de uma operação agitada). As relações entre
  as partes (**espelhar, completar, responder**) são um vocabulário pronto para as 4 estações. Cor
  quente metálica sobre fundo escuro, movimento vertical lento.

**3. Reuben Margolin — esculturas de onda**
Links: <https://www.reubenmargolin.com/about/> · <https://bcnm.berkeley.edu/news-research/916/revisited-the-peaks-and-valleys-of-kinetic-sculpture>
- O que tem de bom: milhares de peças movidas por eixos e polias, cada uma numa senoide
  calibrada. Juntas, desenham uma onda única e fluida. Em *Nebula*, um motor só move mais de 14
  mil refletores.
- Princípio: **ritmo é fase**. A mesma senoide com atrasos diferentes por peça vira onda e lê
  como organização, não como bagunça. No Blender, isso é um `sin(2π·(t/T − atraso_da_peça))` por
  instância. O loop fecha por construção.

**4. ManvsMachine — Nike *Air Max Day '16***
Links: <https://mvsm.com/project/air-max-day-16> · <https://itsnicethat.com/articles/man-vs-machine-nike-air-max-day-2016-060416>
- O que tem de bom: a "mecânica da mente" de três designers de tênis virou esculturas cinéticas
  em 3D, entre aparelho industrial minimalista e balé. A física é levemente quebrada (gravidade,
  atrito), mas dentro de espaços simples, bem dirigidos e plausíveis. Ganhou Motion Awards 2016.
  O estudo de caso mostra os testes de mecanismo.
- Princípio: **mecanismo crível, física levemente impossível**. O olho aceita a fantasia quando
  peso, contato e acabamento são reais. Os testes de mecanismo vêm antes do acabamento.

**5. Andreas Wannerstedt — loops "oddly satisfying"**
Link: <https://designwanted.com/andreas-wannerstedt-interview/>
- O que tem de bom: loops perfeitos de formas geométricas simples que encaixam, rolam e deslizam
  sem atrito, com tolerâncias impossíveis. O público descreve como hipnótico e meditativo. O
  ponto de partida costuma ser um objeto real com uma torção abstrata.
- Princípio: **a satisfação vem do encaixe exato**: folga zero, velocidade constante e o momento
  em que uma peça assenta. É o tipo de prazer que acalma em vez de chamar atenção. Funciona sem
  som porque o ritmo é visual.

### B. Marca em movimento: sistema, significado, montagem

**6. Tendril para Maxon — animação do logo (cubo), 15 s e 3 s**
Link: <https://www.maxon.net/en/article/maxon-unveils-a-new-corporate-identity>
- O que tem de bom: peças que deslizam suavemente até montar o cubo. Duas durações (15 s e 3 s)
  saem do mesmo sistema. A diretora de criação fala em ligar os elementos "de forma suave" e em
  usar escuro e luz para dar mistério (paráfrase), equilibrando tecnologia e toque humano.
- Princípio: **montagem mecânica sem violência**, com luz e escuridão fazendo a revelação (e não
  partícula). Como é a referência mais próxima de "logo que se monta", vale estudar as duas
  durações: a versão curta prova que a ideia é a peça, não o efeito.

**7. Google — identidade de 2015 e os pontos em movimento**
Links: <https://design.google/library/evolving-google-identity/> · <https://motionographer.com/2015/11/09/interview-motion-design-and-the-google-identity/>
- O que tem de bom: os quatro pontos são um "estado vivo" do logo, com expressões de ouvir,
  pensar, responder, não entender e confirmar. Parecem espontâneos, mas seguem arcos geométricos
  fixos e um conjunto padrão de curvas de easing.
- Princípio: **parece vivo, é regrado**. Defina poucos caminhos (o anel é o nosso arco natural)
  e 1 ou 2 curvas de easing da casa, e use só isso. Quatro elementos com papéis diferentes e o
  mesmo vocabulário é muito parecido com a nossa marca.

**8. DixonBaxi — Premier League, *Field of Play* (2016)**
Links: <https://www.designweek.co.uk/issues/15-21-august-2016/dixonbaxi-looked-give-premier-league-brand-new-life-screen/> · <https://www.itsnicethat.com/news/dixonbaxi-premier-league-field-of-play-120816>
- O que tem de bom: o estúdio assistiu a horas de futebol e desmontou velocidade, inércia,
  impacto e agilidade dos jogadores. Daí saiu um "comportamento" de motion: lances diferentes
  têm durações diferentes (o passe é rápido, a construção é longa e tem inércia).
- Princípio: **tirar o timing do domínio**. Um restaurante tem ritmo próprio: o pedido entra, a
  cozinha segura, o passe solta, a entrega sai, o caixa fecha. Cada estação pode ter um gesto e
  uma duração que lembram o seu trabalho, todos sobre a mesma grade de tempo.

**9. BUCK para IBM — *IBM Design Language*, motion produtivo × expressivo**
Links: <https://buck.co/work/ibm-design-language> · <https://www.ibm.com/design/language/animation/overview/>
- O que tem de bom: dois modos de movimento. O **produtivo** é eficiente e discreto, para quem
  está fazendo uma tarefa. O **expressivo** é vibrante e fica para momentos importantes. A BUCK
  animou os princípios seguindo o próprio sistema.
- Princípio: **o login é uma tarefa**. O fundo vive quase o tempo todo no modo produtivo (calmo,
  previsível) e tem no máximo um instante expressivo por loop, longe dos campos.

**10. Apple — logos de evento (loops em AR 2020–21; *Wonderlust*, 2023)**
Links: <https://appleinsider.com/articles/20/10/06/apple-continues-its-ar-invite-trend-with-hi-speed-event-page> · <https://www.cultofmac.com/?p=828686>
- O que tem de bom: a cada evento, a mesma silhueta da maçã ganha **um** material e **um**
  comportamento (em *Wonderlust*, grãos metálicos levados pelo vento, como areia). Nos convites
  em AR, a marca roda em loop e pode ser vista de 360°.
- Princípio: **silhueta sagrada, material livre**. A forma oficial nunca é negociada. O que muda
  é a matéria e o gesto, e é uma matéria por peça, não um catálogo de efeitos.

### C. Material, luz e fundo de tela

**11. Apple — *Liquid Glass* (WWDC 2025)**
Link: <https://www.apple.com/newsroom/2025/06/apple-introduces-a-delightful-and-elegant-new-software-design/>
- O que tem de bom: é um material de interface que reage ao movimento com reflexos especulares,
  como luz pegando a borda de um vidro, com a fonte de luz convencionada no alto à esquerda.
- Princípio: **a luz mora na borda**. Num objeto escuro sobre fundo escuro, o volume é lido pelo
  fio de luz no chanfro, não pela face. Daí a necessidade de chanfros reais e de uma luz de recorte.
  Atenção: no nosso layout o alto à esquerda é zona calma (§3.4), então o reflexo forte não pode
  morar lá.

**12. Stripe — o gradiente animado do site**
Links: <https://tympanus.net/codrops/2022/09/26/how-to-recreate-stripes-lava-lamp-gradient-with-three-js> · <https://alexharri.com/blog/webgl-gradients>
- O que tem de bom: é o fundo animado de herói mais copiado da web. São campos de cor guiados por
  ruído, que se deformam devagar, sem nenhum evento, atrás de texto que continua legível.
- Princípio: **movimento sem eventos não cansa**. É o piso do fundo calmo: a camada de "vida"
  contínua (luz, cor, matéria respirando) fica por baixo, e o evento da marca entra por cima,
  raro. Também mostra que ruído lento basta para não parecer imagem parada.

**13. basement.studio para Vercel — *Ship 2025* ("Behind the Ship")**
Link: <https://basement.studio/post/behind-the-ship>
- O que tem de bom: uma ideia-norte ("líquido") governa tudo. Foi feito inteiro no Blender, com
  shader procedural de ruído, passes EXR e Cryptomatte para acertar no pós sem renderizar de novo.
  Animaram "em dois" (cada pose dura 2 quadros) para que cada pose seja deliberada.
- Princípio: **uma ideia, um material, e controle no pós**. Para nós: render em EXR multicamada
  (beauty, especular, emissão, máscara por peça) para calibrar luz, contraste e cor da terracota
  sem pagar outra noite de render. A animação "em dois" **não** serve para fundo calmo (vira
  engasgo). Serve a lição de pose deliberada.

**14. Dropbox — princípios de motion da marca**
Link: <https://brand.dropbox.com/motion>
- O que tem de bom: princípios curtos e úteis. Poucos elementos e melhores; movimento que ajuda a
  entender; peso que lembra propriedades físicas; brincadeira sutil (uma piscadela, não confete).
  A marca publica a curva da casa, `cubic-bezier(0.65, 0, 0.45, 1)`, e proíbe girar, desmontar,
  esticar ou preencher o glifo.
- Princípio: **a lista de proibições da marca vale também em 3D**. Desmontar a marca só é
  aceitável se ela se remontar exata e se a desmontagem contar o significado. Uma curva única da
  casa dá unidade.

### Recursos técnicos (Blender)

- Loop de ruído: o truque de pôr `sin(t)` no **W** de um Noise 4D fecha o loop mas faz
  **vai-e-volta** (parece rebobinar) e tem quadros quase iguais nos extremos —
  <https://cgcookie.com/community/8556-want-to-loop-a-noise-texture-here-s-a-way-to-do-that>.
  Para ruído sem vai-e-volta, use uma de duas saídas. (a) **Círculo no espaço do ruído**, quando o
  domínio é 2D (UV): `Vetor = (u, v, R·cos θ)`, `W = R·sin θ`, `θ = 2π·quadro/N`. (b) **Mistura
  cruzada**, quando o domínio é 3D: `ruído(p, t)·(1−t/T) + ruído(p, t−T)·(t/T)`.
- Curvas de animação cíclicas: modificador **Cycles** nas F-curves (Repeat Motion). Ele precisa
  ser o primeiro da pilha —
  <https://docs.blender.org/manual/en/latest/editors/graph_editor/fcurves/modifiers.html>.
- Material: Principled BSDF (base OpenPBR; subsurface Random Walk; camada **Coat** = vidrado) —
  <https://docs.blender.org/manual/en/latest/render/shader_nodes/shader/principled.html>. O
  Blender 4.2 trouxe **thin film** (iridescência) e **amostragem com ruído azul**, que melhora
  renders com poucas amostras — <https://developer.blender.org/docs/release_notes/4.2/cycles/>.
- Geometry Nodes procedural (instâncias, atributos, montagem): curso da Entagma —
  <https://entagma.com/courses/geometry-nodes/>.
- Faixas em gradiente escuro em 8 bits (o nosso H.264 `yuv420p`) e uso de dithering —
  <https://www.forasoft.com/learn/video-quality/articles-vqm/banding-gradient-steps>.
- Atenção periférica: movimento na visão periférica puxa a atenção de forma involuntária, e o que
  desliza para dentro chama mais que o que aparece em fade —
  <https://www.nngroup.com/articles/animation-usability/>.
- WCAG 2.2.2 (*Pause, Stop, Hide*): movimento automático com mais de 5 s precisa poder ser pausado
  (o nosso botão de 44 px atende) —
  <https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html>.

### Olhados e não escolhidos

- **Builders Club** (por exemplo, Baidu Raven H: formas que borbulham e se deformam) —
  <https://www.itsnicethat.com/articles/builders-club-raven-h-baidu-3d-film-151217>. É excelente,
  mas é maximalista e se deforma o tempo todo: o oposto de um fundo calmo com silhueta preservada.
- **Ordinary Folk**: muito forte em 2D, personagens e lançamentos (Google, Procreate, Webflow).
  Vale o curso de bastidores na School of Motion como estudo de ofício, mas não achei um trabalho
  3D de marca em loop documentado que se aplique aqui.
- **Linear, Spotify, Airbnb**: não achei making-of público de um ident 3D. O Airbnb (DesignStudio,
  2014) vale só a ideia de um símbolo que "qualquer um desenha"; o resto não se aplica.

---

## 2. O que separa logo motion premium de "logo reveal de template"

| Dimensão | Template | Premium |
|---|---|---|
| **Ideia** | O efeito é o assunto: partículas convergindo, estilhaço, fumaça, faixas de luz, glitch, ouro | Uma ideia, tirada do significado (ref. 7, 8). Dá para dizer a frase do movimento em 10 palavras ("a luz do pedido passa por cada estação e volta à mesa") |
| **Timing** | Tudo chega junto, numa batida. Ease-in-out padrão em tudo, ou linear robótico | **Sobreposição**: peças com 2–6 quadros de atraso entre si. Curvas **assimétricas** (chegada mais longa que partida). **Pausas** reais. Uma curva da casa (ref. 7, 14) |
| **Peso** | Tudo quica (overshoot elástico) ou flutua sem massa | Massa coerente. Peça pesada demora a acelerar e assenta com overshoot ≤ 1% ou nenhum, em 2 tempos (aproxima, para, encaixa). O contato é visível (sombra de contato apertando, reflexo mudando) |
| **Material** | Cromo, ouro, vidro perfeito, plástico liso | **Uma** matéria crível com microimperfeição: rugosidade variando 5–10%, vidrado que acumula na borda, chanfro real com o raio da marca. Cerâmica, metal escovado e pedra fosca leem como "feito à mão" |
| **Luz** | Reflexo de lente, bloom forte, varredura de brilho genérica | Luz com motivo: uma principal grande e suave, um recorte para separar escuro de escuro (ref. 11), sombra de contato. A luz pode ser o "ator" que revela, no lugar do efeito |
| **Câmera** | Giro de 360° em volta do logo, zoom rápido, mudança de foco com bolas de bokeh | Travada ou com deriva mínima e fisicamente plausível. Lente longa (85–135 mm equivalentes) para não deformar. Profundidade de campo discreta e quase fixa |
| **Imperfeição** | Zero (CG "limpo demais") ou ruído aleatório por cima | Imperfeição **dirigida**: variação de material e de 1–2 quadros no timing entre peças iguais. Nunca tremor de câmera |
| **Contenção** | Mais é mais: fumaça, faíscas e flares no mesmo plano | Poucos elementos (ref. 14). Espaço negativo. Uma matéria e um gesto por peça (ref. 10). Saber parar |
| **Final** | O logo "aparece" e o motion termina num brilho | A forma final é **a marca oficial exata** (proporção, vãos, ordem de opacidade). O motion termina em repouso, não em flash |
| **Som ausente** | Momentos de impacto + flash + tremor, desenhados para um "whoosh". Sem som, parecem vazios | Ritmo **visível**: contato marcado por luz (o reflexo correndo pelo chanfro no encaixe), ritmo por fase (ref. 3). Nada que "peça" som |

Regras de bolso de execução (validar na bancada):
- Ao assentar, um deslocamento de **1–2 quadros a 30 fps** entre peças "iguais" é o bastante
  para tirar o ar de CG. Mais que 6 quadros vira atraso visível.
- Uma peça que percorre 10% do quadro precisa de pelo menos ~0,8–1,2 s para parecer pesada. Em
  menos de 0,4 s ela parece leve, de plástico.
- O curve editor do Blender começa em Bézier com alças automáticas, o que faz tudo "flutuar".
  **Toda curva é desenhada à mão**, ou vem de expressão (`sin`, `smoothstep`) com período inteiro
  de T.

---

## 3. Princípios para motion de fundo de login

### 3.1 O que distrai (evitar)
- Movimento **na periferia** de quem olha o formulário: a atenção vai para ele sem querer (NN/g).
  No nosso layout, a periferia são o canto inferior esquerdo (texto) e as bordas do painel.
- **Começos abruptos**: algo que estava parado e dispara. Deslizar para dentro chama mais atenção
  que aparecer em fade.
- **Coisas vindo na direção da câmera** (crescer depressa na tela): é o gatilho de atenção mais
  forte que existe.
- **Variação de brilho na tela inteira** (pulsar, piscar, a cena "respirando" de claro a escuro).
  Mesmo lenta, a periferia percebe.
- **Detalhe fino que se mexe**: grão, partículas, cintilação, cáusticas. Também é o que mais gasta
  bitrate e o que o encoder mais estraga.
- Loop curto demais (menos de ~8 s): a repetição fica óbvia. Corte de câmera: dentro de um loop de
  fundo, não existe.
- Mais de um acontecimento ao mesmo tempo.

### 3.2 O que acalma
- Movimento **contínuo, previsível e periódico**, com ciclos longos. Regra de bolso: oscilações
  secundárias com período **≥ 4 s** (mais lentas que a respiração em repouso).
- Amplitude pequena e **fase** em vez de sincronia (refs. 2 e 3): a onda passa, ninguém pula.
- Valores escuros e quentes, cor contida, uma única cor de acento (a terracota).
- Easing contínuo: nada para seco, nada parte seco.
- Repouso real em parte do loop. O quadro parado também é design.

### 3.3 Velocidade (regras de bolso)
- Fases calmas: nenhuma peça percorre mais que **~2% da largura do quadro por segundo**. Rotações
  ficam abaixo de **~5°/s**.
- Momento principal: pico de até **~8–10% do quadro por segundo** e **≤ 1,5 s** de duração.
  Rotações abaixo de ~30°/s.
- Luz andando sobre superfície (um reflexo correndo pelo chanfro) pode ser mais rápida que a
  geometria, porque não desloca massa. É o melhor jeito de dar vida sem mexer na silhueta.

### 3.4 Contraste e mapa de zonas (do layout do `BRIEF.md`)
- **Superior esquerdo** (marca HTML + "Restaurant OS") e **inferior esquerdo** (título e texto,
  até 440 px): os valores mais escuros da cena. Nenhum reflexo especular ou movimento rápido passa
  por lá. Regra de bolso: no máximo ~1 stop acima do fundo `#181610`.
- **Superior direito**: botão de pausa de 44 px. Calmo também.
- **Centro / centro-direita**: onde mora a marca e o único lugar com reflexo forte. O gradiente
  HTML escurece topo e base, então a ação deve ficar na **faixa vertical do meio**.
- **Recorte**: o vídeo quadrado entra com `cover` e `center 55%`. Em 1920×1080, perde ~15% da
  altura. Entre 821 e 1100 px, perde as laterais. O recorte mobile é **largura total × 2/3 da
  altura, centralizado** (`encode-login-motion.mjs`). Portanto: marca inteira dentro dos **2/3
  centrais da altura**, com folga. Regra de bolso: marca com altura ≤ ~45% do quadro. Toda a ação
  dentro dos ~70% centrais da largura.
- O reflexo mais brilhante ocupa **< 1–2% da área**. O brilho médio do quadro varia **< ~10%**
  ao longo do loop.
- **Duas marcas na tela**: a marca HTML pequena no canto e a marca 3D grande no centro. A 3D
  precisa ler como **objeto/escultura** (material, luz, volume), não como um segundo logo chapado.
  Senão, parece duplicação.

### 3.5 Quantos acontecimentos por loop
- **1 acontecimento principal** por loop, mais **um comportamento rítmico contínuo**. São no
  máximo 3–4 acentos secundários, todos do **mesmo tipo** (a mesma "frase" repetida em fase, como
  um metrônomo), para lerem como uma coisa só.
- Calma de **≥ 2–3 s** entre acentos, e **nunca dois ao mesmo tempo**.
- Proposta de duração: **T = 16 s**, dentro do pedido de 15–20 s. Dá 4 batidas de 4 s (uma por
  estação) e 2 metades de 8 s. São 480 quadros a 30 fps ou 960 a 60 fps.

### 3.6 Como esconder a emenda (lista de verificação para o Blender)
1. **Todo** movimento (peças, luz, câmera, ruído de material, intensidade de lâmpada) é periódico
   em T, ou em T/2, T/4 (divisores inteiros). Use expressão em `#frame` ou F-curve com modificador
   Cycles.
2. Render dos quadros **1…N**. O quadro N+1 (= quadro 1) **não** é renderizado: duplicá-lo causa
   uma parada perceptível na emenda.
3. **Motion blur** no quadro 1 amostra o instante anterior. Ele só bate se o estado em t = 0 for
   igual ao de t = T, o que o item 1 garante.
4. **Nada de simulação** (corpo rígido, pano, partícula, fumaça): não fecha em loop. Se for
   indispensável, renderize 2T e misture a segunda metade com a primeira.
5. Ruído animado sem vai-e-volta: círculo no espaço do ruído ou mistura cruzada (§1, recursos).
6. **Semente fixa** + denoise + amostras suficientes. Semente animada vira granulado que "ferve" e
   custa bitrate. Teste a estabilidade temporal em sequência, não no quadro solto. O ruído azul
   (4.2+) ajuda.
7. Ponha a emenda no **momento mais calmo** do loop. Em alguns navegadores, o `<video loop>` dá
   um micro-engasgo ao voltar ao início, e o repouso o esconde. Esse repouso também é o **quadro 1
   = poster**.
8. Teste objetivo: a diferença (SSIM/PSNR) entre o **quadro N e o quadro 1** tem de ter a mesma
   ordem de grandeza da diferença entre **dois quadros consecutivos quaisquer**. Depois, vigie o
   vídeo codificado rodando 10 voltas no navegador real.

### 3.7 Bytes (o orçamento muda a estética)
- 2.000.000 B ≈ 16 Mbit. Em 16 s, isso dá **~1,0 Mbit/s** no desktop a ≤ 30 fps. O mobile (700 kB)
  fica em ~0,35 Mbit/s. Na faixa de alta taxa (9 MB / 3 MB), ~4,5 / 1,5 Mbit/s.
- O H.264 gasta bits com **o que muda**. Superfície parada com detalhe rico (vidrado, gravação na
  mesa, textura de pedra) quase não custa nada com câmera travada. A mesma textura com câmera
  derivando custa caro. Conclusão: **o detalhe que o dono pediu cabe no orçamento se morar no que
  não se mexe**.
- Gradiente escuro em 8 bits faz **faixas**. Remédios: dither **estático** aplicado na composição
  (o mesmo padrão em todo quadro custa pouco) e `aq-mode` do x264 voltado a cenas escuras. Teste
  no encoder real, com o SSIM ≥ 0,97 do gate.
- `yuv420p` guarda a cor em meia resolução. Linha fina e saturada de terracota sobre escuro
  **borra a cor**. O anel (traço de 1,5/48 da marca) deve ser lido por **luminância** (luz quente
  clara), não só por croma.

---

## 4. Três ideias para a marca se mover contando "coordenação / ritmo de um restaurante"

Geometria útil, medida no path do `BrandMark.tsx` (o anel é o **último** elemento desenhado, por
cima de tudo, com opacidade 0,25):
- O anel ocupa a faixa de raio 10,75 a 12,25. Ele **atravessa as 8 pontas de braço** dos quatro L.
  Por exemplo, entra no braço horizontal do L superior esquerdo pela borda interna (y = 15) e sai
  pela ponta (x = 20, y ≈ 12,4–14,0).
- Ele fica visível em 8 trechos: os **4 vãos** entre estações (no alto, à direita, embaixo, à
  esquerda) e as **4 reentrâncias** dos cantos, nas diagonais. Na diagonal, passa a ~0,27 unidade
  do canto interno arredondado (raio 0,5), sem tocá-lo.
- No 2D chapado, sobre os L de opacidade 1 o anel some (mesma cor). Sobre os de 0,72 ele aparece
  como uma faixa levemente mais forte.
- Leitura: **o anel literalmente costura as quatro estações**. Em 3D, isso pede um anel que passa
  **por dentro** das peças: um canal ou túnel nas pontas dos braços, ou um fio embutido. Não um
  anel solto flutuando na frente.

Base comum às três ideias:
- **Matéria**: terracota cerâmica. As peças de opacidade 1 ganham **vidrado** (Coat brilhante,
  subsurface quente de raio curto). As de 0,72 ganham **biscoito** (cerâmica sem vidrado, fosca,
  um pouco mais escura). É a opacidade traduzida em acabamento, nunca em transparência.
- **Mesa**: superfície escura quente (`#181610`–`#1a160f`), pedra ou cerâmica fosca com detalhe
  estático (sulco fino sob o anel, quatro marcas minúsculas nas reentrâncias das diagonais, leve craquelê).
- **Ponto central**: porcelana iluminada **por dentro**, como uma luminária sob a louça. É a
  "mesa compartilhada" viva, sem neon.
- **Câmera**: quase frontal ao plano da marca (≤ 20–25° fora do eixo, para ler a marca no
  poster), lente longa, travada ou com deriva elíptica de 1–2° fechada em T.
- **Luz**: principal grande e suave vindo do alto (fora de quadro), recorte quente de trás à
  direita para desenhar os chanfros. Raio externo de 6/48 e interno de 0,5/48 modelados de verdade.
- **Geometria**: importada do path SVG do `BrandMark.tsx`, nunca redesenhada no olho.

### Ideia 1 — "A volta do pedido" (o passe) · *recomendada para o primeiro protótipo*
**A frase:** a luz de um pedido corre pelo anel. Cada estação responde quando ela passa, e uma
vez por volta as quatro respiram juntas.

**Inspiração:** *Kinetic Rain* (as partes respondem uma à outra), pontos do Google (caminho
geométrico fixo, papéis diferentes), *Field of Play* (gesto com a duração do trabalho),
Margolin (ritmo é fase).

**O que se vê:** uma conta de luz quente, do tamanho de ~2× o traço do anel, percorre o canal do
anel em velocidade constante, uma volta em 16 s (22,5°/s). Como o anel atravessa as pontas dos
braços, a conta **entra na cerâmica** e acende a peça por dentro: o subsurface da porcelana brilha
morno em volta do túnel. Ela sai na reentrância do canto, de frente para a mesa central, entra no
outro braço e sai no vão seguinte. É o pedido passando **por dentro** de cada estação. Nesse
momento, o L faz um **gesto próprio**, mínimo (≤ 2–3% do tamanho da marca, ≤ 3–4° de inclinação),
e o reflexo corre pelo chanfro. Proposta de papéis, a validar com o dono, em sentido
horário a partir do alto à esquerda:
- **salão** inclina para o centro, como quem serve;
- **cozinha** sobe e assenta firme (mais pesada, assentar mais longo);
- **entrega** desliza um pouco para fora e volta;
- **caixa** dá um clique curto e preciso.

| t (s) | Acontece |
|---|---|
| 0–1,4 | **Repouso = poster**: marca exata, conta de luz às 9h no vão esquerdo, anel em 0,25 |
| 2 | Conta na reentrância do **salão** (315°), depois de atravessar o braço vertical: gesto de −0,6 a +1,2 s |
| 6 | Reentrância da **cozinha** (45°) |
| 7,6–9,2 | **Principal: "mesmo ritmo"**. Com a conta às 3h (centro-direita, a zona focal), as quatro estações fazem juntas um aceno de 0,5–1% para o centro, o anel sobe de 0,25 para ~0,4 e o ponto central aquece. Uma vez só |
| 10 | Reentrância da **entrega** (135°) |
| 14 | Reentrância do **caixa** (225°) |
| 15,2–16 | Volta ao repouso. A conta chega às 9h e a emenda cai na calma |

**Por que é forte:** conta "Recebe → Conecta → Cuida" sem palavra. A marca nunca some. É barata
de fechar em loop (tudo é ângulo = 2π·t/T) e barata em bytes (pouca coisa se mexe, e pouco).

**Riscos:** a conta de luz virar "loading spinner" (resposta: a luz é lenta, morna, mora num canal
físico e some dentro das peças, e as estações reagem); os 4 gestos ficarem fofos (resposta:
amplitudes mínimas e massa crível); o brilho por dentro custar render (resposta: subsurface de
raio curto e uma lâmpada pontual pequena presa à conta, com custo testado em 10 quadros antes da
noite).

### Ideia 2 — "A casa abre" (respiração do serviço)
**A frase:** no pico do serviço as quatro estações abrem espaço, e depois se fecham de novo
exatamente na marca.

**Inspiração:** Tendril × Maxon (montagem suave com luz e sombra), ART+COM BMW (a forma
negociada), Wannerstedt (encaixe exato), ManvsMachine (mecanismo crível).

**O que se vê:** cada L corre em um **trilho** diagonal visível na mesa, um sulco que justifica a
trajetória. Elas saem em sequência horária com ~0,25 s entre si e se afastam ~10–15% do tamanho
da marca. O anel se expande com elas como uma fita de tensão (o raio cresce e o traço afina). O
ponto central sobe um pouco: a mesa posta. Com a casa aberta, aparecem os **detalhes escondidos**:
a face interna vidrada dos L e as gravações da mesa sob as peças. Depois, cada peça volta e
**assenta em 2 tempos** (aproxima, para, encaixa os últimos 0,5%), sem quique.

| t (s) | Acontece |
|---|---|
| 0–3 | Repouso = poster (marca fechada, exata) |
| 3–7 | Abertura escalonada (horária) |
| 7–9,5 | **Principal: a casa aberta**. Pausa, a luz passeia pelas faces internas |
| 9,5–13,5 | Fechamento escalonado, encaixe em 2 tempos |
| 13,5–16 | Repouso. Emenda na calma |

**Por que é forte:** é o "mechanical assembly" premium sem nunca destruir a marca (ela continua
legível aberta, só com vãos maiores). E entrega o "detalhe" pedido.

**Riscos:** virar "logo reveal" se a abertura for grande ou rápida demais; a translação das quatro
peças ao mesmo tempo gastar bitrate (resposta: velocidade baixa, câmera travada); com câmera
frontal, a abertura é só 2D (resposta: uma leve elevação em z junto com a saída).

### Ideia 3 — "A onda da mesa" (mesa de pinos)
**A frase:** a marca é um relevo numa mesa de centenas de pinos cerâmicos. Do ponto central partem
ondas que atravessam as estações sem desmanchá-las.

**Inspiração:** Margolin (milhares de peças, uma onda), *Kinetic Rain* (campo de peças calmante),
Stripe (vida contínua sem evento).

**O que se vê:** um campo de pinos quadrados de cantos arredondados (Geometry Nodes: Grid →
Instance on Points → altura = relevo da marca pela distância ao SVG + onda pela distância ao
centro). Em repouso, os pinos dentro da silhueta ficam erguidos e o resto, rente e mais escuro.
Uma luz rasante desenha o relevo. Pulsos circulares saem do ponto central. Ao passar por cada L, a
onda faz os pinos da estação subirem em cascata e voltarem. O anel é o lugar onde a onda fica, por
um instante, mais clara.

| t (s) | Acontece |
|---|---|
| 0–1,5 | Repouso = poster (relevo nítido da marca) |
| 2 | Pulso fraco |
| 6,5 | **Principal: pulso forte**. As quatro estações ondulam em fase, uma após a outra |
| 11 | Pulso fraco |
| 13,5–16 | Repouso. Emenda na calma |

**Por que é forte:** é a imagem mais rica em detalhe e a mais "sistema" (muitas partes, um
ritmo).

**Riscos (os maiores):** os raios de 6/48 da marca viram degraus (o pino precisa ser ≤ 0,5
unidade, ~9 mil instâncias). Centenas de peças se mexendo pesam no H.264 a 1 Mbit/s. É a ideia
mais distante da marca chapada, então a leitura do logo no poster é a mais frágil.

**Recomendação:** prototipar as três como **animatic em cinza** (EEVEE ou viewport, 16 s, câmera
final), compostas sobre o layout real do login, com o gradiente e o texto por cima, e julgar na
tela. Só depois disso vem o Cycles. A minha aposta é a **Ideia 1** como base, com o assentar em 2
tempos e os trilhos da Ideia 2 como vocabulário de detalhe.

---

## 5. Armadilhas a evitar

### 5.1 Fidelidade à marca
- **A marca tem simetria de 180°, não de 90°** (coordenadas do `BRIEF.md`).
  - Os L de opacidade 1 (alto à esquerda, baixo à direita) medem **13 × 12** unidades. Os de
    0,72 (alto à direita, baixo à esquerda) medem **13 × 13**.
  - O vão horizontal entre colunas é **8**; o vertical entre linhas é **9**.
  - Girar a marca inteira 90°, ou espelhá-la, troca a diagonal da opacidade e as medidas 12/13.
    Só um giro de **180°** (ou 360°) devolve a mesma marca.
  - Se uma estação "passa" para a posição da vizinha, ela não encaixa exata. Confirmar no
    `BrandMark.tsx` se o 12/13 é intencional (correção óptica) antes de "corrigir".
- A forma final precisa ser **a marca oficial exata**: proporção, vãos, ordem 1/0,72, anel de
  0,25. Compare um quadro de repouso sobreposto ao SVG.
- Opacidade 0,72 feita como **transparência real** em 3D vira bagunça visual (vê-se a mesa
  através). Traduza em acabamento ou valor.
- Anel modelado como aro solto **na frente** das peças: contradiz a marca. No SVG, o anel cruza
  as 8 pontas de braço e aparece nos 4 vãos e nas 4 reentrâncias (§4). Cuidado também com a
  espessura: 1,5/48 é fino, e no recorte mobile vira poucos pixels.
- Desmontar, deformar, derreter ou "morfar" a marca: proibido pelo bom senso (e pelas regras da
  Dropbox, ref. 14) salvo se ela se remonta exata e a desmontagem conta o significado.

### 5.2 Linguagem
- Clichês de template: partículas convergindo, faíscas, reflexo de lente, faixas de luz, glitch,
  estilhaço, fumaça revelando, ouro/cromo, giro de 360°, zoom de impacto, tremor de câmera.
- Literalidade: a cozinha já foi reprovada. Nada de prato, panela, comanda ou mini-restaurante.
  "Estação" é abstrata.
- Revelação repetida: um "logo aparecendo" a cada 16 s, durante minutos de digitação, cansa. A
  marca fica legível **em ≥ 85–90% do loop**.
- Movimento **vai-e-volta** (ping-pong, ou o `sin` no W do ruído): lê como rebobinar.
- Tudo com o mesmo easing automático do Blender (flutua), ou linear (robô).
- Gestos "fofos" ou elásticos demais para uma ferramenta de trabalho. O tom é "equipe
  coordenada", não mascote.

### 5.3 Tela de login
- Brilho especular ou movimento rápido nos cantos esquerdos (texto e marca HTML) ou no canto do
  botão de pausa.
- Ação fora da faixa central: o `cover` corta de 15% da altura até as laterais, e o mobile só vê
  os 2/3 centrais da altura.
- Quadro 1 feio: ele é o poster e é tudo o que o modo leve e o movimento reduzido mostram.
- Brilho médio pulsando, vinhetas que respiram, flashes.

### 5.4 Técnica de render e entrega
- Simulações que não fecham em loop. Quadro N+1 duplicado. Motion blur quebrando a emenda.
- Denoiser "fervendo" em áreas escuras com subsurface (cerâmica escura tem pouco sinal). Teste a
  sequência, não o quadro.
- Gestão de cor: o AgX (padrão desde o Blender 4.0) dessatura altas luzes saturadas, e a
  terracota tende a pêssego ou amarelo no reflexo. Renderize uma amostra chapada e compare o pixel
  com `#e4502a`/`#c33c18` antes de aprovar a luz. Escolha a transformação de visualização de
  propósito.
- Bitrate: grão, partículas, cáusticas, bokeh e câmera em movimento constante consomem o ~1 Mbit/s.
  O encoder devolve como borrão e blocos.
- Faixas no gradiente escuro (8 bits) e cor borrando no anel fino (`yuv420p`).
- Orçamento de render: 4–6 h numa noite para 480 quadros dá **~30–45 s por quadro** em 2048².
  Vidro com cáustica e subsurface com muitos saltos estouram isso. Feche o look com amostras baixas
  e EXR multicamada, e acerte no pós (ref. 13).

---

## Fontes

- ART+COM, Kinetic Sculpture: <https://artcom.de/?p=528> · <https://coolhunting.com/culture/bmw-kinetic-scu/>
- ART+COM, Kinetic Rain: <https://mymodernmet.com/art-com-kinetic-rain-singapore/> · <https://www.dezeen.com/?p=228702>
- Reuben Margolin: <https://www.reubenmargolin.com/about/> · <https://bcnm.berkeley.edu/news-research/916/revisited-the-peaks-and-valleys-of-kinetic-sculpture>
- ManvsMachine, Air Max Day '16: <https://mvsm.com/project/air-max-day-16> · <https://itsnicethat.com/articles/man-vs-machine-nike-air-max-day-2016-060416>
- Andreas Wannerstedt: <https://designwanted.com/andreas-wannerstedt-interview/>
- Tendril × Maxon: <https://www.maxon.net/en/article/maxon-unveils-a-new-corporate-identity>
- Google identity: <https://design.google/library/evolving-google-identity/> · <https://motionographer.com/2015/11/09/interview-motion-design-and-the-google-identity/>
- DixonBaxi, Premier League: <https://www.designweek.co.uk/issues/15-21-august-2016/dixonbaxi-looked-give-premier-league-brand-new-life-screen/> · <https://www.itsnicethat.com/news/dixonbaxi-premier-league-field-of-play-120816>
- BUCK × IBM: <https://buck.co/work/ibm-design-language> · <https://www.ibm.com/design/language/animation/overview/>
- Apple, logos de evento: <https://appleinsider.com/articles/20/10/06/apple-continues-its-ar-invite-trend-with-hi-speed-event-page> · <https://www.cultofmac.com/?p=828686>
- Apple, Liquid Glass: <https://www.apple.com/newsroom/2025/06/apple-introduces-a-delightful-and-elegant-new-software-design/>
- Stripe, gradiente: <https://tympanus.net/codrops/2022/09/26/how-to-recreate-stripes-lava-lamp-gradient-with-three-js> · <https://alexharri.com/blog/webgl-gradients>
- basement.studio × Vercel Ship: <https://basement.studio/post/behind-the-ship>
- Dropbox motion: <https://brand.dropbox.com/motion>
- Builders Club × Baidu: <https://www.itsnicethat.com/articles/builders-club-raven-h-baidu-3d-film-151217>
- NN/g, animação e atenção: <https://www.nngroup.com/articles/animation-usability/>
- WCAG 2.2.2: <https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html>
- Blender: <https://docs.blender.org/manual/en/latest/editors/graph_editor/fcurves/modifiers.html> · <https://docs.blender.org/manual/en/latest/render/shader_nodes/shader/principled.html> · <https://developer.blender.org/docs/release_notes/4.2/cycles/> · <https://entagma.com/courses/geometry-nodes/> · <https://cgcookie.com/community/8556-want-to-loop-a-noise-texture-here-s-a-way-to-do-that>
- Faixas em gradiente / dithering: <https://www.forasoft.com/learn/video-quality/articles-vqm/banding-gradient-steps>
