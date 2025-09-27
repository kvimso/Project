// backend/server.js
import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { EventEmitter } from "events";
import cors from "cors";

// Session Management Imports
import { SessionManager } from "./session/SessionManager.js";
import {
  SessionMiddleware,
  SessionHelpers,
} from "./session/sessionMiddleware.js";
import { USER_STATES, SESSION_EVENTS } from "./session/sessionTypes.js";

// Matching System Imports
import { MatchingManager } from "./matching/MatchingManager.js";
import { MatchingEventHandlers } from "./matching/matchingEventHandlers.js";

// Event System Imports
import { EventHandlers } from "./events/eventHandlers.js";
import {
  CONNECTION_EVENTS,
  ROOM_EVENTS,
  MESSAGE_EVENTS,
  USER_EVENTS,
} from "./events/eventConstants.js";

const app = express();
const server = createServer(app);

// Configure CORS
const corsOptions = {
  origin: ["http://localhost:5173", "http://localhost:3000"],
  methods: ["GET", "POST"],
  credentials: true,
};

app.use(cors(corsOptions));
app.use(express.json());

// Socket.io setup
const io = new Server(server, {
  cors: corsOptions,
  transports: ["websocket", "polling"],
  pingTimeout: 60000,
  pingInterval: 25000,
});

// Enhanced logging system
const log = {
  info: (message, data = {}) => {
    console.log(
      `[INFO] ${new Date().toISOString()} - ${message}`,
      Object.keys(data).length > 0 ? data : ""
    );
  },
  error: (message, error = {}) => {
    console.error(
      `[ERROR] ${new Date().toISOString()} - ${message}`,
      error.stack || error
    );
  },
  warning: (message, data = {}) => {
    console.warn(
      `[WARNING] ${new Date().toISOString()} - ${message}`,
      Object.keys(data).length > 0 ? data : ""
    );
  },
  connection: (message, socketId) => {
    console.log(
      `[CONNECTION] ${new Date().toISOString()} - ${message} | Socket: ${socketId}`
    );
  },
  session: (message, sessionId, data = {}) => {
    console.log(
      `[SESSION] ${new Date().toISOString()} - ${message} | Session: ${sessionId}`,
      Object.keys(data).length > 0 ? data : ""
    );
  },
  matching: (message, data = {}) => {
    console.log(
      `[MATCHING] ${new Date().toISOString()} - ${message}`,
      Object.keys(data).length > 0 ? data : ""
    );
  },
  debug: (message, data = {}) => {
    if (process.env.NODE_ENV === "development") {
      console.debug(
        `[DEBUG] ${new Date().toISOString()} - ${message}`,
        Object.keys(data).length > 0 ? data : ""
      );
    }
  },
};

// Initialize Event Emitters
const sessionEventEmitter = new EventEmitter();
const matchingEventEmitter = new EventEmitter();

// Initialize Session Management
const sessionManager = new SessionManager(log, sessionEventEmitter);
const sessionMiddleware = new SessionMiddleware(sessionManager, log);

// Initialize Matching System
const matchingManager = new MatchingManager(
  sessionManager,
  log,
  matchingEventEmitter
);
const matchingEventHandlers = new MatchingEventHandlers(
  io,
  matchingManager,
  sessionManager,
  log
);

// Initialize Event Handlers (updated to work with matching)
const eventHandlers = new EventHandlers(io, sessionManager, log);

// Session event listeners
sessionEventEmitter.on(SESSION_EVENTS.CREATED, (data) => {
  log.session("Session created", data.sessionId, {
    socketId: data.socketId,
    userId: data.userId,
  });
});

sessionEventEmitter.on(SESSION_EVENTS.DESTROYED, (data) => {
  log.session("Session destroyed", data.sessionId, {
    reason: data.reason,
    sessionTime: `${Math.round(data.sessionTime / 1000)}s`,
  });

  // Handle partner disconnection in matching
  matchingEventHandlers.handlePartnerDisconnection(data.sessionId);
});

