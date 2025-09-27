// backend/test-client.js
import { io } from "socket.io-client";

const socket = io("http://localhost:5000");

console.log("🔌 Connecting to Socket.io server...");

// Connection event
socket.on("connect", () => {
  console.log("✅ Connected to server!");
  console.log("Socket ID:", socket.id);

  // Test joining a room after 1 second
  setTimeout(() => {
    console.log("\n🚪 Testing room join...");
    socket.emit("join-room", {
      roomId: "test-room-1",
      userInfo: {
        name: "Test User",
        isAnonymous: true,
      },
    });
  }, 1000);

  // Test sending a message after 3 seconds
  setTimeout(() => {
    console.log("\n💬 Testing message send...");
    socket.emit("send-message", {
      roomId: "test-room-1",
      message: "Hello from test client!",
      timestamp: new Date(),
    });
  }, 3000);

  // Test typing indicator after 5 seconds
  setTimeout(() => {
    console.log("\n⌨️ Testing typing indicator...");
    socket.emit("typing-start", { roomId: "test-room-1" });

    setTimeout(() => {
      socket.emit("typing-stop", { roomId: "test-room-1" });
    }, 2000);
  }, 5000);
});

// Server responses
socket.on("connected", (data) => {
  console.log("📡 Server confirmation:", data);
});

socket.on("room-joined", (data) => {
  console.log("🏠 Room joined:", data);
});

socket.on("receive-message", (data) => {
  console.log("📨 Message received:", {
    sender: data.sender.name,
    message: data.message,
    timestamp: data.timestamp,
  });
});

socket.on("user-joined-room", (data) => {
  console.log("👋 User joined room:", data);
});

socket.on("user-left-room", (data) => {
  console.log("👋 User left room:", data);
});

socket.on("user-typing", (data) => {
  const status = data.isTyping ? "started" : "stopped";
  console.log(`⌨️ ${data.user.name} ${status} typing`);
});

socket.on("error", (data) => {
  console.log("❌ Error:", data);
});

// Connection error
socket.on("connect_error", (error) => {
  console.log("❌ Connection failed:", error.message);
});

// Disconnect
socket.on("disconnect", (reason) => {
  console.log("❌ Disconnected:", reason);
});

// Keep the process alive for testing
console.log("🧪 Test client running... Press Ctrl+C to exit\n");

// Graceful shutdown
process.on("SIGINT", () => {
  console.log("\n👋 Disconnecting...");
  socket.disconnect();
  process.exit(0);
});
