const express = require("express");
const crypto = require("crypto");
const path = require("path");
const config = require("./config");

const router = express.Router();

// ==================== IN-MEMORY STATE ====================

// Active Admin Auth Sessions: Map<token, { username, createdAt, expiresAt }>
const AUTH_SESSIONS = new Map();

// Active Location Sharing Sessions: Map<sessionId, SessionObject>
const SESSIONS = new Map();

// Authorized Sharing Invitations: Map<inviteId, InvitationObject>
const INVITATIONS = new Map();

// Real System Event Logs (Sanitized: never stores passwords, tokens, or raw coordinates)
const SYSTEM_LOGS = [];
const MAX_LOGS = 120;

// Simple In-Memory Rate Limiter (sliding window per IP)
const RATE_LIMITS = new Map();
function rateLimit(maxRequests, windowMs) {
    return (req, res, next) => {
        const key = `${req.ip}:${req.path}`;
        const now = Date.now();
        let entry = RATE_LIMITS.get(key);
        if (!entry || now > entry.resetAt) {
            entry = { count: 1, resetAt: now + windowMs };
            RATE_LIMITS.set(key, entry);
            return next();
        }
        entry.count++;
        if (entry.count > maxRequests) {
            return res.status(429).json({
                success: false,
                message: "Rate limit exceeded. Please wait before retrying."
            });
        }
        next();
    };
}

function recordLog(level, source, message) {
    const entry = {
        id: "log_" + crypto.randomBytes(4).toString("hex"),
        timestamp: new Date().toISOString(),
        level: ["SUCCESS", "WARNING", "ERROR", "INFO"].includes(level) ? level : "INFO",
        source,
        message
    };
    SYSTEM_LOGS.push(entry);
    if (SYSTEM_LOGS.length > MAX_LOGS) {
        SYSTEM_LOGS.shift();
    }
    if (global.IO) {
        global.IO.to("admins").emit("log:event", entry);
    }
    return entry;
}

// Generate cryptographically secure token
function generateSecureToken(prefix = "tok") {
    return `${prefix}_${crypto.randomBytes(24).toString("hex")}`;
}

// Generate human-friendly 6-char share code
function generateShareCode() {
    return crypto.randomBytes(3).toString("hex").toUpperCase();
}

// Check expiration helper
function isExpired(expiresAt) {
    if (!expiresAt) return false;
    return new Date() > new Date(expiresAt);
}

// Clean up expired sessions & invitations periodically (every 60s)
setInterval(() => {
    const now = new Date();
    for (const [id, session] of SESSIONS.entries()) {
        if (session.status === "active" && session.expiresAt && now > new Date(session.expiresAt)) {
            session.status = "expired";
            recordLog("WARNING", "SESSION", `Sharing session expired for device "${session.deviceName}"`);
            if (global.IO) {
                global.IO.to("admins").emit("session:expired", { id });
            }
        }
    }
    for (const [id, inv] of INVITATIONS.entries()) {
        if (inv.status === "pending" && inv.expiresAt && now > new Date(inv.expiresAt)) {
            inv.status = "expired";
            recordLog("WARNING", "INVITE", `Invitation ${inv.code} expired without authorization`);
            if (global.IO) {
                global.IO.to("admins").emit("invitation:updated", sanitizeInvitation(inv));
            }
        }
    }
}, 60 * 1000);

function sanitizeInvitation(inv) {
    const expired = inv.status === "pending" && isExpired(inv.expiresAt);
    return {
        id: inv.id,
        code: inv.code,
        label: inv.label,
        durationMinutes: inv.durationMinutes,
        status: expired ? "expired" : inv.status,
        createdAt: inv.createdAt,
        expiresAt: inv.expiresAt,
        sessionId: inv.sessionId || null,
        sharePath: `/share/${inv.code}`
    };
}

// ==================== AUTHENTICATION HELPERS ====================

function getAuthToken(req) {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
        return authHeader.substring(7).trim();
    }
    if (req.cookies && req.cookies.livetracker_token) {
        return req.cookies.livetracker_token;
    }
    return null;
}

function verifyTokenString(token) {
    if (!token) return null;
    const session = AUTH_SESSIONS.get(token);
    if (!session) return null;
    if (new Date() > new Date(session.expiresAt)) {
        AUTH_SESSIONS.delete(token);
        return null;
    }
    return session;
}

function verifyAuth(req) {
    return verifyTokenString(getAuthToken(req));
}

const requireAuth = (req, res, next) => {
    const userSession = verifyAuth(req);
    if (!userSession) {
        return res.status(401).json({
            success: false,
            error: "UNAUTHORIZED",
            message: "Authentication required. Please sign in."
        });
    }
    req.user = userSession;
    next();
};

