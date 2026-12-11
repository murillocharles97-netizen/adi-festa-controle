# V242.29 — VECONI Performance, Fase 2

Candidata `3660cc5` integrada por avanço direto sobre a V242.28.1 (`038d5bc`). Release de frontend pelo GitHub Pages. O commit `e4c1a07` do Studio permanece na branch de desenvolvimento. No catálogo público, só mudou o pin compartilhado de identidade da versão.

A versão `242.29`, o cache `veconi-v24229-performance-v1` e o pin `24229-perf` fazem parte do mesmo pacote. A compatibilidade do cliente permanece em 242. A ordem da confirmação financeira e o formato de sincronização seguem os da base.

A suíte JS teve 1.335 aprovações e as mesmas 65 falhas da base, comparadas pelo nome. Os 66 testes de contenção e os 15 testes de identidade do app, Sync e privacidade do monitor passaram. O pacote contém 328 arquivos. As medições e o Emulator aprovados na candidata estão descritos em [Performance, Fase 2](veconi-performance-fase2.md).

O teste em Android físico será feito pelo responsável no aplicativo oficial. Na conta master, abrir **Menu → Desenvolvedor → VECONI Performance → Iniciar diagnóstico**. Após reproduzir a demora, voltar e tocar **Encerrar diagnóstico → Baixar relatório JSON**. A coleta de até 10 minutos inclui os novos tempos de Clientes, Fiado, sincronização e IndexedDB quando as etapas são exercitadas.

A referência local `rollback/v24229-base` aponta para `038d5bc`. Caso a release exija reversão, restaurar o frontend da base em novo commit sobre a main publicada, com versão posterior e novo cache. Preservar o histórico, as filas, os rascunhos e o armazenamento local. Se existirem commits posteriores, reverter somente o delta desta release.
