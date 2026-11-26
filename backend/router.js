const express = require("express");
const crypto = require("crypto");
const path = require("path");
const config = require("./config");

const router = express.Router();

// ==================== IN-MEMORY STATE ====================

// Active Admin Auth Sessions: Map<token, { username, createdAt, expiresAt }>
const AUTH_SESSIONS = new Map();

// Active Location Sharing Sessions: Map<sessionId, SessionObject>
// SessionObject: {
//   id: string,
//   token: string,
//   deviceName: string,
//   status: "active" | "stopped" | "expired",
//   createdAt: string,
//   expiresAt: string | null,
//   durationMinutes: number | null,
//   lat: number | null,
//   lng: number | null,
//   accuracy: number | null,
//   speed: number | null,
//   lastUpdated: string | null,
//   history: Array<{ lat: number, lng: number, accuracy: number, time: string }>
// }
const SESSIONS = new Map();

// Generate cryptographically secure token
function generateSecureToken(prefix = "tok") {
    return `${prefix}_${crypto.randomBytes(24).toString("hex")}`;
}

// Generate human-friendly 6-char share code
function generateShareCode() {
    return crypto.randomBytes(3).toString("hex").toUpperCase();
}

// Check session expiration helper
function isSessionExpired(session) {
    if (!session.expiresAt) return false;
    return new Date() > new Date(session.expiresAt);
}

// Clean up expired sessions periodically (every 5 minutes)
setInterval(() => {
    const now = new Date();
    for (const [id, session] of SESSIONS.entries()) {
        if (session.status === "active" && session.expiresAt && now > new Date(session.expiresAt)) {
            session.status = "expired";
            if (global.IO) {
                global.IO.emit("session:expired", { id });
            }
        }
    }
}, 5 * 60 * 1000);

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

