# VECONI Performance — Fase 1

Em 11/12/2026, `origin/main` estava em `bfdb023` e veconi.app.br servia a V242.26.1. Cache de referência `veconi-v242261-pdv-v1`. Candidata local na branch `codex/performance-fase1`. O pacote ainda usa a identidade de desenvolvimento da base. Na preparação de uma release, atualizar versão, cache e referências de precache em conjunto, inclusive os imports de sincronização. As duas especialidades acionadas foram Performance e Arquitetura. A Skill frontend-design foi usada para compor o painel com os componentes administrativos existentes.

## Medições reproduzíveis

Chrome headless, 390 × 844, tema escuro, CPU 4×, 2.001 clientes, 2.006 produtos, 5.001 vendas e 1.601 recebimentos fictícios. Os perfis do laboratório não representam o Android físico. Mediana e p95 em milissegundos. O percentil por posto mais próximo é o máximo quando há de três a sete rodadas. As caudas são descritivas.

### Clientes: resposta remota e atualização incremental

O paginador já reaproveitava os cartões mobile por chave. Após o patch incremental bem-sucedido, ainda rodava a vinculação da lista inteira e a hidratação global do Lucide. A ablação suprimiu somente essas duas passadas. O commit `ae36d73` preserva o caminho alternativo de renderização, as três leituras simuladas por rodada, os 20 cartões, os 1.303 nós da lista e o foco. Passou de 177 para zero SVGs anteriores substituídos por resposta idêntica.

| Medida após resposta de 80 ms, 7 pares | Base p50 / p95 | Candidata p50 / p95 |
|---|---:|---:|
| Primeira resposta até DOM | 81,3 / 83,1 | 37,9 / 43,3 |
| Primeira resposta até duas pinturas | 239,0 / 263,4 | 168,9 / 183,0 |
| Resposta idêntica até DOM | 59,8 / 65,4 | 12,3 / 15,1 |
| Resposta idêntica até duas pinturas | 161,5 / 179,8 | 30,4 / 41,5 |
| Bloqueio acima de 50 ms, resposta idêntica | 56 / 64 | 0 / 0 |
| CPU de tarefas, três respostas no contexto | 651 / 689 | 327 / 339 |

Para a resposta idêntica, a mediana até o DOM caiu 79%. O heap observado após três respostas foi de 19,38 para 17,69 MB na mediana. É uma amostra pós-interação, sem ensaio de retenção. O paginador mantém o mesmo volume de leituras.

| Rede simulada, 3 pares por perfil | Resposta idêntica até 2 pinturas, base | Candidata |
|---|---:|---:|
| Resposta imediata da fixture | 161,2 / 181,6 | 27,5 / 30,5 |
| Atraso de 450 ms antes de responder | 159,2 / 182,7 | 38,2 / 69,5 |

O atraso de rede é imposto por um temporizador no stub e fica fora da coluna de renderização. A confirmação financeira não é exercitada por esse stub.

### Busca local de Clientes

O listener em fase de captura de `app.js` atrasava a busca por 300 ms, inclusive sem conexão. A candidata usa 75 ms quando a busca é local. Quando existe caminho remoto, conserva 300 ms, inclusive se a conexão voltar enquanto o primeiro timer aguarda. A busca reaproveita os filtros e a atualização dos cartões existentes.

| Cinco pares, digitação rápida, duas pinturas | Base p50 / p95 | Candidata p50 / p95 |
|---|---:|---:|
| Offline, cliente encontrado | 380,1 / 393,2 | 155,2 / 161,3 |
| Offline, sem resultados | 368,1 / 368,2 | 140,8 / 145,9 |
| Online, consulta observada | 392,2 / 651,0 | 393,5 / 396,3 |

A mediana offline caiu 59% com resultado e 62% sem resultados. O foco permaneceu no campo nas duas versões. Limpar a busca restaurou os cartões. A digitação rápida produziu zero consultas offline e uma consulta online ao stub.

