# VECONI Performance — Fase 3

Base local e remota conferida em V242.30, `e4384c2`. Desenvolvimento em `codex/performance-fase3`. O Studio já integra a base. A frente de Controle de Caixa ficou no worktree do Claude.

## Resultados

Tempos em ms, p50 / p95. As rodadas do Chrome usaram dados fictícios, 390 px, tema escuro e CPU 4×. Nos ensaios pareados, a ordem foi alternada. Com 5–7 amostras, o p95 descreve a cauda observada do laboratório. Sem medidas em Android físico nesta fase.

| Fluxo | Base | Candidata | Ganho p50 |
|---|---:|---:|---:|
| Persistência, repetição sem mudanças | 110 / 132 | 36 / 53 | 67% |
| Persistência, alteração em uma coleção | 122 / 149 | 70 / 97 | 43% |
| Persistência, mudança em várias coleções | 174 / 185 | 166 / 228 | 5% |
| Persistência, carga em massa | 414 / 552 | 330 / 464 | 20% |
| Clientes, primeira abertura com Fiado legado encerrado | 2.155 / 2.184 | 546 / 556 | 75% |
| Clientes, retorno no mesmo cenário | 1.886 / 2.001 | 281 / 290 | 85% |
| Clientes, primeira abertura no controle geral | 566 / 643 | 585 / 665 | −3% |
| Clientes, retorno no controle geral | 314 / 335 | 306 / 328 | 3% |
| Produtos, primeira abertura | 957 / 1.172 | 864 / 1.339 | 10% |
| Produtos, ordenação por estoque | 1.173 / 1.327 | 592 / 814 | 50% |
| Produtos, busca SKU de variante | 148 / 160 | 98 / 125 | 34% |
| Produtos, busca vazia | 185 / 212 | 82 / 85 | 56% |
| Produtos, busca ampla | 464 / 681 | 425 / 505 | 8% |
| Histórico, processamento do feed em VM | 15,11 / 19,02 | 7,42 / 8,19 | 51% |
| Dashboard desktop, render e bind em VM | 63,95 / 68,96 | 38,42 / 46,39 | 40% |

- **Persistência.** As 7 rodadas usaram 10.642 registros, incluindo as raízes dos campos. O cache compara o conteúdo e a ordem, reaproveita somente cópias privadas equivalentes e clona o que mudou. Uma alteração passou de 74 para 43 ms na preparação e de 49 para 23 ms na comparação. A transação IndexedDB ficou em 4 → 5 ms na mediana. O heap observado após a alteração simples passou de 11 para 9 MB. Na mudança mista, o p95 subiu e o heap passou de 9 para 13 MB. Na carga em massa, o tempo bloqueado acima de 50 ms ficou em 163 / 193 → 157 / 252 ms. O ensaio mede staging, diff e commit do cache. A normalização anterior e a captura operacional explicam por que esse total tem fronteiras diferentes dos 301 ms da Fase 2.
- **Clientes.** Em 5 pares com cerca de 2 mil clientes e 5 mil vendas, o índice temporário evita percorrer as vendas para cada abertura do Fiado legado. Chaves mantêm o cliente e o hash originais. Indicadores nesse cenário passaram de 1.724,5 para 113,7 ms, filtros de 8,0 para 8,1 ms, cartões de 9,1 para 10 ms e atualização do DOM de 4,2 para 4,6 ms. JavaScript passou de 1.815 para 204 ms e bloqueio de 2.014 para 410 ms na primeira visita. O heap amostrado ficou em 43,0 → 45,1 MB. A abertura geral segue acima de 300 ms, com aproximadamente 176 ms de layout na primeira visita de ambos os lados. O primeiro ajuste experimental de memoização foi descartado. Os smokes conferiram paridade de cartões e indicadores, edição, busca, foco e troca de Espaço.
- **Produtos.** Em 5 pares com 2.006 produtos e variantes, a ordenação usa a quantidade em estoque sem recalcular o mínimo por comparação. Somente a ordenação por vendas consulta o histórico local. A busca monta os primeiros resultados e inicializa os ícones novos. Na ordenação por estoque, o JavaScript caiu de 739 / 858 para 159 / 219 ms. Em um par adicional a 360 px no tema claro, a digitação real até a pintura caiu de 443 para 184 ms com a espera local de 75 ms. Fotos e variantes foram conferidas com URLs fictícias. O p95 da abertura aumentou na amostra. A busca também restaura o carregamento incremental quando há mais de 50 resultados. Um smoke em 412 px usou a rolagem real após limpar a busca.
- **Histórico.** Em 9 pares em Node, com 5 mil pagamentos e 240 eventos, a montagem reutiliza o escopo e indexa apenas os pagamentos do feed, preservando a primeira ocorrência. Chamadas diretas de contexto passaram de 480 para 1. Com apenas um pagamento no feed, a mediana oscilou 6,69 → 6,82 ms. A igualdade dos eventos, pendência local, ordenação e troca de escopo foram verificadas.
- **Dashboard.** Em 11 pares em Node com 5 mil vendas, a vinculação usa a consulta de contas do Espaço ativo, sem agregar novamente os indicadores completos. Projeções locais passaram de duas para uma e a saída HTML e a chamada de conferência foram iguais nos dois lados.

