# Desconto por produto no desktop e liberação por empresa

## Contratos e operação

- O painel distingue suporte declarado pela versão, escopo da empresa e permissão de venda. Os registros observados deixam de fora aparelhos sem comunicação.
- A chave `VECONI_ITEM_DISCOUNT_CENTRAL_ENABLED` habilita a infraestrutura uma vez em `commitOperationalSync` e `manageDeviceVersions`. Ela deve permanecer ausente durante a implantação inicial. O escopo legado do piloto permanece igual. A chave da política de atualizações e a da maquininha são independentes.
- Em **Dispositivos e versões → Instalações**, o administrador da plataforma seleciona a empresa, confere a geração e confirma que todos os aparelhos em uso executam a V242.17 ou posterior, inclusive os que não aparecem no painel. O dispositivo não pode confirmar a empresa por conta própria. A autorização é auditada, versionada e restrita à geração. Uma geração restaurada exige nova conferência.
- Para empresas com liberação central, o gravador usa o documento privado no mesmo fluxo transacional da venda. O painel usa a mesma decisão por empresa, enquanto o checkout exige sessão e permissão para vender. O gravador mantém as validações de Espaço, centavos, estoque e recibos existentes. A política geral de versões, quando ativa, ainda pode restringir novas autorizações.
- **Pausar novas autorizações** impede novas negociações e mantém o gravador para os pacotes legítimos já preparados. Um aparelho offline ou uma sessão já autorizada pode continuar com a autorização anterior até reconectar ou renegociar. Conferir as filas antes de remover o suporte do gravador. A aplicação não distingue pela data de envio se um pacote offline foi montado antes da pausa.

## Implantação futura

1. Esperar a conclusão da frente de atualizações. Na simulação por `git merge-tree` com a V242.18 em `ea92908`, somente `device-management-service.js` e `device-management-admin.js` conflitaram. Após aprovação das duas candidatas, partir da `origin/main` mais recente numa worktree de integração. Aplicar o commit desktop primeiro. Integrar a liberação central preservando, no serviço, a referência de versão publicada e a política de atualização do piloto. Preservar, na página, o painel e os controles de atualização da V242.18 e incorporar a ação de desconto por empresa. Reexecutar os testes das duas frentes. Reservar versão e cache somente na branch de release, com pins no HTML e no precache.
2. Publicar as duas Functions com a chave central ainda ausente. Comparar o piloto e a decisão de uma empresa fora do piloto. Após aprovação, habilitar a infraestrutura nas duas Functions, verificando primeiro o gravador. A chave só disponibiliza o mecanismo, e uma empresa nova ainda precisa de confirmação explícita. Firestore Rules permanecem iguais.
3. Publicar o frontend e conferir o desktop e a atualização do PWA. Confirmar separadamente as versões da frota em uso e obter autorização de ativação antes de liberar cada empresa. Validar a capacidade autenticada com permissão de vendas e um operador sem acesso ao Espaço.
4. Para rollback visual, publicar uma nova versão com cache e referências novos. Para suspender autorizações centrais, pausar pelo painel e preservar o gravador compatível enquanto houver filas. Retirar a infraestrutura do gravador somente depois de comprovar que essas filas foram escoadas. Preservar recibos, dados e armazenamento local.

## Validação antes da autorização

- A sacolinha usa os mesmos modos de desconto no desktop e no mobile. O desktop mantém a edição manual de preço separada, com precisão de até quatro casas no campo e duas casas nos valores exibidos da venda.
- O painel distingue versão de referência, versão desatualizada, ausência de comunicação por 30 dias ou mais, e informações insuficientes. O inventário observado não substitui a confirmação da frota.
- A pausa tem efeito na próxima consulta de capacidade. Uma aba já aberta pode manter a autorização até sair e voltar a **Vender** ou reconectar. A pausa não é uma revogação instantânea de sessões ou filas. Se for necessário suspender a operação imediatamente numa empresa, combinar o fechamento das sacolinhas ativas e a conferência das filas antes de qualquer intervenção no gravador.
