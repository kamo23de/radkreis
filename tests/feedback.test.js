// Tests für das Feedback: Relay-Dienst (feedback-worker) und Ersatz-Link – ausführen mit: node --test
// Der Worker wird nur über seine öffentliche fetch()-Schnittstelle geprüft (so wie Cloudflare ihn aufruft).
import test from 'node:test';
import assert from 'node:assert/strict';
import W from '../feedback-worker/worker.js';
import { feedbackIssueUrl, normalizeEndpoint } from '../js/core.js';

const ORIGIN = 'https://kamo23de.github.io';
const ENV = { GITHUB_TOKEN: 'geheim', GITHUB_REPO: 'kamo23de/radkreis', ALLOWED_ORIGINS: ORIGIN };
const req = (body, { method = 'POST', origin = ORIGIN } = {}) => new Request('https://feedback.example/', {
  method, headers: { 'Content-Type': 'application/json', Origin: origin }, body: method === 'POST' ? JSON.stringify(body) : undefined
});
const good = { category: 'bug', message: 'Die Route nach Potsdam wird nicht berechnet.', name: 'Karsten', context: { Browser: 'Safari' } };

// GitHub-API simulieren und Aufrufe mitschreiben
function mockGitHub(responder = () => created(12)) {
  const calls = [], orig = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return responder(calls.length); };
  return { calls, restore: () => { globalThis.fetch = orig; } };
}
const created = (n = 12) => new Response(JSON.stringify({ number: n, html_url: `https://github.com/kamo23de/radkreis/issues/${n}` }), { status: 201 });
async function send(body, env = ENV, responder) {   // Feedback senden, angelegtes Issue zurückgeben
  const gh = mockGitHub(responder);
  try { const res = await W.fetch(req(body), env); return { res, json: await res.json(), calls: gh.calls, issue: gh.calls[0] && gh.calls[0].body }; }
  finally { gh.restore(); }
}

test('Worker-Export: nur Handler-Funktionen (Cloudflare lehnt andere Einträge ab)', () => {
  for (const [k, v] of Object.entries(W)) assert.equal(typeof v, 'function', `Export „${k}“ ist keine Funktion`);
  assert.deepEqual(Object.keys(W), ['fetch']);
});

test('legt Issue mit Token, Titel und Labels an', async () => {
  const { res, json, calls, issue } = await send(good);
  assert.equal(res.status, 201);
  assert.deepEqual(json, { ok: true, number: 12, url: 'https://github.com/kamo23de/radkreis/issues/12' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.github.com/repos/kamo23de/radkreis/issues');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer geheim');
  assert.match(issue.title, /^\[Fehler\] Die Route nach Potsdam/);
  assert.deepEqual(issue.labels, ['feedback', 'Fehler']);
  assert.match(issue.body, /Karsten _\(Name nicht überprüft\)_/);
  assert.match(issue.body, /Technische Angaben/);
});

test('Text wird bereinigt: Erwähnungen, Verweise, Steuerzeichen, Titellänge', async () => {
  const { issue } = await send({ ...good, name: '  Karl\u0007   Heinz  ', message: 'Hallo @kamo23de, siehe #3 – die Karte bleibt grau beim Start auf dem iPhone im Hochformat\r\nZweite Zeile' });
  assert.ok(issue.title.length <= 80);
  assert.ok(!/@kamo23de/.test(issue.body) && !/@kamo23de/.test(issue.title), 'Erwähnung muss entschärft sein');
  assert.ok(!/(^|\s)#3/.test(issue.body), 'Issue-Verweis muss entschärft sein');
  assert.match(issue.body, /Karl Heinz _\(Name/);
  assert.ok(!/\r/.test(issue.body));
});

test('anonym, andere Kategorie, ohne technische Angaben', async () => {
  const { issue } = await send({ category: 'idea', message: 'Bitte eine Karte für Höhenlinien', name: '' });
  assert.match(issue.body, /_anonym_/);
  assert.deepEqual(issue.labels, ['feedback', 'Verbesserung']);
  assert.ok(!/Technische Angaben/.test(issue.body));
});

test('höchstens 20 technische Angaben', async () => {
  const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, 'v']));
  const { issue } = await send({ ...good, context: many });
  assert.equal((issue.body.match(/^\| k\d+ \|/gm) || []).length, 20);
});

test('ungültige Eingaben werden abgewiesen', async () => {
  for (const body of [{ ...good, category: 'spam' }, { ...good, message: '  kurz  ' }, { ...good, message: 'x'.repeat(4001) }]) {
    const { res, calls } = await send(body);
    assert.equal(res.status, 400); assert.equal(calls.length, 0);
  }
});

test('CORS-Vorabanfrage und fremde Herkunft', async () => {
  const pre = await W.fetch(req(null, { method: 'OPTIONS' }), ENV);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  const bad = await W.fetch(req(good, { origin: 'https://boese.example' }), ENV);
  assert.equal(bad.status, 403);
});

test('ohne Label-Recht wird das Issue ohne Labels angelegt', async () => {
  const { res, calls } = await send(good, ENV, n => n === 1 ? new Response('{}', { status: 422 }) : created(13));
  assert.equal(res.status, 201);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.labels, undefined);
});

test('Honeypot, Rate-Limit, fehlende Einrichtung, GitHub-Fehler', async () => {
  const bot = await send({ ...good, website: 'http://spam' });
  assert.equal(bot.res.status, 200); assert.equal(bot.calls.length, 0, 'Bots erzeugen kein Issue');
  const limited = await send(good, { ...ENV, FEEDBACK_LIMITER: { limit: async () => ({ success: false }) } });
  assert.equal(limited.res.status, 429);
  assert.equal((await send(good, { ...ENV, GITHUB_TOKEN: '' })).res.status, 503);
  const fail = await send(good, ENV, () => new Response('{}', { status: 401 }));
  assert.equal(fail.res.status, 502);
  assert.match(fail.json.error, /Token ungültig/);
});

test('feedbackIssueUrl: vorausgefülltes GitHub-Issue als Ersatzweg', () => {
  const u = new URL(feedbackIssueUrl('kamo23de/radkreis', { ...good, message: 'Erste Zeile\nmehr Text '.repeat(1000) }, 2000));
  assert.equal(u.origin + u.pathname, 'https://github.com/kamo23de/radkreis/issues/new');
  assert.match(u.searchParams.get('title'), /^\[Fehler\] Erste Zeile/);
  assert.equal(u.searchParams.get('labels'), 'feedback,Fehler');
  assert.ok(u.searchParams.get('body').length <= 2000);
  assert.match(u.searchParams.get('body'), /Karsten/);
});

test('normalizeEndpoint: Adresse ohne https:// wird ergänzt', () => {
  assert.equal(normalizeEndpoint('radkreis-feedback.kmorisse.workers.dev'), 'https://radkreis-feedback.kmorisse.workers.dev');
  assert.equal(normalizeEndpoint(' https://x.workers.dev '), 'https://x.workers.dev');
  assert.equal(normalizeEndpoint(''), '');
});
