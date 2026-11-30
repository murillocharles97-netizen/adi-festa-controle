# V242.18 — Gerenciamento inteligente de atualizações

Base: V242.17.1 publicada (`0b4db16`). Implementação e homologação locais, sem publicação.

## O que mudou

1. **Versão de referência automática.** O servidor lê `js/build-info.js` do site publicado (HTTPS, sem redirecionamento,
   até 64 KB, 4 s) e guarda a versão em `platformVersionPolicy/published`. A leitura acontece quando um aparelho informa
   uma versão mais nova que a registrada, quando o registro passa de 6 horas ou quando o master abre o painel. Há no máximo
   uma leitura a cada 2 minutos em toda a plataforma. A versão que um aparelho informa nunca vira referência.
   A referência efetiva é a versão fixada na política ou, com o campo em branco, a última publicada.
2. **Atualização automática.** Homologada em `tests/pwa-update-automatic-v24218.test.cjs`: ativa só na tela Início, sem
   aviso, depois de salvar os dados locais. Fica parada com venda aberta, pagamento pendente ou aprovado sem conferência,
   rascunho ou formulário aberto, sincronização em andamento, aparelho sem conexão ou recuperação local pendente.
   Uma escrita na fila depois do salvamento cancela a ativação, e a tentativa seguinte retoma. Uma troca de sessão
   impede a recarga. O modo opcional continua perguntando.
3. **Obrigatória só no piloto.** A política ganhou `updateAudience` (`selected` por padrão, ou `all`) e `updateScopes`
   (empresa:geração). Os modos automático e obrigatório só alcançam as empresas selecionadas; sem seleção, ninguém é
   forçado. Escolher "Todas as empresas" pede confirmação no painel. O prazo da versão mínima do desconto só obriga
   empresas cujo desconto já está liberado no servidor.
4. **Todas as empresas** no filtro do painel: instalações da geração vigente de cada empresa (consulta de grupo
   paginada) e uma lista de cobertura por empresa.
5. **Nome do usuário** em cada instalação, a partir da equipe da empresa ou do perfil do usuário na mesma empresa. Só o
   nome sai do servidor; e-mail, telefone e cargo não.
6. **Relato rápido.** O aparelho relata uma nova versão, situação de atualização ou capacidade em até 1 minuto (antes,
   até 30). O servidor grava uma atualização de versão em até 30 s; outras mudanças mantêm o piso de 5 minutos.
   Sem mudança, o intervalo segue em 30 minutos.
7. **Prontidão do desconto por empresa** ("Compatibilidade confirmada"): todas as instalações ativas da geração vigente
   informam suporte e estão na versão mínima. A prontidão não libera nada.
8. **Empresas sem instalações** aparecem como "Sem instalações registradas" (ou "Sem instalações ativas" quando só há
   aparelhos inativos) e nunca contam como atualizadas.

O painel aprovado foi mantido: os itens novos usam as mesmas linhas, chips e tokens.

## Procedimentos (cada um exige autorização própria)

**Atualização obrigatória no piloto.** Com `VECONI_DEVICE_POLICIES_ENABLED=true` só em ambiente controlado: política com
atualização obrigatória e alcance "Empresas do piloto" (`adi-festa:<geração>`). Conferir no painel o aparelho passar de
"Disponível" para "Pronta para recarregar" e para a versão nova na tela Início. Só depois avaliar "Todas as empresas".

**Liberação do desconto para empresas com compatibilidade confirmada.** Conferir a empresa como "Compatibilidade
confirmada" em "Todas as empresas". Acrescentar o escopo mostrado (`empresa:geração`) a `VECONI_ITEM_DISCOUNT_SCOPE` da
`commitOperationalSync`, da `manageDeviceVersions` e da `reportDeviceVersion`, entre `deploy-env-guard prepare` e
`verify`. Opcionalmente, usar a política "Empresas com compatibilidade confirmada" com os mesmos escopos.

## Evidências locais

- Emulator: `device-updates-v24218` (5), `device-management` (4) e `device-management-master` (2), 11/11. Cobrem o site
  como fonte da referência (aparelho com versão inventada não muda nada), a gravação rápida, o piloto, "Todas as
  empresas" com nomes e sem e-mail, a cobertura e o acesso só do master (dono assinante e funcionário recusados,
  política inalterada, assinante continua registrando).
- Unitários: política, leitor do site, relato do cliente e atualização automática/obrigatória (12/12).
- `npm run lint` OK; `npm test` 1360/1295/65, igual à base.
- Capturas com Emulator e dados fictícios em 390 px e 1366 px, claro e escuro, sem rolagem lateral nem erro de página.

## Publicação (2026-11-30, autorizada)

- Base compatível: a main remota estava em `0b4db16`, sem trabalho paralelo a integrar.
- Identidade: `APP_VERSION` 242.18, cache `veconi-v24218-atualizacoes-v1`, pins `24218-atualizacoes` em
  `device-management.js`, `device-management-admin.js`, `device-management-admin.css`, `build-info.js` e na cadeia
  `auth.js`/`firebase-ui.js` → `sync.js`.
- Verificações: lint OK; `npm test` 1360/1295/65, igual à base; Emulator 11/11.
- Consulta de "Todas as empresas" em produção (somente leitura, só o nome do documento): primeira página e página
  com cursor responderam 200. Não precisa de índice novo.
- Functions com o `deploy-env-guard`: `manageDeviceVersions` `-00003-rib` e `reportDeviceVersion` `-00002-poj`,
  ACTIVE, env idêntico ao da `commitOperationalSync` (intacta), dimensionamento igual, `VECONI_DEVICE_POLICIES_ENABLED`
  e `VECONI_ITEM_DISCOUNT_TERMINAL_SCOPE` ausentes; decisão: Adi Festa liberada, outras empresas fora, maquininha fora.
- Políticas obrigatórias continuam desligadas e o desconto segue só na Adi Festa.
