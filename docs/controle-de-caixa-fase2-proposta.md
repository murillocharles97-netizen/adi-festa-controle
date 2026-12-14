# Controle de Caixa, fase 2: integração completa com o Financeiro

**Atualização:** a fase 2A, destino por forma de pagamento no projetor, foi autorizada e **implementada localmente**, atrás de uma opção por Espaço desligada por padrão (seção 9). Seções 1 a 8: proposta e etapa anterior. Esta etapa anterior entregou só melhorias locais que não mudam a arquitetura financeira (seção 7). Branch local `claude/financeiro-caixa`: os três commits da V1 foram preservados e esta etapa entra em um commit novo. Nada foi publicado, e todos os dados são fictícios.

**Decisões pendentes:** deploy (B) e ativação num Espaço piloto (C), cada uma com autorização separada. A implementação local (A) já foi autorizada e feita.

## 1. Situação atual, fixada por teste

O script `functions/test/income-routing-characterization-emulator.js` roda no Firestore Emulator com o projetor real e confirma o comportamento atual:

| Operação | Destino hoje |
|---|---|
| Dinheiro, Pix (mesmo com destino gravado na venda), cartão digitado | receita paga na **conta padrão do Espaço**. A carteira física não recebe nada. |
| Cartão na maquininha integrada | **nenhum lançamento** (`terminal-payment-is-receivable`). Não há "a receber" de cartão no Financeiro. |
| Fiado | nada na venda (`credit-sale-not-realized`). O recebimento vira receita na conta padrão, mesmo quando é em dinheiro no caixa. |
| Aparelho antigo (sem dados do caixa) e venda retroativa | conta padrão. A retroativa leva `priorSale`. |
| Reprojeção | não duplica (`sale_<id>` já existe) e não mexe em saldo. Atualizar uma venda já paga exige revisão. |
| Troca da conta padrão | vale só para receitas novas. As antigas ficam onde estão, e o estorno sai da conta da receita original. |
| Conta padrão não permitida no Espaço | a receita é criada **sem conta** e nenhum saldo muda. Não existe conta alternativa. |

Esse é o comportamento que a fase 2 precisa reproduzir **exatamente** enquanto a opção estiver desligada.

## 2. Arquitetura proposta: destino por forma de pagamento

### 2.1 Configuração, reaproveitando o que já existe

- **Destinos do Caixa**, que já existem e já são validados no servidor por `save_config`:
  - carteira física de cada caixa (`registers[].cashAccount`, tipo `cash_wallet`);
  - conta de cada destino Pix (`pixDestinations[].account`);
  - conta de liquidação de cada maquininha (`terminals[].account`).
- **Destinos padrão por forma de pagamento, por Espaço** (novo): `financialSpaces/{s}.automation.incomeRouting`, com os campos:
  - `version`, `enabled` e `revision`;
  - `effectiveAt`, gravado pelo servidor na ativação e nunca no passado;
  - `byMethod` com `cash`, `pix`, `debit_card`, `credit_card`, `transfer` e `other`, cada um apontando para `{accountId, homeSpaceId}`.

  Quem grava é a callable existente `configureFinancialSpaceAutomation`, que já valida a conta com `resolveAccount`. As Rules já impedem o cliente de gravar `automation`.
- **Uma opção válida, nenhuma pergunta.** Com um único caixa ativo, o destino padrão do dinheiro sugerido é a carteira desse caixa. Com um único destino Pix ou uma única maquininha, o PDV já escolhe sozinho (feito na V1). O funcionário nunca escolhe a conta: ele escolhe no máximo a maquininha ou o destino Pix, e só quando há mais de um.

### 2.2 Regra de decisão no projetor

A regra roda dentro da transação que já existe em `createOnce`, uma vez, na criação de `sale_<id>` ou `credit_payment_<id>`.

1. Se a opção está desligada, ou se a operação é anterior a `effectiveAt` (a retroativa usa `registeredAt`, como na regra de ativação atual), usa a **conta padrão atual**. Comportamento idêntico ao de hoje.
2. Classifica a forma de pagamento com o mesmo modelo do Caixa (`saleInstrument`/`paymentInstrument`).
3. Escolhe o destino:

