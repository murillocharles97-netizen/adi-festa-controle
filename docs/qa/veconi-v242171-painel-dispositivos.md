# V242.17.1 — Painel de dispositivos e Configurações

Base: V242.17 publicada (`e4b3e76`). Implementação local, sem publicação.

## O que mudou

- **Menu Desenvolvedor**: nova opção "Dispositivos e versões" (ícone computador e celular), em página própria
  na rota `#/dispositivos`. O modal antigo e o botão "Versões e dispositivos" das Configurações saíram.
- **Acesso exclusivo do master da plataforma** (mesmo critério dos cupons: empresa interna `adi-festa`,
  plano interno ativo, perfil proprietário e `ownerId` igual ao usuário). Proprietário de empresa assinante
  não é master. Camadas:
  - menu: link e seção Desenvolvedor só aparecem com `DeviceManagement.canAdmin()`;
  - rota: `TeamAccess.canRoute('dispositivos')` exige o master e mostra "Você não tem acesso a esta área";
  - renderização e cada consulta: `render()`, `bind()` e `request()` reconferem o master antes de chamar a Function;
  - servidor: `manageDeviceVersions` (companies, installations, policy_get, policy_save) mantém `authorizeAdmin`.
  - O registro automático (`reportDeviceVersion`) continua para todos os assinantes, sem acesso ao painel.
- **Classificação "Desconhecida"**: sem política publicada não existe versão de referência, então o servidor
  não classifica o aparelho (`classifyDevice` sem `targetVersion` devolve `unknown`). O painel agora mostra
  "Sem referência" nesse caso e nunca promove um aparelho a atualizado só porque ele informou a versão.
- **Versão instalada separada da autorização financeira**: `installations` devolve `targetVersion` e, por
  aparelho, `itemDiscount` com a mesma decisão do `commitOperationalSync` (`deviceDiscountCapability.decide`).
  `policy_get` devolve `policiesEnabled`. A linha mostra "Versão: Suporta/Sem suporte" e
  "Autorização: Liberado/Empresa não liberada/Compatibilidade pendente…".
- **Configurações**: a tela e a nova página entram no tema do design system (`DARK_AREAS` em
  `js/veconi-fluxo.js` e `css/settings-system.css` com tokens `--vf-*`). Grupo "Aplicativo" mostra só a versão
  em uso e a atualização deste aparelho. Nenhuma funcionalidade removida.
- `TeamAccess.syncNavigation` não oculta mais `main#app` (que também tem `data-route`): antes, uma rota negada
  ficava em branco em vez de mostrar o aviso de acesso.

## Evidências locais

- `npm run lint`: OK (774 arquivos).
- `npm test`: 1360 / 1295 / 65, igual à V242.17.
- `.cjs`: falhas idênticas às de `e4b3e76` nos mesmos arquivos (pré-existentes); containment 65/65.
- Emulator: `device-management.rules` + `device-management-master.rules` 6/6, com o critério real do master:
  dono de outra empresa, funcionário e proprietário sem `ownerId` da empresa interna, e usuário sem vínculo
  recebem `permission-denied` em todas as ações, sem alterar a política; assinante continua registrando.
- Navegador (Emulator, dados fictícios): master vê a seção e a página; funcionário e dono de outra empresa
  não veem link nem seção, a rota mostra acesso restrito e nenhuma chamada administrativa é feita.
  Sem overflow horizontal em 390 px e 1366 px, claro e escuro.
- Pacote público validado (296 arquivos) com `css/settings-system.css` na lista.

## Para publicar (exige nova autorização)

- Identidade de release (APP_VERSION 242.17.1, CACHE, GET_VERSION, pins `?v=`, `ARQUIVOS` com
  `css/settings-system.css`).
- Function `manageDeviceVersions` (campos novos) com o `deploy-env-guard`, para manter
  `VECONI_ITEM_DISCOUNT_SCOPE` e `VECONI_ACCOUNT_NATIVE_SCOPE`. Sem a Function nova, o painel mostra
  "Autorização: Não informada" e continua funcionando.
- Nenhuma política obrigatória foi alterada; descontos seguem só na Adi Festa.

## Identidade de release 242.17.1

- `APP_VERSION` e `GET_VERSION` 242.17.1 (release 242); cache `veconi-v242171-painel-v1`.
- Pins `?v=242171-painel` nos 13 arquivos alterados (app, build-info, configuracoes-mobile, coupons-admin,
  device-management, device-management-admin e seu CSS, mobile-navigation, router, team-access, veconi-fluxo,
  settings-system.css) e na cadeia auth/firebase-ui → sync, exigida pelo teste de sessão para a 242.17.1; os
  demais mantêm os pins anteriores. `ARQUIVOS` inclui `css/settings-system.css`.
- Conferido: lint, identidade de versão, contenção do pacote, service worker, testes de dispositivos
  (92/93; a falha restante espera o cache da V173 e já falhava na `e4b3e76`). Pacote público: 296 arquivos.
- Ordem: Function `manageDeviceVersions` (deploy-env-guard) → frontend.

## Publicação (2026-11-30)

- Function: somente `manageDeviceVersions` (18:36 UTC, revisão `managedeviceversions-00002-loj`; a anterior era
  `-00001-suz`), entre `deploy-env-guard prepare` e `verify` (fora do Git, em `qa-artifacts/v242171`). Ela passou a
  ter os mesmos escopos da `commitOperationalSync` (mesma impressão digital do mapa de variáveis), para o painel
  mostrar a decisão real do servidor. Dimensionamento igual; `VECONI_DEVICE_POLICIES_ENABLED` e
  `VECONI_ITEM_DISCOUNT_TERMINAL_SCOPE` ausentes. Decisão com o escopo publicado: Adi Festa liberada, demais empresas
  fora, maquininha fora. `commitOperationalSync` e `reportDeviceVersion` sem alteração. Chamada sem login: 401.
- Rollback da Function: reimplantar o código de `e4b3e76` entre `prepare` e `verify`. Os campos novos são aditivos;
  o painel 242.17 ignora e o 242.17.1 mostra "Não informada" sem eles.
