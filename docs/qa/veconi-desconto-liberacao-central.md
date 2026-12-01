# Desconto por produto no desktop e liberação por empresa

## Contratos e operação

- O painel distingue suporte declarado pela versão, escopo da empresa e permissão de venda. A conferência automática considera apenas os aparelhos registrados. A lista distingue registros sem comunicação recente.
- A chave `VECONI_ITEM_DISCOUNT_CENTRAL_ENABLED` habilita a infraestrutura uma vez em `commitOperationalSync`, `reportDeviceVersion` e `manageDeviceVersions`. Ela deve permanecer ausente durante a implantação inicial. O escopo legado do piloto permanece igual. A chave da política de atualizações e a da maquininha são independentes.
- Em **Dispositivos e versões → Instalações**, a conta master da plataforma seleciona a empresa, confere a geração e confirma que todos os aparelhos em uso executam a V242.17 ou posterior, inclusive os que não aparecem no painel. O dispositivo não pode confirmar a empresa por conta própria. A autorização é auditada, versionada e restrita à geração. Uma geração restaurada exige nova conferência.
- Para empresas com liberação central, o gravador usa o documento privado no mesmo fluxo transacional da venda. O painel usa a mesma decisão por empresa, enquanto o checkout exige sessão e permissão para vender. O relato do aparelho e a consulta do checkout usam a mesma decisão para a empresa, a geração e a permissão de venda. A tela Todas as empresas mostra Liberado tanto para o escopo legado quanto para autorizações centrais ativas. O gravador mantém as validações de Espaço, centavos, estoque e recibos existentes. A política geral de versões, quando ativa, ainda pode restringir novas autorizações.
- **Pausar novas autorizações** impede novas negociações e mantém o gravador para os pacotes legítimos já preparados. Um aparelho offline ou uma sessão já autorizada pode continuar com a autorização anterior até reconectar ou renegociar. Conferir as filas antes de remover o suporte do gravador. A aplicação não distingue pela data de envio se um pacote offline foi montado antes da pausa.

## Implantação da V242.18.1

1. Reconfirmar a main remota, a versão servida e quem responde pela publicação. A integração inclui as duas
   branches de desenvolvimento e a V242.18 publicada, documentada em 5015ec4. Os dois conflitos de integração
   foram resolvidos no serviço e no painel de dispositivos. A identidade desta candidata é APP_VERSION e
   GET_VERSION 242.18.1, release 242, cache veconi-v242181-atualizacoes-descontos-v1. A cadeia Auth/UI → Sync
   usa o mesmo identificador no HTML, nos imports e no precache.
2. Com autorização, registrar as revisões, configurações e alocação de tráfego atuais. Publicar somente
   commitOperationalSync, reportDeviceVersion e manageDeviceVersions, nessa ordem, usando o deploy-env-guard
   antes e depois de cada etapa. Começar com VECONI_ITEM_DISCOUNT_CENTRAL_ENABLED ausente nas três. Os escopos
   do piloto, da conta financeira por Espaço e da maquininha permanecem como estão na produção. Confirmar que
   a V242.18 continua negociando a capacidade no piloto e que fora do piloto a decisão segue bloqueada.
   A referência de versão continua lendo o site. Firestore Rules e índices permanecem iguais.
3. Após esse smoke, habilitar a infraestrutura central uma vez nas três Functions. Primeiro o gravador,
   depois o relato e por fim o gerenciamento. Confirmar que uma empresa sem autorização continua fora.
   Manter o modo de atualização em vigor. O desconto central, por si só, não inclui a empresa no público
   de atualização forçada. O prazo de versão mínima do desconto só pode forçar recarga para empresas centralmente
   autorizadas no público selecionado em modo automático ou obrigatório. O piloto legado mantém a regra vigente.

4. Integrar o SHA validado na main sem sobrescrever commits concorrentes e deixar o GitHub Pages publicar.
   Conferir o SHA servido, o GET_VERSION, os recursos da sacolinha e do painel, o PWA e a capacidade no piloto.
   Conferir o painel com a conta master. Os smokes de escrita e vendas permanecem no Emulator. A ativação
   de outra empresa exige confirmação de todos os aparelhos em uso e autorização específica. Depois disso,
   a inclusão é feita pelo painel, sem nova configuração das Functions.
