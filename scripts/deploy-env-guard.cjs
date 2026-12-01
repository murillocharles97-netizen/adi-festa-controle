
'use strict';

const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const FUNCTIONS = ['commitOperationalSync', 'reportDeviceVersion', 'manageDeviceVersions'];
const CENTRAL = 'VECONI_ITEM_DISCOUNT_CENTRAL_ENABLED';
const SYSTEM = /^(FIREBASE_CONFIG|GCLOUD_PROJECT|EVENTARC_CLOUD_EVENT_SOURCE|LOG_EXECUTION_ID|FUNCTION_TARGET|FUNCTION_SIGNATURE_TYPE)$/;

function customEnvironment(environment) {
  return Object.fromEntries(Object.entries(environment).filter(([key]) => !SYSTEM.test(key)));
}

function fingerprint(environment) {
  function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return createHash('sha256').update(JSON.stringify(canonical(environment))).digest('hex');
}

function planEnvironment({ deployed, tracked, phase }) {
  if (!['preserve', 'enable-central'].includes(phase)) throw Error('Selecione preserve ou enable-central.');
  if (Object.hasOwn(tracked, CENTRAL)) throw Error('A chave de liberação deve ficar fora do arquivo versionado.');
  const expected = customEnvironment(deployed);
  for (const [key, value] of Object.entries(tracked)) {
    if (!Object.hasOwn(expected, key) || expected[key] !== value)
      throw Error('O arquivo de ambiente do projeto diverge da função. Confira a configuração antes do deploy.');
  }
  if (phase === 'enable-central') expected[CENTRAL] = 'true';
  const overlay = Object.fromEntries(Object.entries(expected).filter(([key]) => !Object.hasOwn(tracked, key)));
  return { expected, overlay };
}

function revisionRecord(fn) {
  return {
    revision: fn.revision, updateTime: fn.updateTime,
    env: fingerprint(customEnvironment(fn.env)), config: fn.config,
  };
}

function verifyDeployment(saved, live) {
  const target = saved.target;
  const unchanged = FUNCTIONS.filter(name => name !== target).every(name => {
    const after = revisionRecord(live[name]), before = saved.before[name];
    return live[name].state === 'ACTIVE' && live[name].latestTraffic &&
      after.revision === before.revision && after.updateTime === before.updateTime &&
      after.env === before.env && after.config === before.config;
  });
  const after = revisionRecord(live[target]), before = saved.before[target];
  return unchanged && live[target].state === 'ACTIVE' && live[target].latestTraffic &&
    after.revision && after.revision !== before.revision &&
    after.env === saved.expected && after.config === before.config;
}

