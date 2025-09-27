// backend/test-session-client.js
import { io } from "socket.io-client";

// Event constants
const EVENTS = {
  CONNECT: "connect",
  DISCONNECT: "disconnect",
  CONNECTION_CONFIRMED: "connection-confirmed",
  JOIN_ROOM: "join-room",
  LEAVE_ROOM: "leave-room",
  ROOM_JOINED: "room-joined",
  USER_JOINED_ROOM: "user-joined-room",
  USER_LEFT_ROOM: "user-left-room",
  SEND_MESSAGE: "send-message",
  RECEIVE_MESSAGE: "receive-message",
  TYPING_START: "typing-start",
  TYPING_STOP: "typing-stop",
  USER_TYPING: "user-typing",
  VALIDATION_ERROR: "validation-error",
  AUTHORIZATION_ERROR: "authorization-error",
  RATE_LIMIT_ERROR: "rate-limit-error",
  SERVER_ERROR: "server-error",
};

class SessionTestClient {
  constructor(testName = "Session Test") {
    this.testName = testName;
    this.socket = null;
    this.sessionId = null;
    this.userId = null;
    this.reconnectionToken = null;
    this.isConnected = false;
    this.testResults = [];

    console.log(`\n🧪 Starting ${testName}...`);
  }

  // Connect to server
  connect(reconnectionToken = null) {
    const options = {
      transports: ["websocket", "polling"],
    };

    if (reconnectionToken) {
      options.auth = { reconnectionToken };
      console.log(
        `🔄 Attempting reconnection with token: ${reconnectionToken}`
      );
    }

    this.socket = io("http://localhost:5000", options);
    this.setupEventListeners();

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error("Connection timeout"));
      }, 5000);

      this.socket.on(EVENTS.CONNECT, () => {
        clearTimeout(timeout);
        this.isConnected = true;
        console.log(
          `✅ ${this.testName} connected! Socket ID:`,
          this.socket.id
        );
        resolve();
      });

      this.socket.on("connect_error", (error) => {
        clearTimeout(timeout);
        console.log(`❌ ${this.testName} connection failed:`, error.message);
        reject(error);
      });
    });
  }

  setupEventListeners() {
    // Connection events
    this.socket.on(EVENTS.CONNECTION_CONFIRMED, (data) => {
      this.sessionId = data.sessionId;
      this.userId = data.userId;
      this.reconnectionToken = data.reconnectionToken;

      console.log(`📡 ${this.testName} session established:`, {
        sessionId: this.sessionId,
        userId: this.userId,
        features: data.serverInfo?.features,
        hasReconnectionToken: !!this.reconnectionToken,
      });

      this.addTestResult(
        "session_established",
        true,
        "Session created successfully"
      );
    });

    // Room events
    this.socket.on(EVENTS.ROOM_JOINED, (data) => {
      console.log(`🏠 ${this.testName} room joined:`, {
        roomId: data.roomId,
        userCount: data.userCount,
        sessionInfo: data.sessionInfo,
      });

      this.addTestResult(
        "room_joined",
        true,
        `Joined room ${data.roomId} with ${data.userCount} users`
      );
    });

    this.socket.on(EVENTS.USER_JOINED_ROOM, (data) => {
      console.log(`👋 ${this.testName} user joined:`, {
        user: data.userInfo.name,
        userCount: data.userCount,
      });
    });

    this.socket.on(EVENTS.USER_LEFT_ROOM, (data) => {
      console.log(`👋 ${this.testName} user left:`, {
        user: data.userInfo?.name,
        userCount: data.userCount,
      });
    });

    // Message events
    this.socket.on(EVENTS.RECEIVE_MESSAGE, (data) => {
      console.log(`📨 ${this.testName} message received:`, {
        id: data.id,
        sender: data.sender.name,
        message:
          data.message.substring(0, 50) +
          (data.message.length > 50 ? "..." : ""),
        sessionId: data.sessionId,
      });

      this.addTestResult(
        "message_received",
        true,
        "Message received successfully"
      );
    });

    // User interaction events
    this.socket.on(EVENTS.USER_TYPING, (data) => {
      const status = data.isTyping ? "started" : "stopped";
      console.log(
        `⌨️ ${this.testName} typing: ${data.user.name} ${status} typing`
      );
    });

    // Error events
    this.socket.on(EVENTS.VALIDATION_ERROR, (data) => {
      console.log(`❌ ${this.testName} validation error:`, {
        code: data.error.code,
        message: data.error.message,
      });

      this.addTestResult(
        "validation_error",
        true,
        "Validation error properly handled"
      );
    });

    this.socket.on(EVENTS.AUTHORIZATION_ERROR, (data) => {
      console.log(`❌ ${this.testName} authorization error:`, {
        code: data.error.code,
        message: data.error.message,
      });

      this.addTestResult(
        "authorization_error",
        true,
        "Authorization error properly handled"
      );
    });

    this.socket.on(EVENTS.RATE_LIMIT_ERROR, (data) => {
      console.log(`🚫 ${this.testName} rate limited:`, {
        code: data.error.code,
        message: data.error.message,
      });

      this.addTestResult(
        "rate_limit_error",
        true,
        "Rate limiting working correctly"
      );
    });

    this.socket.on(EVENTS.SERVER_ERROR, (data) => {
      console.log(`💥 ${this.testName} server error:`, {
        code: data.error.code,
        message: data.error.message,
      });

      this.addTestResult("server_error", true, "Server error properly handled");
    });

    // Heartbeat
    this.socket.on("heartbeat_ack", (data) => {
      console.log(
        `💓 ${this.testName} heartbeat acknowledged:`,
        data.timestamp
      );
    });

    // Disconnect
    this.socket.on(EVENTS.DISCONNECT, (reason) => {
      this.isConnected = false;
      console.log(`❌ ${this.testName} disconnected:`, reason);
    });
  }

  // Test methods
  async testBasicSession() {
    await this.delay(1000);

    // Test getting session info
    console.log(`\n📊 ${this.testName} getting session info...`);
    this.socket.emit("get_session_info", (response) => {
      if (response.success) {
        console.log(`📊 Session info:`, {
          sessionId: response.data.sessionId,
          userId: response.data.userId,
          state: response.data.state,
          connectionCount: response.data.connectionCount,
          features: response.data.features,
        });
        this.addTestResult("session_info", true, "Session info retrieved");
      } else {
        this.addTestResult("session_info", false, response.error.message);
      }
    });

    await this.delay(1000);

    // Test updating user info
    console.log(`\n👤 ${this.testName} updating user info...`);
    this.socket.emit(
      "update_user_info",
      {
        name: `${this.testName}_User_${Date.now()}`,
        preferences: {
          interests: ["testing", "sessions"],
          language: "en",
        },
      },
      (response) => {
        if (response.success) {
          console.log(`👤 User info updated:`, response.data.userInfo);
          this.addTestResult(
            "user_info_update",
            true,
            "User info updated successfully"
          );
        } else {
          this.addTestResult("user_info_update", false, response.error.message);
        }
      }
    );
  }

  async testRoomOperations(roomId = "test-session-room") {
    await this.delay(1000);

    // Test joining room
    console.log(`\n🚪 ${this.testName} joining room ${roomId}...`);
    this.socket.emit(
      EVENTS.JOIN_ROOM,
      {
        roomId: roomId,
        userInfo: {
          name: `${this.testName}_${Math.random().toString(36).substr(2, 4)}`,
          isAnonymous: true,
        },
      },
      (response) => {
        if (response.success) {
          this.addTestResult("room_join", true, `Joined room ${roomId}`);
        } else {
          this.addTestResult("room_join", false, response.error.message);
        }
      }
    );

    await this.delay(2000);

    // Test sending messages
    const messages = [
      `Hello from ${this.testName}!`,
      `Testing session management with ${this.testName}`,
      `Session ID: ${this.sessionId}`,
    ];

    for (const message of messages) {
      console.log(
        `💬 ${this.testName} sending message: "${message.substring(0, 30)}..."`
      );

      this.socket.emit(
        EVENTS.SEND_MESSAGE,
        {
          roomId: roomId,
          message: message,
          timestamp: new Date(),
        },
        (response) => {
          if (response.success) {
            this.addTestResult(
              "message_send",
              true,
              "Message sent successfully"
            );
          } else {
            this.addTestResult("message_send", false, response.error.message);
          }
        }
      );

      await this.delay(500);
    }

    await this.delay(1000);

    // Test typing indicators
    console.log(`\n⌨️ ${this.testName} testing typing indicators...`);
    this.socket.emit(EVENTS.TYPING_START, { roomId });

    await this.delay(2000);

    this.socket.emit(EVENTS.TYPING_STOP, { roomId });
  }

  async testErrorHandling(roomId = "test-error-room") {
    await this.delay(1000);

    console.log(`\n❌ ${this.testName} testing error handling...`);

    // Test validation error - empty message
    this.socket.emit(
      EVENTS.SEND_MESSAGE,
      {
        roomId: roomId,
        message: "",
        timestamp: new Date(),
      },
      (response) => {
        if (!response.success) {
          console.log(
            `✅ Validation error correctly caught: ${response.error.message}`
          );
        }
      }
    );

    await this.delay(500);

    // Test authorization error - wrong room
    this.socket.emit(
      EVENTS.SEND_MESSAGE,
      {
        roomId: "non-existent-room",
        message: "This should fail",
        timestamp: new Date(),
      },
      (response) => {
        if (!response.success) {
          console.log(
            `✅ Authorization error correctly caught: ${response.error.message}`
          );
        }
      }
    );
  }

  async testHeartbeat() {
    console.log(`\n💓 ${this.testName} testing heartbeat...`);

    setInterval(() => {
      if (this.isConnected) {
        this.socket.emit("heartbeat");
      }
    }, 10000); // Every 10 seconds
  }

  async testReconnection() {
    if (!this.reconnectionToken) {
      console.log(`❌ ${this.testName} no reconnection token available`);
      return false;
    }

    console.log(`\n🔄 ${this.testName} testing reconnection...`);

    // Disconnect
    this.disconnect();

    await this.delay(2000);

    // Reconnect with token
    try {
      await this.connect(this.reconnectionToken);
      this.addTestResult("reconnection", true, "Reconnection successful");
      return true;
    } catch (error) {
      this.addTestResult("reconnection", false, error.message);
      return false;
    }
  }

  // Utility methods
  addTestResult(testName, success, message) {
    this.testResults.push({
      test: testName,
      success,
      message,
      timestamp: new Date(),
    });
  }

  async delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  disconnect() {
    if (this.socket) {
      console.log(`👋 ${this.testName} disconnecting...`);
      this.socket.disconnect();
      this.isConnected = false;
    }
  }

  getTestSummary() {
    const total = this.testResults.length;
    const passed = this.testResults.filter((r) => r.success).length;
    const failed = total - passed;

    return {
      testName: this.testName,
      total,
      passed,
      failed,
      successRate: total > 0 ? ((passed / total) * 100).toFixed(1) : 0,
      results: this.testResults,
    };
  }

  printSummary() {
    const summary = this.getTestSummary();

    console.log(`\n📊 ${this.testName} Test Summary:`);
    console.log(`   Total: ${summary.total}`);
    console.log(`   Passed: ${summary.passed} ✅`);
    console.log(`   Failed: ${summary.failed} ❌`);
    console.log(`   Success Rate: ${summary.successRate}%`);

    if (summary.failed > 0) {
      console.log(`\n   Failed Tests:`);
      summary.results
        .filter((r) => !r.success)
        .forEach((r) => console.log(`     ❌ ${r.test}: ${r.message}`));
    }
  }
}

