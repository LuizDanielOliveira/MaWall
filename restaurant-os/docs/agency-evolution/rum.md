# RUM de campo: contrato v2

Painel e menu usam `web-vitals@6.2.3`, fixado no lockfile, para LCP, INP e CLS. O coletor anterior somava shifts por toda a sessão e usava o maior tempo de interação: esses cálculos não implementavam a janela de CLS nem o percentil de INP. A biblioteca também acompanha restaurações do BFCache. Fonte da definição: https://github.com/GoogleChrome/web-vitals.

Cada documento/restauração decide a amostragem uma vez. Ao ficar oculto, envia os valores canônicos que mudaram desde o último checkpoint. `pagehide` e `visibilitychange` repetidos sem alteração não duplicam observações. A retomada permite novos checkpoints; INP pode diminuir e o valor mais recente deve prevalecer. A biblioteca não envia seletores de DOM, IDs de interação, modelos de aparelho, URLs completas nem identidade do usuário.

**Denominador:** observações em checkpoints de páginas ocultas. Uma página longa pode contribuir com mais de uma observação. Não são sessões únicas, visitantes, conversões, nem os percentis do CrUX. Rotas SPA mantêm a classe da navegação inicial até uma nova navegação/restauração; métricas de jornada precisam de outro denominador.

O payload v2 gera séries com `definition="web_vitals_checkpoint"`. Clientes antigos v1 continuam nas séries sem esse rótulo. Consultas novas devem selecionar a definição explicitamente, por exemplo `restaurant_os_rum_web_vital_seconds_bucket{definition="web_vitals_checkpoint",metric="inp"}`. Somar indiscriminadamente séries antigas e novas mistura definições. A cardinalidade de todos os rótulos continua limitada no servidor.

O padrão de amostragem continua zero; `VITE_RUM_SAMPLE_RATE` habilita na compilação e `RUM_ENABLED=false` desliga o servidor. Desenvolvimento/testes não enviam RUM. A entrega usa o transporte existente e é de melhor esforço, sem confirmação ou reenvio persistente; ausência de amostras não demonstra ausência de problemas. APIs indisponíveis não recebem valores inventados.

Provas locais: 26 testes dos dois clientes cobrem checkpoints, redução de INP, cancelamento de entrega, restauração e privacidade; a API testa v1/v2 separados e rejeição de versões desconhecidas. Provas de campo, envio em background móvel e percentis por coorte permanecem pendentes. Esses testes não medem desempenho real de aparelhos.
