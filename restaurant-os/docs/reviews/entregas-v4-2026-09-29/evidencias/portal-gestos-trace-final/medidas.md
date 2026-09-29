# Trace dos gestos locais

Resultado de cobertura: **complete-gesture-measurements**. 210 gestos retidos; 210 com prova completa sob a semântica declarada. Preparações excluídas previamente e preservadas nos dados.

Durações em ms. Endpoint máximo inclui keyup, mesmo quando não precisa de nova pintura. “Valor” é a apresentação ligada à mudança do input; “inteira” só é preenchida quando todos os eventos têm apresentação comprovada. Ausência não significa zero. Os percentis deste trace não se misturam com a rodada sem trace. Com cinco amostras, p95 é o máximo.

| Gesto | API ms | Prova/5 | Endpoint p95 | Valor p95 (n) | Inteira p95 (n) |
|---|---:|---:|---:|---:|---:|
| open-agora | 0 | 5 | 31.132 | — (0) | 31.132 (5) |
| code-digit-1 | 0 | 5 | 24.563 | 24.563 (5) | 15.519 (3) |
| code-digit-2 | 0 | 5 | 20.845 | 20.845 (5) | 20.845 (5) |
| code-digit-3 | 0 | 5 | 35.208 | 35.208 (5) | 35.208 (5) |
| code-digit-4 | 0 | 5 | 3.602 | 3.602 (5) | — (0) |
| code-digit-5 | 0 | 5 | 3.020 | 3.020 (5) | — (0) |
| code-digit-6 | 0 | 5 | 3.319 | 3.319 (5) | — (0) |
| change-method | 0 | 5 | 22.269 | — (0) | 22.269 (5) |
| select-split | 0 | 5 | 21.572 | — (0) | 21.572 (5) |
| split-digit-1 | 0 | 5 | 19.649 | 19.649 (5) | 19.649 (5) |
| split-digit-2 | 0 | 5 | 18.672 | 18.672 (5) | 18.672 (2) |
| report-return | 0 | 5 | 32.934 | — (0) | 32.934 (5) |
| open-run-receipt | 0 | 5 | 19.310 | — (0) | 19.310 (5) |
| open-navigate | 0 | 5 | 20.503 | — (0) | 20.503 (5) |
| open-agora | 800 | 5 | 36.642 | — (0) | 36.642 (5) |
| code-digit-1 | 800 | 5 | 16.666 | 16.666 (5) | 16.666 (5) |
| code-digit-2 | 800 | 5 | 3.683 | 3.683 (5) | — (0) |
| code-digit-3 | 800 | 5 | 2.786 | 2.786 (5) | — (0) |
| code-digit-4 | 800 | 5 | 2.754 | 2.754 (5) | — (0) |
| code-digit-5 | 800 | 5 | 2.680 | 2.680 (5) | — (0) |
| code-digit-6 | 800 | 5 | 2.757 | 2.757 (5) | — (0) |
| change-method | 800 | 5 | 21.060 | — (0) | 21.060 (5) |
| select-split | 800 | 5 | 21.741 | — (0) | 21.741 (5) |
| split-digit-1 | 800 | 5 | 17.827 | 17.827 (5) | 17.827 (5) |
| split-digit-2 | 800 | 5 | 17.947 | 17.947 (5) | 17.947 (2) |
| report-return | 800 | 5 | 21.323 | — (0) | 21.323 (5) |
| open-run-receipt | 800 | 5 | 19.721 | — (0) | 19.721 (5) |
| open-navigate | 800 | 5 | 21.442 | — (0) | 21.442 (5) |
| open-agora | 3000 | 5 | 39.313 | — (0) | 39.313 (5) |
| code-digit-1 | 3000 | 5 | 16.538 | 16.538 (5) | 16.538 (5) |
| code-digit-2 | 3000 | 5 | 3.431 | 3.431 (5) | — (0) |
| code-digit-3 | 3000 | 5 | 2.995 | 2.995 (5) | — (0) |
| code-digit-4 | 3000 | 5 | 3.056 | 3.056 (5) | — (0) |
| code-digit-5 | 3000 | 5 | 2.551 | 2.551 (5) | — (0) |
| code-digit-6 | 3000 | 5 | 2.799 | 2.799 (5) | — (0) |
| change-method | 3000 | 5 | 21.755 | — (0) | 21.755 (5) |
| select-split | 3000 | 5 | 21.526 | — (0) | 21.526 (5) |
| split-digit-1 | 3000 | 5 | 17.577 | 17.577 (5) | 17.577 (5) |
| split-digit-2 | 3000 | 5 | 12.887 | 12.887 (5) | 12.887 (2) |
| report-return | 3000 | 5 | 19.922 | — (0) | 19.922 (5) |
| open-run-receipt | 3000 | 5 | 19.966 | — (0) | 19.966 (5) |
| open-navigate | 3000 | 5 | 20.735 | — (0) | 20.735 (5) |

126 traces brutos, 216053744 bytes, preservados no diretório local pré-declarado. O JSON contém caminho/hash/tamanho. Qualquer célula abaixo de 5 provas fica sem aceite completo; seus percentis parciais são somente descritivos.
Limpeza: [{"name":"browser","status":"passed"},{"name":"fixture-server","status":"passed"},{"name":"owned-workspace","status":"passed"}].