// Main test execution
async function runSessionTests() {
  console.log("🚀 Starting comprehensive session management tests...\n");

  const clients = [];

  try {
    // Test 1: Basic session functionality
    console.log("=".repeat(60));
    console.log("TEST 1: Basic Session Functionality");
    console.log("=".repeat(60));

    const client1 = new SessionTestClient("Client1");
    clients.push(client1);

    await client1.connect();
    await client1.testBasicSession();
    await client1.testRoomOperations("session-test-room-1");
    await client1.testErrorHandling("session-test-room-1");
    client1.testHeartbeat();

    // Test 2: Multiple clients in same room
    console.log("\n" + "=".repeat(60));
    console.log("TEST 2: Multiple Clients in Same Room");
    console.log("=".repeat(60));

    const client2 = new SessionTestClient("Client2");
    clients.push(client2);

    await client2.connect();
    await client2.testBasicSession();
    await client2.testRoomOperations("session-test-room-1"); // Same room as client1

    // Test 3: Reconnection
    console.log("\n" + "=".repeat(60));
    console.log("TEST 3: Session Reconnection");
    console.log("=".repeat(60));

    await client1.delay(2000);
    await client1.testReconnection();

    // Test 4: Multi-tab simulation
    console.log("\n" + "=".repeat(60));
    console.log("TEST 4: Multi-tab Simulation");
    console.log("=".repeat(60));

    const client1Tab2 = new SessionTestClient("Client1-Tab2");
    clients.push(client1Tab2);

    await client1Tab2.connect(client1.reconnectionToken);
    await client1Tab2.testBasicSession();

    // Let tests run for a while
    console.log("\n⏳ Letting tests run for 30 seconds...");
    await new Promise((resolve) => setTimeout(resolve, 30000));
  } catch (error) {
    console.error("Test execution error:", error);
  } finally {
    // Print summaries and cleanup
    console.log("\n" + "=".repeat(60));
    console.log("TEST RESULTS SUMMARY");
    console.log("=".repeat(60));

    clients.forEach((client) => {
      client.printSummary();
    });

    // Disconnect all clients
    console.log("\n🧹 Cleaning up test clients...");
    clients.forEach((client) => {
      client.disconnect();
    });

    console.log("\n🎉 Session management tests completed!");

    // Exit after a short delay
    setTimeout(() => process.exit(0), 2000);
  }
}

// Run tests if this file is executed directly
if (import.meta.url === `file://${process.argv[1]}`) {
  runSessionTests().catch((error) => {
    console.error("Test runner error:", error);
    process.exit(1);
  });
}

export { SessionTestClient, runSessionTests };