### Navegação e hierarquia dos gargalos

Sete aberturas por lado no laboratório da V242.15. Primeira pintura útil no mobile após a troca de tela:

| Rota | V242.26.1 p50 / p95 | Candidata p50 / p95 |
|---|---:|---:|
| Clientes | 639 / 1.220 | 510 / 1.008 |
| Produtos | 597 / 804 | 504 / 594 |
| Vender | 478 / 682 | 380 / 425 |
| Início | 323 / 768 | 289 / 617 |

Coletas em blocos. O cenário usa dados locais e não exercita o paginador. As diferenças acima medem variação observada, sem atribuição causal. Em Clientes, o shell aparecia bem antes da lista, mas o bloqueio acumulado acima de 50 ms foi de 393 ms na mediana da base. Produtos teve cerca de 15,6 mil nós contabilizados pelo CDP e 189 ms de recálculo de estilo na primeira ida da base. Isso inclui nós já destacados que aguardam coleta. Em Início, o heap medianamente observado variou de 15,2 a 22,1 MB, com p95 de 22,1 a 22,2 MB. Uma captura isolada não comprova vazamento.

A rodada complementar do laboratório de runtime, 5 contextos na candidata com o monitor desligado, encontrou Histórico em 425 / 870 ms na primeira ida e 389 / 507 ms no retorno. Para as primeiras ações, mediu busca em Produtos 451 / 602 ms, ordenação 535 / 813 ms, busca em Vender 120 / 469 ms, inclusão no carrinho 88 / 248 ms e abertura da sacolinha 142 / 175 ms. A busca de Clientes sem resultados foi 382 / 480 ms nesse controle, antes de reduzir o debounce local. A latência de abertura do perfil do cliente fica instrumentada para nova amostragem. O shell e a proteção contra tarefas de uma rota anterior, já aprovados na V242.15, foram preservados.

### Inicialização, persistência, imagens e nuvem

Três sessões na candidata, com Auth e Firestore no Emulator, callables de bootstrap simulados, 25 produtos e rede CDP de 80 ms. A tela de login fria ficou em 10.953 / 11.022 ms, o login até o Dashboard em 2.763 / 3.532 ms, a hidratação subsequente em 242 / 2.052 ms e a reabertura autenticada online em 4.516 / 5.230 ms. O controle da base para o smoke offline foi de uma execução. Essa comparação não isola efeito sobre a inicialização. Com o Service Worker instalado, Produtos e Dashboard abriram offline com a sessão em andamento na base e na candidata. A reabertura a frio offline chegou a `network_error` nas duas versões, e ambas voltaram ao Dashboard e atualizaram o catálogo após reconectar. O roteiro agora aguarda a montagem real da rota. A checagem antiga de dois frames era insuficiente desde que a navegação passou a aguardar frames e agendar a montagem. No recorte estático da base, o HTML carregava 141 scripts e 80 folhas de estilo, cerca de 980 KB e 265 KB gzip, respectivamente.

