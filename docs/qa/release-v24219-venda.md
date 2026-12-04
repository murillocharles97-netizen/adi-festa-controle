# V242.19 — Integração sobre a V242.18.3

## Candidata

- Base remota confirmada `3a42050` (V242.18.3). A referência `a126719` de desempenho integra o histórico da branch local `codex/release-v24219-venda` pela mesclagem `147228a`.
- V242.19, cache `veconi-v24219-venda-v1`, `clientRelease=242`. O HTML e o precache apontam para os mesmos recursos da release. Os dois imports de sincronização continuam no pin `242183-desfazer`, idênticos à base.
- Functions, Rules, índices e módulos Firebase têm o mesmo conteúdo da V242.18.3. A referência de desempenho original continua disponível na branch `codex/v24219-experiencia-venda`.

## Validação em ambiente isolado

- Emulator, 54/54 nos caminhos canônicos de Desfazer, cancelamento, recebimentos e descontos. Validados Desfazer imediato e entregue 20 minutos depois, valores e estoque, retentativas e concorrência. O índice composto do Desfazer foi conferido na declaração e na consulta.
- Recorte local, 71/73. As mesmas duas falhas de `3a42050`. A recuperação automática renovou o pacote original após voltar a conexão, retomou seis vendas fictícias em ordem e manteve o recebimento esgotado fora dessa renovação.
- Suíte geral, 1.296/1.361. As mesmas 65 falhas da base, comparadas por nome. O recorte legado de cancelamento direto de Fiado ainda apresentou as mesmas dez rejeições das Rules na base e na candidata. O teste canônico de cancelamento de Fiado passou no Emulator.
- Chromium, venda offline e gravação durável, clique duplo, troca rápida de rota e descontos individuais e gerais combinados. Lint, build e pacote público de 296 arquivos. Contenção 66/66 e testes de versão/sessão 13/13.
- Atualização simulada do PWA V242.18.3 → V242.19 com 19 recursos comparados. Foram conferidos o cache ativo, a recusa do pin antigo do checkout, a reabertura offline e a preservação de IndexedDB, fila, marcador de sessão e rascunhos fictícios. A homologação em Android físico fica pendente.

## Desempenho

As medições completas anteriores estão em [desempenho em Vender](veconi-performance-v24219-venda.md). O reteste usou a base grande, três rodadas por lado, em Chrome mobile escuro com CPU 4× e desktop claro. Os perfis, fixtures e etapas são os mesmos do laboratório anterior.

| Ação | Mobile, ms | Desktop, ms |
|---|---:|---:|
| Busca de produto | 203 → 92 | 157 → 31 |
| Busca de cliente | 198 → 60 | 164 → 25 |
| Abrir sacolinha | 134 → 128 | 47 → 47 |
| Confirmar até o recibo | 774 → 725 | 193 → 200 |
| Recibo ao primeiro item seguinte | 608 → 118 | 307 → 44 |

O tempo de confirmação ainda é dominado pela preparação e gravação local nas bases grandes. As doze jornadas passaram. Para reproduzir, use `VECONI_BENCH_BASE_REF=3a42050`, `VECONI_BENCH_VOLUME=large`, `VECONI_BENCH_ROUNDS=3` e `VECONI_BENCH_PROFILE=mobile-dark,desktop-light` no laboratório `scripts/audit-performance-selling-v24219.cjs`.

## Publicação futura e próxima prioridade

A publicação segue pendente de autorização. Antes de publicar, conferir novamente a main remota, publicar apenas o frontend pelo GitHub Pages e validar a versão servida. Em rollback, publicar novo commit de frontend baseado no comportamento da V242.18.3 com nova identidade de cache. Preservar Índices, Rules, Functions, IndexedDB, sessões, rascunhos, recibos e filas.

A próxima prioridade de desempenho é reduzir a espera causada por chamadas sequenciais ao servidor na confirmação dos recebimentos, preservando a prévia, a versão financeira, a confirmação durável e a idempotência.