| Forma | Destino, em ordem de preferência | Observação |
|---|---|---|
| Fiado | nenhum lançamento | sem mudança |
| Dinheiro com sessão de caixa | carteira gravada **na sessão** (`cashSessions/{id}.cashAccount`, fixada na abertura) | +1 leitura; a sessão precisa ser da mesma empresa, Espaço e geração |
| Dinheiro sem sessão (aparelho antigo, Caixa desligado) | `byMethod.cash`, senão a conta padrão | |
| Dinheiro em venda retroativa | `byMethod.cash`, senão a conta padrão | **nunca** a carteira de um caixa: o dinheiro não passou pela gaveta de hoje |
| Pix | conta do destino gravado na venda, senão `byMethod.pix`, senão a conta padrão | |
| Cartão digitado (débito ou crédito) | conta da maquininha gravada, senão `byMethod.debit_card`/`credit_card`, senão a conta padrão | fase 2a: continua "pago", como hoje |
| Maquininha integrada | nenhum lançamento | sem mudança (fase 2b) |
| Crédito de troca + dinheiro | só a parcela em dinheiro, pela regra do dinheiro | sem mudança no valor |

4. A conta é validada com a mesma checagem de acesso que existe hoje (`accessMode`, `allowedFinancialSpaceIds`, dono). Se a conta escolhida não for permitida, usa a conta padrão. Se a padrão também não for, a receita fica sem conta, exatamente como hoje.
5. A receita grava, para auditoria, `incomeRouting: {version, rule, instrument, sessionId?, configRevision}`. O identificador, a rota (`financialIncomeRoutes`) e o estorno não mudam: o estorno continua usando `financialAccountId` da receita original.

### 2.3 Crédito: "a receber" e "disponível" (fase 2b, depende de dados)

Hoje não existe prazo de liquidação nem taxa por maquininha. Por isso a fase 2a **não muda** o reconhecimento: o cartão digitado continua pago e a maquininha integrada continua sem lançamento. Na 2b há duas opções, ambas com recursos já existentes:

- **Conta de recebíveis.** A maquininha aponta para uma conta "Cartões a receber". Quando a adquirente paga, registra-se uma **transferência real** (Cartões a receber → Banco) pelo líquido e a taxa como despesa. Não é correção de destino: é dinheiro que de fato mudou de lugar. O saldo consolidado precisaria marcar essa conta como "não disponível".
- **Lançamento pendente com vencimento**, como o padrão já usado em `consignment_receivable`: a receita nasce pendente com `dueAt` no prazo da maquininha (D+1 no débito, D+30 no crédito) e é liquidada numa conta escolhida, com a taxa. Exige regra de prazo por maquininha e uma ação de liquidação no servidor.

**Recomendação:** começar pela conta de recebíveis, que não exige nenhum código novo no projetor, e evoluir para a segunda quando houver dados da adquirente.

## 3. Integridade financeira

| Tema | Impacto da fase 2 | Garantia |
|---|---|---|
| Projeção automática | muda só **qual conta** recebe a receita nova | mesma transação, mesmo identificador, mesma checagem de acesso; desligada = idêntica (teste de caracterização) |
| Vendas individuais e em lote | cada venda é projetada pelo próprio gatilho, como hoje | sem processamento em lote novo |
| Recebimentos | mesma regra, pela forma do recebimento e pela sessão gravada | `credit_payment_<id>` inalterado; recebimento de venda paga continua não gerando receita |
| Carteiras | passam a receber a receita do dinheiro do caixa | saldo só muda pelo lançamento, na mesma transação |
| Transferências | nenhuma criada pelo projetor | sangria e suprimento continuam como transferências únicas `cashmv_` |
| Cancelamentos e estornos | estorno usa a conta da receita original | já é assim; receita roteada é estornada da carteira certa |
| Vendas retroativas | regra de corte por `registeredAt`, como a ativação | nunca na carteira de um caixa |
| Sincronização offline | venda sincronizada depois usa a carteira **da sessão**, não a configuração do momento | evita deriva quando a configuração muda entre a venda e a sincronização |
| Idempotência | destino decidido uma vez, na criação | reenvios encontram o lançamento e não recalculam |
| Saldos históricos | **nenhum** lançamento antigo é movido ou recalculado | `effectiveAt` no futuro; sem migração, sem reconciliação histórica |
| Versões antigas do aplicativo | sem dados do caixa, usam o padrão da forma | nada é recusado; a venda aparece como "sem sessão" no relatório do caixa |

