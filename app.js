// Configuration
const CONFIG = {
    center: [48.4564, -2.0489],
    radius: 50, // km
    zoom: 11,
    minZoom: 9,
    maxZoom: 18,
    geojsonUrl: 'https://transport.data.gouv.fr/resources/conversions/79545/GeoJSON',
    tileUrl: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://openstreetmap.org/copyright">OpenStreetMap</a>'
};

// Couleurs des lignes de bus
const LINE_COLORS = {
    '1': '#e74c3c',
    '2': '#3498db',
    '3': '#2ecc71',
    '4': '#9b59b6',
    '5': '#f39c12',
    '6': '#1abc9c',
    '7': '#e91e63',
    '8': '#00bcd4',
    '9': '#ff5722',
    '10': '#795548',
    'A': '#e74c3c',
    'B': '#3498db',
    'C': '#2ecc71',
    'D': '#9b59b6',
    'default': '#1a73e8'
};

// Variables globales
let map;
let stopsLayer;
let linesLayer;
let userMarker;
let selectedMarker;
let stopsData = [];
let linesData = [];

// Initialisation
document.addEventListener('DOMContentLoaded', init);

async function init() {
    initMap();
    initServiceWorker();
    initEventListeners();
    await loadData();
    hideLoading();
}

// Initialisation de la carte
function initMap() {
    map = L.map('map', {
        center: CONFIG.center,
        zoom: CONFIG.zoom,
        minZoom: CONFIG.minZoom,
        maxZoom: CONFIG.maxZoom,
        zoomControl: true
    });

    // Tuiles OSM
    L.tileLayer(CONFIG.tileUrl, {
        attribution: CONFIG.attribution,
        maxZoom: CONFIG.maxZoom
    }).addTo(map);

    // Cercle de rayon 50km
    L.circle(CONFIG.center, {
        radius: CONFIG.radius * 1000,
        color: '#1a73e8',
        fillColor: '#1a73e8',
        fillOpacity: 0.05,
        weight: 2,
        dashArray: '10, 10'
    }).addTo(map);

    // Couches pour les lignes et arrêts
    linesLayer = L.layerGroup().addTo(map);
    stopsLayer = L.layerGroup().addTo(map);
}

// Service Worker
function initServiceWorker() {
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('sw.js')
            .then(reg => console.log('Service Worker enregistré:', reg.scope))
            .catch(err => console.error('Erreur SW:', err));
    }
}

// Event listeners
function initEventListeners() {
    // Bouton GPS
    document.getElementById('gps-btn').addEventListener('click', locateUser);

    // Fermeture du drawer
    document.getElementById('close-drawer').addEventListener('click', closeDrawer);
    document.getElementById('drawer-overlay').addEventListener('click', closeDrawer);

    // Toggle légende
    document.getElementById('legend-toggle').addEventListener('click', toggleLegend);

    // Fermer légende en cliquant ailleurs
    document.addEventListener('click', (e) => {
        const legend = document.getElementById('legend');
        if (!legend.contains(e.target)) {
            document.getElementById('legend-content').classList.add('hidden');
        }
    });

    // Gestes sur le drawer
    initDrawerGestures();
}

// Chargement des données
async function loadData() {
    try {
        // Essayer de charger depuis le cache local d'abord
        let geojson = await loadFromCache();

        if (!geojson) {
            // Charger depuis l'API
            const response = await fetch(CONFIG.geojsonUrl);
            if (!response.ok) throw new Error('Erreur de chargement');
            geojson = await response.json();

            // Sauvegarder en cache
            saveToCache(geojson);
        }

        processGeoJSON(geojson);
        displayStops();
        displayLines();
        updateLegend();

    } catch (error) {
        console.error('Erreur chargement données:', error);
        showError('Impossible de charger les données. Vérifiez votre connexion.');
    }
}

// Cache local
async function loadFromCache() {
    try {
        const cached = localStorage.getItem('dinamo_geojson');
        if (cached) {
            const { data, timestamp } = JSON.parse(cached);
            // Cache valide 24h
            if (Date.now() - timestamp < 24 * 60 * 60 * 1000) {
                console.log('Données chargées depuis le cache');
                return data;
            }
        }
    } catch (e) {
        console.error('Erreur lecture cache:', e);
    }
    return null;
}

function saveToCache(data) {
    try {
        localStorage.setItem('dinamo_geojson', JSON.stringify({
            data,
            timestamp: Date.now()
        }));
    } catch (e) {
        console.error('Erreur sauvegarde cache:', e);
    }
}

