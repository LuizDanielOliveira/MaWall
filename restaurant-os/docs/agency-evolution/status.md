# As 50 evoluções — acompanhamento

19 correções possuem provas locais. Das 50 evoluções, 36 possuem implementação e validação local; 14 possuem parte local pronta e dependência externa explícita.

Validação local não significa implantação, certificação de hardware ou conclusão das dependências externas. O gate agregado do commit tem atestação separada. Os aceites completos, referências e limites estão em [execution.json](execution.json).

| Nº | Evolução | Estado | Limite principal |
| --- | --- | --- | --- |
| 1 | Confiança por fonte | Validada localmente | Prova de provider externo/autenticada em produção não executada. |
| 2 | IA mais fiel e útil | Validada localmente | Corpus local controlado; provider real, casos de campo e latência da jornada permanecem sem medição. |
| 3 | RAG de ajuda do produto | Dependência externa | Recuperação lexical com proveniência implementada; catálogo ainda tem zero páginas revisadas por pessoa de domínio. |
| 4 | Memória com validade | Validada localmente | Memória com proveniência, permissão e validade; retenção de bytes é distinta de invalidação. Sem prova de ganho de custo em produção. |
| 5 | Voz operacional | Dependência externa | WER, latência e consentimento operacional em aparelhos/ruído reais não medidos. |
| 6 | Post-training | Dependência externa | Curadoria/validação implementada; nenhum dataset real autorizado, treinamento pago, melhoria de modelo ou implantação autorizada pelo relatório. |
| 7 | Desempenho percebido | Dependência externa | Instrumentação servidor pronta; medição SSE/browser autenticada em ambiente autorizado pendente. |
| 8 | Transformar auth.refresh_reuse_detected e sequências MFA/lockout em alertas versionados com dados sintéticos e limites de ruído; hoje auditoria não equivale a alerta entregue. | Dependência externa | Regras e ruído/reset testados localmente; entrega de alerta ao destinatário e calibração de tráfego real não comprovadas. |
| 9 | Executar prova PostgreSQL concorrente de emissão x revogação, além dos unitários sequenciais. | Validada localmente | Consultar provas e escopo no inventário. |
| 10 | Mapear anexos da Sinapse no inventário de propósito/retenção/exclusão e tratar campos extraídos como entrada não confiável; detalhes na frente IA. | Validada localmente | Inventário técnico e testes locais; mensagens derivadas ARCHIVE_ONLY não são apagadas pelo purge de anexos. Aprovação de política humana e retenção do provider não comprovadas. |
| 11 | Revalidar KMS/ACL/redes e lifecycle real do bucket em homologação com evidência, sem inferi-los da configuração fonte. | Dependência externa | Harness read-only implementado. KMS cloud, ACL, rede e lifecycle reais não homologados; independentHomologation continua false. |
| 12 | Convergência de projeções como gate | Validada localmente | Consultar provas e escopo no inventário. |
| 13 | Diagnóstico de drift com custo previsível | Validada localmente | Corpus10k em snapshot RepeatableRead; tempo local não é SLO nem limite de RSS. |
| 14 | Busca avaliada com exemplos comerciais em português | Validada localmente | Corpus comercial português15casos; qualidade geral de busca requer feedback real. Nova migração local, sem rollout de produção. |
| 15 | Controle de custo da revalidação de sockets | Validada localmente | Redução de consultas por usuário e concorrência4 em cada sweep; sem cache entre sweeps. Carga sintética, sem afirmação de latência de produção. |
| 16 | Retomar certificação de recuperação e concorrência no banco | Validada localmente | Backup completo PostgreSQL18+MinIO+age em Docker e snapshotPG16;45 testes concorrênciaPG. Nenhum backup real restaurado; RPO da fixture usa relógio fixo, não é RPO/RTO de produção. |
| 17 | Caderno de jornadas operacionais com evidência por tentativa | Validada localmente | Laboratório operável com três cenários e caderno opt-in; seis percursos sintéticos em duas execuções. Sem participante humano, baseline humana, pagamento real ou afirmação de eficácia. Pico completo e retorno com dinheiro não compõem estes três cenários. |
| 18 | Feedback da Sinapse que vira caso de avaliação revisável | Validada localmente | Motivos e deduplicação concorrente testados; triagem humana não foi realizada. |
| 19 | Contratos de interação compartilhados sem inflar rotas | Validada localmente | Consultar provas e escopo no inventário. |
| 20 | Briefing de fotografia fiel ao cardápio e à marca da filial | Validada localmente | Briefing, revisão de crops, foco e movimento testados nos três motores, inclusive componente isolado de 390px. Nenhuma foto real fornecida, gerada ou publicada; alt por imagem é briefing e ainda não persiste na galeria pública. |
| 21 | Contrato visual curto por superfície para evitar regressão genérica | Validada localmente | 48 verificações locais em três motores com fixtures; sem aparelho físico/leitor de tela/homologação de produção. |
| 22 | Fechar baseline de desempenho por jornada e ambiente | Dependência externa | Coortes/tempos locais sintéticos com trabalho concorrente no host; não são CWV de campo ou certificação MacIntel/iOS. Benchmarks existentes e probe de mapa mantêm métricas separadas. |
| 23 | Usar métricas canônicas e coortes deliberadas no RUM | Validada localmente | 60 testes locais; observações são checkpoints, não visitantes únicos ou percentis CrUX. Campo/coortes reais não medidos. |
| 24 | Formalizar SLO por jornada e medir recuperação | Validada localmente | SLI de tentativasHTTP2xx+5xx e alertas em séries sintéticas; não disponibilidade fim a fim. Objetivo engenharia inicial, sem SLA/cobertura28dias/alerta entregue a pessoa/RPO real. |
| 25 | Conciliar custo estimado de IA com custo faturado | Dependência externa | Conciliação offline e preservação de reserva quando falta consumo: 109 testes locais. Sem fatura autenticada, exportador ou telemetria completa de produção. Reserva, referência calculada e fatura continuam distintos. |
| 26 | Unificar recibo de distribuição desktop/PWA | Dependência externa | Inventário e recibos implementados. Instalações, assinaturas reais e distribuiçãoWindows/MacIntel/iOS não comprovadas. |
| 27 | Medir e reduzir fricção do gate local | Validada localmente | Probes com prazo finito, diagnóstico Docker e quatro workflows validados localmente. O doctor informa a ausência do .env oficial. A atestação agregada do commit é separada destes testes focados. |
| 28 | Pré-checagem e prazo explícito para ferramentas externas do gate | Validada localmente | Ferramentas alteradas têm prazo finito; não significa atestação do gate completo. |
| 29 | README da API específico do MaWall | Validada localmente | 40 invariantes em40HTTP com API local, PostgreSQL/Redis descartáveis. Ambiente .env oficial do worktree permanece ausente; não prova produção, browser ou hardware. |
| 30 | Separar políticas testáveis na orquestração da Sinapse | Validada localmente | Extração limitada de políticas; nenhuma reescrita geral de orquestração. |
| 31 | Priorizar comportamento adverso na expansão de testes | Validada localmente | Regressões comportamentais de permissões, revogação, concorrência, lifecycle e retries executadas. A atestação agregada do commit é separada destas provas focadas. |
| 32 | Inventário de provas e deriva documental junto ao SHA | Validada localmente | Inventário detecta deriva; não atesta que provas antigas foram geradas pela fonte atual. |
| 33 | Onboarding leva diretamente à próxima configuração verificável | Validada localmente | 33 destinos reais com permissão/offline/contextoTTL e6testes; perfil comercial externo permanece explícito. |
| 34 | Publicar ajuda operacional revisada por jornada | Dependência externa | Caderno de revisão local implementado; zero páginas aprovadas por responsável de domínio, sem publicação. |
| 35 | Recibo de diagnóstico para suporte com contexto mínimo | Validada localmente | Prévia antes de copiar em SafeErrorBoundary; não cobre cada toastAPI. Não transmite diagnóstico automaticamente. |
| 36 | Ensaio de qualidade das ações que a Sinapse prepara | Validada localmente | 128 unidades,20HTTP/PG e8casos locais; provider simulado, sem avaliação paga. UI com fixtures, não autenticação real em navegador. Preparação de variação cria somente draft e exige confirmação separada. |
| 37 | Funil utilizável com qualidade dos dados explícita | Validada localmente | JanelaUTC fechada coerente, cobertura desconhecida explícita; sem inferir causalidade ou conversão individual. |
| 38 | Transformar feedback em melhoria verificável | Validada localmente | Triage bounded/permissionada e candidatos de avaliação; falta revisão humana de casos reais. Nenhum feedback vira treino automaticamente. |
| 39 | Laboratório de operação e recuperação com cenários reais do produto | Validada localmente | Laboratório operável com três cenários e caderno opt-in; seis percursos sintéticos em duas execuções. Sem participante humano, baseline humana, pagamento real ou afirmação de eficácia. Pico completo e retorno com dinheiro não compõem estes três cenários. |
| 40 | Comparar variações de prato antes de escolher uma para cadastrar | Validada localmente | 128 unidades,20HTTP/PG e8casos locais; provider simulado, sem avaliação paga. UI com fixtures, não autenticação real em navegador. Preparação de variação cria somente draft e exige confirmação separada. |
| 41 | Diagnóstico local sem mutação e recibo de primeiro fluxo | Validada localmente | 40 invariantes em40HTTP com API local, PostgreSQL/Redis descartáveis. Ambiente .env oficial do worktree permanece ausente; não prova produção, browser ou hardware. |
| 42 | Passagem de turno centrada em pendências e responsabilidade | Validada localmente | Recibo, notas, recebimento, retenção e disputa entre operações com 15 testes PostgreSQL/105 unitários; UI em fixtures. Fontes reconsultadas de modo otimista, sem congelar pagamentos ou operação. Autenticação HTTP integrada dos novos endpoints e uso com operador não comprovados. |
| 43 | Fechar homologação física por modelo antes de promover o Desktop | Dependência externa | Matriz e proteção local de impressão prontas; periféricos, hardware e certificados reais não homologados. Usuário pediu otimização por sistema sem informar modelos. |
| 44 | Canal assinado com atualização e rollback verificáveis | Dependência externa | Manifesto offline Ed25519/hash/canal/arquitetura/expiração/antirreplay e rollback implementados; auto-update não ativado, sem certificado externo/artefato assinado publicado. |
| 45 | Matriz mobile de recuperação durante uma corrida | Validada localmente | 110 casos de GPS/retomada/conclusão/sync locais; sistema otimizado sem depender de modelo. Bateria, suspensãoSafari físico e reinstalaçãoPWA real não medidos. |
| 46 | Regressão de documento paginado sobre templates reais | Validada localmente | 18PDFs/40páginas/2QR comChromiumWindows. Sem papel real, impressora, requisito fiscal ou conformidadePDF-A/UA. |
| 47 | Inspecionar valores e proveniência no próprio gráfico da Sinapse | Validada localmente | Consultar provas e escopo no inventário. |
| 48 | Orçamento de mapa no dispositivo de menor capacidade suportado | Dependência externa | Probe opt-in bounded nos componentes Mapbox/Leaflet sem overhead de medição por padrão. rAF não éFPSGPU/INP; nenhuma memóriaGPU/bateria/aparelho real medido. |
| 49 | Corpus geográfico controlado de portas, zonas e proveniência | Dependência externa | 24 casos sintéticos; não equivalem a localização de campo nem GPS real. |
| 50 | Limite de custo de parsing de PDF antes da extração de IA | Validada localmente | Oito amostras benignas offline; limite heap/tempo/concurrency, não RSS máximo imposto pelo sistema operacional. |

As novas capacidades incluem comparação de pratos com confirmação separada, passagem de turno, briefing fotográfico local, laboratório de recuperação, revisão de ajuda e diagnóstico mínimo de suporte. Motion e recuperação móvel estão integrados aos componentes, respeitando redução de movimento e ciclos de suspensão/retomada.

Windows, Mac Intel e iOS são os alvos informados. Chromium, Firefox e WebKit no Windows oferecem evidência de compatibilidade de navegador; não substituem execução física em macOS/iOS. Não é necessário informar modelos para utilizar as otimizações implementadas.

Artefatos da auditoria, logs e imagens foram preservados localmente. A [orientação de integração](integration-and-rollout.md) descreve migrações e limites de distribuição.