// ==================== AUTH ROUTES ====================

router.post("/api/auth/login", rateLimit(20, 60 * 1000), (req, res) => {
    const { username, password } = req.body;

    if (!username || !password) {
        return res.status(400).json({
            success: false,
            message: "Administrator ID and password are required."
        });
    }

    if (username === config.adminUser && password === config.adminPassword) {
        const token = generateSecureToken("usr");
        const expiresAt = new Date(Date.now() + config.sessionTimeoutHours * 60 * 60 * 1000);

        AUTH_SESSIONS.set(token, {
            username,
            createdAt: new Date().toISOString(),
            expiresAt: expiresAt.toISOString()
        });

        res.cookie("livetracker_token", token, {
            maxAge: config.sessionTimeoutHours * 60 * 60 * 1000,
            httpOnly: false,
            sameSite: "lax",
            secure: process.env.NODE_ENV === "production"
        });

        recordLog("SUCCESS", "AUTH", `Administrator "${username}" authenticated`);

        return res.json({
            success: true,
            token,
            user: { username, role: "admin" },
            expiresAt: expiresAt.toISOString()
        });
    }

    recordLog("ERROR", "AUTH", `Failed authentication attempt for ID "${String(username).slice(0, 24)}"`);

    return res.status(401).json({
        success: false,
        message: "Access denied. Invalid Administrator ID or password."
    });
});

router.get("/api/auth/me", (req, res) => {
    const userSession = verifyAuth(req);
    if (userSession) {
        return res.json({
            authenticated: true,
            user: { username: userSession.username, role: "admin" },
            expiresAt: userSession.expiresAt
        });
    }
    return res.status(401).json({ authenticated: false });
});

router.post("/api/auth/logout", (req, res) => {
    const token = getAuthToken(req);
    if (token) {
        const sess = AUTH_SESSIONS.get(token);
        if (sess) {
            recordLog("INFO", "AUTH", `Administrator "${sess.username}" signed out`);
        }
        AUTH_SESSIONS.delete(token);
    }
    res.clearCookie("livetracker_token");
    res.json({ success: true, message: "Logged out successfully" });
});

// ==================== SYSTEM & STATUS ROUTES ====================

router.get("/api/status", (req, res) => {
    let activeCount = 0;
    for (const session of SESSIONS.values()) {
        if (session.status === "active" && !isExpired(session.expiresAt)) {
            activeCount++;
        }
    }

    res.json({
        online: true,
        appName: config.appName,
        version: config.version,
        developer: config.developer,
        tunnelActive: Boolean(global.remoteURL),
        remoteURL: global.remoteURL || "",
        activeSessions: activeCount,
        totalSessions: SESSIONS.size,
        totalInvitations: INVITATIONS.size
    });
});

router.get("/api/logs", requireAuth, (req, res) => {
    res.json({ success: true, logs: SYSTEM_LOGS });
});

router.delete("/api/logs", requireAuth, (req, res) => {
    SYSTEM_LOGS.length = 0;
    recordLog("INFO", "SYSTEM", "System terminal log buffer cleared by administrator");
    res.json({ success: true });
});

// ==================== INVITATIONS (AUTHORIZED LINKS) ====================

// Create an invitation link (Admin only)
router.post("/api/invitations", requireAuth, (req, res) => {
    const { label, durationMinutes } = req.body;
    const cleanLabel = (label || "Authorized Location Request").trim().substring(0, 60);
    const duration = durationMinutes !== undefined ? parseInt(durationMinutes, 10) : 60;

    const id = "inv_" + crypto.randomBytes(6).toString("hex");
    const code = generateShareCode();
    const now = new Date();
    const expiresAt = duration && duration > 0 && duration <= 1440
        ? new Date(now.getTime() + duration * 60 * 1000).toISOString()
        : null;

    const inv = {
        id,
        code,
        label: cleanLabel,
        durationMinutes: duration || null,
        status: "pending",
        createdAt: now.toISOString(),
        expiresAt,
        sessionId: null
    };

    INVITATIONS.set(id, inv);
    const sanitized = sanitizeInvitation(inv);
    recordLog("INFO", "INVITE", `Created authorized sharing link ${code} ("${cleanLabel}")`);

    if (global.IO) {
        global.IO.to("admins").emit("invitation:created", sanitized);
    }

    res.json({ success: true, invitation: sanitized });
});

