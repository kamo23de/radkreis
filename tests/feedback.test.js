// Tests für das Feedback: Relay-Dienst (feedback-worker) und Ersatz-Link – ausführen mit: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import W from '../feedback-worker/worker.js';
import { feedbackIssueUrl } from '../js/core.js';

const ORIGIN = 'https://kamo23de.github.io';
const ENV = { GITHUB_TOKEN: 'geheim', GITHUB_REPO: 'kamo23de/radkreis', ALLOWED_ORIGINS: ORIGIN };
const req = (body, { method = 'POST', origin = ORIGIN } = {}) => new Request('https://feedback.example/', {
  method, headers: { 'Content-Type': 'application/json', Origin: origin }, body: method === 'POST' ? JSON.stringify(body) : undefined
});
const good = { category: 'bug', message: 'Die Route nach Potsdam wird nicht berechnet.', name: 'Karsten', context: { Browser: 'Safari' } };

// GitHub-API simulieren und Aufrufe mitschreiben
function mockGitHub(responder) {
  const calls = [], orig = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return responder(calls.length); };
  return { calls, restore: () => { globalThis.fetch = orig; } };
}
const created = (n = 12) => new Response(JSON.stringify({ number: n, html_url: `https://github.com/kamo23de/radkreis/issues/${n}` }), { status: 201 });

test('validate: Kategorie, Mindestlänge, Bereinigung', () => {
  assert.equal(W.validate({ ...good, category: 'spam' }).ok, false);
  assert.equal(W.validate({ ...good, message: '  kurz  ' }).ok, false);
  assert.equal(W.validate({ ...good, message: 'x'.repeat(4001) }).ok, false);
  const v = W.validate({ ...good, name: '  Karl\u0007   Heinz  ', message: 'Zeile 1\r\nZeile 2 ist lang genug' });
  assert.equal(v.ok, true);
  assert.equal(v.data.name, 'Karl Heinz');
  assert.equal(v.data.message, 'Zeile 1\nZeile 2 ist lang genug');
  const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, 'v']));
  assert.equal(Object.keys(W.validate({ ...good, context: many }).data.context).length, 20);
});

test('buildIssue: Titel, Labels, Name, keine @-Erwähnungen', () => {
  const i = W.buildIssue(W.validate({ ...good, message: 'Hallo @kamo23de, siehe #3 – die Karte bleibt grau beim Start auf dem iPhone im Hochformat' }).data);
  assert.match(i.title, /^\[Fehler\] Hallo/);
  assert.ok(i.title.length <= 80);
  assert.deepEqual(i.labels, ['feedback', 'Fehler']);
  assert.ok(!/@kamo23de/.test(i.body), 'Erwähnung muss entschärft sein');
  assert.ok(!/(^|\s)#3/.test(i.body), 'Issue-Verweis muss entschärft sein');
  assert.match(i.body, /Karsten _\(Name nicht überprüft\)_/);
  assert.match(i.body, /Technische Angaben/);
  const anon = W.buildIssue(W.validate({ category: 'idea', message: 'Bitte eine Karte für Höhenlinien', name: '' }).data);
  assert.match(anon.body, /_anonym_/);
  assert.deepEqual(anon.labels, ['feedback', 'Verbesserung']);
  assert.ok(!/Technische Angaben/.test(anon.body));
});

test('handle: CORS-Vorabanfrage und fremde Herkunft', async () => {
  const pre = await W.handle(req(null, { method: 'OPTIONS' }), ENV);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  const bad = await W.handle(req(good, { origin: 'https://boese.example' }), ENV);
  assert.equal(bad.status, 403);
});

test('handle: legt Issue mit Token und Labels an', async () => {
  const gh = mockGitHub(() => created(12));
  try {
    const res = await W.handle(req(good), ENV);
    assert.equal(res.status, 201);
    assert.deepEqual(await res.json(), { ok: true, number: 12, url: 'https://github.com/kamo23de/radkreis/issues/12' });
    assert.equal(gh.calls.length, 1);
    assert.equal(gh.calls[0].url, 'https://api.github.com/repos/kamo23de/radkreis/issues');
    assert.equal(gh.calls[0].init.headers.Authorization, 'Bearer geheim');
    assert.deepEqual(gh.calls[0].body.labels, ['feedback', 'Fehler']);
  } finally { gh.restore(); }
});

test('handle: ohne Label-Recht wird das Issue ohne Labels angelegt', async () => {
  const gh = mockGitHub(n => n === 1 ? new Response('{}', { status: 422 }) : created(13));
  try {
    const res = await W.handle(req(good), ENV);
    assert.equal(res.status, 201);
    assert.equal(gh.calls.length, 2);
    assert.equal(gh.calls[1].body.labels, undefined);
  } finally { gh.restore(); }
});

test('handle: Honeypot, ungültige Eingabe, Rate-Limit, fehlende Einrichtung, GitHub-Fehler', async () => {
  const gh = mockGitHub(() => new Response('{}', { status: 401 }));
  try {
    const bot = await W.handle(req({ ...good, website: 'http://spam' }), ENV);
    assert.equal(bot.status, 200); assert.equal(gh.calls.length, 0, 'Bots erzeugen kein Issue');
    assert.equal((await W.handle(req({ ...good, message: 'zu kurz' }), ENV)).status, 400);
    const limited = await W.handle(req(good), { ...ENV, FEEDBACK_LIMITER: { limit: async () => ({ success: false }) } });
    assert.equal(limited.status, 429);
    assert.equal((await W.handle(req(good), { ...ENV, GITHUB_TOKEN: '' })).status, 503);
    const fail = await W.handle(req(good), ENV);
    assert.equal(fail.status, 502);
    assert.match((await fail.json()).error, /Token ungültig/);
  } finally { gh.restore(); }
});

test('feedbackIssueUrl: vorausgefülltes GitHub-Issue als Ersatzweg', () => {
  const u = new URL(feedbackIssueUrl('kamo23de/radkreis', { ...good, message: 'Erste Zeile\nmehr Text '.repeat(1000) }, 2000));
  assert.equal(u.origin + u.pathname, 'https://github.com/kamo23de/radkreis/issues/new');
  assert.match(u.searchParams.get('title'), /^\[Fehler\] Erste Zeile/);
  assert.equal(u.searchParams.get('labels'), 'feedback,Fehler');
  assert.ok(u.searchParams.get('body').length <= 2000);
  assert.match(u.searchParams.get('body'), /Karsten/);
});
