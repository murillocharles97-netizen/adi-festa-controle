# VECONI Performance — fase 4 local

Base V242.32 30f3f30. Branch codex/performance-fase4. Somente dados sintéticos. Participaram Performance, Segurança Financeira e UI/UX. Sem release ou alteração de serviços, contratos, dados reais ou política offline.

## Resultados

Chrome mobile simulado 390 px, escuro, CPU 4×, rede local igual por par. Tempos em ms p50/p95, aproximações. Com 5 a 10 amostras, p95 representa o extremo observado. Laboratórios de Produtos e persistência foram executados separadamente por cenário, sem garantia de máquina ociosa em todas as rodadas.

| Medida | V242.32 | Candidata |
|---|---:|---:|
| Produtos, conteúdo útil | 766/1086 | 651/793 |
| Busca ampla | 418/721 | 264/330 |
| Busca repetida | 450/581 | 213/244 |
| Ordenar por menor estoque | 534/660 | 379/535 |
| Mais vendidos | 543/625 | 373/446 |
| Limpar pesquisa | 377/430 | 194/635 |
| Sem resultados | 82/94 | 87/110 |
| Gravação simples até flush | 56/91 | 36/44 |
| Venda + cliente + estoque até flush | 134/215 | 61/68 |
| Preparação dessa gravação | 60/78 | 27/31 |
| Nenhuma alteração | 27/35 | 30/40 |
| Alteração de 2.000 produtos | 222/263 | 223/258 |
| Fiado elegível, transporte simulado | 396/399 | 322/364 |

Produtos, 5 pares com base grande. Primeira montagem de 50 para 16 cartões, 1601 para 510 nós. Completa 50 na aproximação da rolagem, revalida o prefixo e rearma o observador. Mantém busca e ordenação completas. Bloqueio mediano 556→421 ms, ainda duas tarefas longas. Heap na abertura 23,9→23,8 MiB. Pico de limpeza coincidiu com recálculo de estilos de 518 ms. Após a medição, ajustes de descarte e segunda rolagem validados em 360 px. Clientes, 5 pares, cache experimental descartado por ganho insuficiente (479→477 ms e retorno 262→285 ms). Mantido código publicado.

Persistência, 9 pares com 10.636 registros iniciais. Reuso por comparação de conteúdo e posição apenas em cópias internas, clonando edições esparsas. Mantida transação IDB, revisão e fila. Sem gravar por ID presumido. Ensaio de 96 gravações e 30 transições por versão confirmou reabertura e fila. Heap final antes da coleta 39,7→65,4 MiB, após coleta 18,8→14,9 MiB, 464 listeners finais nas duas versões. Observar pressão temporária, não concluir ausência de vazamento em uso diário.

Fiado, 10 rodadas por versão com 75 ms por transporte simulado após aquecimento. 5→4 chamadas no cenário elegível. Reuso só na mesma passagem unitária, após recibo e validação do escopo. Confere cliente e versão, sem guardar prova entre vendas. Se o saldo avançou pode haver uma leitura adicional do cliente antes de voltar ao fluxo anterior. Não representa tempo no Firebase real. Recebimentos já iniciam pré-validação de gravador e rota em paralelo e reconferem no envio. Mantidas as barreiras de gravação, sem alegar aceleração de recebimentos.

Sacolinha, indicador de toque passivo, sem capturar ponteiro ou atrasar clique. Retorno 140 ms e entrada 160 ms, destaque estático com movimento reduzido. Dez toques por versão, próximo quadro após touchstart ~11/120→11/14 ms, sem equivalência a INP. Mediana de 5 intervalos de quadro perdidos estimados a 60 Hz nos dois casos em janela de 270 ms. Feedback confirmado nos dez toques. Chromium claro/escuro 360, 390, 412, 768 e 1366 px. Capturas locais em qa-artifacts/performance. Safari e Android físico pendentes.

## Integração e sequência

Sem dependências novas, +1863 bytes gzip somados. CSS progressivo e Pointer Events passivos, funcionalidade independente da animação. Mantidos skeleton, divisão por quadros e carregamento existentes. Sem virtualização completa por risco a foco e rolagem. Workers exigiriam medir cópia de objetos e sincronização da revisão. Sem prefetch adicional, reprocessamento de imagens ou prioridade experimental sem ganho demonstrado. Sem consultas de telemetria novas. Coordenar js/firebase/sync.js e js/business-cache.js com Finance e Assinaturas. Não há alterações nos módulos dessas frentes. Outros ativos compartilhados são js/produtos-mobile.js, js/sale-item-discount-ui.js e css/sale-item-discount.css. Em release futura alinhar imports de sync, HTML, precache e versão.

Lint 638 arquivos, seis testes novos, 16/16 Firestore Emulator de recebimento e desfazer tardio. Grupos direcionados de sincronização e de cache/Clientes/monitor/descontos mantiveram respectivamente 8 e 5 falhas da base. Produtos 39/39. Sem homologação de ponta a ponta com rede real. Próximo passo medir a proporção de provas elegíveis, recebimentos no aparelho, limpeza de busca e quadros no carrinho, antes de alterar outras rotas.

Reprodução local, um processo por vez, usando PERF_PRODUCTS_REF, PERF_STORAGE_REF e SOAK_REF iguais a 30f3f30. Rodar scripts/audit-performance-products-fase3.cjs, scripts/audit-performance-storage-fase3.cjs (PERF_STORAGE_ROUNDS=9), scripts/audit-performance-v24214-soak.cjs e scripts/audit-performance-touch-fase4.cjs com Node. Os artefatos de QA são locais.
