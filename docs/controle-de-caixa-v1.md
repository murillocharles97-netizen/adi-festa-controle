# VECONI Controle de Caixa V1 — abertura, caixa em tempo real, conferência e fechamento

Branch local `claude/financeiro-caixa`, criada a partir de `origin/main` `e4384c2` (V242.30). Nada foi publicado: não houve push, merge, deploy, mudança em Rules ou índices de produção, nem ativação em empresa real. Todos os nomes, valores e Espaços deste documento são fictícios.

**Decisão:** GO para revisão local e testes. NO-GO para publicar, fazer deploy da Function ou ativar em empresas reais sem autorização explícita do responsável pela VECONI para cada uma dessas operações.

## 1. Mapa do Financeiro atual (ETAPA 0)

O Caixa **não** é um segundo sistema financeiro. Cada movimentação continua na sua fonte de verdade; o Caixa só agrupa por sessão, soma e confere.

| Movimentação | Fonte de verdade | Quem grava | Efeito no Financeiro hoje |
|---|---|---|---|
| Venda (dinheiro, Pix, cartão manual, cartão presencial, Fiado, crediário) | `businesses/{b}/sales/{id}` | PDV → fila de sync → callable `commitOperationalSync` | Receita automática `financialSpaces/{s}/entries/sale_{id}` (servidor), **sempre na conta padrão do Espaço** (`automation.defaultIncomeFinancialAccountId`). Fiado não é receita realizada; cartão presencial é "a receber"; nada é importado antes da ativação. |
| Recebimento de Fiado | `businesses/{b}/payments/{id}` | `js/fiados.js` → sync | Receita `credit_payment_{id}` na mesma conta padrão, quando aplicado. |
| Cancelamento de venda | a própria venda (`status`, `cancelledAt`, `cancelOperationId`) | `previewSaleCancellation`/`confirmSaleCancellation` | Estorno `reversal_sale_{id}`. |
| Recebimento desfeito | o próprio payment | serviço de recebimentos | Estorno `reversal_customer_payment_{id}`. |
| Lançamento manual (receita/despesa) | `financialSpaces/{s}/entries/{id}` | `FinancialSpaceService.createEntry` (cliente) | Atualiza `currentBalanceCents` da conta escolhida, na mesma transação. Único ponto onde o usuário escolhe a conta. |
| Transferência entre contas | `financialTransfers/{id}` + `{id}_out`/`{id}_in` | `FinancialSpaceService.createTransfer` | `cashFlowEffect:false`, `expenseRecognized:false`: não é receita nem despesa. Idempotente pelo `transferId`. |
| Saldo de conta/carteira | `financialSpaces/{home}/financialAccounts/{id}.currentBalanceCents` | só pelos lançamentos acima | Nunca editado diretamente pelo Caixa. |
| Pagamento misto | só existe "crédito de troca + dinheiro" (`exchangeCreditUsedCents` + `cashReceivedCents`) | checkout de troca | Uma receita pelo valor da venda. |
| Vendas em lote, offline | mesma venda, mesma fila de sync | PDV | Iguais às demais. |
| Permissões | `members/{uid}.permissions` + `permission-policy.js` | Equipe | `financial.view` + acesso ao Espaço libera o Financeiro do Espaço. |

**Achado estrutural:** a receita automática de **todas** as formas de pagamento cai em **uma** conta por Espaço. Se essa conta for a carteira física, Pix e cartão inflam a gaveta no Financeiro; se for o banco, o dinheiro vendido no balcão aparece no banco. O Caixa V1 não muda isso (ver seção 6).

## 2. Arquitetura do Caixa

- **Modelo puro compartilhado** `functions/src/shared/cash-register.js` (aplicativo e Functions): troco, cédulas, configuração, classificação por instrumento, resumo da sessão, conferência, abertura, divisão do fechamento e texto do relatório. Valores sempre em centavos inteiros.
- **Callable única** `cashRegisterCommand` (`functions/src/services/cash-register-service.js`), região `southamerica-east1`, com os comandos `overview`, `save_config`, `open`, `summary`, `movement`, `posting_confirm`, `close`, `review`, `report`, `history`, `pending_postings`, `attach`, `attachment_get`.
- **Camada de sessão** em `businesses/{b}/`:
  - `cashSettings/{spaceId}`: modo, caixas, maquininhas, destinos Pix, fechamento cego, limites, `revision`;
  - `cashRegisterStates/{spaceId}__{caixa}`: trava de uma sessão aberta por caixa, em qualquer aparelho, e o valor deixado no último fechamento;
  - `cashSessions/{id}`: abertura, instantâneo imutável do fechamento (`closure` com `summaryHash`), aprovações e correções;
  - `cashSessionEvents/{id}`: trilha só de acréscimo (abertura, movimentos, retirada, anexos, revisões, configuração).
