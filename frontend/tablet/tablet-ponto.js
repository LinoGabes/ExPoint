const API = 'http://localhost:55000/api';

const token = sessionStorage.getItem('tablet_token');
const user  = JSON.parse(sessionStorage.getItem('tablet_user') || 'null');
if (!token || !user) { window.location.href = 'tablet-login.html'; }

let selectedType = null;
let mediaStream  = null;
let todayRecs    = [];

const TYPES = [
  { key:'entrada',        label:'Entrada',        emoji:'🟢', color:'#10b981', bg:'rgba(16,185,129,0.13)', border:'rgba(16,185,129,0.45)' },
  { key:'saida_almoco',   label:'Saída Almoço',   emoji:'🟡', color:'#f59e0b', bg:'rgba(245,158,11,0.13)',  border:'rgba(245,158,11,0.45)'  },
  { key:'retorno_almoco', label:'Retorno Almoço', emoji:'🔵', color:'#3b82f6', bg:'rgba(59,130,246,0.13)',  border:'rgba(59,130,246,0.45)'  },
  { key:'saida',          label:'Saída',          emoji:'🔴', color:'#f43f5e', bg:'rgba(244,63,94,0.13)',   border:'rgba(244,63,94,0.45)'   },
];

async function callApi(path, method='GET', body=null) {
  const opts = { method, headers:{ 'Content-Type':'application/json','Authorization':'Bearer '+token } };
  if (body) opts.body = JSON.stringify(body);
  const r = await fetch(API+path, opts);
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || 'Erro na requisição');
  return d;
}

function tick() {
  // Anexo IX §3 — relógio deve exibir horas, minutos E segundos no momento da marcação
  const t = new Date().toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',second:'2-digit'});
  const d = new Date().toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo',weekday:'long',day:'2-digit',month:'long'});
  document.getElementById('clock-big').textContent  = t;
  document.getElementById('clock-bar').textContent  = t;
  document.getElementById('clock-date').textContent = d.charAt(0).toUpperCase()+d.slice(1)+' · Horário de Brasília';
}
tick(); setInterval(tick, 1000);

document.getElementById('g-name').textContent = 'Olá, '+user.name.split(' ').slice(0,2).join(' ')+'!';
document.getElementById('g-dept').textContent = [user.department, user.matricula?'Mat. '+user.matricula:null].filter(Boolean).join(' · ');

async function loadToday() {
  try { const data = await callApi('/records/today'); todayRecs = data.todayRecords||[]; }
  catch(e) { console.warn(e.message); }
  renderGrid();
}

function renderGrid() {
  document.getElementById('type-grid').innerHTML = TYPES.map(t => {
    const rec  = todayRecs.find(r => r.type === t.key);
    const done = !!rec;
    const hora = done ? (rec.recorded_at_brasilia||'').split(' ')[1]?.slice(0,5) : '';
    return `
      <button class="type-btn"
        style="background:${t.bg}; border-color:${done?t.border:'rgba(255,255,255,0.08)'};"
        ${done?'disabled':`onclick="selectType('${t.key}')"`}>
        <span class="tb-emoji">${t.emoji}</span>
        <span class="tb-label" style="color:${done?t.color:'#fff'}">${t.label}</span>
        ${done?`<span class="tb-done" style="color:${t.color}">${hora} ✓</span>`:''}
      </button>`;
  }).join('');
}

async function selectType(type) {
  selectedType = type;
  const t = TYPES.find(x => x.key === type);
  document.getElementById('selfie-title').textContent = `📸 Selfie para: ${t?.label}`;
  showScreen('camera');
  await initCamera();
}

function showScreen(name) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById('s-'+name).classList.add('active');
}

async function initCamera() {
  const errEl = document.getElementById('cam-err');
  errEl.classList.remove('show');
  resetCameraUI();
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      video:{ facingMode:'user', width:{ideal:640}, height:{ideal:480} }, audio:false
    });
    document.getElementById('video').srcObject = mediaStream;
  } catch {
    errEl.textContent = '⚠️ Câmera indisponível. Você pode confirmar o ponto sem foto.';
    errEl.classList.add('show');
    document.getElementById('btn-shoot').textContent = 'Confirmar sem foto';
    document.getElementById('btn-shoot').onclick = () => confirmPonto(true);
  }
}

