/* QazCold — интерфейс мониторинга холодильного оборудования («ледяной» дизайн).
   LIVE-режим: window.QAZCOLD_API задан (сервер FastAPI). Иначе — демо-режим с localStorage. */
{
const {useEffect, useState, useRef, useCallback} = React;
const h = React.createElement;
const API = window.QAZCOLD_API || '', LIVE = !!API;
const STORE_KEY = 'qazcold-v1';

const INSIGHT = {OK:['Норма', 'NORMAL'], FORECAST:['Прогноз: выход за предел', 'WARNING'], COOLING_WEAK:['Охлаждение ослабло', 'WARNING'], ANOMALY:['Аномалия', 'WARNING'], SENSOR_STUCK:['Датчик завис', 'SENSOR_ERROR'], NO_DATA:['Мало данных', 'OFFLINE']};
const roles = {admin:'Администратор', dispatcher:'Диспетчер', observer:'Наблюдатель'};
const labels = {NORMAL:'Норма', WARNING:'Предупреждение', CRITICAL:'Критическая температура', OFFLINE:'Нет связи', SENSOR_ERROR:'Ошибка датчика'};
const short = {NORMAL:'Норма', WARNING:'Предупреждение', CRITICAL:'Критично', OFFLINE:'Нет связи', SENSOR_ERROR:'Ошибка датчика'};
const ORDER = ['NORMAL', 'WARNING', 'CRITICAL', 'OFFLINE', 'SENSOR_ERROR'];
const rank = {NORMAL:0, WARNING:1, OFFLINE:2, SENSOR_ERROR:3, CRITICAL:4};
const CITIES = ['Алматы', 'Астана', 'Шымкент'];
const PAGES = {overview:'Обзор холодильной сети', equipment:'Оборудование', alarms:'Активные аварии', stores:'Магазины', users:'Пользователи', detail:'Карточка оборудования'};
const NAV = {overview:'Обзор сети', equipment:'Оборудование', alarms:'Активные аварии', stores:'Магазины', users:'Пользователи'};
const RIGHTS = {admin:'Полный доступ: магазины, оборудование, пороги, пользователи', dispatcher:'Добавление и удаление магазинов, изменение температурных порогов', observer:'Карта, температура, аварии и история — только чтение'};

/* ---- стартовые данные демо-режима (те же, что на сервере) ---- */
const FRZ = {type:'freezer', min_temp:-24, max_temp:-18}, REF = {type:'refrigerator', min_temp:2, max_temp:6};
const SEED = {
  stores: [
    {id:1, name:'Magnum · Достык', city:'Алматы', address:'проспект Достык, 125', lat:43.2389, lng:76.945},
    {id:2, name:'Small · Есиль', city:'Астана', address:'проспект Кабанбай батыра, 21', lat:51.128, lng:71.43},
    {id:3, name:'Magnum · Тауке хана', city:'Шымкент', address:'проспект Тауке хана, 48', lat:42.315, lng:69.59}],
  equipment: [
    [1,'Морозильная камера 01',FRZ,-20.5,'NORMAL'],[1,'Холодильная витрина 02',REF,3.53,'NORMAL'],[1,'Холодильная витрина 03',REF,6.7,'WARNING'],[1,'Морозильная камера 04',FRZ,-20.5,'NORMAL'],
    [2,'Холодильная витрина 01',REF,12.8,'CRITICAL'],[2,'Холодильная витрина 02',REF,4.05,'NORMAL'],[2,'Морозильная камера 03',FRZ,null,'OFFLINE'],[2,'Холодильная витрина 04',REF,4.31,'NORMAL'],
    [3,'Холодильная витрина 01',REF,null,'SENSOR_ERROR'],[3,'Морозильная камера 02',FRZ,-20.5,'NORMAL'],[3,'Холодильная витрина 03',REF,4.7,'NORMAL'],[3,'Холодильная витрина 04',REF,4.83,'NORMAL']
  ].map(([store_id,name,t,temperature,status],i)=>({id:i+1, store_id, name, ...t, critical_margin:3, device_id:'ESP-'+String(i+1).padStart(3,'0'), sensor_id:'28-DEMO-'+String(i+1).padStart(3,'0'), temperature, status}))
};
const SEED_USERS = [{id:1,username:'admin',role:'admin'},{id:2,username:'dispatcher',role:'dispatcher'},{id:3,username:'observer',role:'observer'}];

function load(key, fallback){try{const v = JSON.parse(localStorage.getItem(key)); return v && (v.stores || Array.isArray(v)) ? v : fallback}catch{return fallback}}
function save(key, v){try{localStorage.setItem(key, JSON.stringify(v))}catch{}}
function pref(key, def){try{return localStorage.getItem(key) || def}catch{return def}}
function setPref(key, v){try{localStorage.setItem(key, v)}catch{}}

/* ---- статус: тот же алгоритм, что в оригинале ---- */
function status(e){
  if(['OFFLINE','SENSOR_ERROR'].includes(e.status)) return e.status;
  if(e.temperature === null || e.temperature === undefined) return 'OFFLINE';
  const d = Math.max(e.min_temp - e.temperature, e.temperature - e.max_temp, 0);
  return d === 0 ? 'NORMAL' : d >= e.critical_margin ? 'CRITICAL' : 'WARNING';
}
const temp = e => e.temperature === null || e.temperature === undefined ? '—' : e.temperature.toFixed(1) + '°C';
const fmtRange = e => e.min_temp + ' … ' + e.max_temp + ' °C';
const plural = (n, a, b, c) => {const m = n % 10, k = n % 100; return n + ' ' + (m === 1 && k !== 11 ? a : m >= 2 && m <= 4 && (k < 10 || k >= 20) ? b : c)};
const genHistory = (e, hours) => Array.from({length:72}, (_, i) => ({timestamp:new Date(Date.now() - (71 - i) * hours * 3600000 / 72).toISOString(), temperature: e.temperature === null ? null : e.temperature + Math.sin(i * .5) * .45 + Math.cos(i * .21) * .25}));

/* ---- иконки ---- */
const P = {
  overview:'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 7v5l3 2',
  equipment:'M6 3h12v18H6zM6 10h12M9 6v2M9 13v4',
  alarms:'M12 3 2 20h20L12 3zM12 10v4M12 17v.5',
  stores:'M3 10l2-6h14l2 6M4 10v10h16V10M9 20v-6h6v6',
  users:'M8 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-4 3-6 6-6s6 2 6 6M16 3a4 4 0 0 1 0 8M18 15c2 .5 4 2.5 4 6',
  logout:'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h11', back:'M15 6l-6 6 6 6', plus:'M12 5v14M5 12h14', open:'M7 17 17 7M9 7h8v8',
  grid:'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', list:'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  shield:'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z', eye:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
  sliders:'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4', pin:'M12 21s7-6 7-11a7 7 0 1 0-14 0c0 5 7 11 7 11zM12 8v4',
  chip:'M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4', edit:'M4 20h4L19 9l-4-4L4 16zM14 6l4 4', trash:'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13'
};
const Icon = ({n, s=18}) => h('svg',{width:s,height:s,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:2,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('path',{d:P[n]}));
const Logo = ({s=28}) => h('svg',{width:s,height:s,viewBox:'0 0 32 32','aria-hidden':true},
  h('rect',{width:32,height:32,rx:6,fill:'#1f5f99'}),
  h('path',{d:'M16 6v20M7.3 11l17.4 10M7.3 21l17.4-10M13 7.5l3 2.5 3-2.5M13 24.5l3-2.5 3 2.5',stroke:'#fff',strokeWidth:2,fill:'none',strokeLinecap:'round'}));

/* ---- снег на фоне ---- */
const FLAKES = Array.from({length:34}, (_, i) => ({'--x':(i * 37 % 100) + '%', '--s':(2 + i % 4) + 'px', '--d':(14 + i * 7 % 18) + 's', '--dl':(-i * 1.7) + 's', '--dx':((i % 5) - 2) * 30 + 'px'}));
const Sky = () => null;

/* ---- анимированное число ---- */
function useCount(n){
  const [v, setV] = useState(n), prev = useRef(0);
  useEffect(() => {
    if(matchMedia('(prefers-reduced-motion: reduce)').matches){setV(n); prev.current = n; return}
    const from = prev.current, t0 = performance.now(); let raf;
    const step = t => {const k = Math.min(1, (t - t0) / 700), e = 1 - (1 - k) ** 3; setV(Math.round(from + (n - from) * e)); if(k < 1) raf = requestAnimationFrame(step); else prev.current = n};
    raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf);
  }, [n]);
  return v;
}
const Num = ({n, style}) => h('span', {className:'num', style}, n);

/* ---- мини-график ---- */
function Spark({points, e, status}){
  const vals = (points || []).map(p => p.temperature);
  const real = vals.filter(v => v !== null);
  if(!real.length) return h('svg', {className:'spark', viewBox:'0 0 100 30', preserveAspectRatio:'none', 'aria-hidden':true}, h('line', {x1:0, x2:100, y1:15, y2:15, stroke:'var(--line)', strokeDasharray:'3 3', vectorEffect:'non-scaling-stroke'}));
  const lo = Math.min(e.min_temp, ...real) - .5, hi = Math.max(e.max_temp, ...real) + .5;
  const y = v => 28 - (v - lo) / (hi - lo) * 26, x = i => i / Math.max(vals.length - 1, 1) * 100;
  let d = '', area = '';
  vals.forEach((v, i) => {if(v === null) return; d += (d ? ' L' : 'M') + x(i).toFixed(2) + ' ' + y(v).toFixed(2)});
  area = d + ` L100 30 L0 30 Z`;
  const gid = 'sg' + e.id + status;
  return h('svg', {className:'spark s-' + status, viewBox:'0 0 100 30', preserveAspectRatio:'none', 'aria-hidden':true},
    h('defs', null, h('linearGradient', {id:gid, x1:0, y1:0, x2:0, y2:1}, h('stop', {offset:0, stopColor:'var(--c)', stopOpacity:.15}), h('stop', {offset:1, stopColor:'var(--c)', stopOpacity:0}))),
    h('rect', {x:0, width:100, y:y(e.max_temp), height:Math.max(0, y(e.min_temp) - y(e.max_temp)), fill:'var(--ok)', opacity:.1}),
    h('path', {d:area, fill:`url(#${gid})`}),
    h('path', {d, fill:'none', stroke:'var(--c)', strokeWidth:1.5, vectorEffect:'non-scaling-stroke', strokeLinejoin:'round'}));
}

/* ---- приложение ---- */
function App(){
  const [data, setData] = useState(() => LIVE ? {stores:[], equipment:[]} : load(STORE_KEY, SEED));
  const [role, setRole] = useState(() => LIVE ? 'observer' : pref('qazcold-role', 'observer'));
  const [me, setMe] = useState(null);
  const [page, setPageRaw] = useState(() => {const p = location.hash.slice(1); return NAV[p] ? p : 'overview'});
  const [city, setCity] = useState('Все города');
  const [storeId, setStoreId] = useState('all');
  const [query, setQuery] = useState('');
  const [view, setViewRaw] = useState(() => pref('qazcold-view', 'tiles'));
  const [selected, setSelected] = useState(null);
  const [modal, setModal] = useState(null);
  const [confirmBox, setConfirmBox] = useState(null);
  const [err, setErr] = useState('');
  const [toast, setToast] = useState('');
  const [period, setPeriod] = useState('24');
  const [history, setHistory] = useState([]);
  const [insight, setInsight] = useState(null);
  const [sparks, setSparks] = useState({});
  const [token, setToken] = useState(LIVE ? 'checking' : 'demo');
  const [users, setUsers] = useState(() => LIVE ? [] : load('qazcold-users', SEED_USERS));
  const [updated, setUpdated] = useState(() => new Date());
  const [busy, setBusy] = useState(false);

  const writable = role !== 'observer', admin = role === 'admin';
  const tokenRef = useRef(token); tokenRef.current = token;
  const setView = v => {setViewRaw(v); setPref('qazcold-view', v)};
  const setPage = p => {setPageRaw(p); setErr(''); if(NAV[p] && location.hash !== '#' + p) location.hash = p; window.scrollTo({top:0, behavior:'smooth'})};
  useEffect(() => {const f = () => {const p = location.hash.slice(1); if(NAV[p]) setPageRaw(p)}; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f)}, []);
  const toastT = useRef(); const notify = m => {setToast(m); clearTimeout(toastT.current); toastT.current = setTimeout(() => setToast(''), 2600)};

  async function request(path, method='GET', body){
    const r = await fetch(API + path, {method, credentials:'same-origin', headers:{'Content-Type':'application/json','X-QazCold-Request':'1'}, body: body ? JSON.stringify(body) : undefined});
    if(!r.ok){const e = await r.json().catch(() => ({})); const x = Error(e.detail || 'Ошибка сервера'); x.status = r.status; throw x}
    return r.json();
  }
  const refresh = useCallback(async () => {
    try{
      const d = await request('/api/dashboard'); setData(d);
      const m = await request('/api/me'); setRole(m.role); setMe(m); setToken('session'); setUpdated(new Date());
    }catch(e){
      if(e.status === 401 || tokenRef.current === 'checking'){setToken(''); setErr('')} else setErr('Не удалось обновить данные: ' + e.message);
    }
  }, []);

  useEffect(() => {if(LIVE && token){refresh(); const t = setInterval(refresh, 30000); return () => clearInterval(t)}}, [token === 'session' || token === 'checking']);
  useEffect(() => {if(!LIVE) save(STORE_KEY, data)}, [data]);
  useEffect(() => {if(!LIVE) save('qazcold-users', users)}, [users]);
  useEffect(() => {if(!LIVE) setPref('qazcold-role', role)}, [role]);
  useEffect(() => {if(LIVE && page === 'users' && admin) request('/api/users').then(setUsers).catch(e => setErr(e.message))}, [page, role]);
  useEffect(() => {
    if(!selected) return;
    if(LIVE) request(`/api/equipment/${selected}/history?hours=${period}`).then(setHistory).catch(e => setErr(e.message));
    else {const e = data.equipment.find(x => x.id === selected); if(e) setHistory(genHistory(e, Number(period)))}
  }, [selected, period, data]);
  useEffect(() => {
    if(!selected || !LIVE){setInsight(null); return}
    request(`/api/equipment/${selected}/analysis`).then(setInsight).catch(() => setInsight(null));
  }, [selected, data]);
  /* мини-графики за 6 часов для плиток — обновляются вместе с данными */
  useEffect(() => {
    if(token !== 'session' && token !== 'demo') return;
    const ids = data.equipment.map(e => e.id);
    if(!LIVE){const s = {}; data.equipment.forEach(e => s[e.id] = genHistory(e, 6)); setSparks(s); return}
    Promise.all(ids.map(id => request(`/api/equipment/${id}/history?hours=6`).then(p => [id, p]).catch(() => [id, null])))
      .then(list => setSparks(Object.fromEntries(list.filter(([, p]) => p))));
  }, [updated, data.equipment.length, token]);

  const storeOf = id => data.stores.find(s => s.id === id);
  const eq = data.equipment.map(e => ({...e, status: status(e)}));
  const alarms = eq.filter(e => e.status !== 'NORMAL').sort((a, b) => rank[b.status] - rank[a.status]);
  const filtered = eq.filter(e => {const s = storeOf(e.store_id); return s && (city === 'Все города' || s.city === city) && (storeId === 'all' || s.id === Number(storeId)) && (e.name + ' ' + s.name).toLowerCase().includes(query.toLowerCase())});
  const current = eq.find(e => e.id === selected);

  const open = e => {setSelected(e.id); setPage('detail')};
  const ask = (text, action, yes='Удалить') => setConfirmBox({text, action, yes});

  async function submit(form){
    setErr(''); setBusy(true);
    try{
      const v = n => form.elements[n].value;
      if(modal.kind === 'threshold'){
        const lo = Number(v('min')), hi = Number(v('max'));
        if(lo >= hi) throw Error('Минимум должен быть меньше максимума');
        if(LIVE) await request('/api/equipment/' + modal.e.id + '/thresholds', 'PATCH', {min_temp:lo, max_temp:hi});
        else setData(d => ({...d, equipment: d.equipment.map(e => e.id === modal.e.id ? {...e, min_temp:lo, max_temp:hi} : e)}));
      }
      if(modal.kind === 'store'){
        const s = {name:v('name').trim(), city:v('city'), address:v('address').trim(), lat:Number(v('lat')), lng:Number(v('lng'))};
        if(!s.name || !s.address || s.lat < 40 || s.lat > 56 || s.lng < 46 || s.lng > 88) throw Error('Проверьте название, адрес и координаты Казахстана');
        if(LIVE) await request('/api/stores' + (modal.s ? '/' + modal.s.id : ''), modal.s ? 'PATCH' : 'POST', s);
        else setData(d => ({...d, stores: modal.s ? d.stores.map(x => x.id === modal.s.id ? {...s, id:x.id} : x) : [...d.stores, {...s, id: Math.max(0, ...d.stores.map(s => s.id)) + 1}]}));
      }
      if(modal.kind === 'equipment'){
        const e = {store_id:Number(v('store_id')), name:v('name').trim(), type:v('type'), min_temp:Number(v('min')), max_temp:Number(v('max')), critical_margin: modal.e ? modal.e.critical_margin : 3, device_id:v('device').trim(), sensor_id:v('sensor').trim()};
        if(e.min_temp >= e.max_temp) throw Error('Минимум должен быть меньше максимума');
        if(LIVE) await request('/api/equipment' + (modal.e ? '/' + modal.e.id : ''), modal.e ? 'PATCH' : 'POST', e);
        else setData(d => ({...d, equipment: modal.e ? d.equipment.map(x => x.id === modal.e.id ? {...x, ...e} : x) : [...d.equipment, {...e, id: Math.max(0, ...d.equipment.map(e => e.id)) + 1, status:'OFFLINE', temperature:null}]}));
      }
      if(modal.kind === 'user'){
        const u = {username:v('username').trim(), password:v('password'), role:v('role')};
        if(!modal.u && u.password.length < 8) throw Error('Пароль — минимум 8 символов');
        if(modal.u && u.password && u.password.length < 8) throw Error('Пароль — минимум 8 символов');
        if(modal.u && !u.password) delete u.password;
        if(LIVE) await request('/api/users' + (modal.u ? '/' + modal.u.id : ''), modal.u ? 'PATCH' : 'POST', u);
        else setUsers(list => modal.u ? list.map(x => x.id === modal.u.id ? {...x, username:u.username, role:u.role} : x) : [...list, {id:Date.now(), username:u.username, role:u.role}]);
      }
      const what = {threshold:'Пределы сохранены', store: modal.s ? 'Магазин обновлён' : 'Магазин добавлен', equipment: modal.e ? 'Оборудование обновлено' : 'Оборудование добавлено', user: modal.u ? 'Пользователь обновлён' : 'Пользователь добавлен'}[modal.kind];
      setModal(null);
      if(LIVE){await refresh(); if(page === 'users') setUsers(await request('/api/users'))}
      notify(what);
    }catch(e){setErr(e.message)}
    finally{setBusy(false)}
  }

  function removeStore(s){
    ask(`Удалить «${s.name}» и всё его оборудование с историей?`, async () => {
      if(LIVE){await request('/api/stores/' + s.id, 'DELETE'); await refresh()}
      else setData(d => ({...d, stores: d.stores.filter(x => x.id !== s.id), equipment: d.equipment.filter(e => e.store_id !== s.id)}));
      setStoreId('all'); notify('Магазин удалён');
    });
  }
  function removeEquipment(e){
    ask('Удалить оборудование и историю?', async () => {
      if(LIVE){await request('/api/equipment/' + e.id, 'DELETE'); await refresh()}
      else setData(d => ({...d, equipment: d.equipment.filter(x => x.id !== e.id)}));
      setPage('equipment'); notify('Оборудование удалено');
    });
  }
  function removeUser(u){
    ask('Удалить пользователя?', async () => {
      if(LIVE){await request('/api/users/' + u.id, 'DELETE'); setUsers(await request('/api/users'))}
      else setUsers(x => x.filter(y => y.id !== u.id));
      notify('Пользователь удалён');
    });
  }
  function logout(){request('/api/logout', 'POST').catch(() => {}).finally(() => {setToken(''); setMe(null); setData({stores:[], equipment:[]}); setUsers([]); setSparks({})})}

  /* ---- общие куски ---- */
  const badge = e => h('span', {className:'badge s-' + e.status, title: labels[e.status]}, short[e.status]);
  const rangeBar = (e, text=true) => {
    const m = e.critical_margin, lo = e.min_temp - m * 1.5, hi = e.max_temp + m * 1.5, pc = v => Math.min(100, Math.max(0, (v - lo) / (hi - lo) * 100));
    return h('div', {className:'range s-' + e.status}, text && h('div', null, fmtRange(e)), h('div', {className:'bar', title:'Допустимый диапазон и текущая температура'},
      h('div', {className:'zone', style:{left:pc(e.min_temp) + '%', width:(pc(e.max_temp) - pc(e.min_temp)) + '%'}}),
      e.temperature !== null && h('div', {className:'mark', style:{left:pc(e.temperature) + '%'}})));
  };
  const tiles = items => h('div', {className:'tiles'}, ...items.map((e, i) => {const s = storeOf(e.store_id); return h('button', {key:e.id, className:'tile glass rise s-' + e.status, style:{'--i':Math.min(i, 12)}, onClick:() => open(e), 'aria-label':'Открыть ' + e.name},
    h('div', {className:'row'}, h('div', null, h('b', null, e.name), h('div', {className:'muted'}, s.city + ' · ' + s.name)), badge(e)),
    h('div', {className:'row', style:{alignItems:'flex-end'}}, h('span', {className:'tt'}, temp(e)), h('span', {className:'muted'}, e.type === 'freezer' ? 'Морозильник' : 'Холодильник')),
    h(Spark, {points:sparks[e.id], e, status:e.status}),
    h('div', {className:'meta'}, h('span', null, 'Норма ' + fmtRange(e)), h('span', null, '6 ч')))}));
  const table = items => h('div', {className:'scroll'}, h('table', {className:'stack'},
    h('thead', null, h('tr', null, ...['Оборудование / магазин', 'Температура', 'Диапазон', 'Статус', ''].map(x => h('th', {key:x}, x)))),
    h('tbody', null, ...items.map(e => {const s = storeOf(e.store_id); return h('tr', {key:e.id, className:'s-' + e.status},
      h('td', {'data-l':'Оборудование'}, h('button', {className:'link', onClick:() => open(e)}, e.name), h('div', {className:'sub'}, s.city + ' · ' + s.name)),
      h('td', {'data-l':'Температура'}, h('span', {className:'temp'}, temp(e))),
      h('td', {'data-l':'Диапазон'}, rangeBar(e)),
      h('td', {'data-l':'Статус'}, badge(e)),
      h('td', {'data-l':''}, h('div', {className:'acts'}, h('button', {className:'icon', onClick:() => open(e), 'aria-label':'Открыть ' + e.name, title:'Открыть карточку'}, h(Icon, {n:'open'})))))}))));
  const equipmentBlock = (items, title='Оборудование сети') => h('div', {className:'glass pad'},
    h('div', {className:'head'}, h('h3', null, title), h('div', {style:{display:'flex', gap:10, alignItems:'center'}}, h('span', {className:'muted'}, plural(items.length, 'единица', 'единицы', 'единиц')),
      h('div', {className:'seg', role:'group', 'aria-label':'Вид'}, h('button', {className: view === 'tiles' ? 'on' : '', 'aria-pressed':view === 'tiles', onClick:() => setView('tiles'), title:'Плитки'}, h(Icon, {n:'grid', s:16}), 'Плитки'), h('button', {className: view === 'table' ? 'on' : '', 'aria-pressed':view === 'table', onClick:() => setView('table'), title:'Таблица'}, h(Icon, {n:'list', s:16}), 'Таблица')))),
    items.length ? (view === 'tiles' ? tiles(items) : table(items)) : h('div', {className:'empty'}, 'Оборудование не найдено'));

  /* ---- экраны входа ---- */
  if(token === 'checking') return h(React.Fragment, null, h(Sky), h('div', {className:'checking'}, h('div', {style:{textAlign:'center'}}, h(Logo, {s:36}), h('p', {className:'num'}, 'Проверка входа…'))));
  if(LIVE && !token) return h(React.Fragment, null, h(Sky), h(Login, {onDone: async () => {setErr(''); setToken('session'); await refresh()}}));

  const total = Math.max(eq.length, 1);
  const stats = [[eq.length, 'Единиц оборудования', 'Во всей сети', 'var(--ink)', 'equipment'], [eq.filter(e => e.status === 'NORMAL').length, 'Работают в норме', 'Температура в пределах', 'var(--ok)', 'equipment'], [alarms.length, 'Активных аварий', 'Требуют внимания', 'var(--crit)', 'alarms'], [eq.filter(e => ['OFFLINE','SENSOR_ERROR'].includes(e.status)).length, 'Нет данных', 'Связь или датчик', 'var(--err)', 'alarms']];
  const donut = (n, c) => h('svg', {viewBox:'0 0 42 42', 'aria-hidden':true}, h('circle', {cx:21, cy:21, r:16, fill:'none', stroke:'var(--line)', strokeWidth:5}),
    h('circle', {cx:21, cy:21, r:16, fill:'none', stroke:c, strokeWidth:5, strokeLinecap:'butt', strokeDasharray:`${n / total * 100.5} 100.5`, transform:'rotate(-90 21 21)', style:{transition:'stroke-dasharray .4s'}}));

  return h(React.Fragment, null, h(Sky), h('div', {className:'app'},
    h('aside', {className:'glass'},
      h('div', {className:'brand'}, h(Logo), h('h2', null, 'QazCold')),
      h('div', {className:'tag'}, 'Холод под контролем'),
      h('nav', {'aria-label':'Разделы'}, ...Object.keys(NAV).map(id => h('button', {key:id, className: page === id || (page === 'detail' && id === 'equipment') ? 'on' : '', onClick:() => setPage(id), 'aria-current': page === id ? 'page' : undefined},
        h(Icon, {n:id}), NAV[id], id === 'alarms' && alarms.length > 0 && h('span', {className:'pill'}, alarms.length)))),
      h('div', {className:'side-foot'}, h('div', null, h('span', {className:'dot'}), 'Тестовая телеметрия'), h('div', null, 'Казахстан · 3 города'), h('div', null, 'ESP32-C3 / AM2301 · пилотный узел'))),
    h('main', null,
      h('div', {className:'top glass'},
        h('div', null, h('div', {className:'crumb'}, 'Мониторинг · Казахстан'), h('h1', null, PAGES[page]), h('div', {className:'muted'}, 'Температура, состояние и история — в одном месте')),
        h('div', {className:'who'},
          LIVE && h('span', {className:'live', title:'До следующего обновления'}, h('svg', {className:'ring', viewBox:'0 0 22 22', key:+updated}, h('circle', {className:'bg', cx:11, cy:11, r:9}), h('circle', {className:'fg', cx:11, cy:11, r:9})), 'обновлено ' + updated.toLocaleTimeString('ru-RU', {hour:'2-digit', minute:'2-digit', second:'2-digit'})),
          LIVE ? h('span', {className:'chip'}, me ? me.username + ' · ' : '', roles[role])
               : h('label', {className:'chip'}, 'Роль:', h('select', {'aria-label':'Демонстрационная роль', value:role, onChange:e => setRole(e.target.value)}, ...Object.entries(roles).map(([k, v]) => h('option', {value:k, key:k}, v)))),
          LIVE && h('button', {onClick:logout}, h(Icon, {n:'logout', s:16}), 'Выйти'),
          h('span', {className:'muted'}, new Date().toLocaleDateString('ru-RU')))),
      h('div', {className:'banner glass'}, h('span', {className:'dot'}), LIVE ? 'Локальная система · тестовые данные · оборудование ещё не подключено' : 'Демонстрационный режим · тестовые данные · выбранная роль ограничивает интерфейс. Данные сохраняются в этом браузере.'),
      err && !modal && !confirmBox && h('div', {className:'error', role:'alert'}, err),

      ['overview', 'equipment', 'alarms'].includes(page) && h('div', {className:'stats'}, ...stats.map(([n, t, s, c, go], i) => h('button', {className:'stat glass rise', style:{'--i':i}, key:t, onClick:() => setPage(go)},
        h('span', {className:'t'}, t), h(Num, {n, style:{color:c}}), donut(n, c), h('span', {className:'s'}, s)))),

      page === 'overview' && h('div', {className:'hero'},
        h('div', {className:'glass mapcard'},
          h(MapView, {stores:data.stores, eq, onSelect:s => {setCity(s.city); setStoreId(String(s.id))}}),
          h('div', {className:'map-over'}, h('div', {className:'glass tagbox'}, h('h3', null, 'География сети'), h('div', {className:'muted'}, plural(data.stores.length, 'магазин', 'магазина', 'магазинов') + ' · нажмите на маркер'))),
          h('div', {className:'map-legend glass'}, ...ORDER.map(k => h('span', {key:k, className:'s-' + k}, h('i', {style:{background:'var(--c)'}}), short[k])))),
        h('div', {className:'glass pad attn'},
          h('div', {className:'head'}, h('h3', null, 'Требуют внимания'), h('span', {className:'badge s-CRITICAL'}, alarms.length + ' активных')),
          alarms.length ? alarms.slice(0, 4).map(e => h('button', {className:'alert s-' + e.status, key:e.id, onClick:() => open(e)},
            h('span', {className:'ico'}, '!'), h('b', null, e.name), h('span', {className:'t'}, temp(e)),
            h('span', {className:'muted'}, storeOf(e.store_id)?.city + ' · ' + labels[e.status]),
            h('span', {className:'spark'}, h(Spark, {points:sparks[e.id], e, status:e.status}))))
          : h('div', {className:'allgood'}, h('div', null, h('b', null, 'Всё в норме'), 'Аварий нет')),
          alarms.length > 4 && h('button', {className:'ghost', onClick:() => setPage('alarms'), style:{marginTop:'auto'}}, 'Все аварии (' + alarms.length + ') →'))),

      ['overview', 'equipment'].includes(page) && h(React.Fragment, null,
        h('div', {className:'filters glass'},
          h('select', {'aria-label':'Город', value:city, onChange:e => {setCity(e.target.value); setStoreId('all')}}, ...['Все города', ...new Set(data.stores.map(s => s.city))].map(c => h('option', {key:c}, c))),
          h('select', {'aria-label':'Магазин', value:storeId, onChange:e => setStoreId(e.target.value)}, h('option', {value:'all'}, 'Все магазины'), ...data.stores.filter(s => city === 'Все города' || s.city === city).map(s => h('option', {key:s.id, value:s.id}, s.name))),
          h('input', {type:'search', 'aria-label':'Поиск', placeholder:'Поиск оборудования или магазина…', value:query, onChange:e => setQuery(e.target.value)}),
          (city !== 'Все города' || storeId !== 'all' || query) && h('button', {className:'ghost', onClick:() => {setCity('Все города'); setStoreId('all'); setQuery('')}}, 'Сбросить'),
          admin && h('button', {className:'primary add-eq', onClick:() => setModal({kind:'equipment'})}, h(Icon, {n:'plus', s:16}), 'Оборудование')),
        equipmentBlock(filtered)),

      page === 'alarms' && equipmentBlock(alarms, 'Активные аварии'),

      page === 'stores' && h(React.Fragment, null,
        h('div', {className:'filters glass', style:{justifyContent:'space-between'}}, h('span', {className:'muted', style:{paddingLeft:6}}, plural(data.stores.length, 'магазин', 'магазина', 'магазинов') + ' в сети'),
          writable && h('button', {className:'primary add-store', onClick:() => setModal({kind:'store'})}, h(Icon, {n:'plus', s:16}), 'Добавить магазин')),
        data.stores.length ? h('div', {className:'stores'}, ...data.stores.map((s, i) => {
          const items = eq.filter(e => e.store_id === s.id), bad = items.filter(e => e.status !== 'NORMAL').length;
          const worst = items.reduce((a, e) => rank[e.status] > rank[a] ? e.status : a, 'NORMAL');
          return h('div', {key:s.id, className:'glass store rise store-card', style:{'--i':i}},
            h('div', {className:'head', style:{marginBottom:0, alignItems:'flex-start'}}, h('div', null, h('button', {className:'link', onClick:() => {setCity(s.city); setStoreId(String(s.id)); setQuery(''); setPage('equipment')}}, h('h3', null, s.name)), h('div', {className:'muted'}, s.city + ' · ' + s.address)),
              h('span', {className:'badge s-' + worst}, bad ? plural(bad, 'авария', 'аварии', 'аварий') : 'Норма')),
            h('div', {style:{display:'flex', alignItems:'baseline', gap:8}}, h('span', {className:'big'}, items.length), h('span', {className:'muted'}, 'ед. оборудования')),
            h('div', {className:'dist', title:'Состояние оборудования'}, ...ORDER.map(k => {const n = items.filter(e => e.status === k).length; return n ? h('span', {key:k, className:'s-' + k, style:{flex:n}, title:short[k] + ': ' + n}) : null})),
            h('div', {className:'acts'}, admin && h('button', {onClick:() => setModal({kind:'store', s})}, h(Icon, {n:'edit', s:16}), 'Изменить'), writable && h('button', {className:'danger', onClick:() => removeStore(s)}, h(Icon, {n:'trash', s:16}), 'Удалить')));
        })) : h('div', {className:'glass empty'}, 'Магазинов пока нет')),

      page === 'users' && h(React.Fragment, null,
        h('div', {className:'roles'}, ...Object.keys(roles).map((r, i) => h('div', {key:r, className:'glass role rise' + (r === role ? ' me' : ''), style:{'--i':i}},
          h('div', {style:{display:'flex', justifyContent:'space-between', alignItems:'center'}}, h('span', {className:'ri'}, h(Icon, {n:{admin:'shield', dispatcher:'sliders', observer:'eye'}[r]})), r === role && h('span', {className:'badge s-NORMAL'}, 'вы')),
          h('h3', null, roles[r]), h('p', {className:'muted', style:{margin:0}}, RIGHTS[r])))),
        h('div', {className:'glass pad'},
          h('div', {className:'head'}, h('h3', null, 'Ролевая структура'), admin && h('button', {className:'primary add-user', onClick:() => setModal({kind:'user'})}, h(Icon, {n:'plus', s:16}), 'Пользователь')),
          h('p', {className:'muted', style:{marginTop:0}}, LIVE ? 'Доступ защищён авторизацией и серверными проверками.' : 'В демоверсии роли переключаются для знакомства с интерфейсом. Реальная авторизация доступна в локальном FastAPI-проекте.'),
          admin && h('div', {className:'users'}, ...users.map(u => h('div', {key:u.id, className:'glass urow'}, h('span', {className:'av'}, u.username[0]?.toUpperCase()), h('div', null, h('b', null, u.username), h('div', {className:'muted'}, roles[u.role])),
            h('div', {className:'acts'}, h('button', {className:'icon', 'aria-label':'Изменить ' + u.username, title:'Изменить', onClick:() => setModal({kind:'user', u})}, h(Icon, {n:'edit', s:16})), h('button', {className:'icon danger', 'aria-label':'Удалить ' + u.username, title:'Удалить', onClick:() => removeUser(u)}, h(Icon, {n:'trash', s:16})))))))),

      page === 'detail' && !current && h('div', {className:'glass empty'}, 'Оборудование не найдено. ', h('button', {className:'link', onClick:() => setPage('equipment')}, 'К списку')),
      page === 'detail' && current && h(React.Fragment, null,
        h('div', {className:'detail-top'}, h('button', {onClick:() => setPage('equipment')}, h(Icon, {n:'back', s:16}), 'К оборудованию'), h('span', {className:'sp'}),
          admin && h('button', {onClick:() => setModal({kind:'equipment', e:current})}, h(Icon, {n:'edit', s:16}), 'Редактировать'),
          admin && h('button', {className:'danger', onClick:() => removeEquipment(current)}, h(Icon, {n:'trash', s:16}), 'Удалить')),
        h('div', {className:'dhero'},
          h('div', {className:'glass gaugecard s-' + current.status}, h('h3', null, current.name), h(Gauge, {e:current}), badge(current), h('p', {className:'muted', style:{margin:'10px 0 0'}}, labels[current.status])),
          h('div', {className:'glass info s-' + current.status}, h('h4', null, 'Температурные пределы'), h('span', {className:'big'}, fmtRange(current)), rangeBar(current, false),
            h('p', {className:'muted', style:{marginTop:8}}, 'CRITICAL: отклонение ≥ ' + current.critical_margin + ' °C'),
            writable && h('button', {style:{marginTop:'auto', alignSelf:'flex-start'}, onClick:() => setModal({kind:'threshold', e:current})}, h(Icon, {n:'sliders', s:16}), 'Изменить пределы')),
          h('div', {className:'glass info'}, h('h4', null, 'Расположение'), h('p', null, h('b', null, storeOf(current.store_id)?.city)), h('p', {className:'muted'}, storeOf(current.store_id)?.name), h('p', {className:'muted'}, storeOf(current.store_id)?.address),
            h('div', {className:'sep'}), h('h4', null, 'Устройство'), h('p', null, h('b', null, current.device_id)), h('p', {className:'muted'}, 'Датчик ' + current.sensor_id), h('p', {className:'muted'}, current.type === 'freezer' ? 'Морозильник' : 'Холодильник'))),
        insight && h('div', {className:'glass pad insight s-' + INSIGHT[insight.state][1]},
          h('div', {className:'head', style:{marginBottom:6}}, h('h3', null, 'Интеллектуальный анализ'), h('span', {className:'badge s-' + INSIGHT[insight.state][1]}, INSIGHT[insight.state][0])),
          h('p', {style:{margin:'0 0 10px'}}, insight.text),
          insight.level !== null && h('div', {className:'facts'}, ...[['Суточный коридор', insight.low.toFixed(1) + ' … ' + insight.high.toFixed(1) + ' °C'], ['Уровень за 45 минут', insight.level.toFixed(1) + ' °C'], ['Тренд за 90 минут', insight.slope === null ? '—' : (insight.slope > 0 ? '+' : '') + insight.slope.toFixed(1) + ' °C/ч'], ['Скорость охлаждения', insight.cooling === null ? '—' : Math.round(insight.cooling * 100) + ' % от обычной'], ['До предела', insight.hours === null ? '—' : insight.hours.toFixed(1) + ' ч']].map(([a, b]) => h('div', {key:a}, h('span', {className:'muted'}, a), h('b', null, b))))),
        h('div', {className:'glass pad'},
          h('div', {className:'head'}, h('h3', null, 'История температуры'), h('div', {className:'seg', role:'group', 'aria-label':'Период'}, ...[['6', '6 часов'], ['24', '24 часа'], ['168', '7 дней']].map(([v, l]) => h('button', {key:v, className: period === v ? 'on' : '', 'aria-pressed': period === v, onClick:() => setPeriod(v)}, l)))),
          h(Chart, {points:history, e:current}),
          h('p', {className:'muted', style:{marginBottom:0}}, 'Зелёная полоса — допустимая температура. Пропуски отображаются разрывами линии.'))),

      h('footer', null, h('span', null, 'QazCold · система мониторинга холодильного оборудования'), h('span', null, LIVE ? 'Обновление каждые 30 секунд' : 'Демонстрационные данные')))),

    modal && h(Modal, {modal, data, err, busy, onClose:() => {setModal(null); setErr('')}, onSubmit:submit}),
    confirmBox && h(Confirm, {box:confirmBox, onClose:() => {setConfirmBox(null); setErr('')}, onError:setErr, err}),
    toast && h('div', {className:'toast glass', role:'status'}, toast));
}

