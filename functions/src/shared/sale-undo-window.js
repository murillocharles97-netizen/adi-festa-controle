'use strict';
// "Desfazer venda" (atalho da última venda, 5 minutos).
// O prazo vale para o momento em que a pessoa desfez a venda, gravado na própria operação
// (deletedAt da venda no envelope), e não para a hora em que uma conexão instável deixou a
// operação chegar ao servidor. Os dois horários vêm do aparelho de quem vendeu e desfez, então a
// diferença entre eles não depende do relógio do servidor.
// Continuam exigindo o cancelamento canônico com motivo:
// - quem não registrou a venda;
// - horário futuro ou anterior à venda;
// - desfazimento depois de 5 minutos;
// - entrega com mais de 7 dias.
// As demais regras do atalho (última venda do Espaço, sem recebimento, baixas originais) não mudam.
const WINDOW_MS = 5 * 60 * 1000;
const SKEW_MS = 30 * 1000;
const DELIVERY_MS = 7 * 24 * 60 * 60 * 1000;

function millis(value) {
  if (value && typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value) return Date.parse(value);
  return NaN;
}

// occurred: data da venda original; requested: deletedAt do desfazimento; received: hora do servidor.
function decide({occurred, requested, received, sameActor}) {
  if (!Number.isFinite(occurred) || !Number.isFinite(received) || occurred > received + SKEW_MS) return {allowed: false, delayed: false};
  if (received - occurred <= WINDOW_MS) return {allowed: true, delayed: false};
  if (sameActor !== true || !Number.isFinite(requested)) return {allowed: false, delayed: false};
  const elapsed = requested - occurred;
  if (elapsed < -SKEW_MS || elapsed > WINDOW_MS || requested > received + SKEW_MS || received - requested > DELIVERY_MS)
    return {allowed: false, delayed: false};
  return {allowed: true, delayed: true};
}

module.exports = {decide, millis, WINDOW_MS, SKEW_MS, DELIVERY_MS};
