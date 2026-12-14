# V242.32 — VECONI Performance Fase 3

Integração de `769323e` sobre `af4581f` (V242.31). O merge preserva o histórico das duas frentes. A interface, os serviços e as permissões de Caixa, o Studio e o contrato de sincronização mantêm o código da V242.31. A release publica o frontend pelo GitHub Pages.

Identidade `242.32`, compatibilidade `242` e cache `veconi-v24232-performance-v1`. Os módulos alterados usam o pin `24232-perf`. Auth usa o novo pin e importa o mesmo módulo Sync `24229-perf` da interface Firebase.

## Comparativo pré-publicação

p50 / p95 em ms, Chrome mobile simulado, CPU 4×, bases fictícias equivalentes. Com 7–9 pares, o p95 reflete o pior caso observado. O roteiro original e os resultados da fase estão em [veconi-performance-fase3.md](veconi-performance-fase3.md).

| Operação | Pares | V242.31 | V242.32 |
|---|---:|---:|---:|
| Clientes geral, abertura | 7 | 600 / 927 | 586 / 612 |
| Produtos, abertura | 7 | 730 / 981 | 651 / 1.221 |
| Gravação em várias coleções | 9 | 185 / 215 | 168 / 462 |
| Mesma sequência de gravação, com traço CDP | 7 | 176 / 220 | 153 / 196 |

- **Clientes:** seis de sete pares favoreceram a abertura. A revisita variou de 313 para 315 ms na mediana. O heap depois da revisita cresceu de 30,8 para 49,6 MB na leitura pontual. A medição não confirma retenção ao longo do uso.
- **Produtos:** seis de sete pares favoreceram a abertura. A mediana de JavaScript caiu de 247 para 159 ms. O pico de pintura coincidiu com recálculo de estilo de 294 para 740 ms no par mais lento. A renderização montou os mesmos 50 cartões e 1.601 nós. O ensaio mantém documentado o risco do p95, sem evidência para atribuí-lo a uma alteração específica.
- **Gravação mista:** o pico isolado se concentrou na preparação e comparação. A transação durou 6,5 ms e persistiu os três registros esperados, conferidos na reabertura. O pico não reapareceu nos sete pares com traço. As pausas V8 medidas no reteste não explicam o pico inicial.

As otimizações foram mantidas. O teste de busca agora executa os temporizadores e confirma os 300 ms para busca na nuvem, os 75 ms para busca local, a reconexão durante a espera e o descarte de tarefa de rota antiga. Os testes de convite representam o estado de conexão do navegador.

## Validação

- Suíte principal: 1.366 aprovados e as mesmas 65 falhas da base, comparadas por nome. Suíte complementar: 66 aprovados, as mesmas seis falhas da base e um teste ignorado.
- Lint, build, versões e pins conferidos. Pacote público com 335 arquivos e 66 testes de contenção aprovados.
- QA direcionado com Performance, Mobile/PWA e QA. 28 testes de Caixa e Studio, 23 cenários de Caixa e 9 verificações de direcionamento de receitas no Emulator, com dados fictícios.
- Atualização simulada de um PWA V242.31. O worker aguardou o fechamento da segunda aba, entregou os hashes dos 15 recursos validados e preservou IndexedDB, fila, tema e rascunho. A reabertura offline preservou os dados e mostrou o aviso de autenticação quando o SDK não estava disponível.
- Monitor desligado por padrão. Sessão fictícia e exportação do diagnóstico validadas no navegador. A homologação física será feita pelo aplicativo oficial.

## Rollback

A tag local `rollback-v24232-performance` aponta para `af4581f`. Em caso de regressão crítica, reaplicar o frontend da V242.31 em commit novo sobre a main publicada, com próxima versão e identidade de cache únicas. Manter o gravador, Rules, configurações e recursos de Caixa e Studio da base. Validar a atualização com fila existente antes do push pelo mesmo fluxo de Pages. O procedimento preserva IndexedDB, rascunhos, sessão, dados comerciais e fila.
