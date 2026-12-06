// Radrouten-Radar – Modul „feedback“: Feedback-Formular → GitHub-Issue.
// Versand über den Feedback-Dienst (Cloudflare Worker, Ordner feedback-worker) – Nutzer brauchen kein GitHub-Konto.
// Ist der Dienst nicht eingerichtet oder nicht erreichbar, gibt es zwei Ersatzwege: GitHub mit eigenem Konto oder Text kopieren.
import { FEEDBACK_ENDPOINT, GITHUB_REPO } from './config.js';
import { FEEDBACK_CATEGORIES, feedbackIssueUrl, normalizeEndpoint } from './core.js';
import { state } from './state.js';
import { $, esc } from './util.js';
import { profileName } from './routing.js';
import { maxDurationH, wxInfo } from './weather.js';
import { paceModel } from './pace.js';
import { closeModal } from './export.js';
import { toast } from './targets.js';
import { isPhone } from './phone.js';

const CATS=[
  {key:'bug',     icon:'🐞', hint:'Was ist passiert? Was hättest du erwartet? Wie lässt es sich nachstellen?'},
  {key:'idea',    icon:'💡', hint:'Was würde dir die Planung erleichtern?'},
  {key:'general', icon:'💬', hint:'Lob, Fragen, Eindrücke …'}
];
const MIN=10, MAX=4000;
const ENDPOINT=normalizeEndpoint(FEEDBACK_ENDPOINT);
let draft={category:'bug', message:'', name:'', withContext:true};   // bleibt erhalten, wenn das Formular geschlossen wird
try{ const n=localStorage.getItem('rr-feedback-name'); if(n) draft.name=n; }catch{}

// Technische Angaben – bewusst ohne Koordinaten und Ortsnamen
function techContext(){
  const ok=state.routes.filter(r=>r.status==='ok').length, err=state.routes.filter(r=>r.status==='error'), busy=state.routes.filter(r=>r.status==='loading').length;
  const standalone=navigator.standalone||matchMedia('(display-mode: standalone)').matches;
  const errs=[...new Set(err.map(r=>String(r.error||'').slice(0,90)))].slice(0,3).join(' · ');
  const T=maxDurationH();
  return {
    'Seite': location.origin+location.pathname,
    'Layout': `${isPhone()?'iPhone':'iPad/Desktop'} · ${innerWidth}×${innerHeight} px · DPR ${devicePixelRatio||1}${standalone?' · als App installiert':''}`,
    'Browser': navigator.userAgent,
    'Routing': `${profileName()} · Server ${$('server').value} · Radius ${state.radiusKm} km`,
    'Routen': `${state.routes.length} Ziele (${ok} ok, ${err.length} Fehler, ${busy} in Arbeit) · Rückweg ${$('retDefault').value}`,
    'Zeitplan': `Tempo-Modell ${paceModel()} · Ø ${$('speed').value} km/h · max. Dauer ${T?T+' h':'–'}`,
    'Wetter': `${$('wxMode').value} · Status ${wxInfo.state}${wxInfo.msg?': '+wxInfo.msg:''}`,
    ...(errs?{'Fehlermeldungen':errs}:{})
  };
}
const payload=()=>({category:draft.category, message:draft.message.trim(), name:draft.name.trim(), context:draft.withContext?techContext():{}});

