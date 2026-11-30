'use strict';

const assert=require('node:assert/strict');
const {test}=require('node:test');
const {harness}=require('./helpers/owner-receipt-v219.cjs');
const {harness:updateRuntime,tick}=require('./helpers/pwa-update-v24217.cjs');

test('receipt shows the selected amount and keeps future installments separate',async()=>{
  const h=harness(),{w}=h;
  try{
    w.InstallmentCredit={has:()=>true,refresh:async()=>({dueCents:3000,futureCents:1000,totalCents:4000})};
    await w.Fiados.openReceive('qa-client');
    const text=selector=>w.document.querySelector(selector).textContent;
    const form=w.document.querySelector('#modal form'),value=form.elements.valor;
    assert.equal(text('[data-receive-total-label]'),'Quitar valor exigível');
    assert.match(text('[data-receive-amount]'),/30,00/);
    assert.match(text('[data-receive-after]'),/0,00/);
    assert.match(text('[data-receive-future]'),/10,00/);
    value.value='5';value.dispatchEvent(new w.Event('input'));
    assert.match(text('[data-receive-amount]'),/5,00/);
    assert.match(text('[data-receive-after]'),/25,00/);
    assert.match(text('[data-receive-future]'),/10,00/);
    form.elements.advance.checked=true;
    form.elements.advance.dispatchEvent(new w.Event('change'));
    value.value='35';value.dispatchEvent(new w.Event('input'));
    assert.match(text('[data-receive-after]'),/0,00/);
    assert.match(text('[data-receive-future]'),/5,00/);
    assert.equal(h.commits(),0);
  }finally{h.close();}
});

test('PWA first control is silent and replacing an existing worker requires durable flush',async()=>{
  const {api,worker,change,available,calls,registration,workers}=updateRuntime();
  registration.active=workers.controller=null;
  await api.register();
  const first=worker('242.16.2');
  available(first);
  change(first);
  assert.deepEqual(calls,[]);

  const replacement=worker('242.17');
  available(replacement);
  await tick();
  assert.deepEqual(calls,['GET_VERSION','offer','CHECK_UPDATE_WINDOW','flush','ACTIVATE_UPDATE']);
  change(replacement);
  change(replacement);
  await tick();
  assert.deepEqual(calls,['GET_VERSION','offer','CHECK_UPDATE_WINDOW','flush','ACTIVATE_UPDATE',
    'reload-prompt','CHECK_UPDATE_WINDOW','flush','CHECK_UPDATE_WINDOW','reload']);
});
