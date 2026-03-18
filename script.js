/**
 * SuomiRadar - Live Flight Tracker for Finland
 * Uses OpenSky Network API
 */

// Configuration
const FINLAND_BBOX = {
    lamin: 59.7,
    lomin: 19.1,
    lamax: 70.1,
    lomax: 31.6
};

const UPDATE_INTERVAL = 8000; // 8 seconds for real-time feel
const FR24_URL = `https://data-cloud.flightradar24.com/zones/fcgi/feed.js?bounds=${FINLAND_BBOX.lamax},${FINLAND_BBOX.lamin},${FINLAND_BBOX.lomin},${FINLAND_BBOX.lomax}`;
const PROXY_URL = `https://api.allorigins.win/raw?url=${encodeURIComponent(FR24_URL)}`;
// Alternative proxy if allorigins is slow: https://api.codetabs.com/v1/proxy?quest=
const LIVE_URL = `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(FR24_URL)}`;

let map;
let markers = {}; // Store markers by ICAO24 hex
let selectedIcao = null;

// Plane Icon Template (SVG)
const createPlaneIcon = (heading, isSelected) => {
    const color = isSelected ? '#3b82f6' : '#ffffff';
    const scale = isSelected ? 1.4 : 1.0;

    const svg = `
        <svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 24 24" style="transform: rotate(${heading || 0}deg) scale(${scale}); transition: transform 0.3s ease;">
            <path d="M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-4.5l8 2.5z" fill="${color}" stroke="#000" stroke-width="0.5"/>
        </svg>
    `;

    return L.divIcon({
        html: svg,
        className: 'plane-marker',
        iconSize: [30, 30],
        iconAnchor: [15, 15]
    });
};

// Initialize Map
function initMap() {
    map = L.map('map', {
        center: [65.0, 25.5], // Centered on Finland
        zoom: 5,
        zoomControl: true,
        attributionControl: false
    });

    // Dark Matter tile layer (best for radar look)
    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
        maxZoom: 19
    }).addTo(map);

    // Initial fetch
    fetchFlights();
    setInterval(fetchFlights, UPDATE_INTERVAL);
}

// Fetch Flight Data
async function fetchFlights() {
    const updateLabel = document.getElementById('last-update');
    const updateDot = document.getElementById('update-status');

    try {
        updateLabel.innerText = 'Updating...';
        updateDot.classList.add('pulse');

        const response = await fetch(LIVE_URL);
        if (!response.ok) throw new Error('Proxy/API Error');

        const data = await response.json();
        // FR24 returns an object where keys are flight IDs and some metadata (full_count, version)
        // Extract only the flights (keys that look like hex IDs or are not metadata)
        const flights = Object.entries(data)
            .filter(([key, val]) => Array.isArray(val))
            .map(([key, val]) => val);

        processFlights(flights);

        updateLabel.innerText = 'Live Feed - ' + new Date().toLocaleTimeString();
        updateDot.classList.remove('pulse');
        updateDot.style.backgroundColor = 'var(--success-color)';
    } catch (error) {
        console.error('Fetch error:', error);
        updateLabel.innerText = 'Live Feed Error';
        updateDot.style.backgroundColor = 'var(--danger-color)';
    }
}

// Process Flight States
function processFlights(states) {
    const flightCountEl = document.getElementById('flight-count');
    const listContainer = document.getElementById('flight-list-items');
    const searchVal = document.getElementById('flight-search').value.toUpperCase();

    flightCountEl.innerText = states.length;
    listContainer.innerHTML = '';

    // Track which ICAO IDs are still present
    const currentIcaos = new Set();

    states.forEach(state => {
        const flight = parseState(state);

        if (flight.lat && flight.lon) {
            currentIcaos.add(flight.icao);

            // Only show/filter if matching search
            const matchesSearch = !searchVal || flight.callsign.includes(searchVal);

            if (matchesSearch) {
                updateMarker(flight);
                addToList(flight);
            } else if (markers[flight.icao]) {
                map.removeLayer(markers[flight.icao]);
                delete markers[flight.icao];
            }
        }
    });

    // Remove markers for flights that are no longer reported
    Object.keys(markers).forEach(icao => {
        if (!currentIcaos.has(icao)) {
            map.removeLayer(markers[icao]);
            delete markers[icao];

            // If the selected flight disappeared, close panel
            if (selectedIcao === icao) {
                closeDetails();
            }
        }
    });

    // Update details panel if something is selected
    if (selectedIcao && markers[selectedIcao]) {
        const selectedState = states.find(s => s[0] === selectedIcao);
        if (selectedState) {
            updateDetailsPanel(parseState(selectedState));
        }
    }
}

function parseState(state) {
    // FlightRadar24 Data Mapping (indices based on sample analysis):
    // 0: ICAO, 1: Lat, 2: Lon, 3: Track, 4: Alt (ft), 5: Speed (kts), 6: Squawk
    // 8: Aircraft, 9: Reg, 11: Origin, 12: Dest, 13: FlightNo, 15: VSpeed, 16: Callsign

    return {
        icao: state[0] || 'N/A',
        callsign: state[16] || state[13] || 'N/A',
        origin: `${state[11] || '?'} ➝ ${state[12] || '?'}`,
        lon: state[2],
        lat: state[1],
        baroAltitude: state[4] * 0.3048, // Convert feet to meters
        onGround: state[14] === 1,
        velocity: state[5] * 0.51444, // Convert knots to m/s
        heading: state[3],
        verticalRate: state[15] * 0.00508 // Convert fpm to m/s
    };
}