async function run() {
  const [mode, target, phase] = process.argv.slice(2);
  if (!FUNCTIONS.includes(target) || !(mode === 'prepare' && ['preserve', 'enable-central'].includes(phase) ||
      mode === 'verify' && phase === undefined)) throw Error('Uso: prepare <Function> <preserve|enable-central> ou verify <Function>.');
  const root = path.resolve(__dirname, '..');
  const project = 'adi-festa-controle';
  const region = 'southamerica-east1';
  const envFile = path.join(root, 'functions', '.env');
  const trackedFile = path.join(root, 'functions', '.env.' + project);
  const artifacts = path.join(root, 'qa-artifacts');
  const stateFile = path.join(artifacts, 'deploy-env-guard-v242181.json');
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore','pipe','ignore'] }).trim();
  if (mode === 'prepare') {
    if (fs.existsSync(envFile) || fs.existsSync(stateFile)) throw Error('Já existe uma preparação de deploy neste worktree.');
    if (git(['status','--porcelain']) || git(['ls-files','--','functions/.env']) ||
        git(['check-ignore','--','functions/.env','qa-artifacts/deploy-env-guard-v242181.json']).split(/\r?\n/).length !== 2)
      throw Error('Use um worktree limpo e confirme que o ambiente temporário fica fora do Git.');
  }
  const globalRoot = execFileSync(process.env.ComSpec || 'cmd.exe', ['/d','/s','/c','npm root -g'], {encoding:'utf8'}).trim();
  const cli = createRequire(path.join(globalRoot, 'firebase-tools/package.json'));
  function parse(text) {
    const parsed = cli('./lib/functions/env').parse(text);
    if (parsed.errors?.length) throw Error('Não foi possível reproduzir o arquivo de ambiente com o parser do Firebase.');
    return parsed.envs;
  }
  const auth = cli('./lib/auth');
  const account = auth.getGlobalDefaultAccount();
  if (!account?.tokens?.refresh_token) throw Error('A sessão local do Firebase CLI precisa ser confirmada.');
  const { access_token: accessToken } = await auth.getAccessToken(account.tokens.refresh_token, []).catch(() => {
    throw Error('Não foi possível autenticar a leitura das revisões pelo Firebase CLI.');
  });
  async function read(name) {
    const url = 'https://cloudfunctions.googleapis.com/v2/projects/' + project + '/locations/' + region + '/functions/' + name;
    const response = await fetch(url, { headers: { Authorization: 'Bearer ' + accessToken }, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw Error('Leitura de ' + name + ' falhou, HTTP ' + response.status + '.');
    const fn = await response.json(), config = fn.serviceConfig || {};
    const { environmentVariables, revision, allTrafficOnLatestRevision, uri, ...settings } = config;
    const { entryPoint, runtime } = fn.buildConfig || {};
    return {
      env: environmentVariables || {}, revision, latestTraffic: allTrafficOnLatestRevision === true,
      state: fn.state, updateTime: fn.updateTime,
      usesSecrets: Boolean(settings.secretEnvironmentVariables?.length || settings.secretVolumes?.length),
      config: fingerprint({ ...settings, entryPoint, runtime }),
    };
  }
  const live = Object.fromEntries(await Promise.all(FUNCTIONS.map(async name => [name, await read(name)])));
  if (mode === 'prepare') {
    if (Object.values(live).some(fn => fn.state !== 'ACTIVE' || !fn.latestTraffic || !fn.revision) || live[target].usesSecrets)
      throw Error('Revisão ativa, tráfego ou referências a segredos exigem conferência antes do deploy.');
    const { expected, overlay } = planEnvironment({
      deployed: live[target].env, tracked: parse(fs.readFileSync(trackedFile, 'utf8')), phase,
    });
    const content = Object.entries(overlay).map(([key,value]) => key + '=' + JSON.stringify(value)).join('\n') + '\n';
    if (fingerprint(parse(content)) !== fingerprint(overlay))
      throw Error('O arquivo temporário não preserva a configuração original.');
    const saved = {
      target, phase, expected: fingerprint(expected),
      before: Object.fromEntries(FUNCTIONS.map(name => [name, revisionRecord(live[name])])),
    };
    fs.mkdirSync(artifacts,{recursive:true});
    fs.writeFileSync(stateFile, JSON.stringify(saved), {flag:'wx', mode:0o600});
    try {
      fs.writeFileSync(envFile, content, {flag:'wx', mode:0o600});
    } catch {
      fs.unlinkSync(stateFile);
      throw Error('Não foi possível preparar o ambiente temporário.');
    }
    console.log('Preparado para ' + target + ' (' + phase + ').');
    return;
  }
  const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  if (saved.target !== target || !verifyDeployment(saved, live))
    throw Error('Divergência na verificação. Suspenda o deploy e confira as revisões antes de prosseguir.');
  if (fs.existsSync(envFile)) fs.unlinkSync(envFile);
  fs.unlinkSync(stateFile);
  console.log('Verificado: ' + target + ' ' + live[target].revision + '.');
}

module.exports = { FUNCTIONS, CENTRAL, planEnvironment, revisionRecord, fingerprint, verifyDeployment };
if (require.main === module) run().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
