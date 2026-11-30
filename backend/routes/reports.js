const express = require("express");
const router = express.Router();

const { authenticate, requireAdmin } = require("../middleware/auth");
const { getServiceStats, getUserHistory } = require("../data/reportData");

// Convert values into CSV format.
function csvRow(values) {
    return values.map(value => {
        const text = String(value ?? "");
        return '"' + text.replace(/"/g, '""') + '"';
    }).join(",");
}

// Generate administrator report.
router.get("/", authenticate, requireAdmin, (req, res) => {
    try {
        const services = getServiceStats();
        const history = getUserHistory();

        const rows = [];

        // Report information
        rows.push(csvRow(["QueueSmart Report"]));
        rows.push(csvRow(["Generated At", new Date().toISOString()]));
        rows.push("");

        // Service statistics
        rows.push(csvRow(["Service Statistics"]));

        rows.push(csvRow([
            "Service", "Description", "Priority", "Status",
            "Expected Duration (min)", "Joined", "Left",
            "Removed", "Served", "Waiting", "Average Wait (min)"
        ]));

        services.forEach(s => {
            rows.push(csvRow([
                s.service,
                s.description,
                s.priority,
                s.status,
                s.expected_duration,
                s.joined,
                s.left_count,
                s.removed,
                s.served,
                s.waiting,
                s.average_wait ?? "N/A"
            ]));
        });

        rows.push("");

        // User participation history
        rows.push(csvRow(["User Participation History"]));

        rows.push(csvRow([
            "Name", "Email", "Service", "Priority",
            "Join Time (UTC)", "Served Time (UTC)",
            "Status", "Wait Time (min)"
        ]));

        history.forEach(h => {
            rows.push(csvRow([
                h.name,
                h.email,
                h.service,
                h.priority,
                h.join_time,
                h.served_time,
                h.status,
                h.wait_time ?? "N/A"
            ]));
        });

        // Download CSV file.
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition",
            'attachment; filename="QueueSmart_Report.csv"');
        res.setHeader("Cache-Control", "no-store");

        res.send(rows.join("\r\n"));

    } catch (error) {
        console.error("Report generation failed:", error);
        res.status(500).json({
            error: "Could not generate report."
        });
    }
});

module.exports = router;