**Proibido nesta proposta:** redistribuir receitas antigas, criar receita em duplicidade e usar transferência para corrigir o destino de uma receita.

## 4. Caixa e carteira física

- **Com a fase 2 ligada** e uma carteira exclusiva por caixa: saldo da carteira = valor deixado e suprimentos + vendas e recebimentos em dinheiro − sangrias para outras contas − despesas da gaveta − retiradas para outras contas − regularizações. Ou seja: o esperado na gaveta mais o que ficou no cofre (sangria "na mesma carteira"), menos as divergências aprovadas e ainda não regularizadas.
- **Hoje (fase 1)**, a receita em dinheiro cai na conta padrão. Por isso a carteira não acompanha a gaveta, e a visão integrada avisa isso explicitamente.
- **Saldo consolidado:** cada conta é somada uma vez. O esperado na gaveta é informativo e **nunca** é somado: o dinheiro físico já está dentro de alguma conta (na carteira com a fase 2; hoje, na conta padrão).
- **Devolução em dinheiro:**
  - ligada a uma venda cancelada: o estorno automático já tira o valor da conta, então o movimento não gera lançamento;
  - sem venda: hoje não gera lançamento. Na fase 2 deve gerar despesa pendente `cashmv_`, como a despesa da gaveta, para a carteira acompanhar a gaveta.
- **Diferenças:**
  - ficam registradas no instantâneo da abertura ou do fechamento e nunca alteram saldo sozinhas;
  - a aprovação entra na trilha;
  - a **regularização** é opcional, feita depois da aprovação, por quem acessa o Financeiro: um único lançamento "Quebra de caixa" (falta) ou "Sobra de caixa" (sobra), por diferença, na conta escolhida (a carteira do caixa vem selecionada).
- **Retirada no fechamento** = contado − valor que fica. O esperado não entra nessa conta, e a divergência continua registrada.

**Demonstração no Emulator:** esperado R$ 170,50, contado R$ 165,50, ficam R$ 150,00 e a retirada é de R$ 15,50 (não 20,50). Depois da aprovação, o gerente regulariza a falta de R$ 5,00 na Gaveta.
- O operador não consegue regularizar.
- Repetir o pedido não cria um segundo lançamento, e trocar a conta é recusado.
- A confirmação exige o lançamento real no Financeiro.
- A divergência, o contado e a retirada continuam iguais no relatório.
- A diferença de abertura (−R$ 10,00) continua sem lançamento até uma decisão própria.

## 5. Segurança do Controle de Caixa

| Ponto | Situação | Onde |
|---|---|---|
| Permissões | servidor (`context`): vínculo ativo, plano, acesso ao Espaço e capacidade por comando | `cash-register-service.js`; Emulator, passos 18 a 20 |
| Caixa obrigatório | **só no aplicativo novo**: o PDV bloqueia online sem caixa aberto. O servidor aceita vendas sem sessão (nunca perde uma venda) e as lista à parte | proposta abaixo |
| Versões antigas do aplicativo | vendem sem sessão; a venda chega ao Financeiro e aparece como "sem sessão" no relatório | Emulator, passo 16 (`v11-antigo`) |
| Vínculo da venda com o caixa | o resumo conta só vendas com o **mesmo** `sessionId` **e** o mesmo Espaço; outro Espaço vira alerta; outra empresa é impossível (caminho) | `summarize` |
| Vendas offline depois do fechamento | listadas à parte; o instantâneo não muda (hash conferido) | Emulator, passo 16 |
| Abertura e fechamento concorrentes | trava por caixa na transação, versão da sessão e identificador da operação | Emulator, passos 2, 3 e 15 |
| Fechamento cego | **corrigido nesta etapa** (seção 7) | Emulator, passo 18 |
| Comprovantes | as Storage Rules não têm regra para `businesses/{b}/cashSessions/`, então o cliente é negado por padrão. Envio e leitura só pela callable, com assinatura do arquivo conferida, limite de tamanho e de quantidade e checagem de permissão | Emulator, passo 15 |
| Reset da empresa | as 4 coleções estão em `OPERATIONAL_COLLECTIONS`; a geração da empresa filtra dados antigos | `cash-register.test.js` |

