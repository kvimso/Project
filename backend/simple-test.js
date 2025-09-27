import { io } from "socket.io-client";

console.log("🔌 Testing basic connection...");

const socket = io("http://localhost:5000");

socket.on("connect", () => {
  console.log("✅ Connected! Socket ID:", socket.id);

  setTimeout(() => {
    console.log("👋 Disconnecting...");
    socket.disconnect();
    process.exit(0);
  }, 2000);
});

socket.on("connect_error", (error) => {
  console.log("❌ Connection failed:", error.message);
  process.exit(1);
});

socket.on("connection-confirmed", (data) => {
  console.log("📡 Session confirmed:", data.sessionId);
});