/* ---- шкала-гейдж ---- */
function Gauge({e}){
  const m = e.critical_margin, lo = e.min_temp - m * 2, hi = e.max_temp + m * 2;
  const ang = v => Math.PI * (1 - Math.min(1, Math.max(0, (v - lo) / (hi - lo))));
  const pt = (v, r) => [100 + r * Math.cos(ang(v)), 100 - r * Math.sin(ang(v))];
  const arc = (a, b, r) => {const [x1, y1] = pt(a, r), [x2, y2] = pt(b, r); return `M${x1} ${y1} A${r} ${r} 0 0 1 ${x2} ${y2}`};
  const t = e.temperature;
  return h('svg', {className:'gauge', viewBox:'0 0 200 136', role:'img', 'aria-label':'Текущая температура ' + temp(e)},
    h('path', {d:arc(lo, hi, 80), stroke:'var(--line)', strokeWidth:14, fill:'none'}),
    h('path', {d:arc(e.min_temp - m, e.max_temp + m, 80), stroke:'var(--warn)', strokeOpacity:.35, strokeWidth:14, fill:'none'}),
    h('path', {d:arc(e.min_temp, e.max_temp, 80), stroke:'var(--ok)', strokeWidth:14, fill:'none'}),
    t !== null && (() => {const [x, y] = pt(t, 80); return h('circle', {cx:x, cy:y, r:8, fill:'var(--c)', stroke:'var(--panel)', strokeWidth:3})})(),
    h('text', {x:100, y:104, textAnchor:'middle', className:'v'}, temp(e)),
    h('text', {x:20, y:126, textAnchor:'middle', fontSize:11, fill:'var(--soft)'}, lo + '°'), h('text', {x:180, y:126, textAnchor:'middle', fontSize:11, fill:'var(--soft)'}, hi + '°'));
}