sessionEventEmitter.on(SESSION_EVENTS.STATE_CHANGED, (data) => {
  log.session("State changed", data.sessionId, {
    from: data.previousState,
    to: data.newState,
    reason: data.reason,
  });
});

sessionEventEmitter.on(SESSION_EVENTS.CLEANUP, (data) => {
  log.info("Session cleanup completed", {
    cleaned: data.cleanedCount,
    remaining: data.remainingSessions,
  });
});

// Matching event listeners
matchingEventEmitter.on("user_joined_queue", (data) => {
  log.matching("User joined queue", {
    sessionId: data.sessionId,
    position: data.position,
    queueSize: data.queueSize,
  });
});

matchingEventEmitter.on("match_found", (data) => {
  log.matching("Match found", {
    matchId: data.matchId,
    user1: data.user1,
    user2: data.user2,
    roomId: data.roomId,
  });
});

matchingEventEmitter.on("rematch_requested", (data) => {
  log.matching("Rematch requested", {
    sessionId: data.sessionId,
    previousMatch: data.previousMatch,
  });
});

// Set up matching manager listeners
matchingEventHandlers.setupMatchingManagerListeners();

// Socket.io middleware setup
io.use(sessionMiddleware.connectionMiddleware());

// Connection handler with session and matching integration
io.on(CONNECTION_EVENTS.CONNECT, (socket) => {
  const session = SessionHelpers.getSessionFromSocket(socket);

  log.connection("User connected with session", socket.id);
  log.session("Connection established", session.id, {
    socketId: socket.id,
    userId: session.userId,
    state: session.state,
  });

  // Update session state to idle after successful connection
  sessionManager.updateSessionState(
    session.id,
    USER_STATES.IDLE,
    "connection_established"
  );

  // Send session confirmation to client
  socket.emit(CONNECTION_EVENTS.CONNECTION_CONFIRMED, {
    sessionId: session.id,
    userId: session.userId,
    reconnectionToken: session.reconnectionToken,
    message: "Session established successfully",
    timestamp: new Date(),
    serverInfo: {
      version: "3.0.0",
      features: [
        "sessions",
        "matching",
        "text-chat",
        "voice-chat",
        "video-chat",
        "multi-tab",
      ],
    },
  });

  // Set up event handlers with middleware
  setupSocketEventHandlers(socket);

  // Handle disconnection
  socket.on(CONNECTION_EVENTS.DISCONNECT, (reason) => {
    const session = SessionHelpers.getSessionFromSocket(socket);

    log.connection("User disconnected", socket.id);
    log.session("Socket disconnected", session?.id || "unknown", {
      reason,
      socketId: socket.id,
    });

    // Session cleanup is handled by sessionManager which will trigger matching cleanup
  });

  // Handle socket errors
  socket.on("error", (error) => {
    const session = SessionHelpers.getSessionFromSocket(socket);
    log.error("Socket error", {
      socketId: socket.id,
      sessionId: session?.id,
      error: error.message,
    });
  });
});