// Traitement du GeoJSON
function processGeoJSON(geojson) {
    stopsData = [];
    linesData = [];

    const linesMap = new Map();

    geojson.features.forEach(feature => {
        const props = feature.properties || {};
        const geom = feature.geometry;

        if (geom.type === 'Point') {
            // C'est un arrêt
            stopsData.push({
                id: props.stop_id || props.id || Math.random().toString(36),
                name: props.stop_name || props.name || 'Arrêt',
                coords: [geom.coordinates[1], geom.coordinates[0]],
                lines: extractLines(props),
                properties: props
            });
        } else if (geom.type === 'LineString' || geom.type === 'MultiLineString') {
            // C'est une ligne
            const lineId = props.route_id || props.route_short_name || props.line_id;
            const lineName = props.route_short_name || props.route_long_name || props.name || lineId;

            if (lineId && !linesMap.has(lineId)) {
                linesMap.set(lineId, {
                    id: lineId,
                    name: lineName,
                    longName: props.route_long_name || '',
                    color: props.route_color ? `#${props.route_color}` : getLineColor(lineName),
                    coordinates: geom.type === 'LineString'
                        ? geom.coordinates.map(c => [c[1], c[0]])
                        : geom.coordinates.map(line => line.map(c => [c[1], c[0]]))
                });
            }
        }
    });

    linesData = Array.from(linesMap.values());
    console.log(`Chargé: ${stopsData.length} arrêts, ${linesData.length} lignes`);
}

function extractLines(props) {
    const lines = [];

    // Différents formats possibles
    if (props.route_short_name) {
        lines.push(props.route_short_name);
    }
    if (props.routes) {
        if (Array.isArray(props.routes)) {
            props.routes.forEach(r => {
                if (r.route_short_name) lines.push(r.route_short_name);
            });
        }
    }
    if (props.line) {
        lines.push(props.line);
    }

    return [...new Set(lines)];
}

function getLineColor(lineName) {
    return LINE_COLORS[lineName] || LINE_COLORS[lineName?.toString()] || LINE_COLORS.default;
}

// Affichage des arrêts
function displayStops() {
    stopsLayer.clearLayers();

    stopsData.forEach(stop => {
        const icon = L.divIcon({
            className: 'bus-stop-marker',
            iconSize: [24, 24],
            iconAnchor: [12, 12]
        });

        const marker = L.marker(stop.coords, { icon })
            .on('click', () => openStopDrawer(stop, marker));

        stopsLayer.addLayer(marker);
        stop.marker = marker;
    });
}

// Affichage des lignes
function displayLines() {
    linesLayer.clearLayers();

    linesData.forEach(line => {
        const coords = line.coordinates;

        if (Array.isArray(coords[0][0])) {
            // MultiLineString
            coords.forEach(segment => {
                L.polyline(segment, {
                    color: line.color,
                    weight: 4,
                    opacity: 0.7
                }).addTo(linesLayer);
            });
        } else {
            // LineString
            L.polyline(coords, {
                color: line.color,
                weight: 4,
                opacity: 0.7
            }).addTo(linesLayer);
        }
    });
}

// Mise à jour de la légende
function updateLegend() {
    const container = document.getElementById('legend-lines');
    container.innerHTML = '';

    linesData.forEach(line => {
        const item = document.createElement('div');
        item.className = 'legend-line';
        item.innerHTML = `
            <div class="legend-color" style="background: ${line.color}"></div>
            <span class="legend-name">Ligne ${line.name}</span>
        `;
        container.appendChild(item);
    });

    // Si pas de lignes, afficher un message
    if (linesData.length === 0) {
        container.innerHTML = '<p style="color: #999; font-size: 12px;">Aucune ligne disponible</p>';
    }
}

function toggleLegend() {
    const content = document.getElementById('legend-content');
    content.classList.toggle('hidden');
}

// Localisation GPS
function locateUser() {
    const btn = document.getElementById('gps-btn');
    btn.classList.add('locating');

    if (!navigator.geolocation) {
        alert('La géolocalisation n\'est pas supportée');
        btn.classList.remove('locating');
        return;
    }

    navigator.geolocation.getCurrentPosition(
        (position) => {
            const { latitude, longitude } = position.coords;

            // Supprimer l'ancien marqueur
            if (userMarker) {
                map.removeLayer(userMarker);
            }

            // Créer le marqueur utilisateur
            const icon = L.divIcon({
                className: 'user-location',
                iconSize: [16, 16],
                iconAnchor: [8, 8]
            });

            userMarker = L.marker([latitude, longitude], { icon }).addTo(map);

            // Centrer la carte
            map.setView([latitude, longitude], 15);

            btn.classList.remove('locating');
        },
        (error) => {
            console.error('Erreur géolocalisation:', error);
            alert('Impossible d\'obtenir votre position');
            btn.classList.remove('locating');
        },
        {
            enableHighAccuracy: true,
            timeout: 10000,
            maximumAge: 60000
        }
    );
}