Em três visitas por perfil no laboratório de rotas, a primeira pintura do **Histórico** no mobile ficou em 402 / 542 → 404 / 418 ms. O ganho medido na montagem do feed depende do volume de eventos remotos e ainda não se converteu em menor mediana de abertura. **Dashboard mobile** ficou em 237 / 256 → 236 / 259 ms. No desktop, o retorno ao Dashboard passou de 101 / 113 para 80 / 89 ms. **Financeiro mobile**, com serviço de teste local, ficou em 482 / 486 → 507 / 539 ms na abertura e 323 / 332 → 272 / 292 ms no retorno. O roteiro passou dos dois lados sem erro de rota. O número de listeners nas primeiras visitas foi igual por rota e perfil. A amostra de retornos inclui DOM recém-removido e não comprova retenção.

## Fiado e Financeiro

A Fase 2 em rede simulada lenta mediu confirmação de 2.350 / 2.430 ms, passagem pela fila de 1.444 / 1.592 ms, leitura posterior da venda de 406 / 413 ms e do cliente de 469 / 505 ms. São referências do ensaio anterior, sem nova comparação remota nesta etapa.

O fluxo lê a venda autorizada e verifica seu recibo antes de baixar o item da fila. A consulta atual de recibo retorna a confirmação, sem carregar as provas completas de venda e de cliente. Uma próxima etapa pode reaproveitar, uma vez, a venda já verificada pela fila, condicionada à empresa, geração, Espaço, sessão, permissões, identificadores, versão e aplicação financeira. Manter a leitura canônica do cliente até haver uma prova equivalente. Liberar operações independentes após a gravação durável exige garantir que elas não consumam estoque ou saldo do estado pendente. Confirmação perdida, troca de escopo, concorrência, cancelamento, idempotência e fila offline devem continuar nos testes dessa proposta.

A entrada no Financeiro espera o catálogo de Espaços, o perfil de visualização e os dados da seleção. O carregador já paraleliza partes independentes do painel e mostra o núcleo antes dos cartões. A fixture local mede o custo de UI, sem estimar a latência dessas chamadas em produção. O próximo instrumento deve separar cada leitura, os dois repaints e o retorno pela mesma seleção. O Dashboard mobile também recompõe o conteúdo ao receber atualizações. Priorizar medição antes de alterar as invalidações ou o conteúdo apresentado.

## Abertura completamente offline

Com o SDK remoto indisponível, a V242.30 ficou na logo durante os 8,28 s do ensaio. A candidata exibiu o erro recuperável em 2,20 s. Com o SDK disponível e sem conexão, a candidata exibiu o aviso em 1,99 s e fez zero leituras Firestore ou callables durante o bootstrap. Chrome mobile e Firebase Emulator, com sessão de teste persistida. Após reconectar e tocar em **Tentar novamente**, recuperou a sessão em 2,80 s, com os 25 registros restaurados. Fila fictícia e tema foram preservados.

O acesso operacional a frio ainda depende da validação de perfil, empresa, vínculo e geração. Para liberar o ambiente privado offline, avaliar uma prova local com validade definida e vinculada a usuário, empresa, geração, Espaços e permissões. A política precisa especificar o efeito de revogação e mudança de permissões enquanto o dispositivo estiver desconectado. A correção entregue trata a espera indefinida e mantém o controle de acesso existente.

## Verificação

- Lint e build aprovados. O empacotador público gerou 331 recursos em um diretório novo e os 66 testes de contenção passaram.
- Suíte direcionada: 222 aprovados na candidata e 216 na base. As mesmas 13 falhas por nome e um teste de concorrência no Emulator fora dessa suíte nos dois lados. Os seis testes adicionais cobrem isolamento das cópias e concorrência no cache, recuperação de abertura, escopo no Dashboard e a revisão do estado de Fiado legado entre renderizações.
- Testes isolados de PWA com Emulator recuperaram uma sessão válida ao reconectar e preservaram a fila. A primeira abertura operacional totalmente offline, a atualização de uma futura release e a homologação em Android físico seguem pendentes.
- O delta dos oito arquivos públicos alterados soma aproximadamente 6,1 kB de fonte e 1,8 kB em gzip por arquivo somado, com as quebras de linha normalizadas. Sem dependências novas.

Performance, Mobile/PWA e Arquitetura participaram dos ensaios e da revisão.

## Reproduzir

```powershell
node scripts/audit-performance-storage-fase3.cjs
node scripts/audit-performance-products-fase3.cjs
$env:PERF_CLIENTS_REF = 'e4384c2'
node scripts/audit-performance-client-list-fase2.cjs
$env:PERF_CLIENTS_CLOSED = '1'
node scripts/audit-performance-client-list-fase2.cjs
node scripts/audit-performance-history-fase3.cjs
node scripts/audit-performance-dashboard-fase3.cjs
```

Os arquivos de medição ficam na pasta local ignorada `qa-artifacts/performance`. Cada ensaio deve rodar sem outros perfis do Chrome em paralelo. Na persistência, o próximo ganho exige uma lista confiável de registros alterados por operação, com comparação defensiva nas entradas que ainda podem editar a base diretamente. A candidata não introduz esse contrato. As otimizações mantêm o monitor e não adicionam consultas ao Firebase ou coleta de dados. Nenhum teste de longa duração de heap foi executado.
