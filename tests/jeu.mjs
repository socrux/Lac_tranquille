// Tests des règles du jeu (bourriche, caisses, sauvegarde) : node tests/jeu.mjs
// Les scripts du jeu sont chargés tels quels, avec une fausse page : ni navigateur, ni dépendance.
import fs from 'node:fs';
import vm from 'node:vm';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const html = read('index.html');
const version = html.match(/<meta name="game-version" content="([^"]+)"/)[1];

// Faux élément de page : accepte tout (propriétés, appels, écritures) et vaut 0 ou une liste vide
const fake = new Proxy(function () {}, {
  get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : k === Symbol.iterator ? () => [][Symbol.iterator]() : fake),
  set: () => true, apply: () => fake, construct: () => fake,
});
const store = { getItem: () => null, setItem() {}, removeItem() {} };
const ctx = vm.createContext({
  console, document: new Proxy({}, { get: (_, k) => (k === 'querySelector' ? () => ({ content: version }) : fake), set: () => true }),
  localStorage: store, sessionStorage: store, location: fake, navigator: fake, performance, crypto, fetch: () => Promise.reject(new Error('hors ligne')),
  setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, requestAnimationFrame() {}, addEventListener() {}, Image: fake, AudioContext: fake,
});
ctx.window = ctx;
for (const [, f] of html.matchAll(/<script src="([a-z]+\.js)\?v=([^"]+)"/g)) vm.runInContext(read(f), ctx, { filename: f });
const js = (code) => vm.runInContext(`(() => { ${code} })()`, ctx);

let fails = 0;
const ok = (name, cond, info = '') => { console.log(`${cond ? 'ok   ' : 'ÉCHEC'} ${name}`, cond ? '' : info); if (!cond) fails++; };

ok('version identique partout', [...html.matchAll(/\?v=([\d.]+)/g)].every((m) => m[1] === version) && js('return GAME_VERSION') === version);
ok('DEX_MAX du serveur = taille du carnet', +read('server/cloud-save/worker.js').match(/DEX_MAX = (\d+)/)[1] === js('return dexTotal()'));

js(`inGame = true; progress = emptyProgress(); progress.look = { ...DEFAULT_LOOK, name: 'Test' };
  setWeather('clair', false); progress.boat.level = 2; invalidateMods();`);

ok('ancienne prise sans taille : estimée dans les bornes de l\'espèce', js(`
  const p = validProgress({ v: 2, catches: [{ uid: 1, id: 'homard', abom: false, w: 2, v: 50 }, { uid: 2, id: 'homard', abom: true, w: 7.2, v: 90 }, { uid: 3, id: 'crabe', w: 'x', v: 1 }] });
  return p.catches.length === 3 && p.catches[0].s > 25 && p.catches[0].s < 60 && Math.abs(p.catches[1].s - 84) < 0.01 && p.catches[2].s === 5;`));

ok('bourriche : la prise qui dépasse est gardée, puis plus de lancer', js(`
  while (!keepnetFull()) keepCatch(CRUST_BY_ID.homard, false, { size: 60, weight: 4, money: 50 });
  setState('idle'); onAction({ x: 240, y: 150 });
  return keepnetUsed() >= keepnetSize() && keepnetUsed() < keepnetSize() + 60 && game.state === 'idle';`));

js(`progress.potsOwned = { osier: 1, auto: 1 };
  const ago = Date.now() - 3 * 3600e3;
  progress.pots[0] = { type: 'osier', bait: 'pain', placedAt: ago, nextAt: ago, contents: [] };
  progress.pots[1] = { type: 'auto', bait: 'vers', placedAt: ago, nextAt: ago, contents: [] };
  progress.baits = { vers: 2 };`);
ok('bourriche pleine : aucune caisse relevée, la caisse automatique attend', js(`
  const n = progress.catches.length; collectPots([0, 1]);
  return progress.catches.length === n && potFull(progress.pots[0]) && potFull(progress.pots[1]);`));
ok('de la place : la caisse automatique se vide et reste à l\'eau, l\'autre attend le joueur', js(`
  progress.catches = []; tickPots();
  return progress.catches.length === 20 && progress.pots[1].contents.length < 20 && progress.pots[1].bait === 'vers' && progress.baits.vers === 1 && potFull(progress.pots[0]);`));
ok('au retour : la caisse automatique rattrape le temps passé, jusqu\'à remplir la bourriche', js(`
  progress.catches = []; progress.pots[1].nextAt = Date.now() - 10 * 3600e3; tickPots();
  return keepnetFull() && !progress.baits.vers && progress.pots[1].bait === 'pain';`));
ok('hors partie : la caisse automatique ne touche pas à la bourriche', js(`
  progress.catches = []; inGame = false; tickPots(); inGame = true; return progress.catches.length === 0;`));
ok('tout relever : toutes les prises sont gardées', js(`
  const n = progress.pots[0].contents.length + 20; collectPots([0, 1]);
  return lastLift.pots.length === 2 && lastLift.left === 0 && !progress.pots[0] && !progress.pots[1] && progress.catches.length >= n;`));

ok('chaque canne a une spécialité connue', js('return RODS.every((r) => Object.keys(r.fx).length && fxLines(r.fx).length);'));
ok('chaque crustacé a son dessin d\'abomination', js('return CRUSTS.every((c) => ABOM_STYLE[c.id]);'));
ok('journal : première page seule au début, dernière avec le Grand Ancien', js(`
  const p = emptyProgress(); const n = LORE.filter((l) => l.test(p)).length; p.stats.cthulhu = 1;
  return n === 1 && LORE.at(-1).test(p);`));

console.log(fails ? `\n${fails} échec(s)` : '\nTous les tests passent.');
process.exit(fails ? 1 : 0);