// Setup individual event handlers with appropriate middleware
function setupSocketEventHandlers(socket) {
  // Apply general middleware
  socket.use((packet, next) => {
    const [eventName] = packet;

    // Apply appropriate middleware based on event type
    switch (eventName) {
      case ROOM_EVENTS.JOIN_ROOM:
        const joinMiddleware = sessionMiddleware.createEventMiddlewareChain({
          allowedFromStates: [
            USER_STATES.IDLE,
            USER_STATES.CHATTING_TEXT,
            USER_STATES.CHATTING_VOICE,
            USER_STATES.CHATTING_VIDEO,
          ],
          rateLimit: { eventType: "join_room", maxEvents: 10, windowMs: 60000 },
        });
        return applyMiddlewareChain(socket, joinMiddleware, next);

      case MESSAGE_EVENTS.SEND_MESSAGE:
        const messageMiddleware = sessionMiddleware.createEventMiddlewareChain({
          requiredState: null, // Allow from any chatting state
          rateLimit: {
            eventType: "send_message",
            maxEvents: 30,
            windowMs: 60000,
          },
        });
        return applyMiddlewareChain(socket, messageMiddleware, next);

      case "start-matching":
        const startMatchingMiddleware =
          sessionMiddleware.createEventMiddlewareChain({
            allowedFromStates: [USER_STATES.IDLE],
            rateLimit: {
              eventType: "start_matching",
              maxEvents: 10,
              windowMs: 60000,
            },
          });
        return applyMiddlewareChain(socket, startMatchingMiddleware, next);

      case "next-partner":
        const nextPartnerMiddleware =
          sessionMiddleware.createEventMiddlewareChain({
            rateLimit: {
              eventType: "next_partner",
              maxEvents: 5,
              windowMs: 60000,
            },
          });
        return applyMiddlewareChain(socket, nextPartnerMiddleware, next);

      case USER_EVENTS.TYPING_START:
      case USER_EVENTS.TYPING_STOP:
        const typingMiddleware = sessionMiddleware.createEventMiddlewareChain({
          updateActivity: false,
          requireSecurity: false,
          rateLimit: { eventType: "typing", maxEvents: 60, windowMs: 60000 },
        });
        return applyMiddlewareChain(socket, typingMiddleware, next);

      default:
        const defaultMiddleware = sessionMiddleware.createEventMiddlewareChain({
          updateActivity: true,
        });
        return applyMiddlewareChain(socket, defaultMiddleware, next);
    }
  });

  // Room management events (now integrated with matching)
  socket.on(ROOM_EVENTS.JOIN_ROOM, (data, acknowledgment) => {
    eventHandlers.handleJoinRoom(socket, data, acknowledgment);
  });

  socket.on(ROOM_EVENTS.LEAVE_ROOM, (data, acknowledgment) => {
    eventHandlers.handleLeaveRoom(socket, data, acknowledgment);
  });

  socket.on(ROOM_EVENTS.GET_ROOM_INFO, (data, acknowledgment) => {
    eventHandlers.handleGetRoomInfo(socket, data, acknowledgment);
  });

  // Message events
  socket.on(MESSAGE_EVENTS.SEND_MESSAGE, (data, acknowledgment) => {
    eventHandlers.handleSendMessage(socket, data, acknowledgment);
  });

  // User interaction events
  socket.on(USER_EVENTS.TYPING_START, (data) => {
    eventHandlers.handleTypingStart(socket, data);
  });

  socket.on(USER_EVENTS.TYPING_STOP, (data) => {
    eventHandlers.handleTypingStop(socket, data);
  });

  // Matching system events
  matchingEventHandlers.setupMatchingEventListeners(socket);

  // Session-specific events
  socket.on("update_user_info", (data, acknowledgment) => {
    handleUpdateUserInfo(socket, data, acknowledgment);
  });

  socket.on("get_session_info", (acknowledgment) => {
    handleGetSessionInfo(socket, acknowledgment);
  });

  socket.on("heartbeat", () => {
    handleHeartbeat(socket);
  });
}

// Helper function to apply middleware chain
function applyMiddlewareChain(socket, middlewares, finalNext) {
  let index = 0;

  function next(error) {
    if (error) return finalNext(error);

    if (index >= middlewares.length) {
      return finalNext();
    }

    const middleware = middlewares[index++];
    middleware(socket, next);
  }

  next();
}

// Session-specific event handlers
function handleUpdateUserInfo(socket, data, acknowledgment) {
  try {
    const session = SessionHelpers.getSessionFromSocket(socket);

    if (!session) {
      const errorResponse = {
        success: false,
        error: { message: "No active session" },
      };
      if (acknowledgment) acknowledgment(errorResponse);
      return;
    }

    const { name, preferences } = data;

    if (name && typeof name === "string" && name.trim().length > 0) {
      session.userInfo.name = name.trim().substring(0, 30);
    }

    if (preferences && typeof preferences === "object") {
      session.userInfo.preferences = {
        ...session.userInfo.preferences,
        ...preferences,
      };
    }

    session.updateActivity();

    const successResponse = {
      success: true,
      data: { userInfo: session.userInfo },
      message: "User info updated successfully",
    };

    if (acknowledgment) acknowledgment(successResponse);

    log.session("User info updated", session.id, {
      name: session.userInfo.name,
      preferences: session.userInfo.preferences,
    });
  } catch (error) {
    log.error("Error updating user info", {
      socketId: socket.id,
      error: error.message,
    });

    const errorResponse = {
      success: false,
      error: { message: "Failed to update user info" },
    };

    if (acknowledgment) acknowledgment(errorResponse);
  }
}