function resetCameraUI() {
  // Guard defensivo: aguarda elementos existirem (podem não estar no DOM
  // se o HTML ainda não renderizou a tela de câmera)
  const $ = id => document.getElementById(id);
  const set = (id, prop, val) => { const el = $(id); if (el) el[prop] = val; };
  const css = (id, prop, val) => { const el = $(id); if (el) el.style[prop] = val; };

  css('cam-outer',     'display', 'block');
  css('preview-outer', 'display', 'none');
  css('btn-shoot',     'display', 'flex');
  set('btn-shoot',     'textContent', 'Tirar Foto');
  set('btn-shoot',     'onclick', takeSelfie);
  css('btn-retake',    'display', 'none');
  css('btn-confirm',   'display', 'none');
  css('ico-shoot',     'display', 'inline');
  css('spin-shoot',    'display', 'none');
}

function stopCamera() {
  if (mediaStream) { mediaStream.getTracks().forEach(t => t.stop()); mediaStream = null; }
}

function takeSelfie() {
  const video  = document.getElementById('video');
  const canvas = document.getElementById('canvas');
  canvas.width  = video.videoWidth  || 640;
  canvas.height = video.videoHeight || 480;
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.translate(canvas.width, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(video, 0, 0);
  ctx.restore();
  canvas.toBlob(blob => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    document.getElementById('preview-img').src = url;
    document.getElementById('cam-outer').style.display     = 'none';
    document.getElementById('preview-outer').style.display = 'block';
    document.getElementById('btn-shoot').style.display     = 'none';
    document.getElementById('btn-retake').style.display    = 'flex';
    document.getElementById('btn-confirm').style.display   = 'flex';
  }, 'image/jpeg', 0.88);
}

function retakeSelfie() {
  resetCameraUI();
  document.getElementById('cam-outer').style.display     = 'block';
  document.getElementById('preview-outer').style.display = 'none';
}

async function confirmPonto(skipPhoto = false) {
  const spinEl = document.getElementById('spin-confirm');
  const icoEl  = document.getElementById('ico-confirm');
  const btnEl  = document.getElementById('btn-confirm');
  const errEl  = document.getElementById('cam-err');
  btnEl.disabled=true; spinEl.style.display='block'; icoEl.style.display='none';
  errEl.classList.remove('show');
  try {
    let lat=null,lng=null,locationName=null;
    try {
      const pos = await new Promise((res,rej)=>navigator.geolocation.getCurrentPosition(res,rej,{timeout:4000}));
      lat=pos.coords.latitude; lng=pos.coords.longitude;
      try {
        const g = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=14&accept-language=pt-BR`);
        const gd = await g.json(); const a = gd.address;
        locationName=[a.neighbourhood||a.suburb,a.city||a.town||a.municipality,a.state].filter(Boolean).join(', ');
      } catch{}
    } catch{}

    await callApi('/records/clock-in','POST',{ type:selectedType, latitude:lat, longitude:lng, locationName });
    stopCamera();

    const typeInfo = TYPES.find(t => t.key === selectedType);
    const hora = new Date().toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit'});
    document.getElementById('s-name').textContent = user.name;
    document.getElementById('s-type').textContent = typeInfo?.label || selectedType;
    document.getElementById('s-type').style.cssText = `background:${typeInfo?.bg}; border:1.5px solid ${typeInfo?.border}; color:${typeInfo?.color}`;
    document.getElementById('s-time').textContent = hora;

    showScreen('success');
    startCountdown(6);
  } catch(e) {
    errEl.textContent = e.message || 'Erro ao registrar. Tente novamente.';
    errEl.classList.add('show');
    btnEl.disabled=false; spinEl.style.display='none'; icoEl.style.display='inline';
  }
}

function startCountdown(seconds) {
  const fill=document.getElementById('cd-fill');
  const label=document.getElementById('cd-text');
  let left=seconds;
  fill.style.width='100%';
  const id=setInterval(()=>{
    left--;
    fill.style.width=(left/seconds*100)+'%';
    label.textContent=`Voltando para o login em ${left}s...`;
    if(left<=0){ clearInterval(id); exitToLogin(); }
  },1000);
}

function exitToLogin() {
  stopCamera();
  sessionStorage.removeItem('tablet_token');
  sessionStorage.removeItem('tablet_user');
  window.location.href='tablet-login.html';
}

loadToday();