- **Rules:** nenhuma mudança. As coleções novas ficam negadas ao cliente por padrão; só o servidor lê e grava.
- **Índices:** nenhum novo. Vendas e recebimentos entram na sessão por igualdade em `cashRegister.sessionId` (índice automático de campo único). O histórico usa chaves ordenáveis (`spaceKey`, `registerKey`, `operatorKey`, `openedAtIso`) com intervalo e ordenação no mesmo campo. O relatório reaproveita o índice existente `sales (spaceId, data)` para listar vendas sem sessão, em melhor esforço.
- **Anexos:** enviados pela callable (até 1,5 MB, JPG/PNG/WebP/PDF com assinatura conferida, 20 por sessão) e gravados pelo Admin SDK em `businesses/{b}/cashSessions/{sessão}/…`. As Storage Rules não mudam (o prefixo já é coberto pelo reset).
- **Lançamentos no Financeiro sem escritor novo:** sangria e suprimento para outra conta, despesa da gaveta e retirada no fechamento geram `financialPosting` pendente com identificador determinístico `cashmv_<evento>`. Quem tem `financial.view` lança pelo serviço existente (`createTransfer`/`createEntry`), e `posting_confirm` confere no servidor que o documento existe e bate (valor, contas, situação). Reenviar não duplica: o `transferId`/`id` é o mesmo.
- **PDV leve:** `js/cash-register.js` (sempre carregado, sem listeners do Firestore) guarda o estado do caixa por 60 s em `localStorage` e só chama a callable ao abrir o Vender ou após uma ação. A área completa `js/cash-register-ui.js` é carregada sob demanda.

## 3. O que foi feito por etapa

