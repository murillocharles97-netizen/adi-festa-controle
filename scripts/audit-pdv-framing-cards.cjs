'use strict';
// Ajuste "Vender (PDV)" nos cards reais de Produtos e Vender (bug da V242.25). Só dados fictícios; nada sai da máquina.
// Fluxo do usuário: Editar produto → Ajustar apresentação → Vender (PDV) → Encaixar → Aplicar → Salvar produto.
// Confere, no celular e no computador, que o card muda de verdade: a foto preenche o quadro (como no editor) e usa o
// ajuste salvo; sem ajuste e depois de "Restaurar padrão", volta ao automático. A foto é vertical (como as de celular),
// o caso em que a foto passava do quadro, era cortada embaixo e o ajuste não aparecia.
// Uso: node scripts/audit-pdv-framing-cards.cjs [pasta-de-capturas]
// Reproduzir o bug com o CSS de outra versão: PDV_AUDIT_CSS_REF=f4c4703 node scripts/audit-pdv-framing-cards.cjs
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const kit = require('./loja-qa-kit.cjs');
let puppeteer; try { puppeteer = require('puppeteer'); } catch { puppeteer = require('puppeteer-core'); }

const output = process.argv[2] ? path.resolve(process.argv[2]) : null;
const cssRef = process.env.PDV_AUDIT_CSS_REF || '';
const PHOTO = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400" viewBox="0 0 300 400"><rect width="300" height="400" fill="#3d5a80"/><rect x="14" y="14" width="272" height="372" fill="#f4d35e"/><circle cx="150" cy="110" r="60" fill="#ee6c4d"/><rect x="60" y="230" width="180" height="120" rx="16" fill="#293241"/></svg>');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function openApp(browser, base, width) {
  const context = await browser.createBrowserContext(), page = await context.newPage(), errors = [];
  page.on('pageerror', error => { if (/product-images|image-framing|photo-guide/.test(String(error.stack))) errors.push(String(error.message).slice(0, 200)); });
  await kit.interceptImages(page);
  await page.setViewport({ width, height: width < 700 ? 844 : 900, isMobile: width < 700, hasTouch: width < 700 });
  await page.goto(base + '/tests/desktop-shell-content.fixture.html?visual=inicio');
  await page.waitForFunction(() => document.body.dataset.visualReady === 'inicio', { timeout: 20000 });
  // Os mesmos estilos do app (index.html), na mesma ordem.
  const css = cssRef ? 'data:text/css;base64,' + execFileSync('git', ['show', `${cssRef}:css/product-images.css`], { cwd: kit.root }).toString('base64') : '';
  const sheets = [...fs.readFileSync(path.join(kit.root, 'index.html'), 'utf8').matchAll(/<link rel="stylesheet" href="\.\/(css\/[^"]+)"/g)]
    .map(match => (css && match[1].startsWith('css/product-images.css') ? css : base + '/' + match[1]));
  await page.evaluate(async sheets => {
    document.querySelectorAll('link[rel=stylesheet]').forEach(link => link.remove());
    await Promise.all(sheets.map(href => new Promise(resolve => { const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href }); link.onload = link.onerror = resolve; document.head.append(link); })));
  }, sheets);
  for (const src of ['/functions/src/shared/product-model.js', '/js/photo-guide.js', '/functions/src/shared/online-store.js', '/js/loja/store-kit.js'])
    await page.addScriptTag({ url: base + src });
  await page.evaluate(() => { window.__LOJA_QA__ = { scenario: 'published', count: 24, latency: 40, pilot: false }; });
  await page.addScriptTag({ url: base + '/tests/fixtures/online-store-v3-backend.js' });
  const id = await page.evaluate(photo => {
    DB.alterar(data => { data.produtos = window.__lojaQA.raw.map(product => ({ ...product })); });
    const target = window.__lojaQA.raw.find(product => product.imageUrl && product.ativo !== false && product.productType !== 'variable');
    DB.alterar(data => Object.assign(data.produtos.find(product => product.id === target.id), { imageUrl: photo, imageThumbUrl: photo, imageUpdatedAt: null, image: { url: photo, thumbnailUrl: photo } }));
    return target.id;
  }, PHOTO);
  return { page, errors, id };
}

async function route(page, name) {
  await page.evaluate(name => { document.querySelector('#modal').innerHTML = ''; Router.ir(name); }, name);
  await sleep(1000);
}

