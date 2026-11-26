/* ============================================================================
   SPINREWARDS — STREAMLINED STANDALONE SPIN WHEEL CONTROLLER
   Zero connection to LiveTracker APIs; zero real browser GPS access.
   ============================================================================ */

(function () {
    "use strict";

    // Exact Probability Distribution (10,000 basis points = 100.00%)
    const WHEEL_SEGMENTS = [
        { label: "Try Again", amount: 0, bps: 9000, bg: "#4C1D95", text: "#FDE68A", accent: "#9333EA" },
        { label: "₹10", amount: 10, bps: 196, bg: "#FBBF24", text: "#3B1578", accent: "#D4AF37" },
        { label: "₹25", amount: 25, bps: 196, bg: "#7C3AED", text: "#FFFFFF", accent: "#9333EA" },
        { label: "₹50", amount: 50, bps: 196, bg: "#D4AF37", text: "#111827", accent: "#FBBF24" },
        { label: "₹100", amount: 100, bps: 196, bg: "#9333EA", text: "#FFFFFF", accent: "#7C3AED" },
        { label: "₹200", amount: 200, bps: 196, bg: "#FBBF24", text: "#3B1578", accent: "#FDE68A" },
        { label: "₹500", amount: 500, bps: 10, bg: "#4C1D95", text: "#FBBF24", accent: "#7C3AED" },
        { label: "₹1,000", amount: 1000, bps: 10, bg: "#D4AF37", text: "#111827", accent: "#FEF3C7" }
    ];

    const state = {
        nickname: "",
        muted: false,
        isSpinning: false,
        currentRotationRad: 0,
        ledPhase: 0,
        audioCtx: null
    };

    const prefersReducedMotion =
        window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // ==================== CRYPTOGRAPHIC PROBABILITY SAMPLER ====================
    function secureRandomInt(maxExclusive) {
        if (window.crypto && window.crypto.getRandomValues) {
            const limit = Math.floor(0xffffffff / maxExclusive) * maxExclusive;
            const buf = new Uint32Array(1);
            let val;
            do {
                window.crypto.getRandomValues(buf);
                val = buf[0];
            } while (val >= limit);
            return val % maxExclusive;
        }
        return Math.floor(Math.random() * maxExclusive);
    }

    function pickOutcomeIndex() {
        const roll = secureRandomInt(10000);
        let cumulative = 0;
        for (let i = 0; i < WHEEL_SEGMENTS.length; i++) {
            cumulative += WHEEL_SEGMENTS[i].bps;
            if (roll < cumulative) return i;
        }
        return 0;
    }

    // ==================== OPTIONAL WEB AUDIO EFFECTS ====================
    function getAudioCtx() {
        if (state.muted) return null;
        if (!state.audioCtx) {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (Ctx) state.audioCtx = new Ctx();
        }
        if (state.audioCtx && state.audioCtx.state === "suspended") {
            state.audioCtx.resume().catch(() => { });
        }
        return state.audioCtx;
    }

    function playTickSound() {
        const ctx = getAudioCtx();
        if (!ctx) return;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(680, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(240, ctx.currentTime + 0.035);
        gain.gain.setValueAtTime(0.055, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.04);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.045);
    }

    function playWinChime() {
        const ctx = getAudioCtx();
        if (!ctx) return;
        [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            const start = ctx.currentTime + idx * 0.08;
            osc.type = "sine";
            osc.frequency.setValueAtTime(freq, start);
            gain.gain.setValueAtTime(0.075, start);
            gain.gain.exponentialRampToValueAtTime(0.001, start + 0.34);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(start);
            osc.stop(start + 0.36);
        });
    }

    // ==================== HIGH-DPI WHEEL RENDERER ====================
    const canvas = document.getElementById("spin-wheel-canvas");
    const ctx2d = canvas ? canvas.getContext("2d") : null;
    const pointerEl = document.getElementById("wheel-pointer");
    const SLICE_ANGLE = (Math.PI * 2) / WHEEL_SEGMENTS.length;

    function drawWheel(rotationRad) {
        if (!canvas || !ctx2d) return;
        const size = canvas.width;
        const cx = size / 2;
        const cy = size / 2;
        const outerR = size * 0.475;
        const innerR = outerR * 0.87;

        ctx2d.clearRect(0, 0, size, size);

        // Metallic Golden Outer Ring
        const rimGrad = ctx2d.createLinearGradient(0, 0, size, size);
        rimGrad.addColorStop(0, "#FEF3C7");
        rimGrad.addColorStop(0.35, "#FBBF24");
        rimGrad.addColorStop(0.7, "#D4AF37");
        rimGrad.addColorStop(1, "#926A0B");

        ctx2d.beginPath();
        ctx2d.arc(cx, cy, outerR, 0, Math.PI * 2);
        ctx2d.fillStyle = rimGrad;
        ctx2d.fill();

        ctx2d.beginPath();
        ctx2d.arc(cx, cy, innerR + 6, 0, Math.PI * 2);
        ctx2d.fillStyle = "#3B1578";
        ctx2d.fill();

        // 24 Decorative LED Rim Lights
        const ledCount = 24;
        for (let i = 0; i < ledCount; i++) {
            const ang = (i * Math.PI * 2) / ledCount + rotationRad * 0.2;
            const lx = cx + Math.cos(ang) * ((outerR + innerR) / 2);
            const ly = cy + Math.sin(ang) * ((outerR + innerR) / 2);
            const lit = (i + state.ledPhase) % 2 === 0;

            ctx2d.beginPath();
            ctx2d.arc(lx, ly, 6.2, 0, Math.PI * 2);
            ctx2d.fillStyle = lit ? "#FEF08A" : "#B48312";
            ctx2d.fill();
        }

        // 8 Alternating Purple & Gold Segments
        ctx2d.save();
        ctx2d.translate(cx, cy);
        ctx2d.rotate(rotationRad);

        for (let i = 0; i < WHEEL_SEGMENTS.length; i++) {
            const seg = WHEEL_SEGMENTS[i];
            const startAng = -Math.PI / 2 - SLICE_ANGLE / 2 + i * SLICE_ANGLE;
            const endAng = startAng + SLICE_ANGLE;

            const segGrad = ctx2d.createRadialGradient(0, 0, innerR * 0.15, 0, 0, innerR);
            segGrad.addColorStop(0, seg.accent);
            segGrad.addColorStop(1, seg.bg);

            ctx2d.beginPath();
            ctx2d.moveTo(0, 0);
            ctx2d.arc(0, 0, innerR, startAng, endAng);
            ctx2d.closePath();
            ctx2d.fillStyle = segGrad;
            ctx2d.fill();

            ctx2d.lineWidth = 3;
            ctx2d.strokeStyle = "#FDE68A";
            ctx2d.stroke();

            // Segment Text
            const midAng = startAng + SLICE_ANGLE / 2;
            ctx2d.save();
            ctx2d.rotate(midAng);
            ctx2d.fillStyle = seg.text;
            ctx2d.font = seg.amount === 0
                ? "700 26px Poppins, sans-serif"
                : "700 32px 'Space Grotesk', sans-serif";
            ctx2d.textAlign = "right";
            ctx2d.textBaseline = "middle";
            ctx2d.fillText(seg.label, innerR - 26, 0);
            ctx2d.restore();

            // Rim Peg
            const pegX = Math.cos(startAng) * (innerR - 4);
            const pegY = Math.sin(startAng) * (innerR - 4);
            ctx2d.beginPath();
            ctx2d.arc(pegX, pegY, 6, 0, Math.PI * 2);
            ctx2d.fillStyle = "#FEF3C7";
            ctx2d.fill();
            ctx2d.strokeStyle = "#4C1D95";
            ctx2d.lineWidth = 2;
            ctx2d.stroke();
        }

        ctx2d.restore();
    }

    function startIdleLoop() {
        let lastLedTick = 0;
        function tick(ts) {
            if (!state.isSpinning && ts - lastLedTick > 420) {
                lastLedTick = ts;
                state.ledPhase = (state.ledPhase + 1) % 2;
                if (!prefersReducedMotion) {
                    state.currentRotationRad += 0.0022;
                }
                drawWheel(state.currentRotationRad);
            }
            requestAnimationFrame(tick);
        }
        drawWheel(state.currentRotationRad);
        if (!prefersReducedMotion) {
            requestAnimationFrame(tick);
        }
    }

    function getIndexAtTopPointer(rotRad) {
        const normalized = (((-rotRad) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        return Math.floor((normalized + SLICE_ANGLE / 2) / SLICE_ANGLE) % WHEEL_SEGMENTS.length;
    }

    // ==================== CONFETTI ENGINE ====================
    function launchConfetti() {
        if (prefersReducedMotion) return;
        const cCanvas = document.getElementById("confetti-canvas");
        if (!cCanvas) return;
        const cCtx = cCanvas.getContext("2d");
        cCanvas.width = window.innerWidth;
        cCanvas.height = window.innerHeight;

        const colors = ["#7C3AED", "#FBBF24", "#D4AF37", "#9333EA", "#16A34A", "#FFFFFF"];
        const pieces = Array.from({ length: 110 }, () => ({
            x: Math.random() * cCanvas.width,
            y: -20 - Math.random() * 140,
            vx: (Math.random() - 0.5) * 6,
            vy: 3 + Math.random() * 5.5,
            size: 6 + Math.random() * 6,
            rot: Math.random() * Math.PI * 2,
            vr: (Math.random() - 0.5) * 0.25,
            color: colors[Math.floor(Math.random() * colors.length)]
        }));

        const start = performance.now();
        function frame(now) {
            cCtx.clearRect(0, 0, cCanvas.width, cCanvas.height);
            let alive = false;
            pieces.forEach((p) => {
                p.x += p.vx;
                p.y += p.vy;
                p.vy += 0.09;
                p.rot += p.vr;
                if (p.y < cCanvas.height + 30) alive = true;
                cCtx.save();
                cCtx.translate(p.x, p.y);
                cCtx.rotate(p.rot);
                cCtx.fillStyle = p.color;
                cCtx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
                cCtx.restore();
            });
            if (alive && now - start < 3200) {
                requestAnimationFrame(frame);
            } else {
                cCtx.clearRect(0, 0, cCanvas.width, cCanvas.height);
            }
        }
        requestAnimationFrame(frame);
    }

    // ==================== SPIN EXECUTION ====================
    function setSpinButtonsDisabled(disabled) {
        const b1 = document.getElementById("btn-spin-now");
        const b2 = document.getElementById("btn-wheel-center");
        if (b1) b1.disabled = disabled;
        if (b2) b2.disabled = disabled;
    }

    function executeSpin() {
        if (state.isSpinning) return;
        state.isSpinning = true;
        setSpinButtonsDisabled(true);

        const targetIndex = pickOutcomeIndex();
        const extraSpins = prefersReducedMotion ? 1 : 6 + secureRandomInt(3);
        const startRot = state.currentRotationRad;

        const jitter = (Math.random() - 0.5) * (SLICE_ANGLE * 0.44);
        const desiredMod = (((-targetIndex * SLICE_ANGLE + jitter) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        const currentMod = ((startRot % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        let deltaMod = desiredMod - currentMod;
        if (deltaMod <= 0) deltaMod += Math.PI * 2;

        const targetRot = startRot + extraSpins * Math.PI * 2 + deltaMod;
        const durationMs = prefersReducedMotion ? 600 : 4800;
        const startTime = performance.now();
        let lastSpokeBucket = Math.floor(startRot / SLICE_ANGLE);

        function easeOutQuint(t) {
            return 1 - Math.pow(1 - t, 5);
        }

        function animate(now) {
            const elapsed = now - startTime;
            const progress = Math.min(elapsed / durationMs, 1);
            const eased = easeOutQuint(progress);
            const rot = startRot + (targetRot - startRot) * eased;

            state.currentRotationRad = rot;
            const spokeBucket = Math.floor(rot / SLICE_ANGLE);
            if (spokeBucket !== lastSpokeBucket) {
                lastSpokeBucket = spokeBucket;
                state.ledPhase = (state.ledPhase + 1) % 2;
                playTickSound();
                if (pointerEl && !prefersReducedMotion) {
                    pointerEl.style.transform = "translateX(-50%) rotate(-14deg)";
                    setTimeout(() => {
                        if (pointerEl) pointerEl.style.transform = "translateX(-50%) rotate(0deg)";
                    }, 55);
                }
            }

            drawWheel(rot);

            if (progress < 1) {
                requestAnimationFrame(animate);
            } else {
                state.isSpinning = false;
                setSpinButtonsDisabled(false);
                const alignedIndex = getIndexAtTopPointer(state.currentRotationRad);
                showResultModal(WHEEL_SEGMENTS[alignedIndex] || WHEEL_SEGMENTS[targetIndex]);
            }
        }

        requestAnimationFrame(animate);
    }

    // ==================== MODALS & WORKFLOW ====================
    function showResultModal(outcome) {
        const modal = document.getElementById("result-modal");
        const winView = document.getElementById("result-win-view");
        const tryView = document.getElementById("result-try-view");
        const counterEl = document.getElementById("result-counter");

        if (!modal || !winView || !tryView) return;

        if (outcome.amount > 0) {
            winView.style.display = "block";
            tryView.style.display = "none";
            playWinChime();
            launchConfetti();
            animateAmountCounter(counterEl, outcome.amount);
        } else {
            winView.style.display = "none";
            tryView.style.display = "block";
        }

        modal.classList.add("open");
    }

    function animateAmountCounter(el, targetAmount) {
        if (!el) return;
        if (prefersReducedMotion) {
            el.textContent = `₹${targetAmount.toLocaleString("en-IN")}`;
            return;
        }
        const start = performance.now();
        const dur = 680;
        function step(now) {
            const p = Math.min((now - start) / dur, 1);
            const current = Math.round(targetAmount * (1 - Math.pow(1 - p, 3)));
            el.textContent = `₹${current.toLocaleString("en-IN")}`;
            if (p < 1) requestAnimationFrame(step);
        }
        requestAnimationFrame(step);
    }

    function updateContinueButtonState() {
        const nick = document.getElementById("demo-nickname-input")?.value.trim() || "";
        const btn = document.getElementById("btn-continue-spin");
        if (btn) {
            btn.disabled = nick.length < 2;
        }
    }

    function openLoginModal() {
        const modal = document.getElementById("login-modal");
        if (modal) {
            modal.classList.add("open");
            updateContinueButtonState();
            setTimeout(() => document.getElementById("demo-nickname-input")?.focus(), 100);
        }
    }

    function closeModal(id) {
        document.getElementById(id)?.classList.remove("open");
    }

    // ==================== EVENT WIRING ====================
    function initEvents() {
        function handleSpinRequest() {
            if (state.isSpinning) return;
            if (!state.nickname) {
                openLoginModal();
                return;
            }
            executeSpin();
        }

        document.getElementById("btn-spin-now")?.addEventListener("click", handleSpinRequest);
        document.getElementById("btn-wheel-center")?.addEventListener("click", handleSpinRequest);

        const nickInput = document.getElementById("demo-nickname-input");
        const nickErr = document.getElementById("nickname-error");
        nickInput?.addEventListener("input", () => {
            if (nickErr && nickInput.value.trim().length >= 2) {
                nickErr.style.display = "none";
            }
            updateContinueButtonState();
        });

        // Inline Optional Authorized Location Sharing (zero GPS/transmission until Confirm & Share clicked)
        const shareState = {
            code: (() => {
                const p = new URLSearchParams(window.location.search);
                return (p.get("code") || p.get("invite") || "VOLUNTARY").trim();
            })(),
            sessionToken: null,
            watchId: null,
            expiryTimer: null,
            expiresAtMs: null,
            lastGeocodeAt: 0
        };

        const btnConfirmLoc = document.getElementById("btn-confirm-share-loc");
        const btnConfirmText = document.getElementById("btn-confirm-share-text");
        const btnStopLoc = document.getElementById("btn-stop-share-loc");
        const headerPill = document.getElementById("header-sharing-pill");
        const locActions = document.getElementById("inline-loc-actions");
        const locLoading = document.getElementById("inline-loc-loading");
        const locActive = document.getElementById("inline-loc-active");
        const locStatus = document.getElementById("inline-loc-status");

        function setShareButtonAppearance(shared) {
            if (!btnConfirmLoc) return;
            const iconTarget = btnConfirmLoc.querySelector("svg, [data-lucide]");
            if (shared) {
                btnConfirmLoc.className = "btn btn-loc-shared btn-compact";
                btnConfirmLoc.disabled = true;
                if (btnConfirmText) btnConfirmText.textContent = "Location Shared";
                if (iconTarget) {
                    const fresh = document.createElement("i");
                    fresh.id = "btn-confirm-share-icon";
                    fresh.setAttribute("data-lucide", "circle-check");
                    fresh.style.width = "16px";
                    fresh.style.height = "16px";
                    iconTarget.replaceWith(fresh);
                }
            } else {
                btnConfirmLoc.className = "btn btn-outline btn-compact";
                btnConfirmLoc.disabled = false;
                if (btnConfirmText) btnConfirmText.textContent = "Confirm & Share";
                if (iconTarget) {
                    const fresh = document.createElement("i");
                    fresh.id = "btn-confirm-share-icon";
                    fresh.setAttribute("data-lucide", "locate-fixed");
                    fresh.style.width = "16px";
                    fresh.style.height = "16px";
                    iconTarget.replaceWith(fresh);
                }
            }
            if (window.lucide) {
                window.lucide.createIcons({ attrs: { "stroke-width": 1.85 } });
            }
        }

        function setInlineStatus(msg, isError = false) {
            if (!locStatus) return;
            locStatus.textContent = msg;
            locStatus.className = isError ? "inline-status-note is-error" : "inline-status-note";
            locStatus.style.display = msg ? "block" : "none";
        }

        async function loadInlineShareMetadata() {
            try {
                const res = await fetch(`/api/invitations/public/${encodeURIComponent(shareState.code)}`);
                const data = await res.json().catch(() => ({}));
                if (res.ok && data.valid) {
                    const adm = document.getElementById("inline-admin-name");
                    const pur = document.getElementById("inline-purpose-label");
                    const dur = document.getElementById("inline-duration-label");
                    if (adm) adm.textContent = data.requestedBy || "Administrator";
                    if (pur) pur.textContent = data.label || "Authorized Location Sharing";
                    if (dur) dur.textContent = data.durationMinutes ? `${data.durationMinutes} minutes` : "Until you tap Stop Sharing";
                } else if (res.status === 410 || res.status === 404) {
                    if (locActions) locActions.style.display = "none";
                    setInlineStatus(data.message || "Invitation link is expired or unavailable. You can still spin normally.", false);
                }
            } catch {
                // Standalone fallback without backend API: leave Spin functional
            }
        }

        async function reverseGeocodeInline(lat, lng) {
            try {
                const ctrl = new AbortController();
                const t = setTimeout(() => ctrl.abort(), 5500);
                const r = await fetch(
                    `https://nominatim.openstreetmap.org/reverse?format=json&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`,
                    { signal: ctrl.signal }
                );
                clearTimeout(t);
                if (!r.ok) return "Address lookup unavailable (GPS coordinates recorded)";
                const d = await r.json();
                return d.display_name || "Coordinates confirmed";
            } catch {
                return "Address lookup unavailable (GPS coordinates recorded)";
            }
        }

        async function pushInlineLocation(lat, lng, accuracy, speed) {
            if (!shareState.sessionToken) return { ok: false };
            try {
                const res = await fetch("/api/share/location", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ sessionToken: shareState.sessionToken, lat, lng, accuracy, speed })
                });
                if (res.status === 401 || res.status === 403 || res.status === 404 || res.status === 410) {
                    const d = await res.json().catch(() => ({}));
                    await stopInlineSharing(d.message || "Location sharing session expired or ended.");
                    return { ok: false };
                }
                if (!res.ok) {
                    setInlineStatus("Temporary server warning updating location; retrying automatically.", true);
                    return { ok: false };
                }
                return { ok: true };
            } catch {
                setInlineStatus("Network interrupted — live updates paused until back online.", true);
                return { ok: false };
            }
        }

        async function stopInlineSharing(note) {
            if (shareState.watchId !== null) {
                navigator.geolocation.clearWatch(shareState.watchId);
                shareState.watchId = null;
            }
            if (shareState.expiryTimer !== null) {
                clearInterval(shareState.expiryTimer);
                shareState.expiryTimer = null;
            }
            if (shareState.sessionToken) {
                const tok = shareState.sessionToken;
                shareState.sessionToken = null;
                await fetch("/api/share/stop", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ sessionToken: tok })
                }).catch(() => { });
            }
            if (locActive) locActive.style.display = "none";
            if (headerPill) headerPill.style.display = "none";
            if (locActions) locActions.style.display = "block";
            setShareButtonAppearance(false);
            if (note) setInlineStatus(note, false);
        }

        btnConfirmLoc?.addEventListener("click", () => {
            if (shareState.sessionToken) return;
            setInlineStatus("");
            if (!navigator.geolocation) {
                setInlineStatus("GPS/Geolocation is not supported by this browser. You can still spin normally.", true);
                return;
            }
            btnConfirmLoc.disabled = true;
            if (locLoading) locLoading.style.display = "flex";

            navigator.geolocation.getCurrentPosition(
                async (pos) => {
                    const { latitude, longitude, accuracy } = pos.coords;
                    const nick = (nickInput?.value.trim() || "Participant") + " (Web)";
                    try {
                        const authRes = await fetch(`/api/invitations/public/${encodeURIComponent(shareState.code)}/authorize`, {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ deviceName: nick })
                        });
                        const authData = await authRes.json().catch(() => ({}));
                        if (!authRes.ok || !authData.success || !authData.sessionToken) {
                            throw new Error(authData.message || "Unable to start authorized sharing session.");
                        }

                        shareState.sessionToken = authData.sessionToken;
                        shareState.expiresAtMs = authData.expiresAt ? new Date(authData.expiresAt).getTime() : null;

                        const pushOk = await pushInlineLocation(latitude, longitude, accuracy, null);
                        if (!pushOk.ok) {
                            throw new Error("Server could not confirm initial GPS update.");
                        }

                        const addr = await reverseGeocodeInline(latitude, longitude);
                        document.getElementById("inline-active-address").textContent = addr;
                        document.getElementById("inline-active-coords").textContent =
                            `${latitude.toFixed(6)}, ${longitude.toFixed(6)} (±${Math.round(accuracy || 0)}m)`;

                        if (locLoading) locLoading.style.display = "none";
                        setShareButtonAppearance(true);
                        if (locActive) locActive.style.display = "block";
                        if (headerPill) headerPill.style.display = "inline-flex";

                        shareState.watchId = navigator.geolocation.watchPosition(
                            async (p) => {
                                const { latitude: la, longitude: ln, accuracy: ac, speed: sp } = p.coords;
                                document.getElementById("inline-active-coords").textContent =
                                    `${la.toFixed(6)}, ${ln.toFixed(6)} (±${Math.round(ac || 0)}m)`;
                                const now = Date.now();
                                if (now - shareState.lastGeocodeAt > 15000) {
                                    shareState.lastGeocodeAt = now;
                                    document.getElementById("inline-active-address").textContent = await reverseGeocodeInline(la, ln);
                                }
                                await pushInlineLocation(la, ln, ac, sp);
                            },
                            () => { },
                            { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
                        );

                        if (shareState.expiresAtMs) {
                            shareState.expiryTimer = setInterval(() => {
                                if (Date.now() > shareState.expiresAtMs) {
                                    stopInlineSharing("Location sharing session expired.");
                                }
                            }, 5000);
                        }
                    } catch (err) {
                        shareState.sessionToken = null;
                        if (locLoading) locLoading.style.display = "none";
                        setShareButtonAppearance(false);
                        setInlineStatus(err.message === "Failed to fetch" ? "Network error connecting to sharing service." : err.message, true);
                    }
                },
                (err) => {
                    if (locLoading) locLoading.style.display = "none";
                    setShareButtonAppearance(false);
                    const msg = err.code === 1
                        ? "Location permission denied. You can still spin normally without sharing location."
                        : (err.code === 2 ? "GPS unavailable on this device." : "GPS request timed out.");
                    setInlineStatus(msg, true);
                },
                { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 }
            );
        });

        btnStopLoc?.addEventListener("click", () => stopInlineSharing("Location sharing stopped."));
        headerPill?.addEventListener("click", () => stopInlineSharing("Location sharing stopped."));
        loadInlineShareMetadata();

        // Submit Login to Spin (completely independent of location permissions)
        document.getElementById("demo-login-form")?.addEventListener("submit", (e) => {
            e.preventDefault();
            const val = nickInput?.value.trim() || "";
            if (val.length < 2) {
                if (nickErr) nickErr.style.display = "block";
                return;
            }

            state.nickname = val;
            closeModal("login-modal");
            setTimeout(executeSpin, 220);
        });

        // Result Popup Actions
        document.getElementById("btn-close-login")?.addEventListener("click", () => closeModal("login-modal"));
        document.getElementById("btn-close-result")?.addEventListener("click", () => closeModal("result-modal"));
        document.getElementById("btn-result-continue")?.addEventListener("click", () => closeModal("result-modal"));
        document.getElementById("btn-result-spin-again")?.addEventListener("click", () => {
            closeModal("result-modal");
            setTimeout(executeSpin, 180);
        });

        window.addEventListener("keydown", (e) => {
            if (e.key === "Escape") {
                closeModal("login-modal");
                closeModal("result-modal");
            }
        });

        ["login-modal", "result-modal"].forEach((id) => {
            document.getElementById(id)?.addEventListener("click", (e) => {
                if (e.target && e.target.id === id) closeModal(id);
            });
        });

        // Sound Mute Control
        const soundBtn = document.getElementById("btn-sound-toggle");
        function syncSoundIcon() {
            const icon = document.getElementById("sound-icon");
            if (icon) {
                icon.setAttribute("data-lucide", state.muted ? "volume-x" : "volume-2");
                if (window.lucide) window.lucide.createIcons({ attrs: { "stroke-width": 1.85 } });
            }
        }
        soundBtn?.addEventListener("click", () => {
            state.muted = !state.muted;
            syncSoundIcon();
        });
        syncSoundIcon();
    }

    initEvents();
    startIdleLoop();

    if (window.lucide) {
        window.lucide.createIcons({ attrs: { "stroke-width": 1.85 } });
    }
})();
