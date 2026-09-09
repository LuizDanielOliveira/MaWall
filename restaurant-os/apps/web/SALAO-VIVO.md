# Mawall · Salão vivo

Implementação local na branch `codex/salao-vivo-personalizavel`, baseada na main
`97e39d44bd6ed7fb1a6e7e16b4eb20e2a82d79f9`.

## Abrir

Na raiz `restaurant-os`, com as dependências instaladas:

```sh
pnpm dev:studio
```

Abra `http://localhost:4173`. A demonstração usa dados ilustrativos e salva
somente neste navegador. No aplicativo autenticado, abra **Mapa do salão →
Salão vivo · 3D**. Esse modo usa o mapa e os vínculos reais existentes.

Para gerar a demonstração como um único HTML que abre sem instalar nada:

```sh
node scripts/build-studio-standalone.mjs /caminho/Mawall-Salao-Vivo.html
```

O comando `pnpm dev` continua iniciando o workspace original. O pequeno
`dev-entry.mjs` também reconhece o par `--host`/`--port` usado pelo executor de
prévia local para abrir a entrada isolada.

## Personalização

- 63 opções paramétricas: mesas, cadeiras, sofá, bar, caixa, cozinha, plantas,
  estante, paredes, portas, janelas, divisórias, escadas, áreas de piso, floreiras,
  pendentes, quadros botânicos, balizadores e tapetes de entrada.
- Arrastar, girar, dimensionar, duplicar, bloquear, excluir e vincular mesas.
- Materiais, cores de acabamento e estofado, piso, paredes, marca e iluminação.
- Ambientes separados, zoom, câmera, grade, encaixe, etiquetas, desfazer/refazer.
- Projetos JSON com modelos GLB incorporados; rascunhos recuperáveis na sessão.

Objetos do catálogo são construídos com geometrias, portanto cada peça continua
editável. A capacidade cadastrada e as comandas não mudam ao editar cadeiras
visuais. Duplicar uma mesa cria uma peça sem vínculo operacional.

## Integração e limites

`FloorSection` carrega o editor sob demanda. O salvamento usa a API existente
`saveFloorMapLayout`, exige permissão e autoridade de leitura, e envia
`expectedVersion`. Um conflito conserva o rascunho. Metadados desconhecidos,
vínculos e posições existentes são preservados também pelo editor antigo.

GLBs personalizados são guardados em IndexedDB neste dispositivo: até 4 MB por
arquivo, 12 modelos diferentes e 30 MB por projeto exportado. Devem ser
autossuficientes, sem recursos externos ou compressões que exijam decodificadores.
O salvamento na API recusa projetos com GLBs locais, pois o sistema ainda não
possui armazenamento compartilhado desses arquivos. Para disponibilizá-los a
todos os usuários será necessário um fluxo de upload e URLs por restaurante.

O motor principal usa WebGL/Three.js. Quando a GPU está indisponível, a mesma
geometria é projetada pelo SVGRenderer oficial. Essa alternativa não reproduz
sombras, texturas nem o acabamento físico do WebGL, e custa mais CPU. Plantas
muito grandes e dispositivos lentos ainda precisam de avaliação de desempenho.

Nenhuma migração de banco é necessária. Esta entrega é local: não foi publicada,
mesclada à main nem validada com gravações em produção.

## Validação

- Build completo do aplicativo e checagem TypeScript.
- 31 testes de modelo, autoridade e concorrência nesta revisão, incluindo as 63 opções de catálogo.
- Prévia no navegador: seleção, material, formato, dimensão, cadeiras, arrastar,
  desfazer/refazer e ambientes. Dados operacionais da prévia são ilustrativos.

O motor 3D entra em um pacote carregado sob demanda; o build continua avisando
sobre o tamanho do pacote Three.js. A importação local não é um serviço de
modelos compartilhados e não deve ser apresentada como tal.

## Revisão do acabamento visual

A segunda revisão inclui encostos estofados completos, veios nos tampos, bar
e cozinha equipados, parquet em espinha de peixe, vegetação e arandelas.
As miniaturas da seleção agora mostram a cor, o material e o formato atuais.
Sombras de contato funcionam nos dois renderizadores. No WebGL, um ambiente
procedural acrescenta reflexos suaves em metal e pedra sem baixar arquivos HDR.