| Etapa | Situação | Detalhes |
|---|---|---|
| 1. Troco no PDV | Feito | Valor devido, valor recebido, troco, atalho "Valor exato", sugestões de cédulas, aviso de valor insuficiente (bloqueia a venda). A venda continua gravando `valorFinal` como entrada; `valorRecebido`/`troco` (campos que o recibo já exibia) e `cashRegister.receivedCents/changeCents` são gravados à parte. Sem o controle ligado, aparece só o link "Calcular troco", recolhido. Recebimento de Fiado em dinheiro ganhou o campo opcional "Valor entregue" com troco. Recibo mostra crédito/débito. |
| 2. Configuração | Feito | Área "Configurar" (Financeiro → Ações rápidas → Caixas, e chip no Vender). Modo por Espaço: desativado, opcional, obrigatório; ativar não altera vendas já registradas nem outros Espaços. Caixa vinculado a uma carteira física existente (`cash_wallet`, validado no servidor). Maquininhas com crédito/débito e conta de liquidação próprias, separadas da forma de pagamento e do destino. Vários caixas por Espaço, sem exigir isso de quem tem um. Revisão concorrente recusada. |
| 3. Abertura | Feito | Empresa, Espaço, caixa, operador, data e hora, último fechamento, valor deixado, contado e diferença. Contagem simples ou por cédulas. Justificativa e aprovação por limite. Primeira abertura distingue saldo existente de suprimento novo. Abertura não gera receita nem lançamento. Trava no servidor impede abertura duplicada em aparelhos diferentes; reenvio é idempotente. |
| 4. Caixa em tempo real | Feito | Saldo inicial, dinheiro esperado, vendas, Fiado, recebimentos, suprimentos, sangrias, despesas, cancelamentos, linhas por instrumento (dinheiro, Pix por destino, crédito/débito por maquininha), pendências deste aparelho. Fiado, Pix e cartão não aumentam a gaveta. Movimentos exigem motivo e registram autor e horário; saída não pode superar o esperado; saldo nunca é editado. |
| 5. Fechamento | Feito | Linha a linha: sistema, informado, diferença, situação, observação e anexo. Fiado e recebimentos à parte. Valores transacionados (brutos), não liquidação. Fechamento normal ou cego. Divergência exige justificativa e, acima do limite ou com linha não conferida, aprovação; valores informados preservados, nenhuma movimentação fictícia. Valor que fica e retirada (registrada uma vez). Proteção por versão, trava e idempotência. |
| 6. Relatórios | Feito | Tela detalhada, copiar resumo, compartilhamento nativo, WhatsApp (`wa.me`), imprimir/PDF pelo navegador. Anexos de comprovantes e extratos. O relatório mostra o instantâneo gravado; operações tardias e cancelamentos após o fechamento ficam à parte, sem recálculo. |
| 7. Integração com o Financeiro | Parcial | Feito: lançamentos únicos de sangria/suprimento/despesa/retirada; visão "Financeiro" com dinheiro em caixas abertos marcado como contido na carteira física (não somado de novo) e fila de lançamentos pendentes. Bloqueado: roteamento da receita por forma de pagamento (seção 6) e cartão não liquidado (não existem dados de liquidação; nada foi inventado). Filtros de fluxo de caixa por caixa dependem do roteamento. |
| 8. Permissões | Feito (V1) | Perfis existentes reaproveitados (seção 7). Isolamento entre empresas e Espaços no servidor. Autoria em todos os eventos; correções e aprovações só por acréscimo. |
| 9. Offline | Feito | Venda offline leva o identificador da sessão do aparelho e entra na sessão ao sincronizar. Modo obrigatório sem caixa aberto: bloqueia online; offline marca `offlineWithoutSession`. Fechamento com pendências locais ou recebimentos não confirmados fica **provisório** e pendente de revisão. Abertura, movimentos e fechamento exigem conexão (o PDV continua vendendo). |
| 10. Interface | Feito | Tokens `--vf-*` (claro e escuro), responsivo de 360 px ao desktop, alvos de toque de 44 px no celular, indicador aberto/fechado no Vender, cards, tabelas, histórico e avisos. Sem listeners nem consultas recorrentes. VECONI Performance e VECONI Studio não foram tocados. |
| 11. Validação | Feito | Seção 8. |

**Pagamento misto:** o PDV atual não tem divisão entre formas de pagamento; o único misto existente (crédito de troca + dinheiro) já é tratado (só a parcela em dinheiro entra na gaveta e gera troco). O modelo aceita `cashPortionCents` para quando o misto existir.

## 4. Regras de sessão encerrada

- Movimento ou segundo fechamento em sessão fechada: recusado.
- Venda que chega depois do fechamento com o identificador da sessão: listada em "Chegaram depois do fechamento" no relatório; o fechamento não muda.
- Cancelamento ou recebimento desfeito depois do fechamento: listado à parte; devolução física deve ser registrada no caixa aberto.
- Vendas do Espaço no período sem sessão (aparelho desatualizado, outro caixa, sem caixa aberto): listadas à parte no relatório.
- Correção: anotação na trilha (operador ou gerente); aprovação só por quem tem `financial.view`. Nada sobrescreve o instantâneo.

## 5. Arquivos

Novos: `functions/src/shared/cash-register.js`, `functions/src/services/cash-register-service.js`, `js/cash-register.js`, `js/cash-register-ui.js`, `css/cash-register.css`, `tests/cash-register.test.js`, `tests/cash-register.fixture.html`, `functions/test/cash-register-emulator.js`, `scripts/audit-cash-register.cjs`, este documento, o relatório de exemplo e as capturas.

Alterados (aditivos): `functions/src/index.js` (export da callable), `functions/src/services/workspace-reset-policy.js` (4 coleções operacionais), `js/workspace-callables.js`, `js/checkout.js`, `js/desktop-sales.js`, `js/vendas.js`, `js/recibos.js`, `js/fiados.js`, `js/financial-ui.js`, `index.html`, `service-worker.js`, `public-site.manifest.json`, `scripts/build-public-site.cjs` e `tests/public-site-containment.test.cjs` (o modelo compartilhado entra na lista fechada de módulos públicos, como o V242.23 fez com `storefront-theme.js`).