5. Para rollback visual, publicar um novo commit com versão, cache e pins inéditos. Para suspender novas
   autorizações de uma empresa já liberada, pausar pelo painel, conferir as sacolinhas e as filas e manter
   o gravador compatível, com a chave central ativa nele, até confirmar o escoamento. Desligar essa chave
   ou restaurar um gravador anterior só é seguro após comprovar que nenhuma operação depende dele.

## Guard de deploy

Para cada função, rodar os três comandos abaixo uma vez com PHASE=preserve e depois, na segunda etapa, com
PHASE=enable-central. FUNCTION deve ser um dos três nomes acima:

    node scripts/deploy-env-guard.cjs prepare FUNCTION PHASE
    firebase deploy --only functions:FUNCTION --project adi-festa-controle
    node scripts/deploy-env-guard.cjs verify FUNCTION

O guard registra somente impressões digitais, revisões e metadados de conferência. Ele preserva a configuração
de cada Function individualmente, incluindo variáveis que não estão na lista de escopos conhecidos. Na etapa
de ativação, a única alteração permitida nos valores é ligar a chave central da Function selecionada.
A verificação exige revisão nova atendendo ao tráfego, configuração preservada e as demais revisões intactas.
O arquivo temporário de ambiente fica fora do Git e é removido ao validar. Se uma verificação falhar, interromper
a sequência e conferir a diferença antes de publicar a próxima Function.

## Compatibilidade das instalações

O piso central é **V242.17**. A V242.16.2 já tem desconto no piloto antigo, mas o checkout não informa a versão
precisa e a capacidade na negociação e o app ainda não registra a instalação. A V242.17 (`1555226`) é a primeira a
combinar essas capacidades, as leituras do desconto e a fila com a versão original. O painel recebe o piso
do servidor, o relato e a consulta checam o piso e a capacidade declarada, e o gravador central confere a
versão na origem do pacote junto das validações comerciais. A versão que envia ou reenvia um pacote não
substitui a versão que o criou. O piso não altera o escopo legado da Adi Festa nem a trava da maquininha.

## Validação antes da autorização

- A sacolinha usa os mesmos modos de desconto no desktop e no mobile. O desktop mantém a edição manual de preço separada, com precisão de até quatro casas no campo e duas casas nos valores exibidos da venda.
- O painel distingue versão de referência, versão desatualizada, ausência de comunicação por 30 dias ou mais, e informações insuficientes. O inventário observado não substitui a confirmação da frota.
- A pausa tem efeito na próxima consulta de capacidade. Uma aba já aberta pode manter a autorização até sair e voltar a **Vender** ou reconectar. A pausa não é uma revogação instantânea de sessões ou filas. Se for necessário suspender a operação imediatamente numa empresa, combinar o fechamento das sacolinhas ativas e a conferência das filas antes de qualquer intervenção no gravador.

- 47 testes direcionados de desconto, dispositivos, política e identidade passaram. No Firestore Emulator,
  23 testes passaram, inclusive a separação entre liberação de desconto e público de atualização, acesso
  master, pausa, fila original e retentativa sem duplicar venda ou estoque.
- A suíte JavaScript teve 1.295 aprovações e as mesmas 65 falhas da base 5015ec4, comparadas pelo nome.
- O navegador validou a sacolinha desktop e mobile nos dois temas, com desconto individual em reais e
  porcentagem, desconto geral e recibo. O painel passou em 360, 390, 412, 768 e 1366 px nos dois temas.
- O Chromium atualizou da V242.18 para a V242.18.1 com Service Worker real em loopback. Os 23 recursos
  verificados corresponderam byte a byte à candidata. A reabertura offline manteve IndexedDB, tema,
  sessão sintética, rascunhos e fila. A atualização real usou o modo opcional. Os modos automático e
  obrigatório foram verificados em testes de estado.

A V242.18.1 integra as duas frentes em uma única candidata local. A V242.18 permanece publicada. A homologação do Android físico e a conferência real da frota ficam para a etapa autorizada de publicação.