// Foto do card: estilo aplicado e se a foto ocupa exatamente o quadro (senão o enquadramento não aparece).
async function card(page, selector) {
  return page.evaluate(selector => {
    const shell = document.querySelector(selector), img = shell?.querySelector('img');
    if (!img) return null;
    shell.scrollIntoView({ block: 'center' });
    const a = shell.getBoundingClientRect(), b = img.getBoundingClientRect(), style = getComputedStyle(img);
    return {
      fit: style.objectFit, position: style.objectPosition,
      fills: Math.abs(a.width - b.width) <= 1 && Math.abs(a.height - b.height) <= 1 && Math.abs(a.top - b.top) <= 1 && Math.abs(a.left - b.left) <= 1,
      frame: `${Math.round(a.width)}x${Math.round(a.height)}`, photo: `${Math.round(b.width)}x${Math.round(b.height)}`,
      editControls: shell.closest('[data-add]')?.querySelectorAll('[data-framing-open],[data-image-adjust],.ifr').length || 0,
    };
  }, selector);
}

async function adjustPdv(page, id, fit) {
  await page.evaluate(id => window.ProductImages.openForm(id), id);
  await page.waitForSelector('#modal [data-framing-open="pdv"]', { timeout: 15000 });
  await page.$eval('#modal [data-framing-open="pdv"]', button => button.click());
  await page.waitForSelector('.ifr [data-ifr-stage] img', { timeout: 15000 });
  await sleep(250);
  await page.$eval(fit ? `.ifr [data-ifr="fit"][data-v="${fit}"]` : '.ifr [data-ifr="reset"]', button => button.click());
  await page.$eval('.ifr [data-ifr="apply"]', button => button.click());
  await sleep(300);
  const strip = await page.$eval('#modal [data-framing-open="pdv"]', button => button.innerText.replace(/\s+/g, ' ').trim());
  await page.$eval('#modal form', form => form.requestSubmit());
  await page.waitForFunction(() => !document.querySelector('#modal .product-form-modal'), { timeout: 15000 });
  await sleep(500);
  return strip;
}

async function main() {
  if (output) fs.mkdirSync(output, { recursive: true });
  const { server, base } = await kit.serve();
  const browser = await puppeteer.launch({ headless: 'new', executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined, args: ['--no-sandbox', '--font-render-hinting=none', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] });
  const results = [];
  const check = (name, pass, info) => { results.push(pass); console.log(`${pass ? 'OK   ' : 'FALHA'} ${name}${pass ? '' : '  ' + JSON.stringify(info)}`); };
  try {
    for (const [width, device] of [[390, 'celular'], [1280, 'computador']]) {
      const { page, errors, id } = await openApp(browser, base, width);
      const produtos = width < 700 ? `[data-product-shell="${id}"] .product-photo-shell` : `[data-product-card="${id}"] .product-photo-shell`;
      const vender = `[data-add="${id}"] .product-photo-shell`;
      const shot = async name => { if (output) await (await page.$(`${name.startsWith('vender') ? vender : produtos}`))?.screenshot({ path: path.join(output, `${device}-${name}.png`) }); };
      await route(page, 'produtos');
      let photo = await card(page, produtos);
      check(`${device} · Produtos sem ajuste: automático preenchendo o quadro`, photo?.fit === 'cover' && photo.fills, photo);
      await shot('produtos-automatico');
      const strip = await adjustPdv(page, id, 'contain');
      const saved = await page.evaluate(id => Produtos.obter(id)?.image?.presentation, id);
      check(`${device} · ajuste salvo no produto`, saved?.fit === 'contain' && /Ajustado/.test(strip), { saved, strip });
      photo = await card(page, produtos);
      check(`${device} · Produtos muda logo após salvar`, photo?.fit === 'contain' && photo.fills, photo);
      await shot('produtos-ajustado');
      await route(page, 'vender');
      photo = await card(page, vender);
      check(`${device} · Vender usa o ajuste`, photo?.fit === 'contain' && photo.fills, photo);
      check(`${device} · Vender sem botão de edição no card`, photo?.editControls === 0, photo);
      await shot('vender-ajustado');
      await route(page, 'produtos');
      await adjustPdv(page, id, null);
      photo = await card(page, produtos);
      check(`${device} · Restaurar padrão volta ao automático em Produtos`, photo?.fit === 'cover' && photo.position === '50% 50%' && photo.fills, photo);
      await route(page, 'vender');
      photo = await card(page, vender);
      check(`${device} · Restaurar padrão volta ao automático em Vender`, photo?.fit === 'cover' && photo.position === '50% 50%' && photo.fills, photo);
      check(`${device} · sem erros nas fotos`, !errors.length, errors);
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  const failed = results.filter(pass => !pass).length;
  console.log(failed ? `${failed} falha(s)${cssRef ? ` com o CSS de ${cssRef}` : ''}` : 'Tudo certo: o ajuste do PDV aparece nos cards de Produtos e Vender.');
  process.exit(failed ? 1 : 0);
}

main().catch(error => { console.error(error); process.exit(1); });
