const CACHE_NAME = 'dinamo-bus-v1';
const TILE_CACHE = 'dinamo-tiles-v1';

// Ressources à mettre en cache immédiatement
const STATIC_ASSETS = [
    '/',
    '/index.html',
    '/styles.css',
    '/app.js',
    '/manifest.json',
    '/icons/icon-192.png',
    '/icons/icon-512.png',
    'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
    'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'
];

// Coordonnées du centre et rayon pour le pré-cache des tuiles
const CENTER = { lat: 48.4564, lng: -2.0489 };
const RADIUS_KM = 50;

// Installation du Service Worker
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(cache => {
                console.log('Cache ouvert, ajout des ressources statiques');
                return cache.addAll(STATIC_ASSETS);
            })
            .then(() => {
                // Pré-charger les tuiles pour la zone
                return precacheTiles();
            })
            .then(() => self.skipWaiting())
    );
});

// Activation
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then(cacheNames => {
                return Promise.all(
                    cacheNames
                        .filter(name => name !== CACHE_NAME && name !== TILE_CACHE)
                        .map(name => caches.delete(name))
                );
            })
            .then(() => self.clients.claim())
    );
});

// Interception des requêtes
self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);

    // Stratégie pour les tuiles de carte
    if (url.hostname.includes('tile.openstreetmap.org')) {
        event.respondWith(handleTileRequest(event.request));
        return;
    }

    // Stratégie pour l'API GeoJSON
    if (url.hostname.includes('transport.data.gouv.fr')) {
        event.respondWith(handleApiRequest(event.request));
        return;
    }

    // Stratégie pour les ressources statiques
    event.respondWith(handleStaticRequest(event.request));
});

// Gestion des tuiles - Cache First, puis réseau
async function handleTileRequest(request) {
    const cache = await caches.open(TILE_CACHE);
    const cached = await cache.match(request);

    if (cached) {
        // Mettre à jour en arrière-plan
        fetchAndCache(request, cache);
        return cached;
    }

    try {
        const response = await fetch(request);
        if (response.ok) {
            cache.put(request, response.clone());
        }
        return response;
    } catch (error) {
        // Retourner une tuile de placeholder si hors ligne
        return new Response('', { status: 503 });
    }
}

// Gestion des requêtes API - Network First avec fallback cache
async function handleApiRequest(request) {
    const cache = await caches.open(CACHE_NAME);

    try {
        const response = await fetch(request);
        if (response.ok) {
            cache.put(request, response.clone());
        }
        return response;
    } catch (error) {
        const cached = await cache.match(request);
        if (cached) {
            return cached;
        }
        throw error;
    }
}

// Gestion des ressources statiques - Cache First
async function handleStaticRequest(request) {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);

    if (cached) {
        return cached;
    }

    try {
        const response = await fetch(request);
        if (response.ok) {
            cache.put(request, response.clone());
        }
        return response;
    } catch (error) {
        // Page hors ligne pour la navigation
        if (request.mode === 'navigate') {
            return cache.match('/index.html');
        }
        throw error;
    }
}

// Mise à jour du cache en arrière-plan
async function fetchAndCache(request, cache) {
    try {
        const response = await fetch(request);
        if (response.ok) {
            cache.put(request, response);
        }
    } catch (error) {
        // Ignorer les erreurs réseau en arrière-plan
    }
}

// Pré-cache des tuiles pour la zone
async function precacheTiles() {
    const cache = await caches.open(TILE_CACHE);
    const tiles = getTilesToCache();

    console.log(`Pré-chargement de ${tiles.length} tuiles...`);

    // Charger les tuiles par lots pour éviter de surcharger le réseau
    const batchSize = 10;
    for (let i = 0; i < tiles.length; i += batchSize) {
        const batch = tiles.slice(i, i + batchSize);
        await Promise.all(
            batch.map(async (url) => {
                try {
                    const response = await fetch(url);
                    if (response.ok) {
                        await cache.put(url, response);
                    }
                } catch (error) {
                    // Ignorer les erreurs individuelles
                }
            })
        );
    }

    console.log('Pré-chargement des tuiles terminé');
}

// Calculer les tuiles à mettre en cache
function getTilesToCache() {
    const tiles = [];
    const zoomLevels = [9, 10, 11, 12]; // Niveaux de zoom principaux

    for (const z of zoomLevels) {
        const tilesInRadius = getTilesInRadius(CENTER.lat, CENTER.lng, RADIUS_KM, z);
        tilesInRadius.forEach(({ x, y }) => {
            tiles.push(`https://a.tile.openstreetmap.org/${z}/${x}/${y}.png`);
        });
    }

    return tiles;
}

// Obtenir les tuiles dans un rayon
function getTilesInRadius(lat, lng, radiusKm, zoom) {
    const tiles = [];
    const centerTile = latLngToTile(lat, lng, zoom);

    // Calculer le nombre de tuiles à couvrir
    const metersPerPixel = 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, zoom);
    const tileSize = 256; // pixels
    const metersPerTile = metersPerPixel * tileSize;
    const tilesRadius = Math.ceil((radiusKm * 1000) / metersPerTile);

    for (let dx = -tilesRadius; dx <= tilesRadius; dx++) {
        for (let dy = -tilesRadius; dy <= tilesRadius; dy++) {
            const x = centerTile.x + dx;
            const y = centerTile.y + dy;

            // Vérifier que la tuile est dans les limites
            const maxTile = Math.pow(2, zoom);
            if (x >= 0 && x < maxTile && y >= 0 && y < maxTile) {
                tiles.push({ x, y });
            }
        }
    }

    return tiles;
}

// Convertir lat/lng en coordonnées de tuile
function latLngToTile(lat, lng, zoom) {
    const n = Math.pow(2, zoom);
    const x = Math.floor((lng + 180) / 360 * n);
    const latRad = lat * Math.PI / 180;
    const y = Math.floor((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n);
    return { x, y };
}

// Message pour forcer la mise à jour
self.addEventListener('message', (event) => {
    if (event.data === 'skipWaiting') {
        self.skipWaiting();
    }
});
