# VECONI Finance, Fase 1

Feita sobre V242.33 (`0f43691`) e preparada como release V242.35 sobre V242.34 (`93922a3`). Branch `claude/veconi-finance-fase1`. Só implementação e validação local, com dados fictícios. Sem publicação, migração, regra nova ou ativação de funcionalidade.

## O que mudou

1. **Lucro com uma única conta.** Início no celular, Início no computador, Fechamento, Desempenho e Financeiro usam `PerformanceModel.saleResult` e `PerformanceModel.commercial`. Antes, celular e computador tratavam venda sem custo de formas diferentes.
2. **Indicadores no motor que já existia.** `FinancialEngine.indicators` reúne caixa, despesas, saldo, contas e previsão. Não há segundo motor e nada é gravado.
3. **Novo Resumo** em `js/financial-summary.js`, carregado só ao abrir o Financeiro. Ele monta a tela e não consulta o servidor nem calcula saldo.
4. **Abas** Resumo, Fluxo, Contas e Agenda. As telas anteriores continuam acessíveis em subabas.

| Aba | Telas |
|---|---|
| Resumo | nova tela |
| Fluxo | Realizado e previsto, Lançamentos, Categorias |
| Contas | Contas e cartões, Faturas e limites, Carteiras e saldos |
| Agenda | Contas a pagar e a receber |

## Definição dos indicadores

| Indicador | Conta | Não entra |
|---|---|---|
| Vendido | vendas válidas do período, com a diferença das trocas | vendas canceladas ou desfeitas |
| Lucro bruto | vendido menos custo registrado na venda | vendas sem custo, que são contadas e avisadas |
| Resultado operacional estimado | lucro bruto menos despesas operacionais por competência | compra de estoque, retirada, investimento, transferência, estorno, pagamento de fatura, gasto pessoal e categoria a conferir |
| Fluxo de caixa realizado | dinheiro que entrou menos dinheiro que saiu | compra no cartão, transferência interna |
| Disponível agora | contas e carteiras marcadas como disponíveis | limite de cartão, valores a receber, investimentos |
| A receber | Fiado dos clientes mais recebimentos lançados | o que já foi recebido |
| A pagar | contas e faturas em aberto no mês consultado | contas de outros meses |
| Saldo previsto | disponível mais compromissos com data até o fim do mês | Fiado sem data e recebimento atrasado |

Regras que evitam duplicidade:

- **Cartão:** a compra é despesa uma vez, no dia da compra. O pagamento da fatura só movimenta o caixa.
- **Mercadoria:** já entra pelo custo da venda. A compra de estoque só movimenta o caixa.
- **Combustível:** a parte que já está no custo do serviço não é descontada de novo. Só o excedente vira despesa.
- **Carteira física e gaveta:** o Resumo soma só as contas e carteiras do Financeiro. O valor contado na gaveta do Controle de Caixa nunca é somado ao disponível.

### Cenário de conferência

| | Combustível fora do custo | Combustível já no custo |
|---|---:|---:|
| Vendido | R$ 650,00 | R$ 650,00 |
| Lucro bruto | R$ 511,25 | R$ 511,25 |
| Despesa paga | R$ 170,00 | R$ 170,00 |
| **Fluxo de caixa realizado** | **R$ 480,00** | **R$ 480,00** |
| Resultado operacional | R$ 341,25 | R$ 480,00 |

Na segunda coluna, R$ 138,75 dos R$ 170,00 já estavam no custo do serviço.

### Classificação das categorias

`classifyEntry` lê a categoria e devolve um grupo. É só leitura: nenhum lançamento é reclassificado. Categoria criada pelo cliente, "Insumos" e "Financeiro" sem subcategoria ficam em "a conferir", aparecem como aviso no Resumo e não entram no resultado operacional.

## Gráfico

- Dois painéis sincronizados pelo dia: saldo acumulado do mês e resultado de cada dia. Cada um tem seu eixo.
- A linha começa em zero. Ela mostra o movimento do mês, não um saldo histórico, que o sistema não guarda.
- A previsão é pontilhada, só existe no mês atual e some quando faltam dados: faturas não carregadas, mês no limite de 500 lançamentos ou nenhuma conta cadastrada.
- O dia pode ser escolhido por mouse, toque ou teclado, e há uma tabela com os mesmos valores.

## Offline e segurança

- O último Resumo fica só na memória da aba, por até 15 minutos, separado por usuário, negócio, função e permissões. Serve para mostrar a tela na volta e nunca autoriza uma operação.
- Sem conexão, o Resumo mantém esses valores com horário e aviso. Ao sair da conta, são descartados.
- Pagamentos, recebimentos e transferências continuam nos serviços e transações que já existiam, com a mesma revalidação.
- Quem não tem `profit.view` não vê lucro nem resultado operacional. Quem não consulta histórico vê "Sem acesso" em Vendido.

## Desempenho

Laboratório local com dados fictícios, 7 rodadas por versão, medianas, base V242.33. Celular simulado com CPU 4 vezes mais lenta e 80 ms de rede. Não representa o tempo do Firebase real.

| Medida | Celular, primeira | Celular, retorno | Computador, primeira | Computador, retorno |
|---|---:|---:|---:|---:|
| Conteúdo útil (ms) | 1951 → **1332** | 490 → **131** | 369 → **193** | 175 → **26** |
| Tela completa (ms) | 1951 → **1798** | 491 → **332** | 369 → **325** | 175 → **52** |
| Maior tarefa (ms) | 417 → 340 | 256 → 229 | 53 → menos de 50 | sem tarefa longa |
| Consultas | 25 → **15** | 24 → **14** | 25 → **15** | 24 → **14** |
| Documentos lidos | 99 → 85 | 97 → 83 | 99 → 85 | 97 → 83 |

