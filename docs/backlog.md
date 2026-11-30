# Planejamento VECONI

## Desconto por produto na sacolinha

Programar após a estabilização da V242.15, em branch e worktree separados. Acionar UI/UX para o fluxo da sacolinha, Segurança Financeira para as regras de cálculo e QA para a validação.

- Preservar o desconto geral existente e acrescentar um botão compacto de desconto em cada produto. Permitir valor em reais ou porcentagem.
- Exibir preço original, desconto e valor líquido por item. Discriminar descontos individuais no recibo e no compartilhamento pelo WhatsApp.
- Definir antes da implementação a ordem de aplicação em relação ao desconto geral, a distribuição em itens com quantidade e o arredondamento em centavos. Validar compatibilidade com vendas anteriores, dados offline e pacotes já pendentes.
- Verificar estoque, lucro, Fiado, cancelamentos, recebimentos e sincronização offline. Cobrir restauração do rascunho, retomada após perda de resposta e idempotência.

## Permissões da página de Cupons

Registrado na V242.17.1 (não implementado). A rota `#/cupons` usa `cupons: "platform.admin"` em `js/team-access.js`, e nenhum usuário real tem esse perfil; hoje até o master da plataforma recebe "Você não tem acesso a esta área". As Functions de cupons já exigem o master (`couponFirestoreService.assertInternal`).

- Alinhar a rota ao mesmo critério de `Dispositivos e versões` (`DeviceManagement.canAdmin()` no cliente e `assertInternal` no servidor), sem ampliar o acesso a donos de empresas assinantes nem a funcionários da Adi Festa.
- Conferir menu desktop, menu mobile (seção Desenvolvedor), acesso direto pela rota e chamadas às Functions. Cobrir com teste de cliente e Emulator para dono assinante, funcionário, proprietário sem `ownerId` e master.
- Corrigir junto o título da barra superior, que mostra o nome da área mesmo quando o acesso é negado.
