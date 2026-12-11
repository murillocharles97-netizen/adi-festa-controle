# V242.30 — VECONI Studio fase 1 (editor da página por blocos)

Base: main ed0e906 (V242.29 VECONI Performance fase 2). Os módulos de Sync, Auth e o monitor de performance continuam nas URLs `24229-perf`; só a loja e o `build-info.js` mudam de etiqueta (`24230-studio`). Cache offline `veconi-v24230-studio-v1`.

## O que entra
- Editor da página inicial por blocos na aba Layout (lojas com template), carregado sob demanda: estrutura, prévia real e ajustes.
- Blocos novos: banner entre as seções (grande, médio, faixa) e programa de fidelidade. Ajustes por seção: título, cards, colunas, proporção, espaçamento, fundo, grade ou carrossel.
- Servidor (`getOnlineStore`, `saveOnlineStore`): guarda os blocos e ajustes no rascunho; na publicação, bloco oculto não vai ao ar e o banner dele não volta ao carrossel.
- Compatibilidade: o app novo manda `layoutBlocks: 1`. Sem essa marca (app anterior), o servidor recoloca os blocos e ajustes guardados, para um aparelho desatualizado não apagá-los.

## Validações (dados fictícios)
- Suíte unitária igual à V242.29 (mesmas falhas antigas; nenhuma nova).
- Emulador (`tests/emulator/store-pilot-journey.test.cjs`, serviço real): rascunho x loja publicada, persistência dos blocos, app anterior não apaga, outra empresa não grava.
- Navegador: seleção pela prévia, arrastar, banner intermediário, Destaques oculto e reposicionado, card, fontes, editor de imagem (só os lugares da loja), desfazer; prévia igual à loja pública.

## Rollback
1. Preferido: voltar só o site para o conteúdo da V242.29 em um commit novo (nunca force push), com versão nova. As Functions novas continuam: são compatíveis com o app anterior e não apagam blocos salvos.
2. Com o site anterior, os blocos salvos continuam guardados. A loja publicada ignora os blocos novos; o banner de um bloco aparece no carrossel.
3. Só se as Functions precisarem voltar: reimplantar os pacotes de `qa-artifacts/v24230/antes/` (getOnlineStore 00007, saveOnlineStore 00009), sempre depois de voltar o site. Atenção: o servidor anterior descarta blocos e ajustes no próximo salvamento da loja.
