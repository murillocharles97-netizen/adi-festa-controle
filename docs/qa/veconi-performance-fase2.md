# VECONI Performance — Fase 2

Base `038d5bc` (V242.28.1), branch `codex/performance-fase2`. Este relatório contém somente resultados de laboratório com fixtures. O relatório bruto do Android ficou fora do repositório. A versão e o cache atuais continuam sendo a identidade de desenvolvimento.

## Clientes

O perfil inicial encontrou cerca de 53 ms em resolução repetida de rota, cerca de 59 ms em seleção e filtragem de Espaço, 33 ms no cálculo de saldos da lista e 16 ms na preparação da visão de dados. O código refazia o contexto autorizado a cada uso de saldo, inclusive durante ordenação e contagem.

A lista mobile passou a usar um snapshot e as mesmas decisões de exibição durante cada renderização síncrona. Os indicadores compartilham a lista de clientes ativos e são agregados em uma passagem. A primeira montagem continua limitada aos primeiros 10 cartões, com paginação incremental e patch de cartões existentes na pesquisa e atualização. A hidratação de ícones acontece dentro da página. Toda nova passagem reavalia as permissões e o contexto de empresa e Espaço. Não há prova financeira retida entre visitas.

Cinco pares alternados, Chrome emulado 390 px, tema escuro, CPU 4×, 2.001 clientes fictícios e dois Espaços. Valores p50 / p95 em ms.

| Medida | V242.28.1 | Candidata |
|---|---:|---:|
| Primeira pintura útil | 778 / 1.029 | 541 / 642 |
| Primeira montagem do DOM | 383 / 411 | 220 / 223 |
| Pintura útil na revisita | 453 / 541 | 300 / 412 |
| CPU JS na primeira abertura | 359 / 401 | 202 / 215 |
| Bloqueio acumulado acima de 50 ms na primeira abertura | 623 / 893 | 402 / 487 |

A primeira pintura caiu em todos os pares. Excluindo o último, que pode ter concorrido com a inicialização do Emulator, as medianas foram 791 → 530 ms na primeira pintura e 457 → 303 ms na revisita. A mediana de heap observado após a abertura passou de 35,53 para 24,66 MB. Essas leituras não são um ensaio de retenção. Os 10 cartões iniciais, 660 nós, textos e indicadores ficaram iguais.

No perfil exploratório da candidata, indicadores custaram cerca de 128 ms, filtragem e ordenação 8 ms, geração de cartões 11 ms e vinculação 13 ms. O restante inclui outras rotinas da navegação, estilos, layout, despacho de eventos e oportunidade de pintura. A versão final do monitor mede separadamente preparação do HTML de cartões e inserção da árvore.

O smoke adicional no tema claro (um par) mediu primeira pintura de 587 → 489 ms e revisita de 369 → 257 ms, com os mesmos controles de paridade.

A meta de 300 ms foi atingida na mediana da revisita do laboratório. A primeira pintura a frio continua acima. Reutilizar resultados entre visitas exige uma identidade de leitura estável antes da escrita durável, além de invalidar por permissões, Espaço e provas de saldo. O snapshot restrito pode trocar de identidade e a revisão do IndexedDB só muda após o commit. Por isso o reaproveitamento implementado termina ao concluir cada renderização.

## Fiado

A medição separa pré-validação, preparação da venda e da fila, confirmação local durável, idade do item até o envio, gravação do estado de envio, chamada de gravação, verificação da fila, recibo, leituras posteriores e atualização da interface. Os intervalos têm sobreposição. O tempo de fila contém a confirmação por operação. A gravação local contém a preparação da venda e o envio à transação. Não somar medianas de etapas aninhadas.

A leitura de venda que o processamento da fila faz precede a validação de seu recibo. O checkout volta a ler a venda para conferir o identificador e `financialAppliedAt`, e lê o cliente antes de concluir a interface. Paralelizar a leitura do cliente sem uma prova de versão pode aplicar uma projeção anterior. Uma passagem existente da fila pode ter começado antes desse envio. A projeção precisa incluir a versão da venda e ser pelo menos tão nova quanto o estado local para evitar regressão de saldo. A leitura mascarada também pode omitir a versão financeira necessária para essa comparação.

A candidata mede esse custo sem alterar a ordem ou abreviar a confirmação. A confirmação continua a mesma no online e o registro durável continua pendente no offline. A proposta estrutural para liberar nova operação cedo é condicionar o novo atendimento à independência comprovada de cliente, estoque e demais dependências, preservar o envelope original e manter estados distintos de registro local, envio, confirmação e revisão. Essa antecipação fica fora desta candidata.

No Emulator, o mesmo backend da V242.28.1 executou 11 vendas por lado, com Auth e Firestore reais do ambiente isolado. Houve cinco vendas em cada perfil de rede e uma venda offline por lado. Valores p50 / p95 em ms.

