const paths = {
  walk: '<circle cx="13" cy="4" r="2"/><path d="m9 21 3-7 3 2 2 5M6 13l4-4 4 1 3 4h3M12 14l-2-4 2-4"/>',
  bike: '<circle cx="5" cy="17" r="3.5"/><circle cx="19" cy="17" r="3.5"/><path d="m5 17 5-9 5 9H5m10 0 3-11h-3M8 8h4"/>',
  car: '<path d="m3 13 2-6h14l2 6v5H3zM3 13h18M6 18v2m12-2v2"/><path d="M6 15h2m8 0h2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9h.01"/>',
  swap: '<path d="M7 3v17m-3-3 3 3 3-3m7 4V4m-3 3 3-3 3 3"/>',
  route: '<circle cx="5" cy="18" r="2"/><circle cx="19" cy="6" r="2"/><path d="M7 18h8a4 4 0 0 0 0-8H9a4 4 0 0 1 0-8h8"/>',
  pin: '<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  mountain: '<path d="m2 20 8-15 5 9 3-5 5 11H2Zm5-9 3 3 3-3"/>',
  layers: '<path d="m12 3 10 5-10 5L2 8l10-5ZM2 12l10 5 10-5M2 16l10 5 10-5"/>',
  target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  share: '<path d="M9 8H6a4 4 0 0 0 0 8h3m6-8h3a4 4 0 0 1 0 8h-3M8 12h8"/>',
  distance: '<path d="m3 17 14-14 4 4L7 21zM8 12l3 3m1-7 3 3"/>',
  quiet: '<path d="M20 3C8 3 3 8 5 15s14 6 15-12ZM3 21 15 9"/>'
};
function icon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${paths[name] || ''}</svg>`;
}
document.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = icon(el.dataset.icon); });
const $ = id => document.getElementById(id);
const labels = {
  time: ['Le plus rapide', 'clock', 'Durée estimée minimale'],
  distance: ['Le plus court', 'distance', 'Distance minimale'],
  quiet: ['Voies calmes', 'quiet', 'Grandes routes pénalisées']
};
const kinds = {street: 'Rue', station: 'Gare', park: 'Parc', university: 'Université',
  hospital: 'Hôpital', townhall: 'Mairie', library: 'Bibliothèque', museum: 'Musée', theatre: 'Théâtre'};
const defaults = {
  origin: {name: 'Gare de Grenoble', lat: 45.1914, lon: 5.7141},
  destination: {name: 'Parc Paul Mistral', lat: 45.18558, lon: 5.7376}
};
let points = structuredClone(defaults);
let overlay = false;
let mode = 'bike', selected = 'time', picking = 'origin', result = null;
let routeLayer, pinLayer, networkLayer, localLayer = false, requestId = 0, networkId = 0;
const map = L.map('map', {zoomControl: true}).setView([45.188, 5.735], 13);
const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19
}).addTo(map);
map.attributionControl.addAttribution('&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>');
const canvas = L.canvas({padding: .5});
pinLayer = L.layerGroup().addTo(map);
routeLayer = L.layerGroup().addTo(map);
networkLayer = L.layerGroup();
const bounds = L.latLngBounds([45.155, 5.67], [45.225, 5.79]);

function setMessage(text = '', error = false) {
  $('message').textContent = text;
  $('message').classList.toggle('error', error);
}
function setPoint(field, point) {
  points[field] = point;
  $(field).value = point?.name || '';
  $(field + '-results').hidden = true;
  drawPins();
}
function drawPins() {
  pinLayer.clearLayers();
  for (const [field, point] of Object.entries(points)) {
    if (!point) continue;
    const origin = field === 'origin';
    const html = `<div class="map-pin" style="background:${origin ? '#176957' : '#bc672f'}"><span>${origin ? 'A' : 'B'}</span></div>`;
    L.marker([point.lat, point.lon], {icon: L.divIcon({html, className: '', iconSize: [28, 28], iconAnchor: [14, 26]})})
      .addTo(pinLayer).bindTooltip(point.name);
  }
}
function invalidate() {
  requestId++;
  result = null;
  routeLayer.clearLayers();
  $('results').replaceChildren();
  $('result-count').textContent = '—';
  $('details').hidden = true;
  $('result-actions').hidden = true;
  $('compare-legend').hidden = true;
  document.querySelector('.map-key').hidden = false;
  $('calculate').disabled = false;
  setMessage();
}
async function getJSON(url) {
  const response = await fetch(url);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Une erreur est survenue.');
  return data;
}
function coords(point) { return `${point.lat},${point.lon}`; }
function formatDistance(m) { return m >= 1000 ? (m / 1000).toFixed(2).replace('.', ',') + ' km' : m + ' m'; }
function formatTime(s) { return Math.max(1, Math.round(s / 60)) + ' min'; }

async function calculate() {
  if (!points.origin || !points.destination) {
    setMessage('Sélectionne un lieu dans chaque liste ou clique sur la carte.', true);
    return;
  }
  const id = ++requestId;
  $('calculate').disabled = true;
  setMessage('Calcul des itinéraires…');
  const query = new URLSearchParams({from: coords(points.origin), to: coords(points.destination), mode});
  try {
    const data = await getJSON('/api/route?' + query);
    if (id !== requestId) return;
    result = data;
    selected = 'time';
    setMessage();
    renderRoutes(true);
    saveHistory();
  } catch (error) {
    if (id !== requestId) return;
    result = null;
    routeLayer.clearLayers();
    $('results').replaceChildren();
    $('details').hidden = true;
    $('result-count').textContent = '—';
    setMessage(error.message, true);
  } finally {
    if (id === requestId) $('calculate').disabled = false;
  }
}
function renderRoutes(fit = false) {
  if (!result) return;
  const container = $('results');
  container.replaceChildren();
  $('result-count').textContent = '3 critères';
  for (const key of ['time', 'distance', 'quiet']) {
    const route = result.routes[key];
    const [label, symbol, hint] = labels[key];
    const button = document.createElement('button');
    button.className = 'route-card' + (key === selected ? ' active' : '');
    button.setAttribute('aria-pressed', String(key === selected));
    button.innerHTML = `<div class="card-top"><strong>${label}</strong>${icon(symbol)}</div>
      <div class="card-metrics"><b>${formatTime(route.seconds)}</b><span>· ${formatDistance(route.meters)}</span></div>
      <small>${hint}</small>`;
    button.addEventListener('click', () => { selected = key; renderRoutes(true); });
    container.append(button);
  }
  routeLayer.clearLayers();
  const route = result.routes[selected];
  if (overlay) {
    const styles = {time: {color: '#176957', weight: 6}, distance: {color: '#bf672f', weight: 4, dashArray: '10 7'},
      quiet: {color: '#6851a4', weight: 3, dashArray: '3 8'}};
    for (const key of ['time', 'distance', 'quiet']) {
      L.polyline(result.routes[key].coordinates, {...styles[key], opacity: .95}).addTo(routeLayer);
    }
  } else {
    L.polyline(route.coordinates, {color: '#fff', weight: 9, opacity: .9, interactive: false}).addTo(routeLayer);
    L.polyline(route.coordinates, {color: '#176957', weight: 5, opacity: 1}).addTo(routeLayer);
  }
  if (fit) {
    const all = overlay ? Object.values(result.routes).flatMap(r => r.coordinates) : route.coordinates;
    map.fitBounds(L.latLngBounds(all), {padding: [45, 70], maxZoom: 16});
  }
  $('map-key-label').textContent = labels[selected][0];
  $('result-actions').hidden = false;
  $('compare-legend').hidden = !overlay;
  document.querySelector('.map-key').hidden = overlay;
  $('details').hidden = false;
  $('steps').replaceChildren();
  for (const step of route.steps) {
    const li = document.createElement('li');
    li.textContent = step.name + ' · ' + formatDistance(step.meters);
    $('steps').append(li);
  }
  $('snap-note').textContent = 'Raccordement au réseau · départ ' + result.snap_m[0] +
    ' m, arrivée ' + result.snap_m[1] + ' m. Ces distances sont exclues du trajet.';
}
document.querySelectorAll('[data-mode]').forEach(button => {
  button.addEventListener('click', () => {
    mode = button.dataset.mode;
    document.querySelectorAll('[data-mode]').forEach(b => {
      b.classList.toggle('selected', b === button);
      b.setAttribute('aria-pressed', String(b === button));
    });
    invalidate();
    if (localLayer) refreshNetwork();
    calculate();
  });
});
for (const field of ['origin', 'destination']) {
  let timer, searchId = 0;
  $(field).addEventListener('focus', () => { picking = field; });
  $(field).addEventListener('input', () => {
    points[field] = null;
    picking = field;
    drawPins();
    invalidate();
    clearTimeout(timer);
    const id = ++searchId;
    const text = $(field).value.trim();
    const list = $(field + '-results');
    list.hidden = true;
    if (text.length < 2) return;
    timer = setTimeout(async () => {
      try {
        const matches = await getJSON('/api/places?q=' + encodeURIComponent(text));
        if (id !== searchId) return;
        list.replaceChildren();
        for (const place of matches) {
          const b = document.createElement('button');
          b.type = 'button';
          const title = document.createElement('span');
          title.textContent = place.name;
          const sub = document.createElement('small');
          sub.textContent = kinds[place.kind] || 'Lieu';
          b.append(title, sub);
          b.onclick = () => {
            ++searchId;
            setPoint(field, place);
            picking = field === 'origin' ? 'destination' : 'origin';
            invalidate();
          };
          list.append(b);
        }
        list.hidden = !matches.length;
        if (!matches.length) setMessage('Aucun lieu trouvé. Sélectionne un point sur la carte.');
      } catch (error) { setMessage(error.message, true); }
    }, 220);
  });
  $(field).addEventListener('keydown', event => {
    if (event.key === 'Escape') $(field + '-results').hidden = true;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      $(field + '-results').querySelector('button')?.focus();
    }
  });
  $(field + '-results').addEventListener('keydown', event => {
    if (event.key === 'Escape') { $(field + '-results').hidden = true; $(field).focus(); }
  });
}
document.addEventListener('click', event => {
  for (const field of ['origin', 'destination']) {
    if (!$(field).closest('.field').contains(event.target)) $(field + '-results').hidden = true;
  }
});
$('planner').addEventListener('submit', event => { event.preventDefault(); calculate(); });
$('swap').onclick = () => {
  const old = points.origin;
  setPoint('origin', points.destination);
  setPoint('destination', old);
  invalidate();
  calculate();
};
map.on('click', event => {
  const p = event.latlng;
  if (!bounds.contains(p)) { setMessage('Ce point est hors de la zone étudiée.', true); return; }
  const field = picking;
  setPoint(field, {name: 'Point ' + (field === 'origin' ? 'A' : 'B') + ' · ' + p.lat.toFixed(4) + ', ' + p.lng.toFixed(4),
    lat: p.lat, lon: p.lng});
  picking = field === 'origin' ? 'destination' : 'origin';
  invalidate();
  if (points.origin && points.destination) calculate();
  else setMessage('Sélectionne maintenant le deuxième point.');
});
$('reset-map').onclick = () => map.fitBounds(bounds, {padding: [18, 18]});
let networkTimer;
async function refreshNetwork() {
  if (!localLayer) return;
  const id = ++networkId;
  const b = map.getBounds();
  const bbox = [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()].join(',');
  try {
    const lines = await getJSON('/api/network?' + new URLSearchParams({bbox, mode}));
    if (id !== networkId || !localLayer) return;
    networkLayer.clearLayers();
    L.polyline(lines, {renderer: canvas, color: '#78988c', weight: 1.4, opacity: .65, interactive: false}).addTo(networkLayer);
  } catch (error) { setMessage(error.message, true); }
}
map.on('moveend', () => {
  clearTimeout(networkTimer);
  if (localLayer) networkTimer = setTimeout(refreshNetwork, 200);
});
$('layer-toggle').onclick = () => {
  localLayer = !localLayer;
  $('layer-label').textContent = localLayer ? 'Fond de carte' : 'Réseau';
  if (localLayer) {
    map.removeLayer(tiles);
    networkLayer.addTo(map);
    refreshNetwork();
  } else {
    networkId++;
    map.removeLayer(networkLayer);
    tiles.addTo(map);
  }
};
$('compare-toggle').onclick = () => {
  overlay = !overlay;
  $('compare-toggle').setAttribute('aria-pressed', String(overlay));
  $('compare-toggle').lastChild.textContent = overlay ? ' Vue simple' : ' Superposer';
  renderRoutes(true);
};
$('share').onclick = async () => {
  if (!points.origin || !points.destination) return;
  const url = new URL(location.href);
  url.search = new URLSearchParams({from: coords(points.origin), to: coords(points.destination), mode}).toString();
  try {
    await navigator.clipboard.writeText(url.toString());
    setMessage('Lien du trajet copié.');
  } catch {
    window.prompt('Copie ce lien pour partager le trajet', url.toString());
  }
};
$('export').onclick = () => {
  if (!result) return;
  const route = result.routes[selected];
  const geojson = {type: 'Feature', properties: {mode, criterion: selected, meters: route.meters,
    seconds: route.seconds, attribution: 'OpenStreetMap contributors'},
    geometry: {type: 'LineString', coordinates: route.coordinates.map(([lat, lon]) => [lon, lat])}};
  const url = URL.createObjectURL(new Blob([JSON.stringify(geojson, null, 2)], {type: 'application/geo+json'}));
  const link = document.createElement('a');
  link.href = url; link.download = `grenoble-${mode}-${selected}.geojson`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
function historyItems() {
  try { return JSON.parse(localStorage.getItem('gms-history') || '[]'); } catch { return []; }
}
function saveHistory() {
  const entry = {points: structuredClone(points), mode};
  const items = historyItems().filter(i => JSON.stringify(i) !== JSON.stringify(entry));
  try { localStorage.setItem('gms-history', JSON.stringify([entry, ...items].slice(0, 5))); } catch {}
  renderHistory();
}
function renderHistory() {
  const box = $('history');
  box.replaceChildren();
  const items = historyItems();
  if (!items.length) { box.textContent = 'Aucun trajet enregistré.'; box.className = 'hint'; return; }
  box.className = '';
  for (const item of items) {
    const button = document.createElement('button');
    button.className = 'history-item';
    const title = document.createElement('span');
    title.textContent = item.points.origin.name + ' → ' + item.points.destination.name;
    const sub = document.createElement('small');
    sub.textContent = {bike: 'Vélo', walk: 'À pied', car: 'Voiture'}[item.mode];
    button.append(title, sub);
    button.onclick = () => {
      setPoint('origin', item.points.origin); setPoint('destination', item.points.destination);
      document.querySelector(`[data-mode="${item.mode}"]`).click();
    };
    box.append(button);
  }
}
$('clear-history').onclick = () => {
  try { localStorage.removeItem('gms-history'); } catch {}
  renderHistory();
};
$('about-open').onclick = () => $('about').showModal();
$('about-close').onclick = () => $('about').close();
getJSON('/api/meta').then(meta => {
  $('network-stats').textContent = meta.nodes.toLocaleString('fr-FR') + ' nœuds · ' +
    meta.ways.toLocaleString('fr-FR') + ' voies · instantané ' + meta.timestamp.slice(0, 10);
}).catch(() => {});
const shared = new URLSearchParams(location.search);
if (shared.has('from') && shared.has('to') && ['bike', 'walk', 'car'].includes(shared.get('mode'))) {
  function sharedPoint(key, name) {
    const [lat, lon] = shared.get(key).split(',').map(Number);
    return Number.isFinite(lat) && Number.isFinite(lon) && bounds.contains([lat, lon])
      ? {name, lat, lon} : null;
  }
  const origin = sharedPoint('from', 'Départ partagé');
  const destination = sharedPoint('to', 'Arrivée partagée');
  if (origin && destination) {
    points = {origin, destination};
    mode = shared.get('mode');
    document.querySelectorAll('[data-mode]').forEach(b => {
      b.classList.toggle('selected', b.dataset.mode === mode);
      b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
    });
  }
}
setPoint('origin', points.origin);
setPoint('destination', points.destination);
renderHistory();
calculate();
