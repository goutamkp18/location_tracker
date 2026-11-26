const express = require("express");
const path = require("path");
const { tunnel: cloudflaredTunnel } = require("cloudflared");

const app = express();
const PORT = parseInt(process.env.SPINREWARDS_PORT || process.env.PORT, 10) || 6590;

// Strict security & origin-isolation headers
app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Permissions-Policy", "geolocation=(), camera=(), microphone=()");
    next();
});

// Explicitly block any LiveTracker admin / tracking / consent paths on this public origin
app.use(["/api", "/share", "/login", "/map", "/weather"], (req, res) => {
    return res.status(404).json({
        error: "NOT_FOUND",
        message: "This endpoint is not available on the SpinRewards public demonstration origin."
    });
});

// Independent public health probe (no shared state or credentials)
app.get("/health", (req, res) => {
    res.json({
        online: true,
        service: "SpinRewards Public Demonstration",
        isolated: true,
        simulatedOnly: true,
        trackingConnected: false
    });
});

// Serve official Lucide browser bundle locally for reliable offline/HTTPS icons
app.get("/vendor/lucide.min.js", (req, res) => {
    res.sendFile(path.join(__dirname, "../node_modules/lucide/dist/umd/lucide.min.js"));
});

// Serve SpinRewards public static files & assets only
app.use(
    express.static(__dirname, {
        index: "index.html",
        extensions: ["html"],
        setHeaders: (res, filePath) => {
            if (filePath.endsWith(".svg") || filePath.endsWith(".webp")) {
                res.setHeader("Cache-Control", "public, max-age=86400");
            }
        }
    })
);

// SPA fallback to SpinRewards landing page (never serves LiveTracker admin)
app.get("*", (req, res, next) => {
    if (req.path.includes(".")) {
        return next();
    }
    res.sendFile(path.join(__dirname, "index.html"));
});

app.listen(PORT, async () => {
    const localURL = `http://localhost:${PORT}`;
    console.log(`\n======================================================`);
    console.log(`SpinRewards Public Demo Server (Isolated Origin)`);
    console.log(`Local Public URL:  ${localURL}`);
    console.log(`======================================================\n`);

    if (process.env.SKIP_TUNNEL === "1") {
        console.log(`[Notice] Running SpinRewards locally without tunnel (SKIP_TUNNEL=1).`);
        return;
    }

    try {
        const tunnelProcess = await cloudflaredTunnel({
            "--url": localURL,
            "--protocol": "http2"
        });
        const publicHttpsUrl = await tunnelProcess.url;
        console.log(`SpinRewards Public HTTPS URL: ${publicHttpsUrl}\n`);
    } catch (err) {
        console.log(`[Notice] SpinRewards HTTPS tunnel unavailable; serving locally at ${localURL}`);
    }
});