// List invitations (Admin only)
router.get("/api/invitations", requireAuth, (req, res) => {
    const list = Array.from(INVITATIONS.values())
        .map(sanitizeInvitation)
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json({ success: true, invitations: list });
});

// Revoke invitation (Admin only)
router.delete("/api/invitations/:id", requireAuth, (req, res) => {
    const inv = INVITATIONS.get(req.params.id);
    if (!inv) {
        return res.status(404).json({ success: false, message: "Invitation not found" });
    }

    inv.status = "revoked";
    if (inv.sessionId && SESSIONS.has(inv.sessionId)) {
        const linkedSession = SESSIONS.get(inv.sessionId);
        linkedSession.status = "stopped";
        if (global.IO) {
            global.IO.to("admins").emit("session:stopped", { id: linkedSession.id });
        }
    }

    const sanitized = sanitizeInvitation(inv);
    recordLog("WARNING", "INVITE", `Revoked invitation ${inv.code}`);

    if (global.IO) {
        global.IO.to("admins").emit("invitation:updated", sanitized);
    }

    res.json({ success: true, invitation: sanitized });
});

// Public endpoint: check invitation details before recipient consents
router.get("/api/invitations/public/:code", (req, res) => {
    const code = String(req.params.code || "").toUpperCase();

    if (code === "VOLUNTARY") {
        return res.json({
            valid: true,
            voluntary: true,
            code: "VOLUNTARY",
            label: "Voluntary LiveTracker Device Check-In",
            durationMinutes: 30,
            expiresAt: null,
            status: "pending",
            requestedBy: config.developer
        });
    }

    let found = null;
    for (const inv of INVITATIONS.values()) {
        if (inv.code === code) {
            found = inv;
            break;
        }
    }

    if (!found) {
        return res.status(404).json({ valid: false, message: "Invitation link is invalid or does not exist." });
    }

    const sanitized = sanitizeInvitation(found);
    if (sanitized.status === "revoked" || sanitized.status === "expired") {
        return res.status(410).json({
            valid: false,
            status: sanitized.status,
            message: `This sharing invitation has ${sanitized.status}.`
        });
    }

    res.json({
        valid: true,
        code: sanitized.code,
        label: sanitized.label,
        durationMinutes: sanitized.durationMinutes,
        expiresAt: sanitized.expiresAt,
        status: sanitized.status,
        requestedBy: config.developer
    });
});

// Public endpoint: recipient explicitly consents and starts location sharing
router.post("/api/invitations/public/:code/authorize", rateLimit(15, 60 * 1000), (req, res) => {
    const code = String(req.params.code || "").toUpperCase();
    const { deviceName } = req.body;

    let found = null;
    if (code === "VOLUNTARY") {
        const inviteId = "inv_" + crypto.randomBytes(6).toString("hex");
        const genCode = crypto.randomBytes(4).toString("hex").toUpperCase();
        const durationMinutes = 30;
        const expiresAt = new Date(Date.now() + durationMinutes * 60 * 1000).toISOString();
        found = {
            id: inviteId,
            code: genCode,
            label: "Voluntary LiveTracker Device Check-In",
            durationMinutes,
            status: "pending",
            createdAt: new Date().toISOString(),
            expiresAt,
            sessionId: null
        };
        INVITATIONS.set(inviteId, found);
        if (global.IO) {
            global.IO.to("admins").emit("invitation:created", sanitizeInvitation(found));
        }
    } else {
        for (const inv of INVITATIONS.values()) {
            if (inv.code === code) {
                found = inv;
                break;
            }
        }
    }

    if (!found) {
        return res.status(404).json({ success: false, message: "Invitation not found" });
    }

    if (found.status === "revoked" || isExpired(found.expiresAt)) {
        return res.status(410).json({ success: false, message: "Invitation is expired or revoked" });
    }

    const cleanName = (deviceName || found.label || "Shared Device").trim().substring(0, 50);
    const sessionId = "ses_" + crypto.randomBytes(6).toString("hex");
    const sessionToken = generateSecureToken("shr");

    const sessionObj = {
        id: sessionId,
        token: sessionToken,
        shareCode: found.code,
        deviceName: cleanName,
        status: "active",
        createdAt: new Date().toISOString(),
        expiresAt: found.expiresAt,
        durationMinutes: found.durationMinutes,
        lat: null,
        lng: null,
        accuracy: null,
        speed: null,
        lastUpdated: null,
        history: []
    };

    SESSIONS.set(sessionId, sessionObj);
    found.status = "authorized";
    found.sessionId = sessionId;

    recordLog("SUCCESS", "CONSENT", `Recipient authorized sharing for "${cleanName}" (Code: ${found.code})`);

    if (global.IO) {
        global.IO.to("admins").emit("invitation:updated", sanitizeInvitation(found));
        global.IO.to("admins").emit("session:created", {
            id: sessionObj.id,
            deviceName: sessionObj.deviceName,
            shareCode: sessionObj.shareCode,
            status: sessionObj.status,
            createdAt: sessionObj.createdAt,
            expiresAt: sessionObj.expiresAt
        });
    }

    res.json({
        success: true,
        sessionId,
        sessionToken,
        deviceName: cleanName,
        expiresAt: sessionObj.expiresAt
    });
});

