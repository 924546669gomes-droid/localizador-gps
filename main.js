import './style.css';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { initializeApp } from 'firebase/app';
import { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, onAuthStateChanged, signOut } from 'firebase/auth';
import { getFirestore, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc, collection, query, where, onSnapshot, getDocs, serverTimestamp } from 'firebase/firestore';
import { Geolocation } from '@capacitor/geolocation';
import { cfg } from './firebase-config.js';

const auth = getAuth(initializeApp(cfg)), db = getFirestore();
const $ = id => document.getElementById(id);
const norm = p => p.replace(/\D/g, '');
let me, unsubs = [], watchId = null, sharing = new Set(), follow = null, map, marker, circle, lastGeo = 0, histDone = new Set(), notes = [];

// ---------- UI ----------
document.querySelectorAll('nav button').forEach(b => b.onclick = () => tab(b.dataset.t));
function tab(t) {
  document.querySelectorAll('main .pg').forEach(p => p.classList.toggle('on', p.id === t));
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  if (t === 'map') { initMap(); setTimeout(() => map.invalidateSize(), 50); }
  if (t === 'hist') loadHist(); if (t === 'cfg') loadBlocked();
}
function note(t) { notes.unshift({ t, d: new Date().toLocaleTimeString('pt', { hour: '2-digit', minute: '2-digit' }) }); $('nl').innerHTML = notes.map(n => `<div class="card row"><span>${esc(n.t)}</span><span class="mut">${n.d}</span></div>`).join(''); }
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- Conta ----------
const email = p => norm(p) + '@localizador.app';
$('bReg').onclick = async () => {
  try {
    const name = $('nm').value.trim(), ph = norm($('tl').value);
    if (!name || ph.length < 9) return $('err').textContent = 'Preencha o nome e um telefone válido.';
    const c = await createUserWithEmailAndPassword(auth, email(ph), $('pw').value);
    await setDoc(doc(db, 'users', c.user.uid), { name, phone: ph });
    await setDoc(doc(db, 'phones', ph), { uid: c.user.uid });
  } catch (e) { $('err').textContent = e.message; }
};
$('bLog').onclick = () => signInWithEmailAndPassword(auth, email($('tl').value), $('pw').value).catch(e => $('err').textContent = e.message);
$('bOut').onclick = () => signOut(auth);

onAuthStateChanged(auth, async u => {
  unsubs.forEach(f => f()); unsubs = []; stopWatch();
  $('auth').classList.toggle('on', !u); $('app').hidden = !u;
  if (!u) return;
  me = { uid: u.uid, ...(await getDoc(doc(db, 'users', u.uid))).data() };
  $('hi').textContent = 'Olá, ' + me.name.split(' ')[0]; $('me').innerHTML = `<b>${esc(me.name)}</b><div class="mut">${esc(me.phone)}</div>`;
  listen();
});

// ---------- Pedidos ----------
$('bAsk').onclick = async () => {
  const ph = norm($('q').value), m = $('qm');
  const p = await getDoc(doc(db, 'phones', ph));
  if (!p.exists()) return m.textContent = 'Número não registado.';
  if (p.data().uid === me.uid) return m.textContent = 'Esse é o seu número.';
  const u = (await getDoc(doc(db, 'users', p.data().uid))).data();
  try {
    await addDoc(collection(db, 'requests'), { from: me.uid, fromName: me.name, to: p.data().uid, toName: u.name, status: 'pending', ts: serverTimestamp() });
    m.textContent = 'Pedido enviado a ' + u.name; note('Pedido enviado a ' + u.name);
  } catch { m.textContent = 'Não foi possível enviar o pedido.'; }
};
const setStatus = (id, status) => updateDoc(doc(db, 'requests', id), { status });
const LBL = { pending: 'Pendente', accepted: 'Ativo', declined: 'Recusado', stopped: 'Terminado' };

function listen() {
  // Pedidos recebidos (sou eu quem partilha)
  unsubs.push(onSnapshot(query(collection(db, 'requests'), where('to', '==', me.uid)), s => {
    s.docChanges().forEach(c => { if (c.type === 'added' && c.doc.data().status === 'pending') note(c.doc.data().fromName + ' pediu a sua localização'); });
    sharing = new Set(s.docs.filter(d => d.data().status === 'accepted').map(d => d.id));
    $('inc').innerHTML = s.docs.map(d => { const r = d.data(); return `<div class="card row"><div><b>${esc(r.fromName)}</b><div class="mut">${LBL[r.status]}</div></div><div>` +
      (r.status === 'pending' ? `<button class="s" data-a="${d.id}">Aceitar</button> <button class="s g" data-d="${d.id}">Recusar</button>` :
       r.status === 'accepted' ? `<button class="s r" data-x="${d.id}">Parar</button>` : '') +
      (r.status !== 'stopped' ? ` <button class="s g" data-b="${r.from}|${d.id}">Bloquear</button>` : '') + `</div></div>`; }).join('') || '<p class="mut">Sem pedidos.</p>';
    $('inc').querySelectorAll('[data-a]').forEach(b => b.onclick = () => setStatus(b.dataset.a, 'accepted'));
    $('inc').querySelectorAll('[data-d]').forEach(b => b.onclick = () => setStatus(b.dataset.d, 'declined'));
    $('inc').querySelectorAll('[data-x]').forEach(b => b.onclick = () => setStatus(b.dataset.x, 'stopped'));
    $('inc').querySelectorAll('[data-b]').forEach(b => b.onclick = async () => { const [u, r] = b.dataset.b.split('|'); await setDoc(doc(db, 'users', me.uid, 'blocked', u), { ts: Date.now() }); setStatus(r, 'stopped'); });
    sharing.size ? startWatch() : stopWatch();
  }));
  // Os meus pedidos (sou eu quem vê)
  unsubs.push(onSnapshot(query(collection(db, 'requests'), where('from', '==', me.uid)), s => {
    s.docChanges().forEach(c => { if (c.type === 'modified') { const r = c.doc.data(); note(r.status === 'accepted' ? r.toName + ' aceitou o pedido ✅' : r.status === 'declined' ? r.toName + ' recusou o pedido' : r.toName + ' terminou a partilha'); } });
    $('out').innerHTML = s.docs.map(d => { const r = d.data(); return `<div class="card row"><div><b>${esc(r.toName)}</b><div class="mut">${LBL[r.status]}</div></div>` +
      (r.status === 'accepted' ? `<button class="s" data-v="${d.id}|${esc(r.toName)}">Ver mapa</button>` : '') + `</div>`; }).join('') || '<p class="mut">Ainda não pediu nenhuma localização.</p>';
    $('out').querySelectorAll('[data-v]').forEach(b => b.onclick = () => { const [id, n] = b.dataset.v.split('|'); view(id, n); });
  }));
}

