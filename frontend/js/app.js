/**
 * LIVETRACKER — CYBERPUNK COMMAND CENTRE CONTROLLER
 * Engineered by Gangadhar
 */

(function () {
    "use strict";

    // ==================== STATE ====================
    const state = {
        user: null,
        token: localStorage.getItem("livetracker_auth_token") || null,
        serverUrl: localStorage.getItem("livetracker_server_url") || "",
        gatewayUrl: "",
        tunnelActive: false,
        currentTab: "tab-command",
        tabHistory: [],
        sessions: {},
        invitations: [],
        logs: [],
        selectedDeviceId: null,
        followTarget: true,
        activeSharing: JSON.parse(localStorage.getItem("livetracker_active_sharing") || "null"),
        sharingWatchId: null,
        map: null,
        mapMarkers: {},
        mapCircles: {},
        mapPolylines: {},
        geocodeCache: {},
        socket: null,
        matrixRafId: null
    };

    // ==================== SERVER URL & FETCH ====================
    function getServerUrl() {
        if (state.serverUrl) {
            return state.serverUrl.replace(/\/+$/, "");
        }
        const isCapacitor = window.Capacitor !== undefined || window.location.protocol === "capacitor:";
        if (isCapacitor) {
            return "http://localhost:6589";
        }
        return window.location.origin;
    }

    function getPublicShareBaseUrl() {
        return state.gatewayUrl || getServerUrl();
    }

    async function apiRequest(endpoint, options = {}) {
        const url = `${getServerUrl()}${endpoint}`;
        const headers = {
            "Content-Type": "application/json",
            ...(options.headers || {})
        };
        if (state.token) {
            headers["Authorization"] = `Bearer ${state.token}`;
        }

        const response = await fetch(url, { ...options, headers });
        const data = await response.json().catch(() => ({}));

        if (response.status === 401 && !endpoint.includes("/api/auth/login")) {
            handleLogout(true);
            throw new Error("UNAUTHORIZED");
        }
        return { ok: response.ok, status: response.status, data };
    }

    // ==================== HAPTICS & TOASTS ====================
    function triggerHaptic() {
        if (navigator.vibrate) {
            try { navigator.vibrate(10); } catch {}
        }
    }

    function showToast(message, type = "success") {
        const container = document.getElementById("toast-container");
        if (!container) return;
        const toast = document.createElement("div");
        toast.className = `toast ${type}`;
        toast.textContent = `[${type.toUpperCase()}] ${message}`;
        container.appendChild(toast);

        setTimeout(() => {
            toast.style.opacity = "0";
            toast.style.transition = "opacity 0.25s ease";
            setTimeout(() => toast.remove(), 260);
        }, 3000);
    }

    // ==================== MATRIX SPLASH & REAL INIT ====================
    function startMatrixRain() {
        const canvas = document.getElementById("matrix-canvas");
        if (!canvas) return;
        if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

        const ctx = canvas.getContext("2d");
        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;
        const cols = Math.floor(canvas.width / 16);
        const drops = Array(cols).fill(1);
        const chars = "01ABCDEF#$_";

        let lastFrame = 0;
        function draw(ts) {
            if (ts - lastFrame > 55) {
                lastFrame = ts;
                ctx.fillStyle = "rgba(5, 8, 5, 0.14)";
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                ctx.fillStyle = "#00FF41";
                ctx.font = "13px JetBrains Mono, monospace";
                for (let i = 0; i < drops.length; i++) {
                    const ch = chars[Math.floor(Math.random() * chars.length)];
                    ctx.fillText(ch, i * 16, drops[i] * 16);
                    if (drops[i] * 16 > canvas.height && Math.random() > 0.975) {
                        drops[i] = 0;
                    }
                    drops[i]++;
                }
            }
            state.matrixRafId = requestAnimationFrame(draw);
        }
        state.matrixRafId = requestAnimationFrame(draw);
    }

    function stopMatrixRain() {
        if (state.matrixRafId) {
            cancelAnimationFrame(state.matrixRafId);
            state.matrixRafId = null;
        }
    }

    function appendSplashLine(text, cls = "") {
        const box = document.getElementById("splash-init-box");
        if (!box) return;
        const line = document.createElement("div");
        line.className = `splash-log-line ${cls}`;
        line.textContent = text;
        box.appendChild(line);
    }

    async function runInitializationSequence() {
        startMatrixRain();
        appendSplashLine(`[NET] Endpoint: ${getServerUrl()}`);

        let gatewayOnline = false;
        try {
            const res = await apiRequest("/api/status");
            if (res.ok && res.data.online) {
                gatewayOnline = true;
                state.tunnelActive = Boolean(res.data.tunnelActive);
                state.gatewayUrl = res.data.remoteURL || "";
                appendSplashLine(`[API] Gateway reachable (${state.tunnelActive ? "CLOUDFLARE" : "LOCAL"})`, "ok");
                setAuthConnStatus(true, state.tunnelActive ? "TUNNEL READY" : "LOCAL GATEWAY ONLINE");
            } else {
                appendSplashLine(`[API] Gateway returned HTTP ${res.status}`, "warn");
                setAuthConnStatus(false, "GATEWAY ERROR");
            }
        } catch {
            appendSplashLine(`[NET] Gateway unreachable — configure URL at login`, "warn");
            setAuthConnStatus(false, "GATEWAY OFFLINE");
        }

        if (state.token && gatewayOnline) {
            appendSplashLine(`[AUTH] Verifying stored session token...`);
            try {
                const meRes = await apiRequest("/api/auth/me");
                if (meRes.ok && meRes.data.authenticated) {
                    state.user = meRes.data.user;
                    appendSplashLine(`[AUTH] Session verified (${state.user.username})`, "ok");
                    hideAuthScreen();
                    onAuthenticatedReady();
                } else {
                    appendSplashLine(`[AUTH] Session invalid — login required`, "warn");
                    showAuthScreen();
                }
            } catch {
                showAuthScreen();
            }
        } else {
            appendSplashLine(`[AUTH] Awaiting operator credentials...`);
            showAuthScreen();
        }

        setTimeout(() => {
            document.getElementById("splash-screen")?.classList.add("hidden");
            stopMatrixRain();
        }, 700);
    }

    // ==================== AUTH TERMINAL ====================
    function setAuthConnStatus(online, label) {
        const pill = document.getElementById("auth-conn-pill");
        const text = document.getElementById("auth-server-status");
        if (!pill || !text) return;
        pill.className = `status-pill ${online ? "online" : "error"}`;
        text.textContent = label;
    }

    function showAuthScreen() {
        const auth = document.getElementById("auth-screen");
        if (auth) auth.style.display = "flex";
    }

    function hideAuthScreen() {
        const auth = document.getElementById("auth-screen");
        if (auth) auth.style.display = "none";
    }

    function handleLogout(silent = false) {
        state.token = null;
        state.user = null;
        localStorage.removeItem("livetracker_auth_token");
        if (state.socket) {
            state.socket.disconnect();
            state.socket = null;
        }
        showAuthScreen();
        if (!silent) showToast("Operator disconnected");
    }

    function initAuthTerminal() {
        const form = document.getElementById("auth-form");
        const passInput = document.getElementById("login-password");
        const errBanner = document.getElementById("auth-error-banner");
        const errText = document.getElementById("auth-error-text");
        const authUrlInput = document.getElementById("auth-server-url-input");

        if (authUrlInput) authUrlInput.value = state.serverUrl || "";

        document.getElementById("btn-toggle-password")?.addEventListener("click", () => {
            passInput.type = passInput.type === "password" ? "text" : "password";
        });

        document.getElementById("btn-toggle-server-config")?.addEventListener("click", () => {
            const box = document.getElementById("auth-server-config");
            box.style.display = box.style.display === "none" ? "block" : "none";
        });

        document.getElementById("btn-auth-probe")?.addEventListener("click", async () => {
            const val = authUrlInput.value.trim();
            state.serverUrl = val;
            localStorage.setItem("livetracker_server_url", val);
            document.getElementById("settings-server-url").value = val;
            setAuthConnStatus(false, "PROBING...");
            try {
                const res = await apiRequest("/api/status");
                if (res.ok) {
                    setAuthConnStatus(true, res.data.tunnelActive ? "TUNNEL READY" : "GATEWAY ONLINE");
                    showToast("Gateway reachable");
                } else {
                    setAuthConnStatus(false, "GATEWAY ERROR");
                    showToast("Gateway error", "error");
                }
            } catch {
                setAuthConnStatus(false, "UNREACHABLE");
                showToast("Cannot reach gateway URL", "error");
            }
        });

        form?.addEventListener("submit", async (e) => {
            e.preventDefault();
            errBanner.style.display = "none";
            const btn = document.getElementById("btn-login");
            const btnText = document.getElementById("btn-login-text");
            btn.disabled = true;
            btnText.textContent = "AUTHENTICATING...";

            const customUrl = authUrlInput?.value.trim();
            if (customUrl !== undefined && customUrl !== state.serverUrl) {
                state.serverUrl = customUrl;
                localStorage.setItem("livetracker_server_url", customUrl);
                document.getElementById("settings-server-url").value = customUrl;
            }

            const username = document.getElementById("login-username").value.trim();
            const password = passInput.value;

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
                    showToast("Authentication granted");
                    onAuthenticatedReady();
                } else {
                    errText.textContent = res.data.message || "ACCESS DENIED";
                    errBanner.style.display = "flex";
                }
            } catch {
                errText.textContent = "GATEWAY UNREACHABLE — CHECK SERVER URL";
                errBanner.style.display = "flex";
                setAuthConnStatus(false, "GATEWAY OFFLINE");
            } finally {
                btn.disabled = false;
                btnText.textContent = "AUTHENTICATE";
            }
        });

        document.getElementById("btn-logout")?.addEventListener("click", async () => {
            await apiRequest("/api/auth/logout", { method: "POST" }).catch(() => {});
            handleLogout(false);
        });
    }

    function onAuthenticatedReady() {
        const username = state.user?.username || "admin";
        document.getElementById("cmd-admin-label").textContent = `ADMIN: ${username.toUpperCase()}`;
        document.getElementById("settings-username").textContent = username;
        loadAllData();
        initSocketConnection();
    }

    // ==================== NAVIGATION & HARDWARE BACK ====================
    function initNavigation() {
        document.querySelectorAll(".nav-item").forEach((btn) => {
            btn.addEventListener("click", () => {
                triggerHaptic();
                switchTab(btn.getAttribute("data-tab"));
            });
        });

        document.getElementById("btn-cmd-create-invite")?.addEventListener("click", () => switchTab("tab-links"));
        document.getElementById("btn-empty-go-links")?.addEventListener("click", () => switchTab("tab-links"));

        // Capacitor Android Hardware Back Button
        if (window.Capacitor?.Plugins?.App) {
            window.Capacitor.Plugins.App.addListener("backButton", () => {
                if (state.currentTab !== "tab-command") {
                    const prev = state.tabHistory.pop() || "tab-command";
                    switchTab(prev, false);
                } else {
                    window.Capacitor.Plugins.App.exitApp();
                }
            });
        }
    }

    function switchTab(tabId, recordHistory = true) {
        if (state.currentTab === tabId) return;
        if (recordHistory) state.tabHistory.push(state.currentTab);

        document.querySelectorAll(".tab-content").forEach((el) => el.classList.remove("active"));
        document.querySelectorAll(".nav-item").forEach((btn) => {
            btn.classList.toggle("active", btn.getAttribute("data-tab") === tabId);
        });

        const next = document.getElementById(tabId);
        if (!next) return;
        next.classList.add("active");
        state.currentTab = tabId;

        if (tabId === "tab-radar") {
            setTimeout(() => {
                if (state.map) {
                    state.map.invalidateSize();
                    centerSelectedTarget();
                } else {
                    initLeafletMap();
                }
            }, 120);
        } else if (tabId === "tab-links") {
            loadInvitations();
        } else if (tabId === "tab-logs") {
            loadSystemLogs();
        }
    }

    // ==================== DATA LOADING & COUNTERS ====================
    function animateCounter(el, targetVal) {
        if (!el) return;
        const startVal = parseInt(el.textContent, 10) || 0;
        if (startVal === targetVal) {
            el.textContent = targetVal;
            return;
        }
        const duration = 350;
        const startTime = performance.now();
        function step(now) {
            const p = Math.min((now - startTime) / duration, 1);
            el.textContent = Math.round(startVal + (targetVal - startVal) * p);
            if (p < 1) requestAnimationFrame(step);
        }
        requestAnimationFrame(step);
    }

    async function loadAllData() {
        await Promise.all([loadStatus(), loadSessions(), loadInvitations(), loadSystemLogs()]);
    }

    async function loadStatus() {
        try {
            const res = await apiRequest("/api/status");
            if (!res.ok) return;
            const d = res.data;
            state.tunnelActive = Boolean(d.tunnelActive);
            state.gatewayUrl = d.remoteURL || "";

            const gwDisplay = document.getElementById("gateway-url-display");
            const gwBadge = document.getElementById("gateway-status-badge");
            const gwText = document.getElementById("gateway-status-text");
            const cmdPill = document.getElementById("cmd-conn-pill");
            const cmdText = document.getElementById("cmd-conn-text");
            const netStat = document.getElementById("stat-network-status");

            if (gwDisplay) {
                gwDisplay.textContent = state.gatewayUrl || `${getServerUrl()} (LOCAL)`;
            }
            if (gwBadge && gwText) {
                gwBadge.className = `status-pill ${state.tunnelActive ? "online" : "warn"}`;
                gwText.textContent = state.tunnelActive ? "TUNNEL ACTIVE" : "LOCAL ONLY";
            }
            if (cmdPill && cmdText) {
                cmdPill.className = "status-pill online";
                cmdText.textContent = "ONLINE";
            }
            if (netStat) {
                netStat.textContent = state.tunnelActive ? "TUNNEL" : "LOCAL";
                netStat.style.color = state.tunnelActive ? "var(--neon-green)" : "var(--warning)";
            }

            animateCounter(document.getElementById("stat-total-invites"), d.totalInvitations || 0);
        } catch {
            document.getElementById("cmd-conn-pill").className = "status-pill error";
            document.getElementById("cmd-conn-text").textContent = "OFFLINE";
            document.getElementById("stat-network-status").textContent = "OFFLINE";
            document.getElementById("stat-network-status").style.color = "var(--error)";
        }
    }

    async function loadSessions() {
        try {
            const res = await apiRequest("/api/sessions");
            if (!res.ok) return;
            state.sessions = {};
            res.data.sessions.forEach((s) => {
                state.sessions[s.id] = s;
            });
            renderCommandSessions();
            updateMapMarkers();
        } catch {}
    }

    function renderCommandSessions() {
        const list = Object.values(state.sessions);
        const activeList = list.filter((s) => s.status === "active");

        animateCounter(document.getElementById("stat-active-devices"), list.length);
        animateCounter(document.getElementById("stat-live-sessions"), activeList.length);

        const container = document.getElementById("cmd-sessions-list");
        const empty = document.getElementById("cmd-empty-state");
        if (!container || !empty) return;

        if (list.length === 0) {
            container.innerHTML = "";
            empty.style.display = "block";
            return;
        }

        empty.style.display = "none";
        container.innerHTML = "";

        list.forEach((s) => {
            const isLive = s.status === "active";
            const pillClass = isLive ? "online" : (s.status === "expired" ? "warn" : "error");
            const card = document.createElement("div");
            card.className = "cyber-card";
            card.innerHTML = `
                <div class="card-header-row" style="margin-bottom: 8px;">
                    <div class="mono" style="font-size: 0.88rem; font-weight: 700; color: var(--text-primary);">${escapeHtml(s.deviceName)}</div>
                    <span class="status-pill ${pillClass}">
                        <span class="pulse-dot"></span> ${s.status.toUpperCase()}
                    </span>
                </div>
                <div class="mono" style="font-size: 0.72rem; color: var(--text-muted); margin-bottom: 10px;">
                    CODE: <strong style="color: var(--cyber-mint);">${escapeHtml(s.shareCode)}</strong> •
                    LAST PING: ${s.lastUpdated ? new Date(s.lastUpdated).toLocaleTimeString() : "AWAITING GPS"}
                </div>
                <div style="display: flex; gap: 8px;">
                    <button class="btn btn-neon btn-sm btn-track-node" data-id="${s.id}" style="flex: 1;">VIEW ON RADAR</button>
                    <button class="btn btn-danger btn-sm btn-revoke-node" data-id="${s.id}">REVOKE</button>
                </div>
            `;
            container.appendChild(card);
        });

        container.querySelectorAll(".btn-track-node").forEach((btn) => {
            btn.addEventListener("click", () => selectDeviceForRadar(btn.getAttribute("data-id")));
        });
        container.querySelectorAll(".btn-revoke-node").forEach((btn) => {
            btn.addEventListener("click", () => revokeSession(btn.getAttribute("data-id")));
        });
    }

    async function revokeSession(sessionId) {
        try {
            const res = await apiRequest(`/api/sessions/${sessionId}`, { method: "DELETE" });
            if (res.ok) {
                delete state.sessions[sessionId];
                renderCommandSessions();
                removeMapMarker(sessionId);
                showToast("Session revoked", "warning");
            }
        } catch {
            showToast("Failed to revoke session", "error");
        }
    }

    // ==================== LIVE GEO MONITOR (RADAR) ====================
    function initLeafletMap() {
        const container = document.getElementById("map-container");
        if (!container || state.map) return;

        state.map = L.map("map-container", {
            zoomControl: false,
            attributionControl: true
        }).setView([20.5937, 78.9629], 5);

        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
            maxZoom: 19,
            attribution: "© OpenStreetMap"
        }).addTo(state.map);

        document.getElementById("btn-map-zoom-in")?.addEventListener("click", () => state.map.zoomIn());
        document.getElementById("btn-map-zoom-out")?.addEventListener("click", () => state.map.zoomOut());
        document.getElementById("btn-map-recenter")?.addEventListener("click", () => centerSelectedTarget());
        document.getElementById("btn-map-fullscreen")?.addEventListener("click", () => {
            if (!document.fullscreenElement) {
                document.getElementById("tab-radar")?.requestFullscreen?.().catch(() => {});
            } else {
                document.exitFullscreen?.().catch(() => {});
            }
        });
        document.getElementById("radar-sheet-handle")?.addEventListener("click", () => {
            document.getElementById("radar-bottom-sheet")?.classList.toggle("collapsed");
        });

        updateMapMarkers();
    }

    function updateMapMarkers() {
        if (!state.map) return;
        Object.values(state.sessions).forEach((s) => {
            if (s.lat == null || s.lng == null) return;
            const ll = [s.lat, s.lng];

            if (!state.mapMarkers[s.id]) {
                const icon = L.divIcon({ className: "tactical-marker", iconSize: [18, 18], iconAnchor: [9, 9] });
                const marker = L.marker(ll, { icon }).addTo(state.map);
                marker.on("click", () => selectDeviceForRadar(s.id));
                state.mapMarkers[s.id] = marker;

                const radius = s.accuracy && s.accuracy > 0 ? s.accuracy : 35;
                state.mapCircles[s.id] = L.circle(ll, {
                    radius,
                    color: "#00FF41",
                    fillColor: "#00FF41",
                    fillOpacity: 0.1,
                    weight: 1
                }).addTo(state.map);

                state.mapPolylines[s.id] = L.polyline([ll], {
                    color: "#00D9A5",
                    weight: 3,
                    opacity: 0.75,
                    dashArray: "5, 7"
                }).addTo(state.map);
            } else {
                state.mapMarkers[s.id].setLatLng(ll);
                if (state.mapCircles[s.id]) {
                    state.mapCircles[s.id].setLatLng(ll);
                    if (s.accuracy) state.mapCircles[s.id].setRadius(s.accuracy);
                }
                state.mapPolylines[s.id]?.addLatLng(ll);
            }
        });
    }

    function removeMapMarker(sessionId) {
        [state.mapMarkers, state.mapCircles, state.mapPolylines].forEach((store) => {
            if (store[sessionId] && state.map) {
                state.map.removeLayer(store[sessionId]);
                delete store[sessionId];
            }
        });
    }

    function selectDeviceForRadar(sessionId) {
        const s = state.sessions[sessionId];
        if (!s) return;
        state.selectedDeviceId = sessionId;
        switchTab("tab-radar");
        updateRadarSheet(s);

        if (s.lat != null && s.lng != null && state.map) {
            state.map.flyTo([s.lat, s.lng], 16, { animate: true, duration: 0.9 });
        }
    }

    function updateRadarSheet(s) {
        document.getElementById("radar-selected-label").textContent = s.deviceName.toUpperCase();
        document.getElementById("sheet-device-name").textContent = s.deviceName;
        document.getElementById("sheet-lat").textContent = s.lat != null ? s.lat.toFixed(6) : "--";
        document.getElementById("sheet-lng").textContent = s.lng != null ? s.lng.toFixed(6) : "--";
        document.getElementById("sheet-accuracy").textContent = s.accuracy != null ? `±${Math.round(s.accuracy)}m` : "--";
        document.getElementById("sheet-updated").textContent = s.lastUpdated ? new Date(s.lastUpdated).toLocaleTimeString() : "--";

        const pill = document.getElementById("sheet-status-pill");
        pill.className = `status-pill ${s.status === "active" ? "online" : "warn"}`;
        pill.textContent = s.status.toUpperCase();

        if (s.lat != null && s.lng != null) {
            resolveApproxAddress(s.lat, s.lng);
        }
    }

    async function resolveApproxAddress(lat, lng) {
        const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
        const addrEl = document.getElementById("sheet-address");
        if (state.geocodeCache[key]) {
            addrEl.textContent = state.geocodeCache[key];
            return;
        }
        try {
            const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`);
            const data = await res.json();
            const label = data.display_name ? data.display_name.split(",").slice(0, 3).join(", ") : "Coordinates Verified";
            state.geocodeCache[key] = label;
            addrEl.textContent = label;
        } catch {
            addrEl.textContent = "Coordinates Verified";
        }
    }

    function centerSelectedTarget() {
        if (!state.map) return;
        const target = state.sessions[state.selectedDeviceId] || Object.values(state.sessions).find((s) => s.lat != null);
        if (target && target.lat != null && target.lng != null) {
            state.map.flyTo([target.lat, target.lng], 16, { animate: true, duration: 0.9 });
        }
    }

    // ==================== SHARING LINKS & INVITATIONS ====================
    function initLinksTab() {
        const chips = document.querySelectorAll("#invite-duration-grid .duration-chip");
        chips.forEach((chip) => {
            chip.addEventListener("click", () => {
                chips.forEach((c) => c.classList.remove("selected"));
                chip.classList.add("selected");
            });
        });

        document.getElementById("btn-create-invite")?.addEventListener("click", createInvitation);
        document.getElementById("btn-refresh-invites")?.addEventListener("click", loadInvitations);
        document.getElementById("btn-self-share-start")?.addEventListener("click", startSelfSharing);
        document.getElementById("btn-self-share-stop")?.addEventListener("click", stopSelfSharing);

        document.getElementById("btn-copy-gateway")?.addEventListener("click", () => {
            copyText(getPublicShareBaseUrl(), "Gateway URL copied");
        });
        document.getElementById("btn-share-gateway")?.addEventListener("click", () => {
            nativeShare("LiveTracker Gateway", getPublicShareBaseUrl());
        });

        if (state.activeSharing) {
            restoreSelfSharing();
        }
    }

    async function createInvitation() {
        const label = document.getElementById("invite-label-input")?.value.trim() || "Authorized Location Request";
        const selectedChip = document.querySelector("#invite-duration-grid .duration-chip.selected");
        const durationMinutes = selectedChip ? parseInt(selectedChip.getAttribute("data-minutes"), 10) : 60;

        try {
            const res = await apiRequest("/api/invitations", {
                method: "POST",
                body: JSON.stringify({ label, durationMinutes })
            });
            if (res.ok && res.data.success) {
                showToast(`Invitation ${res.data.invitation.code} generated`);
                document.getElementById("invite-label-input").value = "";
                await loadInvitations();
                loadStatus();
            }
        } catch {
            showToast("Failed to create invitation", "error");
        }
    }

    async function loadInvitations() {
        try {
            const res = await apiRequest("/api/invitations");
            if (!res.ok) return;
            state.invitations = res.data.invitations || [];
            renderInvitationsList();
        } catch {}
    }

    function renderInvitationsList() {
        const container = document.getElementById("invitations-list");
        if (!container) return;

        if (state.invitations.length === 0) {
            container.innerHTML = `<div class="cyber-card mono" style="text-align: center; font-size: 0.78rem; color: var(--text-muted);">NO INVITATIONS ISSUED</div>`;
            return;
        }

        container.innerHTML = "";
        state.invitations.forEach((inv) => {
            const fullUrl = `${getPublicShareBaseUrl()}${inv.sharePath}`;
            const pillClass = inv.status === "authorized" ? "online" : (inv.status === "pending" ? "warn" : "error");
            const card = document.createElement("div");
            card.className = "cyber-card";
            card.innerHTML = `
                <div class="card-header-row" style="margin-bottom: 8px;">
                    <div class="mono" style="font-size: 0.84rem; font-weight: 700;">${escapeHtml(inv.label)}</div>
                    <span class="status-pill ${pillClass}">${inv.status.toUpperCase()}</span>
                </div>
                <div class="url-readout" style="font-size: 0.72rem;">${escapeHtml(fullUrl)}</div>
                <div class="mono" style="font-size: 0.68rem; color: var(--text-muted); margin-bottom: 10px;">
                    CREATED: ${new Date(inv.createdAt).toLocaleTimeString()} •
                    EXPIRES: ${inv.expiresAt ? new Date(inv.expiresAt).toLocaleTimeString() : "UNLIMITED"}
                </div>
                <div style="display: flex; gap: 6px;">
                    <button class="btn btn-ghost btn-sm btn-copy-inv" data-url="${escapeHtml(fullUrl)}" style="flex: 1;">COPY</button>
                    <button class="btn btn-mint btn-sm btn-share-inv" data-url="${escapeHtml(fullUrl)}" data-label="${escapeHtml(inv.label)}" style="flex: 1;">SHARE</button>
                    ${inv.status !== "revoked" ? `<button class="btn btn-danger btn-sm btn-revoke-inv" data-id="${inv.id}">REVOKE</button>` : ""}
                </div>
            `;
            container.appendChild(card);
        });

        container.querySelectorAll(".btn-copy-inv").forEach((b) => {
            b.addEventListener("click", () => copyText(b.getAttribute("data-url"), "Invitation link copied"));
        });
        container.querySelectorAll(".btn-share-inv").forEach((b) => {
            b.addEventListener("click", () => nativeShare(b.getAttribute("data-label"), b.getAttribute("data-url")));
        });
        container.querySelectorAll(".btn-revoke-inv").forEach((b) => {
            b.addEventListener("click", async () => {
                await apiRequest(`/api/invitations/${b.getAttribute("data-id")}`, { method: "DELETE" });
                showToast("Invitation revoked", "warning");
                loadInvitations();
                loadSessions();
            });
        });
    }

    // ==================== SELF DEVICE SHARING ====================
    async function startSelfSharing() {
        if (!navigator.geolocation) {
            showToast("Geolocation unavailable on device", "error");
            return;
        }
        try {
            const res = await apiRequest("/api/share/start", {
                method: "POST",
                body: JSON.stringify({ deviceName: "Command Device", durationMinutes: 60 })
            });
            if (!res.ok) return;
            state.activeSharing = { sessionId: res.data.sessionId, sessionToken: res.data.sessionToken };
            localStorage.setItem("livetracker_active_sharing", JSON.stringify(state.activeSharing));
            restoreSelfSharing();
            showToast("Foreground GPS sharing active");
            loadSessions();
        } catch {
            showToast("Failed to start sharing", "error");
        }
    }

    function restoreSelfSharing() {
        document.getElementById("self-share-badge").className = "status-pill online";
        document.getElementById("self-share-badge").textContent = "TRANSMITTING";
        document.getElementById("self-share-coords").style.display = "block";
        document.getElementById("btn-self-share-start").style.display = "none";
        document.getElementById("btn-self-share-stop").style.display = "inline-flex";

        if (state.sharingWatchId) navigator.geolocation.clearWatch(state.sharingWatchId);
        state.sharingWatchId = navigator.geolocation.watchPosition(
            async (pos) => {
                const { latitude, longitude, accuracy, speed } = pos.coords;
                document.getElementById("self-share-coords").textContent = `LAT: ${latitude.toFixed(6)} | LNG: ${longitude.toFixed(6)}`;
                if (!state.activeSharing) return;
                await apiRequest("/api/share/location", {
                    method: "POST",
                    body: JSON.stringify({
                        sessionToken: state.activeSharing.sessionToken,
                        lat: latitude,
                        lng: longitude,
                        accuracy,
                        speed
                    })
                }).catch(() => {});
            },
            () => showToast("GPS permission denied or disabled", "error"),
            { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
        );
    }

    async function stopSelfSharing() {
        if (state.sharingWatchId !== null) {
            navigator.geolocation.clearWatch(state.sharingWatchId);
            state.sharingWatchId = null;
        }
        if (state.activeSharing) {
            await apiRequest("/api/share/stop", {
                method: "POST",
                body: JSON.stringify({ sessionToken: state.activeSharing.sessionToken })
            }).catch(() => {});
        }
        state.activeSharing = null;
        localStorage.removeItem("livetracker_active_sharing");

        document.getElementById("self-share-badge").className = "status-pill warn";
        document.getElementById("self-share-badge").textContent = "INACTIVE";
        document.getElementById("self-share-coords").style.display = "none";
        document.getElementById("btn-self-share-start").style.display = "inline-flex";
        document.getElementById("btn-self-share-stop").style.display = "none";
        showToast("Self-sharing stopped", "warning");
        loadSessions();
    }

    // ==================== SYSTEM TERMINAL LOGS ====================
    async function loadSystemLogs() {
        try {
            const res = await apiRequest("/api/logs");
            if (!res.ok) return;
            state.logs = res.data.logs || [];
            renderLogs();
        } catch {}
    }

    function appendLogEntry(entry) {
        state.logs.push(entry);
        if (state.logs.length > 120) state.logs.shift();
        renderLogs();
    }

    function renderLogs() {
        const feed = document.getElementById("system-terminal-feed");
        const mini = document.getElementById("mini-terminal-body");
        if (!feed) return;

        const html = state.logs.map((l) => {
            const t = new Date(l.timestamp).toLocaleTimeString([], { hour12: false });
            return `<div class="log-row"><span class="log-time">[${t}]</span><span class="log-src">[${escapeHtml(l.source)}]</span><span class="log-lvl-${l.level}">${escapeHtml(l.message)}</span></div>`;
        }).join("");

        feed.innerHTML = html || `<div class="log-row"><span class="log-lvl-INFO">[SYS] No recorded events yet.</span></div>`;
        if (mini) {
            mini.innerHTML = state.logs.slice(-6).map((l) => {
                const t = new Date(l.timestamp).toLocaleTimeString([], { hour12: false });
                return `<div class="log-row"><span class="log-time">[${t}]</span><span class="log-lvl-${l.level}">${escapeHtml(l.message)}</span></div>`;
            }).join("");
        }

        if (document.getElementById("chk-autoscroll")?.checked) {
            feed.scrollTop = feed.scrollHeight;
        }
    }

    // ==================== CONFIG & SETTINGS ====================
    function initConfigTab() {
        const urlInput = document.getElementById("settings-server-url");
        if (urlInput) urlInput.value = state.serverUrl || "";

        document.getElementById("btn-save-server-url")?.addEventListener("click", () => {
            const url = urlInput.value.trim();
            state.serverUrl = url;
            localStorage.setItem("livetracker_server_url", url);
            showToast("Gateway URL saved");
            initSocketConnection();
            loadAllData();
        });

        document.getElementById("btn-test-server-url")?.addEventListener("click", async () => {
            const t0 = performance.now();
            try {
                const res = await apiRequest("/api/status");
                const ms = Math.round(performance.now() - t0);
                if (res.ok) showToast(`Ping OK (${ms}ms)`);
                else showToast("Gateway returned error", "error");
            } catch {
                showToast("Gateway unreachable", "error");
            }
        });

        const scanBtn = document.getElementById("btn-toggle-scanlines");
        scanBtn?.addEventListener("click", () => {
            const disabled = document.body.classList.toggle("no-scanlines");
            scanBtn.textContent = disabled ? "DISABLED" : "ENABLED";
        });

        document.getElementById("btn-request-permission")?.addEventListener("click", () => {
            navigator.geolocation.getCurrentPosition(
                () => {
                    document.getElementById("permission-status-text").textContent = "STATUS: GRANTED";
                    showToast("GPS access granted");
                },
                () => {
                    document.getElementById("permission-status-text").textContent = "STATUS: DENIED";
                    showToast("GPS access denied", "error");
                }
            );
        });

        document.getElementById("btn-stop-all-sharing")?.addEventListener("click", stopSelfSharing);

        document.getElementById("btn-toggle-mini-term")?.addEventListener("click", () => {
            const body = document.getElementById("mini-terminal-body");
            const lbl = document.getElementById("mini-term-toggle-label");
            const hidden = body.style.display === "none";
            body.style.display = hidden ? "block" : "none";
            lbl.textContent = hidden ? "[ COLLAPSE ]" : "[ EXPAND ]";
        });

        document.getElementById("btn-clear-logs")?.addEventListener("click", async () => {
            await apiRequest("/api/logs", { method: "DELETE" }).catch(() => {});
            loadSystemLogs();
        });

        document.getElementById("btn-refresh-cmd")?.addEventListener("click", loadAllData);

        // Isolated client-side Synthetic Test Preview (zero network/API contact)
        let syntheticMarker = null;
        document.getElementById("btn-toggle-synthetic-preview")?.addEventListener("click", () => {
            const body = document.getElementById("synthetic-preview-body");
            const lbl = document.getElementById("synthetic-toggle-label");
            const ts = document.getElementById("synthetic-preview-ts");
            if (!body || !lbl) return;
            const hidden = body.style.display === "none";
            body.style.display = hidden ? "block" : "none";
            lbl.textContent = hidden ? "[ COLLAPSE ]" : "[ EXPAND ]";
            if (hidden && ts) ts.textContent = new Date().toISOString();
        });

        document.getElementById("btn-toggle-synthetic-marker")?.addEventListener("click", () => {
            const btn = document.getElementById("btn-toggle-synthetic-marker");
            const ts = document.getElementById("synthetic-preview-ts");
            if (ts) ts.textContent = new Date().toISOString();
            if (typeof L === "undefined" || !state.map) {
                showToast("Open RADAR tab once to initialize map for synthetic marker", "warning");
                return;
            }
            if (syntheticMarker) {
                state.map.removeLayer(syntheticMarker);
                syntheticMarker = null;
                if (btn) btn.textContent = "PLOT SYNTHETIC TEST MARKER ON MAP";
                showToast("Synthetic demo marker removed", "warning");
                return;
            }
            syntheticMarker = L.circleMarker([12.9716, 77.5946], {
                radius: 10,
                color: "#FFB000",
                dashArray: "4 4",
                weight: 2,
                fillColor: "#FFB000",
                fillOpacity: 0.25
            })
                .bindPopup("<strong>[SYNTHETIC DEMO] DemoParticipant_01</strong><br>148 MG Road, Bengaluru (Simulated)<br>NOT A REAL DEVICE")
                .addTo(state.map);
            state.map.setView([12.9716, 77.5946], 13);
            if (btn) btn.textContent = "CLEAR SYNTHETIC TEST MARKER";
            showToast("Synthetic demo marker plotted (client-side only)");
        });
    }

    // ==================== SOCKET.IO (AUTHENTICATED) ====================
    function initSocketConnection() {
        if (!state.token) return;
        if (state.socket) state.socket.disconnect();

        state.socket = io(getServerUrl(), {
            auth: { token: state.token },
            transports: ["websocket", "polling"],
            reconnectionAttempts: 10
        });

        state.socket.on("connect", () => {
            document.getElementById("cmd-conn-pill").className = "status-pill online";
            document.getElementById("cmd-conn-text").textContent = "ONLINE";
        });

        state.socket.on("disconnect", () => {
            document.getElementById("cmd-conn-pill").className = "status-pill warn";
            document.getElementById("cmd-conn-text").textContent = "RECONNECTING";
        });

        state.socket.on("gateway:ready", (data) => {
            state.gatewayUrl = data.remoteURL || "";
            state.tunnelActive = Boolean(state.gatewayUrl);
            loadStatus();
        });

        state.socket.on("session:created", (s) => {
            state.sessions[s.id] = s;
            renderCommandSessions();
        });

        state.socket.on("session:location", (d) => {
            state.sessions[d.id] = { ...(state.sessions[d.id] || {}), ...d, status: "active" };
            renderCommandSessions();
            updateMapMarkers();
            if (state.selectedDeviceId === d.id) {
                updateRadarSheet(state.sessions[d.id]);
                if (state.followTarget && state.map) {
                    state.map.panTo([d.lat, d.lng], { animate: true });
                }
            }
        });

        state.socket.on("session:stopped", (d) => {
            if (state.sessions[d.id]) state.sessions[d.id].status = "stopped";
            renderCommandSessions();
            if (state.selectedDeviceId === d.id) updateRadarSheet(state.sessions[d.id]);
        });

        state.socket.on("session:expired", (d) => {
            if (state.sessions[d.id]) state.sessions[d.id].status = "expired";
            renderCommandSessions();
        });

        state.socket.on("session:deleted", (d) => {
            delete state.sessions[d.id];
            renderCommandSessions();
            removeMapMarker(d.id);
        });

        state.socket.on("invitation:created", () => loadInvitations());
        state.socket.on("invitation:updated", () => loadInvitations());
        state.socket.on("log:event", (entry) => appendLogEntry(entry));
    }

    // ==================== HELPERS ====================
    async function copyText(text, successMsg) {
        try {
            await navigator.clipboard.writeText(text);
            showToast(successMsg);
        } catch {
            showToast("Copy unavailable — select text manually", "warning");
        }
    }

    async function nativeShare(title, url) {
        if (navigator.share) {
            try {
                await navigator.share({ title, text: `LiveTracker: ${title}`, url });
                return;
            } catch {}
        }
        copyText(url, "Link copied for sharing");
    }

    function escapeHtml(str) {
        if (!str) return "";
        return String(str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    // ==================== LIFECYCLE & BOOT ====================
    document.addEventListener("visibilitychange", () => {
        document.body.classList.toggle("animations-paused", document.hidden);
    });

    document.addEventListener("DOMContentLoaded", () => {
        initNavigation();
        initAuthTerminal();
        initLinksTab();
        initConfigTab();
        runInitializationSequence();
    });
})();