A alternativa SVG ainda tem limites de oclusão entre superfícies próximas e
não reproduz integralmente o acabamento físico do WebGL. A subdivisão limitada
das faces grandes reduz esse defeito. As capturas neste ambiente usam SVG;
o código do caminho WebGL foi compilado, mas não foi validado visualmente aqui.

A demonstração detalhada usa outra chave local, preservando o arquivo e o
projeto de demonstração anteriores. Isso não migra nem modifica mapas reais.

## Ateliê e coleção ampliada

O catálogo passou a ter seis categorias com busca entre categorias, uma lista de
peças no ambiente, quatro conjuntos prontos e três paletas. Conjuntos são
adicionados sem substituir a planta; cada aplicação pode ser desfeita inteira.
A busca de espaço considera o contorno rotacionado e as cadeiras. Os avisos são
estimativas de sobreposição visual, não uma validação normativa de circulação.

A coleção inclui cozinhas industrial, bistrô, pizzaria, sushi e grelhados;
pia/preparo/geladeira; quatro caixas; dois bares; cadeiras de palhinha, veludo,
industrial e varanda; banquetas, bancos, sofá e mesas postas. Há portas de
madeira, vidro, dupla e portal, janela arqueada, divisórias, letreiros, oliveira,
palmeira, luminárias, carrinho de serviço, cardápio e adega.

O letreiro possui nome, complemento opcional, três estilos e visibilidade.
Placas e menus aceitam texto próprio; peças também aceitam elevação. As letras
usam fonte local incorporada, sem downloads. WebGL usa letras em relevo; o
renderizador de compatibilidade projeta o conjunto inteiro para evitar letras
cortadas pela ordenação de triângulos.

Modelos detalhados agrupam geometrias: mesas usam 20–22 meshes em vez de
175–281, sem retirar detalhes. As miniaturas só são geradas durante a edição,
para a seleção e a categoria consultada, e ficam em cache na sessão.

Salvar/importar preserva variantes, letreiro e elevação. Remover uma mesa do
layout não a projeta de volta no próximo carregamento. Somente mesas podem ter
vínculos operacionais. Cancelamento de arraste libera a câmera. Bloqueios
protegem posição e aparência, e exportação valida o documento antes de gerar
um arquivo que será reimportado.

A demonstração Ateliê usa outra chave local e inclui uma varanda ilustrativa;
não altera os projetos de demonstração anteriores. Antes de promover a versão,
ainda é preciso validar aparência/desempenho WebGL nos dispositivos-alvo e a
integração autenticada em homologação. GLBs compartilhados continuam dependendo
do armazenamento por restaurante descrito acima.

O modo sem GPU mantém a projeção oficial fora do DOM e mostra um Canvas2D,
com descarte de quadros antigos e miniaturas WebP compactas. Isso reduz o custo
de elementos e imagens na página, mas cenas com cerca de 117 mil faces ainda
levam segundos para atualizar no ambiente de teste sem GPU. Esse modo é uma
alternativa de compatibilidade, não a configuração recomendada para editar
salões muito detalhados. O caminho WebGL permanece como motor principal.

## Materiais e botânica

A revisão de materiais acrescenta folhas curvas com nervuras e UVs, ramificações
irregulares, palmeiras em alturas diferentes e jardineiras com maior volume.
Cozinhas receberam bordas arredondadas, perfis curvos de panelas e garrafas,
azulejos com rejunte, louças esmaltadas e utensílios de preparo.

Sete conjuntos de microtexturas são gerados localmente e compartilhados por
canvas: madeira, pedra, cerâmica, inox escovado, pintura, tecido e folhas. A cor
personalizada continua sendo aplicada ao material. O parquet orienta os veios
por régua. Os batches preservam UVs e mantêm separados os materiais físicos;
as texturas são liberadas pelo provedor, nunca pelas peças que as compartilham.

No WebGL, um ambiente de reflexão com janelas e faixas de luz produz destaques
em metal, vidro e verniz. É iluminação baseada em ambiente, não um espelho em
tempo real da planta. Sombras de 2048 px ajustam sua área às dimensões do salão.
Vidro transmissivo fica restrito a pequenas vitrines. O catálogo usa o mesmo
ambiente de reflexão do salão. Não há imagens ou HDRs baixados de terceiros.