**Atenção para integração:** `scripts/build-public-site.cjs`, `index.html`, `service-worker.js`, `public-site.manifest.json` e `functions/src/index.js` também são alterados por outras frentes. As mudanças aqui são de uma linha cada e podem gerar conflito textual simples no merge.

## 6. Proposta estrutural (não implementada): receita por instrumento

**Problema:** a receita automática usa uma conta por Espaço. A carteira física no Financeiro não representa a gaveta, e "disponível por conta" fica distorcido.

**Proposta:** o projetor de receitas (`financial-income-service.js`) passaria a escolher a conta pelo instrumento gravado na venda, usando a configuração do Caixa: dinheiro → carteira física do caixa; Pix → conta do destino; cartão → conta de liquidação da maquininha, como "a receber" até haver dados de liquidação; sem configuração → conta padrão (comportamento atual).

**Riscos:** muda saldos daqui para a frente (precisa de data de corte e comunicação); vendas antigas não podem ser reclassificadas sem migração revisada; contas compartilhadas entre Espaços exigem checagem de acesso no servidor; estornos precisam usar a conta da receita original (o projetor já guarda `financialAccountId`); cartão "a receber" depende de regra de liquidação que hoje não existe.

**Recomendação:** fase 2, atrás de uma opção por Espaço, com simulação em Emulator e relatório de impacto antes de qualquer ativação.

Proposta detalhada, riscos, compatibilidade e rollback: `docs/controle-de-caixa-fase2-proposta.md`.

## 7. Permissões

V1, derivadas das chaves existentes (o dono tem todas):

| Capacidade | Chave atual |
|---|---|
| Abrir, vender, movimentar, fechar, anexar na própria sessão | `sales.create` |
| Ver o esperado (inclusive no fechamento cego) | `financial.view` ou `reports.view` |
| Aprovar divergências e confirmar lançamentos no Financeiro | `financial.view` |
| Histórico e relatórios de todos | `financial.view` ou `reports.view`; sem isso, só as próprias sessões e sem valores |
| Configurar | `settings.manage` |

Proposta para a fase 2: chaves `cash.open`, `cash.move`, `cash.close`, `cash.viewExpected`, `cash.approve`, `cash.history`, `cash.configure` na tela de Equipe, com migração que copie as derivações acima.

## 8. Validação

| Verificação | Base `e4384c2` | Branch | Situação |
|---|---|---|---|
| `node --test tests/*.test.js` (nome a nome) | 1408 nomes, 65 falhas | 1427 nomes, 65 falhas | As mesmas 65 falhas existem na base (nenhum teste mudou de resultado); 19 testes novos do Caixa passam. |
| `npm run lint` | passou | passou | igual |
| `npm run build` | passou | passou | igual |
| `npm run build:public` | passou | passou | 335 arquivos permitidos |
| `npm run test:public-containment` | 66/66 | 66/66 | igual |
| Emulator: `functions/test/cash-register-emulator.js` | — | 20 cenários aprovados | expediente completo, concorrência, permissões, isolamento |
| Laboratório visual `scripts/audit-cash-register.cjs` | — | 74 capturas sem falha | 360, 390, 412, tablet, desktop; claro e escuro |

As 65 falhas da base aparecem nesta máquina Windows também na `origin/main` intocada; não foram investigadas porque não pertencem a esta frente.

Comando do Emulator (somente projeto sintético e loopback):

```powershell
firebase emulators:exec --only firestore --project adi-festa-variations-test "node functions/test/cash-register-emulator.js"
```

### Expediente simulado (Emulator, dados fictícios)

