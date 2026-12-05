// Radrouten-Radar – Feedback-Relay (Cloudflare Worker)
//
// Nimmt Feedback aus der App entgegen und legt daraus ein GitHub-Issue an.
// Der GitHub-Token liegt nur hier als Secret (GITHUB_TOKEN) – nie in der App, denn deren Code ist öffentlich.
// Nutzer brauchen dadurch kein GitHub-Konto; sie können freiwillig einen Namen angeben.
//
// Einstellungen (Cloudflare → Worker → Settings → Variables and Secrets):
//   GITHUB_TOKEN     Secret  – Fine-grained Token, nur Repository „radkreis“, Recht „Issues: Read and write“
//   GITHUB_REPO      Text    – z. B. kamo23de/radkreis
//   ALLOWED_ORIGINS  Text    – erlaubte Herkunft(en), kommagetrennt, z. B. https://kamo23de.github.io
// Optional (nur per wrangler.toml): Rate-Limit-Binding FEEDBACK_LIMITER

const CATEGORIES = {
  bug:     { label: 'Fehler',       emoji: '🐞' },
  idea:    { label: 'Verbesserung', emoji: '💡' },
  general: { label: 'Allgemein',    emoji: '💬' }
};
const LIMITS = { minMessage: 10, maxMessage: 4000, maxName: 80, maxContextKeys: 20, maxContextValue: 300 };

const clean = s => String(s ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
// @-Erwähnungen und #-Verweise entschärfen, damit Feedback niemanden auf GitHub benachrichtigt oder verlinkt
const defuse = s => s.replace(/@/g, '@​').replace(/(^|\s)#(\d)/g, '$1#​$2');
const oneLine = s => s.replace(/\s+/g, ' ').trim();

/** Prüft und bereinigt die Eingabe. Gibt {ok:true, data} oder {ok:false, error} zurück. */
function validate(input) {
  if (!input || typeof input !== 'object') return { ok: false, error: 'Ungültige Anfrage.' };
  const category = String(input.category || '');
  if (!CATEGORIES[category]) return { ok: false, error: 'Unbekannte Kategorie.' };
  const message = clean(input.message);
  if (message.length < LIMITS.minMessage) return { ok: false, error: `Bitte mindestens ${LIMITS.minMessage} Zeichen schreiben.` };
  if (message.length > LIMITS.maxMessage) return { ok: false, error: `Bitte höchstens ${LIMITS.maxMessage} Zeichen schreiben.` };
  const name = oneLine(clean(input.name)).slice(0, LIMITS.maxName);
  const context = {};
  if (input.context && typeof input.context === 'object') {
    for (const [k, v] of Object.entries(input.context).slice(0, LIMITS.maxContextKeys)) {
      const key = oneLine(clean(k)).slice(0, 40), val = oneLine(clean(v)).slice(0, LIMITS.maxContextValue);
      if (key && val) context[key] = val;
    }
  }
  return { ok: true, data: { category, message, name, context } };
}

/** Baut Titel, Text und Labels des Issues aus geprüften Daten. */
function buildIssue({ category, message, name, context }) {
  const cat = CATEGORIES[category];
  const first = oneLine(message.split('\n').find(l => l.trim()) || message);
  const title = `[${cat.label}] ${first.length > 70 ? first.slice(0, 69).trimEnd() + '…' : first}`;
  const who = name ? `${defuse(name.replace(/[*_`[\]<>|]/g, ''))} _(Name nicht überprüft)_` : '_anonym_';
  const ctxRows = Object.entries(context || {}).map(([k, v]) => `| ${defuse(k).replace(/\|/g, '/')} | ${defuse(v).replace(/\|/g, '/')} |`);
  const body = [
    `**Kategorie:** ${cat.emoji} ${cat.label}`,
    `**Von:** ${who}`,
    '',
    '---',
    '',
    defuse(message),
    '',
    ...(ctxRows.length ? ['<details><summary>Technische Angaben</summary>', '', '| | |', '|---|---|', ...ctxRows, '', '</details>', ''] : []),
    '_Eingereicht über das Feedback-Formular im Radrouten-Radar._'
  ].join('\n');
  return { title: defuse(title), body, labels: ['feedback', cat.label] };
}

function corsHeaders(origin, allowed) {
  return {
    'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : (allowed[0] || 'null'),
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}
const json = (obj, status, headers) => new Response(JSON.stringify(obj), { status, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } });

async function createIssue(env, issue) {
  const send = payload => fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/issues`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${env.GITHUB_TOKEN}`,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'radrouten-radar-feedback',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });
  let res = await send(issue);
  // Falls Labels nicht gesetzt werden dürfen/können: Issue ohne Labels anlegen statt Feedback zu verlieren
  if (res.status === 403 || res.status === 422) res = await send({ title: issue.title, body: issue.body });
  return res;
}

async function handle(request, env) {
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const origin = request.headers.get('Origin') || '';
  const cors = corsHeaders(origin, allowed);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return json({ error: 'Nur POST erlaubt.' }, 405, cors);
  if (!allowed.includes(origin)) return json({ error: 'Diese Herkunft ist nicht erlaubt.' }, 403, cors);
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) return json({ error: 'Feedback-Dienst ist nicht eingerichtet.' }, 503, cors);

  if (env.FEEDBACK_LIMITER) {   // optional: max. einige Einsendungen pro Minute und IP
    const ip = request.headers.get('CF-Connecting-IP') || 'unbekannt';
    const { success } = await env.FEEDBACK_LIMITER.limit({ key: ip });
    if (!success) return json({ error: 'Zu viele Einsendungen in kurzer Zeit – bitte in einer Minute erneut versuchen.' }, 429, cors);
  }

  let input;
  try { input = await request.json(); } catch { return json({ error: 'Ungültige Anfrage.' }, 400, cors); }
  // Honeypot: ein für Menschen unsichtbares Feld; Bots füllen es aus → still verwerfen
  if (input && input.website) return json({ ok: true }, 200, cors);
  const v = validate(input);
  if (!v.ok) return json({ error: v.error }, 400, cors);

  const res = await createIssue(env, buildIssue(v.data));
  if (!res.ok) {
    const detail = res.status === 401 ? 'Token ungültig oder abgelaufen' : res.status === 404 ? 'Repository nicht gefunden oder kein Zugriff' : `GitHub antwortete mit ${res.status}`;
    return json({ error: `Feedback konnte nicht gespeichert werden (${detail}).` }, 502, cors);
  }
  const created = await res.json();
  return json({ ok: true, number: created.number, url: created.html_url }, 201, cors);
}

// Nur der Standard-Export: Cloudflare nutzt fetch(); die übrigen Einträge sind für die Tests da.
export default {
  CATEGORIES, LIMITS, validate, buildIssue, handle,
  async fetch(request, env) {
    try { return await handle(request, env); }
    catch { return new Response(JSON.stringify({ error: 'Interner Fehler im Feedback-Dienst.' }), { status: 500, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' } }); }
  }
};
