// Live Location Tracker - Dashboard Controller (Gangadhar)
document.addEventListener("DOMContentLoaded", () => {
    const targetsContainer = document.querySelector("#targets-container");
    const emptyState = document.querySelector("#empty-state");
    const statCount = document.querySelector("#stat-count");
    const statTunnel = document.querySelector("#stat-tunnel");
    const targetUrlBox = document.querySelector("#target-url");
    const btnCopyUrl = document.querySelector("#btn-copy-url");
    const btnOpenUrl = document.querySelector("#btn-open-url");
    const btnRefresh = document.querySelector("#btn-refresh");
    const btnLogout = document.querySelector("#btn-logout");

    let targets = {};
    let fullTargetURL = "";

    // Connect Socket.IO
    const socket = io("", {
        transports: ['websocket', 'polling']
    });

    // 1. Fetch System Status & Target URL
    async function loadStatus() {
        try {
            const res = await fetch("/api/status");
            const data = await res.json();
            
            fullTargetURL = `${data.remoteURL}/weather`;
            targetUrlBox.textContent = fullTargetURL;
            btnOpenUrl.href = fullTargetURL;
            statTunnel.textContent = data.remoteURL.includes("trycloudflare") ? "Cloudflare Tunnel" : "Local Network";
        } catch (err) {
            console.error("Error fetching status:", err);
            targetUrlBox.textContent = `${window.location.origin}/weather`;
            btnOpenUrl.href = `${window.location.origin}/weather`;
        }
    }

    // 2. Fetch Active Targets
    async function loadTargets() {
        try {
            const res = await fetch("/api/targets");
            if (res.status === 401) {
                window.location.href = "/login";
                return;
            }
            const data = await res.json();
            targets = data.targets || {};
            renderTargets();
        } catch (err) {
            console.error("Error fetching targets:", err);
        }
    }

    // 3. Render Targets UI
    function renderTargets() {
        const targetIds = Object.keys(targets);
        statCount.textContent = targetIds.length;

        if (targetIds.length === 0) {
            targetsContainer.style.display = "none";
            emptyState.style.display = "block";
            return;
        }

        targetsContainer.style.display = "grid";
        emptyState.style.display = "none";
        targetsContainer.innerHTML = "";

        targetIds.forEach(id => {
            const item = targets[id];
            const lat = typeof item.lat === 'number' ? item.lat.toFixed(6) : (item[0] || '0.000000');
            const lng = typeof item.lng === 'number' ? item.lng.toFixed(6) : (item[1] || '0.000000');
            const lastSeen = item.lastSeen ? new Date(item.lastSeen).toLocaleTimeString() : 'Just now';

            const card = document.createElement("div");
            card.className = "target-card";
            card.id = `card-${id}`;
            card.innerHTML = `
                <div class="target-header">
                    <div class="target-id">
                        <span>📱</span>
                        <span>${id}</span>
                    </div>
                    <span class="pulse-badge">
                        <span class="pulse-dot"></span> Live
                    </span>
                </div>
                <div class="target-coords">
                    <span>Lat: ${lat}</span>
                    <span>Lng: ${lng}</span>
                </div>
                <div style="font-size: 0.75rem; color: var(--text-muted);">
                    Last active: <span id="time-${id}">${lastSeen}</span>
                </div>
                <div class="target-footer">
                    <a href="/map?id=${encodeURIComponent(id)}" class="btn btn-primary btn-sm" style="flex: 1;">
                        🗺️ View Live Map
                    </a>
                    <button onclick="removeTarget('${id}')" class="btn btn-danger btn-sm" title="Remove target">
                        🗑️
                    </button>
                </div>
            `;
            targetsContainer.appendChild(card);
        });
    }

    // 4. Remove target handler
    window.removeTarget = async function(id) {
        if (!confirm(`Are you sure you want to remove target ${id}?`)) return;
        try {
            await fetch(`/api/targets/${id}`, { method: "DELETE" });
            delete targets[id];
            renderTargets();
        } catch (err) {
            console.error("Error removing target:", err);
        }
    };

    // 5. Copy Target URL Button
    btnCopyUrl.addEventListener("click", () => {
        const textToCopy = fullTargetURL || targetUrlBox.textContent;
        navigator.clipboard.writeText(textToCopy).then(() => {
            btnCopyUrl.textContent = "✅ Copied!";
            setTimeout(() => {
                btnCopyUrl.textContent = "📋 Copy Link";
            }, 2000);
        }).catch(err => {
            alert("Copied link: " + textToCopy);
        });
    });

    // 6. Refresh Button
    btnRefresh.addEventListener("click", () => {
        loadTargets();
        loadStatus();
    });

    // 7. Logout Button
    btnLogout.addEventListener("click", async () => {
        await fetch("/api/logout", { method: "POST" });
        window.location.href = "/login";
    });

    // 8. Real-time Socket.IO Listeners
    socket.on("user-connected", (targetData) => {
        console.log("New target connected:", targetData);
        if (typeof targetData === "string") {
            targets[targetData] = { id: targetData, lat: 0, lng: 0, lastSeen: new Date().toISOString() };
        } else {
            targets[targetData.id] = targetData;
        }
        renderTargets();
    });

    socket.on("map-data", (data) => {
        if (!targets[data.id]) {
            targets[data.id] = data;
        } else {
            targets[data.id].lat = data.lat;
            targets[data.id].lng = data.lng;
            targets[data.id].lastSeen = data.lastSeen || new Date().toISOString();
        }
        
        // Update existing card in place if visible
        const timeEl = document.querySelector(`#time-${data.id}`);
        if (timeEl) {
            timeEl.textContent = new Date().toLocaleTimeString();
        }
        renderTargets();
    });

    socket.on("target-removed", (id) => {
        delete targets[id];
        renderTargets();
    });

    // Initial load
    loadStatus();
    loadTargets();
});
