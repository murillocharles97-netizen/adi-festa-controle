# V242.27 — VECONI Performance

Candidata de origem: `446f183`. Base: V242.26.1 em `bfdb023`. A main remota permaneceu na base durante a integração. A frente Loja Online do Claude ficou no worktree dela. Nos arquivos compartilhados, a alteração do catálogo é somente o identificador do `build-info.js`.

Versão `242.27`, cache `veconi-v24227-performance-v1` e compatibilidade `clientRelease 242`. A release publica o frontend pelo GitHub Pages. O protocolo, o formato da fila e os serviços Firebase continuam compatíveis com a V242.26.1.

## Validação final

- A suíte JS passou 1.335 de 1.400 testes. As 65 falhas também estavam presentes na base, que teve 70 falhas. A comparação foi feita pelos nomes.
- Os testes de identidade da versão, Sync e privacidade/limites do monitor passaram, 15/15.
- O Chrome simulado no mobile confirmou instalação da V242.26.1, atualização para a V242.27, respostas corretas de nove recursos em cache com rede desligada e preservação de IndexedDB, fila fictícia, rascunho e tema.
- O Chrome mobile simulado baixou o JSON pelo botão do painel. A coleta ficou desligada até o toque e não gerou requisições externas adicionais. A revisão Mobile/PWA também confirmou o bloqueio da rota sem permissão e a ausência de dados de hash e erros de página no relatório.
- Em cinco sequências por modo, alternando monitor desligado e ligado no Chrome mobile CPU 4×, a mediana da jornada Clientes–Produtos–Vender–Histórico foi 1.190 ms desligado e 1.176 ms ligado. CPU mediana 1.192 e 1.177 ms. O primeiro trajeto teve aquecimento desigual. Esta amostra curta indica ausência de penalidade observável nessa jornada. A medição de operação prolongada fica para o Android físico.
- A homologação física será feita pelo responsável no PWA oficial, conforme autorizado, após a publicação. A abertura a frio offline está no backlog da fase seguinte.

## Uso no celular

Com a V242.27 ativa e a conta master, abrir **Menu → Desenvolvedor → VECONI Performance → Iniciar diagnóstico**. Trabalhar normalmente e reproduzir o atraso. Voltar ao painel na mesma aba, tocar **Encerrar diagnóstico** e **Baixar relatório JSON**. O arquivo `veconi-performance.json` aparece nos downloads do aparelho. A coleta termina automaticamente após 10 minutos e o relatório permanece em memória até reiniciar a coleta, sair da sessão ou fechar a aba.

## Rollback

Referência local `rollback/v24227-base` aponta para `bfdb023`. Se houver regressão crítica e a main ainda estiver no SHA desta release, restaurar o pacote aprovado da V242.26.1 em novo commit descendente, com versão posterior e novo cache. Se existirem commits posteriores, reverter somente o delta autorizado da V242.27 preservando as releases posteriores. Revalidar pins, worker e pacote e publicar por GitHub Pages. Preservar dados locais e filas.

## Próxima fase

1. Gravação local de vendas e recebimentos.
2. Esperas pela confirmação do servidor.
3. Primeira pintura de Clientes.
4. Pesquisa e ordenação de Produtos.
5. Transições entre telas.
6. Abertura do aplicativo completamente offline.

As próximas mudanças serão orientadas pelas medições do aparelho e permanecem fora desta release.