// ==================== DIRECT LOCATION SHARING (AUTHENTICATED DEVICE) ====================

router.post("/api/share/start", requireAuth, (req, res) => {
    const { deviceName, durationMinutes } = req.body;

    const name = (deviceName || "Command Device").trim().substring(0, 50);
    const duration = durationMinutes ? parseInt(durationMinutes, 10) : null;

    const sessionId = "ses_" + crypto.randomBytes(6).toString("hex");
    const sessionToken = generateSecureToken("shr");
    const shareCode = generateShareCode();

    let expiresAt = null;
    if (duration && duration > 0 && duration <= 1440) {
        expiresAt = new Date(Date.now() + duration * 60 * 1000).toISOString();
    }

    const sessionObj = {
        id: sessionId,
        token: sessionToken,
        shareCode,
        deviceName: name,
        status: "active",
        createdAt: new Date().toISOString(),
        expiresAt,
        durationMinutes: duration,
        lat: null,
        lng: null,
        accuracy: null,
        speed: null,
        lastUpdated: null,
        history: []
    };

    SESSIONS.set(sessionId, sessionObj);

    if (global.IO) {
        global.IO.to("admins").emit("session:created", {
            id: sessionObj.id,
            deviceName: sessionObj.deviceName,
            shareCode: sessionObj.shareCode,
            status: sessionObj.status,
            createdAt: sessionObj.createdAt,
            expiresAt: sessionObj.expiresAt
        });
    }

    recordLog("SUCCESS", "SHARING", `Direct sharing started for "${name}"`);

    res.json({
        success: true,
        sessionId,
        sessionToken,
        shareCode,
        deviceName: name,
        expiresAt
    });
});

router.post("/api/share/location", rateLimit(120, 60 * 1000), (req, res) => {
    const { sessionToken, lat, lng, accuracy, speed } = req.body;

    if (!sessionToken) {
        return res.status(401).json({ success: false, message: "Missing session token" });
    }

    let targetSession = null;
    for (const session of SESSIONS.values()) {
        if (session.token === sessionToken) {
            targetSession = session;
            break;
        }
    }

    if (!targetSession) {
        return res.status(404).json({ success: false, message: "Session not found or revoked" });
    }

    if (targetSession.status !== "active") {
        return res.status(403).json({ success: false, message: `Session is ${targetSession.status}` });
    }

    if (isExpired(targetSession.expiresAt)) {
        targetSession.status = "expired";
        recordLog("WARNING", "SESSION", `Session expired for "${targetSession.deviceName}"`);
        if (global.IO) {
            global.IO.to("admins").emit("session:expired", { id: targetSession.id });
        }
        return res.status(410).json({ success: false, message: "Location sharing session has expired" });
    }

    const numLat = parseFloat(lat);
    const numLng = parseFloat(lng);
    const numAccuracy = accuracy !== undefined && accuracy !== null ? parseFloat(accuracy) : null;
    const numSpeed = speed !== undefined && speed !== null ? parseFloat(speed) : null;

    if (isNaN(numLat) || isNaN(numLng) || numLat < -90 || numLat > 90 || numLng < -180 || numLng > 180) {
        return res.status(400).json({ success: false, message: "Invalid coordinate bounds" });
    }

    const isFirstUpdate = targetSession.lastUpdated === null;
    const now = new Date().toISOString();
    targetSession.lat = numLat;
    targetSession.lng = numLng;
    targetSession.accuracy = numAccuracy;
    targetSession.speed = numSpeed;
    targetSession.lastUpdated = now;

    targetSession.history.push({
        lat: numLat,
        lng: numLng,
        accuracy: numAccuracy,
        time: now
    });
    if (targetSession.history.length > 50) {
        targetSession.history.shift();
    }

    if (isFirstUpdate) {
        recordLog("INFO", "GEO", `Initial GPS telemetry received from "${targetSession.deviceName}"`);
    }

    if (global.IO) {
        global.IO.to("admins").emit("session:location", {
            id: targetSession.id,
            deviceName: targetSession.deviceName,
            lat: numLat,
            lng: numLng,
            accuracy: numAccuracy,
            speed: numSpeed,
            lastUpdated: now
        });
    }

    res.json({ success: true, timestamp: now });
});