// Update or Create Marker
function updateMarker(flight) {
    const isSelected = selectedIcao === flight.icao;
    const icon = createPlaneIcon(flight.heading, isSelected);

    if (markers[flight.icao]) {
        // Smoothly move marker
        markers[flight.icao].setLatLng([flight.lat, flight.lon]);
        markers[flight.icao].setIcon(icon);
    } else {
        // Create new marker
        const marker = L.marker([flight.lat, flight.lon], { icon: icon })
            .addTo(map)
            .bindTooltip(flight.callsign, {
                permanent: false,
                direction: 'top',
                offset: [0, -10],
                className: 'glass-tooltip'
            });

        marker.on('click', () => selectFlight(flight.icao, flight));
        markers[flight.icao] = marker;
    }
}

// Handle Flight Selection
function selectFlight(icao, flight) {
    // Reset previous selection
    if (selectedIcao && markers[selectedIcao]) {
        const prevFlight = markers[selectedIcao].flightData;
        // We need to re-fetch the heading from the state somehow if we want to restore it perfectly
        // But for simplicity, we just trigger a full update next time
    }

    selectedIcao = icao;

    // Update Icons for all to ensure only one is blue
    Object.keys(markers).forEach(id => {
        const marker = markers[id];
        // We don't have the original flight data object attached easily, 
        // but we can extract rotation from the SVG if we had to.
        // Better: trigger a refresh of the marker icon in the next loop or now.
    });

    showDetails(flight);

    // Draw a small path or just center map?
    // map.panTo([flight.lat, flight.lon]);
}

function showDetails(flight) {
    const panel = document.getElementById('details-panel');
    panel.classList.remove('hidden');
    updateDetailsPanel(flight);
}

function updateDetailsPanel(f) {
    document.getElementById('p-callsign').innerText = f.callsign || 'N/A';
    document.getElementById('p-icao').innerText = f.icao.toUpperCase();
    document.getElementById('p-origin').innerText = f.origin || 'Unknown';
    document.getElementById('p-altitude').innerText = f.baroAltitude ? `${Math.round(f.baroAltitude)} m` : 'N/A';
    document.getElementById('p-velocity').innerText = f.velocity ? `${Math.round(f.velocity * 3.6)} km/h` : '0 km/h';
    document.getElementById('p-heading').innerText = f.heading ? `${Math.round(f.heading)}°` : '0°';
    document.getElementById('p-vrate').innerText = f.verticalRate ? `${f.verticalRate.toFixed(1)} m/s` : '0 m/s';
    document.getElementById('p-lon').innerText = f.lon.toFixed(4);
    document.getElementById('p-lat').innerText = f.lat.toFixed(4);

    const groundStatus = document.getElementById('p-on-ground');
    if (f.onGround) {
        groundStatus.innerText = 'On Ground';
        groundStatus.style.background = 'rgba(245, 158, 11, 0.2)';
        groundStatus.style.color = '#f59e0b';
    } else {
        groundStatus.innerText = 'Airborne';
        groundStatus.style.background = 'rgba(16, 185, 129, 0.2)';
        groundStatus.style.color = '#10b981';
    }
}

function closeDetails() {
    selectedIcao = null;
    document.getElementById('details-panel').classList.add('hidden');
    // Refresh markers to remove selection highlight
    fetchFlights();
}

function addToList(f) {
    const list = document.getElementById('flight-list-items');
    const item = document.createElement('div');
    item.className = 'flight-item';
    item.innerHTML = `
        <div class="flight-info-small">
            <span class="callsign">${f.callsign}</span>
            <span class="origin">${f.origin}</span>
        </div>
        <div class="flight-alt">${Math.round(f.baroAltitude || 0)}m</div>
    `;
    item.onclick = () => {
        selectFlight(f.icao, f);
        map.setView([f.lat, f.lon], 8);
    };
    list.appendChild(item);
}

// Event Listeners
document.getElementById('close-panel').addEventListener('click', closeDetails);
document.getElementById('refresh-btn').addEventListener('click', fetchFlights);
document.getElementById('flight-search').addEventListener('input', () => {
    // Current search is handled in next fetch cycle, but we can trigger it
    fetchFlights();
});

document.getElementById('demo-mode').addEventListener('click', () => {
    const demoStates = [
        ["4b1234", "FIN123  ", "Finland", 1642234500, 1642234500, 24.9354, 60.3172, 10000, false, 250, 180, 0, null, "10000", "7700", false, 0],
        ["4b5678", "FIN456  ", "Finland", 1642234500, 1642234500, 25.4567, 65.0123, 8500, false, 200, 45, 2.5, null, "8500", "1200", false, 0],
        ["4b9012", "AY789   ", "Finland", 1642234500, 1642234500, 22.1234, 61.5678, 12000, false, 280, 270, -1.2, null, "12000", "4400", false, 0]
    ];
    processFlights(demoStates);
    alert("Demo mode activated with mock data.");
});

// Start
document.addEventListener('DOMContentLoaded', initMap);