/* ---- вход ---- */
function Login({onDone}){
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  async function submit(ev){
    ev.preventDefault(); setBusy(true);
    try{
      const f = ev.target, r = await fetch(API + '/api/login', {method:'POST', credentials:'same-origin', headers:{'Content-Type':'application/json'}, body:JSON.stringify({username:f.username.value, password:f.password.value})});
      const j = await r.json().catch(() => ({}));
      if(!r.ok) throw Error(j.detail || 'Ошибка сервера');
      setErr(''); await onDone();
    }catch(e){setErr(e.message)}finally{setBusy(false)}
  }
  return h('div', {className:'login'},
    h('div', {className:'pitch rise'},
      h('div', {className:'brand'}, h(Logo, {s:32}), h('h2', {style:{fontSize:20}}, 'QazCold')),
      h('h1', null, 'Система мониторинга ', h('em', null, 'холодильного оборудования')),
      h('p', null, 'Контроль температуры холодильных витрин и морозильных камер торговой сети: карта объектов, активные аварии, история показаний датчиков.'),
      h('div', {className:'feats'}, ...['Алматы', 'Астана', 'Шымкент', 'Обновление каждые 30 с', 'Ролевой доступ'].map(t => h('span', {key:t}, t)))),
    h('form', {className:'glass', onSubmit:submit},
      h('h2', null, 'Вход'), h('p', {className:'muted'}, 'Вход в систему мониторинга'),
      h('div', {className:'form'},
        h('label', null, 'Логин', h('input', {name:'username', autoComplete:'username', required:true, autoFocus:true})),
        h('label', null, 'Пароль', h('input', {name:'password', type:'password', autoComplete:'current-password', required:true}))),
      h('button', {className:'primary', disabled:busy}, busy ? 'Входим…' : 'Войти'),
      err && h('p', {className:'error', role:'alert'}, err)));
}

