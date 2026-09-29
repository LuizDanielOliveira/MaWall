# Primeira coleta da paginação — evidência parcial

Apesar do nome da pasta, esta coleta **não aprova teclado nem zoom nativo**.
Ela preserva a primeira tentativa do instrumento no dist imutável de 1b0f1c53.

- Os dez casos abriram a central, alternaram suas abas, montaram 25 linhas e
  não registraram erro JS nem overflow horizontal da raiz. A faixa contém os
  totais completos: 230 saídas, 127 corridas na rua e 191 a recolher.
- O Enter do helper enviava somente rawKeyDown/keyUp, sem o caractere CR. A
  faixa não mudou. Portanto, não há aprovação de Próxima, Anterior ou limites
  de teclado nesta coleta. A próxima tentativa exigirá a mudança de faixa e
  o foco da primeira/última linha, com falha explícita se não ocorrer.
- O percurso limitado a 24 Tab não chegou ao pager: atravessou recomendações
  da Sinapse. A repetição registrará o percurso completo e sua extensão.
- `partition.default_zoom_level` no perfil foi ignorado: DPR ficou 1 e a largura
  CSS permaneceu próxima da largura física. As quatro fotos cujo nome contém
  browser-zoom200 **não demonstram zoom 200%**. Texto200, por sua vez, registra
  font-size raiz de 32px e representa ampliação de texto.
- A imagem `texto200-dark-collect-first.jpg` mostra sobreposição na linha de
  meios eletrônicos/código. A inspeção não aprova reflow pela ausência isolada
  de overflow; será repetida com início de scroll controlado e foco funcional.

Imagens efetivamente vistas nesta revisão: desktop-baixo-light-pending-first e
texto200-dark-collect-first. A primeira mostra recomendações antes da lista;
não prova que o pager é visível na primeira dobra. O instrumento será corrigido
somente em `.tmp`; nenhuma fonte produtiva foi alterada por esta coleta.