**Propostas, não implementadas** porque tocam na sincronização de vendas, que é compartilhada:
- Em Espaço com caixa obrigatório, o `commitOperationalSync` marcaria `cashRegisterMissing: true` na venda sem sessão, **sem recusá-la**, e a visão integrada contaria essas vendas.
- Exigir versão mínima do aplicativo para ativar o modo obrigatório.
- Alertar venda com horário anterior à abertura da sessão (tolerância para relógio do aparelho).

**Reset:**
- A política de reset reconhece as coleções novas.
- As Functions de reset precisam subir **junto** com `cashRegisterCommand`: uma coleção desconhecida bloqueia o reset (falha segura).
- O prefixo do Storage dos anexos fica dentro de `businesses/{b}/`, já coberto pela limpeza.

## 6. Riscos, compatibilidade e rollback da fase 2

**Riscos:**
1. Os saldos passam a se distribuir de outro jeito **daqui para a frente**. É o objetivo, mas precisa de data de corte visível e de comunicação ao lojista.
2. A configuração muda entre a venda e a sincronização. Mitigação: carteira da sessão, destino Pix e maquininha gravados na venda, e `configRevision` registrado na receita.
3. Uma carteira compartilhada por dois caixas não representa uma gaveta. A configuração deve recusar isso, ou a visão deve somar os caixas.
4. Conta com acesso removido. Mitigação: usar a conta padrão; se ela também não for permitida, a receita fica sem conta, como hoje.
5. Custo de leitura: até +2 leituras por projeção (configuração do Caixa e sessão), **só** com a opção ligada. Avisar a frente VECONI Performance.
6. Venda de aparelho antigo com dinheiro vai para o padrão da forma, não para a carteira do caixa. Mitigação: o padrão do dinheiro sugerido é a carteira quando existe um único caixa.
7. Cartão continua reconhecido como hoje até a fase 2b. Não há regressão, mas também não há "disponível" real para cartão.

**Compatibilidade:**
- Opção por Espaço, desligada por padrão. Com ela desligada, o código segue o mesmo caminho de hoje.
- O teste de caracterização da seção 1 roda com a opção desligada antes de qualquer deploy.
- `effectiveAt` é gravado pelo servidor no momento da ativação, então nenhuma receita anterior é afetada.
- Campo novo `incomeRouting` na receita: aditivo e ignorado por quem não o conhece.
- **Modo sombra antes de ativar:** um comando somente leitura que, para um período, mostra para onde cada receita recente **iria**, sem gravar nada. O lojista revisa esse relatório de impacto antes de autorizar.

**Rollback:**
- Funcional: desligar a opção no Espaço. Receitas novas voltam para a conta padrão. As criadas com a opção ligada ficam onde estão, porque são registros corretos, e nada é movido automaticamente.
- De código: republicar a versão anterior dos gatilhos de projeção (`projectSaleFinancialIncome`, recebimentos e trocas) e do cancelamento de vendas. As receitas criadas continuam legíveis, porque os campos novos são opcionais.

