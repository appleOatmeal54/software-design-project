const db = require("../database");

// Retrieve service details and queue statistics.
function getServiceStats() {
    return db.prepare(`
        SELECT
            s.service_name AS service,
            s.description,
            s.priority_level AS priority,
            s.status,
            s.expected_duration,

            COUNT(e.entry_id) AS joined,

            (SELECT COUNT(*)
             FROM QueueHistory h
             WHERE h.service_id = s.service_id
             AND h.outcome = 'Left') AS left_count,

            (SELECT COUNT(*)
             FROM QueueHistory h
             WHERE h.service_id = s.service_id
             AND h.outcome = 'Removed') AS removed,

            COUNT(CASE WHEN e.status = 'served'
                THEN 1 END) AS served,

            COUNT(CASE WHEN e.status = 'waiting'
                THEN 1 END) AS waiting,

            ROUND(AVG(CASE WHEN e.status = 'served'
                AND e.served_time IS NOT NULL
                THEN (julianday(e.served_time) -
                      julianday(e.join_time)) * 1440
                END), 2) AS average_wait

        FROM Service s
        LEFT JOIN Queue q ON s.service_id = q.service_id
        LEFT JOIN QueueEntry e ON q.queue_id = e.queue_id
        GROUP BY s.service_id
        ORDER BY s.service_id
    `).all();
}

// Retrieve user queue participation history.
function getUserHistory() {
    return db.prepare(`
        SELECT
            up.full_name AS name,
            u.email,
            s.service_name AS service,
            e.priority,
            e.join_time,
            e.served_time,
            e.status,

            ROUND((julianday(e.served_time) -
                   julianday(e.join_time)) * 1440, 2)
                   AS wait_time

        FROM QueueEntry e
        JOIN Queue q ON e.queue_id = q.queue_id
        JOIN Service s ON q.service_id = s.service_id
        JOIN UserCredentials u ON e.user_id = u.user_id
        LEFT JOIN UserProfile up ON e.user_id = up.user_id
        ORDER BY e.join_time DESC
    `).all();
}

module.exports = {
    getServiceStats,
    getUserHistory
};