// backend/simple-matching-test.js// Add these at the very top
process.on("uncaughtException", (error) => {
  console.error("❌ Uncaught Exception:", error);
  process.exit(1);
});

process.on("unhandledRejection", (reason, promise) => {
  console.error("❌ Unhandled Rejection:", reason);
  process.exit(1);
});

console.log("🧪 Test file starting...");

console.log("🧪 Starting test...");

import { io } from "socket.io-client";

console.log("🔌 Connecting to server...");
const socket = io("http://localhost:5000");

socket.on("connect", () => {
  console.log("✅ Connected!");
  process.exit(0);
});

socket.on("connect_error", (error) => {
  console.log("❌ Failed:", error.message);
  process.exit(1);
});

setTimeout(() => {
  console.log("⏰ Timeout - server not responding");
  process.exit(1);
}, 5000);