/* ---- модальные окна ---- */
function useEsc(fn){useEffect(() => {const f = e => e.key === 'Escape' && fn(); addEventListener('keydown', f); return () => removeEventListener('keydown', f)}, [])}
function Modal({modal:m, data, err, busy, onClose, onSubmit}){
  useEsc(onClose);
  const edit = m.s || m.e || m.u;
  const title = {threshold:'Температурные пределы', store: m.s ? 'Изменить магазин' : 'Новый магазин', equipment: m.e ? 'Изменить оборудование' : 'Новое оборудование', user: m.u ? 'Изменить пользователя' : 'Новый пользователь'}[m.kind];
  const key = {min:'min_temp', max:'max_temp', device:'device_id', sensor:'sensor_id'};
  const inp = (name, label, value='', type='text', extra={}) => h('label', {key:name}, label,
    h('input', {name, type, defaultValue: edit?.[key[name] || name] ?? value, required: extra.required ?? true, step: type === 'number' ? 'any' : undefined, minLength: extra.minLength, placeholder: extra.placeholder, autoComplete: type === 'password' ? 'new-password' : 'off'}),
    extra.hint && h('span', {className:'hint'}, extra.hint));
  const sel = (name, label, opts) => h('label', {key:name}, label, h('select', {name, defaultValue: edit?.[name]}, ...opts.map(([v, t]) => h('option', {key:v, value:v}, t))));
  let fields;
  if(m.kind === 'threshold') fields = [h('div', {className:'two', key:'r'}, inp('min', 'Минимум, °C', m.e.min_temp, 'number'), inp('max', 'Максимум, °C', m.e.max_temp, 'number'))];
  else if(m.kind === 'store') fields = [inp('name', 'Название'), sel('city', 'Город', CITIES.map(x => [x, x])), inp('address', 'Адрес'), h('div', {className:'two', key:'c'}, inp('lat', 'Широта', 43.2389, 'number', {hint:'40 … 56'}), inp('lng', 'Долгота', 76.945, 'number', {hint:'46 … 88'}))];
  else if(m.kind === 'user') fields = [inp('username', 'Логин'), m.u ? inp('password', 'Новый пароль', '', 'password', {required:false, minLength:8, hint:'Оставьте пустым, чтобы не менять'}) : inp('password', 'Пароль (от 8 символов)', '', 'password', {minLength:8}), sel('role', 'Роль', Object.entries(roles))];
  else fields = [inp('name', 'Название'), sel('store_id', 'Магазин', data.stores.map(s => [s.id, s.city + ' · ' + s.name])), sel('type', 'Тип', [['refrigerator', 'Холодильник'], ['freezer', 'Морозильник']]),
    h('div', {className:'two', key:'r'}, inp('min', 'Минимум, °C', 2, 'number'), inp('max', 'Максимум, °C', 6, 'number')),
    h('div', {className:'two', key:'d'}, inp('device', 'ID контроллера', '', 'text', {placeholder:'ESP-013'}), inp('sensor', 'ID датчика температуры', '', 'text', {placeholder:'AM2301-01'}))];
  return h('div', {className:'overlay', onMouseDown:e => e.target === e.currentTarget && onClose()},
    h('form', {className:'modal', role:'dialog', 'aria-modal':true, 'aria-label':title, onSubmit:e => {e.preventDefault(); onSubmit(e.target)}},
      h('div', {className:'head', style:{marginBottom:0}}, h('h3', null, title), h('button', {type:'button', className:'ghost icon', 'aria-label':'Закрыть', onClick:onClose}, '✕')),
      m.kind === 'threshold' && h('p', {className:'muted'}, m.e.name),
      h('div', {className:'form'}, ...fields),
      err && h('p', {className:'error', role:'alert'}, err),
      h('div', {className:'mfoot'}, h('button', {type:'button', onClick:onClose}, 'Отмена'), h('button', {className:'primary', disabled:busy}, busy ? 'Сохраняем…' : 'Сохранить'))));
}
function Confirm({box, onClose, onError, err}){
  const [busy, setBusy] = useState(false);
  useEsc(onClose);
  async function go(){setBusy(true); try{await box.action(); onClose()}catch(e){onError(e.message)}finally{setBusy(false)}}
  return h('div', {className:'overlay', onMouseDown:e => e.target === e.currentTarget && onClose()},
    h('div', {className:'modal', role:'alertdialog', 'aria-modal':true},
      h('h3', null, 'Подтвердите действие'), h('p', null, box.text),
      err && h('p', {className:'error', role:'alert'}, err),
      h('div', {className:'mfoot'}, h('button', {onClick:onClose, autoFocus:true}, 'Отмена'), h('button', {className:'danger solid', disabled:busy, onClick:go}, busy ? '…' : box.yes))));
}