O que custou mais: o código do Financeiro passou de 94 para 121 KB compactados, carregados só ao abrir o módulo, e o trabalho total do processador na primeira abertura no computador foi de 244 para 473 ms, diluído na animação de entrada e sem tarefa longa. O Início não mudou (204 → 191 ms no celular, 44 → 44 ms no computador).

A primeira versão do Resumo tinha piorado a tela completa no celular. Foram corrigidos: medições que forçavam o layout, variável do carrossel herdada por todos os elementos e a recriação de todos os ícones do app a cada atualização.

Para repetir: `QA_ROUNDS=7 node scripts/audit-financeiro-performance.cjs` e o mesmo comando com `QA_REF=<commit>` para a versão anterior.

## Validação

| Verificação | Resultado |
|---|---|
| `tests/*.test.js` | 65 falhas, as mesmas 65 da base |
| `tests/*.test.cjs` | 57 falhas, as mesmas 57 da base |
| Functions | 3 falhas, as mesmas 3 da base |
| Testes novos do Financeiro | 24 de 24 |
| Lint, build, build público e contenção pública | passaram |
| `scripts/audit-financeiro-resumo.cjs` | 107 de 107 |

O roteiro de navegador cobre 320, 360, 390, 412, 768, 1024 e 1440 px em tema claro e escuro: estouro lateral, contraste, tamanho de texto, alvos de toque e console. Também exercita as oito telas, os quatro lançamentos, o atalho Caixas, troca de Espaço e de mês, teclado, toque, carrossel, movimento reduzido e offline.

Cinco testes antigos procuravam textos da tela anterior e foram atualizados: `financial-home-v129`, `financial-refinement-v128`, `financial-module-v1`, `financial-credit-cards-v2` e `app-intro-tutorial`.

Quatro roteiros antigos de navegador (`audit-financial-accounts-cards-v130`, `audit-financial-shared-accounts-v131`, `audit-financial-global-credit-cards-v132` e `audit-global-financial-resources-v134`) já falhavam na base, porque contam as cópias do carrossel infinito como cartões duplicados. Eles também procuram a tela substituída e precisam ser aposentados ou reescritos. O roteiro novo cobre a tela atual.

O atalho Caixas foi validado até abrir o painel, porque o laboratório não simula o servidor do Controle de Caixa.

Não foi testado: Firebase real, aparelho físico, Safari no iPhone e leitor de tela.

Capturas em `docs/screenshots/veconi-finance-fase1/`.

## Limites conhecidos

- O aparelho guarda cerca de 200 vendas recentes. Se o mês tiver mais, Vendido e Lucro bruto aparecem como parciais e o resultado operacional fica em revisão.
- "A pagar" cobre só os vencimentos do mês consultado. Conta vencida de mês anterior aparece ao escolher aquele mês.
- O fluxo de caixa não é comparado com o mês anterior, porque exigiria outra consulta.
- Venda em dinheiro ainda entra na conta padrão do Espaço, não na carteira física. Isso depende da fase 2 do Controle de Caixa (`docs/controle-de-caixa-fase2-proposta.md`).
- Uma troca no período deixa o lucro em revisão, como já acontece no Início.
- Entre 768 e cerca de 900 px o título do topo do app quebra em várias linhas. Já era assim na base e não é do Financeiro.

## Arquivos compartilhados com outras frentes

| Arquivo | Mudança |
|---|---|
| `service-worker.js` | dois caminhos novos na linha do carrossel financeiro |
| `public-site.manifest.json` | dois caminhos novos |
| `js/app.js` | carregador do Financeiro em paralelo e lucro do dia compartilhado |
| `js/cash-register-ui.js` | versão do motor financeiro |

`index.html` e `js/build-info.js` não foram alterados.

## Release V242.35

Preparada sobre `93922a3` (V242.34). Cache `veconi-v24235-financeiro-v1`, marca `?v=24235-financeiro`.

- `js/build-info.js`: `APP_VERSION` 242.35.
- `index.html`: `build-info`, `auth`, `firebase-ui`, `app`, `performance-model`, `performance-dashboard`, `home-mobile`, `desktop-dashboard`, `consignment-ui` e o CSS do carrossel com a marca nova. `catalogo.html`: só `build-info`.
- `service-worker.js`: cache novo e as mesmas marcas.
- `financial-space-service.js` com a mesma marca em `js/app.js`, `js/cash-register-ui.js` e `js/consignment-ui.js`, para o módulo nunca ser carregado duas vezes.
- Se um motor financeiro antigo já estiver na página, o Financeiro e o Controle de Caixa carregam o atual.

Sem Functions, regras, índices, Storage, dados ou chaves. A publicação é só o site: envio por avanço direto para `main`, que dispara o GitHub Pages.

Para voltar atrás: novo commit que restaura o site de `93922a3`, com um nome de cache novo. Não há dado a desfazer, porque o Resumo não grava nada.

## Próxima fase, se autorizada

1. Fluxo com filtros avançados, calendário e histórico completo, com consulta paginada.
2. Vendido e lucro do mês completos para quem passa de 200 vendas, a partir de um resumo mensal no servidor.
3. Tela para o cliente conferir as categorias ambíguas, uma a uma, sem mudança automática.
4. Contas vencidas de meses anteriores na Agenda.
5. Redesenho de Contas e Agenda no padrão do Resumo.
