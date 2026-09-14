# Galeria de fotos de produtos

## Uso

No painel, abra **Cardápio → produto → Editar produto → Fotos adicionais**.
Cole o endereço HTTPS público de uma imagem e use **Adicionar foto**. As setas
mudam a ordem; **Definir capa** troca a foto principal e mantém a capa anterior
na galeria. Remova imagens pelo botão de lixeira e salve o produto.

O limite é uma capa e sete fotos adicionais. O cadastro continua usando URLs;
esta entrega não inclui armazenamento ou upload de arquivos. Vídeo opcional e
descrição continuam no mesmo produto. A descrição permanece abaixo da mídia.

## Comportamento e compatibilidade

- A API persiste a ordem em `galleryImageUrls`; a migração aditiva fornece `[]`
  e `NOT NULL` para produtos existentes. Uma edição antiga que omita a propriedade
  preserva a galeria; `[]` limpa somente as fotos adicionais; `null` é inválido.
- As três aplicações usam o mesmo corpus de URLs aceitas e recusadas. Os endereços
  são normalizados, com duplicatas recusadas, sem baixar imagens no servidor.
  Não há resolução DNS: um domínio válido não garante imagem disponível.
- A projeção pública e seu ETag incluem a galeria. Uma mudança de ordem invalida
  o menu em cache. Sem capa, a primeira foto adicional representa o produto.
- O cliente navega por miniaturas numeradas, anterior/próxima, teclado ou gesto
  horizontal. O contador anuncia a seleção; erros de imagem permitem continuar.
- Para evitar baixar oito originais de imediato, a foto atual é carregada primeiro
  e somente a próxima é preparada após seu carregamento. Fotos já vistas mantêm
  prévias. As demais continuam acessíveis por seletores numerados.
- Vídeos continuam exigindo ação explícita. Trocar de foto pausa o vídeo.
  As transições respeitam a preferência de redução de movimento.

A navegação segue as recomendações de controles nativos, identificação do item
atual e tratamento de foco do [tutorial de carrosséis da W3C](https://www.w3.org/WAI/tutorials/carousels/functionality/).

## Validação e limite de evidência

Testes focados cobrem URLs, DTO/serviço, projeção/ETag, duplicação de produto,
edição e limpeza da galeria, mídia/teclado/vídeo e compatibilidade com respostas
anteriores. Três testes PostgreSQL estão registrados no CI: default físico para
inserção legada, persistência/ordenação/limpeza e rejeição sem alteração de dados.

Este documento descreve a implementação. A execução real de CI, a matriz visual
e o SHA publicado devem ser consultados no PR e nos registros da entrega; a
existência dos testes não representa aprovação de produção ou auditoria global.