function handleGetSessionInfo(socket, acknowledgment) {
  const session = SessionHelpers.getSessionFromSocket(socket);

  if (!session) {
    const errorResponse = {
      success: false,
      error: { message: "No active session" },
    };
    if (acknowledgment) acknowledgment(errorResponse);
    return;
  }

  // Include matching info
  const queuePosition = matchingManager.getQueuePosition(session.id);
  const currentMatch = matchingManager.getActiveMatch(session.id);

  const sessionInfo = {
    sessionId: session.id,
    userId: session.userId,
    state: session.state,
    userInfo: session.userInfo,
    connectionCount: session.connections.size,
    features: session.features,
    stats: session.getStats(),
    reconnectionToken: session.reconnectionToken,
    matching: {
      isInQueue: queuePosition > 0,
      queuePosition: queuePosition > 0 ? queuePosition : null,
      isMatched: !!currentMatch,
      matchInfo: currentMatch
        ? {
            matchId: currentMatch.id,
            roomId: currentMatch.roomId,
            level: currentMatch.level,
            partnerId: currentMatch.getOtherUser(session.id),
          }
        : null,
    },
  };

  const successResponse = {
    success: true,
    data: sessionInfo,
    message: "Session info retrieved",
  };

  if (acknowledgment) acknowledgment(successResponse);
}

function handleHeartbeat(socket) {
  const sessionId = SessionHelpers.getSessionIdFromSocket(socket);

  if (sessionId) {
    sessionManager.updateSessionActivity(sessionId, "heartbeat");
    socket.emit("heartbeat_ack", { timestamp: new Date() });
  }
}

// Express API routes with session and matching integration
app.get("/", (req, res) => {
  const sessionStats = sessionManager.getStatistics();
  const matchingStats = matchingManager.getMatchingStats();

  res.json({
    message: "Gamacani.ge Chat Server with Matching System",
    version: "3.0.0",
    status: "running",
    timestamp: new Date(),
    sessions: {
      total: sessionStats.totalSessions,
      active: sessionStats.activeSessions,
      waiting: sessionStats.stateDistribution[USER_STATES.WAITING] || 0,
      chatting:
        (sessionStats.stateDistribution[USER_STATES.CHATTING_TEXT] || 0) +
        (sessionStats.stateDistribution[USER_STATES.CHATTING_VOICE] || 0) +
        (sessionStats.stateDistribution[USER_STATES.CHATTING_VIDEO] || 0),
    },
    matching: {
      queueSize: matchingStats.currentQueueSize,
      activeMatches: matchingStats.activeMatches,
      totalMatches: matchingStats.totalMatches,
      successfulMatches: matchingStats.successfulMatches,
    },
  });
});

// Matching API endpoints
app.get("/api/matching/stats", (req, res) => {
  const stats = matchingManager.getMatchingStats();
  res.json(stats);
});

app.get("/api/matching/queue", (req, res) => {
  const queueStatus = matchingManager.getQueueStatus();
  res.json(queueStatus);
});

app.get("/api/matching/active-matches", (req, res) => {
  // Get active matches (without exposing user details for privacy)
  const activeMatches = Array.from(matchingManager.activeMatches.entries()).map(
    ([matchId, match]) => ({
      matchId: match.id,
      roomId: match.roomId,
      level: match.level,
      duration: Date.now() - match.createdAt.getTime(),
      messageCount: match.messageCount,
      state: match.state,
      createdAt: match.createdAt,
    })
  );

  res.json({
    totalActive: activeMatches.length,
    matches: activeMatches,
  });
});