“Ver objeto de perto” enquadra a seleção. O enquadramento é uma fotografia da
posição da câmera; arrastar ou redimensionar a peça não move a câmera junto.
“Enquadrar salão” volta à vista geral. Essas ações não alteram o projeto.
Na prévia, mover a cozinha de X=9,2 m para X=9,4 m manteve a câmera estável;
desfazer restaurou a posição. Trocar para nogueira preservou todas as medidas,
e desfazer recuperou o acabamento anterior.

Nesta revisão, os 31 testes de projeto/autoridade/concorrência passaram. Foram
verificados também UVs, normais, limites dos modelos, separação dos materiais e
o descarte de batches sem liberar mapas compartilhados. TypeScript e os builds
do aplicativo e da demonstração passaram. A cena de demonstração passou de
aproximadamente 117 mil para 141 mil faces na projeção SVG.

A inspeção visual deste ambiente continua limitada ao SVG: ela confirma formas,
composição e controles, mas não comprova os reflexos, microtexturas, sombras
WebGL ou desempenho em GPU. A alternativa SVG usa a sobreposição padrão de
meio pixel entre triângulos para reduzir fissuras de antialiasing; ainda pode
apresentar oclusão imprecisa entre superfícies próximas. A demonstração de
materiais usa outra chave local e conserva os projetos anteriores.

## Clientes arcade e marcadores de mesa

Os marcadores mostram número e ícone de situação; nome completo, situação e
quantidade informada aparecem ao apontar, focar pelo teclado ou selecionar.
Durante os movimentos, uma etiqueta curta sinaliza chegada, saída ou troca.

Os personagens são uma representação ilustrativa do atendimento:

- Ao abrir uma nova sessão, um grupo aparece na entrada configurada, percorre
  uma trajetória curta e ocupa as cadeiras visuais.
- Ao encerrar, o grupo sai; mudanças de pedido ou pagamento não repetem entradas.
- Ao recarregar, as mesas em atendimento já aparecem ocupadas. A primeira
  resposta da API também hidrata sem reproduzir chegadas antigas.
- Transferir a mesma sessão conserva o grupo; aumentar ou diminuir a quantidade
  movimenta apenas os personagens visíveis correspondentes.
- Os avatares mantêm roupa, cabelo e identidade visual entre caminhada e mesa.

Em **Personalizar → Propriedades do ambiente → Clientes arcade**, é possível
ligar/desligar as animações e escolher a frente do ambiente, uma porta específica
ou a porta mais próxima da frente. A escolha sobrevive ao salvamento, mesmo
quando a API recria os identificadores dos objetos.

A trajetória é cenográfica: não faz rastreamento nem calcula circulação real.
Há no máximo seis personagens por grupo, limitados também pelas cadeiras
visuais, e três grupos em movimento simultâneo. Sem quantidade informada, a
representação usa até dois personagens; isso não cria nem altera a contagem
real. Mudança de ambiente, edição, aba oculta e preferência de movimento
reduzido encerram movimentos pendentes sem reproduzi-los ao voltar.

A caminhada usa sprites CSS sobre pontos projetados do salão e a Web Animations
API. O cenário não é redesenhado a cada passo. As mesas mantêm os personagens
3D sentados; o estado transitório das caminhadas não é salvo no mapa.

Na demonstração, **Simular atendimento** permite escolher uma mesa e de uma a
seis pessoas, abrir e encerrar. Essas sessões existem apenas na memória da
prévia; recarregar restaura os atendimentos ilustrativos iniciais. O salvamento
do projeto preserva a personalização, sem persistir o atendimento simulado.

Nesta revisão passaram 82 testes de projeto, autoridade, concorrência e ciclo
arcade, incluindo testes do hook React com timers, preferências e visibilidade
controlados. A projeção e o ciclo da animação também foram verificados com a
Web Animations API simulada, inclusive reposicionamento de câmera e limpeza
no desmontar. TypeScript e os builds completo e autossuficiente passaram. No
navegador foram conferidos abertura, bloqueio de abertura duplicada,
encerramento e os marcadores. A conferência de WebGL nos dispositivos-alvo
continua necessária antes de promover a branch.

## Equipe das estações

