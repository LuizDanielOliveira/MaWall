# Saída operacional — evidência de navegador

**PASS: 22 cenários principais e oito provas adicionais.** Este pacote registra execução local em Chrome Windows 153.0.8010.36 do artefato compilado de `9ce6daca4752d2845691a59353e7256e1ff0cb57`. Não é evidência de produção.

O diretório servido teve SHA-256 `2d29d20e8b1ad6e5121768a79971ece1401e3ae0f6dd04b8c312e1a0132792c5`, com metadata do mesmo commit. Os **17 blobs** de motion/KDS/Pedidos enumerados em `verification.json` são iguais no app final `cfd12947e6f9004c4649420c4c470de125ee50df`. O diff completo entre os commits contém somente dois locales Garçom e dois CSS Garçom; os runtimes não são declarados idênticos.

## O que foi exercitado

| Prova | Casos | Resultado |
| --- | ---: | --- |
| Cozinha e Bar, Foco/Fluxo/Grade/Estações/Passe, normal/reduced | 20 | Último ticket, pendência, desfazer, conclusão e saída aprovados |
| Pedidos, normal/reduced | 2 | READY→DELIVERED via atualização autoritativa da resposta HTTP e clique real em Atualizar |
| READY de um item, Cozinha/Bar, normal/reduced | 4 | Item continua na comanda, nome/instruções preservados, irmão continua SENT, controle concluído desabilitado |
| Rajada Pedidos, normal/reduced | 2 | Nove linhas visíveis; normal: uma saída e sete deslocamentos; reduced: nenhuma WAAPI |
| Cancelamento por aba oculta e por Escape | 2 | Eventos reais do navegador; cópia removida e sem replay |

Os 22 casos principais usam 1366×768 em KDS e 1280×640 em Pedidos. Movimento normal usa tema escuro; movimento reduzido usa tema claro. São vistas integradas, sem takeover kiosk nesta matriz. A rajada usa 2560×1440. Não se trata de uma nova matriz de homologação de todos os tamanhos, temas e filtros.

Em **13 saídas normais**, a sonda inicial chegou antes dos 360 ms; aos 100 ms a cópia continuava conectada com opacidade superior a 0,5; a duração declarada era 360 ms e o término observado ficou entre 300 e 500 ms. Aos 500 ms as cópias já não existiam. Todas eram `inert`, `aria-hidden`, sem IDs operacionais e sem controles habilitados. As cópias dos dois cenários Foco aparecem tanto na migração para o passe quanto na retirada final, daí 13 amostras para 11 cenários normais.

Desfazer não produziu mutação HTTP; o novo gesto respeitou a janela de cinco segundos (asserção ≥4,9 s entre a observação após desfazer e a primeira chamada). Houve uma mutação no cenário Passe e duas nos demais modos, sem chamada causada pela animação. Pedidos foi atualizado como uma alteração de outro operador recebida na revalidação, sem criar mutações artificiais. O harness espera o botão realmente habilitado antes de uma segunda operação.

O teto de oito diz respeito às WAAPIs gerenciadas de saída/deslocamento/entrada. Não é um teto universal de transições CSS. A rajada observou zero tarefas longas e maior intervalo de rAF de 33,4 ms nessa amostra; isso não certifica FPS, INP ou desempenho em hardware da loja.

## Arquivos e revisão

- `primary/` e `extra/`: matrizes, identidade, resultados completos e resumos; cada execução preserva os hashes do próprio harness e da fixture.
- `verification.json`: validações derivadas, tempos de saída, rajada, ocultação nativa e igualdade dos 17 blobs até o app final.
- `screenshots/`: seis exemplos de saída, READY de item e rajada. `screenshot-provenance.json` identifica os originais. São quadros reais durante o efeito, sem pausar ou alongar a animação; não são vídeos nem comparações com uma versão anterior.
- `reproduction/`: bytes originais dos dois harnesses, fixture e verificador da árvore temporária. Os scripts originais não foram reescritos para acomodar a localização deste pacote.
- `manifest.json` e `verify.mjs`: hashes portáveis e asserções sobre os resultados retidos. `.gitattributes` limita `-text` a este diretório, preservando bytes em checkouts Windows/Linux.