1. Configuração do Espaço A (opcional; Caixa 1 → carteira "Gaveta"; Maquininhas Azul e Verde; Pix Banco Demo). Revisão concorrente e conta não física recusadas; Espaço B segue desligado.
2. Dia anterior: primeira abertura com R$ 200,00; corrida entre dois aparelhos abre uma só sessão; fechamento deixa R$ 150,00 e retira R$ 50,00 para o cofre (mesma carteira, sem lançamento).
3. Abertura: deixados R$ 150,00, contados R$ 140,00 por cédulas → −R$ 10,00 com justificativa e aprovação pendente.
4. Dinheiro R$ 37,50, recebidos R$ 50,00 → troco R$ 12,50; venda gravada com `valorFinal` 37,50.
5. Pix R$ 80,00 no destino configurado.
6. Crédito R$ 120,00 e débito R$ 45,00 na Azul; crédito R$ 60,00 na Verde; cartão sem maquininha recusado.
7. Crédito de troca R$ 30,00 + dinheiro R$ 20,00: só R$ 20,00 na gaveta.
8. Fiado R$ 90,00 à parte.
9. Recebimento de dívida R$ 40,00 em dinheiro (entregues R$ 50,00, troco R$ 10,00); recebimento de R$ 10,00 desfeito não conta.
10. Sangria R$ 100,00 para o banco: operador não lança; gerente lança a transferência e confirma uma vez.
11. Suprimento R$ 50,00 do cofre (mesma carteira, sem lançamento).
12. Despesa R$ 12,00 paga com a gaveta → despesa única na carteira.
13. Venda em dinheiro de R$ 25,00 cancelada e devolução física de R$ 5,00.
14. Pix R$ 30,00 feito offline entra na sessão ao sincronizar.
15. Fechamento: esperado R$ 170,50 = 140,00 + 57,50 + 40,00 + 50,00 − 100,00 − 12,00 − 5,00; contado R$ 165,50 → falta R$ 5,00 com justificativa; ficam R$ 150,00; R$ 15,50 vão ao banco.
16. Relatório: instantâneo com o mesmo hash; venda tardia e cancelamento após fechar listados à parte; anotação do operador e aprovação do gerente na trilha.
17. Dia seguinte: outro operador conta R$ 150,00, sem diferença.

Também verificados: fechamento cego (vendedora sem esperado nem faturamento; gerente vê), fechamento provisório com pendências do aparelho, histórico filtrado por Espaço/período/divergência, vendedora sem relatórios vendo só as próprias sessões, isolamento entre Espaços e entre empresas. No Financeiro: só receitas automáticas (`sale_*`, `credit_payment_*`) e os 5 lançamentos `cashmv_*` feitos pelo serviço existente; nenhum lançamento criado pelo Caixa por conta própria; carteira "Gaveta" = 200,00 − 100,00 − 12,00 − 15,50. O projetor de receitas existente ignorou duas vendas, como esperado: a de Fiado (`credit-sale-not-realized`) e a de crédito de troca do teste (`exchange-credit-tender-invalid`), que é sintética e não traz o carimbo do checkout de troca real. A matemática do Caixa não depende dessa projeção.

Resumo de WhatsApp gerado no teste: `docs/controle-de-caixa-v1-relatorio-exemplo.txt`.

### Capturas

`docs/screenshots/controle-de-caixa-v1/`: `{360|390|412|tablet|desktop}-{light|dark}-{pdv|opening|live|closing|report}.png` e, em 390 e desktop, `pdv-off`, `pdv-card`, `movement`, `history`, `finance`, `config`. Resultado das verificações em `browser-results.json`.

## 9. Deploy (somente com autorização) e rollback

Nada disto foi executado.

1. **Functions, juntas:** `cashRegisterCommand` e as Functions de reset que leem a política alterada (`getBusinessResetCapability`, `requestBusinessReset`, `retryBusinessReset`, `processBusinessReset`). A política precisa estar no ar antes de existir qualquer dado de caixa: coleção não classificada bloqueia o reset. Usar o fluxo `deploy-env-guard` habitual, sem `--force`.
2. **Rules e índices:** nenhuma mudança. Não publicar `firestore.rules`, `storage.rules` nem `firestore.indexes.json` por causa desta frente.
3. **Frontend:** depois das Functions. Sem a callable, o PDV se comporta como "controle desligado" (o erro é memorizado por 5 minutos e o troco continua disponível).
4. **Ativação:** só por Espaço, pela tela Configurar, em empresa de teste primeiro.

**Rollback:** reverter o frontend (o PDV volta ao comportamento anterior; campos `cashRegister`, `valorRecebido` e `troco` já gravados em vendas são inertes para o restante do sistema). A Function pode ficar inativa ou ser removida (`firebase functions:delete cashRegisterCommand --region southamerica-east1`, com autorização). Manter a política de reset com as quatro coleções enquanto existirem dados de caixa. Lançamentos `cashmv_*` já feitos são lançamentos normais do Financeiro e podem ser estornados pelas ações existentes.
