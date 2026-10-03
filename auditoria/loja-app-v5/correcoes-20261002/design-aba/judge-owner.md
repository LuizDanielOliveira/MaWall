# Juiz DONO — veredito dos 3 protótipos da aba "Loja pública"

Lente: dono de restaurante sem treino, que quer a tela bonita e muito simples ("MUITO fácil para leigo, com tudo, com imagens", "sem scroll", "uma nova tela ui ux completa totalmente diferente"). Pesei também o pedido de 02/10 sobre o cupom em aparelhos sem conta ("isso precisa ser mt bem feito"), porque é o defeito que o dono viveu.

Base usada:
- li o brief inteiro (`00-brief.md`, 425 linhas), os 3 READMEs e ~45 capturas;
- comparei com a aba atual (`admin-captures/1440-light-00-inicial.png`, `…13-clube-banner-p1of4.png`) e com a loja real (`C-shots/01-home-capa-390.jpg`, `02-…`; `EV/S1-capa-390.png`, `S1-welcome-390.png`);
- conferi a regra do 1º pedido no código (`services/api/src/coupons/coupons.service.ts:914-1015`);
- rodei **sondas próprias** (Chrome headless por CDP, `scratchpad/judge-owner/probe.mjs`), sem usar as bancadas dos autores. A 1280×800 e a 390×844, abri cada estado e cliquei em toda aba nomeada (P1: 93 + 59 estados · P2: 60 + 61 · P3: 43 + 46).

## Notas (0–10) e total ponderado

Total = (facilidade×3 + beleza×2 + completude×2 + sem-scroll×1 + prévia×1 + viabilidade×1) ÷ 10

| Protótipo | Facilidade ×3 | Beleza ×2 | Completude ×2 | Sem scroll ×1 | Prévia ×1 | Viabilidade ×1 | **Total** |
|---|---|---|---|---|---|---|---|
| P1 · Estúdio (celular no centro, clicar no que se vê) | 7,5 | 9,0 | 9,0 | 8,5 | 9,5 | 7,0 | **8,35** |
| P2 · Cockpit (quadros de cartões + gaveta + prévia fixa) | 8,0 | 7,5 | 8,5 | 9,5 | 8,5 | 9,0 | **8,30** |
| **P3 · Monte sua loja (jornada guiada + palco + prévia)** | **9,0** | 8,5 | 9,0 | 9,0 | 6,5 | 8,0 | **8,55** |

**Vencedor: P3 "Monte sua loja"**, com enxertos obrigatórios do P1 na prévia e do P2 nos resumos e no cupom.

## Por que P3 vence pela lente do dono

- **É o único que fala como gente.**
  - Cada passo é uma pergunta: "Quando você atende?", "Como o pedido chega ao cliente?", "O presente da primeira visita".
  - As escolhas são cartões grandes: Pix com 3 cartões (Não aceitar · Oferecer · Exigir acima de), Retirada, Entrega e Na mesa como 3 cartões com estado.
  - O rodapé guia: "Continuar · Horários →".
  - Quem nunca configurou nada não precisa entender uma árvore de configurações.
- **Primeira vez.** "Sua loja online em 8 passos · cerca de 15 minutos · Começar agora" (`1440-light-02-primeira-vez.png`) é a tela que um leigo quer ver. A loja aparece em rascunho ao lado, e não um 404 como no P2.
- **Dia a dia.** "Hoje na loja" abre direto: no ar e aberta, link, QR, Pausar 15/30/1h/2h, pagamentos que o cliente vê, vendas 24 h e aviso. Pausar custa 1 toque. Ver se está no ar e se o Pix aparece custa 0.
- **Especialista e completude provada.** "Todas as configurações" (tecla `/`) lista 85 ajustes com o valor atual e tem busca ("troco", "parcelas", "QR"). É o melhor antídoto contra "não acho a opção". Também é a prova de completude mais forte dos três.
- **Cupom de boas-vindas.**
  - É o único que põe **na aba principal do cupom** a conferência que explica a loja Design de verdade: "'Exigir conta' está ligado: o visitante cria a conta na finalização; aí vale a regra de quem tem conta".
  - Com "Exigir conta" ligado, o aparelho "sem conta" do teste do dono passa a ser julgado pela regra **com conta**.
  - P1 só diz isso no 3º passo do teste. P2 não liga "Exigir conta" ao cupom em lugar nenhum: a menção existe só no cartão de finalização (`proto-2/index.html:4490`).