As imagens mostram o cartão antigo desaparecendo enquanto o estado verdadeiro da fila já avançou. O estado vazio pode aparecer atrás da cópia. No item READY, o cartão continua presente: o efeito não inventa a remoção de um item que ainda pertence à comanda. Textos compactados do cartão seguem seu layout original; esta prova não substitui a abertura do detalhe para ler conteúdo extenso.

Dois ensaios preparatórios foram corrigidos apenas no harness: a fixture inicial não respondia `/channel-orders/disputes`, portanto Pedidos ainda estava legitimamente não assentado; e um passo tentava Entregar enquanto o botão mostrava Atualizando. Os originais diagnósticos ficaram em `.tmp/garcom-saidas/`, fora deste pacote de aprovação. A fixture final responde a terceira fonte e o fluxo aguarda o estado clicável. Nenhuma regra da aplicação foi relaxada para esses ensaios.

## Verificar o pacote

Na raiz do repositório, com Node 22.23.1:

```powershell
node auditoria/assets/garcom-saidas-2026-09-13/motion/verify.mjs --git
```

Sem `--git`, a verificação de bytes e resultados é independente do checkout. Com `--git`, também exige os commits históricos presentes, compara os 17 blobs e confirma que a filtragem do Git produz os mesmos bytes de cada arquivo, sem usar ou alterar o índice real.

## Reexecutar o navegador

Use um checkout com as dependências do monorepo instaladas, Node 22.23.1 e Chrome compatível com o runner oficial. Os harnesses importam funções de `restaurant-os/scripts/check-web-browser-quality.mjs` e seu helper de evidência. Para reproduzir exatamente a implementação observada, use as fontes do commit `9ce6daca`; ao usar um artefato CI mais recente, o resultado passa a pertencer à identidade desse artefato.

Em uma árvore de reprodução, crie `.tmp/garcom-saidas/` e `.tmp/operacao-ui/`. Copie `reproduction/fixture.json` para `.tmp/operacao-ui/fixtures.json`; copie os harnesses, sem mudar seus bytes, para `.tmp/garcom-saidas/harness-primary.mjs` e `.tmp/garcom-saidas/harness-extra.mjs`. Se esses caminhos já contiverem evidência, preserve-a ou use outra árvore de reprodução.

Baixe/valide o artefato web do CI e disponibilize uma cópia de runtime imutável, com `index.html`, `version.json` e `assets/`. O pacote não contém runtime, dependências ou credenciais. Passe o caminho dessa cópia explicitamente; não use um `dist` em construção:

```powershell
node .tmp/garcom-saidas/harness-primary.mjs --dist=.tmp/garcom-saidas/runtime-ci --label=reproduced-motion-primary
node .tmp/garcom-saidas/harness-extra.mjs --dist=.tmp/garcom-saidas/runtime-ci --label=reproduced-motion-extra --suite=extra
```

Os caminhos temporários são necessários para os imports relativos originais funcionarem. Cada execução grava sua matriz, harness, fixture, versão do runtime e SHA-256 calculado antes de abrir o navegador. `verify-original.mjs` é a cópia histórica do verificador usado sobre os diretórios `after-motion-final`/`after-motion-extra`; suas identidades fixas não devem ser trocadas para aprovar outro runtime. Use o verificador portátil acima para os arquivos deste pacote.

## Limites

Aplicação e navegador reais, eventos nativos, relógio avançando em velocidade real e HTTP mutável **simulado** sobre a fixture autenticada oficial. Nenhum backend, socket entre aparelhos, impressão, hardware de loja, CI Linux ou produção foi certificado por esta execução. Reduced motion mantém o resultado final sem cópias. A simulação de atualização de outro operador comprova a aplicação da resposta e o efeito visual; não comprova transporte realtime de ponta a ponta.