// ---------- GPS (quem partilha) ----------
async function startWatch() {
  if (watchId) return;
  const p = await Geolocation.requestPermissions(); if (p.location === 'denied') return note('Permissão de localização negada');
  watchId = await Geolocation.watchPosition({ enableHighAccuracy: true }, pos => {
    if (!pos) return; const { latitude: lat, longitude: lng, accuracy: acc } = pos.coords;
    sharing.forEach(id => setDoc(doc(db, 'locations', id), { lat, lng, acc, ts: Date.now() }).catch(() => { }));
  });
}
function stopWatch() { if (watchId) { Geolocation.clearWatch({ id: watchId }); watchId = null; } }

// ---------- Mapa (quem vê) ----------
function initMap() {
  if (map) return;
  map = L.map('mapEl').setView([-8.839, 13.289], 13);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
}
function view(id, name) {
  tab('map'); follow && follow(); histDone.delete(id);
  follow = onSnapshot(doc(db, 'locations', id), async s => {
    if (!s.exists()) return; const { lat, lng, acc } = s.data(), ll = [lat, lng];
    marker ? marker.setLatLng(ll) : marker = L.circleMarker(ll, { radius: 9, color: '#fff', weight: 3, fillColor: '#2563eb', fillOpacity: 1 }).addTo(map);
    circle ? circle.setLatLng(ll).setRadius(acc) : circle = L.circle(ll, { radius: acc, weight: 0, fillOpacity: .15 }).addTo(map);
    map.setView(ll, Math.max(map.getZoom(), 17));
    let a = {}; if (Date.now() - lastGeo > 15000) { lastGeo = Date.now(); a = await addr(lat, lng); }
    if (a.rua || a.bairro) $('addr').innerHTML = `<b>${esc(name)}</b><br>🌍 ${esc(a.pais)} · ${esc(a.prov)}<br>🏙️ ${esc(a.mun)} · ${esc(a.bairro)}<br>🛣️ ${esc(a.rua)}<div class="mut">${lat.toFixed(5)}, ${lng.toFixed(5)} · ±${Math.round(acc)} m</div>`;
    if (!histDone.has(id)) { histDone.add(id); addDoc(collection(db, 'users', me.uid, 'history'), { name, lat, lng, rua: a.rua || '', bairro: a.bairro || '', ts: Date.now() }); }
  });
}
async function addr(lat, lon) {
  try { const a = (await (await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&accept-language=pt&lat=${lat}&lon=${lon}`)).json()).address || {};
    return { pais: a.country, prov: a.state, mun: a.county || a.city || a.town, bairro: a.suburb || a.neighbourhood, rua: a.road }; } catch { return {}; }
}

// ---------- Histórico e bloqueios ----------
async function loadHist() {
  const s = await getDocs(collection(db, 'users', me.uid, 'history'));
  $('hl').innerHTML = s.docs.map(d => d.data()).sort((a, b) => b.ts - a.ts).map(h => `<div class="card"><b>${esc(h.name)}</b><div class="mut">${esc(h.rua)} ${esc(h.bairro)}</div><div class="mut">${new Date(h.ts).toLocaleString('pt')} · ${h.lat.toFixed(4)}, ${h.lng.toFixed(4)}</div></div>`).join('') || '<p class="mut">Sem histórico.</p>';
}
$('bDelH').onclick = async () => { const s = await getDocs(collection(db, 'users', me.uid, 'history')); await Promise.all(s.docs.map(d => deleteDoc(d.ref))); loadHist(); };
async function loadBlocked() {
  const s = await getDocs(collection(db, 'users', me.uid, 'blocked'));
  $('bl').innerHTML = (await Promise.all(s.docs.map(async d => `<div class="card row"><span>${esc((await getDoc(doc(db, 'users', d.id))).data()?.name)}</span><button class="s g" data-u="${d.id}">Desbloquear</button></div>`))).join('') || '<p class="mut">Nenhum.</p>';
  $('bl').querySelectorAll('[data-u]').forEach(b => b.onclick = async () => { await deleteDoc(doc(db, 'users', me.uid, 'blocked', b.dataset.u)); loadBlocked(); });
}
