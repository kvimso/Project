// backend/simple-matching-test.js
import { io } from "socket.io-client";

console.log("🔌 Testing matching connection...");
const socket = io("http://localhost:5000");

socket.on("connect", () => {
  console.log("✅ Connected! Testing matching...");

  socket.emit("start-matching", {}, (response) => {
    console.log("📊 Matching response:", response);
    process.exit(0);
  });
});

socket.on("connect_error", (error) => {
  console.log("❌ Connection failed:", error.message);
  process.exit(1);
});
