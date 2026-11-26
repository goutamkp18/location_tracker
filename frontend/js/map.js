// Live Location Tracker - Real-time Map Controller (Gangadhar)
document.addEventListener("DOMContentLoaded", async () => {
    const urlParams = new URLSearchParams(window.location.search);
    const targetId = urlParams.get("id");

    const targetIdDisplay = document.querySelector("#target-id-display");
    const statusText = document.querySelector("#status-text");
    const displayLat = document.querySelector("#display-lat");
    const displayLng = document.querySelector("#display-lng");
    const displayTime = document.querySelector("#display-time");
    const btnRecenter = document.querySelector("#btn-recenter");

    if (!targetId) {
        alert("No target ID specified. Returning to dashboard.");
        window.location.href = "/";
        return;
    }

    targetIdDisplay.textContent = targetId;

    // Default center before data arrives
    let currentLatLng = [20.5937, 78.9629]; // Default India fallback
    let currentZoom = 14;
    let pathCoordinates = [];

    // Initialize Leaflet Map
    const map = L.map("map", {
        zoomControl: true,
        attributionControl: false
    }).setView(currentLatLng, 5);

    // Dark/Clean OpenStreetMap Tiles
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19
    }).addTo(map);

    // Custom Glowing Radar Pulse Marker
    const radarIcon = L.divIcon({
        className: 'custom-radar-marker',
        iconSize: [24, 24],
        iconAnchor: [12, 12]
    });

    let marker = null;
    let pathLine = L.polyline([], {
        color: '#3b82f6',
        weight: 4,
        opacity: 0.7,
        dashArray: '6, 8',
        lineCap: 'round'
    }).addTo(map);

    // Update Map with Coordinates
    function updateLocation(lat, lng, timestamp) {
        const numericLat = parseFloat(lat);
        const numericLng = parseFloat(lng);
        if (isNaN(numericLat) || isNaN(numericLng)) return;

        currentLatLng = [numericLat, numericLng];
        pathCoordinates.push(currentLatLng);
        pathLine.setLatLngs(pathCoordinates);

        displayLat.textContent = numericLat.toFixed(6);
        displayLng.textContent = numericLng.toFixed(6);
        displayTime.textContent = timestamp ? new Date(timestamp).toLocaleTimeString() : new Date().toLocaleTimeString();

        if (!marker) {
            marker = L.marker(currentLatLng, { icon: radarIcon }).addTo(map);
            marker.bindPopup(`<b>${targetId}</b><br>Live GPS Location`).openPopup();
            map.setView(currentLatLng, currentZoom);
        } else {
            marker.setLatLng(currentLatLng);
        }

        // Pulse animation state in header
        statusText.textContent = "Updating Ping...";
        statusText.style.color = "#38bdf8";
        setTimeout(() => {
            statusText.textContent = "Live Tracking";
            statusText.style.color = "#34d399";
        }, 1500);
    }

    // Recenter button
    btnRecenter.addEventListener("click", () => {
        if (marker) {
            map.flyTo(currentLatLng, 16, { animate: true, duration: 1.2 });
        }
    });

    // 1. Fetch initial target location from REST API
    try {
        const res = await fetch(`/api/targets/${encodeURIComponent(targetId)}`);
        if (res.status === 401) {
            window.location.href = "/login";
            return;
        }
        if (res.ok) {
            const data = await res.json();
            if (data.target) {
                const target = data.target;
                if (target.history && target.history.length > 0) {
                    target.history.forEach(h => pathCoordinates.push([h.lat, h.lng]));
                }
                updateLocation(target.lat, target.lng, target.lastSeen);
            }
        }
    } catch (err) {
        console.error("Error fetching initial target data:", err);
    }

    // 2. Connect Socket.IO for live coordinate streaming
    const socket = io("", {
        transports: ['websocket', 'polling']
    });

    socket.on("connect", () => {
        console.log("Socket connected for live map stream");
    });

    socket.on("map-data", (data) => {
        if (data.id === targetId) {
            updateLocation(data.lat, data.lng, data.lastSeen);
        }
    });
});