**Ordem de deploy (somente com autorização, sem `--force`):**
1. Functions: gatilhos de projeção, `configureFinancialSpaceAutomation`, `cashRegisterCommand` e as quatro Functions de reset.
2. Frontend (configuração dos destinos padrão e visão integrada).
3. Modo sombra num Espaço piloto.
4. Ativação no piloto.

Rules e índices não mudam: as leituras novas são por id de documento.

## 7. Feito nesta etapa (local, sem mudar a arquitetura financeira)

- **Fechamento cego sem sondagem:**
  - o fechamento não é mais recusado por falta de justificativa quando é cego, porque a recusa dizia se a contagem batia. Ele fica pendente do responsável, marcado com `justificationMissing`;
  - a resposta e o relatório para quem fecha às cegas não trazem situação, diferença nem saldo líquido por linha (`em_revisao`);
  - uma sangria acima do esperado, às cegas, é aceita sem aviso, marcada para o responsável (`reviewFlag`) e deixa o fechamento pendente. Antes, a recusa permitia descobrir o esperado por tentativa e erro.
- **Regularização autorizada:**
  - comando `regularize` com identificador `cashadj_<evento>` e confirmação por `posting_confirm`;
  - ação "Regularizar" no relatório, só depois da aprovação;
  - lista de pendências no Financeiro.
- **Divergências por operador e Espaço:** comando `divergences`, somente leitura, com intervalo em `openedAtIso` (sem índice novo).
- **Visão integrada** (aba Financeiro do Caixa). Mostra:
  - vendido, recebido, a receber do período e Fiado em aberto;
  - os valores por forma de pagamento;
  - as contas do Financeiro com o saldo consolidado (cada conta uma vez), com a carteira de cada caixa identificada e o aviso de quando ela não acompanha a gaveta;
  - o dinheiro esperado nos caixas abertos (informativo), as divergências por operador e Espaço e os lançamentos pendentes.

  Lê só fontes existentes: vendas e recebimentos sincronizados no aparelho, classificados pelo mesmo modelo, contas do Financeiro e sessões. Não grava nada.
- **Correção da V1:** os botões "Lançar" da aba Financeiro não eram ligados depois do carregamento. Agora são. Também foi removido o rótulo repetido da retirada no relatório.
- **Teste de caracterização do projetor** (seção 1).

## 8. Validação desta etapa

| Verificação | Resultado |
|---|---|
| Testes unitários do Caixa | 19 de 19 passam |
| Suíte completa `tests/*.test.js`, comparada nome a nome | 1427 testes e 65 falhas, **idênticas** às do commit anterior (4e81141) e às da base `e4384c2` (1408 testes, 65 falhas). Nenhum teste mudou de resultado |
| Testes das Functions (`functions/test`) | 256 testes e 3 falhas (eventos de cobrança duplicados), **idênticas** no commit anterior 4e81141, rodado num worktree temporário. Não tocam no Caixa nem no Financeiro |
| Lint, build, `build:public`, contenção | 836 arquivos validados; build ok; pacote público com 335 arquivos; contenção 66 de 66 |
| Emulator: caracterização do projetor | aprovado, com 8 fatos (seção 1) |
| Emulator: expediente do Caixa | aprovado, 22 cenários: os 17 passos, mais regularização (16b), fechamento cego sem sondagem (18), divergências por operador e Espaço (18b), histórico, isolamento e resumo do Financeiro |
| Laboratório visual | 82 casos sem falha: 360, 390 e 412 px, tablet e desktop, claro e escuro, em 5 estados principais; mais 8 estados extras (incluindo visão integrada, fechamento cego e regularização) em 390 px e desktop |

Capturas em `docs/screenshots/controle-de-caixa-v1/`, entre elas `*-finance.png` (visão integrada), `*-closing-blind.png` e `*-report-ok.png`. As capturas de abertura mudaram só porque a data do dia aparece na tela.

## 9. Fase 2A implementada localmente: destino por forma de pagamento

Autorizada como "implementação e testes locais". **NO-GO** para publicação, deploy, migração ou ativação em empresas reais. Nada foi publicado. A opção nasce **desligada** em todos os Espaços.

### 9.1 O que mudou