- **Medição independente.**
  - 0 rolagem de página nos 89 estados.
  - **0 campos com fonte < 16 px.** P1 encolhe os campos para 13,5 px em Horários a 1280 (e 15,5 px em Tempos, Cartão, Clube, Avaliações, LGPD, Endereço e Agenda). P2 encolhe para 15 px em Horários. Os dois violam o contrato `settings-center-contract` de campo ≥ 16 px.
  - O palco de edição tem ~650 px a 1440. O inspetor do P1 tem 456 px.

## Por que não P1 (o mais bonito) nem P2 (o mais "certinho")

- **P1 · Estúdio**
  - Pontos fortes:
    - é a tela mais bonita e tem a melhor prévia: logo FISHSHOP, nome "Design", capa de salmão e pratos com foto real, idêntico à loja viva;
    - "clicar no celular para editar" é um achado.
  - Por que não vence:
    - mostra **5 colunas ao mesmo tempo**: trilho de assuntos, "Telas da loja", celular, "Quem está vendo / Ver pop-up / Ver no escuro / Simular horário" e inspetor. Para um leigo isso é muita coisa à vista;
    - o formulário mora num inspetor estreito;
    - a 1280 o trilho perde os rótulos (só ícones);
    - o "sem scroll" a ≤ 860 px de altura foi obtido **encolhendo campos abaixo de 16 px**, medido;
    - a dica de teste do cupom manda "use o 4G de cada celular", sem falar do telefone. Na Design, com "Exigir conta" ligado, a regra do IP **não se aplica** (`coupons.service.ts:952`), então a dica aponta o lugar errado.
- **P2 · Cockpit**
  - Pontos fortes:
    - é o mais fiel ao brief, com quadros 3×2 com imagem, gaveta com abas e prévia fixa;
    - é o mais fácil de implementar;
    - é o único sem nenhum corte medido (0 contêineres cortados).
  - Por que não vence:
    - a beleza é a mais "de sistema": cartões esticados deixam conteúdo boiando no meio, como em Sobre e contato, Cor e tema e Pausar pedidos (`05-aparencia-quadro-1440.png`, `27-fechada-escuro-1280.png`);
    - na primeira vez a prévia vira "404 Loja não encontrada", que é honesto mas não ajuda a montar;
    - o cupom de boas-vindas não conecta "Exigir conta" à regra que realmente vale na Design;
    - há pequenas falhas de prévia: a ilha do celular cobre "Pratos" e os stories (`20-…`, `11-…`).

## Enxertos (o que trazer dos outros para o P3)

**Do P1:**
1. **Prévia real.** Usar o renderizador fiel do P1: logo, capa, nome e pratos com foto vindos da leitura pública, banners no estilo da loja viva e cor da filial. A prévia do P3 com ilustrações SVG não pode ir para a casa nova.
2. **"Clique no celular para editar".** Contorno com etiqueta ("✎ Logo", "✎ Banners") ao passar o mouse sobre a prévia; o clique abre o passo e a aba certos. Fica como um terceiro caminho, ao lado da jornada e da busca.
3. **"Simular horário: Agora · Fechada · Pausada"** na prévia.
4. **Cupom de boas-vindas:**
   - a lista ao vivo "Conferido agora: nada impede o cupom" com os 6 itens (P3 tem 5);
   - a aba "Testar como cliente novo" em 3 passos (pop-up → sacola com o cupom aplicado → finalização), com o 3º passo condicionado a "Exigir conta".
5. **Início no celular** com os chips de pagamento e "24 h: 182 abriram · 23 pediram" no herói (`30-390-inicio.png`).
6. **Resumo de gravação e link/QR sempre visíveis no cabeçalho** da aba, não só em Hoje e no rodapé da prévia.

**Do P2:**
1. **Visão do capítulo em cartões.** Clicar no nome de um capítulo abre um quadro com até 6 cartões-resumo (valor atual + miniatura real), em vez de pular direto para o passo 1. O dono vê "o que já tenho" antes de mexer.
2. **"Por que um visitante novo pode não ganhar"**:
   - os 6 motivos, com os que valem AGORA acesos;
   - a recusa genérica que o visitante sem conta vê, citada literalmente.
3. **"Assim o link aparece no WhatsApp"** no passo Marca.
4. **Setas ‹ ›** para percorrer as 12 telas da prévia, com o modo "automática" (segue o passo aberto), no lugar do `<select>` "Tela".
5. **Contadores vivos por capítulo** que contam o que pede atenção, calculados dos sinais.
6. **A bancada de 606 estados** (todo painel × aba × 3 tamanhos × 2 temas) como base do caso `settings-storefront` do gate de navegador.