Cozinhas incluem um cozinheiro, caixas incluem um atendente e bares incluem um
bartender. São personagens ilustrativos vinculados à própria peça, também nos
mapas existentes. Não há cadastro de funcionários, escalas, atendimento de
mesas ou deslocamento de garçons nessa representação. Geladeira expositora e
totem de autoatendimento ficam sem personagem por padrão.

Ao selecionar a estação em Personalizar, os controles permitem mostrar/ocultar
o funcionário, escolher a cor do uniforme, colocar na frente ou atrás da peça,
ajustar a posição lateral e ligar/desligar gestos no modo Operação. O personagem
acompanha movimento, rotação, elevação, troca de ambiente e duplicação da peça.
Remover a estação remove o personagem; desfazer restaura o conjunto. Essas
preferências acompanham o projeto e o salvamento na API existente.

Os personagens mantêm tamanho próprio quando a estação é redimensionada.
Cozinheiro e bartender trabalham na frente de bancadas com prateleiras de fundo;
o caixa fica atrás do balcão. O lado e o deslocamento permitem adaptar o
posicionamento à planta. Não há cálculo de circulação ou escala de trabalho.

Os gestos 3D são curtos e espaçados, apenas no WebGL e no modo Operação.
Edição, aba oculta, movimento reduzido e renderização de compatibilidade
mantêm a pose estática, evitando redesenhar continuamente o salão sem GPU.

Validação desta adição: 12 novos testes do modelo de equipe, testes existentes
de projeto/autoridade/concorrência, checagem TypeScript e os dois builds
passaram. Um teste de integração React exercitou os controles reais do editor,
incluindo duplicação independente, arraste, desfazer/refazer, bloqueio e
permissões de salvamento. As geometrias foram conferidas em 36 combinações de
personagem e 25 poses por combinação, com três meshes por funcionário.
A inspeção no salão confirmou os três personagens no modo de compatibilidade;
a fluidez dos gestos e o acabamento WebGL ainda exigem inspeção no dispositivo
real, conforme o limite de validação visual descrito acima.

## Postos animados e custo de renderização

O caixa foi corrigido como um conjunto: o monitor e o teclado agora atendem
quem trabalha atrás do balcão, e a maquininha continua voltada ao cliente.
Clássico, compacto e caixa antigo receberam a correção; a recepção também
posiciona o livro para o atendente. Posições salvas e personalização permanecem
as mesmas.

Os funcionários receberam proporções mais compactas, rostos e uniformes
refinados e articulações separadas para cabeça e braços. Cozinheiro trabalha
a bancada, caixa alterna as mãos no teclado e bartender agita a coqueteleira.
O ciclo tem 3,8 segundos de trabalho e 1,8 segundo de pausa; as funções usam
fases diferentes no mesmo relógio limitado a 12 quadros por segundo. Os
movimentos alteram transformações, sem reconstruir geometria/material ou
atualizar estado React em cada quadro. São cinco meshes por personagem,
com limite verificado de 4.200 triângulos por modelo.

Sombras do salão ficam em cache durante os gestos. Mudanças na planta, ambiente,
iluminação, ocupação, edição ou modelos importados renovam o mapa de sombras.
A chegada assíncrona de um GLB também renova as sombras. Cabeça e braços
animados não exigem um novo passe de sombras em cada pose.

Vapor nas panelas e no café, calor no forno/grelha, recibo na impressora,
reflexos em copos e água na pia usam pequenos elementos CSS ancorados nos
objetos. Seus movimentos animam apenas opacidade e transformações e não
invalidam o cenário 3D. Há no máximo dois emissores por estação, com dimensões
e quantidade limitadas mesmo quando a peça cresce. Os pontos de origem
acompanham posição, rotação e medidas reais da variante.

A opção **Animar no modo Operação** controla gestos e efeitos, inclusive quando
o personagem está oculto. Edição, aba oculta, elementos fora de vista e
movimento reduzido pausam a animação. Os efeitos CSS também funcionam no modo
de compatibilidade; os gestos de cabeça e braços usam WebGL.

