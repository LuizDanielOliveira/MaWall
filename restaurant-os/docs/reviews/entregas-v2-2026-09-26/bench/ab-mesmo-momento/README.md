# A/B no mesmo momento — antes × depois das correções de desempenho

Executado em 27/09/2026 (08:36–08:56 UTC) por um só script, na mesma máquina, em sequência: a
bancada (`scripts/`) ficou no HEAD `27ce5d8`; só o código do painel mudou — **antes** =
`apps/web` de `d2de792` (antes da divisão do catálogo e das correções de renderização),
**depois** = `apps/web` do HEAD (`c01b789` em diante). Mesmo build de produção, mesmo preview,
mesmo Chromium, mesmos fixtures (semente 1). Existe porque a rodada da doca de 26/09 (22:25) e a
de 27/09 (08:13) divergiram em prontidão e quadros parados, e comparar rodadas de horários
diferentes não separa código de ambiente.

| medida (mediana) | antes | depois |
| --- | --- | --- |
| doca com cartões — pequeno / pico (ms) | 710 / 963 | 777 / 956 |
| parado 10 s — rAF p50 pequeno / pico (ms) | 33,3 / 16,7 | 33,3 / 16,7 |
| gestos — long tasks pequeno / pico (n) | 9 / 31 | 1 / 11 |
| gestos — long tasks total pico (ms) | 4.475 | 1.241 |
| gestos — rAF p95 pico (ms) | 167 | 66,7 |
| recolher: toque → quadro, mapa parado / em movimento (ms) | 230 / 230 | 147 / 67,5 |
| abrir o planejador: toque → quadro, parado / em movimento (ms) | 474 / 459 | 136 / 113 |
| confirmar despacho: toque → quadro, parado / em movimento (ms) | 259 / 447 | 294 / 135 |

Leitura: prontidão e quadros parados são **iguais** antes e depois — a diferença contra 26/09 era
do ambiente (o próprio `load` do documento subiu de ~100 para ~145 ms nas duas colunas). Gestos,
recolher e abrir o planejador melhoraram de verdade. O confirmar do despacho com o mapa parado
**não** melhorou: é o achado aberto R4-8 (`busy` das mutações renderiza as linhas).

Arquivos: `antes/` e `depois/` (doca: `doca.md` + JSON; comandos: `cenario-comandos.md` + JSON;
3 execuções por perfil ou célula, latência 0 ms).