export function openFeedback(){
  const ctxList=Object.entries(techContext()).map(([k,v])=>`<li><b>${esc(k)}:</b> ${esc(v)}</li>`).join('');
  $('modalBox').innerHTML=`
    <h3>💬 Feedback</h3>
    <div class="sub">Fehler gefunden oder eine Idee? Dein Feedback landet direkt beim Entwickler – ein GitHub-Konto brauchst du nicht.</div>
    <div class="fb-cats" role="radiogroup" aria-label="Kategorie">
      ${CATS.map(c=>`<label class="fb-cat${draft.category===c.key?' on':''}"><input type="radio" name="fbCat" value="${c.key}" ${draft.category===c.key?'checked':''}> ${c.icon} ${FEEDBACK_CATEGORIES[c.key]}</label>`).join('')}
    </div>
    <label for="fbMsg">Deine Nachricht</label>
    <textarea id="fbMsg" rows="6" maxlength="${MAX}" placeholder="${esc(CATS.find(c=>c.key===draft.category).hint)}">${esc(draft.message)}</textarea>
    <div class="fb-count" id="fbCount"></div>
    <label for="fbName">Dein Name <span style="font-weight:400">(optional)</span></label>
    <input type="text" id="fbName" maxlength="80" autocomplete="name" placeholder="z. B. Vorname oder Spitzname" value="${esc(draft.name)}">
    <input type="text" id="fbWebsite" name="website" tabindex="-1" autocomplete="off" aria-hidden="true" class="fb-hp">
    <label class="inline" style="margin-top:10px"><input type="checkbox" id="fbCtx" ${draft.withContext?'checked':''}> Technische Angaben mitsenden</label>
    <details class="fb-ctx"><summary>Was wird mitgesendet?</summary><ul>${ctxList}</ul><div class="hint">Keine Standorte, Ortsnamen oder Koordinaten.</div></details>
    <div class="fb-status" id="fbStatus" role="status" aria-live="polite"></div>
    <div class="btns fb-btns">
      <button class="primary" id="fbSend">Feedback senden</button>
      <button id="fbCancel">Abbrechen</button>
    </div>
    <div class="note">Feedback wird als <b>öffentlich sichtbares Issue</b> auf GitHub (${esc(GITHUB_REPO)}) gespeichert. Bitte keine E-Mail-Adressen, Telefonnummern oder andere persönliche Daten eintragen. Der Name erscheint so, wie du ihn eingibst.</div>`;
  $('modal').classList.add('on');
  const msg=$('fbMsg'), cnt=$('fbCount');
  const upd=()=>{ draft.message=msg.value; const n=msg.value.trim().length;
    cnt.textContent=n<MIN?`noch ${MIN-n} Zeichen`:`${n} / ${MAX}`; cnt.classList.toggle('warn',n<MIN); $('fbSend').disabled=n<MIN; };
  msg.addEventListener('input',upd); upd();
  document.querySelectorAll('input[name=fbCat]').forEach(rb=>rb.onchange=()=>{
    draft.category=rb.value;
    document.querySelectorAll('.fb-cat').forEach(l=>l.classList.toggle('on',l.querySelector('input').checked));
    msg.placeholder=CATS.find(c=>c.key===rb.value).hint;
  });
  $('fbName').oninput=e=>{ draft.name=e.target.value; };
  $('fbCtx').onchange=e=>{ draft.withContext=e.target.checked; };
  $('fbCancel').onclick=closeModal;
  $('fbSend').onclick=send;
  setTimeout(()=>msg.focus(),50);
}

function setStatus(html,cls=''){ const s=$('fbStatus'); s.className='fb-status '+cls; s.innerHTML=html; }

async function send(){
  if($('fbWebsite').value) { closeModal(); return; }   // Honeypot (nur für Bots sichtbar)
  const p=payload(); if(p.message.length<MIN) return;
  try{ if(p.name) localStorage.setItem('rr-feedback-name',p.name); }catch{}
  if(!ENDPOINT){ fallback('Der Feedback-Dienst ist noch nicht eingerichtet.'); return; }
  const btn=$('fbSend'); btn.disabled=true; btn.innerHTML='<span class="spin"></span> wird gesendet …'; setStatus('');
  const ctrl=new AbortController(), tm=setTimeout(()=>ctrl.abort(),20000);
  try{
    const res=await fetch(ENDPOINT,{method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({...p, website:''}), signal:ctrl.signal});
    const j=await res.json().catch(()=>({}));
    if(!res.ok||!j.ok) throw new Error(j.error||`Fehler ${res.status}`);
    draft.message='';
    done(j);
  }catch(e){
    fallback(e.name==='AbortError'?'Der Feedback-Dienst hat nicht rechtzeitig geantwortet.':/Failed to fetch|NetworkError|Load failed/i.test(e.message)?'Keine Verbindung zum Feedback-Dienst.':e.message);
  }finally{ clearTimeout(tm); }
}

function done(j){
  $('modalBox').innerHTML=`
    <h3>Danke für dein Feedback! 🙌</h3>
    <div class="sub">Es wurde${j.number?` als Issue <b>#${j.number}</b>`:''} gespeichert.</div>
    <div class="btns">
      ${j.url?`<a class="fb-link" href="${esc(j.url)}" target="_blank" rel="noopener">Auf GitHub ansehen ↗</a>`:''}
      <button class="primary" id="fbClose">Schließen</button>
    </div>`;
  $('fbClose').onclick=closeModal;
  toast('Danke – dein Feedback ist angekommen.');
}

function fallback(reason){
  const p=payload(), url=feedbackIssueUrl(GITHUB_REPO,p);
  const text=`[${FEEDBACK_CATEGORIES[p.category]}] ${p.name?'von '+p.name+'\n':''}\n${p.message}`;
  const btn=$('fbSend'); btn.disabled=false; btn.textContent='Erneut versuchen';
  setStatus(`<b>Senden hat nicht geklappt:</b> ${esc(reason)}<br>Dein Text ist nicht verloren. Du kannst es später erneut versuchen oder einen dieser Wege nutzen:
    <div class="btns" style="margin-top:8px">
      <a class="fb-link" href="${esc(url)}" target="_blank" rel="noopener">Mit eigenem GitHub-Konto melden ↗</a>
      <button id="fbCopy">📋 Text kopieren</button>
    </div>`,'warn');
  $('fbCopy').onclick=async()=>{ try{ await navigator.clipboard.writeText(text); toast('Text kopiert.'); }catch{ toast('Kopieren nicht möglich – bitte den Text im Feld markieren und kopieren.'); } };
}

export function initFeedback(){
  ['feedbackBtn','spFeedback','setFeedback'].forEach(id=>{ const b=$(id); if(b) b.onclick=openFeedback; });
}
