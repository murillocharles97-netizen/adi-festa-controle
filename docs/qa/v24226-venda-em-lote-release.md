# V242.26 — Venda em lote

Base remota e versão servida conferidas em V242.25 (`f4c4703`). A branch `codex/release-v24226-venda-em-lote` integra `0f2c147` sobre essa base. O único conflito textual ocorreu no HTML do PDV. Foram mantidas as referências da V242.25 e acrescentados os recursos do lote. No HTML da loja, só mudou o pino da identidade compartilhada da versão.

A miniatura do lote usa o mesmo seletor de foto e estilo de enquadramento do PDV. O motor, as fotografias, os guias, a administração e o upload da Loja Online permanecem nos arquivos da base. Sem alterações em Rules, índices, protocolo ou autorização de descontos. Cache candidato `veconi-v24226-venda-em-lote-v1`, com `clientRelease` 242.

## Evidências

- Lint, build e pacote público com 326 arquivos. Contenção 66/66. A suíte `npm test` teve 1.333 aprovações de 1.398 testes, com as mesmas 65 falhas da base, identificadas por nome.
- Chromium confirmou estoque agregado, rascunho offline, retomada de um lote com falha parcial sem duplicação, desconto autorizado, pontos pagos e pendentes e preparação de comprovantes no Histórico. Firestore Emulator confirmou os três cenários direcionados de lote, idempotência, cancelamento, Desfazer e autorização de desconto.
- O Service Worker real foi atualizado de V242.25 para V242.26 em origem isolada. Foram conferidos 26 recursos após cortar a rede, incluindo os pinos de Sync. A reabertura offline manteve o IndexedDB, o marcador de sessão, os rascunhos, a fila fictícia e o tema.
- O fluxo individual **Registrar venda anterior** continua disponível para proprietários online e aceita até sete dias corridos no horário de Brasília. As duas Functions do fluxo estão ativas em produção. A validação direcionada ficou em 17/18 na base e na candidata. A falha antiga exige a versão histórica 226 no manifesto de implantação. O lote continua emitindo vendas na data atual.

## Gate do Android

O laboratório isolado usa a porta 8787 e o caminho `/tests/lote-qa.html`. Quando necessário, reinicie com `node scripts/homolog/batch-sales-local.cjs`. No dispositivo autorizado por USB, encaminhe com `adb reverse tcp:8787 tcp:8787`. O roteiro anterior se aplica com essa porta. O ambiente tem dados fictícios e retorno remoto simulado, com cache e IndexedDB próprios.

Homologação física pendente até o operador confirmar o uso no aparelho. Liberar somente depois de conferir distribuição e pagamento, fechamento e reabertura, estoque compartilhado e retomada sem duplicação.

## Publicação e rollback

Reconfirmar a main, a versão publicada e a ausência de release concorrente. Preservar as revisões atuais para rollback e publicar seletivamente `projectSaleActivity` para propagar o lote no Histórico e `readOperationalWorkspace` para manter a referência nas leituras autorizadas. Aguardar as revisões ativas e publicar apenas o frontend pelo fluxo do GitHub Pages. `getOnlineStore`, `saveOnlineStore`, `commitOperationalSync`, Rules e índices ficam fora do deploy.

Confirmar HTTP, SHA da entrega, `GET_VERSION`, recursos versionados e abertura no site. Para rollback do frontend, usar um novo commit sobre a main publicada e outra versão/cache, preservando filas e armazenamento. Conservar os leitores aditivos para vendas já gravadas. Em caso de regressão de uma Function desta release, reverter apenas a revisão afetada, preservando as compatibilidades dos registros existentes.
