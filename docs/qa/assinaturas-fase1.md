# VECONI Assinaturas — Fase 1

Correções de cobrança e renovação. Nenhum dado real é usado aqui nem nos testes.

## O que muda

- **Acesso separado da tentativa.** `attemptAccess` (`functions/src/services/subscription-service.js`) é a única regra: quem tem acesso mantém o status, o plano e as datas; quem não tem não ganha nada ao gerar um Pix ou usar um cartão. `statusBeforeAttempt` devolve o status próprio da empresa quando a tentativa termina sem pagamento.
- **Assinatura do webhook.** O Mercado Pago assina o `data.id` em minúsculas, embora a URL traga `ORD01...`. O manifesto usa somente essa forma; a forma original continua recusada. Horário, segredo e comparação não mudaram. A regra está na [documentação oficial](https://www.mercadopago.com.br/developers/pt/docs/wallet-connect/notifications).
- **`reconcilePendingPayments`** (nova, a cada 10 minutos). Relê no Mercado Pago as ordens ainda pendentes e entrega ao mesmo `applyOrder` do webhook. Ignora os 3 primeiros minutos, consulta a cada execução até 2 horas, a cada 30 minutos até 2 dias, a cada 6 horas até 10 dias. Ordem mais antiga nunca é aplicada sozinha.
- **Renovação antecipada** do mesmo plano e ciclo, por Pix ou cartão mensal, nos últimos 7 dias do período. O novo mês começa quando o atual termina.
- **Histórico.** `lastPaymentDate` e `approvedAt` guardam a data real do pagamento. O recibo em `billingPaymentEvents` ganhou plano, ciclo e início e fim do período.
- **Reativação com o app aberto.** A fila acompanha o acesso da empresa: espera em modo somente leitura e retoma com os mesmos IDs. Operações retidas para revisão continuam retidas.

O bloqueio por vencimento não mudou: continua sendo a rotina das 03:15 sobre `subscription.expiresAt`.

## Testes

```
cd functions && npm test
npm run test:billing-emulator
node --test tests/sync-billing-access-resume.test.cjs
```

O emulador usa os handlers e as Rules do repositório. O Mercado Pago é simulado e qualquer endereço externo derruba o teste.

## Publicação

1. Functions primeiro, com a versão atual do app no ar (compatível): `receiveWebhook`, `createSubscription`, `getPixCheckoutStatus`, `getCardCheckoutStatus`, `syncSubscription`, `cancelPendingBillingAttempt`, `cancelSubscription`, `reconcileBillingRequest`, `retryLegacyPlanMigrations`, `reconcileStaleBillingAttempts` e a nova `reconcilePendingPayments`.
2. App depois, na V242.34, cache `veconi-v24234-assinaturas-v1` (`js/firebase/sync.js` mudou).
3. Rules, índices e Storage não mudam.

Sinais: `hmac_mismatch` deixa de aparecer em `receiveWebhook`; `[BILLING_LOST_WEBHOOK_RECOVERED]` indica aviso perdido e recuperado; `[BILLING_PENDING_RECONCILIATION_FAILED]` e `..._TRUNCATED` pedem análise.

Rollback: voltar as revisões das Functions e pausar o agendamento de `reconcilePendingPayments`. Os campos novos são ignorados pelo código anterior.