| Etapa | Base, 60 ms | Candidata, 60 ms | Base, 450 ms | Candidata, 450 ms |
|---|---:|---:|---:|---:|
| Preparar | 89 / 100 | 89 / 96 | 253 / 485 | 295 / 756 |
| Gravar localmente | 195 / 280 | 171 / 220 | 183 / 204 | 170 / 178 |
| Confirmar na nuvem | 1.612 / 1.731 | 1.339 / 1.478 | 2.380 / 2.497 | 2.350 / 2.430 |

As rodadas de cada lado foram executadas em blocos no mesmo Emulator. A variação observada entre lados não prova aceleração financeira. Na candidata e rede lenta, a passagem pela fila levou 1.444 / 1.592 ms, a chamada de gravação 513 / 634 ms, a leitura posterior da venda 406 / 413 ms e a do cliente 469 / 505 ms. As duas leituras são uma oportunidade mensurável para projeto futuro com prova equivalente.

Em ambos os lados, a venda offline ficou pendente sem efeito no servidor até a reconexão. Depois de sincronizar, os 11 saldos de cada empresa fictícia refletiram as vendas e o estoque caiu uma unidade por venda. O total de documentos de venda e movimentos de estoque foi de 11 em cada execução.

## Pausas e persistência

`emit` reutiliza a classificação da fila no diagnóstico da mesma emissão. Para os contadores do Firebase SDK, consulta apenas os números usados naquele painel, sem clonar o histórico de até 250 entradas. A exportação técnica completa usa as fontes existentes. Um microbenchmark Node com snapshot igual por campo mediu 0,184 / 0,238 → 0,010 / 0,018 ms com fila vazia e 0,239 / 0,278 → 0,032 / 0,050 ms com 80 entradas fictícias. A leitura da fila caiu de duas para uma por emissão nesse trecho. É uma prova isolada de trabalho redundante, sem prever redução igual no tempo total da interface.

O monitor agora separa clone de staging, comparação dos registros, espera pela leitura de geração, leitura de revisão, enfileiramento dos writes e conclusão do IndexedDB. Também separa diagnóstico e notificação dos assinantes de sync. O tempo até o callback do IndexedDB inclui espera pela transação e pelo despacho da thread, além da própria leitura ou gravação. O custo real de I/O não pode ser inferido isoladamente pelo tempo total da transação.

Em três execuções com 10.642 registros fictícios, alterar um registro durou 301 / 303 ms. O staging mediu 200 / 205 ms, a comparação 79 / 83 ms e a transação IndexedDB 8 / 14 ms. Uma linha operacional foi escrita por execução. O pico relatado no aparelho não se reproduziu. O recorte comprova custo de preparação em base grande; a causa da espera longa em campo ainda depende dos novos intervalos.

Os frames longos registram duração de bloqueio e tempo da etapa de renderização quando o navegador oferece essas métricas. O relatório não exporta scripts, URLs, textos pesquisados, identificadores nem valores financeiros. A métrica de interação do monitor continua sendo uma amostra local e não o INP oficial. [Long Animation Frames](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceLongAnimationFrameTiming) · [IDBTransaction](https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction)

## Reproduzir

- Clientes: `node scripts/audit-performance-client-list-fase2.cjs`. Por padrão, cinco pares no tema escuro. O arquivo de saída fica em `qa-artifacts/performance/`.
- Diagnóstico de sync: `node scripts/audit-performance-sync-emit-fase2.cjs`. Compara a candidata com `038d5bc` e verifica igualdade dos campos da emissão.
- Fiado: rodar o Emulator em projeto demo `demo-veconi-v24220`, com Auth, Firestore e Functions locais, e executar `node scripts/audit-receipt-emulator-v24220.cjs --vendas-fase2 --app <checkout> --label <rótulo> --cenarios rapida:5,lenta:5,offline:1`. Usar rótulos distintos por checkout e fornecer os módulos oficiais do SDK 10.13.2 em `VECONI_QA_FIREBASE_SDK`. O perfil local usa CPU 4× e latências impostas de 60 e 450 ms. O roteiro prova gravador e confirmação do checkout, com criação do rascunho via API JS do app. A navegação e o toque no carrinho são exercitados no laboratório de venda, separadamente.
- Persistência: `PERF_STORAGE_TRACE=1` no laboratório `scripts/audit-performance-runtime-c643cc5.cjs`, com `PERF_PROFILE=mobile-dark`, `PERF_VOLUME=large` e `PERF_ROUTES=none` para isolar persistência da navegação.

## Validação e limites

- Suíte direcionada: 168/178 em ambos os lados. As mesmas 10 falhas de fixtures e expectativas legadas foram conferidas pelo nome. O teste de recuperação V186 depende de um objeto Git histórico, por isso o controle do arquivo exportado da base foi executado com acesso de leitura a essa referência.
- Pacote público de 328 arquivos e 66/66 testes de contenção aprovados. O diff preserva Functions, Rules, índices, Loja Online e o protocolo.
- O teste de Fiado usou um manifesto temporário com os endpoints operacionais do backend original e ambiente demo, para evitar bloqueio de discovery no Windows. O host executou o Emulator em Node 26. Nenhuma revisão de servidor foi alterada.
- Android físico da candidata, recebimentos reais, Produtos e abertura a frio completamente offline não estão cobertos nesta rodada.
