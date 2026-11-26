const { tunnel: cloudflaredTunnel } = require("cloudflared");
const cookieParser = require("cookie-parser");
const socketIO = require("socket.io");
const express = require("express");
const http = require("http");
const path = require("path");
const config = require("./config");
const { router, verifyTokenString, recordLog } = require("./router");

const app = express();
const server = http.createServer(app);

// Socket.IO configuration with CORS support
const io = new socketIO.Server(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

const PORT = config.port;
global.remoteURL = "";
global.IO = io;

// Middleware
app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Access-Control-Allow-Credentials", "true");
    } else {
        res.setHeader("Access-Control-Allow-Origin", "*");
    }
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    if (req.method === "OPTIONS") {
        return res.sendStatus(204);
    }
    next();
});

app.use(cookieParser());
app.use(express.urlencoded({ extended: false }));
app.use(express.json());

// Security headers
app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("X-XSS-Protection", "1; mode=block");
    next();
});

// Serve frontend assets
const frontendDir = path.join(__dirname, "../frontend");
app.use(express.static(frontendDir));

// Mount routes
app.use("/", router);

// Authenticate Socket.IO connections for admin telemetry
io.use((socket, next) => {
    const token = socket.handshake.auth && socket.handshake.auth.token;
    const session = verifyTokenString(token);
    if (!session) {
        return next(new Error("UNAUTHORIZED"));
    }
    socket.user = session;
    next();
});

io.on("connection", (socket) => {
    socket.join("admins");
    recordLog("INFO", "SOCKET", `Command console connected (${socket.user.username})`);

    socket.on("disconnect", () => {
        recordLog("INFO", "SOCKET", `Command console disconnected`);
    });
});

// Start Server & Optional Cloudflare Tunnel
server.listen(PORT, async () => {
    const localURL = `http://localhost:${PORT}`;
    console.log(`\n======================================================`);
    console.log(`LiveTracker v${config.version} - Designed by ${config.developer}`);
    console.log(`Local Server:  ${localURL}`);
    console.log(`======================================================\n`);
    recordLog("INFO", "SYSTEM", `Server listening on port ${PORT}`);

    try {
        const tunnelProcess = await cloudflaredTunnel({
            "--url": localURL,
            "--protocol": "http2"
        });
        global.remoteURL = await tunnelProcess.url;
        console.log(`Cloudflare Remote Tunnel: ${global.remoteURL}\n`);
        recordLog("SUCCESS", "GATEWAY", "Cloudflare HTTP/2 Gateway online");
        io.to("admins").emit("gateway:ready", { remoteURL: global.remoteURL });
    } catch (err) {
        console.log(`[Notice] Running in local network mode (${localURL})`);
        recordLog("WARNING", "GATEWAY", "Cloudflare tunnel unavailable; operating in local mode");
    }
});