- No laboratório complementar, montar o snapshot fictício no IndexedDB custou 1.872 / 1.934 ms, alterar um produto 326 / 400 ms e reabrir a base 839 / 973 ms. A transação de atualização gravou um documento para um snapshot de cerca de 10,6 mil registros. O próximo perfil deve separar cópia e normalização síncronas, comparação de registros e transação. A medição de gravação isolada desfaz a hipótese de que todos os documentos sejam regravados por uma alteração simples.
- No mesmo laboratório, preparar um JPEG fictício de 2,25 MB custou 314 / 363 ms. O exemplo gerou imagem principal de cerca de 371 KB e miniatura de 27 KB. A escrita de 30 imagens fictícias no Cache Storage custou 154 / 216 ms e a leitura amostrada 2 / 2 ms. Essa prova mede a preparação sob demanda e volume local. A separação de impacto na inicialização autenticada e decodificação dos cards ainda requer perfil próprio.
- Em `vendas.js`, a venda copia a base antes de gravar. Em `business-cache.js`, o preparo compara o snapshot e a transação aplica as diferenças. Alterar isso exige prova de paridade dos documentos e do journal da fila. Na venda Fiado, a verificação do envelope e a confirmação do checkout leem documentos em momentos diferentes. A remoção de uma dessas leituras precisa comprovar que preserva a mesma evidência.
- Em `sync.js`, a emissão de estado calcula contagens da fila e diagnóstico mesmo com o painel fechado. O pull carrega coleções em sequência e grava o snapshot antes de avançar o cursor. O custo relativo de `sync.emit`, consulta e persistência está instrumentado. A ordem que protege o cursor permanece igual.
- O relatório V242.20 mediu confirmação de recebimento no Emulator em 890–1.117 ms com rede rápida, 3.637–3.753 ms com rede lenta e 1.575 ms com resposta perdida. São resultados históricos, reaproveitados da versão que paralelizou as provas e devolveu o recibo com a gravação. A confirmação histórica ainda pode percorrer 13 consultas sequenciais por aliases em `fiado-history-service.js`. É uma hipótese de cauda para medir por tipo de conta. Na Fase 1 ainda não houve nova medição de cold start, latência financeira autenticada ou leituras faturáveis em produção.

## Usar VECONI Performance

No menu **Desenvolvedor → VECONI Performance**, inicie, reproduza o atraso, volte ao painel, encerre e baixe o JSON. O acesso usa a mesma verificação local da área de dispositivos, restrita à conta master. Com a sessão aberta, o diagnóstico acompanha mudanças online/offline. Encerra em até 10 minutos. Mantém um relatório em memória, limpa ao sair da sessão e inicia vazio a cada diagnóstico.

O JSON contém séries de tempos e contagens com nomes e rotas permitidos. Limite de 160 séries e 120 amostras recentes por série. `count` inclui observações anteriores à janela de 120. Entradas indisponíveis não geram valores sintéticos. Eventos de interação são agregados por interação observada, sem gravar seu identificador no relatório. Document Navigation contém apenas tempos numéricos da abertura do documento. `firestore.*` observa caminhos já medidos pelo SDK da aplicação e `server.call` observa os callables existentes. Esses contadores têm cobertura diferente de leituras administrativas no backend. `payment.remote` mede confirmação operacional durante uma passagem da fila. O tempo de espera anterior na fila e a apresentação do comprovante são fases distintas. `sale.remote` mede o caminho de confirmação explícita da venda Fiado. Nenhum nome, telefone, valor, parâmetro, endereço de recurso ou log de erro é exportado. O painel não gera chamadas Firebase, writes de persistência ou filas próprias.

O script pesa cerca de 10,5 KB bruto e 3,6 KB gzip. A análise estática estimou acréscimo de 4,4 KB gzip no JavaScript do HTML e 5,8 KB gzip no precache, com o CSS sem alterações. O painel desativado mantém os observadores da ferramenta desligados. O diagnóstico antigo `?perf-nav=1` permanece disponível. PWA instalado e comportamento no Android físico ainda precisam de medição com a candidata de release.

## Ordem recomendada

| Prioridade | Intervenção | Impacto / esforço / risco |
|---|---|---|
| 1 | Atualização incremental de Clientes e debounce de busca local. Medir agora na rotina Android. | Alto / baixo / baixo |
| 2 | Medir busca e ordenação de Produtos por etapa. Testar memoização de chaves por revisão de catálogo e hidratação de ícones limitada à região alterada. | Alto / baixo a médio / baixo |
| 3 | Vender, Histórico e lista de Clientes. Dar prioridade ao conteúdo local autorizado e reduzir a montagem síncrona. Manter contexto, chave de página e provas de validade ao cancelar ou retomar trabalho. | Alto / médio / médio |
| 4 | Isolar clones e serializações em gravação e emissão da fila. Separar diagnóstico sob demanda da atualização observada por assinantes. Validar IndexedDB, retomada, escrita concorrente e idempotência. | Alto / médio a alto / alto |
| 5 | Medir confirmações por tipo de conta, reconexão e tamanho do histórico. Estudar reuso da mesma prova dentro da operação e redução de consultas sequenciais com paridade demonstrada. | Alto / alto / alto |

