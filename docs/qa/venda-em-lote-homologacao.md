# Homologação da Venda em lote

A referência funcional é e76a9b7. A integração local de homologação ac0fa41 parte da V242.23 em 9ee7730 e preserva os commits da candidata. Os scripts abaixo só fazem parte do laboratório e ficam fora do pacote público.

## Integração

| Arquivo | V242.23 | Correção de imagens em andamento |
| --- | --- | --- |
| public-site.manifest.json | Conflito textual no fim da lista. A união conserva os templates e inclui os dois scripts e a folha de estilos do lote. Pacote integrado com 323 arquivos. | Conferir a lista novamente se o Claude acrescentar arquivos. |
| index.html | Integração automática. O lote só acrescenta seus recursos. | O ensaio com 9e7f13a aponta conflito na linha que agrupa scripts. Manter as referências da Loja e de product-images.js e reaplicar as do lote. |
| service-worker.js | Integração automática. O lote amplia ARQUIVOS. | Conservar os novos pinos de imagens e os três recursos do lote. A versão e o cache únicos pertencem à futura release. |
| js/product-images.js | O lote já usa getProductDisplayImage. | Sem edição do lote nesse arquivo. Verificar o contrato da miniatura com e sem foto e com variantes após integrar a correção. |

O ensaio de conflito da correção de imagens foi somente leitura. Arquivos e worktrees do Claude foram preservados.

## Android físico com dados fictícios

1. Abra PowerShell na worktree de homologação e execute o servidor, caso a porta 8786 esteja fechada.

   ```powershell
   node scripts/homolog/batch-sales-local.cjs
   ```

2. Conecte o Android por USB e autorize a depuração se o aparelho solicitar. Em outro PowerShell, direcione a porta local. O comando apenas encaminha a conexão ao laboratório.

   ```powershell
   $adb = "$env:LOCALAPPDATA/Android/Sdk/platform-tools/adb.exe"
   & $adb reverse tcp:8786 tcp:8786
   ```

3. Abra no Chrome do Android **http://127.0.0.1:8786/tests/lote-qa.html**. Use pelo navegador ou instale pelo menu do Chrome como **VECONI Lote QA**. O endereço, o ID do manifesto, o cache e o IndexedDB pertencem ao laboratório. O servidor ouve apenas no loopback, serve assets da lista pública e bloqueia acesso a Firebase e WhatsApp de produção.
4. Em **Vender → Venda em lote**, selecione os quatro clientes fictícios. Distribua cinco energéticos e dois lanches. Use Pix para Pablo, dinheiro para Daniel, Fiado para Stephanie e cartão para Natália. O total de referência é R$ 90,00. Um sexto energético deve bloquear as vendas afetadas pelo estoque insuficiente.
5. Em **Homologação local · dados fictícios**, marque **Falhar a venda de Daniel** antes de abrir o lote. Após registrar e conferir os resultados, feche o PWA. Abra-o novamente, desmarque a falha e reabra o lote. A retentativa deve gravar só a venda de Daniel. O Histórico deve conter quatro vendas do mesmo lote.
6. Para testar a fila, marque **Manter sincronização pendente**, crie outro lote com Fiado usando os dois lanches restantes e registre. Feche e reabra o PWA. Os mesmos registros devem reaparecer pendentes. Desmarque a condição, reabra o lote e confira a transição. A fila e o retorno da nuvem são simulados. O IndexedDB, o Service Worker e a interface são reais no laboratório. Para testar o cache offline, abra a página uma vez e espere o service worker assumir antes de cortar a conexão ou parar o servidor.
7. Selecione os comprovantes no Histórico e abra a Central. O laboratório permite revisar as mensagens e bloqueia o WhatsApp. A validação física de entrega fica fora deste ambiente.

Para encerrar o encaminhamento, use **adb reverse --remove tcp:8786**. O armazenamento do PWA oficial permanece separado. Nenhum dispositivo físico estava conectado na execução automatizada.

## Evidências locais

Reproduzir com **node scripts/homolog/batch-sales-screens.cjs**. As capturas e o JSON sintético ficam em **qa-artifacts/venda-em-lote**. A execução utiliza mobile 390 px e desktop 1440 px. Na jornada de R$ 90,00, os três clientes pagos acumulam 66 pontos disponíveis e os 24 pontos do Fiado permanecem pendentes. A confirmação simulada é usada apenas na interface de homologação.

O navegador confirmou o bloqueio agregado para seis energéticos com estoque de cinco. Com o estoque correto, Daniel falhou enquanto três vendas foram gravadas. Depois de reabrir e retentar, as três identidades foram preservadas e somente Daniel foi acrescentado, com quatro operações e seis baixas de linha no total. Os quatro comprovantes ficaram preparados.

O teste de desconto verificou indisponibilidade sem autorização e preço de R$ 10,00 para o energético de R$ 12,00 com R$ 2,00 de desconto individual autorizado na fixture. O Firestore Emulator cobriu separadamente liberação por empresa e geração, idempotência, cancelamento e Desfazer. Passaram 88 testes de lote, comprovantes e contenção do pacote público, além de três casos no Emulator.
