# Recibo antes da correção de carregamento

Artefato congelado `portal-v4-final-3ds-fixed-dist` (produto 033b90db), executado em 2026-09-29. O HEAD observado pelo runner é 25f41527, pois a fonte já tinha a correção; os hashes dos arquivos servidos no JSON identificam o produto anterior.

Quatro páginas independentes: uma preparação excluída e uma amostra em cada latência de API, 800 e 3000 ms. Aos 100 ms após o gesto, em todas: `aria-expanded=true`, `aria-busy=null`, nenhum `role=status` ou texto de carregamento, nenhum valor de custódia antecipado. O conteúdo correto chegou depois da resposta. A imagem `receipt-loading-3000-1.jpg` foi inspecionada e confirma a ausência visual de feedback.

Este modo observacional aceita registrar a ausência para documentar o defeito. Seu status funcional **não aprova feedback de carregamento**. Não é amostra temporal de aceite: havia soak e outras verificações funcionais locais. Navegador, servidor e diretório temporário próprio foram encerrados/removidos (cleanup3/3).
