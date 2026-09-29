# Portal: comparação de conclusão antes/depois

Foram executadas 15 rodadas em cada build, cinco por atraso sintético de 0, 800 e 3000 ms em cada comando. Mesma fixture SHA-256 `d007bd0fae778b3a69da5c8fabf380bde82cffd22515e3d9b2624bc28d69c6b2`, Chromium Chrome/154.0.8037.58, Windows 11, Node v22.23.2, viewport móvel 390×844, sem trace. A baseline é o artefato preservado `ccd7f6d10762b8fa447a485fa88ac2891c94b6f4`; o atual é `45eb428e7059fa58bef8bd0a46b62d7eb8f09303`. HTML/JS/CSS são copiados para um diretório imutável e têm hashes registrados no início de cada execução. O backend é sintético local, sem efeitos financeiros reais.

Cada cenário confirmou um comando de código e um de conclusão. A baseline exigiu duas submissões humanas simuladas; V4 exigiu uma. Ambos os builds terminaram 15/15 vezes na próxima entrega, com zero erros, zero long tasks observadas após o primeiro submit e zero overflow horizontal. As contagens de leitura também coincidiram (25 em cada bateria).

## Resposta por gesto

Valores em ms, mediana / p95. P95 usa nearest rank; com cinco observações por célula ele coincide com o máximo. Event Timing inclui processamento e apresentação, com um valor por interactionId (máximo dos eventos daquele gesto), sem contar pointerdown/up/click como três amostras. Feedback DOM mede a primeira mutação de ocupado e não é chamado de pintura. Todos os gestos nesta bateria tiveram amostra Event Timing emitida; a harness preserva null quando o navegador não emite.

| Build | Atraso por comando | Gesto | DOM mediana / p95 | Apresentação mediana / p95 | Amostras |
| --- | ---: | --- | ---: | ---: | ---: |
| Antes | 0 | verify | 9.2 / 15.0 | 24.0 / 40.0 | 5/5 |
| Antes | 0 | deliver | 6.4 / 8.6 | 16.0 / 24.0 | 5/5 |
| Antes | 800 | verify | 10.3 / 12.8 | 24.0 / 32.0 | 5/5 |
| Antes | 800 | deliver | 6.1 / 7.0 | 16.0 / 16.0 | 5/5 |
| Antes | 3000 | verify | 11.6 / 13.7 | 24.0 / 32.0 | 5/5 |
| Antes | 3000 | deliver | 6.3 / 8.5 | 16.0 / 24.0 | 5/5 |
| Depois | 0 | complete | 11.1 / 13.7 | 32.0 / 32.0 | 5/5 |
| Depois | 800 | complete | 13.1 / 13.7 | 40.0 / 40.0 | 5/5 |
| Depois | 3000 | complete | 16.0 / 21.2 | 40.0 / 48.0 | 5/5 |

## Duração da sequência

Tempo do primeiro submit até o runner observar a próxima tarefa, em ms, mediana / p95. Inclui polling do runner e, na baseline, o segundo gesto disparado assim que disponível; não inclui tempo de reação humana real nem deve ser lido como latência visual pura. O atraso sintético é aplicado separadamente aos dois comandos, logo 3000 ms pode produzir aproximadamente 6000 ms de sequência.

| Atraso por comando | Antes | Depois |
| --- | ---: | ---: |
| 0 | 160.0 / 174.4 | 85.8 / 92.7 |
| 800 | 1757.6 / 1789.8 | 1714.6 / 1738.9 |
| 3000 | 6160.0 / 6178.7 | 6115.2 / 6143.2 |

Não há bateria independente de inicialização fria/quente neste resultado: cada rodada abre uma página nova no mesmo processo de navegador. O experimento mede a tarefa já pronta e usa a mesma ordem de latências nos dois builds. Os soaks já existentes permaneceram em espera/atividade controlada; não houve testes ou builds pesados concorrentes durante esta janela reservada. Não se afirma INP de campo, interação em aparelho físico, Safari ou comportamento de uma API de produção.

Resultados completos: [antes](portal-comandos-antes/resultados.json), [depois](portal-comandos-depois/resultados.json), [resumo numérico](portal-comandos-resumo.json).