A instrumentação usa PerformanceObserver com detecção por tipo, relógio monotônico e rAF para medir pontos de navegação sem dependências externas. A série de Event Timing mede amostras observadas e o INP de campo continua sendo a referência, com 200 ms como limiar de bom desempenho. A API `scheduler.yield()` é candidata para fatiar CPU com fallback, desde que a continuação possa checar o contexto. Virtualização e `content-visibility` merecem ablação em Produtos/Histórico, com teste de foco e restauração de rolagem. Worker é candidato para computação sem efeitos, após medir o custo de copiar dados. Lazy loading, prefetch e cache de memória ficam condicionados a medição, disponibilidade offline e invalidação por revisão. Para Cloud Functions, medir cold start por revisão antes de introduzir instâncias mínimas ou custo recorrente. [INP](https://web.dev/articles/inp) · [PerformanceObserver](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceObserver/supportedEntryTypes_static) · [Long Animation Frames](https://developer.mozilla.org/en-US/docs/Web/API/Performance_API/Long_animation_frame_timing) · [Scheduler.yield](https://developer.mozilla.org/en-US/docs/Web/API/Scheduler/yield) · [Firebase Functions](https://firebase.google.com/docs/functions/tips)

## Comandos e evidências

- `node scripts/audit-performance-fase1.cjs` para a ablação e a comparação pareada. Variações com `FASE1_QUERY_DELAY=0` e `450`.
- `node scripts/audit-performance-navigation-v24215.cjs` com `PERF_ROUNDS=7` e `PERF_NAV_THEMES=dark` em cada checkout. `PERF_NAV_REF=bfdb023` permite congelar os recursos conhecidos da baseline.
- `node scripts/audit-performance-local-search.cjs` com `FASE1_ROUNDS=5` para reproduzir a busca pareada e a cadência de consultas.
- `node scripts/audit-performance-runtime-c643cc5.cjs` com `PERF_ROUNDS=5`, `PERF_PROFILE=mobile-dark`, `PERF_VOLUME=large` e `PERF_ROUTES=clientes,produtos,vender,historico,inicio`. Saídas brutas ficam em `qa-artifacts/performance/`, fora do histórico.
- No Emulator, executar `audit-performance-startup-c643cc5.cjs` com o projeto demo e o SDK local conforme o relatório da V242.1. `PERF_PROFILE=mobile-dark`, `PERF_ROUNDS=3` e `PERF_STARTUP_OUTPUT=fase1-startup.json` reproduzem a amostra de startup.
- `node scripts/audit-performance-monitor.cjs` passou em 360, 390, 412, 768 e 1.366 px, claro e escuro. O smoke cobre acesso negado, início, navegação, uso offline e encerramento com JSON sem novas requisições externas. O teste unitário cobre limites, privacidade, permissão e descarte da sessão.
- Suíte direcionada: base 128/130, candidata 130/132. As duas falhas iguais são `checkout displays the stock conflict before confirmation or charging on a terminal` (fixture sem `draftDetails`) e `the receipt form guard uses the same archived-record rule exported by the sync module` (expectativa estrutural preexistente). Build e contenção do pacote público aprovados, com 66/66 testes de contenção.

Arquivos compartilhados a conferir na integração com a Loja Online: `index.html`, `service-worker.js` e `public-site.manifest.json`. As alterações adicionam o monitor, seu acesso e sua entrada de precache. Nenhum template, cadastro, Function, Rule ou fluxo de site público foi editado.
