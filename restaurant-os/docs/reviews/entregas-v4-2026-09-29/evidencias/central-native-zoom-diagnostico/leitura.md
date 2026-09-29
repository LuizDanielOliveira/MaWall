# Modalidade de zoom comprovada localmente

Perfil Chromium próprio e descartável. A API interna da página `chrome://settings/appearance` mudou o zoom padrão para2; depois uma página nova carregou o artefato congelado1b0f1c53. Ambos os temas tiveram devicePixelRatio2, largura exterior2560 e innerWidth1272, visualViewport.scale1 e fonte raiz16px. Portanto é zoom do navegador a200%, não ampliação da fonte nem pinch.

Esta rodada usa `--layout-only`: confirma a modalidade e as capturas, mas não certifica os gestos da paginação. A aprovação de teclado e a correção financeira ocorrerão no artefato final. Nenhum perfil do usuário foi alterado; navegador, preview, perfis e cópia temporária foram encerrados/removidos. Os fatos estão em facts.json.