// Session statistics endpoint
app.get("/api/sessions/stats", (req, res) => {
  const stats = sessionManager.getStatistics();
  res.json(stats);
});

// Individual session info
app.get("/api/sessions/:sessionId", (req, res) => {
  const { sessionId } = req.params;
  const session = sessionManager.getSession(sessionId);

  if (!session) {
    return res.status(404).json({ error: "Session not found" });
  }

  const sessionData = session.toJSON();

  // Add matching info
  const queuePosition = matchingManager.getQueuePosition(sessionId);
  const currentMatch = matchingManager.getActiveMatch(sessionId);

  sessionData.matching = {
    isInQueue: queuePosition > 0,
    queuePosition: queuePosition > 0 ? queuePosition : null,
    isMatched: !!currentMatch,
    currentMatch: currentMatch
      ? {
          matchId: currentMatch.id,
          roomId: currentMatch.roomId,
          level: currentMatch.level,
          partnerId: currentMatch.getOtherUser(sessionId),
        }
      : null,
  };

  res.json(sessionData);
});

// Health check with session and matching info
app.get("/health", (req, res) => {
  const sessionStats = sessionManager.getStatistics();
  const matchingStats = matchingManager.getMatchingStats();

  const health = {
    status: "healthy",
    timestamp: new Date(),
    checks: {
      server: "ok",
      socketio: io.engine.clientsCount >= 0 ? "ok" : "error",
      sessions: sessionStats.activeSessions < 10000 ? "ok" : "warning",
      matching: matchingStats.currentQueueSize < 1000 ? "ok" : "warning",
      memory:
        process.memoryUsage().heapUsed < 500 * 1024 * 1024 ? "ok" : "warning",
    },
    metrics: {
      activeSessions: sessionStats.activeSessions,
      totalSessions: sessionStats.totalSessions,
      queueSize: matchingStats.currentQueueSize,
      activeMatches: matchingStats.activeMatches,
      memoryUsage: sessionStats.totalMemoryUsage,
      uptime: sessionStats.uptime,
    },
  };

  const isHealthy = Object.values(health.checks).every(
    (status) => status === "ok"
  );
  res.status(isHealthy ? 200 : 503).json(health);
});

// Graceful shutdown with session and matching cleanup
process.on("SIGTERM", () => {
  log.info("SIGTERM received, shutting down gracefully");

  io.emit("server-maintenance", {
    message: "Server is shutting down for maintenance",
    timestamp: new Date(),
  });

  matchingManager.shutdown();
  sessionManager.shutdown();

  server.close(() => {
    log.info("Server closed");
    process.exit(0);
  });
});

process.on("SIGINT", () => {
  log.info("SIGINT received, shutting down gracefully");

  matchingManager.shutdown();
  sessionManager.shutdown();

  io.disconnectSockets();

  server.close(() => {
    log.info("Server closed");
    process.exit(0);
  });
});

process.on("uncaughtException", (error) => {
  log.error("Uncaught Exception", error);
  matchingManager.shutdown();
  sessionManager.shutdown();
  process.exit(1);
});

process.on("unhandledRejection", (reason, promise) => {
  log.error("Unhandled Rejection at Promise", { reason, promise });
});

// Start server
const PORT = process.env.PORT || 5000;
const HOST = process.env.HOST || "0.0.0.0";

server.listen(PORT, HOST, () => {
  log.info("Server started with matching system", {
    port: PORT,
    host: HOST,
    environment: process.env.NODE_ENV || "development",
  });

  console.log(`
🚀 Gamacani.ge Chat Server with Matching System!
📍 Server: http://localhost:${PORT}
📊 Session Stats: http://localhost:${PORT}/api/sessions/stats
🎯 Matching Stats: http://localhost:${PORT}/api/matching/stats
🔄 Queue Status: http://localhost:${PORT}/api/matching/queue
❤️  Health Check: http://localhost:${PORT}/health
📡 Socket.io: Ready with matching and sessions
🎯 Features: FIFO Matching, Sessions, Multi-tab, Voice/Video Progression
    `);
});