Nesta revisão, 89 testes passaram, cobrindo geometria/orientação dos caixas,
animação/limites dos personagens, posição dos efeitos, pausa e limpeza, cache
de sombras, persistência e autoridade do mapa. A orientação da tela foi
verificada por raycast a partir do funcionário e por renderização dos modelos.
Os renders animados usam as mesmas geometrias e funções de pose do editor;
não são captura de desempenho do aplicativo. O ambiente de navegador não
permitiu uma nova medição visual/FPS em GPU, portanto desempenho em hardware
real continua pendente antes de promover a branch.

### Equipe articulada, posição livre e estações completas

A revisão seguinte substitui o rig de cinco meshes por nove meshes estáticos
com cotovelos e punhos articulados, tronco e cabeça independentes. Pernas
arredondadas e afuniladas, postura assimétrica dos sapatos, cintura ajustada,
cabelo na nuca, costuras e amarrações nas costas tornam o personagem legível
em toda a volta. O limite verificado é de 6.000 triângulos por funcionário.
A cinemática dos braços mantém os segmentos conectados e posiciona as mãos
na altura de trabalho sem esticar os ossos.

As sequências agora incluem preparar/mexer/conferir, digitar/tocar a tela/
atender e misturar/servir. O ciclo usa 5,5 segundos de atividade e 1,3 de pausa,
com o mesmo teto de 12 quadros por segundo e pausas por visibilidade e movimento
reduzido. As transformações reutilizam os mesmos meshes, materiais e geometrias;
os mapas de sombras permanecem em cache durante as poses.

Em **Personalizar**, clicar no personagem abre **Funcionário** no inspetor.
Também é possível selecionar a estação e trocar de **Peça** para **Funcionário**.
Arrastar move apenas o personagem; há quatro lados rápidos, posição local X/Z,
direção independente, ajustes de 5 cm e retorno à posição automática. As setas
do teclado movem 5 cm (25 cm com Shift), R gira 45° e Delete oculta o funcionário.
Esses atalhos não removem ou giram a estação quando o funcionário está selecionado.
Um arrasto completo gera um único passo de desfazer. Bloqueio, perda de permissão,
cancelamento, múltiplos ponteiros e desmontagem encerram a captura corretamente.

As preferências opcionais `appearance.staff.placement`, `x`, `z` e `rotation`
viajam com o projeto, exportação e metadados do mapa. X/Z usam metros locais;
rotação usa graus no sentido horário, como a peça. O limite de ±50 m comporta
os quatro lados de estações no tamanho máximo permitido. Configurações antigas
`side`/`offset` continuam válidas; o deslocamento legado mantém seu limite de ±5 m.
Posição livre acompanha translação e rotação da estação sem redimensionar a pessoa.
O encaixe automático sem deslocamento salvo usa a zona de trabalho da variante.

As cozinhas deixam de ter um painel alto e liso atrás da bancada: proteção baixa
com acabamento dos dois lados, passagem aberta, prateleiras, nichos de louças e
marcenaria completam a visão do salão. Panelas têm interior, alimentos, rebites,
bordas e tampas; fornos têm cavidade, grades, assadeiras e vidro. Pizza, sushi,
grelha, pia, refrigerador e bares receberam detalhes na frente e no verso.
Os limites externos dos 14 modelos e as âncoras dos efeitos foram preservados.
A geometria continua agrupada por acabamento, com máximo verificado de 25.000
triângulos e 32 grupos de material por estação; o maior modelo atual tem 23.816.

Nesta revisão, **116 testes passaram**, incluindo interações reais dos componentes
React do editor, histórico, transformações com estações giradas, persistência,
articulações, envelope dos gestos, visibilidade dos nichos e interiores, materiais,
âncoras dos efeitos, cache de sombras e contratos de autoridade/concorrência.
As imagens de apresentação usam as geometrias e funções de pose reais em um
renderizador de CPU com teste de profundidade. No painel das estações, os vidros
transparentes são omitidos para inspecionar interiores. O aplicativo mantém seus
materiais, iluminação e vidros WebGL. A conexão do navegador de revisão esgotou o
tempo nas duas tentativas desta rodada; inspeção visual interativa e FPS em GPU
continuam pendentes em hardware real antes de promover a branch.

TypeScript, build completo e build do HTML autossuficiente passaram. O HTML
inclui todos os controles e dependências; não usa scripts ou folhas de estilo
externos. A prévia atual ficou em 1.727.756 bytes.
