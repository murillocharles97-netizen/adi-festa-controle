# V242.31: Controle de Caixa

Base `origin/main` e4384c2 (V242.30 Studio). A release reúne os 5 commits de `claude/financeiro-caixa` (409fc55, b467a18, 4e81141, 906969c e 7df8bfc), sem reescrever o histórico, mais o commit da release. Cache `veconi-v24231-caixa-v1` e tag `?v=24231-caixa`. Sync, Auth e o monitor de performance continuam em `24229-perf`. A fase 3 do Performance (`codex/performance-fase3`) não foi integrada nem alterada.

## Tudo desligado por padrão

- **Caixa:** sem `cashSettings`, o modo é `off`. O PDV não pede abertura nem muda o fluxo, e o servidor não cria configuração sozinho.
- **Destino por forma de pagamento:** sem `automation.incomeRouting.enabled`, o projetor não faz nenhuma leitura extra e lança na conta padrão, exatamente como antes. A caracterização no Emulator comprova isso.
- **Dados:** nenhuma migração e nenhum dado gravado em empresas reais. Ativar exige uma ação do proprietário em cada Espaço.

## Verificações finais

| Ponto | Situação |
|---|---|
| Abertura obrigatória validada pelo servidor | Movimentos, fechamento, sangria e anexos exigem sessão aberta e permissão no servidor. Venda de versão antiga ou feita sem caixa **não é bloqueada**: aparece no relatório como "sem caixa" e não entra no esperado. Antes de usar o modo "obrigatório" num piloto, é preciso exigir a versão mínima do app (política de versões, hoje desligada) ou ficar no modo "opcional". |
| Receitas ainda não projetadas durante o fechamento | O fechamento calcula pelas vendas e recebimentos da sessão, não pelas receitas do Financeiro, então um atraso do gatilho não muda a conferência. Uma venda offline que chega depois aparece em "chegaram depois do fechamento", sem recalcular. |
| Reenvio e falha do projetor | O id da receita é fixo (`sale_<id>`, `credit_payment_<id>`) e a gravação é transacional com `create`. O reenvio devolve `created:false` e não altera o saldo. |
| Conta padrão por falta de destino | Cada receita roteada grava `incomeRouting.rule` (`space_default` quando nenhum destino serviu) e os motivos em `fallbacks`. A simulação lista os motivos. O detalhe do lançamento no Financeiro ainda não mostra isso. |
| Cancelamento e estorno | Sempre na conta da receita original, mesmo depois de mudar destinos ou a conta padrão. |
| Dinheiro disponível × cartão | A maquininha integrada continua "a receber", sem lançamento. Cartão digitado continua reconhecido na venda, como já era (agora na conta da maquininha, se o destino estiver ligado). Nenhuma data, taxa ou liquidação é inventada, e a visão mostra o cartão como "bruto, sem liquidação". |
| Fiado | A venda em Fiado não gera receita; o recebimento gera uma única receita (`credit_payment_<id>`), e o projetor de pagamentos pula vendas canônicas. |
| Empresas sem Caixa | O PDV consulta o estado do Caixa no máximo uma vez por minuto ao abrir Vender. Se a consulta falhar, segue como desligado e a venda não é bloqueada. |
| Permissões e comprovantes | As coleções `cash*` não têm regra de cliente (negadas). Os comprovantes ficam no Storage em `businesses/{empresa}/cashSessions/…`, também sem regra de cliente, e só são entregues pela Function, que confere Espaço e permissão. O reset apaga o prefixo da empresa. |

## Validação

- **Suíte completa (1428 testes), comparada nome a nome com a base e4384c2:** os 1409 testes da base mantêm o estado, com as mesmas 65 falhas, e os 19 testes novos passam.
- **Functions:** 259 testes. As 3 falhas de cobrança são as mesmas da base.
- **Verificações de build e versão:** lint e build validam 638 arquivos. `build:public` gera 335 arquivos, a contenção passa em 66 de 66, `sync-version-identity` passa, `release-version-check` dá OK 242.31, e `sync-session-alert` e `store-pilot-frontend` passam.
- **Emulator aprovados:** caracterização do projetor, destino por forma de pagamento, automação financeira e expediente do Caixa (22 cenários).
- **Emulator com falha também na base e4384c2, sem relação com esta release:**
  - `financial-income-emulator.js` usa uma regra de preço do PDV que mudou em outra release;
  - `business-reset-service-smoke.js` espera `workspace-generation-mismatch` e recebe `source-space-required`.

## Publicação

1. **Functions (12):**
   - novas: `cashRegisterCommand` e `financialIncomeRoutingCommand`;
   - projetor: `projectSaleFinancialIncome`, `projectCustomerPaymentFinancialIncome`, `projectExchangeIncome` e `reconcileBusinessFinancialIncome`;
   - automação: `configureFinancialSpaceAutomation` e `readFinancialSpaceAutomation`;
   - reset: `getBusinessResetCapability`, `requestBusinessReset`, `retryBusinessReset` e `processBusinessReset`.
   O cancelamento de venda não muda, porque o estorno não passa pela regra nova. Sem Rules, sem índices e sem Storage Rules.
2. **Frontend:** push fast-forward da `main` e GitHub Pages.

## Rollback

- **Site:** a referência local `rollback/v24231-base` aponta para e4384c2. A volta é feita num commit novo, sem force push. O frontend antigo ignora os campos novos, e os dados locais e as filas ficam preservados.
- **Functions:** os pacotes anteriores ficam em `qa-artifacts/v24231/antes/`. Antes de qualquer rollback de código, há uma forma mais simples: o Caixa e o destino estão desligados, e desligar o destino num Espaço já devolve as receitas novas à conta padrão. Com o código antigo, as Functions ignoram `incomeRouting` e o reset antigo bloqueia empresas que tenham coleções `cash*`. Por isso, as Functions de reset só voltam junto com o projetor, e nunca depois que um Caixa tiver sido configurado.