## O que o P3 precisa corrigir (antes de virar código)

1. **Prévia infiel ao real.** O P3 mostra logo de peixe azul inventado, o nome "Fishop Peixaria" (a leitura pública diz `name: "Design"`, `branchLabel: "Fishop"`), capa ilustrada e produtos em SVG. A correção é usar o payload público + rascunho, as fotos reais e a regra "capa, senão gradiente da cor da filial".
2. **Regra do cupom: o texto precisa ficar exato e útil para o caso do dono.**
   - Com conta, o telefone é conferido **nesta filial**, não na rede (`coupons.service.ts:940-949` filtra por `branchId`). Os três protótipos sugerem "rede" para o telefone.
   - A regra da mesma internet nas 24 h só vale **sem conta** (`:952`). Com "Exigir conta" ligado, trocar a dica do Wi-Fi por: "o presente vale por **telefone e conta**, não por aparelho; criar conta com um telefone que já pediu nesta filial é recusado".
   - Pôr a causa "telefone" em primeiro lugar.
   - Desde 02/10, só conta o IP que **levou** um cupom de 1º pedido, não qualquer pedido. A dica já diz isso; mantê-la presa ao código.
   - Antes de mandar o dono "testar no 4G", revalidar que a API enxerga o IP real do cliente (achado X11: hash do proxy da Railway, `security/client-ip.ts`). Se não enxerga, a dica do 4G é falsa.
   - Reescrever `storefrontV5.admin.firstOrderWarning` junto.
   - Manter "contador de recusas · exige servidor" marcado, sem fingir o dado.
3. **Frações que assustam.** "Avançado 3/5" conta como pendente o que está **desligado de propósito** (Pedidos agendados, SMS). A fração x/y deve ficar só nos essenciais; os capítulos opcionais mostram estado ("tudo certo", "desligado de propósito"), não um número incompleto.
4. **Horário de sábado custa 3 + Salvar** (o alvo é 2). Tocar direto na barra do dia na linha do tempo deve abrir a edição.
5. **Texto cortado.** A dica do rodapé de Hoje é cortada (+18 px escondidos: "…siga a jornada ao…"), medido. Encurtar o texto em vez de cortar. Nada pode sumir com reticências.
6. **Rodapé incoerente no editor de cupom.** Aparece "Fechar" (`1440-light-24-…`) onde todo objeto composto deve mostrar "Salvar cupom" (apagado com "Nada mudou ainda") + "Descartar", como em banner e semana.
7. **Sinapse escondida no celular.** É decisão de produto que o dono precisa aprovar. Sem aprovação, reservar a zona de 96×96 como P1 e P2 fazem.
8. **Folga a 1280.** O palco tem ~534 px e o próprio autor diz "vários passos estão no limite". Provar com dados longos reais (nome de produto grande, 6 banners, 8 stories, 20+ cupons, 5 níveis do Clube) e com texto a 200 %: o reflow pode rolar o corpo, mas nada pode ser cortado.
9. **"Capas prontas" (Mar, Brasa, Petisco)** exigem uma biblioteca de imagens da MaWall que não existe. Não pode sair como ladrilho morto: esconder até existir ou marcar "em breve" fora do caminho principal.
10. **"Pedido mínimo acima do ticket médio"** (§7.4) ficou de fora por falta de dado. Mostrar como "exige servidor" no card de conferências, para o dono saber que a checagem não existe.
11. **Regras da casa (iguais para qualquer vencedor):**
    - zero hex e zero texto cru em TSX;
    - um só Switch (`ui/components/Toggle.tsx`);
    - confirmação inline nas 4 chaves que tiram a loja do ar;
    - nenhum toast;
    - motor de gravação de `StorefrontPanel.tsx:129-463` intacto;
    - editor do banner do Clube preservado. No P3 ele virou 3 abas (Mensagem · Arte e cores · Ao tocar), com a prévia viva grande no topo; ok, mas sem perder a verificação de contraste nem "Usar visual padrão".

## Nota sobre a medição

- **Página:** nenhuma das três rola a página (0 em todos os estados medidos).
- **Cortes:** os cortes achados no P1 são recortes de imagem intencionais (miniaturas, banners na prévia). O do P3 é a dica do rodapé (item 5 acima). O P2 teve 0 cortes.
- **Texto pequeno:** abaixo de 12 px aparece nos três, em rótulos-sobrancelha ("Telas da loja" 10,5 px no P1; "Rede/Eventos" 9 px na barra do app, que é igual nos três). Vale uma passada de legibilidade no vencedor.
