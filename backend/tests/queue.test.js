process.env.JWT_SECRET = process.env.JWT_SECRET || "test_secret_key";
const request = require("supertest");
const { app } = require("../server");
const db = require("../database");
const {
    ensureQueuesForServices,
    getQueueByService,
    setQueueStatus
} = require("../data/queueData");

describe("Module 3: Queue Management API (/queue)", () => {
    // Use unique emails to avoid duplicate registrations
    const testId = Date.now();
    const priorityUser = `priority${testId}@example.com`;
    const mariaUser = `maria${testId}@example.com`;

    beforeAll(async () => {
        // Make sure service queues exist
        ensureQueuesForServices();

        // Set service 1 to open and service 4 to closed
        setQueueStatus("1", "open");
        setQueueStatus("4", "closed");

        // Clear any leftover waiting entries in Service 1 so test positions are predictable
        const queue1 = getQueueByService("1");
        if (queue1) {
            db.prepare("DELETE FROM QueueEntry WHERE queue_id = ? AND status = 'waiting'")
                .run(queue1.queueId);
        }

        // Register the test users
        const priorityRegistration = await request(app)
            .post("/api/register")
            .send({
                full_name: "Priority Student",
                email: priorityUser,
                password: "Password123"
            });

        expect(priorityRegistration.statusCode).toBe(201);

        const mariaRegistration = await request(app)
            .post("/api/register")
            .send({
                full_name: "Maria Lopez",
                email: mariaUser,
                password: "Password123"
            });

        expect(mariaRegistration.statusCode).toBe(201);

        // Add Maria to the queue first
        const mariaJoin = await request(app)
            .post("/queue/join")
            .send({
                serviceId: "1",
                userName: mariaUser,
                priority: "Medium"
            });

        expect(mariaJoin.statusCode).toBe(201);
    });

    test("GET /queue should return all queue entries and filter by serviceId", async () => {
        const allRes = await request(app).get("/queue");
        expect(allRes.statusCode).toBe(200);
        expect(Array.isArray(allRes.body)).toBe(true);

        const filteredRes = await request(app).get("/queue?serviceId=1");
        expect(filteredRes.statusCode).toBe(200);
        expect(Array.isArray(filteredRes.body)).toBe(true);
    });

    test("GET /queue/:serviceId should return sorted queue or 404 if not found", async () => {
        const res = await request(app).get("/queue/1");
        expect(res.statusCode).toBe(200);
        expect(res.body.queue).toBeDefined();

        const notFound = await request(app).get("/queue/9999");
        expect(notFound.statusCode).toBe(404);
    });

    test("POST /queue/join should add a user, sort by priority, and estimate wait time", async () => {
        const res = await request(app).post("/queue/join").send({
            serviceId: "1",
            userName: priorityUser,
            priority: "High"
        });

        expect(res.statusCode).toBe(201);
        expect(res.body.position).toBe(1); // High priority jumps ahead of Medium entries
        expect(res.body.estimatedWaitTime).toBeGreaterThan(0);
    });

    test("POST /queue/join should reject duplicate users, closed queues, and invalid inputs", async () => {
        // Missing fields
        const missingRes = await request(app).post("/queue/join").send({ serviceId: "1" });
        expect(missingRes.statusCode).toBe(400);

        // Invalid userName length
        const longNameRes = await request(app).post("/queue/join").send({
            serviceId: "1",
            userName: "B".repeat(101)
        });
        expect(longNameRes.statusCode).toBe(400);

        // Duplicate user in same queue
        const dupRes = await request(app).post("/queue/join").send({
            serviceId: "1",
            userName: priorityUser
        });
        expect(dupRes.statusCode).toBe(400);

        // Closed queue (Service 4 is Closed by default)
        const closedRes = await request(app).post("/queue/join").send({
            serviceId: "4",
            userName: priorityUser
        });
        expect(closedRes.statusCode).toBe(400);

        // Invalid priority level
        const badPriority = await request(app).post("/queue/join").send({
            serviceId: "1",
            userName: mariaUser,
            priority: "Urgent"
        });
        expect(badPriority.statusCode).toBe(400);
    });

    test("POST /queue/serve should serve the highest-priority user first", async () => {
        const res = await request(app).post("/queue/serve").send({ serviceId: "1" });

        expect(res.statusCode).toBe(200);
        expect(res.body.servedUser.email).toBe(priorityUser);
        expect(res.body.servedUser.userName).toBe("Priority Student");
    });

    test("POST /queue/serve should reject missing serviceId or empty queue", async () => {
        const missingId = await request(app).post("/queue/serve").send({});
        expect(missingId.statusCode).toBe(400);

        const emptyQueue = await request(app).post("/queue/serve").send({ serviceId: "4" });
        expect(emptyQueue.statusCode).toBe(400);
    });

    test("POST /queue/leave should remove a user from the queue or return 404/400", async () => {
        const leaveRes = await request(app).post("/queue/leave").send({
            serviceId: "1",
            userName: mariaUser
        });
        expect(leaveRes.statusCode).toBe(200);

        const notFoundRes = await request(app).post("/queue/leave").send({
            serviceId: "1",
            userName: "nonexistent@example.com"
        });
        expect(notFoundRes.statusCode).toBe(404);

        const invalidRes = await request(app).post("/queue/leave").send({ serviceId: "1" });
        expect(invalidRes.statusCode).toBe(400);
    });

    test("POST /queue/serve should trigger smart notifications only at 30m, 15m, and 0m milestones", async () => {
        // Find an open 15-minute service (e.g., Business & Payment)
        const servicesRes = await request(app).get("/services");
        expect(servicesRes.statusCode).toBe(200);

        const smartService = servicesRes.body.find(
            s => Number(s.expectedDuration) === 15 && s.status === "Open"
        );
        expect(smartService).toBeDefined();

        const serviceId = String(smartService.id);
        const smartQueue = getQueueByService(serviceId);
        db.prepare("DELETE FROM QueueEntry WHERE queue_id = ? AND status = 'waiting'")
            .run(smartQueue.queueId);

        // Register and enqueue 5 users in order
        const emails = [1, 2, 3, 4, 5].map(n => `smart${n}_${testId}@example.com`);
        for (let i = 0; i < emails.length; i++) {
            const regRes = await request(app).post("/api/register").send({
                full_name: `Smart User ${i + 1}`,
                email: emails[i],
                password: "Password123"
            });
            expect(regRes.statusCode).toBe(201);

            const joinRes = await request(app).post("/queue/join").send({
                serviceId,
                userName: emails[i],
                priority: "Medium"
            });
            expect(joinRes.statusCode).toBe(201);
        }

        // Serve user 1 -> shifts users 2, 3, 4, 5 to 0m, 15m, 30m, and 45m waits
        const serveRes = await request(app).post("/queue/serve").send({ serviceId });
        expect(serveRes.statusCode).toBe(200);

        // Helper to fetch notifications for a user via login + GET /notifications
        async function getNotificationTypes(email) {
            const loginRes = await request(app).post("/api/login").send({
                email,
                password: "Password123"
            });
            const notifRes = await request(app)
                .get("/notifications")
                .set("Authorization", `Bearer ${loginRes.body.token}`);
            return notifRes.body.notifications.map(n => n.type);
        }

        const user2Types = await getNotificationTypes(emails[1]); // 0 min wait
        const user3Types = await getNotificationTypes(emails[2]); // 15 min wait
        const user4Types = await getNotificationTypes(emails[3]); // 30 min wait
        const user5Types = await getNotificationTypes(emails[4]); // 45 min wait

        expect(user2Types).toContain("next_in_line");
        expect(user3Types).toContain("smart_reminder_15");
        expect(user4Types).toContain("smart_reminder_30");

        // User 5 is >30 min away and should not receive any milestone reminder
        expect(user5Types).not.toContain("next_in_line");
        expect(user5Types).not.toContain("smart_reminder_15");
        expect(user5Types).not.toContain("smart_reminder_30");

        // Clean up waiting test entries
        db.prepare("DELETE FROM QueueEntry WHERE queue_id = ? AND status = 'waiting'")
            .run(smartQueue.queueId);
    });
});