/* ---- карта ---- */
const KZ = [[48.5,46.5],[49.8,46.8],[50.8,48.0],[51.6,50.0],[51.0,52.5],[51.5,55.5],[50.8,57.5],[51.2,59.5],[50.6,61.0],[51.9,61.5],[53.0,61.0],[54.0,63.0],[54.5,65.5],[55.2,68.5],[55.4,70.8],[54.2,71.2],[53.4,73.5],[54.0,75.5],[53.0,78.0],[51.0,80.5],[51.4,82.0],[50.8,83.5],[51.0,85.5],[49.3,87.3],[48.5,85.5],[47.0,85.5],[47.0,83.0],[45.4,82.4],[45.0,80.0],[43.0,80.5],[42.8,79.0],[43.2,75.0],[42.6,73.5],[42.9,71.0],[42.2,70.5],[40.6,68.5],[41.2,66.5],[42.0,66.0],[43.7,65.2],[43.4,62.0],[44.5,61.0],[45.0,58.6],[45.0,56.0],[41.3,56.0],[41.5,52.8],[42.6,52.5],[43.5,51.2],[44.5,50.3],[45.4,53.0],[46.7,53.0],[47.0,51.5],[46.8,49.2]];
const isDark = () => {const t = document.documentElement.dataset.theme; return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches};
function MapView({stores, eq, onSelect}){
  const ref = useRef(), cb = useRef(onSelect); cb.current = onSelect;
  const [dark, setDark] = useState(isDark);
  useEffect(() => {
    const f = () => setDark(isDark()), mq = matchMedia('(prefers-color-scheme: dark)'); mq.addEventListener('change', f);
    const mo = new MutationObserver(f); mo.observe(document.documentElement, {attributes:true, attributeFilter:['data-theme']});
    return () => {mq.removeEventListener('change', f); mo.disconnect()};
  }, []);
  const key = stores.map(s => s.id + ':' + s.lat + ':' + s.lng + ':' + s.name).join('|') + '#' + eq.map(e => e.store_id + e.status).join(',') + dark;
  useEffect(() => {
    if(!window.L){ref.current.textContent = 'Карта не загрузилась'; return}
    const map = L.map(ref.current, {scrollWheelZoom:false, zoomControl:false, attributionControl:true, zoomSnap:.25});
    map.fitBounds(L.latLngBounds(KZ), {padding:[30, 30], animate:false});
    L.control.zoom({position:'topright'}).addTo(map);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {attribution:'© OpenStreetMap', maxZoom:18, className: dark ? 'tiles-dark' : 'tiles-light'}).addTo(map);
    L.polygon(KZ, {color: dark ? '#5aa2e0' : '#1f5f99', weight:1.2, fillColor: dark ? '#5aa2e0' : '#1f5f99', fillOpacity:.05, interactive:false}).addTo(map);
    stores.forEach(s => {
      const items = eq.filter(e => e.store_id === s.id), worst = items.reduce((a, e) => rank[e.status] > rank[a] ? e.status : a, 'NORMAL');
      const icon = L.divIcon({className:'', iconSize:[16, 16], iconAnchor:[8, 8], html:`<span class="pin s-${worst}${worst !== 'NORMAL' ? ' alarm' : ''}"></span>`});
      const marker = L.marker([s.lat, s.lng], {icon, keyboard:true, title:s.name}).addTo(map);
      const box = document.createElement('div'); box.textContent = s.city + ' · ' + s.name + ' · ' + items.length + ' ед.';
      marker.bindTooltip(box, {direction:'top', offset:[0, -12]}).on('click', () => cb.current(s));
    });
    return () => {map.off(); map.stop(); map.remove()};
  }, [key]);
  return h('div', {id:'map', ref, role:'region', 'aria-label':'Карта магазинов'});
}