function verifyAuth(req) {
    const token = getAuthToken(req);
    if (!token) return null;
    const session = AUTH_SESSIONS.get(token);
    if (!session) return null;
    if (new Date() > new Date(session.expiresAt)) {
        AUTH_SESSIONS.delete(token);
        return null;
    }
    return session;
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

// Sign In
router.post("/api/auth/login", (req, res) => {
    const { username, password } = req.body;

    if (!username || !password) {
        return res.status(400).json({
            success: false,
            message: "Username and password are required."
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

        return res.json({
            success: true,
            token,
            user: { username, role: "admin" },
            expiresAt: expiresAt.toISOString()
        });
    }

    return res.status(401).json({
        success: false,
        message: "Invalid credentials. Please verify your username and password."
    });
});

// Check Current Session Status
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

// Sign Out
router.post("/api/auth/logout", (req, res) => {
    const token = getAuthToken(req);
    if (token) {
        AUTH_SESSIONS.delete(token);
    }
    res.clearCookie("livetracker_token");
    res.json({ success: true, message: "Logged out successfully" });
});

// ==================== SYSTEM & STATUS ROUTES ====================

router.get("/api/status", (req, res) => {
    let activeCount = 0;
    for (const session of SESSIONS.values()) {
        if (session.status === "active" && !isSessionExpired(session)) {
            activeCount++;
        }
    }

    res.json({
        online: true,
        appName: config.appName,
        version: config.version,
        developer: config.developer,
        remoteURL: global.remoteURL || `http://localhost:${config.port}`,
        activeSessions: activeCount,
        totalSessions: SESSIONS.size
    });
});

// ==================== LOCATION SHARING (TRANSPARENT SESSIONS) ====================

// 1. Start a transparent location-sharing session
// Client explicitly defines deviceName and duration
router.post("/api/share/start", (req, res) => {
    const { deviceName, durationMinutes } = req.body;

    const name = (deviceName || "Android Device").trim().substring(0, 50);
    const duration = durationMinutes ? parseInt(durationMinutes, 10) : null;

    const sessionId = "ses_" + crypto.randomBytes(6).toString("hex");
    const sessionToken = generateSecureToken("shr");
    const shareCode = generateShareCode();

    let expiresAt = null;
    if (duration && duration > 0 && duration <= 1440) { // Max 24 hours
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

    // Notify listeners via Socket.IO
    if (global.IO) {
        global.IO.emit("session:created", {
            id: sessionObj.id,
            deviceName: sessionObj.deviceName,
            shareCode: sessionObj.shareCode,
            status: sessionObj.status,
            createdAt: sessionObj.createdAt,
            expiresAt: sessionObj.expiresAt
        });
    }

    console.log(`[Sharing] Started session ${sessionId} for device: "${name}" (Duration: ${duration ? duration + "m" : "Until stopped"})`);

    res.json({
        success: true,
        sessionId,
        sessionToken,
        shareCode,
        deviceName: name,
        expiresAt
    });
});

// 2. Transmit coordinates from the active sharing client
router.post("/api/share/location", (req, res) => {
    const { sessionToken, lat, lng, accuracy, speed } = req.body;

    if (!sessionToken) {
        return res.status(401).json({ success: false, message: "Missing session token" });
    }

    // Find session by sessionToken
    let targetSession = null;
    for (const session of SESSIONS.values()) {
        if (session.token === sessionToken) {
            targetSession = session;
            break;
        }
    }

    if (!targetSession) {
        return res.status(404).json({ success: false, message: "Session not found or has been revoked" });
    }

    if (targetSession.status !== "active") {
        return res.status(403).json({ success: false, message: `Session is ${targetSession.status}` });
    }

    if (isSessionExpired(targetSession)) {
        targetSession.status = "expired";
        return res.status(410).json({ success: false, message: "Location sharing session has expired" });
    }

    // Coordinate validation
    const numLat = parseFloat(lat);
    const numLng = parseFloat(lng);
    const numAccuracy = accuracy !== undefined ? parseFloat(accuracy) : null;
    const numSpeed = speed !== undefined ? parseFloat(speed) : null;

    if (isNaN(numLat) || isNaN(numLng) || numLat < -90 || numLat > 90 || numLng < -180 || numLng > 180) {
        return res.status(400).json({ success: false, message: "Invalid latitude or longitude coordinate bounds" });
    }

    const now = new Date().toISOString();
    targetSession.lat = numLat;
    targetSession.lng = numLng;
    targetSession.accuracy = numAccuracy;
    targetSession.speed = numSpeed;
    targetSession.lastUpdated = now;

    // Maintain history trail (capped to last 50 points)
    targetSession.history.push({
        lat: numLat,
        lng: numLng,
        accuracy: numAccuracy,
        time: now
    });
    if (targetSession.history.length > 50) {
        targetSession.history.shift();
    }

    // Broadcast to authorized viewers via Socket.IO
    if (global.IO) {
        global.IO.emit("session:location", {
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

// 3. Stop location-sharing session (called by sharer or owner)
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
    console.log(`[Sharing] Session ${targetSession.id} stopped`);

    if (global.IO) {
        global.IO.emit("session:stopped", { id: targetSession.id });
    }

    res.json({ success: true, message: "Location sharing stopped successfully" });
});

// ==================== PROTECTED SESSION MANAGEMENT (ADMIN / VIEWER) ====================

// List all authorized sessions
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

// Get detailed session information with history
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
            status: isSessionExpired(s) ? "expired" : s.status,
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

// Revoke and delete session
router.delete("/api/sessions/:id", requireAuth, (req, res) => {
    const s = SESSIONS.get(req.params.id);
    if (!s) {
        return res.status(404).json({ success: false, message: "Session not found" });
    }

    SESSIONS.delete(req.params.id);
    if (global.IO) {
        global.IO.emit("session:deleted", { id: req.params.id });
    }

    res.json({ success: true, message: `Session ${req.params.id} revoked and deleted` });
});

// ==================== FRONTEND STATIC ROUTING ====================

const frontendPath = path.join(__dirname, "../frontend");

router.get("*", (req, res, next) => {
    // If request has file extension, let static handler take it
    if (req.path.includes(".")) {
        return next();
    }
    // Otherwise serve single-page application entry point
    res.sendFile(path.join(frontendPath, "index.html"));
});

module.exports = router;
