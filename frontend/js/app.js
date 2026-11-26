/**
 * LiveTracker - Mobile Application Controller
 * Developed by Gangadhar
 * Material 3 / Google Maps Inspired Real-time Location Application
 */

(function () {
    "use strict";

    // ==================== STATE MANAGEMENT ====================
    const state = {
        user: null,
        token: localStorage.getItem("livetracker_auth_token") || null,
        serverUrl: localStorage.getItem("livetracker_server_url") || "",
        currentTab: "tab-home",
        sessions: {},
        selectedDeviceId: null,
        followTarget: true,
        // Current device's active transparent location-sharing session
        activeSharing: JSON.parse(localStorage.getItem("livetracker_active_sharing") || "null"),
        sharingWatchId: null,
        sharingIntervalId: null,
        map: null,
        mapMarkers: {},
        mapPolylines: {},
        socket: null
    };

    // ==================== API HELPERS ====================
    function getServerUrl() {
        if (state.serverUrl) {
            return state.serverUrl.replace(/\/+$/, "");
        }
        // In Capacitor Android, window.location.origin might be 'https://localhost' or 'capacitor://localhost'
        const isCapacitor = window.Capacitor !== undefined || window.location.protocol === "capacitor:";
        if (isCapacitor) {
            return "http://localhost:6589";
        }
        return window.location.origin;
    }

    async function apiRequest(endpoint, options = {}) {
        const baseUrl = getServerUrl();
        const url = `${baseUrl}${endpoint}`;

        const headers = {
            "Content-Type": "application/json",
            ...(options.headers || {})
        };

        if (state.token) {
            headers["Authorization"] = `Bearer ${state.token}`;
        }

        try {
            const response = await fetch(url, { ...options, headers });
            const data = await response.json().catch(() => ({}));

            if (response.status === 401 && !endpoint.includes("/api/auth/login")) {
                handleLogout();
                showToast("Session expired. Please sign in.", "error");
                throw new Error("UNAUTHORIZED");
            }

            return { ok: response.ok, status: response.status, data };
        } catch (err) {
            console.error(`API Error [${endpoint}]:`, err);
            throw err;
        }
    }

    // ==================== TOAST NOTIFICATIONS ====================
    function showToast(message, type = "success") {
        const container = document.getElementById("toast-container");
        if (!container) return;

        const toast = document.createElement("div");
        toast.className = `toast toast-${type}`;

        const iconSvg = type === "success" 
            ? `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6L9 17l-5-5"/></svg>`
            : `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`;

        toast.innerHTML = `${iconSvg}<span>${message}</span>`;
        container.appendChild(toast);

        setTimeout(() => {
            toast.style.opacity = "0";
            toast.style.transform = "translateY(-10px)";
            toast.style.transition = "all 0.3s ease";
            setTimeout(() => toast.remove(), 300);
        }, 3200);
    }

    // ==================== THEME MANAGEMENT ====================
    function initTheme() {
        const savedTheme = localStorage.getItem("livetracker_theme") || "system";
        applyTheme(savedTheme);

        document.getElementById("theme-btn-dark")?.addEventListener("click", () => applyTheme("dark"));
        document.getElementById("theme-btn-light")?.addEventListener("click", () => applyTheme("light"));
        document.getElementById("theme-btn-system")?.addEventListener("click", () => applyTheme("system"));
    }

    function applyTheme(theme) {
        localStorage.setItem("livetracker_theme", theme);
        const body = document.body;

        if (theme === "dark") {
            body.classList.remove("theme-light");
        } else if (theme === "light") {
            body.classList.add("theme-light");
        } else {
            // System Default
            if (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches) {
                body.classList.add("theme-light");
            } else {
                body.classList.remove("theme-light");
            }
        }
    }

    // ==================== NAVIGATION CONTROLLER ====================
    function initNavigation() {
        const navItems = document.querySelectorAll(".nav-item");
        navItems.forEach((btn) => {
            btn.addEventListener("click", () => {
                const targetTab = btn.getAttribute("data-tab");
                switchTab(targetTab);
            });
        });

        // Quick action buttons
        document.getElementById("action-start-sharing")?.addEventListener("click", () => switchTab("tab-share"));
        document.getElementById("action-view-map")?.addEventListener("click", () => switchTab("tab-map"));
        document.getElementById("btn-empty-start-share")?.addEventListener("click", () => switchTab("tab-share"));
    }

    function switchTab(tabId) {
        if (state.currentTab === tabId) return;

        // Hide all tabs
        document.querySelectorAll(".tab-content").forEach((tab) => tab.classList.remove("active"));
        // Remove active class from nav buttons
        document.querySelectorAll(".nav-item").forEach((btn) => {
            btn.classList.toggle("active", btn.getAttribute("data-tab") === tabId);
        });

        const activeTabEl = document.getElementById(tabId);
        if (activeTabEl) {
            activeTabEl.classList.add("active");
            state.currentTab = tabId;

            // Invalidate Leaflet Map Size when switching to map tab
            if (tabId === "tab-map") {
                setTimeout(() => {
                    if (state.map) {
                        state.map.invalidateSize();
                        centerSelectedTarget();
                    } else {
                        initLeafletMap();
                    }
                }, 150);
            }

            if (tabId === "tab-devices") {
                renderDevicesTab();
            }
        }
    }

    // ==================== AUTHENTICATION FLOW ====================
    async function checkAuthStatus() {
        if (!state.token) {
            showAuthScreen();
            return;
        }

        try {
            const res = await apiRequest("/api/auth/me");
            if (res.ok && res.data.authenticated) {
                state.user = res.data.user;
                hideAuthScreen();
                loadDashboardData();
            } else {
                showAuthScreen();
            }
        } catch {
            showAuthScreen();
        }
    }

    function showAuthScreen() {
        const authScreen = document.getElementById("auth-screen");
        if (authScreen) authScreen.style.display = "flex";
    }

    function hideAuthScreen() {
        const authScreen = document.getElementById("auth-screen");
        if (authScreen) authScreen.style.display = "none";
    }

    function handleLogout() {
        state.token = null;
        state.user = null;
        localStorage.removeItem("livetracker_auth_token");
        showAuthScreen();
        showToast("Signed out successfully");
    }

    function initAuthForm() {
        const form = document.getElementById("auth-form");
        const btnTogglePassword = document.getElementById("btn-toggle-password");
        const passwordInput = document.getElementById("login-password");
        const errorBanner = document.getElementById("auth-error-banner");
        const errorText = document.getElementById("auth-error-text");
        const btnLogin = document.getElementById("btn-login");
        const btnToggleServer = document.getElementById("btn-toggle-server-config");
        const serverConfigBox = document.getElementById("auth-server-config");
        const authServerInput = document.getElementById("auth-server-url-input");

        if (authServerInput) {
            authServerInput.value = state.serverUrl || "";
        }

        btnToggleServer?.addEventListener("click", () => {
            const isHidden = serverConfigBox.style.display === "none";
            serverConfigBox.style.display = isHidden ? "block" : "none";
        });

        btnTogglePassword?.addEventListener("click", () => {
            const isPassword = passwordInput.type === "password";
            passwordInput.type = isPassword ? "text" : "password";
        });

        form?.addEventListener("submit", async (e) => {
            e.preventDefault();
            errorBanner.style.display = "none";
            btnLogin.disabled = true;
            document.getElementById("btn-login-text").textContent = "Authenticating...";

            const username = document.getElementById("login-username").value.trim();
            const password = passwordInput.value;
            const customServerUrl = document.getElementById("auth-server-url-input")?.value.trim();
            if (customServerUrl !== undefined && customServerUrl !== state.serverUrl) {
                state.serverUrl = customServerUrl;
                localStorage.setItem("livetracker_server_url", customServerUrl);
                const settingsInput = document.getElementById("settings-server-url");
                if (settingsInput) settingsInput.value = customServerUrl;
            }

            try {
                const res = await apiRequest("/api/auth/login", {
                    method: "POST",
                    body: JSON.stringify({ username, password })
                });

                if (res.ok && res.data.success) {
                    state.token = res.data.token;
                    state.user = res.data.user;
                    localStorage.setItem("livetracker_auth_token", res.data.token);
                    hideAuthScreen();
                    showToast("Authentication successful");
                    loadDashboardData();
                    initSocketConnection();
                } else {
                    errorText.textContent = res.data.message || "Invalid credentials.";
                    errorBanner.style.display = "block";
                }
            } catch {
                errorText.textContent = "Unable to connect to LiveTracker server.";
                errorBanner.style.display = "block";
            } finally {
                btnLogin.disabled = false;
                document.getElementById("btn-login-text").textContent = "Sign In";
            }
        });

        document.getElementById("btn-logout")?.addEventListener("click", async () => {
            await apiRequest("/api/auth/logout", { method: "POST" }).catch(() => {});
            handleLogout();
        });
    }

    // ==================== DASHBOARD & SESSIONS ====================
    async function loadDashboardData() {
        try {
            const [statusRes, sessionsRes] = await Promise.all([
                apiRequest("/api/status"),
                apiRequest("/api/sessions")
            ]);

            if (statusRes.ok) {
                document.getElementById("home-server-badge").textContent = "Connected";
                document.getElementById("stat-network-mode").textContent = statusRes.data.remoteURL.includes("trycloudflare") 
                    ? "Cloudflare Tunnel" 
                    : "Local Host";
            }

            if (sessionsRes.ok) {
                state.sessions = {};
                sessionsRes.data.sessions.forEach((s) => {
                    state.sessions[s.id] = s;
                });
                renderHomeDashboard();
                renderDevicesTab();
                updateMapMarkers();
            }
        } catch (err) {
            console.error("Dashboard load failed:", err);
            document.getElementById("home-server-badge").textContent = "Offline";
        }
    }

    function renderHomeDashboard() {
        const sessionList = Object.values(state.sessions);
        const activeSessions = sessionList.filter((s) => s.status === "active");

        document.getElementById("stat-active-count").textContent = activeSessions.length;

        const homeListEl = document.getElementById("home-device-list");
        const emptyStateEl = document.getElementById("home-empty-state");

        if (sessionList.length === 0) {
            homeListEl.innerHTML = "";
            emptyStateEl.style.display = "block";
            return;
        }

        emptyStateEl.style.display = "none";
        homeListEl.innerHTML = "";

        sessionList.forEach((device) => {
            const isLive = device.status === "active";
            const badgeClass = isLive ? "badge-success" : (device.status === "expired" ? "badge-warning" : "badge-error");
            const statusLabel = isLive ? "Live" : (device.status === "expired" ? "Expired" : "Stopped");

            const card = document.createElement("div");
            card.className = "card";
            card.style.marginBottom = "12px";
            card.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                    <div style="font-weight: 700; font-size: 0.95rem; display: flex; align-items: center; gap: 8px;">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect width="14" height="20" x="5" y="2" rx="2" ry="2"></rect><path d="M12 18h.01"></path></svg>
                        <span>${escapeHtml(device.deviceName)}</span>
                    </div>
                    <span class="badge ${badgeClass}">
                        <span class="badge-dot"></span> ${statusLabel}
                    </span>
                </div>
                <div style="display: flex; justify-content: space-between; font-size: 0.75rem; color: var(--text-secondary); margin-bottom: 12px;">
                    <span>Code: <strong style="font-family: monospace; color: var(--text-primary);">${device.shareCode}</strong></span>
                    <span>Last active: ${device.lastUpdated ? new Date(device.lastUpdated).toLocaleTimeString() : "Pending"}</span>
                </div>
                <div style="display: flex; gap: 8px;">
                    <button class="btn btn-primary btn-sm btn-view-map-device" data-id="${device.id}" style="flex: 1;">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"></polygon></svg>
                        View on Map
                    </button>
                    <button class="btn btn-danger btn-sm btn-revoke-device" data-id="${device.id}" title="Revoke session">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18"></path><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path></svg>
                    </button>
                </div>
            `;
            homeListEl.appendChild(card);
        });

        // Event listeners for card buttons
        document.querySelectorAll(".btn-view-map-device").forEach((btn) => {
            btn.addEventListener("click", () => {
                const id = btn.getAttribute("data-id");
                selectDeviceForMap(id);
            });
        });

        document.querySelectorAll(".btn-revoke-device").forEach((btn) => {
            btn.addEventListener("click", () => {
                const id = btn.getAttribute("data-id");
                revokeSession(id);
            });
        });
    }

    function renderDevicesTab() {
        const fullListEl = document.getElementById("devices-full-list");
        if (!fullListEl) return;

        const sessionList = Object.values(state.sessions);
        const searchQuery = (document.getElementById("device-search-input")?.value || "").toLowerCase().trim();
        const activeFilter = document.querySelector(".device-filter-btn.active")?.getAttribute("data-filter") || "all";

        const filtered = sessionList.filter((s) => {
            const matchesSearch = s.deviceName.toLowerCase().includes(searchQuery) || s.shareCode.toLowerCase().includes(searchQuery);
            if (!matchesSearch) return false;

            if (activeFilter === "active") return s.status === "active";
            if (activeFilter === "expired") return s.status === "expired" || s.status === "stopped";
            return true;
        });

        if (filtered.length === 0) {
            fullListEl.innerHTML = `<div class="card" style="text-align: center; color: var(--text-muted); font-size: 0.85rem; padding: 24px;">No matching devices found</div>`;
            return;
        }

        fullListEl.innerHTML = "";
        filtered.forEach((device) => {
            const isLive = device.status === "active";
            const badgeClass = isLive ? "badge-success" : (device.status === "expired" ? "badge-warning" : "badge-error");

            const div = document.createElement("div");
            div.className = "card";
            div.style.marginBottom = "12px";
            div.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                    <div style="font-weight: 700; font-size: 0.95rem;">${escapeHtml(device.deviceName)}</div>
                    <span class="badge ${badgeClass}">${device.status.toUpperCase()}</span>
                </div>
                <div style="font-size: 0.75rem; color: var(--text-secondary); margin-bottom: 12px;">
                    <div>Share Code: <code>${device.shareCode}</code></div>
                    <div>Expires: ${device.expiresAt ? new Date(device.expiresAt).toLocaleTimeString() : "Until stopped"}</div>
                </div>
                <div style="display: flex; gap: 8px;">
                    <button class="btn btn-primary btn-sm btn-view-map-device" data-id="${device.id}" style="flex: 1;">View Map</button>
                    <button class="btn btn-danger btn-sm btn-revoke-device" data-id="${device.id}">Revoke Access</button>
                </div>
            `;
            fullListEl.appendChild(div);
        });

        // Attach listeners
        fullListEl.querySelectorAll(".btn-view-map-device").forEach((btn) => {
            btn.addEventListener("click", () => selectDeviceForMap(btn.getAttribute("data-id")));
        });

        fullListEl.querySelectorAll(".btn-revoke-device").forEach((btn) => {
            btn.addEventListener("click", () => revokeSession(btn.getAttribute("data-id")));
        });
    }

    async function revokeSession(sessionId) {
        if (!confirm("Are you sure you want to revoke and delete this location sharing session?")) return;

        try {
            const res = await apiRequest(`/api/sessions/${sessionId}`, { method: "DELETE" });
            if (res.ok) {
                delete state.sessions[sessionId];
                showToast("Session revoked");
                renderHomeDashboard();
                renderDevicesTab();
                removeMapMarker(sessionId);
            }
        } catch {
            showToast("Failed to revoke session", "error");
        }
    }

    // ==================== FULLSCREEN LEAFLET MAP ====================
    function initLeafletMap() {
        const mapContainer = document.getElementById("map-container");
        if (!mapContainer || state.map) return;

        // Default location (e.g. Bangalore center fallback)
        const defaultLatLng = [12.9716, 77.5946];

        state.map = L.map("map-container", {
            zoomControl: false,
            attributionControl: true
        }).setView(defaultLatLng, 13);

        // Standard OpenStreetMap Tile Layer
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
            maxZoom: 19,
            attribution: '© OpenStreetMap contributors'
        }).addTo(state.map);

        // Recenter Button
        document.getElementById("btn-map-recenter")?.addEventListener("click", () => {
            centerSelectedTarget();
        });

        // Follow Toggle Button
        const btnFollow = document.getElementById("btn-map-follow");
        btnFollow?.addEventListener("click", () => {
            state.followTarget = !state.followTarget;
            btnFollow.style.background = state.followTarget ? "var(--primary)" : "var(--nav-bg)";
            showToast(state.followTarget ? "Auto-follow enabled" : "Auto-follow disabled");
        });

        updateMapMarkers();
    }

    function createRadarIcon() {
        return L.divIcon({
            className: "custom-map-radar",
            iconSize: [20, 20],
            iconAnchor: [10, 10]
        });
    }

    function updateMapMarkers() {
        if (!state.map) return;

        const sessionList = Object.values(state.sessions);

        sessionList.forEach((session) => {
            if (session.lat == null || session.lng == null) return;

            const latLng = [session.lat, session.lng];

            if (!state.mapMarkers[session.id]) {
                const marker = L.marker(latLng, { icon: createRadarIcon() }).addTo(state.map);
                marker.on("click", () => selectDeviceForMap(session.id));
                state.mapMarkers[session.id] = marker;

                // Polyline for history trail
                const polyline = L.polyline([latLng], {
                    color: '#2563EB',
                    weight: 4,
                    opacity: 0.7,
                    dashArray: '6, 8',
                    lineCap: 'round'
                }).addTo(state.map);
                state.mapPolylines[session.id] = polyline;
            } else {
                state.mapMarkers[session.id].setLatLng(latLng);
                if (state.mapPolylines[session.id]) {
                    state.mapPolylines[session.id].addLatLng(latLng);
                }
            }
        });

        if (state.selectedDeviceId && state.followTarget) {
            centerSelectedTarget();
        }
    }

    function removeMapMarker(sessionId) {
        if (state.mapMarkers[sessionId]) {
            state.map.removeLayer(state.mapMarkers[sessionId]);
            delete state.mapMarkers[sessionId];
        }
        if (state.mapPolylines[sessionId]) {
            state.map.removeLayer(state.mapPolylines[sessionId]);
            delete state.mapPolylines[sessionId];
        }
    }

    function selectDeviceForMap(sessionId) {
        state.selectedDeviceId = sessionId;
        const session = state.sessions[sessionId];
        if (!session) return;

        switchTab("tab-map");

        document.getElementById("map-active-device-name").textContent = session.deviceName;
        document.getElementById("sheet-device-name").textContent = session.deviceName;
        document.getElementById("sheet-device-status").textContent = session.status.toUpperCase();
        document.getElementById("sheet-lat").textContent = session.lat != null ? session.lat.toFixed(6) : "--";
        document.getElementById("sheet-lng").textContent = session.lng != null ? session.lng.toFixed(6) : "--";
        document.getElementById("sheet-accuracy").textContent = session.accuracy ? `±${Math.round(session.accuracy)}m` : "--";
        document.getElementById("sheet-speed").textContent = session.speed ? `${Math.round(session.speed * 3.6)} km/h` : "Stationary";
        document.getElementById("sheet-last-seen").textContent = session.lastUpdated ? new Date(session.lastUpdated).toLocaleTimeString() : "--";

        if (session.lat != null && session.lng != null && state.map) {
            state.map.flyTo([session.lat, session.lng], 16, { animate: true, duration: 1 });
        }
    }

    function centerSelectedTarget() {
        if (!state.map) return;

        let targetCoords = null;
        if (state.selectedDeviceId && state.sessions[state.selectedDeviceId]) {
            const s = state.sessions[state.selectedDeviceId];
            if (s.lat != null && s.lng != null) {
                targetCoords = [s.lat, s.lng];
            }
        }

        if (!targetCoords) {
            // Pick first active session with coords
            for (const s of Object.values(state.sessions)) {
                if (s.lat != null && s.lng != null) {
                    targetCoords = [s.lat, s.lng];
                    break;
                }
            }
        }

        if (targetCoords) {
            state.map.flyTo(targetCoords, 16, { animate: true, duration: 1 });
        }
    }

    // ==================== TRANSPARENT LOCATION SHARING ====================
    function initLocationSharing() {
        // Duration selector chips
        const chips = document.querySelectorAll(".duration-chip");
        chips.forEach((chip) => {
            chip.addEventListener("click", () => {
                chips.forEach((c) => c.classList.remove("selected"));
                chip.classList.add("selected");
            });
        });

        // Start Sharing button
        document.getElementById("btn-start-sharing")?.addEventListener("click", startTransparentSharing);

        // Stop Sharing buttons
        document.getElementById("btn-stop-sharing")?.addEventListener("click", stopTransparentSharing);
        document.getElementById("btn-home-stop-sharing")?.addEventListener("click", stopTransparentSharing);

        // Restore active session if found in localStorage
        if (state.activeSharing) {
            restoreActiveSharing();
        }
    }

    async function startTransparentSharing() {
        const deviceName = document.getElementById("share-device-name")?.value.trim() || "Android Device";
        const selectedChip = document.querySelector(".duration-chip.selected");
        const durationMinutes = selectedChip ? parseInt(selectedChip.getAttribute("data-minutes"), 10) : 15;

        // Verify Geolocation support
        if (!navigator.geolocation) {
            showToast("Geolocation is not supported on this device.", "error");
            return;
        }

        try {
            const res = await apiRequest("/api/share/start", {
                method: "POST",
                body: JSON.stringify({ deviceName, durationMinutes })
            });

            if (!res.ok || !res.data.success) {
                showToast("Could not initiate location session.", "error");
                return;
            }

            state.activeSharing = {
                sessionId: res.data.sessionId,
                sessionToken: res.data.sessionToken,
                shareCode: res.data.shareCode,
                deviceName: res.data.deviceName,
                expiresAt: res.data.expiresAt,
                durationMinutes
            };

            localStorage.setItem("livetracker_active_sharing", JSON.stringify(state.activeSharing));

            activateSharingUI();
            beginGeolocationTransmission();
            showToast("Location sharing active");
            loadDashboardData();
        } catch {
            showToast("Network error starting session", "error");
        }
    }

    function beginGeolocationTransmission() {
        if (!navigator.geolocation || !state.activeSharing) return;

        // Clear existing watch
        if (state.sharingWatchId) {
            navigator.geolocation.clearWatch(state.sharingWatchId);
        }

        state.sharingWatchId = navigator.geolocation.watchPosition(
            (pos) => {
                transmitCoordinates(pos.coords);
            },
            (err) => {
                console.warn("Location error:", err);
                showToast("Please allow GPS location access to share location.", "error");
            },
            {
                enableHighAccuracy: true,
                maximumAge: 3000,
                timeout: 10000
            }
        );
    }

    async function transmitCoordinates(coords) {
        if (!state.activeSharing) return;

        const lat = coords.latitude;
        const lng = coords.longitude;
        const accuracy = coords.accuracy;
        const speed = coords.speed;

        // Update local UI
        document.getElementById("active-share-lat").textContent = lat.toFixed(6);
        document.getElementById("active-share-lng").textContent = lng.toFixed(6);

        try {
            await apiRequest("/api/share/location", {
                method: "POST",
                body: JSON.stringify({
                    sessionToken: state.activeSharing.sessionToken,
                    lat,
                    lng,
                    accuracy,
                    speed
                })
            });
        } catch (err) {
            console.warn("Failed to transmit coordinates:", err);
        }
    }

    async function stopTransparentSharing() {
        if (state.sharingWatchId) {
            navigator.geolocation.clearWatch(state.sharingWatchId);
            state.sharingWatchId = null;
        }

        if (state.activeSharing) {
            try {
                await apiRequest("/api/share/stop", {
                    method: "POST",
                    body: JSON.stringify({ sessionToken: state.activeSharing.sessionToken })
                });
            } catch (err) {
                console.warn("Stop request failed:", err);
            }
        }

        state.activeSharing = null;
        localStorage.removeItem("livetracker_active_sharing");

        deactivateSharingUI();
        showToast("Location sharing stopped");
        loadDashboardData();
    }

    function restoreActiveSharing() {
        if (!state.activeSharing) return;

        if (state.activeSharing.expiresAt && new Date() > new Date(state.activeSharing.expiresAt)) {
            stopTransparentSharing();
            return;
        }

        activateSharingUI();
        beginGeolocationTransmission();
    }

    function activateSharingUI() {
        const configCard = document.getElementById("share-config-card");
        const activePanel = document.getElementById("share-active-panel");
        const homeBanner = document.getElementById("home-active-sharing-card");

        if (configCard) configCard.style.display = "none";
        if (activePanel) activePanel.style.display = "block";
        if (homeBanner) homeBanner.style.display = "block";

        if (state.activeSharing) {
            document.getElementById("active-share-device-name").textContent = state.activeSharing.deviceName;
            document.getElementById("active-share-code").textContent = state.activeSharing.shareCode;
            document.getElementById("home-sharing-details").textContent = `Code: ${state.activeSharing.shareCode} • Transmitting live GPS`;
        }
    }

    function deactivateSharingUI() {
        const configCard = document.getElementById("share-config-card");
        const activePanel = document.getElementById("share-active-panel");
        const homeBanner = document.getElementById("home-active-sharing-card");

        if (configCard) configCard.style.display = "block";
        if (activePanel) activePanel.style.display = "none";
        if (homeBanner) homeBanner.style.display = "none";
    }

    // ==================== SETTINGS & CONNECTIVITY ====================
    function initSettings() {
        const serverInput = document.getElementById("settings-server-url");
        if (serverInput) {
            serverInput.value = state.serverUrl || "";
        }

        document.getElementById("btn-save-server-url")?.addEventListener("click", () => {
            const url = serverInput.value.trim();
            state.serverUrl = url;
            localStorage.setItem("livetracker_server_url", url);
            showToast("Server URL saved");
            initSocketConnection();
            loadDashboardData();
        });

        document.getElementById("btn-test-server-url")?.addEventListener("click", async () => {
            try {
                const res = await apiRequest("/api/status");
                if (res.ok) {
                    showToast(`Connected: ${res.data.appName} v${res.data.version}`);
                } else {
                    showToast("Server returned an error", "error");
                }
            } catch {
                showToast("Connection failed. Check IP/URL.", "error");
            }
        });

        document.getElementById("btn-request-permission")?.addEventListener("click", () => {
            if (navigator.permissions && navigator.permissions.query) {
                navigator.permissions.query({ name: "geolocation" }).then((status) => {
                    document.getElementById("permission-status-text").textContent = `Status: ${status.state.toUpperCase()}`;
                    showToast(`Location Permission: ${status.state}`);
                }).catch(() => {
                    requestGeolocationSample();
                });
            } else {
                requestGeolocationSample();
            }
        });

        document.getElementById("btn-stop-all-sharing")?.addEventListener("click", () => {
            stopTransparentSharing();
        });
    }

    function requestGeolocationSample() {
        navigator.geolocation.getCurrentPosition(
            () => {
                document.getElementById("permission-status-text").textContent = "Status: GRANTED";
                showToast("Location permission granted");
            },
            () => {
                document.getElementById("permission-status-text").textContent = "Status: DENIED";
                showToast("Location permission denied", "error");
            }
        );
    }

    // ==================== REAL-TIME WEBSOCKET (SOCKET.IO) ====================
    function initSocketConnection() {
        if (state.socket) {
            state.socket.disconnect();
        }

        const baseUrl = getServerUrl();
        state.socket = io(baseUrl, {
            transports: ["websocket", "polling"],
            reconnectionAttempts: 10,
            timeout: 10000
        });

        state.socket.on("connect", () => {
            console.log("[LiveTracker] WebSocket connected to:", baseUrl);
            document.getElementById("home-server-badge").textContent = "Connected";
        });

        state.socket.on("disconnect", () => {
            console.log("[LiveTracker] WebSocket disconnected");
            document.getElementById("home-server-badge").textContent = "Reconnecting...";
        });

        // Event: New location ping arrived
        state.socket.on("session:location", (data) => {
            if (state.sessions[data.id]) {
                const session = state.sessions[data.id];
                session.lat = data.lat;
                session.lng = data.lng;
                session.accuracy = data.accuracy;
                session.speed = data.speed;
                session.lastUpdated = data.lastUpdated;
                session.status = "active";
            } else {
                state.sessions[data.id] = data;
            }

            renderHomeDashboard();
            updateMapMarkers();

            // If selected device received update, refresh bottom sheet
            if (state.selectedDeviceId === data.id) {
                selectDeviceForMap(data.id);
            }
        });

        state.socket.on("session:created", (newSession) => {
            state.sessions[newSession.id] = newSession;
            renderHomeDashboard();
            renderDevicesTab();
        });

        state.socket.on("session:stopped", (data) => {
            if (state.sessions[data.id]) {
                state.sessions[data.id].status = "stopped";
                renderHomeDashboard();
                renderDevicesTab();
            }
        });

        state.socket.on("session:deleted", (data) => {
            delete state.sessions[data.id];
            renderHomeDashboard();
            renderDevicesTab();
            removeMapMarker(data.id);
        });
    }

    // ==================== UTILITIES ====================
    function escapeHtml(text) {
        if (!text) return "";
        return String(text)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    // ==================== APP INITIALIZATION ====================
    document.addEventListener("DOMContentLoaded", () => {
        initTheme();
        initNavigation();
        initAuthForm();
        initLocationSharing();
        initSettings();

        // Refresh buttons
        document.getElementById("btn-refresh-home")?.addEventListener("click", loadDashboardData);

        // Search & Filter listeners
        document.getElementById("device-search-input")?.addEventListener("input", renderDevicesTab);
        document.querySelectorAll(".device-filter-btn").forEach((btn) => {
            btn.addEventListener("click", () => {
                document.querySelectorAll(".device-filter-btn").forEach((b) => b.classList.remove("active"));
                btn.classList.add("active");
                renderDevicesTab();
            });
        });

        // Splash screen fade out after 1.4 seconds
        setTimeout(() => {
            const splash = document.getElementById("splash-screen");
            if (splash) splash.classList.add("hidden");
        }, 1400);

        // Check authentication and start socket
        checkAuthStatus();
        initSocketConnection();
    });
})();
