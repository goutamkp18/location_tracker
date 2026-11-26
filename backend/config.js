// LiveTracker - Configuration
module.exports = {
    port: parseInt(process.env.PORT, 10) || 6589,
    adminUser: process.env.ADMIN_USER || "admin",
    adminPassword: process.env.ADMIN_PASSWORD || "admin",
    sessionTimeoutHours: 24,
    appName: "LiveTracker",
    version: "2.0.0",
    developer: "Gangadhar"
};
