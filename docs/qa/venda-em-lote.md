# Venda em lote

Base auditada `233a318` (V242.22). A candidata local está em `codex/venda-em-lote`.

## Fluxo

Em **Vender → Venda em lote**, selecione até 20 clientes. As visões **Por produto** e **Por cliente** usam o mesmo rascunho. A seleção aproveita as etiquetas existentes em Clientes. O pagamento padrão é Fiado e pode ser substituído por cliente. A revisão mostra totais, descontos, benefícios de campanha disponíveis e erros por venda.

Cada cliente usa o gravador comum, com venda, operação, estoque e fila independentes. O rascunho reserva a identidade antes da chamada ao gravador. A interface só apresenta a gravação local após o IndexedDB concluir e só apresenta confirmação na nuvem com prova da operação. Uma tentativa interrompida pode retomar com os mesmos IDs após confirmar que a venda e seu recibo estão ausentes. O lote não reenvia operações já registradas.

O Histórico exibe o identificador do lote e permite selecionar comprovantes para a Central de Mensagens. A Central preserva as permissões existentes, identifica os comprovantes já preparados e exige abertura e confirmação explícitas do operador. A confirmação do operador não comprova a entrega pelo WhatsApp.

## Medições

Chromium, três rodadas alternadas por perfil, 400 clientes/produtos e 1.200 vendas prévias. Cada rodada registrou seis vendas independentes e conferiu os registros por leitura real do IndexedDB. A rede e a fila remota do benchmark são simuladas.

| Perfil | Individual, mediana e intervalo | Lote, mediana e intervalo | Ações |
| --- | ---: | ---: | ---: |
| Mobile escuro | 7.309 ms (7.205–8.135) | 5.321 ms (5.190–5.322) | 68 → 33 |
| Desktop claro | 1.805 ms (1.715–1.850) | 984 ms (971–1.081) | 74 → 33 |

O tempo total caiu 27% no mobile e 45% no desktop. No mobile, a mediana de bloqueio acumulado em tarefas acima de 50 ms passou de 1.726 para 1.453 ms. O gravador ainda processa cada venda separadamente. A maior redução observada ocorreu na navegação e na preparação.

## Verificações

- Testes direcionados cobrem 2, 5, 10 e 20 clientes, variantes, estoque agregado e reservado, descontos em centavos, clique duplo, segunda aba, sessão e Espaço, rede lenta simulada, offline e reconexão, falha parcial e retomada após interrupção ou perda de resposta.
- Firestore Emulator confirma Pix e Fiado com descontos, recibos idempotentes e paridade de estoque. Cancelamento e Desfazer de uma venda deixam a outra intacta.
- Projeção de histórico e Central testam identificação do lote, deduplicação por venda, comprovantes de um mesmo cliente, retorno da fila após reabertura e confirmação manual.
- Smoke visual com fixture nos dois temas em 360, 390, 412, 768 e 1366 px. O benchmark usa a interface integrada em mobile escuro e desktop claro.
- Um cenário extra derrubou a rede no Chromium mobile durante o uso da tela. Seis vendas Fiado ficaram pendentes e reapareceram com os mesmos IDs. A confirmação da nuvem foi simulada após a reconexão.
- Na regressão dirigida, 90 de 96 testes passaram. As seis falhas preexistentes coincidem com a base pelo nome. Também passaram 27 testes direcionados, dois testes no Emulator e 66 verificações de contenção do pacote público.
- Arquitetura implementou Histórico e Central. Mobile/PWA implementou e testou a interface com a Skill frontend-design. Performance preparou e mediu o controle do benchmark. QA testou a coordenação, a retomada e a integridade do lote.

Comandos reproduzíveis:

```powershell
node --test tests/batch-sales.test.cjs tests/sale-batch-receipts.test.cjs functions/test/activity-event-service.test.js
firebase emulators:exec --config firebase.performance-qa.json --only firestore --project demo-veconi-v24216-qa "node --test --test-name-pattern=lote tests/emulator/sale-item-discount.rules.test.cjs"
node scripts/audit-batch-sales.cjs
```

## Limites e publicação

- A venda em lote usa quantidades inteiras e os meios Pix, dinheiro, cartão sem terminal, Fiado e crediário conforme as permissões. Serviços, renovações e maquininha integrada seguem pela venda individual. A Central precisa de conexão para conferir a venda antes de abrir o WhatsApp. Uma retomada sem prova local precisa de conexão para conferir a identidade original.
- Homologação pendente em Android físico, incluindo atualização de um PWA existente, reconexão com fila real de homologação e envio manual de comprovantes. O desempenho em rede real ainda precisa ser medido.
- Quando houver autorização de release, conferir a main e as revisões de `projectSaleActivity` e `readOperationalWorkspace` para propagar o identificador do lote no histórico remoto e nas leituras mascaradas. O gravador atual preservou a nova referência no Emulator. Atualizar versão, identidade do cache, pinos dos recursos alterados e precache na release. Rules e índices existentes.
- Em caso de rollback, restaurar o frontend anterior por novo commit e nova identidade de cache. Conservar vendas, filas, recibos, rascunhos e os leitores aditivos em produção para os lotes já processados. Desfazer e cancelamento continuam por venda.