| Arquivo | Mudança |
|---|---|
| `functions/src/services/income-routing.js` (novo) | Regra de decisão única, usada pelo projetor e pela simulação. |
| `functions/src/services/financial-income-service.js` | Em `createOnce`, antes de escolher a conta: `resolveIncomeDestination`, só fora de estornos. Com a opção desligada devolve `null` e o caminho antigo segue byte a byte (a caracterização comprova). |
| `functions/src/services/financial-space-automation-service.js` | `configureRouting` (só o proprietário, contas validadas por `resolveAccount`, data de corte gravada pelo servidor, idempotência, revisão própria), `previewRouting` (simulação somente leitura). `configure` e o "desfazer" da automação geral **preservam** `incomeRouting`. |
| `functions/src/index.js` | Nova callable `financialIncomeRoutingCommand` (`configure`, `preview`, `read`). |
| `js/cash-register-ui.js`, `css/cash-register.css` | Visão Financeiro: seção "Destino das receitas automáticas" por Espaço e folha "Destinos", com conta por forma, data de início, ativar/desativar e "Simular últimos 7 dias". Corrigidos o seletor de Espaço ilegível no tema escuro e a largura da área do Caixa, que encolhia conforme o conteúdo (os dois defeitos vieram do commit 906969c). |

Os dados ficam em `financialSpaces/{s}.automation.incomeRouting = {version, enabled, effectiveAt, revision, byMethod{cash,pix,debit_card,credit_card,transfer,other}, configuredBy, configuredAt}`, e o histórico em `automationChanges/routing_<operação>`. As Rules continuam impedindo o cliente de gravar `automation`. Não há índice novo, Rule nova nem migração.

### 9.2 Garantias pedidas e onde estão provadas

| Garantia | Como | Prova (Emulator `income-routing-emulator.js`) |
|---|---|---|
| Saldos e receitas históricos preservados | Só receitas **novas** passam pela regra; nenhuma receita existente é lida para recálculo | Mudar destinos e conta padrão não altera nenhuma receita lançada |
| Destino original persistido | `financialAccountId` + `incomeRouting{rule, instrument, methodKey, sessionId/pixDestinationId/terminalId, routingRevision, effectiveAt, fallbacks}` gravados na criação | Receita em dinheiro mostra `register_wallet` e a sessão |
| Estorno no destino original | Estornos não passam pela regra: usam a conta da receita original (código existente) | Cancelamento depois de trocar destinos, destino Pix e conta padrão sai da carteira original |
| Retroativa e offline seguras | Data de corte comparada com a data da operação; retroativa usa o instante do registro e **nunca** vai para a carteira de um caixa | Venda offline anterior ao corte, sincronizada depois → conta padrão; retroativa → padrão do dinheiro com `retroactive-not-in-drawer` |
| Sem redistribuição | Data de corte nunca no passado (pedido no passado vira "agora"); no máximo 90 dias à frente; enquanto ligada, não muda | Pedido de 2020 gravado como o instante do servidor |
| Sem duplicidade carteira × caixa físico | Com a opção ligada, a receita em dinheiro do caixa entra na carteira do caixa; o esperado do caixa é informativo e não entra no consolidado | Saldo da carteira = esperado da gaveta (R$ 160,00 no roteiro) |
| Destinos ausentes, inválidos ou desativados | Cadeia: destino específico → conta da forma → conta padrão → sem conta (como hoje). Cada salto fica em `fallbacks` | Destino Pix removido ou desativado, conta da maquininha desativada, forma sem conta, sessão de outro Espaço |
| Rollback | Desligar a opção: receitas novas voltam à conta padrão; as lançadas ficam onde estão | Testado |

Fiado e maquininha integrada continuam sem lançamento até o recebimento, como hoje.

**Caixas abertos na ativação:** a sessão em andamento tem dinheiro anterior ao corte na conta padrão e dinheiro posterior na carteira. A resposta da configuração informa quantos caixas estão abertos, e a tela recomenda ativar com os caixas fechados ou agendar o início para depois do fechamento.