// Drawer
function openStopDrawer(stop, marker) {
    // Désélectionner l'ancien marqueur
    if (selectedMarker) {
        selectedMarker.getElement()?.classList.remove('selected');
    }

    // Sélectionner le nouveau
    selectedMarker = marker;
    marker.getElement()?.classList.add('selected');

    // Centrer sur l'arrêt
    map.setView(stop.coords, Math.max(map.getZoom(), 15));

    // Mettre à jour le drawer
    document.getElementById('station-name').textContent = stop.name;

    // Afficher les horaires
    displaySchedule(stop);

    // Ouvrir le drawer
    document.getElementById('drawer').classList.add('open');
    document.getElementById('drawer-overlay').classList.add('visible');
}

function closeDrawer() {
    document.getElementById('drawer').classList.remove('open');
    document.getElementById('drawer-overlay').classList.remove('visible');

    if (selectedMarker) {
        selectedMarker.getElement()?.classList.remove('selected');
        selectedMarker = null;
    }
}

function displaySchedule(stop) {
    const container = document.getElementById('schedule-list');

    // Générer des horaires fictifs (dans une vraie app, on utiliserait une API GTFS-RT)
    const schedules = generateMockSchedule(stop);

    if (schedules.length === 0) {
        container.innerHTML = `
            <div class="no-schedule">
                <svg viewBox="0 0 24 24" width="48" height="48">
                    <path fill="currentColor" d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/>
                </svg>
                <p>Aucun passage prévu</p>
            </div>
        `;
        return;
    }

    container.innerHTML = schedules.map(s => `
        <div class="schedule-item">
            <div class="line-badge" style="background: ${s.color}">${s.line}</div>
            <div class="schedule-info">
                <div class="schedule-destination">${s.destination}</div>
                <div class="schedule-time">${s.time}</div>
            </div>
            <div class="schedule-wait">
                <div class="wait-time">${s.waitTime}</div>
                <div class="wait-label">min</div>
            </div>
        </div>
    `).join('');
}

function generateMockSchedule(stop) {
    const schedules = [];
    const now = new Date();

    // Utiliser les lignes de l'arrêt ou en générer
    const lines = stop.lines.length > 0 ? stop.lines : ['1', '2'];

    const destinations = [
        'Centre-ville', 'Gare', 'Hôpital', 'Université',
        'Zone commerciale', 'Mairie', 'Plage', 'Port'
    ];

    lines.forEach((line, index) => {
        // 2-3 prochains passages par ligne
        const numPassages = 2 + Math.floor(Math.random() * 2);

        for (let i = 0; i < numPassages; i++) {
            const waitMinutes = 3 + Math.floor(Math.random() * 25) + (i * 15);
            const arrivalTime = new Date(now.getTime() + waitMinutes * 60000);

            schedules.push({
                line: line,
                color: getLineColor(line),
                destination: destinations[Math.floor(Math.random() * destinations.length)],
                time: arrivalTime.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
                waitTime: waitMinutes
            });
        }
    });

    // Trier par temps d'attente
    schedules.sort((a, b) => a.waitTime - b.waitTime);

    return schedules.slice(0, 6); // Max 6 prochains
}

// Gestes drawer
function initDrawerGestures() {
    const drawer = document.getElementById('drawer');
    const handle = document.getElementById('drawer-handle');
    let startY = 0;
    let currentY = 0;
    let isDragging = false;

    handle.addEventListener('touchstart', (e) => {
        startY = e.touches[0].clientY;
        isDragging = true;
        drawer.style.transition = 'none';
    });

    document.addEventListener('touchmove', (e) => {
        if (!isDragging) return;
        currentY = e.touches[0].clientY;
        const diff = currentY - startY;

        if (diff > 0) {
            drawer.style.transform = `translateY(${diff}px)`;
        }
    });

    document.addEventListener('touchend', () => {
        if (!isDragging) return;
        isDragging = false;
        drawer.style.transition = '';
        drawer.style.transform = '';

        const diff = currentY - startY;
        if (diff > 100) {
            closeDrawer();
        }
    });
}

// Utilitaires
function hideLoading() {
    document.getElementById('loading').classList.add('hidden');
}

function showError(message) {
    const loading = document.getElementById('loading');
    loading.innerHTML = `
        <svg viewBox="0 0 24 24" width="48" height="48" style="color: #e74c3c;">
            <path fill="currentColor" d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/>
        </svg>
        <p style="color: #e74c3c; margin-top: 16px;">${message}</p>
        <button onclick="location.reload()" style="margin-top: 16px; padding: 12px 24px; background: #1a73e8; color: white; border: none; border-radius: 8px; cursor: pointer;">
            Réessayer
        </button>
    `;
}