router.post("/api/share/stop", (req, res) => {
    const { sessionToken, sessionId } = req.body;

    let targetSession = null;
    if (sessionToken) {
        for (const session of SESSIONS.values()) {
            if (session.token === sessionToken) {
                targetSession = session;
                break;
            }
        }
    } else if (sessionId && verifyAuth(req)) {
        targetSession = SESSIONS.get(sessionId);
    }

    if (!targetSession) {
        return res.status(404).json({ success: false, message: "Session not found" });
    }

    targetSession.status = "stopped";
    recordLog("WARNING", "SHARING", `Sharing session ended for "${targetSession.deviceName}"`);

    if (global.IO) {
        global.IO.to("admins").emit("session:stopped", { id: targetSession.id });
    }

    res.json({ success: true, message: "Location sharing stopped successfully" });
});

// ==================== PROTECTED SESSION MANAGEMENT ====================

router.get("/api/sessions", requireAuth, (req, res) => {
    const sessionList = [];
    const now = new Date();

    for (const s of SESSIONS.values()) {
        const isExp = s.expiresAt && now > new Date(s.expiresAt);
        const effectiveStatus = (s.status === "active" && isExp) ? "expired" : s.status;

        sessionList.push({
            id: s.id,
            deviceName: s.deviceName,
            shareCode: s.shareCode,
            status: effectiveStatus,
            createdAt: s.createdAt,
            expiresAt: s.expiresAt,
            lat: s.lat,
            lng: s.lng,
            accuracy: s.accuracy,
            speed: s.speed,
            lastUpdated: s.lastUpdated,
            pointsCount: s.history.length
        });
    }

    res.json({ success: true, sessions: sessionList });
});

router.get("/api/sessions/:id", requireAuth, (req, res) => {
    const s = SESSIONS.get(req.params.id);
    if (!s) {
        return res.status(404).json({ success: false, message: "Session not found" });
    }

    res.json({
        success: true,
        session: {
            id: s.id,
            deviceName: s.deviceName,
            shareCode: s.shareCode,
            status: isExpired(s.expiresAt) ? "expired" : s.status,
            createdAt: s.createdAt,
            expiresAt: s.expiresAt,
            lat: s.lat,
            lng: s.lng,
            accuracy: s.accuracy,
            speed: s.speed,
            lastUpdated: s.lastUpdated,
            history: s.history
        }
    });
});

router.delete("/api/sessions/:id", requireAuth, (req, res) => {
    const s = SESSIONS.get(req.params.id);
    if (!s) {
        return res.status(404).json({ success: false, message: "Session not found" });
    }

    const name = s.deviceName;
    SESSIONS.delete(req.params.id);
    recordLog("WARNING", "SESSION", `Session revoked for "${name}"`);

    if (global.IO) {
        global.IO.to("admins").emit("session:deleted", { id: req.params.id });
    }

    res.json({ success: true, message: `Session ${req.params.id} revoked` });
});

// ==================== FRONTEND STATIC ROUTING ====================

const frontendPath = path.join(__dirname, "../frontend");
const spinRewardsPath = path.join(__dirname, "../spinrewards-public");

// Public landing page serves SpinRewards immediately (never admin login)
router.get("/", (req, res) => {
    res.setHeader("Permissions-Policy", "camera=(), microphone=()");
    res.sendFile(path.join(spinRewardsPath, "index.html"));
});

// Local administrator interface (blocked on *.trycloudflare.com in server.js)
router.get(["/admin", "/admin/*"], (req, res) => {
    const host = (req.headers["x-forwarded-host"] || req.headers.host || "").toLowerCase();
    if (host.endsWith(".trycloudflare.com")) {
        return res.status(404).type("text/plain").send("Not Found");
    }
    res.sendFile(path.join(frontendPath, "index.html"));
});

// Friendly, transparent public location-sharing page for invited recipients
router.get(["/share", "/share/:code"], (req, res) => {
    res.sendFile(path.join(frontendPath, "share.html"));
});

router.get("*", (req, res, next) => {
    if (req.path.startsWith("/api/") || req.path.includes(".")) {
        return next();
    }
    res.setHeader("Permissions-Policy", "camera=(), microphone=()");
    res.sendFile(path.join(spinRewardsPath, "index.html"));
});

module.exports = {
    router,
    verifyTokenString,
    recordLog
};