### 9.3 Impacto medido no Firebase e na velocidade

Medido no Emulator, com contagem real de leituras por `get` (transação, documento e consulta):

| Projeção de uma venda | Leituras | Tempo médio (Emulator) |
|---|---|---|
| Opção desligada, dinheiro com sessão | 9 | 75 ms |
| Opção desligada, Pix com destino | 9 | 78 ms |
| Ligada, dinheiro com sessão | 10 (+1: a sessão) | 88 ms |
| Ligada, Pix com destino | 10 (+1: `cashSettings`) | 96 ms |
| Ligada, dinheiro sem sessão (aparelho antigo) | 9 (+0) | 63 ms |

- **Velocidade da venda:** inalterada. A projeção roda no gatilho do Firestore **depois** que a venda é salva; o PDV não espera por ela. O tempo do Emulator serve como comparação relativa, não como valor de produção.
- **Custo:** +1 leitura por receita roteada. No pior caso, com destino que falha e queda até a conta padrão, são +3. Com a opção desligada, o custo é zero.
- **Simulação:** só o proprietário dispara, manualmente; no máximo 200 receitas, cerca de 1 + 2 a 4 leituras por receita (97 leituras para 24 receitas no roteiro). Não grava nada.

### 9.4 Arquivos compartilhados e a frente VECONI Performance

A fase 3 do Performance (branch `codex/performance-fase3`) altera `index.html`, `js/app.js`, `js/activity-center.js`, `js/business-cache.js`, `js/clientes.js`, `js/desktop-dashboard.js`, `js/firebase/auth.js`, `js/produtos-mobile.js`, scripts `audit-performance-*` e testes próprios. **Nenhum desses arquivos foi tocado nesta fase.** O único arquivo em comum com a V1 do Caixa é `index.html` (carregamento do Caixa, já nos commits da V1); na integração, ele precisa de merge manual. Arquivos que esta fase alterou e que outras frentes também podem alterar: `functions/src/index.js` (uma linha de export) e `functions/src/services/financial-income-service.js` (bloco único marcado "Fase 2").

### 9.5 Deploy e rollback, quando autorizados

- **Functions a publicar juntas:** `projectSaleFinancialIncome`, os gatilhos de pagamentos e de trocas, o cancelamento de venda (todos usam `financial-income-service`), `configureFinancialSpaceAutomation` e `readFinancialSpaceAutomation`, além da nova `financialIncomeRoutingCommand`. Também as que já estavam pendentes: `cashRegisterCommand` e as 4 de reset. Sem Rules e sem índices.
- **Ordem:** Functions → frontend → simulação no Espaço piloto → ativação agendada para depois do fechamento do caixa.
- **Rollback:** (1) desligar a opção no Espaço, sem deploy; (2) se for preciso, republicar as Functions anteriores. A versão antiga ignora `incomeRouting` e lança na conta padrão; ao salvar a automação, ela remove `incomeRouting`, o que desliga a opção. Em nenhum dos casos uma receita lançada é movida.

### 9.6 Validação da fase 2A

| Verificação | Resultado |
|---|---|
| Caracterização do projetor (opção desligada) | aprovada **sem alteração**: os mesmos 8 fatos |
| Emulator: destino por forma de pagamento | aprovado: 9 grupos de fatos e as medições acima |
| Emulator: automação financeira existente | aprovado (8 cenários) |
| Emulator: expediente do Caixa | aprovado (22 cenários) |
| Teste unitário `income-routing.test.js` | 3 de 3 |
| Suíte `tests/*.test.js`, nome a nome | 1428 testes, 65 falhas, **idênticas** ao commit 906969c |
| Functions `functions/test` | 259 testes (256 + 3 novos), as **mesmas 3** falhas antigas de cobrança |
| Lint, build, `build:public`, contenção | ok; 335 arquivos no pacote público; 66 de 66 |
| Laboratório visual | 86 casos sem falha, incluindo o novo estado `routing` (390 e desktop, claro e escuro) |