/* ---- график ---- */
function Chart({points, e}){
  const ref = useRef(), [w, setW] = useState(900), [hover, setHover] = useState(null);
  useEffect(() => {const ro = new ResizeObserver(([x]) => setW(Math.max(300, x.contentRect.width))); ro.observe(ref.current); return () => ro.disconnect()}, []);
  const vals = points.filter(p => p.temperature !== null).map(p => p.temperature);
  if(!vals.length) return h('div', {className:'chart-wrap', ref}, h('div', {className:'empty'}, 'В выбранном периоде нет показаний датчика'));
  const H = 280, L0 = 52, R = w - 12, lo = Math.min(e.min_temp, ...vals) - 2, hi = Math.max(e.max_temp, ...vals) + 2;
  const y = v => 236 - (v - lo) / (hi - lo) * 214, x = i => L0 + i / Math.max(points.length - 1, 1) * (R - L0);
  const segs = []; let cur = [];
  points.forEach((p, i) => {if(p.temperature === null){if(cur.length) segs.push(cur); cur = []} else cur.push([x(i), y(p.temperature)])});
  if(cur.length) segs.push(cur);
  const line = s => s.map(([a, b], i) => (i ? 'L' : 'M') + a.toFixed(1) + ' ' + b.toFixed(1)).join(' ');
  const fmt = t => new Date(t).toLocaleString('ru-RU', {day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit'});
  const move = ev => {const r = ref.current.getBoundingClientRect(); const i = Math.round((ev.clientX - r.left - L0) / (R - L0) * (points.length - 1)); setHover(i >= 0 && i < points.length ? i : null)};
  const hp = hover !== null ? points[hover] : null;
  const st = status(e);
  return h('div', {className:'chart-wrap s-' + st, ref},
    h('svg', {className:'chart', viewBox:`0 0 ${w} ${H}`, role:'img', 'aria-label':'История температуры', onMouseMove:move, onMouseLeave:() => setHover(null), onTouchMove:ev => move(ev.touches[0])},
      h('defs', null, h('linearGradient', {id:'cg', x1:0, y1:0, x2:0, y2:1}, h('stop', {offset:0, stopColor:'var(--acc)', stopOpacity:.14}), h('stop', {offset:1, stopColor:'var(--acc)', stopOpacity:0}))),
      h('rect', {x:L0, y:y(e.max_temp), width:R - L0, height:y(e.min_temp) - y(e.max_temp), fill:'var(--ok)', opacity:.12, rx:4}),
      ...[e.max_temp, e.min_temp].map(v => h('line', {key:'b' + v, x1:L0, x2:R, y1:y(v), y2:y(v), stroke:'var(--ok)', strokeDasharray:'4 5', strokeWidth:1.2})),
      ...[lo, (lo + hi) / 2, hi].map(v => h('g', {key:v}, h('line', {x1:L0, x2:R, y1:y(v), y2:y(v), stroke:'var(--line)'}), h('text', {x:4, y:y(v) + 4, fontSize:12, fill:'var(--soft)'}, v.toFixed(1) + '°'))),
      ...segs.map((s, i) => h('path', {key:'a' + i, d:line(s) + ` L${s[s.length - 1][0]} 236 L${s[0][0]} 236 Z`, fill:'url(#cg)'})),
      ...segs.map((s, i) => h('path', {key:'l' + i, d:line(s), fill:'none', stroke:'var(--acc)', strokeWidth:2, strokeLinejoin:'round'})),
      ...[0, Math.floor(points.length / 2), points.length - 1].map((i, k) => h('text', {key:i, x:x(i), y:268, textAnchor:['start', 'middle', 'end'][k], fontSize:12, fill:'var(--soft)'}, fmt(points[i].timestamp))),
      hp && h('g', null, h('line', {x1:x(hover), x2:x(hover), y1:16, y2:236, stroke:'var(--ink)', strokeOpacity:.25}), hp.temperature !== null && h('circle', {cx:x(hover), cy:y(hp.temperature), r:5, fill:'var(--acc)', stroke:'var(--panel)', strokeWidth:2}))),
    hp && h('div', {className:'tip', style:{left:Math.min(Math.max(x(hover), 80), w - 80), top: hp.temperature !== null ? y(hp.temperature) : 120}}, fmt(hp.timestamp) + ' · ' + (hp.temperature === null ? 'нет данных' : hp.temperature.toFixed(1) + '°C')));
}

ReactDOM.createRoot(document.getElementById('root')).render(h(App));
}
